import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { relaunch } from "@tauri-apps/plugin-process";
import changelogRaw from "../../CHANGELOG.md?raw";
import {
  AudioAppInfo,
  AudioCaptureTarget,
  DiscordProcessInfo,
  findDiscordApp,
  isTauriRuntime,
  listAudioApps,
} from "./audio/app-audio";
import {
  canUseGridView,
  enterGridMode,
  focusStream,
  getGridColumnsMode,
  GridViewState,
  reconcileViewerLayout,
} from "./grid-layout";
import {
  DEFAULT_HOTKEYS,
  getCollisionMessages,
  hasHotkeyCollision,
  HOTKEY_ACTION_LABELS,
  HotkeyBindings,
  HotkeyStatusMap,
  keyboardEventToShortcut,
  normalizeStoredHotkeys,
} from "./hotkeys";
import { MiniPlayerController } from "./mini-player";
import {
  getNextCorner,
  MINI_PLAYER_CORNER_LABELS,
  MiniPlayerCorner,
} from "./mini-player-geometry";
import {
  buildReleaseTagUrl,
  compareSemver,
  extractChangelogSection,
  extractFirstSummaryLine,
  normalizeVersion,
  renderReleaseNotes,
  stripReleaseBoilerplate,
} from "./release-notes";
import {
  checkForAppUpdate,
  checkForNativeUpdate,
  DEFAULT_RELEASES_URL,
  formatByteSize,
  getCurrentAppVersion,
  NativeUpdate,
} from "./version-check";
import { ConnectedViewer, ContentHintMode, HostManager, QualityPresetId } from "./webrtc/host";
import { ActiveStreamInfo, normalizeSignalingUrl } from "./webrtc/signaling";
import { ViewerManager } from "./webrtc/viewer";

const SIGNALING_STORAGE_KEY = import.meta.env.DEV
  ? "screen-share.signaling-url.dev"
  : "screen-share.signaling-url";
const NICKNAME_STORAGE_KEY = "screen-share.nickname";
const ONBOARDING_STORAGE_KEY = "screen-share.onboarding-seen";
const DISMISSED_UPDATE_KEY = "screen-share.dismissed-update";
const LAST_SEEN_VERSION_KEY = "screen-share.last-seen-version";
const DISCORD_WEBHOOK_STORAGE_KEY = "screen-share.discord-webhook";
const HOTKEYS_STORAGE_KEY = "screen-share.hotkeys";
const MINIMIZE_TO_TRAY_STORAGE_KEY = "screen-share.minimize-to-tray";
const DEFAULT_SIGNALING_URL =
  normalizeSignalingUrl(import.meta.env.VITE_SIGNALING_URL ?? "") ||
  "wss://screen-share-wfrh.onrender.com";
const MAX_NICKNAME_LEN = 24;

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing required element #${id}`);
  return node as T;
}

// Navigation, Server Config & Nickname
const tabHost = el<HTMLButtonElement>("tab-host");
const tabViewer = el<HTMLButtonElement>("tab-viewer");
const viewHost = el<HTMLElement>("view-host");
const viewViewer = el<HTMLElement>("view-viewer");
const signalingInput = el<HTMLInputElement>("signaling-url");
const btnEditNickname = el<HTMLButtonElement>("btn-edit-nickname");
const nicknameDisplay = el<HTMLElement>("nickname-display");
const nicknameModal = el<HTMLElement>("nickname-modal");
const nicknameModalTitle = el<HTMLElement>("nickname-modal-title");
const nicknameForm = el<HTMLFormElement>("nickname-form");
const nicknameInput = el<HTMLInputElement>("nickname-input");
const nicknameError = el<HTMLElement>("nickname-error");
const btnNicknameCancel = el<HTMLButtonElement>("btn-nickname-cancel");
const btnAppVersion = el<HTMLButtonElement>("btn-app-version");
const btnOpenSettings = el<HTMLButtonElement>("btn-open-settings");
const settingsWarningDot = el<HTMLElement>("settings-warning-dot");
const btnOpenIntro = el<HTMLButtonElement>("btn-open-intro");
const introModal = el<HTMLElement>("intro-modal");
const introAppVersion = el<HTMLButtonElement>("intro-app-version");
const btnIntroClose = el<HTMLButtonElement>("btn-intro-close");
const whatsNewModal = el<HTMLElement>("whats-new-modal");
const whatsNewTitle = el<HTMLElement>("whats-new-title");
const whatsNewSubtitle = el<HTMLElement>("whats-new-subtitle");
const whatsNewVersion = el<HTMLElement>("whats-new-version");
const whatsNewBody = el<HTMLElement>("whats-new-body");
const whatsNewError = el<HTMLElement>("whats-new-error");
const whatsNewGithubLink = el<HTMLAnchorElement>("whats-new-github-link");
const btnWhatsNewClose = el<HTMLButtonElement>("btn-whats-new-close");
const updateBanner = el<HTMLElement>("update-banner");
const updateBannerMsg = el<HTMLElement>("update-banner-msg");
const updateProgressWrap = el<HTMLElement>("update-progress-wrap");
const updateProgressBar = el<HTMLElement>("update-progress-bar");
const updateProgressText = el<HTMLElement>("update-progress-text");
const btnWhatsNew = el<HTMLButtonElement>("btn-whats-new");
const btnUpdateNow = el<HTMLButtonElement>("btn-update-now");
const updateDownloadLink = el<HTMLAnchorElement>("update-download-link");
const btnDismissUpdate = el<HTMLButtonElement>("btn-dismiss-update");

// Host elements
const hostSetup = el<HTMLElement>("host-setup");
const hostLive = el<HTMLElement>("host-live");
const presetSelect = el<HTMLSelectElement>("preset-select");
const hintSelect = el<HTMLSelectElement>("hint-select");
const livePresetSelect = el<HTMLSelectElement>("live-preset-select");
const liveHintSelect = el<HTMLSelectElement>("live-hint-select");
const audioAppSelect = el<HTMLSelectElement>("audio-app-select");
const liveAudioAppSelect = el<HTMLSelectElement>("live-audio-app-select");
const audioAppHint = el<HTMLElement>("audio-app-hint");
const liveAudioAppHint = el<HTMLElement>("live-audio-app-hint");
const btnRefreshApps = el<HTMLButtonElement>("btn-refresh-apps");
const btnLiveRefreshApps = el<HTMLButtonElement>("btn-live-refresh-apps");
const btnStartShare = el<HTMLButtonElement>("btn-start-share");
const btnSwitchScreen = el<HTMLButtonElement>("btn-switch-screen");
const btnStopShare = el<HTMLButtonElement>("btn-stop-share");
const btnCopyCode = el<HTMLButtonElement>("btn-copy-code");
const btnCopyLink = el<HTMLButtonElement>("btn-copy-link");
const btnShareDiscord = el<HTMLButtonElement>("btn-share-discord");
const btnDiscordSettings = el<HTMLButtonElement>("btn-discord-settings");
const discordModal = el<HTMLElement>("discord-modal");
const discordForm = el<HTMLFormElement>("discord-form");
const discordWebhookInput = el<HTMLInputElement>("discord-webhook-input");
const discordModalError = el<HTMLElement>("discord-modal-error");
const btnDiscordCancel = el<HTMLButtonElement>("btn-discord-cancel");
const btnDiscordSave = el<HTMLButtonElement>("btn-discord-save");
const banModal = el<HTMLElement>("ban-modal");
const banModalNickname = el<HTMLElement>("ban-modal-nickname");
const btnBanCancel = el<HTMLButtonElement>("btn-ban-cancel");
const btnBanConfirm = el<HTMLButtonElement>("btn-ban-confirm");
const btnHostMonitor = el<HTMLButtonElement>("btn-host-monitor");
const btnHostMute = el<HTMLButtonElement>("btn-host-mute");
const btnHostPause = el<HTMLButtonElement>("btn-host-pause");
const hostPauseLabel = el<HTMLElement>("host-pause-label");
const hostPauseHint = el<HTMLElement>("host-pause-hint");
const hostHotkeyWarning = el<HTMLButtonElement>("host-hotkey-warning");
const btnHostHideTray = el<HTMLButtonElement>("btn-host-hide-tray");
const hostLivePill = el<HTMLElement>("host-live-pill");
const hostLivePillText = el<HTMLElement>("host-live-pill-text");
const hostPausedOverlay = el<HTMLElement>("host-paused-overlay");
const hostRemotePausedOverlay = el<HTMLElement>("host-remote-paused-overlay");
const btnHostResumeOverlay = el<HTMLButtonElement>("btn-host-resume-overlay");
const hostPreview = el<HTMLVideoElement>("host-preview");
const hostRemoteVideo = el<HTMLVideoElement>("host-remote-video");
const hostRemoteBanner = el<HTMLElement>("host-remote-banner");
const hostRemoteBannerText = el<HTMLElement>("host-remote-banner-text");
const hostRemoteControls = el<HTMLElement>("host-remote-controls");
const hostRemoteBadge = el<HTMLElement>("host-remote-badge");
const btnHostRemoteMute = el<HTMLButtonElement>("btn-host-remote-mute");
const hostRemoteVolume = el<HTMLInputElement>("host-remote-volume");
const btnHostBackPreview = el<HTMLButtonElement>("btn-host-back-preview");
const hostStreamsList = el<HTMLElement>("host-streams-list");
const hostRoomCode = el<HTMLElement>("host-room-code");
const hostVideoMeta = el<HTMLElement>("host-video-meta");
const hostViewerPill = el<HTMLElement>("host-viewer-pill");
const hostViewersCount = el<HTMLElement>("host-viewers-count");
const hostViewersList = el<HTMLUListElement>("host-viewers-list");
const hostStatusText = el<HTMLElement>("host-status-text");
const hostAudioStatus = el<HTMLElement>("host-audio-status");
const hostAudioMeter = el<HTMLElement>("host-audio-meter");
const hostError = el<HTMLElement>("host-error");
const hostLiveError = el<HTMLElement>("host-live-error");

// Viewer elements
const viewerJoin = el<HTMLElement>("viewer-join");
const viewerStage = el<HTMLElement>("viewer-stage");
const viewerJoinForm = el<HTMLFormElement>("viewer-join-form");
const roomCodeInput = el<HTMLInputElement>("room-code-input");
const btnJoinRoom = el<HTMLButtonElement>("btn-join-room");
const viewerError = el<HTMLElement>("viewer-error");
const viewerStreamsList = el<HTMLElement>("viewer-streams-list");
const btnViewerGridToggle = el<HTMLButtonElement>("btn-viewer-grid-toggle");
const viewerShareControls = el<HTMLElement>("viewer-share-controls");
const viewerSharingPill = el<HTMLElement>("viewer-sharing-pill");
const viewerSharingPillText = el<HTMLElement>("viewer-sharing-pill-text");
const btnViewerSharePause = el<HTMLButtonElement>("btn-viewer-share-pause");
const btnViewerShare = el<HTMLButtonElement>("btn-viewer-share");
const btnViewerSwitchScreen = el<HTMLButtonElement>("btn-viewer-switch-screen");
const btnViewerShareMute = el<HTMLButtonElement>("btn-viewer-share-mute");
const viewerVideoWrap = el<HTMLElement>("viewer-video-wrap");
const viewerVideo = el<HTMLVideoElement>("viewer-video");
const viewerLocalPreview = el<HTMLVideoElement>("viewer-local-preview");
const viewerGrid = el<HTMLElement>("viewer-grid");
const viewerPausedOverlay = el<HTMLElement>("viewer-paused-overlay");
const viewerPausedSub = el<HTMLElement>("viewer-paused-sub");
const btnViewerResumeOverlay = el<HTMLButtonElement>("btn-viewer-resume-overlay");
const viewerBanner = el<HTMLElement>("viewer-banner");
const viewerBannerText = el<HTMLElement>("viewer-banner-text");
const btnUnmuteOverlay = el<HTMLButtonElement>("btn-unmute-overlay");
const viewerRoomBadge = el<HTMLElement>("viewer-room-badge");
const btnViewerCopyCode = el<HTMLButtonElement>("btn-viewer-copy-code");
const btnViewerCopyLink = el<HTMLButtonElement>("btn-viewer-copy-link");
const btnViewerMute = el<HTMLButtonElement>("btn-viewer-mute");
const viewerVolume = el<HTMLInputElement>("viewer-volume");
const btnToggleStats = el<HTMLButtonElement>("btn-toggle-stats");
const btnMiniPlayer = el<HTMLButtonElement>("btn-mini-player");
const btnFullscreen = el<HTMLButtonElement>("btn-fullscreen");
const btnLeaveRoom = el<HTMLButtonElement>("btn-leave-room");
const statsHud = el<HTMLElement>("stats-hud");
const miniPlayerLabel = el<HTMLElement>("mini-player-label");
const miniPlayerAudioBar = el<HTMLElement>("mini-player-audio-bar");
const btnMiniSnap = el<HTMLButtonElement>("btn-mini-snap");
const btnMiniRestore = el<HTMLButtonElement>("btn-mini-restore");
const btnMiniMute = el<HTMLButtonElement>("btn-mini-mute");
const miniVolume = el<HTMLInputElement>("mini-volume");

// Co-stream modal elements
const costreamModal = el<HTMLElement>("costream-modal");
const costreamForm = el<HTMLFormElement>("costream-form");
const costreamPresetSelect = el<HTMLSelectElement>("costream-preset-select");
const costreamHintSelect = el<HTMLSelectElement>("costream-hint-select");
const costreamAudioAppSelect = el<HTMLSelectElement>("costream-audio-app-select");
const btnCostreamRefreshApps = el<HTMLButtonElement>("btn-costream-refresh-apps");
const costreamAudioAppHint = el<HTMLElement>("costream-audio-app-hint");
const costreamError = el<HTMLElement>("costream-error");
const btnCostreamCancel = el<HTMLButtonElement>("btn-costream-cancel");
const btnCostreamStart = el<HTMLButtonElement>("btn-costream-start");

