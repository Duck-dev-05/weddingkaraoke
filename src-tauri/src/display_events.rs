use std::{
    collections::HashSet,
    ffi::c_void,
    mem::{size_of, zeroed},
    ptr::{null, null_mut},
    thread,
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use windows_sys::Win32::{
    Devices::Display::{
        DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,
        DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EMBEDDED,
        DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EXTERNAL, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DVI,
        DISPLAYCONFIG_OUTPUT_TECHNOLOGY_HD15, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_HDMI,
        DISPLAYCONFIG_OUTPUT_TECHNOLOGY_INTERNAL, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_LVDS,
        DISPLAYCONFIG_PATH_INFO, DISPLAYCONFIG_SOURCE_DEVICE_NAME,
        DISPLAYCONFIG_TARGET_DEVICE_NAME, DISPLAYCONFIG_TOPOLOGY_CLONE,
        DISPLAYCONFIG_TOPOLOGY_EXTEND, DISPLAYCONFIG_TOPOLOGY_EXTERNAL,
        DISPLAYCONFIG_TOPOLOGY_ID, DISPLAYCONFIG_TOPOLOGY_INTERNAL,
        DISPLAYCONFIG_VIDEO_OUTPUT_TECHNOLOGY, DisplayConfigGetDeviceInfo,
        GetDisplayConfigBufferSizes, QDC_DATABASE_CURRENT, QDC_ONLY_ACTIVE_PATHS,
        QueryDisplayConfig,
    },
    Foundation::{ERROR_SUCCESS, HWND, LPARAM, LRESULT, WPARAM},
    Graphics::Gdi::{DEVMODEW, ENUM_CURRENT_SETTINGS, EnumDisplaySettingsW},
    System::LibraryLoader::GetModuleHandleW,
    UI::WindowsAndMessaging::{
        CREATESTRUCTW, CreateWindowExW, DefWindowProcW, DispatchMessageW, GWLP_USERDATA,
        GetMessageW, GetWindowLongPtrW, MSG, RegisterClassExW, SetWindowLongPtrW, TranslateMessage,
        WM_DEVICECHANGE, WM_DISPLAYCHANGE, WM_NCCREATE, WNDCLASSEXW, WS_POPUP,
    },
};

pub const DISPLAY_CHANGE_EVENT: &str = "vikara-display-changed";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OsDisplayMetadata {
    pub device_name: String,
    pub friendly_name: Option<String>,
    pub connection_type: Option<String>,
    pub is_internal: bool,
    pub refresh_rate_hz: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OsDisplayTopology {
    /// Classified Windows topology:
    /// "pc-screen-only" | "duplicate" | "extend" | "second-screen-only" | "unavailable"
    pub topology: String,
    /// Raw Windows DISPLAYCONFIG_TOPOLOGY_ID from QDC_DATABASE_CURRENT:
    /// "internal" | "clone" | "extend" | "external" | null
    pub raw_topology_id: Option<String>,
    pub active_path_count: u32,
    pub unique_source_count: u32,
    pub has_internal_display: bool,
    pub has_external_display: bool,
}

fn wide_to_string(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len]).trim().to_string()
}

fn map_output_technology(tech: DISPLAYCONFIG_VIDEO_OUTPUT_TECHNOLOGY) -> (Option<String>, bool) {
    if tech == DISPLAYCONFIG_OUTPUT_TECHNOLOGY_INTERNAL
        || tech == DISPLAYCONFIG_OUTPUT_TECHNOLOGY_LVDS
        || tech == DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EMBEDDED
    {
        return (Some("Màn hình tích hợp".to_string()), true);
    }
    if tech == DISPLAYCONFIG_OUTPUT_TECHNOLOGY_HDMI {
        return (Some("HDMI".to_string()), false);
    }
    if tech == DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EXTERNAL {
        return (Some("DisplayPort / USB-C".to_string()), false);
    }
    if tech == DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DVI {
        return (Some("DVI".to_string()), false);
    }
    if tech == DISPLAYCONFIG_OUTPUT_TECHNOLOGY_HD15 {
        return (Some("VGA".to_string()), false);
    }
    (None, false)
}

fn query_refresh_rate_hz(device_name_wide: &[u16]) -> Option<u32> {
    unsafe {
        let mut devmode: DEVMODEW = zeroed();
        devmode.dmSize = size_of::<DEVMODEW>() as u16;
        if EnumDisplaySettingsW(device_name_wide.as_ptr(), ENUM_CURRENT_SETTINGS, &mut devmode) != 0
        {
            if devmode.dmDisplayFrequency > 1 {
                return Some(devmode.dmDisplayFrequency);
            }
        }
    }
    None
}

