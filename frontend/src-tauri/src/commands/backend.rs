use crate::state::connection_state::{AppConnectionState, ConnectionMode};
use crate::utils::{add_log, app_data_dir};
#[cfg(any(target_os = "macos", target_os = "linux"))]
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;
use tauri_plugin_shell::ShellExt;

/// Flags for the embedded server. G1 is the JDK 25 default, but the periodic
/// collection is not: it lets an idle app hand heap pages back instead of
/// holding the startup peak for the whole session.
const BACKEND_JVM_FLAGS: &[&str] = &[
    "-XX:+UseG1GC",
    "-XX:MaxGCPauseMillis=200",
    "-XX:G1HeapRegionSize=4m",
    // G1's default young-gen ceiling (60% of 2 GB) lets the desktop backend
    // commit ~1 GB during UI startup, then hold it until the next periodic GC.
    "-XX:+UnlockExperimentalVMOptions",
    "-XX:G1NewSizePercent=2",
    "-XX:G1MaxNewSizePercent=10",
    "-XX:G1PeriodicGCInterval=30000",
    "-XX:MinHeapFreeRatio=10",
    "-XX:MaxHeapFreeRatio=70",
    "-XX:+UseStringDeduplication",
    "-XX:+UseCompactObjectHeaders",
    "-XX:+ExplicitGCInvokesConcurrent",
    // Desktop serves the SPA and has no public API consumers; keep the
    // OpenAPI/Swagger endpoints out of the local sidecar.
    "-Dspringdoc.api-docs.enabled=false",
    "-Dspringdoc.swagger-ui.enabled=false",
];

/// Aggressive page return for the native heap. Long desktop sessions keep
/// native buffers alive between operations, so retaining free extents costs
/// more than faulting them back in on the next allocation. The thread cache
/// stays enabled: jemalloc's tuning guide treats `tcache:false` as a
/// last-resort memory saving because every allocation then takes the arena
/// lock. Bounded per-thread caches cost a few hundred KB, not hundreds of MB.
#[cfg(any(target_os = "macos", target_os = "linux"))]
const DESKTOP_MALLOC_CONF: &str = "narenas:1,dirty_decay_ms:0,muzzy_decay_ms:0";

/// Mach-O builds default to the `je_` symbol prefix, which also renames the
/// configuration variable; ELF builds keep the upstream name.
#[cfg(target_os = "macos")]
const JEMALLOC_CONF_ENV: &str = "JE_MALLOC_CONF";
#[cfg(target_os = "linux")]
const JEMALLOC_CONF_ENV: &str = "MALLOC_CONF";

#[cfg(target_os = "macos")]
const PRELOAD_ENV: &str = "DYLD_INSERT_LIBRARIES";
#[cfg(target_os = "linux")]
const PRELOAD_ENV: &str = "LD_PRELOAD";

/// Resolves the bundled allocator. Windows has no dyld/LD_PRELOAD equivalent
/// for the JVM, so those builds fall through to the platform allocator.
fn bundled_jemalloc(resource_dir: &Path) -> Option<PathBuf> {
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = resource_dir;
        None
    }
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        let name = if cfg!(target_os = "macos") {
            "libjemalloc.dylib"
        } else {
            "libjemalloc.so.2"
        };
        let path = resource_dir.join("vendor").join("jemalloc").join(name);
        path.is_file().then_some(path)
    }
}

/// `STIRLING_USE_JEMALLOC=false` lets support rule the allocator out without a
/// rebuild. Any other value, including an unset variable, keeps the default.
fn jemalloc_requested() -> bool {
    jemalloc_requested_from(std::env::var("STIRLING_USE_JEMALLOC").ok().as_deref())
}

fn jemalloc_requested_from(value: Option<&str>) -> bool {
    !value
        .map(|value| value.eq_ignore_ascii_case("false"))
        .unwrap_or(false)
}

/// Keep a caller's explicit preload and append the bundled allocator. Replacing
/// the value would silently drop whatever the user or a tracer put there.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn append_preload(existing: Option<&OsStr>, path: &Path) -> OsString {
    let mut value = OsString::new();
    if let Some(existing) = existing.filter(|value| !value.is_empty()) {
        value.push(existing);
        value.push(":");
    }
    value.push(path);
    value
}

/// Removes shutdown markers left by previous sessions. The current path cannot
/// exist yet, so it is never a sweep target.
fn sweep_stale_shutdown_files(work_dir: &Path, keep: &Path) {
    let Ok(entries) = std::fs::read_dir(work_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path == keep {
            continue;
        }
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if name.starts_with(".backend-stop") {
            let _ = std::fs::remove_file(&path);
        }
    }
}

// Store backend process handle and port globally
static BACKEND_PROCESS: Mutex<Option<tauri_plugin_shell::process::CommandChild>> = Mutex::new(None);
static BACKEND_STARTING: Mutex<bool> = Mutex::new(false);
static BACKEND_PORT: Mutex<Option<u16>> = Mutex::new(None);
// Set by the event loop when the backend exits, so cleanup can wait for it.
static BACKEND_EXITED: AtomicBool = AtomicBool::new(true);
static BACKEND_SHUTDOWN_FILE: Mutex<Option<PathBuf>> = Mutex::new(None);

