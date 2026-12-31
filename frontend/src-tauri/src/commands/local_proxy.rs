//! Fast-path transport for binary traffic to the bundled backend or configured
//! self-hosted server.
//!
//! `@tauri-apps/plugin-http` marshals request/response bodies across the IPC
//! bridge as a JSON array of per-byte numbers (~3.5x size bloat plus heavy GC),
//! which is painful for large PDF uploads/downloads. This command moves the
//! raw bytes across IPC as `InvokeBody::Raw` instead, carrying the request and
//! response metadata in a small length-prefixed frame alongside the untouched
//! body:
//!
//! ```text
//!   frame = [u32 BE meta_len][meta JSON (utf-8)][raw body bytes]
//! ```
//!
//! It is intentionally scoped to loopback URLs and the configured self-hosted
//! server URL from `AppConnectionState`, and the shared client disables
//! redirects, so it can never be used as a general outbound request primitive —
//! a 3xx pointing off-host is not followed (no SSRF / arbitrary-URL fetch).

use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;
use tauri_plugin_http::reqwest::header::{HeaderName, HeaderValue};
use tauri_plugin_http::reqwest::{redirect::Policy, Client, Method};
use url::{Host, Url};

use crate::state::connection_state::{AppConnectionState, ConnectionMode};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProxyRequestMeta {
    method: String,
    url: String,
    headers: Vec<(String, String)>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProxyResponseMeta {
    status: u16,
    status_text: String,
    headers: Vec<(String, String)>,
}

/// Process-wide client: pools connections / keeps them alive across the many
/// calls a session makes, accepts self-signed certs for self-hosted servers
/// (matching `tauriHttpClient`), and disables redirects so the allowlist
/// can't be escaped via a 3xx `Location` to another host.
fn http_client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .redirect(Policy::none())
            .danger_accept_invalid_certs(true)
            .build()
            .expect("failed to build local-proxy reqwest client")
    })
}

/// Parsing to an `IpAddr` covers all of 127.0.0.0/8 and `::1` in any spelling,
/// rather than matching a few exact strings.
fn is_loopback_host(url: &Url) -> bool {
    match url.host() {
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        Some(Host::Domain(domain)) => domain.eq_ignore_ascii_case("localhost"),
        None => false,
    }
}

fn configured_self_hosted_url(state: &AppConnectionState) -> Option<String> {
    let conn_state = state.0.lock().ok()?;
    if conn_state.mode == ConnectionMode::SelfHosted {
        conn_state.server_config.as_ref().map(|cfg| cfg.url.clone())
    } else {
        None
    }
}

/// Only loopback URLs and URLs within the configured self-hosted server are
/// permitted — this is not a general HTTP proxy.
fn is_allowed_target(url: &Url, configured_server_url: Option<&str>) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    if is_loopback_host(url) {
        return true;
    }
    let Some(server_url) = configured_server_url else {
        return false;
    };
    let Ok(base) = Url::parse(server_url.trim()) else {
        return false;
    };
    if !matches!(base.scheme(), "http" | "https") || url.origin() != base.origin() {
        return false;
    }
    let prefix = base.path().trim_end_matches('/');
    prefix.is_empty()
        || url.path() == prefix
        || url
            .path()
            .strip_prefix(prefix)
            .is_some_and(|rest| rest.starts_with('/'))
}

const TRANSPORT_ERROR_PREFIX: &str = "proxy_local_pdf_request: transport: ";
const NETWORK_ERROR_PREFIX: &str = "proxy_local_pdf_request: network: ";

fn transport_error(detail: impl std::fmt::Display) -> String {
    format!("{TRANSPORT_ERROR_PREFIX}{detail}")
}

fn network_error(err: &dyn std::error::Error) -> String {
    let mut message = format!("{NETWORK_ERROR_PREFIX}{err}");
    let mut source = err.source();
    while let Some(cause) = source {
        message.push_str(": ");
        message.push_str(&cause.to_string());
        source = cause.source();
    }
    message
}