// Settings modal elements (Hotkeys & System Tray)
const settingsModal = el<HTMLElement>("settings-modal");
const btnHotkeysReset = el<HTMLButtonElement>("btn-hotkeys-reset");
const btnHotkeyPause = el<HTMLButtonElement>("btn-hotkey-pause");
const btnHotkeyPauseClear = el<HTMLButtonElement>("btn-hotkey-pause-clear");
const hotkeyStatusPause = el<HTMLElement>("hotkey-status-pause");
const btnHotkeyMute = el<HTMLButtonElement>("btn-hotkey-mute");
const btnHotkeyMuteClear = el<HTMLButtonElement>("btn-hotkey-mute-clear");
const hotkeyStatusMute = el<HTMLElement>("hotkey-status-mute");
const btnHotkeyStop = el<HTMLButtonElement>("btn-hotkey-stop");
const btnHotkeyStopClear = el<HTMLButtonElement>("btn-hotkey-stop-clear");
const hotkeyStatusStop = el<HTMLElement>("hotkey-status-stop");
const prefMinimizeToTray = el<HTMLInputElement>("pref-minimize-to-tray");
const settingsError = el<HTMLElement>("settings-error");
const btnSettingsClose = el<HTMLButtonElement>("btn-settings-close");

const statRes = el<HTMLElement>("stat-res");
const statFps = el<HTMLElement>("stat-fps");
const statBitrate = el<HTMLElement>("stat-bitrate");
const statAudio = el<HTMLElement>("stat-audio");
const statRtt = el<HTMLElement>("stat-rtt");
const statLoss = el<HTMLElement>("stat-loss");
const statCodec = el<HTMLElement>("stat-codec");
const statState = el<HTMLElement>("stat-state");

let activeMode: "host" | "viewer" = "host";
let isHosting = false;
let isWatching = false;
let meterRafId: number | null = null;
let currentRoomCode = "";
let currentNickname = "";
let nicknameModalRequired = false;
let pendingOnboardingAfterNickname = false;
let currentAppVersion = normalizeVersion(__APP_VERSION__);
let latestAvailableVersion = "";
let latestReleaseNotesRaw = "";
let whatsNewGithubUrl = DEFAULT_RELEASES_URL;
let pendingPostUpdateWhatsNewVersion: string | null = null;
let pendingNativeUpdate: NativeUpdate | null = null;
let fallbackDownloadUrl = "";
let defaultUpdateMessage = "";
let isUpdating = false;
let updateConfirmTimer: number | null = null;
let awaitingActiveSessionConfirm = false;
let lastNonZeroViewerVolume = 1;
let hostRemotePaused = false;
let viewerRemotePaused = false;
let viewerJoinedCode = "";
let viewerActiveStreams: ActiveStreamInfo[] = [];
let viewerSelfId = "";
let viewerLayoutState: GridViewState = {
  mode: "focus",
  focusedStreamId: null,
  gridStreamIds: [],
};
let cameFromGrid = false;
let returnToGridAfterMiniPlayer = false;
let applyingViewerLayout = false;
let viewerCopyCodeTimer: number | null = null;
let viewerCopyLinkTimer: number | null = null;
let recordingHotkeyKey: keyof HotkeyBindings | null = null;
let lastHotkeyStatus: HotkeyStatusMap | null = null;
let minimizeToTrayOnClose =
  window.localStorage.getItem(MINIMIZE_TO_TRAY_STORAGE_KEY) === "1";

function loadStoredHotkeys(): HotkeyBindings {
  try {
    const raw = window.localStorage.getItem(HOTKEYS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_HOTKEYS };
    return normalizeStoredHotkeys(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_HOTKEYS };
  }
}

let currentHotkeys: HotkeyBindings = loadStoredHotkeys();
prefMinimizeToTray.checked = minimizeToTrayOnClose;

function setDisplayedAppVersion(version: string): void {
  const normalized = normalizeVersion(version);
  if (!normalized) return;
  currentAppVersion = normalized;
  const label = `v${normalized}`;
  btnAppVersion.textContent = label;
  introAppVersion.textContent = label;
}

setDisplayedAppVersion(currentAppVersion);

function updateMiniPlayerUi(active: boolean, corner: MiniPlayerCorner): void {
  btnMiniPlayer.classList.toggle("btn-active", active);
  btnMiniPlayer.textContent = active ? "Exit Mini (P)" : "Mini Player (P)";
  btnMiniPlayer.setAttribute("aria-pressed", String(active));
  const nextCorner = getNextCorner(corner);
  btnMiniSnap.title = `Snap corner (${MINI_PLAYER_CORNER_LABELS[corner]} → ${MINI_PLAYER_CORNER_LABELS[nextCorner]})`;

  if (!active && returnToGridAfterMiniPlayer) {
    returnToGridAfterMiniPlayer = false;
    const availableIds = viewerActiveStreams.map((s) => s.streamerId);
    if (isWatching && canUseGridView(availableIds.length)) {
      applyViewerLayout(enterGridMode(viewerLayoutState, availableIds));
    }
  }
}

const miniPlayer = new MiniPlayerController({
  videoEl: viewerVideo,
  onStateChange: updateMiniPlayerUi,
});
miniPlayer.attachDragSurface(viewerVideoWrap);
updateMiniPlayerUi(false, miniPlayer.getCorner());

if (!miniPlayer.isSupported()) {
  btnMiniPlayer.disabled = true;
  btnMiniPlayer.title =
    "Mini Player / Picture-in-Picture is not supported in this browser";
}

function openIntroModal(): void {
  void miniPlayer.exit();
  introModal.classList.remove("hidden");
  window.requestAnimationFrame(() => btnIntroClose.focus());
}

function closeIntroModal(): void {
  introModal.classList.add("hidden");
  window.localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
  flushPendingPostUpdateWhatsNew();
}

btnOpenIntro.addEventListener("click", () => openIntroModal());
btnIntroClose.addEventListener("click", () => closeIntroModal());
introModal.addEventListener("click", (e) => {
  if (e.target === introModal) {
    closeIntroModal();
  }
});

function openWhatsNewModal(options: {
  version: string;
  subtitle: string;
  markdown: string;
  title?: string;
}): void {
  void miniPlayer.exit();
  if (!introModal.classList.contains("hidden")) {
    introModal.classList.add("hidden");
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
  }

  const normalized = normalizeVersion(options.version);
  whatsNewTitle.textContent = options.title ?? "What's New";
  whatsNewSubtitle.textContent = options.subtitle;
  whatsNewVersion.textContent = normalized ? `v${normalized}` : "Latest";
  renderReleaseNotes(whatsNewBody, options.markdown);

  whatsNewGithubUrl = buildReleaseTagUrl(options.version);
  whatsNewGithubLink.href = whatsNewGithubUrl;
  showAlert(whatsNewError, null);

  whatsNewModal.classList.remove("hidden");
  window.requestAnimationFrame(() => btnWhatsNewClose.focus());
}

function closeWhatsNewModal(): void {
  whatsNewModal.classList.add("hidden");
  showAlert(whatsNewError, null);
}

function openCurrentVersionWhatsNew(postUpdate = false): void {
  pendingPostUpdateWhatsNewVersion = null;
  if (currentAppVersion) {
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, currentAppVersion);
  }
  const markdown = extractChangelogSection(changelogRaw, currentAppVersion) ?? "";
  openWhatsNewModal({
    title: postUpdate ? `Updated to v${currentAppVersion}` : "What's New",
    version: currentAppVersion,
    subtitle: postUpdate
      ? `screen-share was updated to v${currentAppVersion}. Here's what changed:`
      : `Release highlights for screen-share v${currentAppVersion}.`,
    markdown,
  });
}

function openAvailableUpdateWhatsNew(): void {
  const targetVersion = normalizeVersion(latestAvailableVersion) || currentAppVersion;
  const fromUpdate = stripReleaseBoilerplate(latestReleaseNotesRaw);
  const markdown =
    fromUpdate ||
    extractChangelogSection(changelogRaw, targetVersion) ||
    `Version v${targetVersion} is available. Open the GitHub release page below to view the full changelog.`;
  openWhatsNewModal({
    title: `What's New in v${targetVersion}`,
    version: targetVersion,
    subtitle: `Available update — you're currently on v${currentAppVersion}.`,
    markdown,
  });
}

function flushPendingPostUpdateWhatsNew(): void {
  if (!pendingPostUpdateWhatsNewVersion) return;
  if (!nicknameModal.classList.contains("hidden") || !introModal.classList.contains("hidden")) {
    return;
  }
  if (isHosting || isWatching) return;

  const versionToShow = pendingPostUpdateWhatsNewVersion;
  pendingPostUpdateWhatsNewVersion = null;
  window.localStorage.setItem(LAST_SEEN_VERSION_KEY, versionToShow);
  openCurrentVersionWhatsNew(true);
}

function maybeShowPostUpdateWhatsNew(currentVersion: string): void {
  const normalized = normalizeVersion(currentVersion);
  if (!normalized) return;

  const lastSeen = window.localStorage.getItem(LAST_SEEN_VERSION_KEY);
  if (lastSeen === null) {
    // First install: record silently so we don't stack a popup over onboarding
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, normalized);
    return;
  }

  const cmp = compareSemver(normalized, lastSeen);
  if (cmp === null) {
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, normalized);
    return;
  }

  if (cmp > 0) {
    if (isHosting || isWatching) return;
    if (!nicknameModal.classList.contains("hidden") || !introModal.classList.contains("hidden")) {
      pendingPostUpdateWhatsNewVersion = normalized;
      return;
    }
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, normalized);
    openCurrentVersionWhatsNew(true);
  } else if (cmp < 0) {
    // Downgrade / dev build: update silently
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, normalized);
  }
}

btnAppVersion.addEventListener("click", () => openCurrentVersionWhatsNew(false));
introAppVersion.addEventListener("click", () => openCurrentVersionWhatsNew(false));
btnWhatsNew.addEventListener("click", () => openAvailableUpdateWhatsNew());
btnWhatsNewClose.addEventListener("click", () => closeWhatsNewModal());
whatsNewModal.addEventListener("click", (e) => {
  if (e.target === whatsNewModal) {
    closeWhatsNewModal();
  }
});
whatsNewGithubLink.addEventListener("click", async (e) => {
  if (!isTauriRuntime()) {
    return;
  }
  e.preventDefault();
  showAlert(whatsNewError, null);
  try {
    await invoke("open_external_url", { url: whatsNewGithubUrl });
  } catch (err) {
    showAlert(
      whatsNewError,
      `Could not open GitHub release: ${err instanceof Error ? err.message : String(err)}`
    );
  }
});

function clearActiveSessionConfirm(restoreMessage: boolean): void {
  if (updateConfirmTimer !== null) {
    window.clearTimeout(updateConfirmTimer);
    updateConfirmTimer = null;
  }
  awaitingActiveSessionConfirm = false;
  btnUpdateNow.classList.remove("btn-danger");
  btnUpdateNow.classList.add("btn-primary");
  if (!isUpdating) {
    btnUpdateNow.textContent = updateBanner.classList.contains("is-error")
      ? "Retry Update"
      : "Update Now";
  }
  if (restoreMessage && defaultUpdateMessage && !isUpdating) {
    updateBannerMsg.textContent = defaultUpdateMessage;
  }
}

btnDismissUpdate.addEventListener("click", () => {
  if (isUpdating) return;
  clearActiveSessionConfirm(false);
  const toClose = pendingNativeUpdate;
  pendingNativeUpdate = null;
  if (toClose) {
    void toClose.close().catch(() => {});
  }
  updateBanner.classList.add("hidden");
  updateBanner.classList.remove("is-error");
  if (latestAvailableVersion) {
    window.localStorage.setItem(DISMISSED_UPDATE_KEY, latestAvailableVersion);
  }
});

updateDownloadLink.addEventListener("click", async (e) => {
  if (!fallbackDownloadUrl) {
    e.preventDefault();
    return;
  }
  if (!isTauriRuntime()) {
    return;
  }
  e.preventDefault();
  try {
    await invoke("open_external_url", { url: fallbackDownloadUrl });
  } catch (err) {
    updateBanner.classList.add("is-error");
    updateBannerMsg.textContent = `Could not open download link: ${
      err instanceof Error ? err.message : String(err)
    }`;
  }
});

btnUpdateNow.addEventListener("click", async () => {
  if (isUpdating || !pendingNativeUpdate) return;

  if ((isHosting || isWatching) && !awaitingActiveSessionConfirm) {
    awaitingActiveSessionConfirm = true;
    updateBannerMsg.textContent =
      "You are in a live session — updating will disconnect you and restart the app. Click again to confirm.";
    btnUpdateNow.textContent = "Stop & Update";
    btnUpdateNow.classList.remove("btn-primary");
    btnUpdateNow.classList.add("btn-danger");
    updateConfirmTimer = window.setTimeout(() => {
      clearActiveSessionConfirm(true);
    }, 8000);
    return;
  }

  clearActiveSessionConfirm(true);
  updateBannerMsg.textContent = defaultUpdateMessage || "Downloading update...";
  isUpdating = true;
  btnUpdateNow.disabled = true;
  btnDismissUpdate.disabled = true;
  updateDownloadLink.classList.add("hidden");
  updateBanner.classList.remove("is-error");

  try {
    await miniPlayer.exit();
    if (isHosting) {
      await hostManager.stop();
    }
    if (isWatching) {
      viewerManager.leave();
    }

    updateProgressWrap.classList.remove("hidden");
    updateProgressBar.classList.remove("indeterminate");
    updateProgressBar.style.width = "0%";
    updateProgressBar.setAttribute("aria-valuenow", "0");
    btnUpdateNow.textContent = "Updating...";
    updateProgressText.textContent = "Starting download...";

    let totalBytes: number | null = null;
    let downloadedBytes = 0;

    await pendingNativeUpdate.downloadAndInstall((event) => {
      switch (event.event) {
        case "Started": {
          totalBytes =
            typeof event.data.contentLength === "number" && event.data.contentLength > 0
              ? event.data.contentLength
              : null;
          downloadedBytes = 0;
          updateProgressBar.classList.toggle("indeterminate", totalBytes === null);
          updateProgressBar.style.width = totalBytes === null ? "" : "0%";
          updateProgressBar.setAttribute("aria-valuenow", "0");
          updateProgressText.textContent = totalBytes
            ? `0% (0 B / ${formatByteSize(totalBytes)})`
            : "Downloading...";
          break;
        }
        case "Progress": {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes) {
            const pct = Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
            updateProgressBar.style.width = `${pct}%`;
            updateProgressBar.setAttribute("aria-valuenow", String(pct));
            updateProgressText.textContent = `${pct}% (${formatByteSize(downloadedBytes)} / ${formatByteSize(totalBytes)})`;
          } else {
            updateProgressText.textContent = `Downloading... (${formatByteSize(downloadedBytes)})`;
          }
          break;
        }
        case "Finished": {
          updateProgressBar.classList.remove("indeterminate");
          updateProgressBar.style.width = "100%";
          updateProgressBar.setAttribute("aria-valuenow", "100");
          updateProgressText.textContent = "100%";
          updateBannerMsg.textContent = "Update downloaded! Restarting...";
          break;
        }
      }
    });

    await relaunch();
  } catch (err) {
    isUpdating = false;
    updateProgressWrap.classList.add("hidden");
    updateProgressBar.classList.remove("indeterminate");
    updateBanner.classList.add("is-error");
    updateBannerMsg.textContent = `Update failed: ${
      err instanceof Error ? err.message : String(err)
    }`;
    btnUpdateNow.disabled = false;
    btnUpdateNow.textContent = "Retry Update";
    btnDismissUpdate.disabled = false;
    if (fallbackDownloadUrl) {
      updateDownloadLink.href = fallbackDownloadUrl;
      updateDownloadLink.classList.remove("btn-primary", "hidden");
      updateDownloadLink.classList.add("btn-secondary");
    }
  }
});