// Helper function to reset starting flag
fn reset_starting_flag() {
    let mut starting_guard = BACKEND_STARTING.lock().unwrap();
    *starting_guard = false;
}

// Extract port number from "Stirling-PDF running on port: PORT" log line
fn extract_port_from_running_log(log_line: &str) -> Option<u16> {
    // Look for pattern: "running on port: PORT"
    if let Some(start) = log_line.find("running on port: ") {
        let after_prefix = &log_line[start + 17..]; // Skip "running on port: "
                                                    // Take digits until whitespace or end of line
        let port_str: String = after_prefix
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        return port_str.parse::<u16>().ok();
    }
    None
}

// Check if backend is already running or starting
fn check_backend_status() -> Result<(), String> {
    // Check if backend is already running
    {
        let process_guard = BACKEND_PROCESS.lock().unwrap();
        if process_guard.is_some() {
            add_log("⚠️ Backend process already running, skipping start".to_string());
            return Err("Backend already running".to_string());
        }
    }

    // Check and set starting flag to prevent multiple simultaneous starts
    {
        let mut starting_guard = BACKEND_STARTING.lock().unwrap();
        if *starting_guard {
            add_log("⚠️ Backend already starting, skipping duplicate start".to_string());
            return Err("Backend startup already in progress".to_string());
        }
        *starting_guard = true;
    }

    Ok(())
}

// Find the bundled JRE and return the java executable path
fn find_bundled_jre(resource_dir: &Path) -> Result<PathBuf, String> {
    let jre_dir = resource_dir.join("runtime").join("jre");
    let java_executable = if cfg!(windows) {
        jre_dir.join("bin").join("java.exe")
    } else {
        jre_dir.join("bin").join("java")
    };

    if !java_executable.exists() {
        let error_msg = format!("❌ Bundled JRE not found at: {:?}", java_executable);
        add_log(error_msg.clone());
        return Err(error_msg);
    }

    add_log(format!("✅ Found bundled JRE: {:?}", java_executable));
    Ok(java_executable)
}

#[cfg(not(windows))]
fn jpdfium_native_dir(java_path: &Path) -> Option<PathBuf> {
    let (os, bridge) = if cfg!(target_os = "macos") {
        ("darwin", "libjpdfium.dylib")
    } else {
        ("linux", "libjpdfium.so")
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        other => other,
    };
    let dir = java_path
        .parent()?
        .parent()?
        .join("natives")
        .join(format!("{os}-{arch}"));
    dir.join(bridge).is_file().then_some(dir)
}

#[cfg(windows)]
fn jpdfium_native_dir(java_path: &Path) -> Option<PathBuf> {
    let bin_dir = java_path.parent()?;
    bin_dir
        .join("jpdfium.dll")
        .is_file()
        .then(|| bin_dir.to_path_buf())
}

// Find the Stirling-PDF JAR file
fn find_stirling_jar(resource_dir: &Path) -> Result<PathBuf, String> {
    let libs_dir = resource_dir.join("libs");
    let mut jar_files: Vec<_> = std::fs::read_dir(&libs_dir)
        .map_err(|e| {
            let error_msg = format!(
                "Failed to read libs directory: {}. Make sure the JAR is copied to libs/",
                e
            );
            add_log(error_msg.clone());
            error_msg
        })?
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            let path = entry.path();
            // Match any .jar file containing "stirling-pdf" (case-insensitive)
            path.extension()
                .and_then(|s| s.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("jar"))
                .unwrap_or(false)
                && path
                    .file_name()
                    .and_then(|f| f.to_str())
                    .map(|name| name.to_ascii_lowercase().contains("stirling-pdf"))
                    .unwrap_or(false)
        })
        .collect();

    if jar_files.is_empty() {
        let error_msg = "No Stirling-PDF JAR found in libs directory.".to_string();
        add_log(error_msg.clone());
        return Err(error_msg);
    }

    // Sort by parsed version, newest first. A name sort would rank 3.9.0 above
    // 3.10.0, launching an older backend than the one that shipped.
    jar_files.sort_by(|a, b| {
        let key_a = version_key(&a.file_name().to_string_lossy());
        let key_b = version_key(&b.file_name().to_string_lossy());
        key_b.cmp(&key_a)
    });

    let jar_path = jar_files[0].path();
    add_log(format!(
        "📋 Selected JAR: {:?}",
        jar_path.file_name().unwrap()
    ));
    Ok(jar_path)
}

/// One component of a prerelease suffix. Recognized stages sort by maturity
/// (snapshot < alpha < beta < milestone < rc) rather than alphabetically, so a
/// development `SNAPSHOT` cannot outrank a release candidate. Unrecognized words
/// stay text, and a bare stage sorts below the same stage with a number (`rc` <
/// `rc1`) because a shorter token list precedes its own extension.
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
enum PrereleaseToken {
    Stage(u8),
    Numeric(u64),
    Text(String),
}

/// Maturity rank for a known prerelease stage, or `None` to keep the word as
/// text. Rankings ascend toward the release candidate so a validated build wins.
fn stage_rank(word: &str) -> Option<u8> {
    Some(match word {
        "snapshot" | "dev" => 0,
        "alpha" => 1,
        "beta" => 2,
        "milestone" => 3,
        "rc" => 4,
        _ => return None,
    })
}

