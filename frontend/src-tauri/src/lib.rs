use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_window_state::StateFlags;

pub mod commands;
mod directory_drop;
#[cfg(target_os = "windows")]
mod shell_print;
mod state;
mod utils;

use commands::connection::apply_provisioning_if_present;
use commands::{
    add_opened_file, build_main_window, can_install_updates, cancel_browser_login,
    check_for_update, cleanup_backend, clear_auth_token, clear_opened_files, clear_refresh_token,
    clear_user_info, download_and_install_update, editor_window_count, file_disk_state,
    forward_files_to_window, get_app_version, get_auth_token, get_backend_port,
    get_connection_config, get_desktop_license, get_desktop_os, get_license_update_block,
    get_opened_files, get_refresh_token, get_remove_missing_recent_files, get_update_mode,
    get_user_info, is_default_pdf_handler, is_first_launch, login, open_files_in_new_window,
    open_in_new_window, pop_opened_files, pop_window_file_ids, print_pdf_file_native,
    proxy_local_pdf_request, release_window_watches, remember_theme_mode, reset_setup_completion,
    restart_app, save_auth_token, save_refresh_token, save_user_info, set_as_default_pdf_handler,
    set_connection_mode, set_remove_missing_recent_files, set_update_mode, start_backend,
    start_company_sso_login, start_oauth_login, target_window_label, unwatch_disk_paths,
    watch_disk_paths, MAIN_WINDOW_LABEL,
};
use state::connection_state::AppConnectionState;
use tauri_plugin_deep_link::DeepLinkExt;
use utils::{add_log, get_tauri_logs};

fn redact_deep_link_for_log(raw: &str) -> String {
    let Ok(mut url) = tauri::Url::parse(raw) else {
        return raw.to_string();
    };
    if url.scheme() != "stirlingpdf" {
        return raw.to_string();
    }
    let had_query = url.query().is_some();
    let had_fragment = url.fragment().is_some();
    url.set_query(None);
    url.set_fragment(None);
    let mut redacted = url.to_string();
    if had_query {
        redacted.push_str("?<redacted>");
    }
    if had_fragment {
        redacted.push_str("#<redacted>");
    }
    redacted
}

fn dispatch_deep_link(app: &AppHandle, url: &str) {
    add_log(format!(
        "🔗 Dispatching deep link: {}",
        redact_deep_link_for_log(url)
    ));
    let _ = app.emit("deep-link", url.to_string());

    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_focus();
        let _ = window.unminimize();
    }
}

struct DeepLinkHandoff {
    inner: std::sync::Mutex<DeepLinkHandoffInner>,
}

struct DeepLinkHandoffInner {
    ready: bool,
    startup: bool,
    pending: Vec<String>,
    dispatched: std::collections::HashSet<String>,
}

fn push_unique(target: &mut Vec<String>, url: &str) {
    if !target.iter().any(|existing| existing == url) {
        target.push(url.to_string());
    }
}

fn parse_launch_deep_links(args: &[String]) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter_map(|arg| tauri::Url::parse(arg).ok())
        .filter(|url| url.scheme() == "stirlingpdf")
        .map(|url| url.to_string())
        .collect()
}

#[tauri::command]
fn pop_pending_deep_links(app: AppHandle) -> Vec<String> {
    match app.try_state::<DeepLinkHandoff>() {
        Some(handoff) => std::mem::take(&mut handoff.inner.lock().unwrap().pending),
        None => Vec::new(),
    }
}

#[tauri::command]
fn requeue_pending_deep_links(app: AppHandle, urls: Vec<String>) {
    if urls.is_empty() {
        return;
    }
    if let Some(handoff) = app.try_state::<DeepLinkHandoff>() {
        let mut inner = handoff.inner.lock().unwrap();
        for url in urls.into_iter().rev() {
            if !inner.pending.contains(&url) {
                inner.pending.insert(0, url);
            }
        }
    }
}

// Extract existing file paths from CLI args (skips the executable name).
fn parse_launch_files(args: &[String]) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|arg| std::path::Path::new(arg).exists())
        .cloned()
        .collect()
}

const ONEDRIVE_PICKER_HOST_SUFFIXES: &[&str] = &[
    ".sharepoint.com",
    ".sharepoint.us",
    ".sharepoint-mil.us",
    ".sharepoint.de",
    ".sharepoint.cn",
];