async function runStartupVersionCheck(): Promise<void> {
  const currentVersion = await getCurrentAppVersion();
  setDisplayedAppVersion(currentVersion);
  maybeShowPostUpdateWhatsNew(currentVersion);

  if (isTauriRuntime()) {
    const nativeUpdate = await checkForNativeUpdate();
    if (nativeUpdate) {
      const dismissed = window.localStorage.getItem(DISMISSED_UPDATE_KEY);
      if (dismissed === nativeUpdate.version) {
        void nativeUpdate.close().catch(() => {});
        return;
      }

      if (pendingNativeUpdate && pendingNativeUpdate !== nativeUpdate) {
        void pendingNativeUpdate.close().catch(() => {});
      }
      pendingNativeUpdate = nativeUpdate;
      latestAvailableVersion = nativeUpdate.version;
      latestReleaseNotesRaw = nativeUpdate.body ?? "";
      fallbackDownloadUrl = DEFAULT_RELEASES_URL;

      const summary = extractFirstSummaryLine(stripReleaseBoilerplate(latestReleaseNotesRaw));
      const notes = summary ? ` — ${summary.slice(0, 120)}` : "";
      defaultUpdateMessage = `Version v${nativeUpdate.version} is available (you're on v${currentVersion})${notes}`;
      updateBannerMsg.textContent = defaultUpdateMessage;

      updateBanner.classList.remove("is-error");
      btnUpdateNow.textContent = "Update Now";
      btnUpdateNow.disabled = false;
      btnUpdateNow.classList.remove("btn-danger", "hidden");
      btnUpdateNow.classList.add("btn-primary");

      updateDownloadLink.href = fallbackDownloadUrl;
      updateDownloadLink.classList.add("hidden");
      updateProgressWrap.classList.add("hidden");
      updateBanner.classList.remove("hidden");
      return;
    }
  }

  const update = await checkForAppUpdate(getSignalingUrl());
  if (!update) return;

  const dismissed = window.localStorage.getItem(DISMISSED_UPDATE_KEY);
  if (dismissed === update.latestVersion) return;

  latestAvailableVersion = update.latestVersion;
  latestReleaseNotesRaw = update.releaseNotes || "";
  fallbackDownloadUrl = update.downloadUrl || "";
  const summary = extractFirstSummaryLine(stripReleaseBoilerplate(latestReleaseNotesRaw));
  const notes = summary ? ` — ${summary.slice(0, 120)}` : "";
  defaultUpdateMessage = `Version v${update.latestVersion} is available (you're on v${update.currentVersion})${notes}`;
  updateBannerMsg.textContent = defaultUpdateMessage;

  updateBanner.classList.remove("is-error");
  btnUpdateNow.classList.add("hidden");
  updateProgressWrap.classList.add("hidden");

  if (fallbackDownloadUrl) {
    updateDownloadLink.href = fallbackDownloadUrl;
    updateDownloadLink.classList.remove("btn-secondary", "hidden");
    updateDownloadLink.classList.add("btn-primary");
  } else {
    updateDownloadLink.classList.add("hidden");
  }

  updateBanner.classList.remove("hidden");
}

function sanitizeNickname(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NICKNAME_LEN);
}

function setNickname(name: string): void {
  currentNickname = name;
  nicknameDisplay.textContent = name || "Set nickname";
  if (name) {
    window.localStorage.setItem(NICKNAME_STORAGE_KEY, name);
  }
}

function openNicknameModal(required: boolean): void {
  if (!required && (isHosting || isWatching)) return;
  void miniPlayer.exit();
  nicknameModalRequired = required;
  nicknameModalTitle.textContent = required ? "Choose a Nickname" : "Change Nickname";
  btnNicknameCancel.classList.toggle("hidden", required);
  showAlert(nicknameError, null);
  nicknameInput.value = currentNickname;
  nicknameModal.classList.remove("hidden");
  window.requestAnimationFrame(() => {
    nicknameInput.focus();
    nicknameInput.select();
  });
}

function closeNicknameModal(): void {
  if (nicknameModalRequired && !currentNickname) return;
  nicknameModal.classList.add("hidden");
  showAlert(nicknameError, null);
}

btnEditNickname.addEventListener("click", () => openNicknameModal(false));
btnNicknameCancel.addEventListener("click", () => closeNicknameModal());
nicknameModal.addEventListener("click", (e) => {
  if (e.target === nicknameModal && !nicknameModalRequired) {
    closeNicknameModal();
  }
});

let pendingDeepLinkCode: string | null = null;

function buildJoinUrl(code: string): string {
  const wsUrl = getSignalingUrl();
  if (wsUrl.startsWith("wss://")) {
    return `https://${wsUrl.slice("wss://".length)}/join/${encodeURIComponent(code)}`;
  }
  if (wsUrl.startsWith("ws://")) {
    return `http://${wsUrl.slice("ws://".length)}/join/${encodeURIComponent(code)}`;
  }
  return `screenshare://join/${encodeURIComponent(code)}`;
}

nicknameForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const cleaned = sanitizeNickname(nicknameInput.value);
  if (!cleaned) {
    showAlert(nicknameError, "Please enter a nickname (1–24 characters).");
    nicknameInput.focus();
    return;
  }
  setNickname(cleaned);
  nicknameModalRequired = false;
  closeNicknameModal();
  if (pendingDeepLinkCode) {
    const codeToJoin = pendingDeepLinkCode;
    pendingDeepLinkCode = null;
    pendingOnboardingAfterNickname = false;
    pendingPostUpdateWhatsNewVersion = null;
    void triggerDeepLinkJoin(codeToJoin);
  } else if (pendingOnboardingAfterNickname) {
    pendingOnboardingAfterNickname = false;
    openIntroModal();
  } else {
    flushPendingPostUpdateWhatsNew();
  }
});

// Initialize persisted signaling URL
const savedUrl = window.localStorage.getItem(SIGNALING_STORAGE_KEY);
signalingInput.placeholder = DEFAULT_SIGNALING_URL;
signalingInput.value = savedUrl ? normalizeSignalingUrl(savedUrl) : DEFAULT_SIGNALING_URL;
signalingInput.addEventListener("change", () => {
  const val = normalizeSignalingUrl(signalingInput.value) || DEFAULT_SIGNALING_URL;
  signalingInput.value = val;
  window.localStorage.setItem(SIGNALING_STORAGE_KEY, val);
});

function getSignalingUrl(): string {
  const val = normalizeSignalingUrl(signalingInput.value) || DEFAULT_SIGNALING_URL;
  signalingInput.value = val;
  window.localStorage.setItem(SIGNALING_STORAGE_KEY, val);
  return val;
}

function showAlert(node: HTMLElement, message: string | null): void {
  if (!message) {
    node.textContent = "";
    node.classList.add("hidden");
  } else {
    node.textContent = message;
    node.classList.remove("hidden");
  }
}

function setMode(mode: "host" | "viewer"): void {
  if (isHosting || isWatching) return;
  void miniPlayer.exit();
  activeMode = mode;
  tabHost.classList.toggle("active", mode === "host");
  tabHost.setAttribute("aria-selected", String(mode === "host"));
  tabViewer.classList.toggle("active", mode === "viewer");
  tabViewer.setAttribute("aria-selected", String(mode === "viewer"));
  viewHost.classList.toggle("active", mode === "host");
  viewViewer.classList.toggle("active", mode === "viewer");
}

function setTabsLocked(locked: boolean): void {
  tabHost.disabled = locked;
  tabViewer.disabled = locked;
  signalingInput.disabled = locked;
  btnEditNickname.disabled = locked;
  btnEditNickname.title = locked
    ? "Leave the active room to change your nickname"
    : "Change your nickname";
}

tabHost.addEventListener("click", () => setMode("host"));
tabViewer.addEventListener("click", () => setMode("viewer"));

let detectedDiscord: DiscordProcessInfo | null = null;

function parseAudioTarget(value: string): AudioCaptureTarget {
  if (!value) return { kind: "none" };
  if (value === "exclude-discord") return { kind: "exclude_discord" };
  const pid = Number(value);
  return Number.isFinite(pid) && pid > 0 ? { kind: "include_pid", pid } : { kind: "none" };
}

function updateAudioHint(select: HTMLSelectElement, hintEl: HTMLElement): void {
  const val = select.value;
  if (val === "exclude-discord") {
    if (detectedDiscord) {
      hintEl.textContent = `Captures all PC audio (games, browser, music, etc.) while excluding ${detectedDiscord.processName} so watchers don't hear themselves or voice-call echo.`;
    } else {
      hintEl.textContent =
        "Captures all PC audio while excluding Discord so watchers don't hear themselves. (Discord isn't running right now — if you open it later, click Refresh and re-select this option.)";
    }
  } else if (val) {
    hintEl.textContent =
      "Only captures audio from the selected application and its child processes — never system notifications or voice chat.";
  } else {
    hintEl.textContent =
      'Video only — no audio sent. Choose "All PC Audio (Exclude Discord)" to share all PC sound without watchers hearing themselves, or pick a single app.';
  }
}

// Populate Windows application audio dropdowns
function populateAppSelect(
  select: HTMLSelectElement,
  apps: AudioAppInfo[],
  discord: DiscordProcessInfo | null,
  preserveValue: string
): void {
  select.innerHTML = "";

  const noneOpt = document.createElement("option");
  noneOpt.value = "";
  noneOpt.textContent = "No Audio (Video Only)";
  select.appendChild(noneOpt);

  const excludeDiscordOpt = document.createElement("option");
  excludeDiscordOpt.value = "exclude-discord";
  excludeDiscordOpt.textContent = discord
    ? `All PC Audio (Exclude ${discord.processName} — no voice echo)`
    : "All PC Audio (Exclude Discord — not running)";
  select.appendChild(excludeDiscordOpt);

  if (apps.length > 0) {
    const group = document.createElement("optgroup");
    group.label = "Single Application Only";

    for (const app of apps) {
      const opt = document.createElement("option");
      opt.value = String(app.pid);
      const badge = app.isPlayingAudio
        ? "[Playing] "
        : app.hasAudioSession
          ? "[Audio] "
          : "";
      const title =
        app.windowTitle.length > 46
          ? `${app.windowTitle.slice(0, 43)}...`
          : app.windowTitle;
      opt.textContent = `${badge}${app.processName} — ${title} (PID ${app.pid})`;
      group.appendChild(opt);
    }

    select.appendChild(group);
  }

  if (preserveValue && Array.from(select.options).some((o) => o.value === preserveValue)) {
    select.value = preserveValue;
  } else {
    select.value = "";
  }
}

async function refreshAudioApps(): Promise<void> {
  try {
    const [apps, discord] = await Promise.all([listAudioApps(), findDiscordApp()]);
    detectedDiscord = discord;
    populateAppSelect(audioAppSelect, apps, discord, audioAppSelect.value);
    populateAppSelect(liveAudioAppSelect, apps, discord, liveAudioAppSelect.value);
    populateAppSelect(costreamAudioAppSelect, apps, discord, costreamAudioAppSelect.value);
    updateAudioHint(audioAppSelect, audioAppHint);
    updateAudioHint(liveAudioAppSelect, liveAudioAppHint);
    updateAudioHint(costreamAudioAppSelect, costreamAudioAppHint);
  } catch (err) {
    showAlert(hostError, `Could not enumerate Windows apps: ${String(err)}`);
  }
}

audioAppSelect.addEventListener("change", () => updateAudioHint(audioAppSelect, audioAppHint));
costreamAudioAppSelect.addEventListener("change", () =>
  updateAudioHint(costreamAudioAppSelect, costreamAudioAppHint)
);
btnRefreshApps.addEventListener("click", () => void refreshAudioApps());
btnLiveRefreshApps.addEventListener("click", () => void refreshAudioApps());
btnCostreamRefreshApps.addEventListener("click", () => void refreshAudioApps());

// Audio meter & status animation loop while hosting
function startMeterLoop(): void {
  const tick = () => {
    if (!isHosting) return;
    const level = hostManager.getAudioLevel();
    hostAudioMeter.style.width = `${Math.round(level * 100)}%`;

    const status = hostManager.getAudioStatus();
    hostAudioStatus.textContent = status.label;
    hostAudioStatus.classList.toggle("status-capturing", status.state === "capturing");
    hostAudioStatus.classList.toggle("status-warn", status.state === "suspended");

    meterRafId = window.requestAnimationFrame(tick);
  };
  meterRafId = window.requestAnimationFrame(tick);
}

function stopMeterLoop(): void {
  if (meterRafId !== null) {
    window.cancelAnimationFrame(meterRafId);
    meterRafId = null;
  }
  hostAudioMeter.style.width = "0%";
  hostAudioStatus.textContent = "Audio off";
  hostAudioStatus.classList.remove("status-capturing", "status-warn");
}

function attachHostPreview(previewStream: MediaStream): void {
  hostPreview.srcObject = previewStream;
  hostPreview.onloadedmetadata = () => {
    hostVideoMeta.textContent = hostManager.getVideoMeta();
  };
  hostVideoMeta.textContent = hostManager.getVideoMeta();
}

let pendingBanViewer: ConnectedViewer | null = null;

function openBanModal(viewer: ConnectedViewer): void {
  pendingBanViewer = viewer;
  banModalNickname.textContent = viewer.nickname;
  banModal.classList.remove("hidden");
  window.requestAnimationFrame(() => btnBanCancel.focus());
}

function closeBanModal(): void {
  pendingBanViewer = null;
  banModal.classList.add("hidden");
}

btnBanCancel.addEventListener("click", () => closeBanModal());
banModal.addEventListener("click", (e) => {
  if (e.target === banModal) {
    closeBanModal();
  }
});
btnBanConfirm.addEventListener("click", () => {
  const target = pendingBanViewer;
  closeBanModal();
  if (target) {
    hostManager.banViewer(target.id);
  }
});

