use serde::Deserialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

pub const MAIN_TRAY_ID: &str = "main-tray";

const MENU_ID_SHOW_HIDE: &str = "tray_show_hide";
const MENU_ID_PAUSE: &str = "tray_pause";
const MENU_ID_MUTE: &str = "tray_mute";
const MENU_ID_COPY_CODE: &str = "tray_copy_code";
const MENU_ID_STOP_SHARING: &str = "tray_stop_sharing";
const MENU_ID_QUIT: &str = "tray_quit";

#[derive(Debug, Clone, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrayStateInput {
    #[serde(default)]
    pub streaming: bool,
    #[serde(default)]
    pub watching: bool,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub audio_muted: bool,
    #[serde(default)]
    pub room_code: Option<String>,
    #[serde(default)]
    pub minimize_to_tray_on_close: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrayMenuPresentation {
    pub show_hide_label: String,
    pub pause_label: String,
    pub pause_enabled: bool,
    pub mute_label: String,
    pub mute_enabled: bool,
    pub copy_code_label: String,
    pub copy_code_enabled: bool,
    pub stop_sharing_enabled: bool,
    pub tooltip: String,
}

pub fn compute_tray_presentation(
    state: &TrayStateInput,
    window_visible: bool,
) -> TrayMenuPresentation {
    let show_hide_label = if window_visible {
        "Hide screen-share".to_string()
    } else {
        "Show screen-share".to_string()
    };

    let pause_label = if state.streaming && state.paused {
        "Resume Stream".to_string()
    } else {
        "Pause Stream".to_string()
    };

    let mute_label = if state.streaming && state.audio_muted {
        "Unmute Stream Audio".to_string()
    } else {
        "Mute Stream Audio".to_string()
    };

    let clean_code = state
        .room_code
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty());

    let (copy_code_label, copy_code_enabled) = match clean_code {
        Some(code) => (format!("Copy Room Code ({code})"), true),
        None => ("Copy Room Code".to_string(), false),
    };

    let tooltip = if state.streaming {
        if state.paused {
            "screen-share — Live (Paused)".to_string()
        } else if state.audio_muted {
            "screen-share — Live (Muted)".to_string()
        } else {
            "screen-share — Live".to_string()
        }
    } else if state.watching {
        "screen-share — Watching".to_string()
    } else {
        "screen-share".to_string()
    };

    TrayMenuPresentation {
        show_hide_label,
        pause_label,
        pause_enabled: state.streaming,
        mute_label,
        mute_enabled: state.streaming,
        copy_code_label,
        copy_code_enabled,
        stop_sharing_enabled: state.streaming,
        tooltip,
    }
}

pub fn should_minimize_to_tray_on_close(state: &TrayStateInput) -> bool {
    state.streaming || state.watching || state.minimize_to_tray_on_close.unwrap_or(false)
}

#[cfg(windows)]
pub fn copy_text_to_clipboard(text: &str) -> Result<(), String> {
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HWND};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};

    const CF_UNICODETEXT: u32 = 13;

    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let byte_len = wide.len() * std::mem::size_of::<u16>();

    unsafe {
        OpenClipboard(HWND::default())
            .map_err(|e| format!("Failed to open Windows clipboard: {e}"))?;

        let result = (|| -> Result<(), String> {
            EmptyClipboard().map_err(|e| format!("Failed to clear Windows clipboard: {e}"))?;

            let hmem = GlobalAlloc(GMEM_MOVEABLE, byte_len)
                .map_err(|e| format!("Failed to allocate clipboard memory: {e}"))?;

            let ptr = GlobalLock(hmem);
            if ptr.is_null() {
                let _ = GlobalFree(hmem);
                return Err("Failed to lock clipboard memory".to_string());
            }

            std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr as *mut u16, wide.len());
            let _ = GlobalUnlock(hmem);

            if SetClipboardData(CF_UNICODETEXT, HANDLE(hmem.0)).is_err() {
                let _ = GlobalFree(hmem);
                return Err("Failed to write text to Windows clipboard".to_string());
            }

            Ok(())
        })();

        let _ = CloseClipboard();
        result
    }
}

#[cfg(not(windows))]
pub fn copy_text_to_clipboard(_text: &str) -> Result<(), String> {
    Err("Native clipboard copy is only supported on Windows".to_string())
}

pub struct TrayController {
    show_hide_item: MenuItem<Wry>,
    pause_item: MenuItem<Wry>,
    mute_item: MenuItem<Wry>,
    copy_code_item: MenuItem<Wry>,
    stop_sharing_item: MenuItem<Wry>,
    state: TrayStateInput,
}

