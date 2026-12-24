use std::fs;
use std::path::PathBuf;
use std::process::{Command, Output};
use std::time::{SystemTime, UNIX_EPOCH};

struct ProvisioningFile(PathBuf);

impl ProvisioningFile {
    fn new() -> Self {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        Self(std::env::temp_dir().join(format!(
            "stirling-provision-{}-{}.json",
            std::process::id(),
            nonce
        )))
    }

    fn run(&self, args: &[&str]) -> Output {
        Command::new(env!("CARGO_BIN_EXE_stirling-provisioner"))
            .arg("--output")
            .arg(&self.0)
            .args(args)
            .output()
            .unwrap()
    }

    fn read(&self) -> serde_json::Value {
        serde_json::from_str(&fs::read_to_string(&self.0).unwrap()).unwrap()
    }
}

impl Drop for ProvisioningFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[test]
fn corrupt_existing_policy_is_preserved_with_repair_instructions() {
    let file = ProvisioningFile::new();
    let original = "{broken";
    fs::write(&file.0, original).unwrap();
    let result = file.run(&["--require-sign-in", "1"]);
    assert!(!result.status.success());
    assert_eq!(fs::read_to_string(&file.0).unwrap(), original);
    let message = String::from_utf8_lossy(&result.stderr);
    assert!(message.contains("complete intended policy"));
    assert!(message.contains(file.0.file_name().unwrap().to_str().unwrap()));
}

#[test]
fn sign_in_only_reinstall_preserves_the_managed_server() {
    let file = ProvisioningFile::new();
    assert!(file
        .run(&["--url", "https://pdf.example.org", "--lock", "1"])
        .status
        .success());
    assert!(file.run(&["--require-sign-in", "1"]).status.success());
    assert_eq!(
        file.read(),
        serde_json::json!({"serverUrl":"https://pdf.example.org","lockConnectionMode":true,"requireSignIn":true})
    );
}

#[test]
fn switching_to_self_hosted_explicitly_clears_cloud_restriction() {
    let file = ProvisioningFile::new();
    assert!(file
        .run(&[
            "--cloud-only",
            "1",
            "--require-sign-in",
            "1",
            "--local-processing-only",
            "1"
        ])
        .status
        .success());
    assert!(file
        .run(&["--url", "https://pdf.example.org", "--cloud-only", "0"])
        .status
        .success());
    assert_eq!(
        file.read(),
        serde_json::json!({"serverUrl":"https://pdf.example.org","lockConnectionMode":false,"cloudOnly":false,"requireSignIn":true,"localProcessingOnly":true})
    );
}

