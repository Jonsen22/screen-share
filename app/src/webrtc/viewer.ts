import { AudioBridgeStatus } from "../audio/app-audio";
import { PublisherStartOptions, StreamPublisher } from "./publisher";
import { ActiveStreamInfo, ServerMessage, SignalingClient } from "./signaling";
import { StreamSubscriber, ViewerStats } from "./subscriber";

export type { ViewerStats } from "./subscriber";

export interface ViewerCallbacks {
  onJoined: (code: string, hostNickname: string, viewerId: string) => void;
  onStream: (stream: MediaStream | null) => void;
  onStreamMediaChange?: (streamId: string, stream: MediaStream | null) => void;
  onStreamPausedChange?: (streamId: string, paused: boolean) => void;
  onStreamBannerChange?: (streamId: string, text: string | null) => void;
  onLocalPreviewChange?: (stream: MediaStream | null, sharing: boolean) => void;
  onActiveStreamsChange?: (
    streams: ActiveStreamInfo[],
    watchedStreamerId: string | null,
    selfId: string,
    isSharing: boolean
  ) => void;
  onBanner: (text: string | null) => void;
  onRemotePausedChange?: (paused: boolean) => void;
  onStats: (stats: ViewerStats) => void;
  onEnded: (reason?: string) => void;
  onShareError?: (message: string) => void;
}

export class ViewerManager {
  private signaling = new SignalingClient();
  private subscribers = new Map<string, StreamSubscriber>();
  private streams = new Map<string, MediaStream>();
  private pausedStreams = new Set<string>();
  private streamBanners = new Map<string, string>();
  private primaryStreamId: string | null = null;
  private publisher: StreamPublisher;
  private activeStreams = new Map<string, ActiveStreamInfo>();
  private reconnectTimer: number | null = null;
  private reconnecting = false;
  private signalingUrl = "";
  private roomCode = "";
  private viewerId = "";
  private viewerToken = "";
  private viewerNickname = "Viewer";
  private active = false;
  private sharing = false;
  private viewingSelfPreview = false;
  private callbacks: ViewerCallbacks;

  constructor(callbacks: ViewerCallbacks) {
    this.callbacks = callbacks;

    this.publisher = new StreamPublisher(this.signaling, {
      onStreamChanged: (stream) => {
        if (this.sharing) {
          this.callbacks.onLocalPreviewChange?.(stream, true);
        }
      },
      onUnexpectedTrackEnded: () => {
        if (this.sharing) {
          void this.stopSharing();
        }
      },
      onError: (msg) => this.callbacks.onShareError?.(msg),
    });
  }

  getSelfId(): string {
    return this.viewerId;
  }

  isSharing(): boolean {
    return this.sharing;
  }

  getWatchedStreamerId(): string | null {
    if (this.viewingSelfPreview) return this.viewerId;
    if (this.primaryStreamId && this.subscribers.has(this.primaryStreamId)) {
      return this.primaryStreamId;
    }
    const first = this.subscribers.keys().next();
    return first.done ? null : first.value;
  }

  getWatchedStreamIds(): string[] {
    return Array.from(this.subscribers.keys());
  }

  getStream(streamId: string): MediaStream | null {
    if (streamId === this.viewerId && this.sharing) {
      return this.publisher.getPreviewStream();
    }
    return this.streams.get(streamId) ?? null;
  }

  isStreamPaused(streamId: string): boolean {
    if (streamId === this.viewerId && this.sharing) {
      return this.publisher.isPaused();
    }
    return this.pausedStreams.has(streamId);
  }

  getStreamBanner(streamId: string): string | null {
    return this.streamBanners.get(streamId) ?? null;
  }

  async getStats(streamId?: string): Promise<ViewerStats | null> {
    const targetId =
      streamId ?? (this.viewingSelfPreview ? null : this.primaryStreamId);
    if (!targetId) return null;
    const sub = this.subscribers.get(targetId);
    if (!sub) return null;
    return sub.getStats();
  }

  setPrimaryStream(streamId: string | null): void {
    if (!this.active) return;

    if (streamId === this.viewerId && this.sharing) {
      this.primaryStreamId = this.viewerId;
      this.viewingSelfPreview = true;
    } else if (streamId && this.subscribers.has(streamId)) {
      this.primaryStreamId = streamId;
      this.viewingSelfPreview = false;
    } else if (streamId === null) {
      this.primaryStreamId = null;
      this.viewingSelfPreview = false;
    } else {
      return;
    }

    this.syncPrimaryCallbacks();
    if (!this.viewingSelfPreview && this.primaryStreamId) {
      const targetId = this.primaryStreamId;
      void this.getStats(targetId).then((stats) => {
        if (stats && !this.viewingSelfPreview && this.primaryStreamId === targetId) {
          this.callbacks.onStats(stats);
        }
      });
    }
  }