/// Split a prerelease suffix into ordered tokens, dropping separators so
/// `rc.10` and `rc10` compare the same.
fn prerelease_tokens(suffix: &str) -> Vec<PrereleaseToken> {
    let mut tokens = Vec::new();
    let mut chars = suffix.chars().peekable();
    while let Some(&current) = chars.peek() {
        if current.is_ascii_digit() {
            let mut value: u64 = 0;
            while let Some(&digit) = chars.peek() {
                match digit.to_digit(10) {
                    Some(d) => {
                        value = value.saturating_mul(10).saturating_add(u64::from(d));
                        chars.next();
                    }
                    None => break,
                }
            }
            tokens.push(PrereleaseToken::Numeric(value));
        } else if current.is_ascii_alphabetic() {
            let mut text = String::new();
            while let Some(&letter) = chars.peek() {
                if letter.is_ascii_alphabetic() {
                    text.push(letter.to_ascii_lowercase());
                    chars.next();
                } else {
                    break;
                }
            }
            match stage_rank(&text) {
                Some(rank) => tokens.push(PrereleaseToken::Stage(rank)),
                None => tokens.push(PrereleaseToken::Text(text)),
            }
        } else {
            chars.next();
        }
    }
    tokens
}

/// Ordering key for `stirling-pdf-<version>.jar`: the numeric release components,
/// whether the version is a final release (1 for final release, 0 for prerelease),
/// and the prerelease identifiers. Anything unparseable counts as zero so comparison never
/// panics, while final releases sort above prereleases, and prereleases order by stage
/// maturity (snapshot < alpha < beta < milestone < rc) then by stage number (rc2 < rc10).
fn version_key(name: &str) -> (Vec<u64>, u8, Vec<PrereleaseToken>) {
    let lower = name.to_ascii_lowercase();
    let version = lower
        .split_once("stirling-pdf-")
        .map(|(_, rest)| rest)
        .and_then(|rest| rest.strip_suffix(".jar"))
        .unwrap_or(&lower);
    let (release, suffix) = match version.split_once(['-', '_']) {
        Some((release, suffix)) => (release, suffix),
        None => (version, ""),
    };
    (
        release
            .split('.')
            .map(|part| part.parse::<u64>().unwrap_or(0))
            .collect(),
        if suffix.is_empty() { 1 } else { 0 },
        prerelease_tokens(suffix),
    )
}

// Normalize path to remove Windows UNC prefix
fn normalize_path(path: &Path) -> PathBuf {
    if cfg!(windows) {
        let path_str = path.to_string_lossy();
        if let Some(stripped) = path_str.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    path.to_path_buf()
}

fn migrate_legacy_workspace(legacy_dir: &Path, target_root: &Path) -> std::io::Result<()> {
    for entry in std::fs::read_dir(legacy_dir)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let src_path = entry.path();
        let dest_path = target_root.join(entry.file_name());

        if file_type.is_dir() {
            copy_dir_recursive(&src_path, &dest_path)?;
        } else if file_type.is_file() {
            if let Some(parent) = dest_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::copy(&src_path, &dest_path)?;
        }
    }

    Ok(())
}

fn copy_dir_recursive(src: &Path, dest: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dest)?;

    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let src_path = entry.path();
        let dest_path = dest.join(entry.file_name());

        if file_type.is_dir() {
            copy_dir_recursive(&src_path, &dest_path)?;
        } else if file_type.is_file() {
            std::fs::copy(&src_path, &dest_path)?;
        }
    }

    Ok(())
}

/// Copies the OCR languages bundled with the app into the user's tessdata folder. Copied rather
/// than referenced because Tesseract reads one folder, and languages the user adds go there too.
/// Existing files are left alone so a user's own copy is never replaced, which is why each copy
/// lands under a temporary name first: an interrupted copy must not leave a truncated model that
/// would then be kept forever.
fn seed_tessdata(bundled: &Path, tessdata_dir: &Path) {
    let Ok(entries) = std::fs::read_dir(bundled) else {
        add_log(format!(
            "⚠️ No bundled OCR languages in {}",
            bundled.display()
        ));
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("traineddata") {
            continue;
        }
        let Some(name) = path.file_name() else {
            continue;
        };
        let target = tessdata_dir.join(name);
        if target.exists() {
            continue;
        }
        let partial = target.with_extension("traineddata.part");
        let copied =
            std::fs::copy(&path, &partial).and_then(|_| std::fs::rename(&partial, &target));
        match copied {
            Ok(_) => add_log(format!(
                "🔤 Installed bundled OCR language {}",
                name.to_string_lossy()
            )),
            Err(e) => {
                let _ = std::fs::remove_file(&partial);
                add_log(format!(
                    "⚠️ Could not install {}: {}",
                    name.to_string_lossy(),
                    e
                ))
            }
        }
    }
}

