const MINIMUM_WINDOWS_MAJOR: u32 = 10;
const MINIMUM_WINDOWS_BUILD: u32 = 16_299;

fn is_supported_version(major: u32, build: u32) -> bool {
    major > MINIMUM_WINDOWS_MAJOR
        || (major == MINIMUM_WINDOWS_MAJOR && build >= MINIMUM_WINDOWS_BUILD)
}

#[cfg(target_os = "windows")]
pub fn check_before_startup() -> bool {
    use std::mem::size_of;
    #[repr(C)]
    struct OsVersionInfoW {
        size: u32,
        major: u32,
        minor: u32,
        build: u32,
        platform_id: u32,
        service_pack: [u16; 128],
    }

    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn RtlGetVersion(version_info: *mut OsVersionInfoW) -> i32;
    }

    let mut version = OsVersionInfoW {
        size: size_of::<OsVersionInfoW>() as u32,
        major: 0,
        minor: 0,
        build: 0,
        platform_id: 0,
        service_pack: [0; 128],
    };

    // RtlGetVersion reports the real OS version and is not affected by the
    // application's Windows compatibility manifest.
    let status = unsafe { RtlGetVersion(&mut version) };
    if status != 0 {
        show_error(
            "Không thể xác minh phiên bản Windows này. Vui lòng cập nhật lên Windows 10 phiên bản 1709 (build 16299) trở lên rồi mở lại ứng dụng.\n\nViKara Wedding could not verify this version of Windows. Please update to Windows 10 version 1709 (build 16299) or newer, then reopen the app.",
        );
        return false;
    }

    if is_supported_version(version.major, version.build) {
        return true;
    }

    let message = format!(
        "ViKara Wedding không thể chạy trên phiên bản Windows này.\n\nPhát hiện: Windows {}.{} (build {}).\nYêu cầu tối thiểu: Windows 10 phiên bản 1709 (build 16299), 64-bit hoặc Windows 11.\nVui lòng cập nhật Windows rồi mở lại ứng dụng.\n\nViKara Wedding cannot run on this version of Windows.\nMinimum required: 64-bit Windows 10 version 1709 (build 16299), or Windows 11.\nPlease upgrade Windows and reopen the app.",
        version.major, version.minor, version.build
    );
    show_error(&message);
    false
}

#[cfg(target_os = "windows")]
fn show_error(message: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK, MessageBoxW};

    let message: Vec<u16> = message.encode_utf16().chain(std::iter::once(0)).collect();
    let title: Vec<u16> = "ViKara Wedding — Windows không được hỗ trợ / Unsupported Windows"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            message.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::is_supported_version;

    #[test]
    fn rejects_windows_10_1511_and_1607() {
        assert!(!is_supported_version(10, 10_586));
        assert!(!is_supported_version(10, 14_393));
    }

    #[test]
    fn accepts_windows_10_1709_and_newer() {
        assert!(is_supported_version(10, 16_299));
        assert!(is_supported_version(10, 19_045));
    }

    #[test]
    fn accepts_windows_11() {
        assert!(is_supported_version(10, 22_000));
    }
}
