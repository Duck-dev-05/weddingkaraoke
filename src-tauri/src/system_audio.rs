use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemAudioVolume {
    pub supported: bool,
    pub volume_percent: u8,
    pub muted: bool,
}

#[cfg(target_os = "windows")]
mod win_wasapi {
    use super::SystemAudioVolume;
    use std::{ffi::c_void, ptr::null_mut};
    use windows_sys::{
        Win32::System::Com::{
            CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
        },
        core::{GUID, HRESULT},
    };

    const CLSID_MM_DEVICE_ENUMERATOR: GUID =
        GUID::from_u128(0xbcde0395_e52f_467c_8e3d_c4579291692e);
    const IID_IMM_DEVICE_ENUMERATOR: GUID =
        GUID::from_u128(0xa95664d2_9614_4f35_a746_de8db63617e6);
    const IID_IAUDIO_ENDPOINT_VOLUME: GUID =
        GUID::from_u128(0x5cdf2c82_841e_4546_9722_0cf74078229a);

    const E_RENDER: u32 = 0;
    const E_MULTIMEDIA: u32 = 1;
    const RPC_E_CHANGED_MODE: HRESULT = 0x80010106u32 as i32;

    struct ComGuard {
        should_uninit: bool,
    }

    impl ComGuard {
        fn init() -> Result<Self, String> {
            let hr = unsafe { CoInitializeEx(null_mut(), COINIT_MULTITHREADED as u32) };
            if hr >= 0 {
                Ok(Self {
                    should_uninit: true,
                })
            } else if hr == RPC_E_CHANGED_MODE {
                Ok(Self {
                    should_uninit: false,
                })
            } else {
                Err(format!("CoInitializeEx failed: 0x{:08X}", hr as u32))
            }
        }
    }

    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe { CoUninitialize() };
            }
        }
    }

    struct ComPtr(*mut c_void);

    impl ComPtr {
        unsafe fn vtable_fn(&self, index: usize) -> *const c_void {
            unsafe {
                let vtbl = *(self.0 as *const *const *const c_void);
                *vtbl.add(index)
            }
        }
    }

    impl Drop for ComPtr {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let release: unsafe extern "system" fn(*mut c_void) -> u32 =
                        std::mem::transmute(self.vtable_fn(2));
                    release(self.0);
                }
            }
        }
    }

    fn with_endpoint_volume<T, F>(f: F) -> Result<T, String>
    where
        F: FnOnce(&ComPtr) -> Result<T, String>,
    {
        let _com = ComGuard::init()?;

        let mut enum_raw: *mut c_void = null_mut();
        let hr = unsafe {
            CoCreateInstance(
                &CLSID_MM_DEVICE_ENUMERATOR,
                null_mut(),
                CLSCTX_ALL,
                &IID_IMM_DEVICE_ENUMERATOR,
                &mut enum_raw,
            )
        };
        if hr < 0 || enum_raw.is_null() {
            return Err(format!("Cannot create MMDeviceEnumerator: 0x{:08X}", hr as u32));
        }
        let enumerator = ComPtr(enum_raw);

        // IMMDeviceEnumerator::GetDefaultAudioEndpoint (vtable slot 4)
        let mut device_raw: *mut c_void = null_mut();
        let hr = unsafe {
            let get_default: unsafe extern "system" fn(
                *mut c_void,
                u32,
                u32,
                *mut *mut c_void,
            ) -> HRESULT = std::mem::transmute(enumerator.vtable_fn(4));
            get_default(enumerator.0, E_RENDER, E_MULTIMEDIA, &mut device_raw)
        };
        if hr < 0 || device_raw.is_null() {
            return Err("Không tìm thấy thiết bị phát âm thanh mặc định của Windows.".into());
        }
        let device = ComPtr(device_raw);

        // IMMDevice::Activate (vtable slot 3)
        let mut vol_raw: *mut c_void = null_mut();
        let hr = unsafe {
            let activate: unsafe extern "system" fn(
                *mut c_void,
                *const GUID,
                u32,
                *mut c_void,
                *mut *mut c_void,
            ) -> HRESULT = std::mem::transmute(device.vtable_fn(3));
            activate(
                device.0,
                &IID_IAUDIO_ENDPOINT_VOLUME,
                CLSCTX_ALL,
                null_mut(),
                &mut vol_raw,
            )
        };
        if hr < 0 || vol_raw.is_null() {
            return Err(format!("Cannot activate IAudioEndpointVolume: 0x{:08X}", hr as u32));
        }
        let endpoint = ComPtr(vol_raw);

        f(&endpoint)
    }

    pub fn read_volume() -> Result<SystemAudioVolume, String> {
        with_endpoint_volume(|endpoint| unsafe {
            let get_scalar: unsafe extern "system" fn(*mut c_void, *mut f32) -> HRESULT =
                std::mem::transmute(endpoint.vtable_fn(9));
            let get_mute: unsafe extern "system" fn(*mut c_void, *mut i32) -> HRESULT =
                std::mem::transmute(endpoint.vtable_fn(15));

            let mut scalar: f32 = 0.0;
            let hr1 = get_scalar(endpoint.0, &mut scalar);
            if hr1 < 0 {
                return Err(format!("GetMasterVolumeLevelScalar failed: 0x{:08X}", hr1 as u32));
            }
            let mut muted_raw: i32 = 0;
            let hr2 = get_mute(endpoint.0, &mut muted_raw);
            if hr2 < 0 {
                return Err(format!("GetMute failed: 0x{:08X}", hr2 as u32));
            }
            let pct = (scalar.clamp(0.0, 1.0) * 100.0).round() as u8;
            Ok(SystemAudioVolume {
                supported: true,
                volume_percent: pct,
                muted: muted_raw != 0,
            })
        })
    }

    pub fn write_volume(percent: u8) -> Result<SystemAudioVolume, String> {
        let clamped = percent.min(100);
        let scalar = (clamped as f32) / 100.0;
        with_endpoint_volume(|endpoint| unsafe {
            let set_scalar: unsafe extern "system" fn(
                *mut c_void,
                f32,
                *const GUID,
            ) -> HRESULT = std::mem::transmute(endpoint.vtable_fn(7));
            let hr = set_scalar(endpoint.0, scalar, std::ptr::null());
            if hr < 0 {
                return Err(format!("SetMasterVolumeLevelScalar failed: 0x{:08X}", hr as u32));
            }
            let get_mute: unsafe extern "system" fn(*mut c_void, *mut i32) -> HRESULT =
                std::mem::transmute(endpoint.vtable_fn(15));
            let mut muted_raw: i32 = 0;
            let _ = get_mute(endpoint.0, &mut muted_raw);
            Ok(SystemAudioVolume {
                supported: true,
                volume_percent: clamped,
                muted: muted_raw != 0,
            })
        })
    }

    pub fn write_mute(muted: bool) -> Result<SystemAudioVolume, String> {
        with_endpoint_volume(|endpoint| unsafe {
            let set_mute: unsafe extern "system" fn(*mut c_void, i32, *const GUID) -> HRESULT =
                std::mem::transmute(endpoint.vtable_fn(14));
            let hr = set_mute(endpoint.0, if muted { 1 } else { 0 }, std::ptr::null());
            if hr < 0 {
                return Err(format!("SetMute failed: 0x{:08X}", hr as u32));
            }
            let get_scalar: unsafe extern "system" fn(*mut c_void, *mut f32) -> HRESULT =
                std::mem::transmute(endpoint.vtable_fn(9));
            let mut scalar: f32 = 0.0;
            let _ = get_scalar(endpoint.0, &mut scalar);
            Ok(SystemAudioVolume {
                supported: true,
                volume_percent: (scalar.clamp(0.0, 1.0) * 100.0).round() as u8,
                muted,
            })
        })
    }
}

#[tauri::command]
pub fn get_system_audio_volume() -> SystemAudioVolume {
    #[cfg(target_os = "windows")]
    {
        win_wasapi::read_volume().unwrap_or(SystemAudioVolume {
            supported: false,
            volume_percent: 0,
            muted: false,
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        SystemAudioVolume {
            supported: false,
            volume_percent: 0,
            muted: false,
        }
    }
}

#[tauri::command]
pub fn set_system_audio_volume(volume_percent: u8) -> Result<SystemAudioVolume, String> {
    #[cfg(target_os = "windows")]
    {
        win_wasapi::write_volume(volume_percent)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = volume_percent;
        Err("Điều khiển âm lượng hệ thống chỉ hỗ trợ trên Windows.".into())
    }
}

#[tauri::command]
pub fn set_system_audio_mute(muted: bool) -> Result<SystemAudioVolume, String> {
    #[cfg(target_os = "windows")]
    {
        win_wasapi::write_mute(muted)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = muted;
        Err("Tắt tiếng hệ thống chỉ hỗ trợ trên Windows.".into())
    }
}
