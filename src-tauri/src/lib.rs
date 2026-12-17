use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, RunEvent, Url};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

struct StandaloneChild(Mutex<Option<Child>>);

fn allocate_free_loopback_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind ephemeral port on 127.0.0.1: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read bound port: {e}"))?
        .port();
    drop(listener);
    Ok(port)
}

fn resolve_node_binary(resource_dir: &Path) -> PathBuf {
    if let Ok(explicit) = std::env::var("DESKTOP_NODE_PATH") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return p;
        }
    }

    let candidates = [
        resource_dir.join("binaries").join("node.exe"),
        resource_dir
            .join("binaries")
            .join("node-x86_64-pc-windows-msvc.exe"),
        resource_dir.join("node.exe"),
    ];
    for candidate in candidates {
        if candidate.is_file() {
            return candidate;
        }
    }

    PathBuf::from(if cfg!(target_os = "windows") {
        "node.exe"
    } else {
        "node"
    })
}

fn resolve_standalone_dir(resource_dir: &Path) -> Result<PathBuf, String> {
    let bundled = resource_dir.join("standalone");
    if bundled.join("server.js").is_file() {
        return Ok(bundled);
    }
    let local_dev_fallback = PathBuf::from("..").join(".next").join("standalone");
    if local_dev_fallback.join("server.js").is_file() {
        return Ok(local_dev_fallback);
    }
    Err(format!(
        "Next.js standalone bundle not found at {}",
        bundled.display()
    ))
}

fn spawn_standalone_server(resource_dir: &Path, port: u16) -> Result<Child, String> {
    let standalone_dir = resolve_standalone_dir(resource_dir)?;
    let entry_file = if standalone_dir.join("desktop-entry.cjs").is_file() {
        standalone_dir.join("desktop-entry.cjs")
    } else {
        standalone_dir.join("server.js")
    };
    let node_bin = resolve_node_binary(resource_dir);

    let mut cmd = Command::new(&node_bin);
    cmd.current_dir(&standalone_dir)
        .arg(&entry_file)
        // Inherit host environment (including HTTP_PROXY / HTTPS_PROXY / NO_PROXY for /api/market/stream)
        .envs(std::env::vars())
        .env("NODE_ENV", "production")
        .env("HOSTNAME", "127.0.0.1")
        .env("PORT", port.to_string())
        .env("ENABLE_LOCAL_MCP", "true")
        .env("DESKTOP_HOST", "1")
        .env("DESKTOP_WATCHDOG_STDIN", "1")
        // Keep stdin piped: if Tauri ever crashes, the broken pipe triggers watchdog exit in desktop-entry.cjs
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    cmd.spawn().map_err(|e| {
        format!(
            "Failed to launch Node runtime ({}): {e}",
            node_bin.display()
        )
    })
}

fn probe_health_once(port: u16) -> bool {
    let addr: SocketAddr = match format!("127.0.0.1:{port}").parse() {
        Ok(a) => a,
        Err(_) => return false,
    };
    let mut stream = match TcpStream::connect_timeout(&addr, Duration::from_millis(500)) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));

    let req = format!(
        "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut resp = String::new();
    if stream.read_to_string(&mut resp).is_err() {
        return false;
    }
    resp.starts_with("HTTP/1.1 200") && resp.contains("\"ok\":true")
}

fn wait_for_health(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if probe_health_once(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    false
}

fn terminate_standalone_child(app: &AppHandle) {
    let state = app.state::<StandaloneChild>();
    let child_opt = state.0.lock().ok().and_then(|mut g| g.take());
    if let Some(mut child) = child_opt {
        let pid = child.id();
        // Close stdin first to trigger clean watchdog exit
        drop(child.stdin.take());

        #[cfg(target_os = "windows")]
        {
            let mut killer = Command::new("taskkill");
            killer
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW);
            let _ = killer.status();
        }

        let _ = child.kill();
        let _ = child.wait();
    }
}

fn report_startup_error(app: &AppHandle, message: &str) {
    if let Some(win) = app.get_webview_window("main") {
        let escaped = serde_json::to_string(message).unwrap_or_else(|_| "\"Startup failed\"".into());
        let js = format!(
            "if (window.__showStartupError) {{ window.__showStartupError({escaped}); }}"
        );
        let _ = win.eval(&js);
    }
}

pub fn run() {
    let app = tauri::Builder::default()
        .manage(StandaloneChild(Mutex::new(None)))
        .setup(|app| {
            // In `tauri dev` (`debug_assertions`), Tauri connects directly to `devUrl` (`next dev`).
            if cfg!(debug_assertions) {
                return Ok(());
            }

            let handle = app.handle().clone();
            let resource_dir = app
                .path()
                .resource_dir()
                .map_err(|e| format!("Failed to locate Tauri resource_dir: {e}"))?;

            let port = match allocate_free_loopback_port() {
                Ok(p) => p,
                Err(err) => {
                    report_startup_error(&handle, &err);
                    return Ok(());
                }
            };

            match spawn_standalone_server(&resource_dir, port) {
                Ok(child) => {
                    if let Ok(mut guard) = handle.state::<StandaloneChild>().0.lock() {
                        *guard = Some(child);
                    }
                }
                Err(err) => {
                    report_startup_error(&handle, &err);
                    return Ok(());
                }
            }

            std::thread::spawn(move || {
                if wait_for_health(port, Duration::from_secs(30)) {
                    if let (Some(win), Ok(target_url)) = (
                        handle.get_webview_window("main"),
                        Url::parse(&format!("http://127.0.0.1:{port}/")),
                    ) {
                        let _ = win.navigate(target_url);
                    }
                } else {
                    report_startup_error(
                        &handle,
                        &format!(
                            "Timed out waiting for http://127.0.0.1:{port}/api/health after 30s"
                        ),
                    );
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building AI Chart Studio Tauri host");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            terminate_standalone_child(app_handle);
        }
    });
}