#[tauri::command]
pub fn get_display_metadata() -> Vec<OsDisplayMetadata> {
    let mut results = Vec::new();
    unsafe {
        let mut path_count: u32 = 0;
        let mut mode_count: u32 = 0;
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut path_count, &mut mode_count)
            != ERROR_SUCCESS
            || path_count == 0
        {
            return results;
        }

        let mut paths: Vec<DISPLAYCONFIG_PATH_INFO> = vec![zeroed(); path_count as usize];
        let mut modes: Vec<DISPLAYCONFIG_MODE_INFO> = vec![zeroed(); mode_count as usize];

        if QueryDisplayConfig(
            QDC_ONLY_ACTIVE_PATHS,
            &mut path_count,
            paths.as_mut_ptr(),
            &mut mode_count,
            modes.as_mut_ptr(),
            null_mut(),
        ) != ERROR_SUCCESS
        {
            return results;
        }

        for path in paths.iter().take(path_count as usize) {
            let mut source_name = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
            source_name.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
            source_name.header.size = size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32;
            source_name.header.adapterId = path.sourceInfo.adapterId;
            source_name.header.id = path.sourceInfo.id;

            if DisplayConfigGetDeviceInfo(&mut source_name.header) != ERROR_SUCCESS as i32 {
                continue;
            }
            let device_name = wide_to_string(&source_name.viewGdiDeviceName);
            if device_name.is_empty() {
                continue;
            }
            if results.iter().any(|r: &OsDisplayMetadata| r.device_name == device_name) {
                continue;
            }

            let mut target_name = DISPLAYCONFIG_TARGET_DEVICE_NAME::default();
            target_name.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME;
            target_name.header.size = size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32;
            target_name.header.adapterId = path.targetInfo.adapterId;
            target_name.header.id = path.targetInfo.id;

            let (friendly_name, connection_type, is_internal) =
                if DisplayConfigGetDeviceInfo(&mut target_name.header) == ERROR_SUCCESS as i32 {
                    let raw_friendly = wide_to_string(&target_name.monitorFriendlyDeviceName);
                    let (conn, internal) = map_output_technology(target_name.outputTechnology);
                    let friendly = if raw_friendly.is_empty() {
                        None
                    } else {
                        Some(raw_friendly)
                    };
                    (friendly, conn, internal)
                } else {
                    (None, None, false)
                };

            let refresh_rate_hz = query_refresh_rate_hz(&source_name.viewGdiDeviceName);

            results.push(OsDisplayMetadata {
                device_name,
                friendly_name,
                connection_type,
                is_internal,
                refresh_rate_hz,
            });
        }
    }
    results
}

fn query_raw_topology_id() -> Option<&'static str> {
    unsafe {
        let mut path_count: u32 = 0;
        let mut mode_count: u32 = 0;
        if GetDisplayConfigBufferSizes(QDC_DATABASE_CURRENT, &mut path_count, &mut mode_count)
            != ERROR_SUCCESS
            || path_count == 0
        {
            return None;
        }

        let mut paths: Vec<DISPLAYCONFIG_PATH_INFO> = vec![zeroed(); path_count as usize];
        let mut modes: Vec<DISPLAYCONFIG_MODE_INFO> = vec![zeroed(); mode_count as usize];
        let mut topology_id: DISPLAYCONFIG_TOPOLOGY_ID = 0;

        if QueryDisplayConfig(
            QDC_DATABASE_CURRENT,
            &mut path_count,
            paths.as_mut_ptr(),
            &mut mode_count,
            modes.as_mut_ptr(),
            &mut topology_id,
        ) != ERROR_SUCCESS
        {
            return None;
        }

        if topology_id == DISPLAYCONFIG_TOPOLOGY_INTERNAL {
            Some("internal")
        } else if topology_id == DISPLAYCONFIG_TOPOLOGY_CLONE {
            Some("clone")
        } else if topology_id == DISPLAYCONFIG_TOPOLOGY_EXTEND {
            Some("extend")
        } else if topology_id == DISPLAYCONFIG_TOPOLOGY_EXTERNAL {
            Some("external")
        } else {
            None
        }
    }
}

fn classify_active_topology(
    active_path_count: u32,
    unique_source_count: u32,
    has_internal_display: bool,
    has_external_display: bool,
) -> &'static str {
    if active_path_count == 0 || unique_source_count == 0 {
        "unavailable"
    } else if unique_source_count == 1 {
        if active_path_count > 1 {
            // One logical source drives multiple active targets: duplicate.
            "duplicate"
        } else if !has_internal_display && has_external_display {
            "second-screen-only"
        } else {
            "pc-screen-only"
        }
    } else {
        // Multiple independent logical sources mean the desktop is extended.
        "extend"
    }
}