fn is_onedrive_picker_url(url: &tauri::Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    match url.host_str() {
        Some("onedrive.live.com") => true,
        Some(host) => ONEDRIVE_PICKER_HOST_SUFFIXES
            .iter()
            .any(|suffix| host.ends_with(suffix)),
        None => false,
    }
}

// URLs the webview is allowed to show: the bundled app and dev server only.
// Anything else (file://, https://...) must never replace the app UI.
fn is_app_url(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "blob" | "data" => true,
        "http" | "https" => matches!(
            url.host_str(),
            Some("tauri.localhost") | Some("localhost") | Some("127.0.0.1")
        ),
        _ => false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Explorer's Print and drag-to-printer verbs: print and exit before any window,
    // backend or single-instance handling starts.
    #[cfg(target_os = "windows")]
    {
        let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
        if let Some(request) = shell_print::parse(&args) {
            std::process::exit(shell_print::run(request));
        }
    }

    // WebKitGTK's DMA-BUF renderer crashes the web process on NVIDIA and some
    // Wayland stacks (blank window, app dying on tool switch). Opt out unless overridden.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    tauri::Builder::default()
    // Registered first, as upstream requires, so a second launch exits before other plugins start
    .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
      // Runs in the existing instance when a second launch is attempted
      // (e.g. "open with" / double-click while the app is running).
      let logged_args: Vec<String> = args
        .iter()
        .map(|arg| redact_deep_link_for_log(arg))
        .collect();
      add_log(format!("📂 Second instance detected with args: {:?}", logged_args));

      // Single-instance is served before the deep-link plugin initializes, so a
      // second launch in that window finds no DeepLink state and the plugin skips
      // URL forwarding. The handoff mutex decides atomically: queue until setup
      // marks ready, dedupe against plugin-handled dispatches during startup,
      // and do nothing after startup (the plugin wrapper owns live launches).
      let deep_link_urls = parse_launch_deep_links(&args);
      if !deep_link_urls.is_empty() {
        let mut dispatch_now: Vec<String> = Vec::new();
        match app.try_state::<DeepLinkHandoff>() {
          Some(handoff) => {
            let mut inner = handoff.inner.lock().unwrap();
            if !inner.ready {
              for url in deep_link_urls {
                push_unique(&mut inner.pending, &url);
              }
            } else if inner.startup {
              for url in deep_link_urls {
                if inner.dispatched.insert(url.clone()) {
                  push_unique(&mut inner.pending, &url);
                  dispatch_now.push(url);
                }
              }
            }
          }
          None => add_log(
            "Deep-link handoff unavailable; launch arguments dropped".to_string(),
          ),
        }
        for url in &dispatch_now {
          dispatch_deep_link(app, url);
        }
      }

      let files = parse_launch_files(&args);
      // Route to the window the user is in (focused -> main -> any) so opens
      // consolidate into one window instead of spawning a new one.
      let label = target_window_label(app).unwrap_or_else(|| MAIN_WINDOW_LABEL.to_string());

      if !files.is_empty() {
        add_log(format!("📂 Forwarding {} file(s) to existing window '{}'", files.len(), label));
        forward_files_to_window(app, &label, files);
      } else if let Some(window) = app.get_webview_window(&label) {
        // No files: just bring the app to the front.
        let _ = window.set_focus();
        let _ = window.unminimize();
      }
    }))
    .plugin(
      // Dropping a file outside a dropzone makes WebKit navigate the webview to
      // that file, killing the app UI and its close handler (window becomes
      // unclosable). Block every off-app navigation at the Rust layer.
      tauri::plugin::Builder::<tauri::Wry, ()>::new("navigation-guard")
        .on_navigation(|_webview, url| {
          let allowed = is_app_url(url) || is_onedrive_picker_url(url);
          if !allowed {
            add_log(format!("🚫 Blocked webview navigation to: {}", url));
          }
          allowed
        })
        .build()
    )
    .plugin(
      tauri_plugin_log::Builder::new()
        .level(log::LevelFilter::Info)
        .build()
    )
    .plugin(tauri_plugin_opener::init())
    .plugin(directory_drop::init())
    .plugin(tauri_plugin_shell::init())
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_http::init())
    .plugin(tauri_plugin_store::Builder::new().build())
    .plugin(tauri_plugin_deep_link::init())
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(
      tauri_plugin_window_state::Builder::default()
        .with_state_flags(StateFlags::all() & !StateFlags::DECORATIONS)
        .build()
    )
    .manage(AppConnectionState::default())
    .manage(DeepLinkHandoff {
      inner: std::sync::Mutex::new(DeepLinkHandoffInner {
        ready: false,
        startup: true,
        pending: Vec::new(),
        dispatched: std::collections::HashSet::new(),
      }),
    })
    .setup(|app| {
      add_log("🚀 Tauri app setup started".to_string());
      // Drag-and-drop behaviour differs between WebView2 releases.
      match tauri::webview_version() {
        Ok(version) => add_log(format!("🌐 WebView version {}", version)),
        Err(err) => add_log(format!("⚠️ Could not read the WebView version: {}", err)),
      }

      if let Err(err) = apply_provisioning_if_present(app.handle()) {
        add_log(format!("⚠️ Failed to apply provisioning file: {}", err));
        let handle = app.handle().clone();
        app.dialog()
          .message(format!(
            "Stirling PDF could not apply your managed settings and cannot start.\n\n{err}\n\nContact your administrator to correct the provisioning file or restore access to the settings store, then restart Stirling PDF."
          ))
          .title("Stirling PDF — managed settings error")
          .kind(MessageDialogKind::Error)
          .show(move |_| handle.exit(1));
        // Keep the event loop alive for the dialog, without opening the workspace or backend.
        return Ok(());
      }

      // The main window is built here, not in tauri.conf.json, so its chrome
      // (decorations, macOS overlay title bar, traffic-light inset) lives with
      // the spawned-window chrome in window.rs. Created first so the deep-link
      // and file-open handling below can target it.
      if let Err(err) = build_main_window(app.handle()) {
        add_log(format!("❌ Failed to build main window: {}", err));
        // No fallback window exists, so abort startup rather than run headless
        // (on frameless Windows a windowless app has no way to be closed).
        return Err(err.into());
      }

      // Files passed on the command line at first launch load into the main
      // window once the frontend mounts.
      let args: Vec<String> = std::env::args().collect();
      for path in parse_launch_files(&args) {
        add_log(format!("📂 Initial file from command line: {}", path));
        add_opened_file(path);
      }

      {
        let app_handle = app.handle();
        // On macOS the plugin registers schemes via bundle metadata, so runtime registration is required only on Windows/Linux
        #[cfg(any(target_os = "linux", target_os = "windows"))]
        if let Err(err) = app_handle.deep_link().register_all() {
          add_log(format!("⚠️ Failed to register deep link handler: {}", err));
        }

        if let Ok(Some(urls)) = app_handle.deep_link().get_current() {
          let initial_handle = app_handle.clone();
          for url in urls {
            let url_str = url.to_string();
            if let Some(handoff) = app_handle.try_state::<DeepLinkHandoff>() {
              let mut inner = handoff.inner.lock().unwrap();
              push_unique(&mut inner.pending, &url_str);
              inner.dispatched.insert(url_str.clone());
            }
            dispatch_deep_link(&initial_handle, &url_str);
          }
        }

        let event_app_handle = app_handle.clone();
        app_handle.deep_link().on_open_url(move |event| {
          for url in event.urls() {
            let url = url.to_string();
            let should_dispatch =
              match event_app_handle.try_state::<DeepLinkHandoff>() {
                Some(handoff) => {
                  let mut inner = handoff.inner.lock().unwrap();
                  if !inner.startup {
                    true
                  } else if inner.dispatched.insert(url.clone()) {
                    push_unique(&mut inner.pending, &url);
                    true
                  } else {
                    false
                  }
                }
                None => true,
              };
            if should_dispatch {
              dispatch_deep_link(&event_app_handle, &url);
            }
          }
        });

        if let Some(handoff) = app_handle.try_state::<DeepLinkHandoff>() {
          handoff.inner.lock().unwrap().ready = true;
        }
      }

      if let Some(handoff) = app.handle().try_state::<DeepLinkHandoff>() {
        let mut inner = handoff.inner.lock().unwrap();
        inner.startup = false;
        inner.dispatched.clear();
      }

      // Start backend immediately, non-blocking
      let app_handle = app.handle().clone();

      tauri::async_runtime::spawn(async move {
        add_log("🚀 Starting bundled backend in background".to_string());
        let connection_state = app_handle.state::<AppConnectionState>();
        if let Err(e) = commands::backend::start_backend(app_handle.clone(), connection_state).await {
          add_log(format!("⚠️ Backend start failed: {}", e));
        }
      });

      add_log("🔍 DEBUG: Setup completed".to_string());
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      start_backend,
      get_backend_port,
      get_opened_files,
      commands::file_drop::resolve_dropped_file_paths,
      commands::file_drop::install_drag_capture,
      commands::file_drop::log_drop_diagnostic,
      pop_opened_files,
      clear_opened_files,
      file_disk_state,
      commands::files::publish_processing_file,
      commands::file_lock::holds_writable_lock,
      commands::file_lock::write_locked_file,
      watch_disk_paths,
      unwatch_disk_paths,
      open_in_new_window,
      open_files_in_new_window,
      pop_window_file_ids,
      remember_theme_mode,
      editor_window_count,
      get_tauri_logs,
      get_connection_config,
      get_desktop_license,
      get_license_update_block,
      set_connection_mode,
      is_default_pdf_handler,
      set_as_default_pdf_handler,
      is_first_launch,
      reset_setup_completion,
      login,
      proxy_local_pdf_request,
      save_auth_token,
      get_auth_token,
      clear_auth_token,
      save_refresh_token,
      get_refresh_token,
      clear_refresh_token,
      save_user_info,
      get_user_info,
      clear_user_info,
      start_oauth_login,
      start_company_sso_login,
      cancel_browser_login,
      get_desktop_os,
      print_pdf_file_native,
      can_install_updates,
      check_for_update,
      download_and_install_update,
      get_app_version,
      get_update_mode,
      set_update_mode,
      get_remove_missing_recent_files,
      set_remove_missing_recent_files,
      restart_app,
      commands::fonts::list_system_fonts,
      commands::fonts::read_system_font,
      pop_pending_deep_links,
      requeue_pending_deep_links,
    ])
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app_handle, event| {
      match event {
        RunEvent::ExitRequested { .. } => {
          add_log("🔄 App exit requested, cleaning up...".to_string());
          cleanup_backend();
          // Use Tauri's built-in cleanup
          app_handle.cleanup_before_exit();
        }
        // Logoff and Restart Manager exit without ExitRequested (tao exits on WM_ENDSESSION)
        RunEvent::Exit => {
          cleanup_backend();
        }
        RunEvent::WindowEvent { event: WindowEvent::CloseRequested {.. }, label, .. } => {
          add_log("🔄 Window close requested (will cleanup on actual exit)...".to_string());
          // Don't cleanup here - let JavaScript handler prevent close if needed
          // Backend cleanup happens in ExitRequested when window actually closes
          //
          // Failsafe: if the webview somehow left the app (JS close handler gone,
          // window would stay open forever), destroy the window directly.
          if let Some(window) = app_handle.get_webview_window(&label) {
            let off_app = window.url().map(|u| !is_app_url(&u)).unwrap_or(false);
            if off_app {
              add_log(format!("🚨 Webview '{}' is off-app, destroying window directly", label));
              let _ = window.destroy();
            }
          }
        }
        RunEvent::WindowEvent { event: WindowEvent::Destroyed, label, .. } => {
          release_window_watches(app_handle, &label);
        }
        RunEvent::WindowEvent { event: WindowEvent::DragDrop(drag_drop_event), label, .. } => {
          use tauri::DragDropEvent;
          if let DragDropEvent::Drop { paths, .. } = drag_drop_event {
            add_log(format!("📂 Files dropped on window '{}': {:?}", label, paths));
            let file_paths: Vec<String> = paths
              .iter()
              .filter_map(|p| p.to_str().map(|s| s.to_string()))
              .collect();

            // Route to the window the file was actually dropped on.
            if !file_paths.is_empty() {
              forward_files_to_window(app_handle, &label, file_paths);
            }
          }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
          use urlencoding::decode;

          add_log(format!("📂 Tauri file opened event: {:?}", urls));
          let file_paths: Vec<String> = urls
            .iter()
            .filter_map(|url| {
              let url_str = url.as_str();
              if !url_str.starts_with("file://") {
                return None;
              }
              let encoded = url_str.strip_prefix("file://").unwrap_or(url_str);
              // Decode URL-encoded characters (%20 -> space, etc.)
              match decode(encoded) {
                Ok(decoded) => Some(decoded.into_owned()),
                Err(e) => {
                  add_log(format!("⚠️ Failed to decode file path: {} - {}", encoded, e));
                  Some(encoded.to_string())
                }
              }
            })
            .collect();

          if !file_paths.is_empty() {
            // Route to the window the user is in (focused -> main -> any).
            let label = target_window_label(app_handle).unwrap_or_else(|| MAIN_WINDOW_LABEL.to_string());
            forward_files_to_window(app_handle, &label, file_paths);
          }
        }
        _ => {}
      }
    });
}

