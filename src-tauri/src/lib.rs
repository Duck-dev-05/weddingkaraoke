use tauri::{AppHandle, Manager, Theme, WebviewUrl, WebviewWindowBuilder, WindowEvent};

#[cfg(target_os = "windows")]
mod display_events;
mod windows_compat;
mod guest_server;
mod guest_youtube;
mod system_audio;
mod welcome_media;

/// Injected into all frames (including embedded YouTube iframes) so YouTube
/// creator end-screen cards, post-end suggested video walls, and pause
/// recommendation shelves never appear on the wedding TV or operator preview.
const YOUTUBE_CLEAN_OVERLAY_SCRIPT: &str = r#"
(() => {
  try {
    const host = (window.location && window.location.hostname) || "";
    if (!/(^|\.)youtube(?:-nocookie)?\.com$/i.test(host)) return;

    const STYLE_ID = "vikara-yt-clean-overlay";
    const CSS = `
      .ytp-ce-element,
      .ytp-ce-element-show,
      .ytp-ce-covering-overlay,
      .ytp-ce-element-shadow,
      .ytp-ce-covering-image,
      .ytp-ce-expanding-image,
      .ytp-ce-video,
      .ytp-ce-playlist,
      .ytp-ce-channel,
      .ytp-ce-website,
      .html5-endscreen,
      .ytp-endscreen-content,
      .ytp-endscreen-previous,
      .ytp-endscreen-next,
      .ytp-videowall-still,
      .ytp-show-tiles .ytp-videowall-still,
      .ytp-pause-overlay,
      .ytp-pause-overlay-container,
      .ytp-scroll-min,
      .ytp-suggested-action,
      .ytp-cards-teaser,
      .ytp-cards-button,
      .ytp-paid-content-overlay {
        display: none !important;
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    `;

    const ensureStyle = () => {
      if (document.getElementById(STYLE_ID)) return;
      const target = document.head || document.documentElement;
      if (!target) return;
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS;
      target.appendChild(style);
    };

    ensureStyle();
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", ensureStyle, { once: true });
    }
    const observer = new MutationObserver(() => ensureStyle());
    observer.observe(document.documentElement || document, {
      childList: true,
      subtree: true,
    });
  } catch {
    // Ignore errors inside third-party frames
  }
})();
"#;

#[cfg(target_os = "windows")]
static CTRL_C_APP_HANDLE: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

#[cfg(target_os = "windows")]
unsafe extern "system" fn console_ctrl_handler(ctrl_type: u32) -> i32 {
    use windows_sys::Win32::System::Console::{
        CTRL_BREAK_EVENT, CTRL_CLOSE_EVENT, CTRL_C_EVENT,
    };
    if matches!(ctrl_type, CTRL_C_EVENT | CTRL_BREAK_EVENT | CTRL_CLOSE_EVENT) {
        if let Some(app) = CTRL_C_APP_HANDLE.get() {
            if let Some(tv) = app.get_webview_window("tv-display") {
                let _ = tv.destroy();
            }
            app.exit(0);
        } else {
            std::process::exit(0);
        }
        1
    } else {
        0
    }
}

#[cfg(target_os = "windows")]
fn install_ctrl_c_handler(app_handle: AppHandle) {
    let _ = CTRL_C_APP_HANDLE.set(app_handle);
    unsafe {
        windows_sys::Win32::System::Console::SetConsoleCtrlHandler(
            Some(console_ctrl_handler),
            1,
        );
    }
}

#[tauri::command]
async fn create_tv_window(app: AppHandle, x: f64, y: f64) -> Result<(), String> {
    if app.get_webview_window("tv-display").is_some() {
        return Ok(());
    }

    WebviewWindowBuilder::new(
        &app,
        "tv-display",
        WebviewUrl::App("index.html?display=tv".into()),
    )
    .title("ViKara Wedding — Màn hình TV")
    .position(x, y)
    .inner_size(960.0, 540.0)
    .decorations(false)
    .resizable(false)
    .visible(false)
    .focused(false)
    .skip_taskbar(true)
    .initialization_script_for_all_frames(YOUTUBE_CLEAN_OVERLAY_SCRIPT)
    .build()
    .map(|_| ())
    .map_err(|err| err.to_string())
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
fn get_display_metadata() -> Vec<()> {
    Vec::new()
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
fn get_display_topology() -> Option<()> {
    None
}

#[tauri::command]
fn get_db_init_sql() -> &'static str {
    include_str!("../migrations/001_init.sql")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    if !windows_compat::check_before_startup() {
        std::process::exit(1);
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            create_tv_window,
            get_db_init_sql,
            #[cfg(target_os = "windows")]
            display_events::get_display_metadata,
            #[cfg(not(target_os = "windows"))]
            get_display_metadata,
            #[cfg(target_os = "windows")]
            display_events::get_display_topology,
            #[cfg(not(target_os = "windows"))]
            get_display_topology,
            welcome_media::pick_welcome_video,
            welcome_media::inspect_welcome_video,
            system_audio::get_system_audio_volume,
            system_audio::set_system_audio_volume,
            system_audio::set_system_audio_mute,
            guest_server::get_lan_ip,
            guest_server::start_guest_server_cmd,
            guest_server::stop_guest_server_cmd,
            guest_server::get_guest_server_status_cmd,
            guest_server::set_guest_api_key,
        ])
        .setup(|app| {
            app.manage(guest_server::GuestServerState::new());

            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("ViKara Wedding — Karaoke tiệc cưới")
                .inner_size(1280.0, 840.0)
                .min_inner_size(1024.0, 700.0)
                .center()
                .resizable(true)
                .theme(Some(Theme::Light))
                .initialization_script_for_all_frames(YOUTUBE_CLEAN_OVERLAY_SCRIPT)
                .build()?;

            #[cfg(target_os = "windows")]
            {
                install_ctrl_c_handler(app.handle().clone());
                display_events::start(app.handle().clone());
            }
            Ok(())
        })
        // The TV window is borderless, fullscreen and hidden from the taskbar.
        // If the main window goes away, take the TV window with it so it is
        // never left stranded on the external screen.
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    WindowEvent::CloseRequested { .. } => {
                        if let Some(tv) = window.app_handle().get_webview_window("tv-display") {
                            let _ = tv.close();
                        }
                    }
                    WindowEvent::Destroyed => {
                        if let Some(tv) = window.app_handle().get_webview_window("tv-display") {
                            let _ = tv.destroy();
                        }
                        window.app_handle().exit(0);
                    }
                    _ => {}
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
