use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const HOTKEY_ID_TOGGLE_PAUSE: i32 = 1;
pub const HOTKEY_ID_TOGGLE_MUTE: i32 = 2;
pub const HOTKEY_ID_STOP_SHARING: i32 = 3;

pub const MOD_ALT: u32 = 0x0001;
pub const MOD_CONTROL: u32 = 0x0002;
pub const MOD_SHIFT: u32 = 0x0004;
pub const MOD_WIN: u32 = 0x0008;
pub const MOD_NOREPEAT: u32 = 0x4000;

const VK_F4: u32 = 0x73;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyBindingsInput {
    pub toggle_pause: String,
    pub toggle_mute: String,
    pub stop_sharing: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyActionStatus {
    pub action: String,
    pub shortcut: String,
    pub enabled: bool,
    pub registered: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatusMap {
    pub toggle_pause: HotkeyActionStatus,
    pub toggle_mute: HotkeyActionStatus,
    pub stop_sharing: HotkeyActionStatus,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedHotkey {
    pub canonical: String,
    pub modifiers: u32,
    pub vk: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ActionBindPlan {
    Disabled,
    Valid(ParsedHotkey),
    Invalid { shortcut: String, error: String },
}

fn parse_key_token(token: &str) -> Option<(u32, String, bool)> {
    let upper = token.to_ascii_uppercase();

    // Single ASCII letter A-Z
    if upper.len() == 1 {
        let b = upper.as_bytes()[0];
        if b.is_ascii_uppercase() {
            return Some((b as u32, upper, false));
        }
        if b.is_ascii_digit() {
            return Some((b as u32, upper, false));
        }
    }

    // Function keys F1-F24 (allowed without modifiers)
    if let Some(rest) = upper.strip_prefix('F') {
        if let Ok(n) = rest.parse::<u32>() {
            if (1..=24).contains(&n) {
                return Some((0x70 + (n - 1), format!("F{n}"), true));
            }
        }
    }

    // Numpad0-Numpad9
    if let Some(rest) = upper.strip_prefix("NUMPAD") {
        if rest.len() == 1 && rest.as_bytes()[0].is_ascii_digit() {
            let d = (rest.as_bytes()[0] - b'0') as u32;
            return Some((0x60 + d, format!("Numpad{d}"), false));
        }
    }

    match upper.as_str() {
        "SPACE" | "SPACEBAR" => Some((0x20, "Space".to_string(), false)),
        "INSERT" | "INS" => Some((0x2D, "Insert".to_string(), true)),
        "DELETE" | "DEL" => Some((0x2E, "Delete".to_string(), false)),
        "HOME" => Some((0x24, "Home".to_string(), false)),
        "END" => Some((0x23, "End".to_string(), false)),
        "PAGEUP" | "PGUP" => Some((0x21, "PageUp".to_string(), false)),
        "PAGEDOWN" | "PGDN" => Some((0x22, "PageDown".to_string(), false)),
        "PAUSE" | "PAUSEBREAK" => Some((0x13, "Pause".to_string(), true)),
        "UP" | "ARROWUP" => Some((0x26, "Up".to_string(), false)),
        "DOWN" | "ARROWDOWN" => Some((0x28, "Down".to_string(), false)),
        "LEFT" | "ARROWLEFT" => Some((0x25, "Left".to_string(), false)),
        "RIGHT" | "ARROWRIGHT" => Some((0x27, "Right".to_string(), false)),
        "MINUS" | "-" => Some((0xBD, "Minus".to_string(), false)),
        "EQUAL" | "EQUALS" | "=" => Some((0xBB, "Equal".to_string(), false)),
        "BRACKETLEFT" | "[" => Some((0xDB, "BracketLeft".to_string(), false)),
        "BRACKETRIGHT" | "]" => Some((0xDD, "BracketRight".to_string(), false)),
        "BACKSLASH" | "\\" => Some((0xDC, "Backslash".to_string(), false)),
        "SEMICOLON" | ";" => Some((0xBA, "Semicolon".to_string(), false)),
        "QUOTE" | "'" => Some((0xDE, "Quote".to_string(), false)),
        "COMMA" | "," => Some((0xBC, "Comma".to_string(), false)),
        "PERIOD" | "." => Some((0xBE, "Period".to_string(), false)),
        "SLASH" | "/" => Some((0xBF, "Slash".to_string(), false)),
        "BACKQUOTE" | "`" => Some((0xC0, "Backquote".to_string(), false)),
        _ => None,
    }
}

pub fn parse_shortcut(raw: &str) -> Result<Option<ParsedHotkey>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("none")
        || trimmed.eq_ignore_ascii_case("disabled")
        || trimmed.eq_ignore_ascii_case("off")
    {
        return Ok(None);
    }

    let mut modifiers: u32 = 0;
    let mut key: Option<(u32, String, bool)> = None;

    for part in trimmed.split('+') {
        let token = part.trim();
        if token.is_empty() {
            return Err("Shortcut contains an empty key token".to_string());
        }

        let lower = token.to_ascii_lowercase();
        let mod_flag = match lower.as_str() {
            "ctrl" | "control" => Some(MOD_CONTROL),
            "alt" => Some(MOD_ALT),
            "shift" => Some(MOD_SHIFT),
            "win" | "super" | "meta" => Some(MOD_WIN),
            _ => None,
        };

        if let Some(flag) = mod_flag {
            if (modifiers & flag) != 0 {
                return Err(format!("Duplicate modifier \"{token}\" in shortcut"));
            }
            modifiers |= flag;
            continue;
        }

        if key.is_some() {
            return Err("Shortcut can only contain one main key".to_string());
        }

        match parse_key_token(token) {
            Some(parsed) => key = Some(parsed),
            None => return Err(format!("Unsupported key \"{token}\"")),
        }
    }

    let (vk, canonical_key, allow_modifierless) =
        key.ok_or_else(|| "Shortcut must include a main key".to_string())?;

    if modifiers == 0 && !allow_modifierless {
        return Err(
            "Shortcut must include at least one modifier (Ctrl, Alt, Shift, or Win)".to_string(),
        );
    }

    if modifiers == MOD_ALT && vk == VK_F4 {
        return Err("Alt+F4 is reserved by Windows and cannot be bound".to_string());
    }

    let mut parts: Vec<&str> = Vec::with_capacity(5);
    if (modifiers & MOD_CONTROL) != 0 {
        parts.push("Ctrl");
    }
    if (modifiers & MOD_ALT) != 0 {
        parts.push("Alt");
    }
    if (modifiers & MOD_SHIFT) != 0 {
        parts.push("Shift");
    }
    if (modifiers & MOD_WIN) != 0 {
        parts.push("Win");
    }
    parts.push(&canonical_key);

    Ok(Some(ParsedHotkey {
        canonical: parts.join("+"),
        modifiers,
        vk,
    }))
}

pub(crate) fn plan_hotkey_bindings(
    bindings: &HotkeyBindingsInput,
) -> [(i32, &'static str, ActionBindPlan); 3] {
    let inputs = [
        (
            HOTKEY_ID_TOGGLE_PAUSE,
            "toggle_pause",
            bindings.toggle_pause.as_str(),
        ),
        (
            HOTKEY_ID_TOGGLE_MUTE,
            "toggle_mute",
            bindings.toggle_mute.as_str(),
        ),
        (
            HOTKEY_ID_STOP_SHARING,
            "stop_sharing",
            bindings.stop_sharing.as_str(),
        ),
    ];

    let mut seen: HashSet<(u32, u32)> = HashSet::new();
    let mut plans: Vec<(i32, &'static str, ActionBindPlan)> = Vec::with_capacity(3);

    for (id, action, raw) in inputs {
        let plan = match parse_shortcut(raw) {
            Ok(None) => ActionBindPlan::Disabled,
            Ok(Some(parsed)) => {
                if !seen.insert((parsed.modifiers, parsed.vk)) {
                    ActionBindPlan::Invalid {
                        shortcut: parsed.canonical.clone(),
                        error: format!(
                            "Shortcut {} is already assigned to another action",
                            parsed.canonical
                        ),
                    }
                } else {
                    ActionBindPlan::Valid(parsed)
                }
            }
            Err(err) => ActionBindPlan::Invalid {
                shortcut: raw.trim().to_string(),
                error: err,
            },
        };
        plans.push((id, action, plan));
    }

    let mut iter = plans.into_iter();
    [
        iter.next().unwrap(),
        iter.next().unwrap(),
        iter.next().unwrap(),
    ]
}

#[cfg(windows)]
enum HotkeyCommand {
    Rebind {
        bindings: HotkeyBindingsInput,
        reply: mpsc::SyncSender<HotkeyStatusMap>,
    },
}

#[cfg(windows)]
const WM_HOTKEY_REBIND: u32 = 0x8000 + 1; // WM_APP + 1

pub struct HotkeyManager {
    #[cfg(windows)]
    thread_id: u32,
    #[cfg(windows)]
    cmd_tx: mpsc::Sender<HotkeyCommand>,
    #[cfg(windows)]
    handle: Mutex<Option<JoinHandle<()>>>,
    #[cfg(windows)]
    shutdown_done: AtomicBool,
}

#[cfg(windows)]
impl HotkeyManager {
    pub fn start(app: AppHandle) -> Result<Self, String> {
        let (cmd_tx, cmd_rx) = mpsc::channel::<HotkeyCommand>();
        let (ready_tx, ready_rx) = mpsc::sync_channel::<u32>(1);

        let handle = std::thread::Builder::new()
            .name("screen-share-hotkeys".to_string())
            .spawn(move || {
                hotkey_thread_loop(app, cmd_rx, ready_tx);
            })
            .map_err(|e| format!("Failed to spawn hotkey thread: {e}"))?;

        let thread_id = ready_rx
            .recv_timeout(Duration::from_secs(3))
            .map_err(|_| "Timed out waiting for hotkey message loop to initialize".to_string())?;

        Ok(Self {
            thread_id,
            cmd_tx,
            handle: Mutex::new(Some(handle)),
            shutdown_done: AtomicBool::new(false),
        })
    }

    pub fn set_hotkeys(&self, bindings: HotkeyBindingsInput) -> Result<HotkeyStatusMap, String> {
        if self.shutdown_done.load(Ordering::Acquire) {
            return Err("Hotkey manager has been shut down".to_string());
        }

        let (reply_tx, reply_rx) = mpsc::sync_channel::<HotkeyStatusMap>(1);
        self.cmd_tx
            .send(HotkeyCommand::Rebind {
                bindings,
                reply: reply_tx,
            })
            .map_err(|_| "Hotkey thread command channel closed".to_string())?;

        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW;

        unsafe {
            let _ = PostThreadMessageW(
                self.thread_id,
                WM_HOTKEY_REBIND,
                WPARAM(0),
                LPARAM(0),
            );
        }

        reply_rx
            .recv_timeout(Duration::from_secs(3))
            .map_err(|_| "Timed out applying global hotkeys".to_string())
    }

    pub fn shutdown(&self) {
        if self.shutdown_done.swap(true, Ordering::AcqRel) {
            return;
        }

        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_QUIT};

        unsafe {
            let _ = PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
        }

        if let Ok(mut guard) = self.handle.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }
}

#[cfg(windows)]
fn hotkey_thread_loop(
    app: AppHandle,
    cmd_rx: mpsc::Receiver<HotkeyCommand>,
    ready_tx: mpsc::SyncSender<u32>,
) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_HOTKEY, WM_USER,
    };

    let mut msg = MSG::default();
    let thread_id = unsafe { GetCurrentThreadId() };
    // Force-create the thread's Win32 message queue before signaling readiness
    unsafe {
        let _ = PeekMessageW(&mut msg, HWND::default(), WM_USER, WM_USER, PM_NOREMOVE);
    }

    if ready_tx.send(thread_id).is_err() {
        return;
    }

    let mut registered_ids: Vec<i32> = Vec::new();

    let apply_rebind = |bindings: HotkeyBindingsInput, registered: &mut Vec<i32>| -> HotkeyStatusMap {
        for id in registered.drain(..) {
            unsafe {
                let _ = UnregisterHotKey(HWND::default(), id);
            }
        }

        let plans = plan_hotkey_bindings(&bindings);
        let mut statuses: Vec<HotkeyActionStatus> = Vec::with_capacity(3);

        for (id, action, plan) in plans {
            let status = match plan {
                ActionBindPlan::Disabled => HotkeyActionStatus {
                    action: action.to_string(),
                    shortcut: String::new(),
                    enabled: false,
                    registered: false,
                    error: None,
                },
                ActionBindPlan::Invalid { shortcut, error } => HotkeyActionStatus {
                    action: action.to_string(),
                    shortcut,
                    enabled: true,
                    registered: false,
                    error: Some(error),
                },
                ActionBindPlan::Valid(parsed) => {
                    let mods = HOT_KEY_MODIFIERS(parsed.modifiers | MOD_NOREPEAT);
                    let res = unsafe { RegisterHotKey(HWND::default(), id, mods, parsed.vk) };
                    match res {
                        Ok(()) => {
                            registered.push(id);
                            HotkeyActionStatus {
                                action: action.to_string(),
                                shortcut: parsed.canonical,
                                enabled: true,
                                registered: true,
                                error: None,
                            }
                        }
                        Err(err) => {
                            let win32_code = (err.code().0 as u32) & 0xFFFF;
                            let friendly = if win32_code == 1409 {
                                format!(
                                    "Shortcut {} is already in use by another app or reserved by Windows",
                                    parsed.canonical
                                )
                            } else {
                                format!(
                                    "Could not register {} (Win32 error {})",
                                    parsed.canonical, win32_code
                                )
                            };
                            HotkeyActionStatus {
                                action: action.to_string(),
                                shortcut: parsed.canonical,
                                enabled: true,
                                registered: false,
                                error: Some(friendly),
                            }
                        }
                    }
                }
            };
            statuses.push(status);
        }

        let mut iter = statuses.into_iter();
        HotkeyStatusMap {
            toggle_pause: iter.next().unwrap(),
            toggle_mute: iter.next().unwrap(),
            stop_sharing: iter.next().unwrap(),
        }
    };

    loop {
        let ret = unsafe { GetMessageW(&mut msg, HWND::default(), 0, 0) };
        if ret.0 <= 0 {
            break;
        }

        if msg.message == WM_HOTKEY {
            let id = msg.wParam.0 as i32;
            let action = match id {
                HOTKEY_ID_TOGGLE_PAUSE => Some("toggle_pause"),
                HOTKEY_ID_TOGGLE_MUTE => Some("toggle_mute"),
                HOTKEY_ID_STOP_SHARING => Some("stop_sharing"),
                _ => None,
            };
            if let Some(action_name) = action {
                let _ = app.emit("global-hotkey", action_name);
            }
        } else if msg.message == WM_HOTKEY_REBIND {
            while let Ok(cmd) = cmd_rx.try_recv() {
                match cmd {
                    HotkeyCommand::Rebind { bindings, reply } => {
                        let status = apply_rebind(bindings, &mut registered_ids);
                        let _ = reply.send(status);
                    }
                }
            }
        }
    }

    // Unregister all active hotkeys before thread exits
    for id in registered_ids.drain(..) {
        unsafe {
            let _ = UnregisterHotKey(HWND::default(), id);
        }
    }
}

#[cfg(not(windows))]
impl HotkeyManager {
    pub fn start(_app: AppHandle) -> Result<Self, String> {
        Ok(Self {})
    }

    pub fn set_hotkeys(&self, bindings: HotkeyBindingsInput) -> Result<HotkeyStatusMap, String> {
        let plans = plan_hotkey_bindings(&bindings);
        let mut statuses = Vec::with_capacity(3);
        for (_, action, plan) in plans {
            let status = match plan {
                ActionBindPlan::Disabled => HotkeyActionStatus {
                    action: action.to_string(),
                    shortcut: String::new(),
                    enabled: false,
                    registered: false,
                    error: None,
                },
                ActionBindPlan::Invalid { shortcut, error } => HotkeyActionStatus {
                    action: action.to_string(),
                    shortcut,
                    enabled: true,
                    registered: false,
                    error: Some(error),
                },
                ActionBindPlan::Valid(parsed) => HotkeyActionStatus {
                    action: action.to_string(),
                    shortcut: parsed.canonical,
                    enabled: true,
                    registered: false,
                    error: Some("Global hotkeys are only supported on Windows".to_string()),
                },
            };
            statuses.push(status);
        }
        let mut iter = statuses.into_iter();
        Ok(HotkeyStatusMap {
            toggle_pause: iter.next().unwrap(),
            toggle_mute: iter.next().unwrap(),
            stop_sharing: iter.next().unwrap(),
        })
    }

    pub fn shutdown(&self) {}
}

impl Drop for HotkeyManager {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_combos_and_canonicalizes_modifier_order() {
        let parsed = parse_shortcut("shift+ctrl+p").unwrap().unwrap();
        assert_eq!(parsed.canonical, "Ctrl+Shift+P");
        assert_eq!(parsed.modifiers, MOD_CONTROL | MOD_SHIFT);
        assert_eq!(parsed.vk, b'P' as u32);

        let parsed2 = parse_shortcut("Meta + Shift + alt + Control + 9")
            .unwrap()
            .unwrap();
        assert_eq!(parsed2.canonical, "Ctrl+Alt+Shift+Win+9");
        assert_eq!(
            parsed2.modifiers,
            MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_WIN
        );
        assert_eq!(parsed2.vk, b'9' as u32);

        let parsed3 = parse_shortcut("ctrl+numpad5").unwrap().unwrap();
        assert_eq!(parsed3.canonical, "Ctrl+Numpad5");
        assert_eq!(parsed3.vk, 0x65);
    }

    #[test]
    fn mod_norepeat_constant_matches_win32_spec() {
        assert_eq!(MOD_NOREPEAT, 0x4000);
        assert_eq!(MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, 0x4006);
    }

    #[test]
    fn empty_and_disabled_keywords_return_none() {
        assert_eq!(parse_shortcut("").unwrap(), None);
        assert_eq!(parse_shortcut("   ").unwrap(), None);
        assert_eq!(parse_shortcut("none").unwrap(), None);
        assert_eq!(parse_shortcut("DISABLED").unwrap(), None);
        assert_eq!(parse_shortcut("Off").unwrap(), None);
    }

    #[test]
    fn allows_modifierless_function_pause_insert_but_rejects_bare_letters() {
        let f9 = parse_shortcut("F9").unwrap().unwrap();
        assert_eq!(f9.canonical, "F9");
        assert_eq!(f9.modifiers, 0);
        assert_eq!(f9.vk, 0x78);

        let pause = parse_shortcut("Pause").unwrap().unwrap();
        assert_eq!(pause.canonical, "Pause");
        assert_eq!(pause.modifiers, 0);
        assert_eq!(pause.vk, 0x13);

        let ins = parse_shortcut("Insert").unwrap().unwrap();
        assert_eq!(ins.canonical, "Insert");
        assert_eq!(ins.modifiers, 0);

        assert!(parse_shortcut("P").is_err());
        assert!(parse_shortcut("Space").is_err());
        assert!(parse_shortcut("5").is_err());
    }

    #[test]
    fn rejects_invalid_empty_duplicate_and_reserved_shortcuts() {
        assert!(parse_shortcut("Alt+F4").is_err());
        assert!(parse_shortcut("alt+f4").is_err());
        assert!(parse_shortcut("Ctrl+Ctrl+P").is_err());
        assert!(parse_shortcut("Ctrl+").is_err());
        assert!(parse_shortcut("+P").is_err());
        assert!(parse_shortcut("Ctrl++P").is_err());
        assert!(parse_shortcut("Ctrl+Shift").is_err());
        assert!(parse_shortcut("Ctrl+A+B").is_err());
        assert!(parse_shortcut("Ctrl+UnknownKey").is_err());
    }

    #[test]
    fn detects_cross_action_duplicates_before_registration() {
        let bindings = HotkeyBindingsInput {
            toggle_pause: "Ctrl+Shift+P".to_string(),
            toggle_mute: "shift+control+p".to_string(),
            stop_sharing: "Ctrl+Shift+S".to_string(),
        };
        let plans = plan_hotkey_bindings(&bindings);

        assert!(matches!(plans[0].2, ActionBindPlan::Valid(ref p) if p.canonical == "Ctrl+Shift+P"));
        match &plans[1].2 {
            ActionBindPlan::Invalid { shortcut, error } => {
                assert_eq!(shortcut, "Ctrl+Shift+P");
                assert!(error.contains("already assigned"));
            }
            other => panic!("Expected Invalid duplicate plan, got {other:?}"),
        }
        assert!(matches!(plans[2].2, ActionBindPlan::Valid(ref p) if p.canonical == "Ctrl+Shift+S"));
    }
}
