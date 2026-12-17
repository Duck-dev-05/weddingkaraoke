use std::{
    fs::{self, File},
    io::Read,
    path::Path,
};

use serde::Serialize;

/// Maximum accepted size for one Welcome Video file: 1 GB.
pub const MAX_WELCOME_VIDEO_BYTES: u64 = 1024 * 1024 * 1024;

/// Detect the real container from the first bytes of the file.
/// Returns "mp4", "webm" or "ogg", or None when the bytes are not a known video container.
pub fn detect_container(head: &[u8]) -> Option<&'static str> {
    if head.len() >= 4 && head[0..4] == [0x1a, 0x45, 0xdf, 0xa3] {
        return Some("webm"); // EBML header (WebM / Matroska)
    }
    if head.len() >= 4 && &head[0..4] == b"OggS" {
        return Some("ogg");
    }
    if head.len() >= 8 {
        let box_type = &head[4..8];
        if matches!(box_type, b"ftyp" | b"moov" | b"mdat" | b"free" | b"wide") {
            return Some("mp4"); // ISO Base Media File Format (MP4 / MOV / M4V)
        }
    }
    None
}

fn expected_container_for_extension(ext: &str) -> Option<&'static str> {
    match ext {
        "mp4" | "m4v" | "mov" => Some("mp4"),
        "webm" => Some("webm"),
        "ogv" => Some("ogg"),
        _ => None,
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WelcomeMediaInspection {
    pub path: String,
    pub file_name: String,
    pub extension: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub exists: bool,
    pub readable: bool,
    pub supported: bool,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
}

fn mime_type_for_extension(ext: &str) -> Option<&'static str> {
    match ext {
        "mp4" | "m4v" => Some("video/mp4"),
        "webm" => Some("video/webm"),
        "mov" => Some("video/quicktime"),
        "ogv" => Some("video/ogg"),
        _ => None,
    }
}