function renderViewersList(viewers: ConnectedViewer[], maxViewers: number): void {
  if (pendingBanViewer && !viewers.some((v) => v.id === pendingBanViewer?.id)) {
    closeBanModal();
  }

  const count = viewers.length;
  hostViewerPill.textContent = `${count} / ${maxViewers} Viewers`;
  hostViewersCount.textContent = `${count} / ${maxViewers}`;
  hostStatusText.textContent =
    count === 0
      ? "Waiting for viewers to join..."
      : `${count} ${count === 1 ? "viewer" : "viewers"} watching live.`;

  hostViewersList.innerHTML = "";
  if (count === 0) {
    const empty = document.createElement("li");
    empty.className = "viewers-empty";
    empty.textContent = "No viewers connected yet.";
    hostViewersList.appendChild(empty);
    return;
  }

  for (const viewer of viewers) {
    const li = document.createElement("li");
    li.className = "viewer-row";

    const nameSpan = document.createElement("span");
    nameSpan.className = "viewer-name";
    nameSpan.textContent = viewer.nickname;
    nameSpan.title = viewer.nickname;

    const actionsDiv = document.createElement("div");
    actionsDiv.className = "viewer-actions";

    const kickBtn = document.createElement("button");
    kickBtn.type = "button";
    kickBtn.className = "btn btn-kick";
    kickBtn.textContent = "Kick";
    kickBtn.title = `Kick ${viewer.nickname} from the room`;
    kickBtn.addEventListener("click", () => {
      hostManager.kickViewer(viewer.id);
    });

    const banBtn = document.createElement("button");
    banBtn.type = "button";
    banBtn.className = "btn btn-ban";
    banBtn.textContent = "Ban";
    banBtn.title = `Ban ${viewer.nickname} from this room session`;
    banBtn.addEventListener("click", () => {
      openBanModal(viewer);
    });

    actionsDiv.appendChild(kickBtn);
    actionsDiv.appendChild(banBtn);

    li.appendChild(nameSpan);
    li.appendChild(actionsDiv);
    hostViewersList.appendChild(li);
  }
}

function renderHostStreamsBar(
  streams: ActiveStreamInfo[],
  watchedStreamerId: string | null
): void {
  hostStreamsList.innerHTML = "";

  const selfBtn = document.createElement("button");
  selfBtn.type = "button";
  selfBtn.role = "tab";
  const viewingSelf = !watchedStreamerId;
  selfBtn.className = `stream-pill is-self${viewingSelf ? " active" : ""}`;
  selfBtn.setAttribute("aria-selected", String(viewingSelf));
  const selfDot = document.createElement("span");
  selfDot.className = "stream-pill-dot";
  selfBtn.appendChild(selfDot);
  selfBtn.appendChild(document.createTextNode("Your Stream (Preview)"));
  selfBtn.addEventListener("click", () => {
    hostManager.stopWatching(true);
  });
  hostStreamsList.appendChild(selfBtn);

  for (const stream of streams) {
    if (stream.streamerId === "host") continue;
    const isActive = watchedStreamerId === stream.streamerId;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.role = "tab";
    btn.className = `stream-pill${isActive ? " active" : ""}`;
    btn.setAttribute("aria-selected", String(isActive));
    const dot = document.createElement("span");
    dot.className = "stream-pill-dot";
    btn.appendChild(dot);
    btn.appendChild(document.createTextNode(stream.nickname));
    btn.addEventListener("click", () => {
      hostManager.watchStream(stream.streamerId);
    });
    hostStreamsList.appendChild(btn);
  }

  if (viewingSelf) {
    hostRemoteVideo.classList.add("hidden");
    hostRemoteControls.classList.add("hidden");
    hostRemoteBanner.classList.add("hidden");
    hostPreview.classList.remove("hidden");
  } else {
    const watched = streams.find((s) => s.streamerId === watchedStreamerId);
    hostRemoteBadge.textContent = watched ? `Watching ${watched.nickname}` : "Watching co-streamer";
    hostPreview.classList.add("hidden");
    hostRemoteVideo.classList.remove("hidden");
    hostRemoteControls.classList.remove("hidden");
  }
  syncHostStageOverlays();
}

btnHostBackPreview.addEventListener("click", () => {
  hostManager.stopWatching(true);
});

hostRemoteVolume.addEventListener("input", () => {
  const vol = Number(hostRemoteVolume.value);
  hostRemoteVideo.volume = vol;
  hostRemoteVideo.muted = vol === 0;
  btnHostRemoteMute.textContent = hostRemoteVideo.muted ? "Unmute" : "Mute";
});

btnHostRemoteMute.addEventListener("click", () => {
  hostRemoteVideo.muted = !hostRemoteVideo.muted;
  btnHostRemoteMute.textContent = hostRemoteVideo.muted ? "Unmute" : "Mute";
});

// Host Manager
const hostManager = new HostManager({
  onRoomCreated(code, maxViewers, previewStream) {
    isHosting = true;
    currentRoomCode = code;
    setTabsLocked(true);
    showAlert(hostError, null);
    showAlert(hostLiveError, null);

    hostRoomCode.textContent = code;
    renderViewersList([], maxViewers);
    hostStatusText.textContent = "Share this code with up to 5 viewers.";
    livePresetSelect.value = presetSelect.value;
    liveHintSelect.value = hintSelect.value;
    liveAudioAppSelect.value = audioAppSelect.value;
    updateAudioHint(liveAudioAppSelect, liveAudioAppHint);
    btnHostMute.textContent = "Mute Audio";
    btnHostMute.classList.remove("btn-active");
    btnHostMonitor.textContent = "Test Sound";
    btnHostMonitor.classList.remove("btn-active");
    hostRemoteVideo.srcObject = null;
    hostRemoteVideo.classList.add("hidden");
    hostRemoteControls.classList.add("hidden");
    hostRemoteBanner.classList.add("hidden");
    hostPreview.classList.remove("hidden");

    attachHostPreview(previewStream);

    hostSetup.classList.add("hidden");
    hostLive.classList.remove("hidden");
    hostRemotePaused = false;
    syncAllLiveControlsAndTray();
    startMeterLoop();
  },

  onStreamChanged(previewStream) {
    attachHostPreview(previewStream);
  },

  onViewersChange(viewers, maxViewers) {
    renderViewersList(viewers, maxViewers);
  },

  onActiveStreamsChange(streams, watchedStreamerId) {
    renderHostStreamsBar(streams, watchedStreamerId);
  },

  onRemoteStream(stream) {
    if (!stream) {
      hostRemoteVideo.srcObject = null;
      return;
    }
    if (hostRemoteVideo.srcObject !== stream) {
      hostRemoteVideo.srcObject = stream;
    }
    hostRemoteVideo.volume = Number(hostRemoteVolume.value);
    hostRemoteVideo.muted = Number(hostRemoteVolume.value) === 0;
    btnHostRemoteMute.textContent = hostRemoteVideo.muted ? "Unmute" : "Mute";
    void hostRemoteVideo.play().catch(() => {
      hostRemoteVideo.muted = true;
      btnHostRemoteMute.textContent = "Unmute";
      void hostRemoteVideo.play().catch(() => {});
    });
  },

  onRemoteBanner(text) {
    if (!text) {
      hostRemoteBanner.classList.add("hidden");
    } else {
      hostRemoteBannerText.textContent = text;
      hostRemoteBanner.classList.remove("hidden");
    }
  },

  onRemotePausedChange(paused) {
    hostRemotePaused = paused;
    syncHostStageOverlays();
  },

  onSignalingStatus(status) {
    if (status === "reconnecting") {
      hostStatusText.textContent = "Reconnecting signaling (stream still live)...";
    }
  },

  onEnded(reason) {
    isHosting = false;
    currentRoomCode = "";
    hostRemotePaused = false;
    closeBanModal();
    stopMeterLoop();
    setTabsLocked(false);

    hostPreview.srcObject = null;
    hostRemoteVideo.srcObject = null;
    hostRemoteVideo.classList.add("hidden");
    hostRemoteControls.classList.add("hidden");
    hostRemoteBanner.classList.add("hidden");
    hostPausedOverlay.classList.add("hidden");
    hostRemotePausedOverlay.classList.add("hidden");
    hostPreview.classList.remove("hidden");
    hostLive.classList.add("hidden");
    hostSetup.classList.remove("hidden");
    btnStartShare.disabled = false;
    btnStartShare.textContent = "Pick Screen & Start Sharing";
    btnSwitchScreen.disabled = false;
    btnSwitchScreen.textContent = "Change Screen / Window";
    syncAllLiveControlsAndTray();

    if (reason) {
      showAlert(hostError, reason);
    }
  },

  onError(message) {
    showAlert(hostLiveError, message);
  },
});

btnStartShare.addEventListener("click", async () => {
  if (!currentNickname) {
    openNicknameModal(true);
    return;
  }
  showAlert(hostError, null);
  btnStartShare.disabled = true;
  btnStartShare.textContent = "Starting...";

  const audioTarget = parseAudioTarget(audioAppSelect.value);
  try {
    await hostManager.start({
      signalingUrl: getSignalingUrl(),
      nickname: currentNickname,
      preset: presetSelect.value as QualityPresetId,
      contentHint: hintSelect.value as ContentHintMode,
      audioTarget,
    });
  } catch (err) {
    btnStartShare.disabled = false;
    btnStartShare.textContent = "Pick Screen & Start Sharing";
    showAlert(hostError, err instanceof Error ? err.message : String(err));
  }
});

btnSwitchScreen.addEventListener("click", async () => {
  showAlert(hostLiveError, null);
  btnSwitchScreen.disabled = true;
  btnSwitchScreen.textContent = "Picking screen...";
  try {
    await hostManager.switchScreen();
  } catch (err) {
    showAlert(hostLiveError, err instanceof Error ? err.message : String(err));
  } finally {
    btnSwitchScreen.disabled = false;
    btnSwitchScreen.textContent = "Change Screen / Window";
  }
});

async function handleLiveQualityChange(): Promise<void> {
  showAlert(hostLiveError, null);
  const preset = livePresetSelect.value as QualityPresetId;
  const hint = liveHintSelect.value as ContentHintMode;
  presetSelect.value = preset;
  hintSelect.value = hint;
  try {
    await hostManager.updateQuality(preset, hint);
    hostVideoMeta.textContent = hostManager.getVideoMeta();
  } catch (err) {
    showAlert(hostLiveError, err instanceof Error ? err.message : String(err));
  }
}

livePresetSelect.addEventListener("change", () => void handleLiveQualityChange());
liveHintSelect.addEventListener("change", () => void handleLiveQualityChange());

btnStopShare.addEventListener("click", () => {
  void hostManager.stop();
});

btnCopyCode.addEventListener("click", async () => {
  if (!currentRoomCode) return;
  try {
    await navigator.clipboard.writeText(currentRoomCode);
    btnCopyCode.textContent = "Copied!";
    window.setTimeout(() => {
      btnCopyCode.textContent = "Copy";
    }, 1500);
  } catch {
    btnCopyCode.textContent = "Select & Ctrl+C";
  }
});

btnCopyLink.addEventListener("click", async () => {
  if (!currentRoomCode) return;
  const url = buildJoinUrl(currentRoomCode);
  try {
    await navigator.clipboard.writeText(url);
    btnCopyLink.textContent = "Link Copied!";
    window.setTimeout(() => {
      btnCopyLink.textContent = "Copy Link";
    }, 1500);
  } catch {
    btnCopyLink.textContent = "Copy Failed";
  }
});

let shareAfterWebhookSave = false;

function getSavedDiscordWebhook(): string {
  return (window.localStorage.getItem(DISCORD_WEBHOOK_STORAGE_KEY) || "").trim();
}

function openDiscordModal(autoShareOnSave: boolean): void {
  shareAfterWebhookSave = autoShareOnSave;
  discordWebhookInput.value = getSavedDiscordWebhook();
  showAlert(discordModalError, null);
  btnDiscordSave.textContent = autoShareOnSave ? "Save & Share" : "Save Webhook";
  discordModal.classList.remove("hidden");
  discordWebhookInput.focus();
  discordWebhookInput.select();
}

function closeDiscordModal(): void {
  discordModal.classList.add("hidden");
  showAlert(discordModalError, null);
}

async function postRoomToDiscord(webhookUrl: string): Promise<void> {
  if (!currentRoomCode) return;
  showAlert(hostLiveError, null);
  if (!isTauriRuntime()) {
    showAlert(hostLiveError, "Sharing to Discord requires the Windows desktop app.");
    return;
  }

  btnShareDiscord.disabled = true;
  btnShareDiscord.textContent = "Posting...";
  try {
    const joinUrl = buildJoinUrl(currentRoomCode);
    const qualityLabel = livePresetSelect.selectedOptions[0]?.textContent || "1080p · 30 fps";
    await invoke("send_discord_webhook", {
      webhookUrl,
      hostNickname: currentNickname || "Host",
      roomCode: currentRoomCode,
      joinUrl,
      quality: qualityLabel,
    });
    btnShareDiscord.textContent = "Shared to Discord!";
    window.setTimeout(() => {
      btnShareDiscord.textContent = "Share to Discord";
      btnShareDiscord.disabled = false;
    }, 2200);
  } catch (err) {
    btnShareDiscord.textContent = "Share to Discord";
    btnShareDiscord.disabled = false;
    showAlert(hostLiveError, err instanceof Error ? err.message : String(err));
  }
}

btnShareDiscord.addEventListener("click", () => {
  const saved = getSavedDiscordWebhook();
  if (!saved) {
    openDiscordModal(true);
    return;
  }
  void postRoomToDiscord(saved);
});

btnDiscordSettings.addEventListener("click", () => {
  openDiscordModal(false);
});

btnDiscordCancel.addEventListener("click", () => closeDiscordModal());
discordModal.addEventListener("click", (e) => {
  if (e.target === discordModal) {
    closeDiscordModal();
  }
});

discordForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const raw = discordWebhookInput.value.trim();
  if (!raw) {
    window.localStorage.removeItem(DISCORD_WEBHOOK_STORAGE_KEY);
    closeDiscordModal();
    return;
  }
  if (!/^https:\/\/(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\//i.test(raw)) {
    showAlert(
      discordModalError,
      "Enter a valid Discord webhook URL (https://discord.com/api/webhooks/...)."
    );
    discordWebhookInput.focus();
    return;
  }
  window.localStorage.setItem(DISCORD_WEBHOOK_STORAGE_KEY, raw);
  const shouldShare = shareAfterWebhookSave;
  closeDiscordModal();
  if (shouldShare && currentRoomCode) {
    void postRoomToDiscord(raw);
  }
});

