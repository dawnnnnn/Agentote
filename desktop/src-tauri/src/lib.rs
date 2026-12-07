use serde::Serialize;
use std::fs;
use std::io::{BufRead, BufReader};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, State};

#[derive(Default)]
struct HubState {
    child: Mutex<Option<Child>>,
    logs: Arc<Mutex<String>>,
    server_dir: Mutex<Option<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HubLocalInfo {
    managed_running: bool,
    hub_reachable: bool,
    token: Option<String>,
    server_dir: String,
    logs: String,
    username: String,
    home_dir: String,
}

fn home_directory() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home);
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        return PathBuf::from(profile);
    }
    PathBuf::from(".")
}

fn current_username() -> String {
    std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_else(|_| "user".to_string())
}

fn read_token_from_disk() -> Option<String> {
    let cfg_path = home_directory().join(".agentote").join("config.json");
    let content = fs::read_to_string(cfg_path).ok()?;
    let val: serde_json::Value = serde_json::from_str(&content).ok()?;
    val.get("token")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

fn default_server_dir() -> String {
    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("..").join("server"));
        candidates.push(cwd.join("server"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("server"));
        }
    }
    candidates.push(home_directory().join("Mist").join("labs").join("Agentote").join("server"));

    for c in candidates {
        if c.join("src").join("index.ts").exists() {
            return fs::canonicalize(&c)
                .unwrap_or(c)
                .to_string_lossy()
                .to_string();
        }
    }
    home_directory()
        .join("Mist")
        .join("labs")
        .join("Agentote")
        .join("server")
        .to_string_lossy()
        .to_string()
}

fn find_bun_executable() -> Option<PathBuf> {
    let home = home_directory();
    #[cfg(target_os = "windows")]
    let candidates = vec![
        PathBuf::from("bun.exe"),
        home.join(".bun").join("bin").join("bun.exe"),
    ];
    #[cfg(not(target_os = "windows"))]
    let candidates = vec![
        PathBuf::from("/opt/homebrew/bin/bun"),
        PathBuf::from("/usr/local/bin/bun"),
        home.join(".bun").join("bin").join("bun"),
        PathBuf::from("bun"),
    ];

    for c in candidates {
        if c.is_absolute() && c.exists() {
            return Some(c);
        }
        if !c.is_absolute() {
            return Some(c);
        }
    }
    None
}

fn is_port_open(port: u16) -> bool {
    TcpStream::connect_timeout(
        &format!("127.0.0.1:{}", port).parse().unwrap(),
        Duration::from_millis(350),
    )
    .is_ok()
}

fn append_log(logs: &Arc<Mutex<String>>, line: &str) {
    if let Ok(mut buf) = logs.lock() {
        buf.push_str(line);
        buf.push('\n');
        if buf.len() > 12_000 {
            let drain = buf.len() - 10_000;
            buf.drain(..drain);
        }
    }
}

#[tauri::command]
fn get_hub_local_info(state: State<'_, HubState>) -> HubLocalInfo {
    let managed = state
        .child
        .lock()
        .ok()
        .and_then(|mut g| g.as_mut().map(|c| matches!(c.try_wait(), Ok(None))))
        .unwrap_or(false);

    let dir = state
        .server_dir
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(default_server_dir);

    let logs = state
        .logs
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();

    HubLocalInfo {
        managed_running: managed,
        hub_reachable: is_port_open(8787),
        token: read_token_from_disk(),
        server_dir: dir,
        logs,
        username: current_username(),
        home_dir: home_directory().to_string_lossy().to_string(),
    }
}

#[tauri::command]
fn start_local_hub(state: State<'_, HubState>, custom_server_dir: Option<String>) -> HubLocalInfo {
    if let Some(ref d) = custom_server_dir {
        if let Ok(mut guard) = state.server_dir.lock() {
            *guard = Some(d.clone());
        }
    }

    let server_dir = state
        .server_dir
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(default_server_dir);

    if !is_port_open(8787) {
        let already_running = state
            .child
            .lock()
            .ok()
            .and_then(|mut g| g.as_mut().map(|c| matches!(c.try_wait(), Ok(None))))
            .unwrap_or(false);

        if !already_running {
            if let Some(bun) = find_bun_executable() {
                let mut cmd = Command::new(bun);
                cmd.args(["run", "src/index.ts"])
                    .current_dir(&server_dir)
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped());

                #[cfg(not(target_os = "windows"))]
                {
                    let home = home_directory().to_string_lossy().to_string();
                    let cur_path = std::env::var("PATH").unwrap_or_default();
                    cmd.env(
                        "PATH",
                        format!("/opt/homebrew/bin:/usr/local/bin:{}/.local/bin:{}", home, cur_path),
                    );
                }

                match cmd.spawn() {
                    Ok(mut child) => {
                        let logs_out = state.logs.clone();
                        if let Some(stdout) = child.stdout.take() {
                            std::thread::spawn(move || {
                                for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                                    append_log(&logs_out, &line);
                                }
                            });
                        }
                        let logs_err = state.logs.clone();
                        if let Some(stderr) = child.stderr.take() {
                            std::thread::spawn(move || {
                                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                                    append_log(&logs_err, &line);
                                }
                            });
                        }
                        if let Ok(mut guard) = state.child.lock() {
                            *guard = Some(child);
                        }
                    }
                    Err(e) => {
                        append_log(&state.logs, &format!("[Agentote] Failed to start Hub: {}", e));
                    }
                }
            } else {
                append_log(&state.logs, "[Agentote] `bun` executable not found.");
            }
        }
    }

    get_hub_local_info(state)
}

#[cfg(not(target_os = "windows"))]
fn kill_port_8787_listeners(logs: &Arc<Mutex<String>>) {
    if let Ok(output) = Command::new("lsof")
        .args(["-tiTCP:8787", "-sTCP:LISTEN"])
        .output()
    {
        let pids = String::from_utf8_lossy(&output.stdout);
        for pid in pids.split_whitespace() {
            if !pid.is_empty() {
                append_log(logs, &format!("[Agentote] Stopping Hub process PID {}", pid));
                let _ = Command::new("kill").args(["-TERM", pid]).status();
            }
        }
        for _ in 0..10 {
            if !is_port_open(8787) {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        for pid in pids.split_whitespace() {
            if !pid.is_empty() {
                let _ = Command::new("kill").args(["-KILL", pid]).status();
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn kill_port_8787_listeners(_logs: &Arc<Mutex<String>>) {}

#[tauri::command]
fn stop_local_hub(state: State<'_, HubState>) -> HubLocalInfo {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    if is_port_open(8787) {
        kill_port_8787_listeners(&state.logs);
    }
    get_hub_local_info(state)
}

#[tauri::command]
fn list_system_fonts() -> Vec<String> {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = Command::new("osascript")
            .args([
                "-l",
                "JavaScript",
                "-e",
                "ObjC.import('AppKit'); JSON.stringify(ObjC.deepUnwrap($.NSFontManager.sharedFontManager.availableFontFamilies));",
            ])
            .output()
        {
            if out.status.success() {
                if let Ok(list) = serde_json::from_slice::<Vec<String>>(&out.stdout) {
                    return list;
                }
            }
        }
    }
    Vec::new()
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(HubState::default())
        .invoke_handler(tauri::generate_handler![
            get_hub_local_info,
            start_local_hub,
            stop_local_hub,
            list_system_fonts,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(state) = window.try_state::<HubState>() {
                    if let Ok(mut guard) = state.child.lock() {
                        if let Some(mut child) = guard.take() {
                            let _ = child.kill();
                        }
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Agentote desktop");
}