pub fn inspect_path(path: &Path) -> WelcomeMediaInspection {
    let path_str = path.to_string_lossy().to_string();
    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path_str.clone());
    let extension = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();

    let supported_mime = mime_type_for_extension(&extension);
    let supported = supported_mime.is_some();
    let mime_type = supported_mime.unwrap_or("").to_string();

    if path_str.trim().is_empty() {
        return WelcomeMediaInspection {
            path: path_str,
            file_name,
            extension,
            mime_type,
            size_bytes: 0,
            exists: false,
            readable: false,
            supported: false,
            error_code: Some("INVALID_PATH".into()),
            error_message: Some("Đường dẫn tệp video không hợp lệ.".into()),
        };
    }

    let metadata = match fs::metadata(path) {
        Ok(meta) => meta,
        Err(err) => {
            let (code, message) = match err.kind() {
                std::io::ErrorKind::NotFound => (
                    "FILE_NOT_FOUND",
                    "Không tìm thấy tệp video trên máy tính (tệp có thể đã bị xoá hoặc di chuyển).",
                ),
                std::io::ErrorKind::PermissionDenied => (
                    "FILE_UNREADABLE",
                    "Không có quyền truy cập tệp video đã chọn.",
                ),
                _ => (
                    "FILE_INACCESSIBLE",
                    "Không thể truy cập tệp video đã chọn trên máy tính.",
                ),
            };
            return WelcomeMediaInspection {
                path: path_str,
                file_name,
                extension,
                mime_type,
                size_bytes: 0,
                exists: false,
                readable: false,
                supported,
                error_code: Some(code.into()),
                error_message: Some(message.into()),
            };
        }
    };

    if !metadata.is_file() {
        return WelcomeMediaInspection {
            path: path_str,
            file_name,
            extension,
            mime_type,
            size_bytes: 0,
            exists: false,
            readable: false,
            supported: false,
            error_code: Some("NOT_A_FILE".into()),
            error_message: Some("Đường dẫn đã chọn không phải là một tệp video hợp lệ.".into()),
        };
    }

    let size_bytes = metadata.len();

    if !supported {
        return WelcomeMediaInspection {
            path: path_str,
            file_name,
            extension,
            mime_type,
            size_bytes,
            exists: true,
            readable: true,
            supported: false,
            error_code: Some("UNSUPPORTED_FORMAT".into()),
            error_message: Some(
                "Định dạng tệp không được hỗ trợ. Vui lòng chọn video MP4, WebM, MOV, M4V hoặc OGV."
                    .into(),
            ),
        };
    }

    if size_bytes == 0 {
        return WelcomeMediaInspection {
            path: path_str,
            file_name,
            extension,
            mime_type,
            size_bytes: 0,
            exists: true,
            readable: true,
            supported: true,
            error_code: Some("EMPTY_FILE".into()),
            error_message: Some("Tệp video trống hoặc bị hỏng (0 byte).".into()),
        };
    }

    if size_bytes > MAX_WELCOME_VIDEO_BYTES {
        return WelcomeMediaInspection {
            path: path_str,
            file_name,
            extension,
            mime_type,
            size_bytes,
            exists: true,
            readable: true,
            supported: true,
            error_code: Some("FILE_TOO_LARGE".into()),
            error_message: Some(
                "Tệp video vượt quá dung lượng tối đa 1 GB. Vui lòng chọn video nhỏ hơn.".into(),
            ),
        };
    }

    // Verify the file can actually be opened and read, and inspect real content.
    let mut probe = [0u8; 64];
    let read_len = match File::open(path) {
        Ok(mut file) => match file.read(&mut probe) {
            Ok(n) => Some(n),
            Err(_) => None,
        },
        Err(_) => None,
    };

    let read_len = match read_len {
        Some(n) => n,
        None => {
            return WelcomeMediaInspection {
                path: path_str,
                file_name,
                extension,
                mime_type,
                size_bytes,
                exists: true,
                readable: false,
                supported: true,
                error_code: Some("FILE_UNREADABLE".into()),
                error_message: Some("Không thể đọc dữ liệu từ tệp video đã chọn.".into()),
            };
        }
    };

    // Validate the real container from file content, not from the extension.
    let detected = detect_container(&probe[..read_len]);
    let expected = expected_container_for_extension(&extension);
    match detected {
        None => {
            return WelcomeMediaInspection {
                path: path_str,
                file_name,
                extension,
                mime_type,
                size_bytes,
                exists: true,
                readable: true,
                supported: true,
                error_code: Some("INVALID_CONTAINER".into()),
                error_message: Some(
                    "Tệp không chứa dữ liệu video hợp lệ. Tệp có thể bị hỏng hoặc không đúng định dạng."
                        .into(),
                ),
            };
        }
        Some(container) if Some(container) != expected => {
            return WelcomeMediaInspection {
                path: path_str,
                file_name,
                extension,
                mime_type,
                size_bytes,
                exists: true,
                readable: true,
                supported: true,
                error_code: Some("CONTAINER_MISMATCH".into()),
                error_message: Some(
                    "Nội dung tệp không khớp với phần mở rộng. Vui lòng chọn đúng tệp video gốc."
                        .into(),
                ),
            };
        }
        Some(_) => {}
    }

    WelcomeMediaInspection {
        path: path_str,
        file_name,
        extension,
        mime_type,
        size_bytes,
        exists: true,
        readable: true,
        supported: true,
        error_code: None,
        error_message: None,
    }
}

#[tauri::command]
pub fn inspect_welcome_video(path: String) -> WelcomeMediaInspection {
    inspect_path(Path::new(path.trim()))
}

#[cfg(target_os = "windows")]
fn open_windows_video_dialog() -> Option<String> {
    use std::{mem::zeroed, ptr::null_mut};
    use windows_sys::Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_EXPLORER, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST,
        OPENFILENAMEW,
    };

    // Double-null-terminated filter string for GetOpenFileNameW.
    let filter: Vec<u16> =
        "Video tiệc cưới (*.mp4;*.webm;*.mov;*.m4v;*.ogv)\0*.mp4;*.webm;*.mov;*.m4v;*.ogv\0Tất cả tệp (*.*)\0*.*\0\0"
            .encode_utf16()
            .collect();
    let title: Vec<u16> = "Chọn video chào mừng tiệc cưới\0".encode_utf16().collect();
    let mut file_buf: Vec<u16> = vec![0; 4096];

    let mut ofn: OPENFILENAMEW = unsafe { zeroed() };
    ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    ofn.hwndOwner = null_mut();
    ofn.lpstrFilter = filter.as_ptr();
    ofn.nFilterIndex = 1;
    ofn.lpstrFile = file_buf.as_mut_ptr();
    ofn.nMaxFile = file_buf.len() as u32;
    ofn.lpstrTitle = title.as_ptr();
    ofn.Flags = OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;

    let ok = unsafe { GetOpenFileNameW(&mut ofn) };
    if ok == 0 {
        return None;
    }

    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    let selected = String::from_utf16_lossy(&file_buf[..len]);
    if selected.trim().is_empty() {
        None
    } else {
        Some(selected)
    }
}

#[cfg(not(target_os = "windows"))]
fn open_windows_video_dialog() -> Option<String> {
    None
}