liveAudioAppSelect.addEventListener("change", async () => {
  showAlert(hostLiveError, null);
  updateAudioHint(liveAudioAppSelect, liveAudioAppHint);
  const target = parseAudioTarget(liveAudioAppSelect.value);
  try {
    await hostManager.switchAudioTarget(target);
  } catch (err) {
    showAlert(hostLiveError, err instanceof Error ? err.message : String(err));
  }
});

btnHostMonitor.addEventListener("click", () => {
  const next = !hostManager.isMonitoringLocally();
  hostManager.setMonitorLocally(next);
  btnHostMonitor.textContent = next ? "Stop Test Sound" : "Test Sound";
  btnHostMonitor.classList.toggle("btn-active", next);
});

btnHostMute.addEventListener("click", () => {
  handleToggleStreamAudioMute();
});

btnHostPause.addEventListener("click", () => {
  handleTogglePrivacyPause();
});

btnHostResumeOverlay.addEventListener("click", () => {
  if (isHosting && hostManager.isPaused()) {
    handleTogglePrivacyPause();
  }
});

btnHostHideTray.addEventListener("click", () => {
  if (isTauriRuntime()) {
    void invoke("hide_to_tray").catch(() => {});
  }
});

hostHotkeyWarning.addEventListener("click", () => {
  openSettingsModal();
});

interface StreamAudioSettings {
  volume: number;
  muted: boolean;
  lastNonZeroVolume: number;
}

interface GridTileRecord {
  streamId: string;
  tile: HTMLDivElement;
  video: HTMLVideoElement;
  badge: HTMLSpanElement;
  nameEl: HTMLSpanElement;
  focusBtn: HTMLButtonElement;
  audioWrap: HTMLDivElement;
  muteBtn: HTMLButtonElement;
  volumeSlider: HTMLInputElement;
  pausedOverlay: HTMLDivElement;
  pausedSub: HTMLParagraphElement;
  banner: HTMLDivElement;
  bannerText: HTMLSpanElement;
  unmuteOverlay: HTMLButtonElement;
}

const streamAudioSettings = new Map<string, StreamAudioSettings>();
const gridTileRecords = new Map<string, GridTileRecord>();

function getStreamAudioSettings(streamId: string): StreamAudioSettings {
  let settings = streamAudioSettings.get(streamId);
  if (!settings) {
    settings = { volume: 1, muted: false, lastNonZeroVolume: 1 };
    streamAudioSettings.set(streamId, settings);
  }
  return settings;
}

function resetViewerCopyButtons(): void {
  if (viewerCopyCodeTimer !== null) {
    window.clearTimeout(viewerCopyCodeTimer);
    viewerCopyCodeTimer = null;
  }
  if (viewerCopyLinkTimer !== null) {
    window.clearTimeout(viewerCopyLinkTimer);
    viewerCopyLinkTimer = null;
  }
  btnViewerCopyCode.textContent = "Copy Code";
  btnViewerCopyLink.textContent = "Copy Link";
}

btnViewerCopyCode.addEventListener("click", async () => {
  const code = viewerJoinedCode;
  if (!code) return;
  if (viewerCopyCodeTimer !== null) {
    window.clearTimeout(viewerCopyCodeTimer);
    viewerCopyCodeTimer = null;
  }
  try {
    if (!navigator.clipboard?.writeText) {
      throw new Error("Clipboard unavailable");
    }
    await navigator.clipboard.writeText(code);
    if (!isWatching || viewerJoinedCode !== code) return;
    btnViewerCopyCode.textContent = "Copied!";
  } catch {
    if (!isWatching || viewerJoinedCode !== code) return;
    btnViewerCopyCode.textContent = "Copy Failed";
  }
  if (viewerCopyCodeTimer !== null) {
    window.clearTimeout(viewerCopyCodeTimer);
  }
  viewerCopyCodeTimer = window.setTimeout(() => {
    viewerCopyCodeTimer = null;
    btnViewerCopyCode.textContent = "Copy Code";
  }, 1500);
});

btnViewerCopyLink.addEventListener("click", async () => {
  const code = viewerJoinedCode;
  if (!code) return;
  if (viewerCopyLinkTimer !== null) {
    window.clearTimeout(viewerCopyLinkTimer);
    viewerCopyLinkTimer = null;
  }
  const url = buildJoinUrl(code);
  try {
    if (!navigator.clipboard?.writeText) {
      throw new Error("Clipboard unavailable");
    }
    await navigator.clipboard.writeText(url);
    if (!isWatching || viewerJoinedCode !== code) return;
    btnViewerCopyLink.textContent = "Copied!";
  } catch {
    if (!isWatching || viewerJoinedCode !== code) return;
    btnViewerCopyLink.textContent = "Copy Failed";
  }
  if (viewerCopyLinkTimer !== null) {
    window.clearTimeout(viewerCopyLinkTimer);
  }
  viewerCopyLinkTimer = window.setTimeout(() => {
    viewerCopyLinkTimer = null;
    btnViewerCopyLink.textContent = "Copy Link";
  }, 1500);
});

function openCostreamModal(): void {
  if (!isWatching) return;
  void miniPlayer.exit();
  showAlert(costreamError, null);
  btnCostreamStart.disabled = false;
  btnCostreamStart.textContent = "Pick Screen & Share";
  if (isTauriRuntime()) {
    void refreshAudioApps();
  }
  costreamModal.classList.remove("hidden");
  window.requestAnimationFrame(() => btnCostreamStart.focus());
}

function closeCostreamModal(): void {
  costreamModal.classList.add("hidden");
  showAlert(costreamError, null);
}

btnCostreamCancel.addEventListener("click", () => closeCostreamModal());
costreamModal.addEventListener("click", (e) => {
  if (e.target === costreamModal) {
    closeCostreamModal();
  }
});

costreamForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  showAlert(costreamError, null);
  btnCostreamStart.disabled = true;
  btnCostreamStart.textContent = "Starting...";

  const audioTarget = parseAudioTarget(costreamAudioAppSelect.value);
  try {
    await viewerManager.startSharing({
      preset: costreamPresetSelect.value as QualityPresetId,
      contentHint: costreamHintSelect.value as ContentHintMode,
      audioTarget,
    });
    closeCostreamModal();
  } catch (err) {
    btnCostreamStart.disabled = false;
    btnCostreamStart.textContent = "Pick Screen & Share";
    showAlert(costreamError, err instanceof Error ? err.message : String(err));
  }
});

btnViewerShare.addEventListener("click", () => {
  if (!isWatching) return;
  if (viewerManager.isSharing()) {
    void viewerManager.stopSharing();
  } else {
    openCostreamModal();
  }
});

btnViewerSwitchScreen.addEventListener("click", async () => {
  if (!viewerManager.isSharing()) return;
  btnViewerSwitchScreen.disabled = true;
  btnViewerSwitchScreen.textContent = "Picking...";
  try {
    await viewerManager.switchSharedScreen();
  } catch (err) {
    viewerBannerText.textContent = err instanceof Error ? err.message : String(err);
    viewerBanner.classList.remove("hidden");
  } finally {
    btnViewerSwitchScreen.disabled = false;
    btnViewerSwitchScreen.textContent = "Change Screen";
  }
});

btnViewerSharePause.addEventListener("click", () => {
  handleTogglePrivacyPause();
});

btnViewerResumeOverlay.addEventListener("click", () => {
  if (isWatching && viewerManager.isSharing() && viewerManager.isSharedPaused()) {
    handleTogglePrivacyPause();
  }
});

btnViewerShareMute.addEventListener("click", () => {
  handleToggleStreamAudioMute();
});

function createPauseSvgIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const r1 = document.createElementNS(ns, "rect");
  r1.setAttribute("x", "6");
  r1.setAttribute("y", "4");
  r1.setAttribute("width", "4");
  r1.setAttribute("height", "16");
  r1.setAttribute("rx", "1");
  const r2 = document.createElementNS(ns, "rect");
  r2.setAttribute("x", "14");
  r2.setAttribute("y", "4");
  r2.setAttribute("width", "4");
  r2.setAttribute("height", "16");
  r2.setAttribute("rx", "1");
  svg.appendChild(r1);
  svg.appendChild(r2);
  return svg;
}

function applyTileAudioUi(rec: GridTileRecord): void {
  const settings = getStreamAudioSettings(rec.streamId);
  rec.video.volume = settings.volume;
  rec.video.muted = settings.muted || settings.volume === 0;
  rec.volumeSlider.value = String(settings.volume);
  const muted = rec.video.muted || rec.video.volume === 0;
  rec.muteBtn.textContent = muted ? "Unmute" : "Mute";
  rec.muteBtn.setAttribute("aria-label", muted ? "Unmute stream" : "Mute stream");
  if (!muted) {
    rec.unmuteOverlay.classList.add("hidden");
  }
}

function createGridTileRecord(streamId: string): GridTileRecord {
  const tile = document.createElement("div");
  tile.className = "viewer-grid-tile";
  tile.dataset.streamId = streamId;

  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  video.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    cameFromGrid = true;
    const availableIds = viewerActiveStreams.map((s) => s.streamerId);
    applyViewerLayout(focusStream(viewerLayoutState, streamId, availableIds));
  });

  const top = document.createElement("div");
  top.className = "grid-tile-top";

  const identity = document.createElement("div");
  identity.className = "grid-tile-identity";

  const badge = document.createElement("span");
  badge.className = "grid-tile-badge";
  badge.textContent = "LIVE";

  const nameEl = document.createElement("span");
  nameEl.className = "grid-tile-name";

  identity.appendChild(badge);
  identity.appendChild(nameEl);

  const focusBtn = document.createElement("button");
  focusBtn.type = "button";
  focusBtn.className = "btn btn-secondary btn-sm";
  focusBtn.textContent = "Focus";
  focusBtn.title = "Focus this stream";
  focusBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    cameFromGrid = true;
    const availableIds = viewerActiveStreams.map((s) => s.streamerId);
    applyViewerLayout(focusStream(viewerLayoutState, streamId, availableIds));
  });

  top.appendChild(identity);
  top.appendChild(focusBtn);

  const pausedOverlay = document.createElement("div");
  pausedOverlay.className = "paused-overlay hidden";
  pausedOverlay.setAttribute("role", "status");
  pausedOverlay.setAttribute("aria-live", "polite");

  const pausedCard = document.createElement("div");
  pausedCard.className = "paused-overlay-card";

  const pausedIcon = document.createElement("div");
  pausedIcon.className = "paused-overlay-icon";
  pausedIcon.setAttribute("aria-hidden", "true");
  pausedIcon.appendChild(createPauseSvgIcon());

  const pausedTitle = document.createElement("div");
  pausedTitle.className = "paused-overlay-title";
  pausedTitle.textContent = "Stream Paused";

  const pausedSub = document.createElement("p");
  pausedSub.className = "paused-overlay-sub";
  pausedSub.textContent = "Streamer will be right back.";

  pausedCard.appendChild(pausedIcon);
  pausedCard.appendChild(pausedTitle);
  pausedCard.appendChild(pausedSub);
  pausedOverlay.appendChild(pausedCard);

  const banner = document.createElement("div");
  banner.className = "center-banner hidden";
  const bannerText = document.createElement("span");
  banner.appendChild(bannerText);

  const unmuteOverlay = document.createElement("button");
  unmuteOverlay.type = "button";
  unmuteOverlay.className = "unmute-overlay hidden";
  unmuteOverlay.textContent = "Click to Unmute";

  const controls = document.createElement("div");
  controls.className = "grid-tile-controls";

  const audioWrap = document.createElement("div");
  audioWrap.className = "grid-tile-audio";

  const muteBtn = document.createElement("button");
  muteBtn.type = "button";
  muteBtn.className = "btn btn-ghost btn-sm";
  muteBtn.textContent = "Mute";

  const volumeSlider = document.createElement("input");
  volumeSlider.type = "range";
  volumeSlider.className = "volume-slider";
  volumeSlider.min = "0";
  volumeSlider.max = "1";
  volumeSlider.step = "0.02";
  volumeSlider.value = "1";
  volumeSlider.setAttribute("aria-label", "Stream Volume");

  audioWrap.appendChild(muteBtn);
  audioWrap.appendChild(volumeSlider);
  controls.appendChild(audioWrap);

  tile.appendChild(video);
  tile.appendChild(top);
  tile.appendChild(pausedOverlay);
  tile.appendChild(banner);
  tile.appendChild(unmuteOverlay);
  tile.appendChild(controls);

  const rec: GridTileRecord = {
    streamId,
    tile,
    video,
    badge,
    nameEl,
    focusBtn,
    audioWrap,
    muteBtn,
    volumeSlider,
    pausedOverlay,
    pausedSub,
    banner,
    bannerText,
    unmuteOverlay,
  };

  tile.addEventListener("click", (e) => {
    if (viewerLayoutState.mode !== "grid") return;
    const target = e.target;
    if (target instanceof HTMLElement && target.closest("button, input")) return;
    viewerLayoutState = { ...viewerLayoutState, focusedStreamId: streamId };
    viewerManager.setPrimaryStream(streamId);
    syncGridTilePrimaryState();
    renderViewerStreamsBarUi();
  });

  muteBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const settings = getStreamAudioSettings(streamId);
    if (settings.muted || settings.volume === 0) {
      settings.volume = settings.lastNonZeroVolume > 0 ? settings.lastNonZeroVolume : 1;
      settings.muted = false;
    } else {
      if (settings.volume > 0) {
        settings.lastNonZeroVolume = settings.volume;
      }
      settings.muted = true;
    }
    applyTileAudioUi(rec);
  });

  volumeSlider.addEventListener("input", (e) => {
    e.stopPropagation();
    const raw = Number(volumeSlider.value);
    const vol = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 1;
    const settings = getStreamAudioSettings(streamId);
    if (vol > 0) {
      settings.lastNonZeroVolume = vol;
    }
    settings.volume = vol;
    settings.muted = vol === 0;
    applyTileAudioUi(rec);
  });

  unmuteOverlay.addEventListener("click", (e) => {
    e.stopPropagation();
    const settings = getStreamAudioSettings(streamId);
    const restored =
      settings.volume > 0
        ? settings.volume
        : settings.lastNonZeroVolume > 0
          ? settings.lastNonZeroVolume
          : 1;
    settings.volume = restored;
    settings.lastNonZeroVolume = restored;
    settings.muted = false;
    applyTileAudioUi(rec);
    void rec.video.play().catch(() => {});
  });

  return rec;
}

