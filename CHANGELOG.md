# Changelog

All notable changes to **screen-share** are documented in this file.

## [v2.5.0] - 2026-11-29

### Added
- **Split-Screen & 2×2 Grid View:** Watch 2 streams side-by-side or up to 4 streams simultaneously in a 2×2 grid (`G` shortcut or **Grid View** button in the active streams bar), with instant Focus ↔ Grid switching that keeps live P2P connections intact.
- **Per-Tile Independent Audio & Controls:** Mute/unmute and adjust volume independently for each stream tile (persisted across Focus ↔ Grid toggles), click any tile to inspect its stats (`I`), double-click or click **Focus** to expand, and seamlessly auto-focus when entering Mini Player.
- **Viewer Copy Room Code & Link:** Viewers can now copy the room code or shareable `/join/<CODE>` link directly from the viewer control bar in both the Desktop App and the Watch-Only Web App.

## [v2.4.0] - 2026-11-29

### Added
- **Privacy Pause ("BRB" Mode):** Instantly blank outbound video and silence stream audio without disconnecting viewers — displays a clean *Stream Paused* overlay on the Host preview, Desktop Viewer (including Mini Player), and Watch-Only Web App, while keeping Privacy Pause and manual audio mute independent.
- **Native Windows System Tray:** Run `screen-share` cleanly in the system tray with dynamic live status tooltips, quick actions (**Show/Hide**, **Pause/Resume Stream**, **Mute/Unmute Audio**, **Copy Room Code**, **Stop Sharing**, **Quit**), smart close-to-tray while live, and a **Hide to Tray** button.
- **Customizable Win32 Global Hotkeys:** Control your stream even from inside fullscreen games (`Ctrl+Shift+P` Privacy Pause, `Ctrl+Shift+M` Mute Stream Audio, `Ctrl+Shift+S` Stop Sharing), with click-to-record rebinding and non-fatal conflict warnings in the new **Settings** modal.

## [v2.3.0] - 2026-11-25

### Added
- **What's New Popup & Update Banner Button:** Click **What's New** directly from the update banner (even while an update is downloading) or click the version badge in the top bar anytime to view release highlights inside the app.
- **Post-Update Release Highlights:** Automatically shows a one-time **What's New** popup after upgrading to a new version (suppressed on first install and while in a live stream).
- **Automated GitHub Release Notes:** GitHub Releases and the in-app updater manifest (`latest.json`) now pull release notes automatically from `CHANGELOG.md`.

## [v2.2.0] - 2026-11-25

### Added
- **Always-on-Top Mini Player (PiP):** Pop out any watched stream into a frameless, floating window that stays above other apps (`P` shortcut or **Mini Player** button).
- **4-Corner Snap & Free Dragging:** Click the corner snap button to cycle through all four screen corners, or drag the Mini Player anywhere on your desktop with HiDPI and multi-monitor work-area clamping.
- **Hover Controls & Audio Sync:** Auto-hiding Mini Player overlay with mute/unmute, volume slider synced with the main viewer, corner snap, and one-click restore (`Esc`, `P`, or double-click).

## [v2.1.0] - 2026-11-25

### Added
- **In-App Self-Updater:** Download and install new Windows releases directly from the update banner with **Update Now**, live download progress bar, and automatic restart.
- **Live-Session Update Guard:** Prompts for confirmation before restarting if you are currently hosting or watching a stream, plus a fallback manual download link if an automatic update fails.

## [v2.0.1] - 2026-11-24

### Fixed
- Fixed `<select>` dropdown overflow in the co-stream share modal when application window titles are long.

## [v2.0.0] - 2026-11-24

### Added
- **Multi-Streamer P2P Rooms:** Viewers can now share their screen alongside the host in the same room and switch between active streams from the stream bar.
- **Watch-Only Web Client:** Friends without the Windows app can watch streams directly in their browser via the room invite link.
- **Room Moderation Controls:** Separate **Kick** and **Ban** actions for connected viewers, with a confirmation modal before banning an IP for the session.

### Security
- Added signaling server anti-DoS rate limiting, stricter connection limits, and LGPD admin controls.

## [v1.2.0] - 2026-11-22

### Added
- **One-Click Discord Sharing:** Configure a local Discord channel webhook to post your live room link and stream quality in one click.
- **Deep Link Support:** Open `screenshare://` invite links directly in the Windows desktop app to jump straight into a room.

## [v1.1.0] - 2026-11-22

### Fixed
- Resilient P2P signaling reconnects with WebSocket keepalives so brief network blips do not drop your active stream.
- Automatic host room reclaim when the signaling connection recovers.

## [v0.1.0] - 2026-11-22

### Added
- **Direct P2P WebRTC Screen Sharing:** Share your screen with up to 5 viewers using DTLS-SRTP encryption, live quality preset switching (`720p30`, `1080p30`, `1080p60`, `Native 60`), and seamless screen/window switching.
- **Windows WASAPI Per-App Audio:** Capture audio from a single selected application or use **All PC Audio (Exclude Discord)** so viewers never hear voice-call echo.
- **Stream Telemetry HUD:** Press `I` while watching to inspect live resolution, FPS, bitrate, audio, RTT latency, packet loss, and codec stats.
