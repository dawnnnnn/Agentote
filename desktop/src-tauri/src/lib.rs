use serde::{Deserialize, Serialize};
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

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LaunchAgentStatus {
    supported: bool,
    enabled: bool,
    loaded: bool,
    plist_path: String,
    error: Option<String>,
}

fn launch_agent_plist_path() -> PathBuf {
    home_directory()
        .join("Library")
        .join("LaunchAgents")
        .join("com.agentote.hub.plist")
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

#[cfg(target_os = "macos")]
fn current_uid() -> String {
    Command::new("id")
        .arg("-u")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "501".to_string())
}

#[cfg(target_os = "macos")]
fn is_launch_agent_loaded() -> bool {
    let domain = format!("gui/{}/com.agentote.hub", current_uid());
    Command::new("launchctl")
        .args(["print", &domain])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[tauri::command]
fn get_launch_agent_status() -> LaunchAgentStatus {
    #[cfg(target_os = "macos")]
    {
        let plist = launch_agent_plist_path();
        LaunchAgentStatus {
            supported: true,
            enabled: plist.exists(),
            loaded: is_launch_agent_loaded(),
            plist_path: plist.to_string_lossy().to_string(),
            error: None,
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        LaunchAgentStatus {
            supported: false,
            enabled: false,
            loaded: false,
            plist_path: String::new(),
            error: None,
        }
    }
}

#[tauri::command]
fn set_launch_agent_enabled(
    state: State<'_, HubState>,
    enabled: bool,
    custom_server_dir: Option<String>,
) -> LaunchAgentStatus {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (state, enabled, custom_server_dir);
        return LaunchAgentStatus {
            supported: false,
            enabled: false,
            loaded: false,
            plist_path: String::new(),
            error: Some("仅支持 macOS 后台常驻服务".to_string()),
        };
    }

    #[cfg(target_os = "macos")]
    {
        let plist = launch_agent_plist_path();
        let plist_str = plist.to_string_lossy().to_string();
        let uid = current_uid();
        let domain = format!("gui/{}", uid);
        let service_target = format!("{}/com.agentote.hub", domain);

        if !enabled {
            let _ = Command::new("launchctl")
                .args(["bootout", &service_target])
                .status();
            let _ = Command::new("launchctl")
                .args(["unload", "-w", &plist_str])
                .status();
            let _ = fs::remove_file(&plist);
            return get_launch_agent_status();
        }

        let bun = match find_bun_executable() {
            Some(b) => b.to_string_lossy().to_string(),
            None => {
                return LaunchAgentStatus {
                    supported: true,
                    enabled: plist.exists(),
                    loaded: is_launch_agent_loaded(),
                    plist_path: plist_str,
                    error: Some("未找到 bun 可执行文件".to_string()),
                };
            }
        };

        let server_dir = custom_server_dir
            .filter(|d| !d.trim().is_empty())
            .or_else(|| state.server_dir.lock().ok().and_then(|g| g.clone()))
            .unwrap_or_else(default_server_dir);

        let home = home_directory();
        let agentote_dir = home.join(".agentote");
        let _ = fs::create_dir_all(&agentote_dir);
        if let Some(parent) = plist.parent() {
            let _ = fs::create_dir_all(parent);
        }

        let log_path = agentote_dir.join("hub-launchd.log").to_string_lossy().to_string();
        let path_env = format!(
            "/opt/homebrew/bin:/usr/local/bin:{}/.local/bin:{}/.bun/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            home.to_string_lossy(),
            home.to_string_lossy()
        );

        let plist_content = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.agentote.hub</string>
  <key>ProgramArguments</key>
  <array>
    <string>{bun}</string>
    <string>run</string>
    <string>src/index.ts</string>
  </array>
  <key>WorkingDirectory</key>
  <string>{cwd}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>{path}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>{log}</string>
  <key>StandardErrorPath</key>
  <string>{log}</string>
</dict>
</plist>
"#,
            bun = xml_escape(&bun),
            cwd = xml_escape(&server_dir),
            path = xml_escape(&path_env),
            log = xml_escape(&log_path),
        );

        if let Err(e) = fs::write(&plist, plist_content) {
            return LaunchAgentStatus {
                supported: true,
                enabled: false,
                loaded: false,
                plist_path: plist_str,
                error: Some(format!("写入 plist 失败: {}", e)),
            };
        }

        // Stop any existing Tauri-managed or manual listener on 8787 so launchd owns it cleanly
        if let Ok(mut guard) = state.child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
        if is_port_open(8787) {
            kill_port_8787_listeners(&state.logs);
        }

        let _ = Command::new("launchctl")
            .args(["bootout", &service_target])
            .status();

        let boot_out = Command::new("launchctl")
            .args(["bootstrap", &domain, &plist_str])
            .output();

        let mut error_msg: Option<String> = None;
        if let Ok(out) = boot_out {
            if !out.status.success() {
                let load_out = Command::new("launchctl")
                    .args(["load", "-w", &plist_str])
                    .output();
                if let Ok(lout) = load_out {
                    if !lout.status.success() {
                        let msg = String::from_utf8_lossy(&lout.stderr).trim().to_string();
                        if !msg.is_empty() {
                            error_msg = Some(msg);
                        }
                    }
                }
            }
        }

        let mut status = get_launch_agent_status();
        status.error = error_msg;
        status
    }
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
struct WindowBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

fn window_bounds_path() -> PathBuf {
    home_directory().join(".agentote").join("desktop-settings.json")
}

fn load_window_bounds() -> Option<WindowBounds> {
    let raw = fs::read_to_string(window_bounds_path()).ok()?;
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    serde_json::from_value(val.get("windowBounds")?.clone()).ok()
}

fn save_window_bounds(bounds: &WindowBounds) {
    let path = window_bounds_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let mut root = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| serde_json::json!({}));
    if let Some(obj) = root.as_object_mut() {
        if let Ok(bval) = serde_json::to_value(bounds) {
            obj.insert("windowBounds".to_string(), bval);
        }
    }
    if let Ok(text) = serde_json::to_string_pretty(&root) {
        let _ = fs::write(path, text);
    }
}