#[tauri::command]
pub async fn pick_welcome_video() -> Result<Option<WelcomeMediaInspection>, String> {
    let selected = tauri::async_runtime::spawn_blocking(open_windows_video_dialog)
        .await
        .map_err(|err| format!("Không thể mở hộp thoại chọn tệp: {err}"))?;

    Ok(selected.map(|path| inspect_path(Path::new(&path))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp_path(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "vikara_welcome_test_{}_{}",
            std::process::id(),
            name
        ))
    }

    #[test]
    fn missing_file_reports_not_found() {
        let path = temp_path("does_not_exist_12345.mp4");
        let _ = fs::remove_file(&path);
        let res = inspect_path(&path);
        assert!(!res.exists);
        assert!(!res.readable);
        assert!(res.supported);
        assert_eq!(res.error_code.as_deref(), Some("FILE_NOT_FOUND"));
    }

    #[test]
    fn unsupported_extension_is_rejected() {
        let path = temp_path("notes.txt");
        let mut file = File::create(&path).unwrap();
        file.write_all(b"not a video").unwrap();
        drop(file);

        let res = inspect_path(&path);
        let _ = fs::remove_file(&path);

        assert!(res.exists);
        assert!(!res.supported);
        assert_eq!(res.error_code.as_deref(), Some("UNSUPPORTED_FORMAT"));
    }

    #[test]
    fn empty_video_file_is_rejected() {
        let path = temp_path("empty.mp4");
        let _ = File::create(&path).unwrap();

        let res = inspect_path(&path);
        let _ = fs::remove_file(&path);

        assert!(res.exists);
        assert!(res.supported);
        assert_eq!(res.size_bytes, 0);
        assert_eq!(res.error_code.as_deref(), Some("EMPTY_FILE"));
    }

    #[test]
    fn valid_mp4_file_passes_inspection() {
        let path = temp_path("wedding_intro.MP4");
        let mut file = File::create(&path).unwrap();
        file.write_all(b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom")
            .unwrap();
        drop(file);

        let res = inspect_path(&path);
        let _ = fs::remove_file(&path);

        assert!(res.exists);
        assert!(res.readable);
        assert!(res.supported);
        assert_eq!(res.mime_type, "video/mp4");
        assert_eq!(res.extension, "mp4");
        assert!(res.size_bytes > 0);
        assert!(res.error_code.is_none());
        assert!(res.error_message.is_none());
    }

    #[test]
    fn directory_is_rejected() {
        let dir = std::env::temp_dir();
        let res = inspect_path(&dir);
        assert!(!res.exists);
        assert_eq!(res.error_code.as_deref(), Some("NOT_A_FILE"));
    }

    #[test]
    fn video_larger_than_one_gb_is_rejected() {
        let path = temp_path("huge.mp4");
        let file = File::create(&path).unwrap();
        file.set_len(MAX_WELCOME_VIDEO_BYTES + 1).unwrap();
        drop(file);

        let res = inspect_path(&path);
        let _ = fs::remove_file(&path);

        assert_eq!(res.size_bytes, MAX_WELCOME_VIDEO_BYTES + 1);
        assert_eq!(res.error_code.as_deref(), Some("FILE_TOO_LARGE"));
    }

    #[test]
    fn text_file_renamed_as_mp4_is_rejected_by_content() {
        let path = temp_path("fake.mp4");
        let mut file = File::create(&path).unwrap();
        file.write_all(b"this is only plain text, not a video").unwrap();
        drop(file);

        let res = inspect_path(&path);
        let _ = fs::remove_file(&path);

        assert!(res.exists);
        assert!(res.readable);
        assert_eq!(res.error_code.as_deref(), Some("INVALID_CONTAINER"));
    }

    #[test]
    fn mp4_content_with_wrong_extension_is_rejected() {
        let path = temp_path("clip.webm");
        let mut file = File::create(&path).unwrap();
        file.write_all(b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom")
            .unwrap();
        drop(file);

        let res = inspect_path(&path);
        let _ = fs::remove_file(&path);

        assert_eq!(res.error_code.as_deref(), Some("CONTAINER_MISMATCH"));
    }

    #[test]
    fn detects_real_video_containers_from_bytes() {
        assert_eq!(detect_container(&[0x1a, 0x45, 0xdf, 0xa3, 0x01]), Some("webm"));
        assert_eq!(detect_container(b"OggS\x00\x02"), Some("ogg"));
        assert_eq!(
            detect_container(b"\x00\x00\x00\x18ftypqt  \x00\x00"),
            Some("mp4")
        );
        assert_eq!(detect_container(b"plain text"), None);
    }
}