fn parse_request_frame(frame: &[u8]) -> Result<(ProxyRequestMeta, Vec<u8>), String> {
    if frame.len() < 4 {
        return Err(transport_error("frame too short"));
    }
    let meta_len = u32::from_be_bytes([frame[0], frame[1], frame[2], frame[3]]) as usize;
    let meta_end = 4usize
        .checked_add(meta_len)
        .ok_or_else(|| transport_error("meta length overflow"))?;
    if frame.len() < meta_end {
        return Err(transport_error("frame truncated"));
    }

    let meta: ProxyRequestMeta =
        serde_json::from_slice(&frame[4..meta_end]).map_err(transport_error)?;
    let body = frame[meta_end..].to_vec();
    Ok((meta, body))
}

/// Proxy a single request to the bundled localhost backend or configured
/// self-hosted server, moving the body as raw bytes instead of the plugin-http
/// number-array. See the module docs for the frame layout.
#[tauri::command]
pub async fn proxy_local_pdf_request(
    request: Request<'_>,
    state: State<'_, AppConnectionState>,
) -> Result<Response, String> {
    let frame = match request.body() {
        InvokeBody::Raw(bytes) => bytes,
        InvokeBody::Json(_) => {
            return Err(transport_error("expected a raw body"));
        }
    };

    let (meta, body) = parse_request_frame(frame)?;

    let url = Url::parse(&meta.url).map_err(transport_error)?;
    let configured_server_url = configured_self_hosted_url(&state);
    if !is_allowed_target(&url, configured_server_url.as_deref()) {
        return Err(transport_error(format!(
            "refusing disallowed url: {}",
            meta.url
        )));
    }
    let method = Method::from_bytes(meta.method.as_bytes()).map_err(transport_error)?;

    let mut builder = http_client().request(method, url);
    for (name, value) in &meta.headers {
        // Build the header explicitly and skip any invalid pair, rather than
        // letting one malformed header fail the whole request opaquely at send().
        if let (Ok(header_name), Ok(header_value)) = (
            HeaderName::from_bytes(name.as_bytes()),
            HeaderValue::from_str(value),
        ) {
            builder = builder.header(header_name, header_value);
        }
    }
    if !body.is_empty() {
        builder = builder.body(body);
    }

    let response = builder.send().await.map_err(|e| network_error(&e))?;
    let status = response.status();
    let status_text = status.canonical_reason().unwrap_or("").to_string();
    let headers: Vec<(String, String)> = response
        .headers()
        .iter()
        .filter_map(|(name, value)| {
            value
                .to_str()
                .ok()
                .map(|v| (name.as_str().to_string(), v.to_string()))
        })
        .collect();
    let body_bytes = response.bytes().await.map_err(|e| network_error(&e))?;

    let meta_out = ProxyResponseMeta {
        status: status.as_u16(),
        status_text,
        headers,
    };
    let meta_json = serde_json::to_vec(&meta_out).map_err(transport_error)?;

    let mut out = Vec::with_capacity(4 + meta_json.len() + body_bytes.len());
    out.extend_from_slice(&(meta_json.len() as u32).to_be_bytes());
    out.extend_from_slice(&meta_json);
    out.extend_from_slice(&body_bytes);

    Ok(Response::new(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::connection_state::{ConnectionState, ServerConfig};

    fn allows(raw: &str, configured: Option<&str>) -> bool {
        let url = Url::parse(raw).expect("valid url");
        is_allowed_target(&url, configured)
    }

    #[test]
    fn allows_loopback_without_configured_server() {
        assert!(allows(
            "http://127.0.0.1:8080/api/v1/misc/compress-pdf",
            None
        ));
        assert!(allows(
            "http://localhost:62994/api/v1/misc/compress-pdf",
            None
        ));
        assert!(allows("http://[::1]:8080/api/v1/misc/compress-pdf", None));
    }

    #[test]
    fn allows_configured_self_hosted_server_and_rejects_other_hosts() {
        let server = Some("http://192.168.1.10:8080");
        assert!(allows(
            "http://192.168.1.10:8080/api/v1/misc/compress-pdf",
            server
        ));
        assert!(!allows(
            "http://192.168.1.11:8080/api/v1/misc/compress-pdf",
            server
        ));
        assert!(!allows(
            "http://192.168.1.10:9090/api/v1/misc/compress-pdf",
            server
        ));
        assert!(!allows(
            "https://192.168.1.10:8080/api/v1/misc/compress-pdf",
            server
        ));
        assert!(!allows("http://169.254.169.254/latest/meta-data/", server));
        assert!(!allows(
            "http://192.168.1.10:8080/api/v1/misc/compress-pdf",
            None
        ));
    }

    #[test]
    fn normalizes_default_ports_and_enforces_base_path() {
        assert!(allows(
            "https://pdf.example.com/api/v1/misc/compress-pdf",
            Some("https://pdf.example.com:443/")
        ));

        let subpath = Some("https://pdf.example.com/stirling/");
        assert!(allows(
            "https://pdf.example.com/stirling/api/v1/misc/compress-pdf",
            subpath
        ));
        assert!(!allows("https://pdf.example.com/other/api", subpath));
        assert!(!allows(
            "https://pdf.example.com/stirling-other/api/v1/misc/compress-pdf",
            subpath
        ));
    }

    #[test]
    fn rejects_non_http_schemes() {
        assert!(!allows("file://localhost/etc/passwd", None));
        assert!(!allows(
            "ftp://192.168.1.10:8080/file.pdf",
            Some("http://192.168.1.10:8080")
        ));
    }

    #[test]
    fn configured_url_only_applies_in_self_hosted_mode() {
        let self_hosted = AppConnectionState(std::sync::Mutex::new(ConnectionState {
            mode: ConnectionMode::SelfHosted,
            server_config: Some(ServerConfig {
                url: "http://192.168.1.10:8080".into(),
            }),
            lock_connection_mode: false,
        }));
        assert_eq!(
            configured_self_hosted_url(&self_hosted).as_deref(),
            Some("http://192.168.1.10:8080")
        );

        let saas = AppConnectionState(std::sync::Mutex::new(ConnectionState {
            mode: ConnectionMode::SaaS,
            server_config: Some(ServerConfig {
                url: "https://cloud.example.com".into(),
            }),
            lock_connection_mode: false,
        }));
        assert_eq!(configured_self_hosted_url(&saas), None);

        let local = AppConnectionState(std::sync::Mutex::new(ConnectionState {
            mode: ConnectionMode::Local,
            server_config: Some(ServerConfig {
                url: "http://192.168.1.10:8080".into(),
            }),
            lock_connection_mode: false,
        }));
        assert_eq!(configured_self_hosted_url(&local), None);
    }

    #[test]
    fn distinguishes_transport_and_network_errors() {
        let short_err = parse_request_frame(&[0, 1]).err().unwrap();
        assert!(short_err.starts_with(TRANSPORT_ERROR_PREFIX));

        let truncated_err = parse_request_frame(&[0, 0, 0, 10, b'{']).err().unwrap();
        assert!(truncated_err.starts_with(TRANSPORT_ERROR_PREFIX));

        let bad_json_err = parse_request_frame(&[0, 0, 0, 1, b'{']).err().unwrap();
        assert!(bad_json_err.starts_with(TRANSPORT_ERROR_PREFIX));

        let io_err =
            std::io::Error::new(std::io::ErrorKind::ConnectionRefused, "connection refused");
        let net_err = network_error(&io_err);
        assert!(net_err.starts_with(NETWORK_ERROR_PREFIX));
        assert!(!net_err.starts_with(TRANSPORT_ERROR_PREFIX));
        assert!(net_err.contains("connection refused"));
    }
}
