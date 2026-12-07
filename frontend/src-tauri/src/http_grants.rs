//! The page's native fetch (tauri-plugin-http) skips CORS, so unscoped it could read any
//! service the machine can reach. It is held to what the app itself talks to: Stirling
//! Cloud in the capability file, plus the bundled backend's port and the self-hosted
//! server the user connected to, added here once each is known. A capability cannot be
//! withdrawn at run time, so these accumulate until the app restarts.

use crate::utils::add_log;
use serde::Deserialize;
use std::time::Duration;
use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, Manager, Runtime};
use url::Url;

const APP_WINDOWS: [&str; 2] = ["main", "main-*"];

fn allow_fetch<R: Runtime>(app: &AppHandle<R>, identifier: &str, origins: Vec<String>) {
    let allowed = origins
        .into_iter()
        .map(|origin| serde_json::json!({ "url": origin }))
        .collect();
    let capability = CapabilityBuilder::new(identifier)
        .windows(APP_WINDOWS)
        .permission_scoped("http:allow-fetch", allowed, Vec::<serde_json::Value>::new());
    if let Err(error) = app.add_capability(capability) {
        add_log(format!(
            "Could not allow requests for {}: {}",
            identifier, error
        ));
    }
}

/// Lets the page reach the bundled backend on the port it started on, and no other
/// local port.
pub fn allow_backend_port<R: Runtime>(app: &AppHandle<R>, port: u16) {
    allow_fetch(
        app,
        "http-bundled-backend",
        vec![
            format!("http://localhost:{port}"),
            format!("http://127.0.0.1:{port}"),
        ],
    );
}

/// The origin to allow for a self-hosted server URL: http(s) only.
fn server_origin(server_url: &str) -> Option<String> {
    let url = Url::parse(server_url).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.origin().ascii_serialization())
}

/// Lets the page reach the self-hosted server the user connected to.
pub fn allow_server<R: Runtime>(app: &AppHandle<R>, server_url: &str) {
    match server_origin(server_url) {
        Some(origin) => allow_fetch(app, "http-self-hosted-server", vec![origin]),
        None => add_log(format!(
            "Not allowing requests to server URL {}",
            server_url
        )),
    }
}

/// Dev builds run SaaS and self-hosted backends on this machine on ports of their own.
#[cfg(debug_assertions)]
pub fn allow_local_dev_servers<R: Runtime>(app: &AppHandle<R>) {
    allow_fetch(
        app,
        "http-dev-local-servers",
        vec![
            "http://localhost:*".to_string(),
            "http://127.0.0.1:*".to_string(),
        ],
    );
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeRequest {
    url: String,
    head: bool,
    connect_timeout_ms: u64,
    accept_invalid_certs: bool,
    user_agent: Option<String>,
}

fn error_chain(error: &dyn std::error::Error) -> String {
    let mut message = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        message.push_str(": ");
        message.push_str(&cause.to_string());
        source = cause.source();
    }
    message
}

/// The HTTP status a request to `url` gets, never its body, so server setup can test
/// any address the user types without the page reading whatever answers. Errors carry
/// their whole cause chain, which the setup diagnostics sort into TLS, DNS and timeout.
#[tauri::command]
pub async fn probe_url(request: ProbeRequest) -> Result<u16, String> {
    let url = Url::parse(&request.url).map_err(|error| error.to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("Unsupported URL scheme: {}", url.scheme()));
    }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(request.connect_timeout_ms))
        .danger_accept_invalid_certs(request.accept_invalid_certs)
        .build()
        .map_err(|error| error_chain(&error))?;
    let mut builder = if request.head {
        client.head(url)
    } else {
        client.get(url)
    };
    if let Some(user_agent) = request.user_agent {
        builder = builder.header(reqwest::header::USER_AGENT, user_agent);
    }
    let response = builder.send().await.map_err(|error| error_chain(&error))?;
    Ok(response.status().as_u16())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_only_the_origin_of_a_server_url() {
        assert_eq!(
            server_origin("https://pdf.example.com:8443/stirling/login").as_deref(),
            Some("https://pdf.example.com:8443")
        );
        assert_eq!(
            server_origin("http://192.168.1.20").as_deref(),
            Some("http://192.168.1.20")
        );
    }

    #[test]
    fn refuses_server_urls_that_are_not_http() {
        assert_eq!(server_origin("file:///etc/passwd"), None);
        assert_eq!(server_origin("not a url"), None);
    }
}