  private syncPrimaryCallbacks(): void {
    if (this.viewingSelfPreview) {
      this.callbacks.onStream(null);
      this.callbacks.onRemotePausedChange?.(false);
      this.callbacks.onBanner(null);
      return;
    }

    if (this.primaryStreamId && this.subscribers.has(this.primaryStreamId)) {
      this.callbacks.onStream(this.streams.get(this.primaryStreamId) ?? null);
      this.callbacks.onRemotePausedChange?.(
        this.pausedStreams.has(this.primaryStreamId)
      );
      this.callbacks.onBanner(this.streamBanners.get(this.primaryStreamId) ?? null);
      return;
    }

    this.callbacks.onStream(null);
    this.callbacks.onRemotePausedChange?.(false);
  }

  private createSubscriberFor(streamerId: string): StreamSubscriber {
    const sub = new StreamSubscriber(this.signaling, {
      onStream: (stream) => {
        if (this.subscribers.get(streamerId) !== sub) return;
        if (stream) {
          this.streams.set(streamerId, stream);
        } else {
          this.streams.delete(streamerId);
        }
        this.callbacks.onStreamMediaChange?.(streamerId, stream);
        if (!this.viewingSelfPreview && this.primaryStreamId === streamerId) {
          this.callbacks.onStream(stream);
        }
      },
      onBanner: (text) => {
        if (this.subscribers.get(streamerId) !== sub) return;
        if (text) {
          this.streamBanners.set(streamerId, text);
        } else {
          this.streamBanners.delete(streamerId);
        }
        this.callbacks.onStreamBannerChange?.(streamerId, text);
        if (!this.viewingSelfPreview && this.primaryStreamId === streamerId) {
          this.callbacks.onBanner(text);
        }
      },
      onPausedChange: (paused) => {
        if (this.subscribers.get(streamerId) !== sub) return;
        if (paused) {
          this.pausedStreams.add(streamerId);
        } else {
          this.pausedStreams.delete(streamerId);
        }
        this.callbacks.onStreamPausedChange?.(streamerId, paused);
        if (!this.viewingSelfPreview && this.primaryStreamId === streamerId) {
          this.callbacks.onRemotePausedChange?.(paused);
        }
      },
      onStats: (stats) => {
        if (this.subscribers.get(streamerId) !== sub) return;
        if (!this.viewingSelfPreview && this.primaryStreamId === streamerId) {
          this.callbacks.onStats(stats);
        }
      },
    });
    return sub;
  }

  private teardownSubscriber(streamerId: string, notifyServer: boolean): void {
    const sub = this.subscribers.get(streamerId);
    if (!sub) return;
    this.subscribers.delete(streamerId);
    const hadStream = this.streams.delete(streamerId);
    const wasPaused = this.pausedStreams.delete(streamerId);
    const hadBanner = this.streamBanners.delete(streamerId);
    sub.stopWatching(notifyServer);
    if (hadStream) {
      this.callbacks.onStreamMediaChange?.(streamerId, null);
    }
    if (wasPaused) {
      this.callbacks.onStreamPausedChange?.(streamerId, false);
    }
    if (hadBanner) {
      this.callbacks.onStreamBannerChange?.(streamerId, null);
    }
  }