function syncGridTilePrimaryState(): void {
  for (const [id, rec] of gridTileRecords.entries()) {
    rec.tile.classList.toggle("is-primary", viewerLayoutState.focusedStreamId === id);
  }
}

function updateGridTileState(rec: GridTileRecord): void {
  const isSelf = Boolean(viewerSelfId && rec.streamId === viewerSelfId);
  const info = viewerActiveStreams.find((s) => s.streamerId === rec.streamId);
  const isPaused = isSelf
    ? viewerManager.isSharedPaused()
    : viewerManager.isStreamPaused(rec.streamId);
  const bannerText = isSelf ? null : viewerManager.getStreamBanner(rec.streamId);
  const mediaStream = viewerManager.getStream(rec.streamId);

  rec.tile.classList.toggle("is-primary", viewerLayoutState.focusedStreamId === rec.streamId);
  const displayName = isSelf ? "Your Stream (Preview)" : info?.nickname ?? "Stream";
  rec.nameEl.textContent = displayName;
  rec.nameEl.title = displayName;

  if (isPaused) {
    rec.badge.textContent = "PAUSED";
    rec.badge.classList.add("is-paused");
    rec.badge.classList.remove("is-self");
  } else if (isSelf) {
    rec.badge.textContent = "YOU";
    rec.badge.classList.remove("is-paused");
    rec.badge.classList.add("is-self");
  } else {
    rec.badge.textContent = "LIVE";
    rec.badge.classList.remove("is-paused");
    rec.badge.classList.remove("is-self");
  }

  if (isSelf) {
    rec.audioWrap.classList.add("hidden");
    rec.video.muted = true;
    rec.unmuteOverlay.classList.add("hidden");
  } else {
    rec.audioWrap.classList.remove("hidden");
    applyTileAudioUi(rec);
  }

  if (rec.video.srcObject !== mediaStream) {
    rec.video.srcObject = mediaStream;
    if (mediaStream) {
      if (isSelf) {
        rec.video.muted = true;
        void rec.video.play().catch(() => {});
      } else {
        void rec.video.play().catch((err) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          if (viewerLayoutState.mode !== "grid" || rec.video.srcObject !== mediaStream) return;
          const settings = getStreamAudioSettings(rec.streamId);
          settings.muted = true;
          applyTileAudioUi(rec);
          rec.unmuteOverlay.classList.remove("hidden");
          void rec.video.play().catch(() => {});
        });
      }
    } else {
      rec.unmuteOverlay.classList.add("hidden");
    }
  }

  rec.pausedSub.textContent = isSelf
    ? "Your stream is paused."
    : "Streamer will be right back.";
  rec.pausedOverlay.classList.toggle("hidden", !isPaused);

  if (bannerText) {
    rec.bannerText.textContent = bannerText;
    rec.banner.classList.remove("hidden");
  } else {
    rec.banner.classList.add("hidden");
  }
}

function syncGridTiles(): void {
  const desiredIds = viewerLayoutState.gridStreamIds;
  const desiredSet = new Set(desiredIds);
  const colsMode = getGridColumnsMode(desiredIds.length);
  viewerGrid.classList.toggle("layout-single", colsMode === "single");
  viewerGrid.classList.toggle("layout-split", colsMode === "split");
  viewerGrid.classList.toggle("layout-quad", colsMode === "quad");

  for (const [id, rec] of Array.from(gridTileRecords.entries())) {
    if (!desiredSet.has(id)) {
      rec.video.srcObject = null;
      rec.tile.remove();
      gridTileRecords.delete(id);
    }
  }

  for (let i = 0; i < desiredIds.length; i++) {
    const id = desiredIds[i];
    let rec = gridTileRecords.get(id);
    if (!rec) {
      rec = createGridTileRecord(id);
      gridTileRecords.set(id, rec);
    }
    const currentChild = viewerGrid.children[i];
    if (currentChild !== rec.tile) {
      viewerGrid.insertBefore(rec.tile, currentChild ?? null);
    }
    updateGridTileState(rec);
  }
}

function detachAllGridTiles(removeFromDom: boolean): void {
  for (const rec of gridTileRecords.values()) {
    rec.video.srcObject = null;
    rec.unmuteOverlay.classList.add("hidden");
    if (removeFromDom) {
      rec.tile.remove();
    }
  }
  if (removeFromDom) {
    gridTileRecords.clear();
  }
}

function attachFocusedRemoteStream(
  streamId: string | null,
  stream: MediaStream | null
): void {
  if (!stream) {
    viewerVideo.srcObject = null;
    btnUnmuteOverlay.classList.add("hidden");
    return;
  }
  if (viewerVideo.srcObject !== stream) {
    viewerVideo.srcObject = stream;
  }
  if (streamId) {
    const settings = getStreamAudioSettings(streamId);
    lastNonZeroViewerVolume = settings.lastNonZeroVolume;
    viewerVideo.volume = settings.volume;
    viewerVideo.muted = settings.muted || settings.volume === 0;
  } else {
    const targetVol = Number(viewerVolume.value);
    if (targetVol > 0) {
      lastNonZeroViewerVolume = targetVol;
    }
    viewerVideo.volume = targetVol;
    viewerVideo.muted = targetVol === 0;
  }
  syncViewerAudioUi();
  void viewerVideo.play().catch((err) => {
    if (err instanceof DOMException && err.name === "AbortError") return;
    if (viewerLayoutState.mode !== "focus" || viewerVideo.srcObject !== stream) return;
    // Browser blocked unmuted autoplay — start muted and prompt user with one-click unmute
    if (streamId) {
      const settings = getStreamAudioSettings(streamId);
      settings.muted = true;
    }
    viewerVideo.muted = true;
    syncViewerAudioUi();
    btnUnmuteOverlay.classList.remove("hidden");
    void viewerVideo.play().catch(() => {});
  });
}

function renderViewerStreamsBarUi(): void {
  const streams = viewerActiveStreams;
  const selfId = viewerSelfId;
  const inGrid = viewerLayoutState.mode === "grid";
  const gridSet = new Set(viewerLayoutState.gridStreamIds);
  const gridAvailable = canUseGridView(streams.length);

  btnViewerGridToggle.classList.toggle("hidden", !gridAvailable);
  btnViewerGridToggle.classList.toggle("btn-active", inGrid);
  btnViewerGridToggle.setAttribute("aria-pressed", String(inGrid));
  btnViewerGridToggle.textContent = inGrid
    ? "Focus View"
    : cameFromGrid
      ? "Back to Grid"
      : "Grid View";

  viewerStreamsList.textContent = "";
  if (streams.length === 0) {
    const empty = document.createElement("span");
    empty.className = "muted small";
    empty.textContent = "No active streams";
    viewerStreamsList.appendChild(empty);
  } else {
    const availableIds = streams.map((s) => s.streamerId);
    for (const stream of streams) {
      const isSelf = stream.streamerId === selfId;
      const isActive = viewerLayoutState.focusedStreamId === stream.streamerId;
      const isInGrid = inGrid && gridSet.has(stream.streamerId);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.role = "tab";
      btn.className = `stream-pill${isSelf ? " is-self" : ""}${isInGrid ? " in-grid" : ""}${isActive ? " active" : ""}`;
      btn.setAttribute("aria-selected", String(isActive));
      const dot = document.createElement("span");
      dot.className = "stream-pill-dot";
      btn.appendChild(dot);
      btn.appendChild(
        document.createTextNode(isSelf ? "Your Stream (Preview)" : stream.nickname)
      );
      btn.addEventListener("click", () => {
        cameFromGrid = inGrid;
        applyViewerLayout(focusStream(viewerLayoutState, stream.streamerId, availableIds));
      });
      viewerStreamsList.appendChild(btn);
    }
  }

  const focusedId = viewerLayoutState.focusedStreamId;
  const viewingSelf = Boolean(selfId && focusedId === selfId);
  if (inGrid) {
    viewerRoomBadge.textContent = `Room ${viewerJoinedCode} · Grid (${viewerLayoutState.gridStreamIds.length})`;
    const primaryStream = streams.find((s) => s.streamerId === focusedId);
    miniPlayerLabel.textContent = primaryStream
      ? primaryStream.nickname
      : `Room ${viewerJoinedCode}`;
  } else if (viewingSelf) {
    viewerRoomBadge.textContent = `Room ${viewerJoinedCode} · Your Preview (Muted)`;
    miniPlayerLabel.textContent = "Your Preview";
    miniPlayerAudioBar.classList.add("hidden");
    btnMiniMute.disabled = true;
    miniVolume.disabled = true;
  } else {
    const activeStream = streams.find((s) => s.streamerId === focusedId);
    viewerRoomBadge.textContent = activeStream
      ? `Room ${viewerJoinedCode} · ${activeStream.nickname}`
      : `Room ${viewerJoinedCode}`;
    miniPlayerLabel.textContent = activeStream
      ? activeStream.nickname
      : `Room ${viewerJoinedCode}`;
    miniPlayerAudioBar.classList.remove("hidden");
    btnMiniMute.disabled = false;
    miniVolume.disabled = false;
  }
  syncViewerStagePausedOverlay();
}

function applyViewerLayout(nextState: GridViewState): void {
  const availableIds = viewerActiveStreams.map((s) => s.streamerId);
  const reconciled = reconcileViewerLayout(nextState, availableIds);
  viewerLayoutState = reconciled;

  if (reconciled.mode === "grid") {
    cameFromGrid = false;
  } else if (!canUseGridView(availableIds.length)) {
    cameFromGrid = false;
  }

  const streamIdsToWatch =
    reconciled.mode === "grid"
      ? reconciled.gridStreamIds
      : reconciled.focusedStreamId
        ? [reconciled.focusedStreamId]
        : [];

  // Zero double-audio rule: detach inactive surfaces BEFORE setWatchedStreams()
  if (reconciled.mode === "grid") {
    viewerVideo.srcObject = null;
    viewerLocalPreview.srcObject = null;
  } else {
    detachAllGridTiles(false);
  }

  applyingViewerLayout = true;
  try {
    viewerManager.setWatchedStreams(streamIdsToWatch, reconciled.focusedStreamId);
  } finally {
    applyingViewerLayout = false;
  }

  if (reconciled.mode === "grid") {
    viewerVideo.classList.add("hidden");
    viewerLocalPreview.classList.add("hidden");
    viewerPausedOverlay.classList.add("hidden");
    viewerBanner.classList.add("hidden");
    btnUnmuteOverlay.classList.add("hidden");
    btnViewerMute.classList.add("hidden");
    viewerVolume.classList.add("hidden");

    viewerVideoWrap.classList.add("is-grid-mode");
    viewerGrid.classList.remove("hidden");
    syncGridTiles();
  } else {
    viewerGrid.classList.add("hidden");
    viewerVideoWrap.classList.remove("is-grid-mode");
    btnViewerMute.classList.remove("hidden");
    viewerVolume.classList.remove("hidden");

    const focusedId = reconciled.focusedStreamId;
    const viewingSelf = Boolean(viewerSelfId && focusedId === viewerSelfId);
    if (viewingSelf) {
      viewerVideo.srcObject = null;
      viewerVideo.classList.add("hidden");
      const preview = viewerManager.getStream(viewerSelfId);
      if (viewerLocalPreview.srcObject !== preview) {
        viewerLocalPreview.srcObject = preview;
      }
      viewerLocalPreview.classList.remove("hidden");
      btnUnmuteOverlay.classList.add("hidden");
      viewerBanner.classList.add("hidden");
    } else {
      viewerLocalPreview.srcObject = null;
      viewerLocalPreview.classList.add("hidden");
      viewerVideo.classList.remove("hidden");
      attachFocusedRemoteStream(
        focusedId,
        focusedId ? viewerManager.getStream(focusedId) : null
      );
      viewerRemotePaused = focusedId ? viewerManager.isStreamPaused(focusedId) : false;
      const bannerText = focusedId ? viewerManager.getStreamBanner(focusedId) : null;
      if (bannerText) {
        viewerBannerText.textContent = bannerText;
        viewerBanner.classList.remove("hidden");
      } else if (availableIds.length === 0) {
        viewerBannerText.textContent = "Waiting for someone to share their screen...";
        viewerBanner.classList.remove("hidden");
      } else {
        viewerBanner.classList.add("hidden");
      }
    }
  }

  renderViewerStreamsBarUi();
}

function toggleViewerGridMode(): void {
  if (!isWatching || miniPlayer.isEngaged()) return;
  const availableIds = viewerActiveStreams.map((s) => s.streamerId);
  if (!canUseGridView(availableIds.length)) return;
  if (viewerLayoutState.mode === "grid") {
    cameFromGrid = false;
    applyViewerLayout(
      focusStream(viewerLayoutState, viewerLayoutState.focusedStreamId, availableIds)
    );
  } else {
    cameFromGrid = false;
    applyViewerLayout(enterGridMode(viewerLayoutState, availableIds));
  }
}

btnViewerGridToggle.addEventListener("click", () => {
  toggleViewerGridMode();
});

function syncViewerAudioUi(): void {
  const volStr = String(viewerVideo.volume);
  viewerVolume.value = volStr;
  miniVolume.value = volStr;
  const muted = viewerVideo.muted || viewerVideo.volume === 0;
  const label = muted ? "Unmute" : "Mute";
  btnViewerMute.textContent = label;
  btnMiniMute.textContent = label;
  btnMiniMute.setAttribute("aria-label", muted ? "Unmute stream" : "Mute stream");
  if (!muted) {
    btnUnmuteOverlay.classList.add("hidden");
  }
}

function applyViewerVolume(rawVol: number): void {
  const vol = Number.isFinite(rawVol) ? Math.min(1, Math.max(0, rawVol)) : 1;
  if (vol > 0) {
    lastNonZeroViewerVolume = vol;
  }
  const focusedId = viewerLayoutState.focusedStreamId;
  if (focusedId && focusedId !== viewerSelfId) {
    const settings = getStreamAudioSettings(focusedId);
    if (vol > 0) settings.lastNonZeroVolume = vol;
    settings.volume = vol;
    settings.muted = vol === 0;
  }
  viewerVideo.volume = vol;
  viewerVideo.muted = vol === 0;
  syncViewerAudioUi();
}

function toggleViewerMute(): void {
  const focusedId = viewerLayoutState.focusedStreamId;
  const settings =
    focusedId && focusedId !== viewerSelfId ? getStreamAudioSettings(focusedId) : null;

  if (viewerVideo.muted || viewerVideo.volume === 0) {
    const restored =
      (settings && settings.lastNonZeroVolume > 0
        ? settings.lastNonZeroVolume
        : lastNonZeroViewerVolume > 0
          ? lastNonZeroViewerVolume
          : 1);
    viewerVideo.volume = restored;
    viewerVideo.muted = false;
    if (settings) {
      settings.volume = restored;
      settings.muted = false;
    }
  } else {
    if (viewerVideo.volume > 0) {
      lastNonZeroViewerVolume = viewerVideo.volume;
      if (settings) settings.lastNonZeroVolume = viewerVideo.volume;
    }
    viewerVideo.muted = true;
    if (settings) settings.muted = true;
  }
  syncViewerAudioUi();
}