// Create, configure and run the Java command to run Stirling-PDF JAR
fn run_stirling_pdf_jar(
    app: &tauri::AppHandle,
    java_path: &PathBuf,
    jar_path: &PathBuf,
) -> Result<(), String> {
    // Get platform-specific application data directory for Tauri mode
    let app_data_dir = app_data_dir();

    // Create subdirectories for different purposes
    let config_dir = app_data_dir.join("configs");
    let log_dir = app_data_dir.join("logs");
    let work_dir = app_data_dir.clone();
    let legacy_work_dir = app_data_dir.join("workspace");
    // OCR languages live in a writable folder so they can be added after install.
    let tessdata_dir = app_data_dir.join("tessdata");

    // Create all necessary directories
    std::fs::create_dir_all(&app_data_dir).ok();
    std::fs::create_dir_all(&log_dir).ok();
    std::fs::create_dir_all(&work_dir).ok();
    std::fs::create_dir_all(&config_dir).ok();
    std::fs::create_dir_all(&tessdata_dir).ok();
    match app.path().resource_dir() {
        Ok(resource_dir) => seed_tessdata(&resource_dir.join("tessdata"), &tessdata_dir),
        Err(e) => add_log(format!(
            "⚠️ No resource directory, OCR languages not seeded: {}",
            e
        )),
    }

    // Migrate legacy workspace content into the app data root before launch.
    if legacy_work_dir.exists() {
        add_log(format!(
            "📦 Migrating legacy workspace from {}",
            legacy_work_dir.display()
        ));
        if let Err(err) = migrate_legacy_workspace(&legacy_work_dir, &app_data_dir) {
            add_log(format!("⚠️ Failed to migrate legacy workspace: {}", err));
        } else {
            match std::fs::remove_dir_all(&legacy_work_dir) {
                Ok(_) => {
                    add_log("✅ Removed legacy workspace directory after migration".to_string())
                }
                Err(err) => add_log(format!("⚠️ Failed to remove legacy workspace: {}", err)),
            }
        }
    }

    add_log(format!("📁 App data directory: {}", app_data_dir.display()));
    add_log(format!("📁 Log directory: {}", log_dir.display()));
    add_log(format!("📁 Working directory: {}", work_dir.display()));
    add_log(format!("📁 Config directory: {}", config_dir.display()));
    add_log(format!(
        "📁 OCR language directory: {}",
        tessdata_dir.display()
    ));

    // Define all Java options with Tauri-specific paths
    let log_path_option = format!("-Dlogging.file.path={}", log_dir.display());

    let mut java_options = vec!["-Xmx2g"];
    java_options.extend_from_slice(BACKEND_JVM_FLAGS);
    java_options.extend_from_slice(&[
        "-DBROWSER_OPEN=false",
        "-DSTIRLING_PDF_TAURI_MODE=true",
        "-Dlogging.file.name=stirling-pdf.log",
        "-Dserver.port=0", // Let OS assign an available port
        // No reverse proxy in front of the local sidecar, so don't trust forwarded headers.
        // Stops a LAN caller spoofing X-Forwarded-For to defeat the desktop-only signing gate.
        "-Dserver.forward-headers-strategy=none",
        "-Dsecurity.enableLogin=false", // Disable login for desktop mode
        "-Dsecurity.csrfDisabled=true", // Disable CSRF for desktop mode
    ]);
    java_options.push(log_path_option.as_str());

    // Enable the login agreement on local desktop installs when it has been provisioned.
    if crate::commands::connection::login_agreement_enabled(app) {
        java_options.push("-Dlegal.loginAgreement.enabled=true");
    }

    if crate::commands::connection::block_signed_pdf_edits(app) {
        java_options.push("-Dsecurity.blockSignedPdfEdits=true");
    }

    let library_path_option = match jpdfium_native_dir(java_path) {
        Some(dir) => {
            add_log(format!("📚 JPDFium natives: {}", dir.display()));
            (!cfg!(windows)).then(|| format!("-Djava.library.path={}", dir.display()))
        }
        None => {
            add_log(
                "⚠️ Bundled JPDFium natives not found; PDFium features will be unavailable"
                    .to_string(),
            );
            None
        }
    };
    if let Some(option) = &library_path_option {
        java_options.push(option);
    }

    java_options.push("-jar");
    java_options.push(jar_path.to_str().unwrap());

    // Log the equivalent command for external testing
    let java_command = format!(
        "TAURI_PARENT_PID={} \"{}\" {}",
        std::process::id(),
        java_path.display(),
        java_options.join(" ")
    );
    add_log(format!("🔧 Equivalent command: {}", java_command));
    add_log(format!("📁 Backend logs will be in: {}", log_dir.display()));

    // Additional macOS-specific checks
    if cfg!(target_os = "macos") {
        // Check if java executable has execute permissions
        if let Ok(metadata) = std::fs::metadata(java_path) {
            let permissions = metadata.permissions();
            add_log(format!("🔍 Java executable permissions: {:?}", permissions));

            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = permissions.mode();
                add_log(format!("🔍 Java executable mode: 0o{:o}", mode));
                if mode & 0o111 == 0 {
                    add_log("⚠️ Java executable may not have execute permissions".to_string());
                }
            }
        }

        // Check if we can read the JAR file
        if let Ok(metadata) = std::fs::metadata(jar_path) {
            add_log(format!("📦 JAR file size: {} bytes", metadata.len()));
        } else {
            add_log("⚠️ Cannot read JAR file metadata".to_string());
        }
    }

    // Sentinel for a graceful stop on every platform; signals are not portable.
    // The name is per launch so a marker a previous session failed to clear can
    // never stop this one; stale markers are swept here, before this launch
    // owns one.
    let shutdown_file = work_dir.join(format!(
        ".backend-stop-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_millis())
            .unwrap_or(0)
    ));
    sweep_stale_shutdown_files(&work_dir, &shutdown_file);
    *BACKEND_SHUTDOWN_FILE.lock().unwrap() = Some(shutdown_file.clone());

    let jemalloc_enabled = jemalloc_requested();
    let jemalloc_path = if jemalloc_enabled {
        app.path()
            .resource_dir()
            .ok()
            .and_then(|dir| bundled_jemalloc(&dir))
    } else {
        None
    };
    match &jemalloc_path {
        Some(path) => add_log(format!("🧠 Preloading jemalloc: {}", path.display())),
        None if !jemalloc_enabled => {
            add_log("🧠 jemalloc disabled by STIRLING_USE_JEMALLOC".to_string())
        }
        None => add_log("🧠 jemalloc unavailable; using the platform allocator".to_string()),
    }

    let sidecar_command = app
        .shell()
        .command(java_path.to_str().unwrap())
        .args(java_options)
        .current_dir(&work_dir) // Set working directory to writable location
        .env("TAURI_PARENT_PID", std::process::id().to_string())
        .env("STIRLING_PDF_CONFIG_DIR", config_dir.to_str().unwrap())
        .env("STIRLING_PDF_LOG_DIR", log_dir.to_str().unwrap())
        .env("STIRLING_PDF_WORK_DIR", work_dir.to_str().unwrap())
        .env("TESSDATA_PREFIX", tessdata_dir.to_str().unwrap())
        .env(
            "STIRLING_PDF_SHUTDOWN_FILE",
            shutdown_file.to_str().unwrap(),
        );
    // TESSDATA_PREFIX now points at the app's own folder; the user's original setting is
    // passed on so the backend can copy languages from a Tesseract they installed themselves.
    let sidecar_command = match std::env::var("TESSDATA_PREFIX") {
        Ok(system) if !system.is_empty() && Path::new(&system) != tessdata_dir.as_path() => {
            sidecar_command.env("STIRLING_PDF_SYSTEM_TESSDATA", system)
        }
        _ => sidecar_command,
    };

    // Only the backend child is preloaded; the Tauri process keeps the system
    // allocator so a bad jemalloc config cannot take the UI down with it.
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let sidecar_command = match &jemalloc_path {
        Some(path) => sidecar_command
            .env(
                PRELOAD_ENV,
                append_preload(std::env::var_os(PRELOAD_ENV).as_deref(), path),
            )
            .env(
                JEMALLOC_CONF_ENV,
                std::env::var(JEMALLOC_CONF_ENV)
                    .unwrap_or_else(|_| DESKTOP_MALLOC_CONF.to_string()),
            ),
        None => sidecar_command,
    };

    add_log("⚙️ Starting backend with bundled JRE...".to_string());

    let (rx, child) = sidecar_command.spawn().map_err(|e| {
        let error_msg = format!("❌ Failed to spawn sidecar: {}", e);
        add_log(error_msg.clone());
        error_msg
    })?;

    BACKEND_EXITED.store(false, Ordering::Release);
    {
        let mut process_guard = BACKEND_PROCESS.lock().unwrap();
        *process_guard = Some(child);
    }

    add_log("✅ Backend started with bundled JRE, monitoring output...".to_string());

    // Start monitoring output
    monitor_backend_output(rx);

    Ok(())
}