impl TrayController {
    pub fn apply_presentation(&self, app: &AppHandle, window_visible: bool) {
        let pres = compute_tray_presentation(&self.state, window_visible);
        let _ = self.show_hide_item.set_text(&pres.show_hide_label);
        let _ = self.pause_item.set_text(&pres.pause_label);
        let _ = self.pause_item.set_enabled(pres.pause_enabled);
        let _ = self.mute_item.set_text(&pres.mute_label);
        let _ = self.mute_item.set_enabled(pres.mute_enabled);
        let _ = self.copy_code_item.set_text(&pres.copy_code_label);
        let _ = self.copy_code_item.set_enabled(pres.copy_code_enabled);
        let _ = self.stop_sharing_item.set_enabled(pres.stop_sharing_enabled);

        if let Some(tray) = app.tray_by_id(MAIN_TRAY_ID) {
            let _ = tray.set_tooltip(Some(pres.tooltip.as_str()));
        }
    }

    pub fn update_state(&mut self, app: &AppHandle, next: TrayStateInput) {
        self.state = next;
        let visible = is_main_window_visible(app);
        self.apply_presentation(app, visible);
    }

    pub fn should_minimize_on_close(&self) -> bool {
        should_minimize_to_tray_on_close(&self.state)
    }

    pub fn room_code(&self) -> Option<String> {
        self.state
            .room_code
            .as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .map(|c| c.to_string())
    }
}

pub fn is_main_window_visible(app: &AppHandle) -> bool {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(true);
        let minimized = window.is_minimized().unwrap_or(false);
        visible && !minimized
    } else {
        false
    }
}

pub fn restore_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    if let Some(state) = app.try_state::<crate::AppState>() {
        if let Ok(guard) = state.tray.lock() {
            if let Some(controller) = guard.as_ref() {
                controller.apply_presentation(app, true);
            }
        }
    }
}

pub fn hide_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    if let Some(state) = app.try_state::<crate::AppState>() {
        if let Ok(guard) = state.tray.lock() {
            if let Some(controller) = guard.as_ref() {
                controller.apply_presentation(app, false);
            }
        }
    }
}