  setWatchedStreams(streamIds: string[], primaryId?: string | null): void {
    if (!this.active) return;

    const desiredRemoteIds: string[] = [];
    const desiredRemoteSet = new Set<string>();
    let selfRequested = false;

    for (const id of streamIds) {
      if (!id) continue;
      if (id === this.viewerId) {
        if (this.sharing) selfRequested = true;
        continue;
      }
      if (!this.activeStreams.has(id) || desiredRemoteSet.has(id)) continue;
      desiredRemoteSet.add(id);
      desiredRemoteIds.push(id);
    }

    let nextPrimaryId: string | null = null;
    let nextViewingSelf = false;
    if (primaryId === this.viewerId && this.sharing) {
      nextPrimaryId = this.viewerId;
      nextViewingSelf = true;
    } else if (primaryId && desiredRemoteSet.has(primaryId)) {
      nextPrimaryId = primaryId;
    } else if (desiredRemoteIds.length > 0) {
      nextPrimaryId = desiredRemoteIds[0];
    } else if (selfRequested) {
      nextPrimaryId = this.viewerId;
      nextViewingSelf = true;
    }

    this.primaryStreamId = nextPrimaryId;
    this.viewingSelfPreview = nextViewingSelf;

    // Stop & remove subscribers no longer in desiredRemoteSet
    for (const existingId of Array.from(this.subscribers.keys())) {
      if (!desiredRemoteSet.has(existingId)) {
        this.teardownSubscriber(existingId, true);
      }
    }

    // Preserve live subscribers; revive failed/closed; add new ones
    for (const streamerId of desiredRemoteIds) {
      const info = this.activeStreams.get(streamerId);
      if (!info) continue;
      const existing = this.subscribers.get(streamerId);
      if (existing) {
        const state = existing.getConnectionState();
        if (state === "failed" || state === "closed" || state === "idle") {
          existing.watch(streamerId, info.nickname);
        }
      } else {
        const sub = this.createSubscriberFor(streamerId);
        this.subscribers.set(streamerId, sub);
        sub.watch(streamerId, info.nickname);
      }
    }

    this.syncPrimaryCallbacks();
    this.emitActiveStreamsChange();
  }

  async join(signalingUrl: string, roomCode: string, nickname: string): Promise<void> {
    if (this.active) return;
    this.signalingUrl = signalingUrl;
    this.viewerNickname = nickname;

    await this.signaling.connect(signalingUrl);

    try {
      const joined = await new Promise<{
        code: string;
        viewerId: string;
        viewerToken: string;
        hostNickname: string;
        activeStreams: ActiveStreamInfo[];
      }>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          unsub();
          reject(new Error("Timed out joining room."));
        }, 8000);

        const unsub = this.signaling.onMessage((msg) => {
          if (msg.type === "joined_room") {
            window.clearTimeout(timer);
            unsub();
            resolve({
              code: msg.code,
              viewerId: msg.viewerId,
              viewerToken: msg.viewerToken || "",
              hostNickname: msg.hostNickname || "Host",
              activeStreams: msg.activeStreams || [
                { streamerId: "host", nickname: msg.hostNickname || "Host" },
              ],
            });
          } else if (msg.type === "error") {
            window.clearTimeout(timer);
            unsub();
            reject(new Error(msg.message));
          }
        });