// Monitor backend output in a separate task
fn monitor_backend_output(
    mut rx: tauri::async_runtime::Receiver<tauri_plugin_shell::process::CommandEvent>,
) {
    tokio::spawn(async move {
        let mut _startup_detected = false;
        let mut error_count = 0;

        while let Some(event) = rx.recv().await {
            match event {
                tauri_plugin_shell::process::CommandEvent::Stdout(output) => {
                    let output_str = String::from_utf8_lossy(&output);
                    // Strip exactly one trailing newline to avoid double newlines
                    let output_str = output_str.strip_suffix('\n').unwrap_or(&output_str);
                    add_log(format!("📤 Backend: {}", output_str));

                    // Look for actual runtime port from web server initialization
                    // Format: "Stirling-PDF running on port: PORT"
                    if output_str.contains("running on port:") {
                        _startup_detected = true;
                        if let Some(port) = extract_port_from_running_log(output_str) {
                            let mut port_guard = BACKEND_PORT.lock().unwrap();
                            *port_guard = Some(port);
                            add_log(format!("🎉 Backend started on port: {}", port));
                            add_log(format!("🔌 Navigate to: http://127.0.0.1:{}/", port));
                        }
                    }

                    if output_str.contains("Started SPDFApplication") {
                        _startup_detected = true;
                        add_log(format!("🎉 Backend startup completed: {}", output_str));
                    }
                }
                tauri_plugin_shell::process::CommandEvent::Stderr(output) => {
                    let output_str = String::from_utf8_lossy(&output);
                    // Strip exactly one trailing newline to avoid double newlines
                    let output_str = output_str.strip_suffix('\n').unwrap_or(&output_str);
                    add_log(format!("📥 Backend Error: {}", output_str));

                    // Look for error indicators
                    if output_str.contains("ERROR")
                        || output_str.contains("Exception")
                        || output_str.contains("FATAL")
                    {
                        error_count += 1;
                        add_log(format!("⚠️ Backend error #{}: {}", error_count, output_str));
                    }

                    // Look for specific common issues
                    if output_str.contains("Address already in use") {
                        add_log(
                            "🚨 CRITICAL: Port 8080 is already in use by another process!"
                                .to_string(),
                        );
                    }
                    if output_str.contains("java.lang.ClassNotFoundException") {
                        add_log("🚨 CRITICAL: Missing Java dependencies!".to_string());
                    }
                    if output_str.contains("java.io.FileNotFoundException") {
                        add_log("🚨 CRITICAL: Required file not found!".to_string());
                    }
                }
                tauri_plugin_shell::process::CommandEvent::Error(error) => {
                    add_log(format!("❌ Backend process error: {}", error));
                }
                tauri_plugin_shell::process::CommandEvent::Terminated(payload) => {
                    add_log(format!(
                        "💀 Backend terminated with code: {:?}",
                        payload.code
                    ));
                    if let Some(code) = payload.code {
                        match code {
                            0 => println!("✅ Process terminated normally"),
                            1 => println!("❌ Process terminated with generic error"),
                            2 => println!("❌ Process terminated due to misuse"),
                            126 => println!("❌ Command invoked cannot execute"),
                            127 => println!("❌ Command not found"),
                            128 => println!("❌ Invalid exit argument"),
                            130 => println!("❌ Process terminated by Ctrl+C"),
                            _ => println!("❌ Process terminated with code: {}", code),
                        }
                    }
                    BACKEND_EXITED.store(true, Ordering::Release);
                    let mut process_guard = BACKEND_PROCESS.lock().unwrap();
                    *process_guard = None;
                }
                _ => {
                    println!("🔍 Unknown command event: {:?}", event);
                }
            }
        }

        if error_count > 0 {
            println!(
                "⚠️ Backend process ended with {} errors detected",
                error_count
            );
        }
    });
}