pub fn setup_tray(app: &tauri::App) -> Result<TrayController, String> {
    let show_hide_item =
        MenuItem::with_id(app, MENU_ID_SHOW_HIDE, "Hide screen-share", true, None::<&str>)
            .map_err(|e| format!("Failed to create Show/Hide tray item: {e}"))?;
    let sep1 = PredefinedMenuItem::separator(app)
        .map_err(|e| format!("Failed to create tray separator: {e}"))?;
    let pause_item = MenuItem::with_id(app, MENU_ID_PAUSE, "Pause Stream", false, None::<&str>)
        .map_err(|e| format!("Failed to create Pause tray item: {e}"))?;
    let mute_item =
        MenuItem::with_id(app, MENU_ID_MUTE, "Mute Stream Audio", false, None::<&str>)
            .map_err(|e| format!("Failed to create Mute tray item: {e}"))?;
    let copy_code_item =
        MenuItem::with_id(app, MENU_ID_COPY_CODE, "Copy Room Code", false, None::<&str>)
            .map_err(|e| format!("Failed to create Copy Room Code tray item: {e}"))?;
    let stop_sharing_item = MenuItem::with_id(
        app,
        MENU_ID_STOP_SHARING,
        "Stop Sharing",
        false,
        None::<&str>,
    )
    .map_err(|e| format!("Failed to create Stop Sharing tray item: {e}"))?;
    let sep2 = PredefinedMenuItem::separator(app)
        .map_err(|e| format!("Failed to create tray separator: {e}"))?;
    let quit_item = MenuItem::with_id(app, MENU_ID_QUIT, "Quit", true, None::<&str>)
        .map_err(|e| format!("Failed to create Quit tray item: {e}"))?;

    let menu = Menu::with_items(
        app,
        &[
            &show_hide_item,
            &sep1,
            &pause_item,
            &mute_item,
            &copy_code_item,
            &stop_sharing_item,
            &sep2,
            &quit_item,
        ],
    )
    .map_err(|e| format!("Failed to build tray menu: {e}"))?;

    let mut builder = TrayIconBuilder::with_id(MAIN_TRAY_ID)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("screen-share")
        .on_menu_event(|app_handle, event| match event.id().as_ref() {
            MENU_ID_SHOW_HIDE => {
                if is_main_window_visible(app_handle) {
                    hide_main_window(app_handle);
                } else {
                    restore_main_window(app_handle);
                }
            }
            MENU_ID_PAUSE => {
                let _ = app_handle.emit("tray-action", "toggle_pause");
            }
            MENU_ID_MUTE => {
                let _ = app_handle.emit("tray-action", "toggle_mute");
            }
            MENU_ID_STOP_SHARING => {
                let _ = app_handle.emit("tray-action", "stop_sharing");
            }
            MENU_ID_COPY_CODE => {
                let code = app_handle
                    .try_state::<crate::AppState>()
                    .and_then(|s| s.tray.lock().ok().and_then(|g| g.as_ref().and_then(|c| c.room_code())));
                if let Some(code_str) = code {
                    let _ = copy_text_to_clipboard(&code_str);
                    let _ = app_handle.emit("tray-action", "copy_room_code");
                }
            }
            MENU_ID_QUIT => {
                crate::perform_clean_quit(app_handle);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => {
                restore_main_window(tray.app_handle());
            }
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder
        .build(app)
        .map_err(|e| format!("Failed to create system tray icon: {e}"))?;

    Ok(TrayController {
        show_hide_item,
        pause_item,
        mute_item,
        copy_code_item,
        stop_sharing_item,
        state: TrayStateInput::default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_presentation_disables_live_actions() {
        let state = TrayStateInput::default();
        let pres = compute_tray_presentation(&state, true);
        assert_eq!(pres.show_hide_label, "Hide screen-share");
        assert_eq!(pres.pause_label, "Pause Stream");
        assert!(!pres.pause_enabled);
        assert_eq!(pres.mute_label, "Mute Stream Audio");
        assert!(!pres.mute_enabled);
        assert_eq!(pres.copy_code_label, "Copy Room Code");
        assert!(!pres.copy_code_enabled);
        assert!(!pres.stop_sharing_enabled);
        assert_eq!(pres.tooltip, "screen-share");

        let hidden_pres = compute_tray_presentation(&state, false);
        assert_eq!(hidden_pres.show_hide_label, "Show screen-share");
    }

    #[test]
    fn live_paused_and_muted_presentations_update_labels_and_tooltip() {
        let live = TrayStateInput {
            streaming: true,
            watching: false,
            paused: false,
            audio_muted: false,
            room_code: Some("ABCD-1234".to_string()),
            minimize_to_tray_on_close: None,
        };
        let p_live = compute_tray_presentation(&live, true);
        assert!(p_live.pause_enabled);
        assert!(p_live.mute_enabled);
        assert!(p_live.stop_sharing_enabled);
        assert!(p_live.copy_code_enabled);
        assert_eq!(p_live.copy_code_label, "Copy Room Code (ABCD-1234)");
        assert_eq!(p_live.tooltip, "screen-share — Live");

        let muted = TrayStateInput {
            audio_muted: true,
            ..live.clone()
        };
        let p_muted = compute_tray_presentation(&muted, true);
        assert_eq!(p_muted.mute_label, "Unmute Stream Audio");
        assert_eq!(p_muted.tooltip, "screen-share — Live (Muted)");

        let paused = TrayStateInput {
            paused: true,
            audio_muted: true,
            ..live
        };
        let p_paused = compute_tray_presentation(&paused, false);
        assert_eq!(p_paused.show_hide_label, "Show screen-share");
        assert_eq!(p_paused.pause_label, "Resume Stream");
        assert_eq!(p_paused.mute_label, "Unmute Stream Audio");
        assert_eq!(p_paused.tooltip, "screen-share — Live (Paused)");
    }

    #[test]
    fn watching_presentation_keeps_stream_controls_disabled_but_enables_room_code() {
        let watching = TrayStateInput {
            streaming: false,
            watching: true,
            paused: false,
            audio_muted: false,
            room_code: Some("WXYZ-9876".to_string()),
            minimize_to_tray_on_close: None,
        };
        let pres = compute_tray_presentation(&watching, true);
        assert!(!pres.pause_enabled);
        assert!(!pres.mute_enabled);
        assert!(!pres.stop_sharing_enabled);
        assert!(pres.copy_code_enabled);
        assert_eq!(pres.copy_code_label, "Copy Room Code (WXYZ-9876)");
        assert_eq!(pres.tooltip, "screen-share — Watching");
    }

    #[test]
    fn minimize_to_tray_on_close_matrix() {
        let idle = TrayStateInput::default();
        assert!(!should_minimize_to_tray_on_close(&idle));

        let idle_opt_in = TrayStateInput {
            minimize_to_tray_on_close: Some(true),
            ..Default::default()
        };
        assert!(should_minimize_to_tray_on_close(&idle_opt_in));

        let live_opt_out = TrayStateInput {
            streaming: true,
            minimize_to_tray_on_close: Some(false),
            ..Default::default()
        };
        assert!(should_minimize_to_tray_on_close(&live_opt_out));

        let watching_opt_out = TrayStateInput {
            watching: true,
            minimize_to_tray_on_close: Some(false),
            ..Default::default()
        };
        assert!(should_minimize_to_tray_on_close(&watching_opt_out));
    }
}