#[tauri::command]
pub fn get_display_topology() -> OsDisplayTopology {
    let raw_topology_id = query_raw_topology_id();
    let mut active_path_count: u32 = 0;
    let mut unique_sources: HashSet<(u32, i32, u32)> = HashSet::new();
    let mut has_internal_display = false;
    let mut has_external_display = false;

    unsafe {
        let mut path_count: u32 = 0;
        let mut mode_count: u32 = 0;
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut path_count, &mut mode_count)
            == ERROR_SUCCESS
            && path_count > 0
        {
            let mut paths: Vec<DISPLAYCONFIG_PATH_INFO> = vec![zeroed(); path_count as usize];
            let mut modes: Vec<DISPLAYCONFIG_MODE_INFO> = vec![zeroed(); mode_count as usize];

            if QueryDisplayConfig(
                QDC_ONLY_ACTIVE_PATHS,
                &mut path_count,
                paths.as_mut_ptr(),
                &mut mode_count,
                modes.as_mut_ptr(),
                null_mut(),
            ) == ERROR_SUCCESS
            {
                active_path_count = path_count;
                for path in paths.iter().take(path_count as usize) {
                    unique_sources.insert((
                        path.sourceInfo.adapterId.LowPart,
                        path.sourceInfo.adapterId.HighPart,
                        path.sourceInfo.id,
                    ));

                    let mut target_name = DISPLAYCONFIG_TARGET_DEVICE_NAME::default();
                    target_name.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME;
                    target_name.header.size =
                        size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32;
                    target_name.header.adapterId = path.targetInfo.adapterId;
                    target_name.header.id = path.targetInfo.id;

                    if DisplayConfigGetDeviceInfo(&mut target_name.header) == ERROR_SUCCESS as i32
                    {
                        let (_, is_internal) =
                            map_output_technology(target_name.outputTechnology);
                        if is_internal {
                            has_internal_display = true;
                        } else {
                            has_external_display = true;
                        }
                    }
                }
            }
        }
    }

    let unique_source_count = unique_sources.len() as u32;

    // Derive topology exclusively from currently active paths. The topology ID
    // returned with QDC_DATABASE_CURRENT is a saved configuration and may not
    // describe temporary or in-progress display configurations.
    let topology = classify_active_topology(
        active_path_count,
        unique_source_count,
        has_internal_display,
        has_external_display,
    );

    OsDisplayTopology {
        topology: topology.to_string(),
        raw_topology_id: raw_topology_id.map(str::to_string),
        active_path_count,
        unique_source_count,
        has_internal_display,
        has_external_display,
    }
}

unsafe extern "system" fn display_change_window_proc(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if message == WM_NCCREATE {
        let create = unsafe { &*(lparam as *const CREATESTRUCTW) };
        unsafe {
            SetWindowLongPtrW(window, GWLP_USERDATA, create.lpCreateParams as isize);
        }
    }

    if message == WM_DISPLAYCHANGE || message == WM_DEVICECHANGE {
        let app_handle = unsafe { GetWindowLongPtrW(window, GWLP_USERDATA) };
        if app_handle != 0 {
            let app_handle = unsafe { &*(app_handle as *const AppHandle) };
            if app_handle.get_webview_window("main").is_some() {
                let _ = app_handle.emit_to("main", DISPLAY_CHANGE_EVENT, ());
            }
        }
    }

    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}

#[cfg(test)]
mod tests {
    use super::classify_active_topology;

    #[test]
    fn classifies_no_active_paths_as_unavailable() {
        assert_eq!(classify_active_topology(0, 0, false, false), "unavailable");
    }

    #[test]
    fn classifies_single_internal_display() {
        assert_eq!(
            classify_active_topology(1, 1, true, false),
            "pc-screen-only"
        );
    }

    #[test]
    fn classifies_single_external_display() {
        assert_eq!(
            classify_active_topology(1, 1, false, true),
            "second-screen-only"
        );
    }

    #[test]
    fn classifies_multiple_targets_for_one_source_as_duplicate() {
        assert_eq!(
            classify_active_topology(2, 1, true, true),
            "duplicate"
        );
    }

    #[test]
    fn classifies_multiple_independent_sources_as_extend() {
        assert_eq!(classify_active_topology(3, 3, true, true), "extend");
        assert_eq!(classify_active_topology(4, 3, true, true), "extend");
    }
}

pub fn start(app_handle: AppHandle) {
    let spawn_result = thread::Builder::new()
        .name("display-change-listener".into())
        .spawn(move || unsafe {
            let class_name: Vec<u16> = "ViKaraDisplayChangeListener\0".encode_utf16().collect();
            let instance = GetModuleHandleW(null());
            let mut window_class: WNDCLASSEXW = zeroed();
            window_class.cbSize = std::mem::size_of::<WNDCLASSEXW>() as u32;
            window_class.lpfnWndProc = Some(display_change_window_proc);
            window_class.hInstance = instance;
            window_class.lpszClassName = class_name.as_ptr();

            if RegisterClassExW(&window_class) == 0 {
                eprintln!("Could not register the display-change listener window");
                return;
            }

            let app_handle = Box::new(app_handle);
            let window = CreateWindowExW(
                0,
                class_name.as_ptr(),
                class_name.as_ptr(),
                WS_POPUP,
                0,
                0,
                0,
                0,
                null_mut(),
                null_mut(),
                instance,
                (&*app_handle as *const AppHandle).cast::<c_void>(),
            );

            if window.is_null() {
                eprintln!("Could not create the display-change listener window");
                return;
            }

            let mut message: MSG = zeroed();
            while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        });

    if let Err(error) = spawn_result {
        eprintln!("Could not start the display-change listener: {error}");
    }
}