// Command to start the backend with bundled JRE
#[tauri::command]
pub async fn start_backend(
    app: tauri::AppHandle,
    connection_state: tauri::State<'_, AppConnectionState>,
) -> Result<String, String> {
    add_log(
        "🚀 start_backend() called - Attempting to start backend with bundled JRE...".to_string(),
    );

    // Check connection mode
    let mode = {
        let state = connection_state.0.lock().map_err(|e| {
            let error_msg = format!("❌ Failed to access connection state: {}", e);
            add_log(error_msg.clone());
            error_msg
        })?;
        state.mode.clone()
    };

    match mode {
        ConnectionMode::SaaS => {
            add_log("☁️ Running in SaaS mode - starting local backend".to_string());
        }
        ConnectionMode::SelfHosted => {
            add_log("🌐 Running in Self-Hosted mode - starting local backend (for hybrid execution support)".to_string());
        }
        ConnectionMode::Local => {
            add_log("💻 Running in Local-only mode - starting local backend".to_string());
        }
    }

    // Check if backend is already running or starting
    if let Err(msg) = check_backend_status() {
        return Ok(msg);
    }

    // Use Tauri's resource API to find the bundled JRE and JAR
    let resource_dir = app.path().resource_dir().map_err(|e| {
        let error_msg = format!("❌ Failed to get resource directory: {}", e);
        add_log(error_msg.clone());
        reset_starting_flag();
        error_msg
    })?;

    add_log(format!("🔍 Resource directory: {:?}", resource_dir));

    // Find the bundled JRE
    let java_executable = find_bundled_jre(&resource_dir).inspect_err(|_| reset_starting_flag())?;

    // Find the Stirling-PDF JAR
    let jar_path = find_stirling_jar(&resource_dir).inspect_err(|_| reset_starting_flag())?;

    // Normalize the paths to remove Windows UNC prefix
    let normalized_java_path = normalize_path(&java_executable);
    let normalized_jar_path = normalize_path(&jar_path);

    add_log(format!("📦 Found JAR file: {:?}", jar_path));
    add_log(format!("📦 Normalized JAR path: {:?}", normalized_jar_path));
    add_log(format!(
        "📦 Normalized Java path: {:?}",
        normalized_java_path
    ));

    // Create and start the Java command
    run_stirling_pdf_jar(&app, &normalized_java_path, &normalized_jar_path)
        .inspect_err(|_| reset_starting_flag())?;

    // Reset the starting flag since startup is complete
    reset_starting_flag();
    add_log("✅ Backend startup sequence completed, starting flag cleared".to_string());

    Ok("Backend startup initiated successfully with bundled JRE".to_string())
}

// Get the dynamically assigned backend port
#[tauri::command]
pub fn get_backend_port() -> Option<u16> {
    let port_guard = BACKEND_PORT.lock().unwrap();
    *port_guard
}