// Viewer Manager
const viewerManager = new ViewerManager({
  onJoined(code, hostNickname, viewerId) {
    isWatching = true;
    viewerJoinedCode = code;
    viewerSelfId = viewerId;
    viewerActiveStreams = [];
    viewerLayoutState = { mode: "focus", focusedStreamId: null, gridStreamIds: [] };
    cameFromGrid = false;
    returnToGridAfterMiniPlayer = false;
    streamAudioSettings.clear();
    detachAllGridTiles(true);
    resetViewerCopyButtons();
    setTabsLocked(true);
    showAlert(viewerError, null);
    btnUnmuteOverlay.classList.add("hidden");
    viewerGrid.classList.add("hidden");
    viewerVideoWrap.classList.remove("is-grid-mode");
    btnViewerGridToggle.classList.add("hidden");
    btnViewerMute.classList.remove("hidden");
    viewerVolume.classList.remove("hidden");
    viewerLocalPreview.srcObject = null;
    viewerLocalPreview.classList.add("hidden");
    viewerVideo.classList.remove("hidden");
    viewerShareControls.classList.add("hidden");
    btnViewerShare.textContent = "Share My Screen";
    btnViewerShare.classList.remove("btn-danger");
    btnViewerShare.classList.add("btn-primary");
    btnViewerShareMute.textContent = "Mute Shared Audio";
    btnViewerShareMute.classList.remove("btn-active");
    viewerRoomBadge.textContent = `Room ${code} · ${hostNickname}`;
    miniPlayerLabel.textContent = hostNickname || `Room ${code}`;
    miniPlayerAudioBar.classList.remove("hidden");
    btnMiniMute.disabled = false;
    miniVolume.disabled = false;
    syncViewerAudioUi();
    viewerRemotePaused = false;
    viewerJoin.classList.add("hidden");
    viewerStage.classList.remove("hidden");
    syncAllLiveControlsAndTray();
  },

  onStream(stream) {
    if (applyingViewerLayout) return;
    if (viewerLayoutState.mode === "grid") {
      viewerVideo.srcObject = null;
      return;
    }
    attachFocusedRemoteStream(viewerLayoutState.focusedStreamId, stream);
  },

  onStreamMediaChange(streamId, _stream) {
    if (viewerLayoutState.mode !== "grid") return;
    const rec = gridTileRecords.get(streamId);
    if (rec) {
      updateGridTileState(rec);
    }
  },

  onStreamPausedChange(streamId, _paused) {
    if (viewerLayoutState.mode !== "grid") return;
    const rec = gridTileRecords.get(streamId);
    if (rec) {
      updateGridTileState(rec);
    }
  },

  onStreamBannerChange(streamId, _text) {
    if (viewerLayoutState.mode !== "grid") return;
    const rec = gridTileRecords.get(streamId);
    if (rec) {
      updateGridTileState(rec);
    }
  },

  onLocalPreviewChange(stream, sharing) {
    if (viewerLayoutState.mode === "grid") {
      viewerLocalPreview.srcObject = null;
      const selfRec = viewerSelfId ? gridTileRecords.get(viewerSelfId) : undefined;
      if (selfRec) {
        updateGridTileState(selfRec);
      }
    } else {
      viewerLocalPreview.srcObject = stream;
    }
    viewerShareControls.classList.toggle("hidden", !sharing);
    if (sharing) {
      btnViewerShare.textContent = "Stop Sharing";
      btnViewerShare.classList.remove("btn-primary");
      btnViewerShare.classList.add("btn-danger");
    } else {
      btnViewerShare.textContent = "Share My Screen";
      btnViewerShare.classList.remove("btn-danger");
      btnViewerShare.classList.add("btn-primary");
      btnViewerShareMute.textContent = "Mute Shared Audio";
      btnViewerShareMute.classList.remove("btn-active");
    }
    syncAllLiveControlsAndTray();
  },

  onActiveStreamsChange(streams, watchedStreamerId, selfId) {
    viewerActiveStreams = streams;
    viewerSelfId = selfId;
    if (applyingViewerLayout) return;

    const availableIds = streams.map((s) => s.streamerId);
    const seedState: GridViewState =
      viewerLayoutState.focusedStreamId === null && watchedStreamerId
        ? { ...viewerLayoutState, focusedStreamId: watchedStreamerId }
        : viewerLayoutState;
    applyViewerLayout(reconcileViewerLayout(seedState, availableIds));
  },

  onBanner(text) {
    if (applyingViewerLayout) return;
    if (viewerLayoutState.mode === "grid") {
      viewerBanner.classList.add("hidden");
      return;
    }
    if (!text) {
      viewerBanner.classList.add("hidden");
    } else {
      viewerBannerText.textContent = text;
      viewerBanner.classList.remove("hidden");
    }
  },

  onRemotePausedChange(paused) {
    viewerRemotePaused = paused;
    if (applyingViewerLayout) return;
    syncViewerStagePausedOverlay();
  },

  onStats(stats) {
    statRes.textContent = stats.resolution;
    statFps.textContent = stats.fps;
    statBitrate.textContent = stats.bitrate;
    statAudio.textContent = stats.audio;
    statRtt.textContent = stats.rtt;
    statLoss.textContent = stats.packetLoss;
    statCodec.textContent = stats.codec;
    statState.textContent = stats.state;
  },

  onShareError(message) {
    viewerBannerText.textContent = message;
    viewerBanner.classList.remove("hidden");
  },

  onEnded(reason) {
    isWatching = false;
    viewerJoinedCode = "";
    viewerSelfId = "";
    viewerActiveStreams = [];
    viewerLayoutState = { mode: "focus", focusedStreamId: null, gridStreamIds: [] };
    cameFromGrid = false;
    returnToGridAfterMiniPlayer = false;
    viewerRemotePaused = false;
    streamAudioSettings.clear();
    detachAllGridTiles(true);
    resetViewerCopyButtons();
    void miniPlayer.exit();
    closeCostreamModal();
    setTabsLocked(false);

    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    viewerVideo.srcObject = null;
    viewerLocalPreview.srcObject = null;
    viewerGrid.classList.add("hidden");
    viewerVideoWrap.classList.remove("is-grid-mode");
    btnViewerGridToggle.classList.add("hidden");
    btnViewerMute.classList.remove("hidden");
    viewerVolume.classList.remove("hidden");
    viewerLocalPreview.classList.add("hidden");
    viewerVideo.classList.remove("hidden");
    viewerShareControls.classList.add("hidden");
    viewerPausedOverlay.classList.add("hidden");
    btnViewerResumeOverlay.classList.add("hidden");
    btnViewerShare.textContent = "Share My Screen";
    btnViewerShare.classList.remove("btn-danger");
    btnViewerShare.classList.add("btn-primary");
    btnViewerShareMute.textContent = "Mute Shared Audio";
    btnViewerShareMute.classList.remove("btn-active");
    btnUnmuteOverlay.classList.add("hidden");
    viewerStage.classList.add("hidden");
    viewerJoin.classList.remove("hidden");
    btnJoinRoom.disabled = false;
    btnJoinRoom.textContent = "Join Stream";
    syncAllLiveControlsAndTray();

    if (reason) {
      showAlert(viewerError, reason);
    }
  },
});

btnUnmuteOverlay.addEventListener("click", () => {
  const focusedId = viewerLayoutState.focusedStreamId;
  const settings =
    focusedId && focusedId !== viewerSelfId ? getStreamAudioSettings(focusedId) : null;
  const restored =
    Number(viewerVolume.value) > 0
      ? Number(viewerVolume.value)
      : lastNonZeroViewerVolume > 0
        ? lastNonZeroViewerVolume
        : 1;
  lastNonZeroViewerVolume = restored;
  if (settings) {
    settings.volume = restored;
    settings.lastNonZeroVolume = restored;
    settings.muted = false;
  }
  viewerVideo.volume = restored;
  viewerVideo.muted = false;
  syncViewerAudioUi();
  void viewerVideo.play().catch(() => {});
});

// Auto-format room code input as XXXX-XXXX
roomCodeInput.addEventListener("input", () => {
  const cleaned = roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  roomCodeInput.value =
    cleaned.length > 4 ? `${cleaned.slice(0, 4)}-${cleaned.slice(4)}` : cleaned;
});

viewerJoinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentNickname) {
    openNicknameModal(true);
    return;
  }
  showAlert(viewerError, null);

  const code = roomCodeInput.value.trim();
  if (code.length < 8) {
    showAlert(viewerError, "Enter a valid 8-character room code (e.g. ABCD-1234).");
    return;
  }

  btnJoinRoom.disabled = true;
  btnJoinRoom.textContent = "Connecting...";

  try {
    await viewerManager.join(getSignalingUrl(), code, currentNickname);
  } catch (err) {
    btnJoinRoom.disabled = false;
    btnJoinRoom.textContent = "Join Stream";
    showAlert(viewerError, err instanceof Error ? err.message : String(err));
  }
});

btnLeaveRoom.addEventListener("click", () => {
  returnToGridAfterMiniPlayer = false;
  void miniPlayer.exit();
  viewerManager.leave();
});

viewerVolume.addEventListener("input", () => {
  applyViewerVolume(Number(viewerVolume.value));
});

miniVolume.addEventListener("input", () => {
  applyViewerVolume(Number(miniVolume.value));
});

btnViewerMute.addEventListener("click", () => {
  toggleViewerMute();
});

btnMiniMute.addEventListener("click", () => {
  toggleViewerMute();
});

function toggleStats(): void {
  statsHud.classList.toggle("hidden");
}

async function toggleFullscreen(): Promise<void> {
  if (document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {});
  } else {
    await miniPlayer.exit();
    await viewerVideoWrap.requestFullscreen().catch(() => {});
  }
}

function handleViewerSurfaceDblClick(): void {
  if (miniPlayer.isEngaged()) {
    void miniPlayer.exit();
  } else {
    void toggleFullscreen();
  }
}

async function enterMiniPlayerFromViewer(): Promise<void> {
  if (!isWatching || activeMode !== "viewer" || !miniPlayer.isSupported()) return;
  if (miniPlayer.isEngaged()) {
    await miniPlayer.exit();
    return;
  }
  const wasInGrid = viewerLayoutState.mode === "grid";
  if (wasInGrid) {
    returnToGridAfterMiniPlayer = true;
    const availableIds = viewerActiveStreams.map((s) => s.streamerId);
    const targetId =
      viewerLayoutState.focusedStreamId ?? viewerLayoutState.gridStreamIds[0] ?? null;
    applyViewerLayout(focusStream(viewerLayoutState, targetId, availableIds));
  }
  try {
    await miniPlayer.enter();
    if (!miniPlayer.isEngaged() && wasInGrid && returnToGridAfterMiniPlayer) {
      returnToGridAfterMiniPlayer = false;
      const availableIds = viewerActiveStreams.map((s) => s.streamerId);
      if (isWatching && canUseGridView(availableIds.length)) {
        applyViewerLayout(enterGridMode(viewerLayoutState, availableIds));
      }
    }
  } catch {
    if (wasInGrid && returnToGridAfterMiniPlayer) {
      returnToGridAfterMiniPlayer = false;
      const availableIds = viewerActiveStreams.map((s) => s.streamerId);
      if (isWatching && canUseGridView(availableIds.length)) {
        applyViewerLayout(enterGridMode(viewerLayoutState, availableIds));
      }
    }
  }
}

btnToggleStats.addEventListener("click", toggleStats);
btnMiniPlayer.addEventListener("click", () => {
  if (!isWatching || activeMode !== "viewer") return;
  void enterMiniPlayerFromViewer();
});
btnMiniSnap.addEventListener("click", () => {
  void miniPlayer.snapNextCorner();
});
btnMiniRestore.addEventListener("click", () => {
  void miniPlayer.exit();
});
btnFullscreen.addEventListener("click", () => void toggleFullscreen());
viewerVideo.addEventListener("dblclick", handleViewerSurfaceDblClick);
viewerLocalPreview.addEventListener("dblclick", handleViewerSurfaceDblClick);

window.addEventListener("beforeunload", () => {
  miniPlayer.cleanupOnUnload();
});

function isTypingElement(target: EventTarget | null, allowRange: boolean): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    if (allowRange && (target as HTMLInputElement).type === "range") {
      return false;
    }
    return true;
  }
  return false;
}

function syncHostStageOverlays(): void {
  const watchingRemote = Boolean(hostManager.getWatchedStreamerId());
  const selfPaused = isHosting && hostManager.isPaused();
  hostPausedOverlay.classList.toggle("hidden", !selfPaused || watchingRemote);
  hostRemotePausedOverlay.classList.toggle("hidden", !isHosting || !watchingRemote || !hostRemotePaused);
}

function syncViewerStagePausedOverlay(): void {
  if (viewerLayoutState.mode === "grid") {
    viewerPausedOverlay.classList.add("hidden");
    btnViewerResumeOverlay.classList.add("hidden");
    return;
  }

  const viewingSelf =
    isWatching &&
    viewerManager.isSharing() &&
    viewerManager.getWatchedStreamerId() === viewerManager.getSelfId();

  if (viewingSelf) {
    const selfPaused = viewerManager.isSharedPaused();
    viewerPausedSub.textContent =
      "Your stream is paused — video & audio are muted for privacy.";
    viewerPausedOverlay.classList.toggle("hidden", !selfPaused);
    btnViewerResumeOverlay.classList.toggle("hidden", !selfPaused);
  } else {
    viewerPausedSub.textContent = "Host will be right back.";
    viewerPausedOverlay.classList.toggle("hidden", !isWatching || !viewerRemotePaused);
    btnViewerResumeOverlay.classList.add("hidden");
  }
}

function syncTrayState(): void {
  if (!isTauriRuntime()) return;
  let streaming = false;
  let paused = false;
  let audioMuted = false;
  let roomCode: string | null = null;

  if (isHosting) {
    streaming = true;
    paused = hostManager.isPaused();
    audioMuted = hostManager.isAudioMuted();
    roomCode = currentRoomCode || null;
  } else if (isWatching && viewerManager.isSharing()) {
    streaming = true;
    paused = viewerManager.isSharedPaused();
    audioMuted = viewerManager.isSharedAudioMuted();
    roomCode = viewerJoinedCode || null;
  } else if (isWatching) {
    roomCode = viewerJoinedCode || null;
  }

  void invoke("sync_tray_state", {
    trayState: {
      streaming,
      watching: isWatching,
      paused,
      audioMuted,
      roomCode,
      minimizeToTrayOnClose,
    },
  }).catch(() => {});
}