fn position_notch_window(win: &tauri::WebviewWindow, width: f64, height: f64) {
    let _ = win.set_size(tauri::LogicalSize::new(width, height));
    if let Ok(Some(monitor)) = win.primary_monitor().or_else(|_| win.current_monitor()) {
        let scale = monitor.scale_factor();
        let mon_pos = monitor.position();
        let mon_size = monitor.size();
        let mon_w_logical = mon_size.width as f64 / scale;
        let mon_x_logical = mon_pos.x as f64 / scale;
        let mon_y_logical = mon_pos.y as f64 / scale;
        let x = mon_x_logical + (mon_w_logical - width) / 2.0;
        #[cfg(target_os = "macos")]
        let y = mon_y_logical + 2.0;
        #[cfg(not(target_os = "macos"))]
        let y = mon_y_logical + 8.0;
        let _ = win.set_position(tauri::LogicalPosition::new(x, y));
    }
}

fn ensure_notch_window(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    if let Some(existing) = app.get_webview_window("notch") {
        return Some(existing);
    }
    let builder = tauri::WebviewWindowBuilder::new(
        app,
        "notch",
        tauri::WebviewUrl::App("index.html?view=notch".into()),
    )
    .title("Agentote Notch")
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible_on_all_workspaces(true)
    .focusable(false)
    .resizable(false)
    .inner_size(280.0, 38.0);

    match builder.build() {
        Ok(win) => {
            position_notch_window(&win, 280.0, 38.0);
            Some(win)
        }
        Err(_) => None,
    }
}

#[tauri::command]
async fn set_notch_visible(app: tauri::AppHandle, visible: bool) -> bool {
    if visible {
        if let Some(win) = ensure_notch_window(&app) {
            let _ = win.show();
            return true;
        }
        false
    } else {
        if let Some(win) = app.get_webview_window("notch") {
            let _ = win.hide();
            let _ = win.close();
        }
        false
    }
}

#[tauri::command]
async fn resize_notch_window(app: tauri::AppHandle, width: f64, height: f64) {
    if let Some(win) = app.get_webview_window("notch") {
        position_notch_window(&win, width, height);
    }
}

#[tauri::command]
async fn focus_main_window(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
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
            get_launch_agent_status,
            set_launch_agent_enabled,
            set_notch_visible,
            resize_notch_window,
            focus_main_window,
        ])
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                if let Some(b) = load_window_bounds() {
                    let w = b.width.max(900);
                    let h = b.height.max(600);
                    let _ = win.set_size(tauri::PhysicalSize::new(w, h));
                    let _ = win.set_position(tauri::PhysicalPosition::new(b.x, b.y));
                    if b.maximized {
                        let _ = win.maximize();
                    }
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_) => {
                    if let (Ok(size), Ok(pos)) = (window.inner_size(), window.outer_position()) {
                        let maximized = window.is_maximized().unwrap_or(false);
                        if size.width >= 900 && size.height >= 600 {
                            save_window_bounds(&WindowBounds {
                                x: pos.x,
                                y: pos.y,
                                width: size.width,
                                height: size.height,
                                maximized,
                            });
                        }
                    }
                }
                tauri::WindowEvent::Destroyed => {
                    if let Some(notch) = window.app_handle().get_webview_window("notch") {
                        let _ = notch.close();
                    }
                    if let Some(state) = window.try_state::<HubState>() {
                        if let Ok(mut guard) = state.child.lock() {
                            if let Some(mut child) = guard.take() {
                                let _ = child.kill();
                            }
                        }
                    }
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Agentote desktop");
}
