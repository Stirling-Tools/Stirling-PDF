//! Keeps the shell's own loopback traffic off any system proxy.
//!
//! Every reqwest client in the shell (tauri-plugin-http, which builds a new client per request,
//! `local_proxy` and auth) takes its proxy from `*_PROXY`, then from the OS settings, and none of
//! them bypass loopback. Behind a static Windows proxy the calls to the bundled backend on
//! 127.0.0.1 would go to the corporate proxy, which cannot reach this machine. One `NO_PROXY`
//! set at startup covers all of them, and the backend JVM inherits it.

const LOOPBACK: [&str; 3] = ["localhost", "127.0.0.0/8", "::1"];

/// Adds the loopback hosts to `NO_PROXY`, keeping whatever bypass list applied before. Must run
/// before any other thread starts: it writes the process environment.
pub fn keep_loopback_direct() {
    let current = ["NO_PROXY", "no_proxy"]
        .iter()
        .find_map(|name| std::env::var(name).ok().filter(|v| !v.trim().is_empty()));
    std::env::set_var("NO_PROXY", with_loopback(current.or_else(os_bypass_list)));
}

fn with_loopback(existing: Option<String>) -> String {
    let mut entries: Vec<String> = existing
        .iter()
        .flat_map(|value| value.split(','))
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(String::from)
        .collect();
    for host in LOOPBACK {
        if !entries.iter().any(|entry| entry.eq_ignore_ascii_case(host)) {
            entries.push(host.to_string());
        }
    }
    entries.join(",")
}

/// The Windows bypass list in the form reqwest reads it. reqwest only reads it while `NO_PROXY`
/// is unset, so setting the variable has to carry it over. Must stay in step with hyper-util's
/// `client::proxy::matcher::win::with_system`.
#[cfg(windows)]
fn os_bypass_list() -> Option<String> {
    let settings = windows_registry::CURRENT_USER
        .open(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
        .ok()?;
    if settings.get_u32("ProxyEnable").unwrap_or(0) == 0 {
        return None;
    }
    let raw = settings.get_string("ProxyOverride").ok()?;
    Some(
        raw.split(';')
            .map(str::trim)
            .collect::<Vec<_>>()
            .join(",")
            .replace("*.", ""),
    )
}

#[cfg(not(windows))]
fn os_bypass_list() -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::with_loopback;

    #[test]
    fn loopback_alone_when_nothing_was_set() {
        assert_eq!(with_loopback(None), "localhost,127.0.0.0/8,::1");
    }

    #[test]
    fn keeps_existing_entries_first_and_skips_ones_already_there() {
        assert_eq!(
            with_loopback(Some(" corp.example , LOCALHOST,,<local>".to_string())),
            "corp.example,LOCALHOST,<local>,127.0.0.0/8,::1"
        );
    }
}