function syncAllLiveControlsAndTray(): void {
  const hostPaused = isHosting && hostManager.isPaused();
  const hostMuted = isHosting && hostManager.isAudioMuted();

  hostPauseLabel.textContent = hostPaused ? "Resume Stream" : "Pause Stream";
  hostPauseHint.textContent = currentHotkeys.togglePause || "Unbound";
  btnHostPause.classList.toggle("btn-warning-active", hostPaused);
  btnHostPause.classList.toggle("btn-secondary", !hostPaused);
  btnHostPause.setAttribute("aria-pressed", String(hostPaused));
  hostLivePill.classList.toggle("is-paused", hostPaused);
  hostLivePillText.textContent = hostPaused ? "PAUSED" : "LIVE";

  btnHostMute.textContent = hostMuted ? "Unmute Audio" : "Mute Audio";
  btnHostMute.classList.toggle("btn-active", hostMuted);

  const coSharing = isWatching && viewerManager.isSharing();
  const coPaused = coSharing && viewerManager.isSharedPaused();
  const coMuted = coSharing && viewerManager.isSharedAudioMuted();

  viewerSharingPill.classList.toggle("is-paused", coPaused);
  viewerSharingPillText.textContent = coPaused ? "PAUSED" : "SHARING";
  btnViewerSharePause.textContent = coPaused ? "Resume" : "Pause";
  btnViewerSharePause.classList.toggle("btn-warning-active", coPaused);
  btnViewerSharePause.classList.toggle("btn-secondary", !coPaused);
  btnViewerSharePause.setAttribute("aria-pressed", String(coPaused));

  btnViewerShareMute.textContent = coMuted ? "Unmute Shared Audio" : "Mute Shared Audio";
  btnViewerShareMute.classList.toggle("btn-active", coMuted);

  syncHostStageOverlays();
  syncViewerStagePausedOverlay();
  if (isWatching && viewerLayoutState.mode === "grid" && viewerSelfId) {
    const selfRec = gridTileRecords.get(viewerSelfId);
    if (selfRec) {
      updateGridTileState(selfRec);
    }
  }
  syncTrayState();
}

function handleTogglePrivacyPause(): void {
  if (isHosting) {
    hostManager.setPaused(!hostManager.isPaused());
    syncAllLiveControlsAndTray();
  } else if (isWatching && viewerManager.isSharing()) {
    viewerManager.setSharedPaused(!viewerManager.isSharedPaused());
    syncAllLiveControlsAndTray();
  }
}

function handleToggleStreamAudioMute(): void {
  if (isHosting) {
    hostManager.setAudioMuted(!hostManager.isAudioMuted());
    syncAllLiveControlsAndTray();
  } else if (isWatching && viewerManager.isSharing()) {
    viewerManager.setSharedAudioMuted(!viewerManager.isSharedAudioMuted());
    syncAllLiveControlsAndTray();
  }
}

function handleStopSharing(): void {
  if (isHosting) {
    void hostManager.stop();
  } else if (isWatching && viewerManager.isSharing()) {
    void viewerManager.stopSharing();
  }
}

function renderHotkeySettingsUi(): void {
  const rows: Array<{
    key: keyof HotkeyBindings;
    btn: HTMLButtonElement;
    statusEl: HTMLElement;
  }> = [
    { key: "togglePause", btn: btnHotkeyPause, statusEl: hotkeyStatusPause },
    { key: "toggleMute", btn: btnHotkeyMute, statusEl: hotkeyStatusMute },
    { key: "stopSharing", btn: btnHotkeyStop, statusEl: hotkeyStatusStop },
  ];

  for (const row of rows) {
    const isRec = recordingHotkeyKey === row.key;
    const binding = currentHotkeys[row.key];
    row.btn.classList.toggle("is-recording", isRec);
    row.btn.textContent = isRec ? "Press keys..." : binding || "Disabled";

    row.statusEl.classList.remove("is-ok", "is-error");
    if (!isTauriRuntime()) {
      row.statusEl.textContent = "Available in the Windows desktop app";
      continue;
    }

    const st = lastHotkeyStatus ? lastHotkeyStatus[row.key] : null;
    if (!binding) {
      row.statusEl.textContent = "Disabled";
    } else if (st && st.registered) {
      row.statusEl.textContent = "Registered globally";
      row.statusEl.classList.add("is-ok");
    } else if (st && st.error) {
      row.statusEl.textContent = st.error;
      row.statusEl.classList.add("is-error");
    } else {
      row.statusEl.textContent = "Pending...";
    }
  }

  hostPauseHint.textContent = currentHotkeys.togglePause || "Unbound";

  const hasCollision = isTauriRuntime() && hasHotkeyCollision(lastHotkeyStatus);
  settingsWarningDot.classList.toggle("hidden", !hasCollision);
  hostHotkeyWarning.classList.toggle("hidden", !hasCollision);
  if (hasCollision) {
    const messages = getCollisionMessages(lastHotkeyStatus);
    const tooltip = messages.join("\n");
    btnOpenSettings.title = `Global Hotkey Conflict:\n${tooltip}`;
    hostHotkeyWarning.title = tooltip;
  } else {
    btnOpenSettings.title = "Global Hotkeys & System Tray Settings";
    hostHotkeyWarning.title = "";
  }
}

async function applyHotkeysToBackend(next: HotkeyBindings): Promise<void> {
  currentHotkeys = { ...next };
  window.localStorage.setItem(HOTKEYS_STORAGE_KEY, JSON.stringify(currentHotkeys));
  showAlert(settingsError, null);

  if (!isTauriRuntime()) {
    renderHotkeySettingsUi();
    return;
  }

  try {
    const status = await invoke<HotkeyStatusMap>("set_hotkeys", {
      bindings: currentHotkeys,
    });
    lastHotkeyStatus = status;
  } catch (err) {
    showAlert(
      settingsError,
      `Could not apply global hotkeys: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  renderHotkeySettingsUi();
}

function openSettingsModal(): void {
  void miniPlayer.exit();
  recordingHotkeyKey = null;
  showAlert(settingsError, null);
  prefMinimizeToTray.checked = minimizeToTrayOnClose;
  renderHotkeySettingsUi();
  settingsModal.classList.remove("hidden");
  window.requestAnimationFrame(() => btnSettingsClose.focus());
}

function closeSettingsModal(): void {
  recordingHotkeyKey = null;
  settingsModal.classList.add("hidden");
  showAlert(settingsError, null);
  renderHotkeySettingsUi();
}

function beginHotkeyRecording(key: keyof HotkeyBindings): void {
  recordingHotkeyKey = recordingHotkeyKey === key ? null : key;
  showAlert(settingsError, null);
  renderHotkeySettingsUi();
}

btnOpenSettings.addEventListener("click", () => openSettingsModal());
btnSettingsClose.addEventListener("click", () => closeSettingsModal());
settingsModal.addEventListener("click", (e) => {
  if (e.target === settingsModal) {
    closeSettingsModal();
  }
});

btnHotkeyPause.addEventListener("click", () => beginHotkeyRecording("togglePause"));
btnHotkeyMute.addEventListener("click", () => beginHotkeyRecording("toggleMute"));
btnHotkeyStop.addEventListener("click", () => beginHotkeyRecording("stopSharing"));

btnHotkeyPauseClear.addEventListener("click", () => {
  recordingHotkeyKey = null;
  void applyHotkeysToBackend({ ...currentHotkeys, togglePause: "" });
});
btnHotkeyMuteClear.addEventListener("click", () => {
  recordingHotkeyKey = null;
  void applyHotkeysToBackend({ ...currentHotkeys, toggleMute: "" });
});
btnHotkeyStopClear.addEventListener("click", () => {
  recordingHotkeyKey = null;
  void applyHotkeysToBackend({ ...currentHotkeys, stopSharing: "" });
});

btnHotkeysReset.addEventListener("click", () => {
  recordingHotkeyKey = null;
  void applyHotkeysToBackend({ ...DEFAULT_HOTKEYS });
});

prefMinimizeToTray.addEventListener("change", () => {
  minimizeToTrayOnClose = prefMinimizeToTray.checked;
  window.localStorage.setItem(
    MINIMIZE_TO_TRAY_STORAGE_KEY,
    minimizeToTrayOnClose ? "1" : "0"
  );
  syncTrayState();
});

renderHotkeySettingsUi();

window.addEventListener("keydown", (e) => {
  if (recordingHotkeyKey !== null) {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      recordingHotkeyKey = null;
      showAlert(settingsError, null);
      renderHotkeySettingsUi();
      return;
    }
    const result = keyboardEventToShortcut(e);
    if (result.ok) {
      const targetKey = recordingHotkeyKey;
      recordingHotkeyKey = null;
      void applyHotkeysToBackend({ ...currentHotkeys, [targetKey]: result.shortcut });
    } else if (!result.ignored) {
      showAlert(settingsError, result.reason);
    }
    return;
  }

  if (!settingsModal.classList.contains("hidden")) {
    if (e.key === "Escape") {
      closeSettingsModal();
    }
    return;
  }
  if (!costreamModal.classList.contains("hidden")) {
    if (e.key === "Escape") {
      closeCostreamModal();
    }
    return;
  }
  if (!banModal.classList.contains("hidden")) {
    if (e.key === "Escape") {
      closeBanModal();
    }
    return;
  }
  if (!discordModal.classList.contains("hidden")) {
    if (e.key === "Escape") {
      closeDiscordModal();
    }
    return;
  }
  if (!whatsNewModal.classList.contains("hidden")) {
    if (e.key === "Escape") {
      closeWhatsNewModal();
    }
    return;
  }
  if (!introModal.classList.contains("hidden")) {
    if (e.key === "Escape") {
      closeIntroModal();
    }
    return;
  }
  if (!nicknameModal.classList.contains("hidden")) {
    if (e.key === "Escape" && !nicknameModalRequired) {
      closeNicknameModal();
    }
    return;
  }
  if (!isWatching || activeMode !== "viewer") return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (miniPlayer.isEngaged()) {
    if (e.key === "Escape" && !isTypingElement(e.target, true)) {
      e.preventDefault();
      void miniPlayer.exit();
      return;
    }
    if (isTypingElement(e.target, false)) return;
    if (e.key === "p" || e.key === "P") {
      e.preventDefault();
      void miniPlayer.toggle();
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      void toggleFullscreen();
    }
    return;
  }

  if (isTypingElement(e.target, false)) return;
  if (e.key === "i" || e.key === "I") {
    toggleStats();
  } else if (e.key === "f" || e.key === "F") {
    void toggleFullscreen();
  } else if (e.key === "g" || e.key === "G") {
    toggleViewerGridMode();
  } else if ((e.key === "p" || e.key === "P") && miniPlayer.isSupported()) {
    e.preventDefault();
    void enterMiniPlayerFromViewer();
  }
});

// Initialize persisted nickname & first-time onboarding
const savedNickname = sanitizeNickname(window.localStorage.getItem(NICKNAME_STORAGE_KEY) ?? "");
const onboardingSeen = window.localStorage.getItem(ONBOARDING_STORAGE_KEY) === "1";
if (savedNickname) {
  setNickname(savedNickname);
  if (!onboardingSeen) {
    openIntroModal();
  }
} else {
  pendingOnboardingAfterNickname = !onboardingSeen;
  openNicknameModal(true);
}

// Non-blocking startup version check against signaling server's /version endpoint
void runStartupVersionCheck();

async function triggerDeepLinkJoin(code: string): Promise<void> {
  if (isHosting || isWatching) return;
  pendingPostUpdateWhatsNewVersion = null;
  closeIntroModal();
  closeWhatsNewModal();
  setMode("viewer");
  roomCodeInput.value = code;
  if (!currentNickname) {
    pendingDeepLinkCode = code;
    openNicknameModal(true);
    return;
  }
  viewerJoinForm.requestSubmit();
}

// Initial app enumeration, deep-link check, tray & global hotkeys (in Tauri desktop runtime)
if (isTauriRuntime()) {
  btnHostHideTray.classList.remove("hidden");
  void refreshAudioApps();
  void applyHotkeysToBackend(currentHotkeys);
  syncTrayState();

  const payloadToHotkeyKey: Record<string, keyof HotkeyBindings> = {
    toggle_pause: "togglePause",
    toggle_mute: "toggleMute",
    stop_sharing: "stopSharing",
  };

  void listen<string>("global-hotkey", (event) => {
    if (recordingHotkeyKey !== null) {
      const matchedKey = payloadToHotkeyKey[event.payload];
      if (!matchedKey) return;
      if (matchedKey === recordingHotkeyKey) {
        recordingHotkeyKey = null;
        showAlert(settingsError, null);
        renderHotkeySettingsUi();
      } else {
        const assigned = currentHotkeys[matchedKey] || "That shortcut";
        showAlert(
          settingsError,
          `${assigned} is already assigned to ${HOTKEY_ACTION_LABELS[matchedKey]}. Clear it first to reassign.`
        );
      }
      return;
    }
    switch (event.payload) {
      case "toggle_pause":
        handleTogglePrivacyPause();
        break;
      case "toggle_mute":
        handleToggleStreamAudioMute();
        break;
      case "stop_sharing":
        handleStopSharing();
        break;
    }
  }).catch(() => {});

  void listen<string>("tray-action", (event) => {
    switch (event.payload) {
      case "toggle_pause":
        handleTogglePrivacyPause();
        break;
      case "toggle_mute":
        handleToggleStreamAudioMute();
        break;
      case "stop_sharing":
        handleStopSharing();
        break;
      case "copy_room_code":
        if (isHosting && currentRoomCode) {
          btnCopyCode.textContent = "Copied!";
          window.setTimeout(() => {
            btnCopyCode.textContent = "Copy";
          }, 1500);
        }
        break;
    }
  }).catch(() => {});

  void invoke<string | null>("take_pending_join_code")
    .then((code) => {
      if (code) {
        void triggerDeepLinkJoin(code);
      }
    })
    .catch(() => {});
} else {
  const hint = document.createElement("option");
  hint.value = "";
  hint.textContent = "(Run in Tauri desktop app for per-app WASAPI audio)";
  hint.disabled = true;
  audioAppSelect.appendChild(hint);
}