#[cfg(test)]
mod tests {
    use super::{is_app_url, is_onedrive_picker_url};

    fn picker(raw: &str) -> bool {
        is_onedrive_picker_url(&tauri::Url::parse(raw).expect("valid url"))
    }

    #[test]
    fn allows_the_onedrive_picker_iframe() {
        assert!(picker(
            "https://contoso-my.sharepoint.com/_layouts/15/FilePicker.aspx?x=1"
        ));
        assert!(picker(
            "https://contoso.sharepoint.us/_layouts/15/FilePicker.aspx"
        ));
        assert!(picker("https://onedrive.live.com/picker"));
    }

    #[test]
    fn picker_allowance_is_https_microsoft_hosts_only() {
        assert!(!picker(
            "http://contoso-my.sharepoint.com/_layouts/15/FilePicker.aspx"
        ));
        assert!(!picker("https://contoso.sharepoint.com.evil.test/"));
        assert!(!picker("https://evilsharepoint.com/"));
        assert!(!picker("https://onedrive.live.com.evil.test/"));
        assert!(!picker("file:///Users/me/report.pdf"));
    }

    fn allows(raw: &str) -> bool {
        is_app_url(&tauri::Url::parse(raw).expect("valid url"))
    }

    #[test]
    fn allows_bundled_app_and_dev_server() {
        assert!(allows("tauri://localhost/index.html"));
        assert!(allows("http://tauri.localhost/"));
        assert!(allows("http://localhost:5173/"));
        assert!(allows("http://127.0.0.1:8080/api"));
        assert!(allows("about:blank"));
        assert!(allows("blob:http://localhost:5173/abc"));
        assert!(allows("data:text/html,hi"));
    }