#[test]
fn updating_legacy_policy_preserves_then_explicitly_clears_it() {
    let file = ProvisioningFile::new();
    fs::write(&file.0, r#"{"saasOnly":true,"requireSignIn":true}"#).unwrap();
    assert!(file.run(&["--update-mode", "disabled"]).status.success());
    assert_eq!(
        file.read(),
        serde_json::json!({"cloudOnly":true,"requireSignIn":true,"updateMode":"disabled"})
    );
    fs::write(&file.0, r#"{"saasOnly":true,"requireSignIn":true}"#).unwrap();
    assert!(file.run(&["--cloud-only", "0"]).status.success());
    assert_eq!(
        file.read(),
        serde_json::json!({"cloudOnly":false,"requireSignIn":true})
    );
}

#[test]
fn legacy_cli_argument_writes_the_canonical_policy_name() {
    let file = ProvisioningFile::new();
    assert!(file.run(&["--saas-only", "1"]).status.success());
    assert_eq!(file.read(), serde_json::json!({"cloudOnly":true}));
}

#[test]
fn ambiguous_policy_names_do_not_overwrite_the_file() {
    let file = ProvisioningFile::new();
    let original = r#"{"cloudOnly":false,"saasOnly":true}"#;
    fs::write(&file.0, original).unwrap();
    assert!(!file.run(&["--update-mode", "disabled"]).status.success());
    assert_eq!(fs::read_to_string(&file.0).unwrap(), original);
}

#[test]
fn update_only_install_preserves_sign_in_requirements() {
    let file = ProvisioningFile::new();
    assert!(file
        .run(&["--require-sign-in", "1", "--cloud-only", "1"])
        .status
        .success());
    assert!(file
        .run(&[
            "--update-mode",
            "disabled",
            "--require-sign-in",
            "",
            "--cloud-only",
            ""
        ])
        .status
        .success());
    assert_eq!(
        file.read(),
        serde_json::json!({"requireSignIn":true,"cloudOnly":true,"updateMode":"disabled"})
    );
    assert!(file
        .run(&["--require-sign-in", "0", "--cloud-only", "0"])
        .status
        .success());
    assert_eq!(file.read()["requireSignIn"], false);
    assert_eq!(file.read()["cloudOnly"], false);
}

#[test]
fn switching_to_cloud_removes_the_old_self_hosted_target() {
    let file = ProvisioningFile::new();
    assert!(file
        .run(&["--url", "https://pdf.example.org", "--lock", "1"])
        .status
        .success());
    assert!(file
        .run(&["--require-sign-in", "1", "--cloud-only", "true"])
        .status
        .success());
    assert_eq!(
        file.read(),
        serde_json::json!({"requireSignIn":true,"cloudOnly":true})
    );
}

#[test]
fn conflicting_or_invalid_policies_do_not_overwrite_the_file() {
    let file = ProvisioningFile::new();
    assert!(file.run(&["--cloud-only", "1"]).status.success());
    assert!(!file
        .run(&["--url", "https://pdf.example.org"])
        .status
        .success());
    assert!(!file.run(&["--require-sign-in", "invalid"]).status.success());
    assert_eq!(file.read(), serde_json::json!({"cloudOnly":true}));
}

#[test]
fn privacy_policy_is_independent_preserved_and_explicitly_removable() {
    let file = ProvisioningFile::new();
    assert!(file.run(&["--local-processing-only", "1"]).status.success());
    assert_eq!(file.read(), serde_json::json!({"localProcessingOnly":true}));
    assert!(file
        .run(&["--cloud-only", "1", "--local-processing-only", ""])
        .status
        .success());
    assert_eq!(
        file.read(),
        serde_json::json!({"localProcessingOnly":true,"cloudOnly":true})
    );
    assert!(!file
        .run(&["--local-processing-only", "invalid"])
        .status
        .success());
    assert_eq!(file.read()["localProcessingOnly"], true);
    assert!(file.run(&["--local-processing-only", "0"]).status.success());
    assert_eq!(file.read()["localProcessingOnly"], false);
    assert_eq!(file.read()["cloudOnly"], true);
}

#[test]
fn license_key_is_written_and_blank_key_is_ignored() {
    let file = ProvisioningFile::new();
    assert!(file
        .run(&["--license-key", "  key/abc.def  "])
        .status
        .success());
    assert_eq!(file.read()["licenseKey"], "key/abc.def");

    assert!(file
        .run(&["--license-key", "", "--require-sign-in", "1"])
        .status
        .success());
    assert_eq!(file.read()["licenseKey"], "key/abc.def");
}

#[test]
fn missing_recent_files_policy_is_written_only_when_supplied() {
    let file = ProvisioningFile::new();
    assert!(file
        .run(&["--remove-missing-recent-files", "1"])
        .status
        .success());
    assert_eq!(
        file.read(),
        serde_json::json!({"removeMissingRecentFiles":true})
    );
    assert!(file
        .run(&["--cloud-only", "1", "--remove-missing-recent-files", ""])
        .status
        .success());
    assert_eq!(file.read()["removeMissingRecentFiles"], true);
    assert!(file
        .run(&["--remove-missing-recent-files", "0"])
        .status
        .success());
    assert_eq!(file.read()["removeMissingRecentFiles"], false);
}

const COMPANY_LINK: &str =
    "https://stirling.com/company-sso?connection=0b7e2f5c-6a1d-4c3e-9f80-1234567890ab";

#[test]
fn company_sso_replaces_a_self_hosted_target_and_survives_later_installs() {
    let file = ProvisioningFile::new();
    assert!(file
        .run(&["--url", "https://pdf.example.org", "--lock", "1"])
        .status
        .success());
    assert!(file
        .run(&["--company-sso-url", COMPANY_LINK])
        .status
        .success());
    assert_eq!(
        file.read(),
        serde_json::json!({"companySsoUrl": COMPANY_LINK})
    );
    assert!(file
        .run(&["--update-mode", "auto", "--company-sso-url", ""])
        .status
        .success());
    assert_eq!(file.read()["companySsoUrl"], COMPANY_LINK);
}

#[test]
fn company_sso_must_be_cleared_before_switching_to_self_hosted() {
    let file = ProvisioningFile::new();
    assert!(file
        .run(&["--company-sso-url", COMPANY_LINK])
        .status
        .success());
    assert!(!file
        .run(&["--url", "https://pdf.example.org"])
        .status
        .success());
    assert!(file
        .run(&[
            "--url",
            "https://pdf.example.org",
            "--company-sso-url",
            "none"
        ])
        .status
        .success());
    assert_eq!(
        file.read(),
        serde_json::json!({"serverUrl":"https://pdf.example.org","lockConnectionMode":false,"companySsoUrl":""})
    );
}

#[test]
fn invalid_company_link_fails_the_install_without_writing() {
    let file = ProvisioningFile::new();
    assert!(!file
        .run(&[
            "--company-sso-url",
            "https://stirling.com/company-sso?connection=acme"
        ])
        .status
        .success());
    assert!(!file.0.exists());
}

#[test]
fn company_sso_combines_with_the_other_sign_in_policies() {
    let file = ProvisioningFile::new();
    assert!(file
        .run(&[
            "--require-sign-in",
            "1",
            "--cloud-only",
            "1",
            "--company-sso-url",
            COMPANY_LINK
        ])
        .status
        .success());
    assert_eq!(
        file.read(),
        serde_json::json!({"requireSignIn":true,"cloudOnly":true,"companySsoUrl":COMPANY_LINK})
    );
}
