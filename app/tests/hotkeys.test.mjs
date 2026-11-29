import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_HOTKEYS,
  getCollisionMessages,
  hasHotkeyCollision,
  keyboardEventToShortcut,
  normalizeStoredHotkeys,
} from "../src/hotkeys.ts";

describe("DEFAULT_HOTKEYS", () => {
  it("provides standard Ctrl+Shift defaults for all three actions", () => {
    assert.deepEqual(DEFAULT_HOTKEYS, {
      togglePause: "Ctrl+Shift+P",
      toggleMute: "Ctrl+Shift+M",
      stopSharing: "Ctrl+Shift+S",
    });
  });
});

describe("keyboardEventToShortcut", () => {
  it("prefers event.code for KeyA-Z and Digit0-9 even when Shift alters event.key", () => {
    assert.deepEqual(
      keyboardEventToShortcut({
        key: "!",
        code: "Digit1",
        ctrlKey: true,
        altKey: false,
        shiftKey: true,
        metaKey: false,
      }),
      { ok: true, shortcut: "Ctrl+Shift+1" }
    );

    assert.deepEqual(
      keyboardEventToShortcut({
        key: "P",
        code: "KeyP",
        ctrlKey: true,
        altKey: true,
        shiftKey: true,
        metaKey: true,
      }),
      { ok: true, shortcut: "Ctrl+Alt+Shift+Win+P" }
    );
  });

  it("allows modifierless F1-F24, Pause, and Insert, and rejects bare letters", () => {
    assert.deepEqual(
      keyboardEventToShortcut({
        key: "F9",
        code: "F9",
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      }),
      { ok: true, shortcut: "F9" }
    );

    assert.deepEqual(
      keyboardEventToShortcut({
        key: "Pause",
        code: "Pause",
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      }),
      { ok: true, shortcut: "Pause" }
    );

    const bareLetter = keyboardEventToShortcut({
      key: "p",
      code: "KeyP",
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    });
    assert.equal(bareLetter.ok, false);
    assert.ok(!bareLetter.ignored);
  });

  it("ignores standalone modifier keys and Escape, and rejects Alt+F4", () => {
    const modOnly = keyboardEventToShortcut({
      key: "Control",
      code: "ControlLeft",
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    });
    assert.equal(modOnly.ok, false);
    assert.equal(modOnly.ignored, true);

    const esc = keyboardEventToShortcut({
      key: "Escape",
      code: "Escape",
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    });
    assert.equal(esc.ok, false);
    assert.equal(esc.ignored, true);

    const altF4 = keyboardEventToShortcut({
      key: "F4",
      code: "F4",
      ctrlKey: false,
      altKey: true,
      shiftKey: false,
      metaKey: false,
    });
    assert.equal(altF4.ok, false);
    assert.match(altF4.reason, /Alt\+F4/i);
  });
});

describe("normalizeStoredHotkeys", () => {
  it("falls back to defaults on invalid or missing input and preserves explicit empty bindings", () => {
    assert.deepEqual(normalizeStoredHotkeys(null), DEFAULT_HOTKEYS);
    assert.deepEqual(normalizeStoredHotkeys("bad"), DEFAULT_HOTKEYS);

    assert.deepEqual(
      normalizeStoredHotkeys({
        togglePause: "",
        toggleMute: "  Ctrl+Alt+M  ",
      }),
      {
        togglePause: "",
        toggleMute: "Ctrl+Alt+M",
        stopSharing: DEFAULT_HOTKEYS.stopSharing,
      }
    );
  });
});

describe("hasHotkeyCollision & getCollisionMessages", () => {
  it("detects failed enabled bindings while ignoring disabled ones", () => {
    const clean = {
      togglePause: {
        action: "toggle_pause",
        shortcut: "Ctrl+Shift+P",
        enabled: true,
        registered: true,
        error: null,
      },
      toggleMute: {
        action: "toggle_mute",
        shortcut: "",
        enabled: false,
        registered: false,
        error: null,
      },
      stopSharing: {
        action: "stop_sharing",
        shortcut: "Ctrl+Shift+S",
        enabled: true,
        registered: true,
        error: null,
      },
    };
    assert.equal(hasHotkeyCollision(clean), false);
    assert.deepEqual(getCollisionMessages(clean), []);

    const collided = {
      ...clean,
      togglePause: {
        action: "toggle_pause",
        shortcut: "Ctrl+Shift+P",
        enabled: true,
        registered: false,
        error: "Shortcut Ctrl+Shift+P is already in use by another app or reserved by Windows",
      },
    };
    assert.equal(hasHotkeyCollision(collided), true);
    const msgs = getCollisionMessages(collided);
    assert.equal(msgs.length, 1);
    assert.match(msgs[0], /Privacy Pause/);
    assert.match(msgs[0], /already in use/);
  });
});
