//! Parses the company sign-in link that a team leader copies from Single Sign On settings.
//!
//! The installer's provisioner crate includes this file by path, so it must stay free of
//! dependencies: a link the installer accepts must never be one the app refuses at startup.

const EXPECTED: &str =
    "expected the company sign-in link from Settings, such as https://example.com/company-sso?connection=<id>";

/// Returns the lowercase connection ID. A blank link means the policy is cleared.
pub fn parse_company_sso_link(link: &str) -> Result<Option<String>, String> {
    let link = link.trim();
    if link.is_empty() {
        return Ok(None);
    }
    let invalid = || format!("Invalid companySsoUrl: {EXPECTED}");
    let without_fragment = link.split('#').next().unwrap_or_default();
    let (page, query) = without_fragment.split_once('?').ok_or_else(invalid)?;
    let secure = page.starts_with("https://")
        || page.starts_with("http://localhost:")
        || page.starts_with("http://127.0.0.1:");
    if !secure || !page.trim_end_matches('/').ends_with("/company-sso") {
        return Err(invalid());
    }
    let mut connections = query
        .split('&')
        .filter_map(|pair| pair.strip_prefix("connection="));
    match (connections.next(), connections.next()) {
        (Some(id), None) if is_uuid(id) => Ok(Some(id.to_ascii_lowercase())),
        _ => Err(invalid()),
    }
}

fn is_uuid(value: &str) -> bool {
    value.len() == 36
        && value.char_indices().all(|(index, c)| match index {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0b7e2f5c-6a1d-4c3e-9f80-1234567890ab";

    #[test]
    fn reads_the_connection_from_a_company_link() {
        for link in [
            format!("https://stirling.com/app/company-sso?connection={ID}"),
            format!(
                " https://stirling.com/company-sso/?utm=x&connection={}#top ",
                ID.to_uppercase()
            ),
            format!("http://localhost:5173/company-sso?connection={ID}"),
        ] {
            assert_eq!(parse_company_sso_link(&link).unwrap().as_deref(), Some(ID));
        }
    }

    #[test]
    fn blank_clears_the_policy() {
        assert_eq!(parse_company_sso_link("  ").unwrap(), None);
    }

    #[test]
    fn rejects_anything_else() {
        for link in [
            ID.to_string(),
            "https://stirling.com/company-sso".to_string(),
            "https://stirling.com/company-sso?connection=acme".to_string(),
            format!("https://stirling.com/login?connection={ID}"),
            format!("http://stirling.com/company-sso?connection={ID}"),
            format!("https://stirling.com/company-sso?connection={ID}&connection={ID}"),
        ] {
            assert!(parse_company_sso_link(&link).is_err(), "{link}");
        }
    }
}
