export type HotkeyActionId = "toggle_pause" | "toggle_mute" | "stop_sharing";

export interface HotkeyBindings {
  togglePause: string;
  toggleMute: string;
  stopSharing: string;
}

export interface HotkeyActionStatus {
  action: string;
  shortcut: string;
  enabled: boolean;
  registered: boolean;
  error: string | null;
}

export interface HotkeyStatusMap {
  togglePause: HotkeyActionStatus;
  toggleMute: HotkeyActionStatus;
  stopSharing: HotkeyActionStatus;
}

export const DEFAULT_HOTKEYS: HotkeyBindings = {
  togglePause: "Ctrl+Shift+P",
  toggleMute: "Ctrl+Shift+M",
  stopSharing: "Ctrl+Shift+S",
};

export const HOTKEY_ACTION_LABELS: Record<keyof HotkeyBindings, string> = {
  togglePause: "Privacy Pause",
  toggleMute: "Mute Stream Audio",
  stopSharing: "Stop Sharing",
};

export interface ShortcutKeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

export type ShortcutCaptureResult =
  | { ok: true; shortcut: string }
  | { ok: false; ignored?: boolean; reason: string };

const MODIFIER_KEYS = new Set([
  "Control",
  "Shift",
  "Alt",
  "Meta",
  "OS",
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
]);

const MODIFIERLESS_ALLOWED = new Set([
  "Pause",
  "Insert",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
  "F13",
  "F14",
  "F15",
  "F16",
  "F17",
  "F18",
  "F19",
  "F20",
  "F21",
  "F22",
  "F23",
  "F24",
]);

const CODE_TO_KEY: Record<string, string> = {
  Space: "Space",
  Insert: "Insert",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Pause: "Pause",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Minus: "Minus",
  Equal: "Equal",
  BracketLeft: "BracketLeft",
  BracketRight: "BracketRight",
  Backslash: "Backslash",
  Semicolon: "Semicolon",
  Quote: "Quote",
  Comma: "Comma",
  Period: "Period",
  Slash: "Slash",
  Backquote: "Backquote",
};

const KEY_TO_CANONICAL: Record<string, string> = {
  " ": "Space",
  Spacebar: "Space",
  Space: "Space",
  Insert: "Insert",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Pause: "Pause",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Up: "Up",
  Down: "Down",
  Left: "Left",
  Right: "Right",
  "-": "Minus",
  "=": "Equal",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  ";": "Semicolon",
  "'": "Quote",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  "`": "Backquote",
};

function resolveMainKey(e: ShortcutKeyEventLike): string | null {
  const code = (e.code || "").trim();
  if (code) {
    if (/^Key[A-Z]$/.test(code)) {
      return code.slice(3);
    }
    if (/^Digit[0-9]$/.test(code)) {
      return code.slice(5);
    }
    if (/^Numpad[0-9]$/.test(code)) {
      return code;
    }
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) {
      return code;
    }
    if (CODE_TO_KEY[code]) {
      return CODE_TO_KEY[code];
    }
  }

  const key = (e.key || "").trim();
  if (!key) return null;
  if (/^[a-zA-Z]$/.test(key)) {
    return key.toUpperCase();
  }
  if (/^[0-9]$/.test(key)) {
    return key;
  }
  if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(key)) {
    return key.toUpperCase();
  }
  if (KEY_TO_CANONICAL[key]) {
    return KEY_TO_CANONICAL[key];
  }
  return null;
}

export function keyboardEventToShortcut(e: ShortcutKeyEventLike): ShortcutCaptureResult {
  if (MODIFIER_KEYS.has(e.key) || (e.code && MODIFIER_KEYS.has(e.code))) {
    return {
      ok: false,
      ignored: true,
      reason: "Press a non-modifier key to complete the shortcut.",
    };
  }

  if (e.key === "Escape" || e.code === "Escape") {
    return {
      ok: false,
      ignored: true,
      reason: "Shortcut capture cancelled.",
    };
  }

  const mainKey = resolveMainKey(e);
  if (!mainKey) {
    return {
      ok: false,
      reason: `Unsupported key "${e.key || e.code || "Unknown"}".`,
    };
  }

  const hasModifier = e.ctrlKey || e.altKey || e.shiftKey || e.metaKey;
  if (!hasModifier && !MODIFIERLESS_ALLOWED.has(mainKey)) {
    return {
      ok: false,
      reason: "Include at least one modifier (Ctrl, Alt, Shift, or Win), or use F1–F24 / Pause / Insert.",
    };
  }

  if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && mainKey === "F4") {
    return {
      ok: false,
      reason: "Alt+F4 is reserved by Windows and cannot be bound.",
    };
  }

  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Win");
  parts.push(mainKey);

  return { ok: true, shortcut: parts.join("+") };
}

export function normalizeStoredHotkeys(raw: unknown): HotkeyBindings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_HOTKEYS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    togglePause:
      typeof obj.togglePause === "string" ? obj.togglePause.trim() : DEFAULT_HOTKEYS.togglePause,
    toggleMute:
      typeof obj.toggleMute === "string" ? obj.toggleMute.trim() : DEFAULT_HOTKEYS.toggleMute,
    stopSharing:
      typeof obj.stopSharing === "string" ? obj.stopSharing.trim() : DEFAULT_HOTKEYS.stopSharing,
  };
}

export function hasHotkeyCollision(status: HotkeyStatusMap | null | undefined): boolean {
  if (!status) return false;
  const entries = [status.togglePause, status.toggleMute, status.stopSharing];
  return entries.some((item) => item && item.enabled && (!item.registered || Boolean(item.error)));
}

export function getCollisionMessages(status: HotkeyStatusMap | null | undefined): string[] {
  if (!status) return [];
  const rows: Array<[keyof HotkeyBindings, HotkeyActionStatus]> = [
    ["togglePause", status.togglePause],
    ["toggleMute", status.toggleMute],
    ["stopSharing", status.stopSharing],
  ];
  const messages: string[] = [];
  for (const [key, item] of rows) {
    if (!item || !item.enabled) continue;
    if (!item.registered || item.error) {
      const label = HOTKEY_ACTION_LABELS[key];
      const detail =
        item.error || `Could not register shortcut ${item.shortcut || "(empty)"}`;
      messages.push(`${label}: ${detail}`);
    }
  }
  return messages;
}
