//! With a proxy configured, the shell's reqwest clients must still reach the bundled backend on
//! loopback directly. The fake proxy answers every request itself, as a remote corporate proxy
//! that cannot reach this machine would.

use std::io::{Read, Write};
use std::net::TcpListener;

use tauri_plugin_http::reqwest::{redirect::Policy, Client};

fn serve(body: &'static str) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(response.as_bytes());
        }
    });
    port
}

async fn body_of(client: &Client, url: &str) -> String {
    match client.get(url).send().await {
        Ok(response) => response.text().await.unwrap_or_default(),
        Err(error) => format!("error: {error}"),
    }
}

// One test: it sets process-wide environment variables.
#[test]
fn loopback_goes_direct_and_other_hosts_keep_the_proxy() {
    let proxy_port = serve("proxy");
    let backend_port = serve("backend");
    std::env::set_var("HTTP_PROXY", format!("http://127.0.0.1:{proxy_port}"));
    std::env::set_var("NO_PROXY", "direct.invalid");

    app_lib::proxy_env::keep_loopback_direct();

    tauri::async_runtime::block_on(async {
        // As tauri-plugin-http builds them, and as local_proxy.rs does.
        let clients = [
            Client::builder().build().unwrap(),
            Client::builder().redirect(Policy::none()).build().unwrap(),
        ];
        for client in &clients {
            for host in ["127.0.0.1", "localhost"] {
                let url = format!("http://{host}:{backend_port}/");
                assert_eq!(body_of(client, &url).await, "backend", "{url}");
            }
            assert_eq!(body_of(client, "http://upstream.invalid/").await, "proxy");
            assert_ne!(body_of(client, "http://direct.invalid/").await, "proxy");
        }
    });
}