    #[test]
    fn blocks_dropped_files() {
        // The #6872 lockup: webview navigating to a dropped PDF.
        assert!(!allows("file:///C:/Users/me/report.pdf"));
        assert!(!allows("file:///home/me/report.pdf"));
    }

    #[test]
    fn parse_launch_deep_links_keeps_only_scheme_urls() {
        let args = vec![
            "Stirling PDF".to_string(),
            "stirlingpdf://auth#access_token=x".to_string(),
            "/tmp/report.pdf".to_string(),
            "https://example.com/".to_string(),
        ];
        assert_eq!(
            super::parse_launch_deep_links(&args),
            vec!["stirlingpdf://auth#access_token=x"]
        );
        assert!(super::parse_launch_deep_links(&args[..1]).is_empty());
    }

    #[test]
    fn redact_deep_link_for_log_strips_query_and_fragment() {
        assert_eq!(
            super::redact_deep_link_for_log(
                "stirlingpdf://auth?code=abc#access_token=secret&type=magiclink"
            ),
            "stirlingpdf://auth?<redacted>#<redacted>"
        );
        assert_eq!(
            super::redact_deep_link_for_log("stirlingpdf://auth"),
            "stirlingpdf://auth"
        );
        assert_eq!(
            super::redact_deep_link_for_log("/tmp/report.pdf"),
            "/tmp/report.pdf"
        );
    }

    #[test]
    fn blocks_remote_origins() {
        assert!(!allows("https://example.com/"));
        assert!(!allows("http://evil.test/"));
        // Look-alike hosts must not slip past the allowlist.
        assert!(!allows("https://localhost.evil.test/"));
        assert!(!allows("https://nottauri.localhost.evil.test/"));
    }
}
