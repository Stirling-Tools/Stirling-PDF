use base64::alphabet::STANDARD;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use base64::Engine;
use chrono::{DateTime, Utc};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

const STORE_FILE: &str = "connection.json";
pub(crate) const LICENSE_KEY_KEY: &str = "license_key";
const KEY_PREFIX: &str = "key/";

/// Stirling's Keygen account public key; the matching private key never leaves Keygen.
const KEYGEN_PUBLIC_KEY: &str = "9fbc0d78593dcfcf03c945146edd60083bf5fae77dbc08aaa3935f03ce94a58d";

const PLAN_MARKER: &str = "desktop-";

const LENIENT_BASE64: GeneralPurpose = GeneralPurpose::new(
    &STANDARD,
    GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent),
);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopLicense {
    pub valid: bool,
    pub expiry: Option<String>,
    pub plan: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedLicense {
    pub expiry: Option<String>,
    pub plan: String,
}

fn decode_base64url(value: &str) -> Result<Vec<u8>, String> {
    let normalised = value.trim().replace('-', "+").replace('_', "/");
    LENIENT_BASE64
        .decode(normalised)
        .map_err(|e| format!("Invalid base64: {e}"))
}

/// Numeric version components; `x` or nothing past a component means any value there.
fn parse_version_pattern(raw: &str) -> Result<Vec<u64>, String> {
    let mut parts = Vec::new();
    for part in raw.trim().split('.') {
        if part.eq_ignore_ascii_case("x") || part == "*" {
            break;
        }
        parts.push(
            part.parse::<u64>()
                .map_err(|_| format!("Invalid version \"{raw}\" in licence plan"))?,
        );
    }
    if parts.is_empty() {
        return Err(format!("Invalid version \"{raw}\" in licence plan"));
    }
    Ok(parts)
}

/// App version as numbers, ignoring any pre-release or build suffix.
fn parse_app_version(raw: &str) -> Result<Vec<u64>, String> {
    let core = raw.trim().split(['-', '+']).next().unwrap_or_default();
    core.split('.')
        .map(|part| {
            part.parse::<u64>()
                .map_err(|_| format!("Invalid app version {raw}"))
        })
        .collect()
}

fn component(version: &[u64], index: usize) -> u64 {
    version.get(index).copied().unwrap_or(0)
}

/// Compares only the components the pattern names, so 3.8.4 counts as equal to 3.8.
fn compare_to_pattern(version: &[u64], pattern: &[u64]) -> std::cmp::Ordering {
    pattern
        .iter()
        .enumerate()
        .map(|(i, p)| component(version, i).cmp(p))
        .find(|order| order.is_ne())
        .unwrap_or(std::cmp::Ordering::Equal)
}

/// Checks a plan such as `acme-desktop-3.5-3.8`, `desktop-3.5`, `desktop-3.5.0` or `desktop-3.x`.
pub fn plan_allows_version(plan: &str, app_version: &str) -> Result<(), String> {
    let lower = plan.trim().to_ascii_lowercase();
    // The last marker wins, so a company name in front may contain hyphens or "desktop"
    let spec = lower
        .rfind(PLAN_MARKER)
        .map(|i| &lower[i + PLAN_MARKER.len()..])
        .ok_or_else(|| format!("Licence plan \"{plan}\" is not a desktop licence"))?;
    let (low, high) = match spec.split_once('-') {
        Some((low, high)) => (parse_version_pattern(low)?, parse_version_pattern(high)?),
        None => {
            let only = parse_version_pattern(spec)?;
            (only.clone(), only)
        }
    };
    let version = parse_app_version(app_version)?;
    if compare_to_pattern(&version, &low).is_lt() || compare_to_pattern(&version, &high).is_gt() {
        return Err(format!(
            "Licence plan \"{plan}\" does not cover Stirling-PDF {app_version}"
        ));
    }
    Ok(())
}

/// The issuing script signs a `plan` into every desktop key; Keygen's default payload has none.
fn resolve_plan(json: &serde_json::Value) -> Result<String, String> {
    json.get("plan")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .ok_or_else(|| "Licence is not a desktop licence".to_string())
}

/// Verifies an offline Keygen ED25519_SIGN key (`key/<payload>.<signature>`) for this app version.
pub fn verify_license_key(
    key: &str,
    public_key_hex: &str,
    now: DateTime<Utc>,
    app_version: &str,
) -> Result<VerifiedLicense, String> {
    // Anything before key/ (e.g. "acme-desktop-3.5_") is an unsigned label for support
    let trimmed = key.trim();
    let data = trimmed
        .find(KEY_PREFIX)
        .map(|i| &trimmed[i + KEY_PREFIX.len()..])
        .ok_or("Licence key must contain key/")?;
    let (payload, signature) = data
        .split_once('.')
        .ok_or("Licence key must be key/<payload>.<signature>")?;

    let public_key: [u8; 32] = hex::decode(public_key_hex)
        .map_err(|e| format!("Invalid public key: {e}"))?
        .try_into()
        .map_err(|_| "Public key must be 32 bytes")?;
    let verifying_key =
        VerifyingKey::from_bytes(&public_key).map_err(|e| format!("Invalid public key: {e}"))?;
    let signature = Signature::from_slice(&decode_base64url(signature)?)
        .map_err(|_| "Invalid licence signature")?;
    verifying_key
        .verify(format!("{KEY_PREFIX}{payload}").as_bytes(), &signature)
        .map_err(|_| "Licence signature is invalid")?;

    let json: serde_json::Value = serde_json::from_slice(&decode_base64url(payload)?)
        .map_err(|e| format!("Invalid licence payload: {e}"))?;
    // Keygen payloads nest the licence under "license"; custom datasets put it at the root.
    let license = json
        .get("license")
        .filter(|value| value.is_object())
        .unwrap_or(&json);
    // Keygen renders {{expiry}} as "" for a licence that never expires
    let expiry = match license
        .get("expiry")
        .and_then(|v| v.as_str())
        .filter(|raw| !raw.is_empty())
    {
        Some(raw) => {
            let parsed = DateTime::parse_from_rfc3339(raw)
                .map_err(|e| format!("Invalid licence expiry: {e}"))?;
            if now > parsed {
                return Err(format!("Licence expired on {raw}"));
            }
            Some(raw.to_string())
        }
        None => None,
    };
    let plan = resolve_plan(&json)?;
    plan_allows_version(&plan, app_version)?;
    Ok(VerifiedLicense { expiry, plan })
}

fn check(key: Option<&str>, app_version: &str) -> DesktopLicense {
    let invalid = |error| DesktopLicense {
        valid: false,
        expiry: None,
        plan: None,
        error,
    };
    let Some(key) = key.map(str::trim).filter(|k| !k.is_empty()) else {
        return invalid(None);
    };
    match verify_license_key(key, KEYGEN_PUBLIC_KEY, Utc::now(), app_version) {
        Ok(license) => DesktopLicense {
            valid: true,
            expiry: license.expiry,
            plan: Some(license.plan),
            error: None,
        },
        Err(error) => invalid(Some(error)),
    }
}

/// Reason to refuse an update to `target`; only a key valid on `current` limits updates.
fn update_blocked(
    key: Option<&str>,
    public_key_hex: &str,
    now: DateTime<Utc>,
    current: &str,
    target: &str,
) -> Option<String> {
    let key = key.map(str::trim).filter(|k| !k.is_empty())?;
    let license = verify_license_key(key, public_key_hex, now, current).ok()?;
    plan_allows_version(&license.plan, target).err()
}

fn provisioned_key(app_handle: &AppHandle) -> Result<Option<String>, String> {
    let store = app_handle
        .store(STORE_FILE)
        .map_err(|e| format!("Failed to access store: {e}"))?;
    Ok(store
        .get(LICENSE_KEY_KEY)
        .and_then(|v| v.as_str().map(str::to_string)))
}

fn verified_license(app_handle: &AppHandle) -> Result<DesktopLicense, String> {
    let key = provisioned_key(app_handle)?;
    let app_version = app_handle.package_info().version.to_string();
    Ok(check(key.as_deref(), &app_version))
}

/// Whether a provisioned key currently verifies; a store that cannot be read counts as unlicensed.
pub(crate) fn has_valid_license(app_handle: &AppHandle) -> bool {
    verified_license(app_handle).is_ok_and(|license| license.valid)
}

/// Keeps a licensed install on versions its key covers, so an update never locks its tools.
pub fn license_blocks_update(app_handle: &AppHandle, target: &str) -> Option<String> {
    let key = provisioned_key(app_handle).ok().flatten();
    let current = app_handle.package_info().version.to_string();
    update_blocked(
        key.as_deref(),
        KEYGEN_PUBLIC_KEY,
        Utc::now(),
        &current,
        target,
    )
}

#[tauri::command]
pub fn get_license_update_block(app_handle: AppHandle, version: String) -> Option<String> {
    license_blocks_update(&app_handle, &version)
}

/// Verifies the provisioned key; the frontend caches the result for the session.
#[tauri::command]
pub async fn get_desktop_license(app_handle: AppHandle) -> Result<DesktopLicense, String> {
    verified_license(&app_handle)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use ed25519_dalek::{Signer, SigningKey};

    fn signing_key() -> SigningKey {
        SigningKey::from_bytes(&[7u8; 32])
    }

    fn public_hex() -> String {
        hex::encode(signing_key().verifying_key().to_bytes())
    }

    fn make_key(payload: &serde_json::Value) -> String {
        let encoded = URL_SAFE_NO_PAD.encode(payload.to_string());
        let signature = signing_key().sign(format!("key/{encoded}").as_bytes());
        format!(
            "key/{encoded}.{}",
            URL_SAFE_NO_PAD.encode(signature.to_bytes())
        )
    }

    fn at(raw: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(raw)
            .unwrap()
            .with_timezone(&Utc)
    }

    const PLAN: &str = "desktop-3.5-3.8";

    /// Same shape the issuing script asks Keygen to sign.
    fn plan_key(plan: &str, expiry: &str) -> String {
        make_key(&serde_json::json!({
            "plan": plan,
            "email": "it@acme.com",
            "policy": "policy-id",
            "id": "abc",
            "created": "2026-01-01T00:00:00Z",
            "expiry": expiry
        }))
    }

    fn verify(key: &str, now: &str, version: &str) -> Result<VerifiedLicense, String> {
        verify_license_key(key, &public_hex(), at(now), version)
    }

    #[test]
    fn accepts_signed_plan_before_expiry() {
        let key = plan_key(PLAN, "2027-12-31T00:00:00.000Z");
        let license = verify(&key, "2027-01-01T00:00:00Z", "3.5.0").unwrap();
        assert_eq!(license.expiry.as_deref(), Some("2027-12-31T00:00:00.000Z"));
        assert_eq!(license.plan, "desktop-3.5-3.8");
    }

    #[test]
    fn rejects_default_keygen_payload_without_plan() {
        let key = make_key(&serde_json::json!({
            "policy": {"id": "server-policy-id"},
            "license": {"id": "abc", "expiry": "2027-12-31T00:00:00.000Z"}
        }));
        let err = verify(&key, "2027-01-01T00:00:00Z", "3.5.0").unwrap_err();
        assert!(err.contains("not a desktop licence"));
    }

    #[test]
    fn company_prefixed_plan_covers_its_versions() {
        let key = make_key(&serde_json::json!({
            "plan": "acme-desktop-4.x",
            "expiry": "2027-12-31T00:00:00Z"
        }));
        assert!(verify(&key, "2027-01-01T00:00:00Z", "4.2.1").is_ok());
        assert!(verify(&key, "2027-01-01T00:00:00Z", "3.8.0").is_err());
    }

    #[test]
    fn rejects_version_outside_plan() {
        let key = plan_key(PLAN, "2027-12-31T00:00:00Z");
        let err = verify(&key, "2027-01-01T00:00:00Z", "3.9.0").unwrap_err();
        assert!(err.contains("does not cover"));
    }

    #[test]
    fn plan_forms_match_expected_versions() {
        let cases = [
            ("desktop-3.5-3.8", "3.4.9", false),
            ("desktop-3.5-3.8", "3.5.0", true),
            ("desktop-3.5-3.8", "3.8.99", true),
            ("desktop-3.5-3.8", "3.9.0", false),
            ("desktop-3.5-3.8", "3.10.0", false),
            ("desktop-3.5", "3.5.7", true),
            ("desktop-3.5", "3.6.0", false),
            ("desktop-3.5.0", "3.5.0", true),
            ("desktop-3.5.0", "3.5.1", false),
            ("desktop-3.x", "3.12.4", true),
            ("desktop-3", "4.0.0", false),
            ("Big-Co-2-desktop-3.5-3.8", "3.6.0", true),
            ("acme-desktop-3.5", "3.5.2-beta.1", true),
            ("desktop-3.5-4.x", "4.9.0", true),
            ("desktop-3.8", "3.80.0", false),
        ];
        for (plan, version, expected) in cases {
            assert_eq!(
                plan_allows_version(plan, version).is_ok(),
                expected,
                "{plan} vs {version}"
            );
        }
    }

    #[test]
    fn rejects_malformed_plans() {
        for plan in [
            "server-3.5",
            "desktop-",
            "desktop-abc",
            "desktop-3.5-",
            "desktop-3.5-3.8-4",
        ] {
            assert!(plan_allows_version(plan, "3.5.0").is_err(), "{plan}");
        }
    }

    #[test]
    fn ignores_label_before_key_prefix() {
        let key = plan_key(PLAN, "2027-12-31T00:00:00Z");
        for labelled in [
            format!("DESKTOP_{key}"),
            format!("acme-desktop-3.5-3.8_{key}"),
        ] {
            assert!(verify(&labelled, "2027-01-01T00:00:00Z", "3.6.0").is_ok());
        }
    }

    #[test]
    fn empty_expiry_never_expires() {
        let key = plan_key(PLAN, "");
        let license = verify(&key, "2030-01-01T00:00:00Z", "3.5.0").unwrap();
        assert_eq!(license.expiry, None);
    }

    #[test]
    fn rejects_expired_key() {
        let key = plan_key(PLAN, "2026-01-01T00:00:00Z");
        let err = verify(&key, "2026-06-01T00:00:00Z", "3.5.0").unwrap_err();
        assert!(err.contains("expired"));
    }

    #[test]
    fn rejects_tampered_payload() {
        let key = plan_key(PLAN, "2026-01-01T00:00:00Z");
        let (_, signature) = key.trim_start_matches("key/").split_once('.').unwrap();
        let forged = URL_SAFE_NO_PAD.encode(
            serde_json::json!({
                "plan": PLAN,
                "expiry": "2099-01-01T00:00:00Z"
            })
            .to_string(),
        );
        let err = verify(
            &format!("key/{forged}.{signature}"),
            "2026-06-01T00:00:00Z",
            "3.5.0",
        )
        .unwrap_err();
        assert!(err.contains("signature"));
    }

    #[test]
    fn rejects_key_signed_by_another_party() {
        let key = plan_key(PLAN, "2027-12-31T00:00:00Z");
        let err = verify_license_key(&key, KEYGEN_PUBLIC_KEY, Utc::now(), "3.5.0").unwrap_err();
        assert!(err.contains("signature"));
    }

    #[test]
    fn rejects_malformed_keys() {
        for bad in ["", "abc", "key/onlypayload", "key/!!!.!!!"] {
            assert!(verify(bad, "2027-01-01T00:00:00Z", "3.5.0").is_err());
        }
    }

    fn blocked(key: Option<&str>, current: &str, target: &str) -> Option<String> {
        update_blocked(
            key,
            &public_hex(),
            at("2026-06-01T00:00:00Z"),
            current,
            target,
        )
    }

    #[test]
    fn updates_stay_inside_the_licensed_range() {
        let key = plan_key(PLAN, "2027-01-01T00:00:00Z");
        assert_eq!(blocked(Some(&key), "3.5.0", "3.8.4"), None);
        assert!(blocked(Some(&key), "3.8.4", "3.9.0").is_some());
        assert!(blocked(Some(&key), "3.8.4", "4.0.0").is_some());
    }

    #[test]
    fn unlicensed_installs_update_freely() {
        let expired = plan_key(PLAN, "2026-01-01T00:00:00Z");
        let out_of_range = plan_key("desktop-3.0", "2027-01-01T00:00:00Z");
        assert_eq!(blocked(None, "3.5.0", "4.0.0"), None);
        assert_eq!(blocked(Some(" "), "3.5.0", "4.0.0"), None);
        assert_eq!(blocked(Some(&expired), "3.5.0", "4.0.0"), None);
        assert_eq!(blocked(Some(&out_of_range), "3.5.0", "4.0.0"), None);
    }

    #[test]
    fn missing_key_is_not_an_error() {
        assert_eq!(
            check(Some("  "), "3.5.0"),
            DesktopLicense {
                valid: false,
                expiry: None,
                plan: None,
                error: None
            }
        );
    }
}