        this.signaling.send({ type: "join_room", code: roomCode, nickname });
      });

      this.active = true;
      this.roomCode = joined.code;
      this.viewerId = joined.viewerId;
      this.viewerToken = joined.viewerToken;
      this.sharing = false;
      this.viewingSelfPreview = false;
      this.primaryStreamId = null;
      this.publisher.setSelfId(joined.viewerId);

      this.syncActiveStreams(joined.activeStreams);

      this.signaling.onMessage((msg) => this.handleServerMessage(msg));
      this.signaling.onClose(() => {
        if (this.active) {
          this.scheduleSignalingReattach();
        }
      });

      this.callbacks.onJoined(joined.code, joined.hostNickname, joined.viewerId);

      const firstStream = Array.from(this.activeStreams.values()).find(
        (s) => s.streamerId !== this.viewerId
      );
      if (firstStream) {
        this.watchStream(firstStream.streamerId);
      } else {
        this.callbacks.onBanner("Waiting for someone to share their screen...");
        this.emitActiveStreamsChange();
      }
    } catch (err) {
      await this.cleanup();
      throw err;
    }
  }

  private syncActiveStreams(list: ActiveStreamInfo[] | undefined): void {
    this.activeStreams.clear();
    if (list) {
      for (const s of list) {
        this.activeStreams.set(s.streamerId, s);
      }
    }
    if (this.sharing && this.viewerId) {
      this.activeStreams.set(this.viewerId, {
        streamerId: this.viewerId,
        nickname: this.viewerNickname,
      });
    }
  }

  private emitActiveStreamsChange(): void {
    this.callbacks.onActiveStreamsChange?.(
      Array.from(this.activeStreams.values()),
      this.getWatchedStreamerId(),
      this.viewerId,
      this.sharing
    );
  }

  watchStream(streamerId: string): void {
    if (!this.active) return;
    if (streamerId === this.viewerId) {
      if (!this.sharing) return;
      this.setWatchedStreams([streamerId], streamerId);
      return;
    }

    if (!this.activeStreams.has(streamerId)) return;
    this.setWatchedStreams([streamerId], streamerId);
  }

  stopWatching(notifyServer = true): void {
    this.viewingSelfPreview = false;
    this.primaryStreamId = null;
    for (const streamerId of Array.from(this.subscribers.keys())) {
      this.teardownSubscriber(streamerId, notifyServer);
    }
    this.callbacks.onStream(null);
    this.callbacks.onRemotePausedChange?.(false);
    this.emitActiveStreamsChange();
  }

  async startSharing(options: PublisherStartOptions): Promise<MediaStream> {
    if (!this.active) {
      throw new Error("Join a room before sharing your screen.");
    }
    if (this.sharing && this.publisher.getPreviewStream()) {
      return this.publisher.getPreviewStream()!;
    }

    this.publisher.setSelfId(this.viewerId);
    const previewStream = await this.publisher.start(options);
    if (!this.active) {
      await this.publisher.stop();
      throw new Error("Left room before screen sharing started.");
    }
    this.sharing = true;

    try {
      this.signaling.send({ type: "start_stream" });
    } catch {
      // Will re-announce on reattach if socket briefly disconnected
    }

    this.activeStreams.set(this.viewerId, {
      streamerId: this.viewerId,
      nickname: this.viewerNickname,
    });
    this.callbacks.onLocalPreviewChange?.(previewStream, true);
    this.emitActiveStreamsChange();
    return previewStream;
  }

  async stopSharing(): Promise<void> {
    if (!this.sharing) return;
    this.sharing = false;

    try {
      this.signaling.send({ type: "stop_stream" });
    } catch {
      // Ignore if socket already closed
    }

    await this.publisher.stop();
    this.activeStreams.delete(this.viewerId);
    this.callbacks.onLocalPreviewChange?.(null, false);

    if (this.viewingSelfPreview || this.primaryStreamId === this.viewerId) {
      this.viewingSelfPreview = false;
      if (this.primaryStreamId === this.viewerId) {
        this.primaryStreamId = null;
      }
      const firstSub = this.subscribers.keys().next();
      if (!firstSub.done) {
        this.primaryStreamId = firstSub.value;
        this.syncPrimaryCallbacks();
        this.emitActiveStreamsChange();
        return;
      }
      const other = Array.from(this.activeStreams.values()).find(
        (s) => s.streamerId !== this.viewerId
      );
      if (other) {
        this.watchStream(other.streamerId);
        return;
      }
      this.callbacks.onBanner("Waiting for someone to share their screen...");
    }

    this.emitActiveStreamsChange();
  }

  async switchSharedScreen(): Promise<boolean> {
    if (!this.active || !this.sharing) return false;
    return this.publisher.switchScreen();
  }

  setSharedPaused(paused: boolean): void {
    this.publisher.setPaused(paused);
  }

  isSharedPaused(): boolean {
    return this.publisher.isPaused();
  }

  setSharedAudioMuted(muted: boolean): void {
    this.publisher.setAudioMuted(muted);
  }

  isSharedAudioMuted(): boolean {
    return this.publisher.isAudioMuted();
  }

  getSharedAudioStatus(): AudioBridgeStatus {
    return this.publisher.getAudioStatus();
  }

  getSharedAudioLevel(): number {
    return this.publisher.getAudioLevel();
  }

  private scheduleSignalingReattach(delayMs = 3000): void {
    if (!this.active || this.reconnecting) return;
    this.reconnecting = true;

    const attempt = async (currentDelay: number) => {
      if (!this.active) {
        this.reconnecting = false;
        return;
      }
      try {
        await this.signaling.connect(this.signalingUrl, 65000);
        if (!this.active) {
          this.signaling.close();
          this.reconnecting = false;
          return;
        }
        this.signaling.send({
          type: "reattach_viewer",
          code: this.roomCode,
          viewerId: this.viewerId,
          viewerToken: this.viewerToken,
          nickname: this.viewerNickname,
        });
        this.reconnecting = false;
      } catch {
        if (!this.active) {
          this.reconnecting = false;
          return;
        }
        const nextDelay = Math.min(currentDelay * 2, 20_000);
        this.reconnectTimer = window.setTimeout(() => {
          void attempt(nextDelay);
        }, currentDelay);
      }
    };

    this.reconnectTimer = window.setTimeout(() => {
      void attempt(delayMs);
    }, delayMs);
  }

  leave(reason?: string, notifyServer = true): void {
    if (!this.active) return;
    this.active = false;
    if (notifyServer) {
      if (this.sharing) {
        try {
          this.signaling.send({ type: "stop_stream" });
        } catch {
          // Ignore
        }
      }
      try {
        this.signaling.send({ type: "leave_room" });
      } catch {
        // Ignore
      }
    }
    void this.cleanup();
    this.callbacks.onEnded(reason);
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case "reattached": {
        this.syncActiveStreams(msg.activeStreams);
        if (this.sharing) {
          try {
            this.signaling.send({ type: "start_stream" });
          } catch {
            // Ignore
          }
        }
        for (const [streamerId, sub] of Array.from(this.subscribers.entries())) {
          const info = this.activeStreams.get(streamerId);
          if (!info) {
            this.teardownSubscriber(streamerId, false);
            if (this.primaryStreamId === streamerId) {
              this.primaryStreamId = null;
            }
          } else {
            const state = sub.getConnectionState();
            if (state === "new" && !this.streams.has(streamerId)) {
              sub.stopWatching(false);
              sub.watch(streamerId, info.nickname);
            } else if (state === "failed" || state === "closed" || state === "idle") {
              sub.watch(streamerId, info.nickname);
            }
          }
        }
        if (this.subscribers.size === 0 && !this.viewingSelfPreview) {
          this.primaryStreamId = null;
          this.callbacks.onStream(null);
          this.callbacks.onRemotePausedChange?.(false);
          this.callbacks.onBanner(
            this.activeStreams.size > 0
              ? "Stream ended — pick another live stream above."
              : "Waiting for someone to share their screen..."
          );
        } else if (
          !this.viewingSelfPreview &&
          (!this.primaryStreamId || !this.subscribers.has(this.primaryStreamId))
        ) {
          const first = this.subscribers.keys().next();
          this.primaryStreamId = first.done ? null : first.value;
          this.syncPrimaryCallbacks();
        }
        this.emitActiveStreamsChange();
        break;
      }

      case "stream_started":
        this.activeStreams.set(msg.streamerId, {
          streamerId: msg.streamerId,
          nickname: msg.nickname,
        });
        if (
          this.subscribers.size === 0 &&
          !this.viewingSelfPreview &&
          msg.streamerId !== this.viewerId
        ) {
          this.watchStream(msg.streamerId);
        } else {
          this.emitActiveStreamsChange();
        }
        break;

      case "stream_stopped":
        this.activeStreams.delete(msg.streamerId);
        if (this.subscribers.has(msg.streamerId)) {
          this.teardownSubscriber(msg.streamerId, false);
        }
        if (this.primaryStreamId === msg.streamerId) {
          this.primaryStreamId = null;
          this.callbacks.onStream(null);
          this.callbacks.onRemotePausedChange?.(false);
        }
        if (this.subscribers.size === 0 && !this.viewingSelfPreview) {
          this.callbacks.onBanner(
            this.activeStreams.size > 0
              ? "Stream ended — pick another live stream above."
              : "Waiting for someone to share their screen..."
          );
        } else if (!this.viewingSelfPreview && !this.primaryStreamId) {
          const first = this.subscribers.keys().next();
          this.primaryStreamId = first.done ? null : first.value;
          this.syncPrimaryCallbacks();
        }
        this.emitActiveStreamsChange();
        break;

      case "viewer_watching":
        if (this.sharing) {
          void this.publisher.addWatcher(msg.viewerId, msg.nickname || "Viewer");
        }
        break;

      case "viewer_unwatching":
        if (this.sharing) {
          this.publisher.removeWatcher(msg.viewerId);
        }
        break;

      case "signal": {
        const streamId = msg.streamId || "host";
        if (streamId === this.viewerId && this.sharing) {
          void this.publisher.handleSignal(msg.fromId, msg.payload);
        } else {
          const sub = this.subscribers.get(streamId);
          if (sub) {
            void sub.handleSignal(msg.fromId, msg.payload);
          }
        }
        break;
      }

      case "kicked":
        this.leave(msg.reason || "You were removed from the room by the host.", false);
        break;

      case "banned":
        this.leave(msg.reason || "You were banned from this room by the host.", false);
        break;

      case "room_closed":
        this.leave(msg.reason || "Host ended the stream.", false);
        break;

      case "error":
        this.leave(msg.message, false);
        break;
    }
  }

  private async cleanup(): Promise<void> {
    this.reconnecting = false;
    this.sharing = false;
    this.viewingSelfPreview = false;
    this.primaryStreamId = null;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const subs = Array.from(this.subscribers.values());
    this.subscribers.clear();
    this.streams.clear();
    this.pausedStreams.clear();
    this.streamBanners.clear();
    for (const sub of subs) {
      sub.stopWatching(false);
    }

    this.callbacks.onLocalPreviewChange?.(null, false);
    this.signaling.close();
    this.activeStreams.clear();
    this.roomCode = "";
    this.viewerId = "";
    this.viewerToken = "";

    await this.publisher.stop();
  }
}