// Stop the backend on app exit: request a graceful Spring shutdown, then force.
pub fn cleanup_backend() {
    let child = BACKEND_PROCESS.lock().unwrap().take();
    let Some(child) = child else { return };
    let pid = child.pid();
    add_log(format!(
        "App shutting down, stopping backend (PID: {})",
        pid
    ));

    if let Some(path) = BACKEND_SHUTDOWN_FILE.lock().unwrap().clone() {
        if let Err(e) = std::fs::write(&path, b"stop") {
            add_log(format!("Could not write shutdown file: {}", e));
        }
    }

    let deadline = Instant::now() + Duration::from_secs(10);
    while !BACKEND_EXITED.load(Ordering::Acquire) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }

    if BACKEND_EXITED.load(Ordering::Acquire) {
        add_log(format!("Backend (PID: {}) stopped gracefully", pid));
    } else {
        add_log(format!(
            "Backend (PID: {}) did not stop in time, killing",
            pid
        ));
        let _ = child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::{find_stirling_jar, jemalloc_requested_from, version_key, BACKEND_JVM_FLAGS};

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    use super::{append_preload, bundled_jemalloc, DESKTOP_MALLOC_CONF};
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    use std::ffi::OsStr;
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    use std::path::Path;

    #[test]
    fn desktop_flags_disable_springdoc() {
        assert!(BACKEND_JVM_FLAGS.contains(&"-Dspringdoc.api-docs.enabled=false"));
        assert!(BACKEND_JVM_FLAGS.contains(&"-Dspringdoc.swagger-ui.enabled=false"));
        assert!(BACKEND_JVM_FLAGS.contains(&"-XX:G1PeriodicGCInterval=30000"));
        assert!(BACKEND_JVM_FLAGS.contains(&"-XX:G1MaxNewSizePercent=10"));
    }

    #[test]
    fn version_key_orders_numerically_not_lexically() {
        let mut names = [
            "stirling-pdf-2.9.0.jar",
            "stirling-pdf-3.9.0.jar",
            "stirling-pdf-3.10.0.jar",
            "stirling-pdf-2.14.2.jar",
        ];
        names.sort_by_key(|name| std::cmp::Reverse(version_key(name)));
        assert_eq!(
            names,
            [
                "stirling-pdf-3.10.0.jar",
                "stirling-pdf-3.9.0.jar",
                "stirling-pdf-2.14.2.jar",
                "stirling-pdf-2.9.0.jar",
            ]
        );
    }

    #[test]
    fn version_key_ranks_prereleases_below_the_release() {
        assert!(
            version_key("stirling-pdf-3.0.0-SNAPSHOT.jar") < version_key("stirling-pdf-3.0.0.jar")
        );
        assert!(version_key("stirling-pdf-3.0.0-rc1.jar") < version_key("stirling-pdf-3.0.0.jar"));
        assert!(
            version_key("stirling-pdf-3.0.0-rc1.jar") < version_key("stirling-pdf-3.0.0-rc2.jar")
        );

        let mut names = [
            "stirling-pdf-3.0.0-rc1.jar",
            "stirling-pdf-3.0.0.jar",
            "stirling-pdf-3.0.0-rc2.jar",
            "stirling-pdf-2.14.3.jar",
        ];
        names.sort_by_key(|name| std::cmp::Reverse(version_key(name)));
        assert_eq!(
            names,
            [
                "stirling-pdf-3.0.0.jar",
                "stirling-pdf-3.0.0-rc2.jar",
                "stirling-pdf-3.0.0-rc1.jar",
                "stirling-pdf-2.14.3.jar",
            ]
        );
    }

    #[test]
    fn version_key_orders_prerelease_numbers_numerically() {
        assert!(
            version_key("stirling-pdf-3.0.0-rc2.jar") < version_key("stirling-pdf-3.0.0-rc10.jar")
        );

        let mut names = [
            "stirling-pdf-3.0.0-rc10.jar",
            "stirling-pdf-3.0.0-rc2.jar",
            "stirling-pdf-3.0.0-rc1.jar",
        ];
        names.sort_by_key(|name| std::cmp::Reverse(version_key(name)));
        assert_eq!(
            names,
            [
                "stirling-pdf-3.0.0-rc10.jar",
                "stirling-pdf-3.0.0-rc2.jar",
                "stirling-pdf-3.0.0-rc1.jar",
            ]
        );
    }

    #[test]
    fn version_key_tolerates_non_numeric_versions() {
        let key = version_key("not-a-version.jar");
        assert_eq!(key.0, vec![0]);
        assert_eq!(key.1, 0);
        assert_eq!(version_key("stirling-pdf-3.0.0.jar").1, 1);
    }

    #[test]
    fn version_key_parses_the_token_anywhere_in_the_name() {
        // find_stirling_jar accepts any name containing "stirling-pdf", so a
        // prefixed build must still yield a real version rather than 0.
        assert!(
            version_key("stirling-pdf-3.9.0.jar") < version_key("vendor-stirling-pdf-3.10.0.jar")
        );

        let mut names = ["vendor-stirling-pdf-3.10.0.jar", "stirling-pdf-3.9.0.jar"];
        names.sort_by_key(|name| std::cmp::Reverse(version_key(name)));
        assert_eq!(
            names,
            ["vendor-stirling-pdf-3.10.0.jar", "stirling-pdf-3.9.0.jar"]
        );
    }

    #[test]
    fn version_key_ranks_snapshot_below_release_candidates() {
        // A development SNAPSHOT must never outrank a validated release candidate.
        assert!(
            version_key("stirling-pdf-3.0.0-SNAPSHOT.jar")
                < version_key("stirling-pdf-3.0.0-rc1.jar")
        );
        assert!(
            version_key("stirling-pdf-3.0.0-alpha1.jar")
                < version_key("stirling-pdf-3.0.0-beta1.jar")
        );
        assert!(
            version_key("stirling-pdf-3.0.0-beta1.jar") < version_key("stirling-pdf-3.0.0-rc1.jar")
        );

        let mut names = [
            "stirling-pdf-3.0.0-SNAPSHOT.jar",
            "stirling-pdf-3.0.0-rc1.jar",
            "stirling-pdf-3.0.0.jar",
        ];
        names.sort_by_key(|name| std::cmp::Reverse(version_key(name)));
        assert_eq!(
            names,
            [
                "stirling-pdf-3.0.0.jar",
                "stirling-pdf-3.0.0-rc1.jar",
                "stirling-pdf-3.0.0-SNAPSHOT.jar",
            ]
        );
    }

    #[test]
    fn find_stirling_jar_prefers_release_candidate_over_snapshot() {
        let dir = std::env::temp_dir().join(format!("stirling-jar-select-{}", std::process::id()));
        let libs = dir.join("libs");
        std::fs::create_dir_all(&libs).unwrap();
        std::fs::write(libs.join("stirling-pdf-3.0.0-SNAPSHOT.jar"), b"").unwrap();
        std::fs::write(libs.join("stirling-pdf-3.0.0-rc1.jar"), b"").unwrap();

        let selected = find_stirling_jar(&dir).unwrap();

        assert_eq!(selected.file_name().unwrap(), "stirling-pdf-3.0.0-rc1.jar");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn jemalloc_disable_is_case_insensitive_and_opt_in_otherwise() {
        assert!(!jemalloc_requested_from(Some("false")));
        assert!(!jemalloc_requested_from(Some("FALSE")));
        assert!(!jemalloc_requested_from(Some("False")));
        assert!(jemalloc_requested_from(None));
        assert!(jemalloc_requested_from(Some("true")));
        assert!(jemalloc_requested_from(Some("")));
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn allocator_conf_keeps_the_thread_cache() {
        assert!(DESKTOP_MALLOC_CONF.contains("narenas:1"));
        assert!(!DESKTOP_MALLOC_CONF.contains("tcache:false"));
        assert!(!DESKTOP_MALLOC_CONF.contains("tcache_max"));
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn preload_replaces_nothing_when_the_caller_has_no_value() {
        assert_eq!(
            append_preload(None, Path::new("/app/vendor/libjemalloc.dylib")),
            OsStr::new("/app/vendor/libjemalloc.dylib")
        );
        assert_eq!(
            append_preload(Some(OsStr::new("")), Path::new("/app/lib.so")),
            OsStr::new("/app/lib.so")
        );
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn preload_keeps_an_existing_caller_value() {
        assert_eq!(
            append_preload(
                Some(OsStr::new("/usr/lib/libprofiler.dylib")),
                Path::new("/app/vendor/libjemalloc.dylib")
            ),
            OsStr::new("/usr/lib/libprofiler.dylib:/app/vendor/libjemalloc.dylib")
        );
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn bundled_jemalloc_requires_the_platform_file() {
        let dir = std::env::temp_dir().join(format!(
            "stirling-jemalloc-select-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let vendor = dir.join("vendor").join("jemalloc");
        std::fs::create_dir_all(&vendor).unwrap();

        assert_eq!(bundled_jemalloc(&dir), None);
        let name = if cfg!(target_os = "macos") {
            "libjemalloc.dylib"
        } else {
            "libjemalloc.so.2"
        };
        std::fs::write(vendor.join(name), b"").unwrap();
        assert_eq!(bundled_jemalloc(&dir), Some(vendor.join(name)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(not(windows))]
    #[test]
    fn jpdfium_native_dir_resolves_the_host_platform_inside_the_jre() {
        let jre =
            std::env::temp_dir().join(format!("stirling-jpdfium-natives-{}", std::process::id()));
        let java = jre.join("bin").join("java");
        assert_eq!(super::jpdfium_native_dir(&java), None);

        let arch = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "x64"
        };
        let (os, bridge) = if cfg!(target_os = "macos") {
            ("darwin", "libjpdfium.dylib")
        } else {
            ("linux", "libjpdfium.so")
        };
        let natives = jre.join("natives").join(format!("{os}-{arch}"));
        std::fs::create_dir_all(&natives).unwrap();
        std::fs::write(natives.join(bridge), b"").unwrap();

        assert_eq!(super::jpdfium_native_dir(&java), Some(natives));
        let _ = std::fs::remove_dir_all(&jre);
    }
}
