import { ApiError } from "../../api";
import { musicError, parseMusicSource, retryDelay } from "./protocol";
import type { MusicSource, MusicSummary } from "./protocol";

export type PlayerView = {
  joined: boolean;
  companion: boolean;
  volume: number;
  status: "idle" | "waiting" | "loading" | "playing" | "blocked" | "error" | "ended";
  message: string;
  coordination: boolean;
};
export const initialPlayerView: PlayerView = {
  joined: false,
  companion: false,
  volume: 0.35,
  status: "idle",
  message: "",
  coordination: true,
};

type AudioPort = Pick<
  HTMLAudioElement,
  | "src"
  | "volume"
  | "loop"
  | "preload"
  | "duration"
  | "currentTime"
  | "readyState"
  | "error"
  | "paused"
  | "play"
  | "pause"
  | "load"
  | "removeAttribute"
> &
  EventTarget;
type Channel = Pick<BroadcastChannel, "postMessage" | "onmessage" | "close">;
type Options = {
  userId: string;
  tableId: string;
  module: string;
  source: (trackId: string, signal: AbortSignal) => Promise<MusicSource>;
  changed: (view: PlayerView) => void;
  recheck: () => void;
  revoked: () => void;
  audio?: () => AudioPort;
  channel?: (name: string) => Channel;
  random?: () => number;
};

// Don't keep an unbounded playback grant when a device loses its connection.
const offlineGrace = 60_000;
const maxTimeout = 2_147_483_647;

/** One listener and one offscreen element. Only a user gesture may join or take over. */
export function createMusicPlayer(options: Options) {
  let view = initialPlayerView;
  let audibleVolume = view.volume;
  let disposed = false;
  let channel: Channel | undefined;
  let summary: MusicSummary | undefined;
  let serverOffset = 0;
  let connected = true;
  let offlineUntil = Infinity;
  let request: AbortController | undefined;
  let retried = false;
  let awaitingCheck = false;
  let rateUntil = 0;
  let recovery: ReturnType<typeof setTimeout> | undefined;
  let metadata: ReturnType<typeof setTimeout> | undefined;

  let audio: AudioPort | undefined;
  let detach: (() => void) | undefined;
  let playId = 0;
  let expiresAt = Infinity;
  let localExpiry = Infinity;
  let expiry: ReturnType<typeof setTimeout> | undefined;

  function show(status: PlayerView["status"], message = "", changes?: Partial<PlayerView>) {
    view = { ...view, ...changes, status, message };
    if (!disposed) options.changed(view);
  }

  function volume(value: number) {
    if (disposed || !Number.isFinite(value)) return;
    const level = Math.min(1, Math.max(0, value));
    if (level > 0) audibleVolume = level;
    if (audio) audio.volume = level;
    show(view.status, view.message, { volume: level });
  }

  function cancel() {
    playId++;
    request?.abort();
    request = undefined;
    awaitingCheck = false;
    clearTimeout(metadata);
    clearTimeout(recovery);
    recovery = undefined;
  }

  function release() {
    cancel();
    clearTimeout(expiry);
    if (!audio || !detach) return;
    detach();
    detach = undefined;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }

  function leave(message = "") {
    release();
    if (channel) {
      channel.onmessage = null;
      channel.close();
      channel = undefined;
    }
    show("idle", message, { joined: false });
  }

  function join() {
    if (disposed || view.joined || view.companion) return;
    const name =
      "agencyos.music:" + JSON.stringify([options.module, options.tableId, options.userId]);
    try {
      const tab = options.channel ? options.channel(name) : new window.BroadcastChannel(name);
      channel = tab;
      tab.onmessage = ({ data }) => {
        if (channel === tab && data === "join") leave("另一标签页已接管聆听。");
      };
      tab.postMessage("join");
    } catch {
      channel?.close();
      channel = undefined;
    }
    retried = false;
    show("waiting", "", { joined: true, coordination: !!channel });
    sync();
  }

  function valid() {
    if (!detach) return false;
    clearTimeout(expiry);
    // A slow reply or duplicate summary must never extend a previously issued grant.
    localExpiry = Math.min(localExpiry, expiresAt - serverOffset);
    const deadline = Math.min(localExpiry, offlineUntil);
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      release();
      if (view.status !== "ended") {
        if (deadline === offlineUntil) show("waiting", "离线已停止聆听，等待重新核对本桌。");
        else show("error", "播放许可已过期，请重试。");
      }
      return false;
    }
    if (Number.isFinite(remaining)) expiry = setTimeout(valid, Math.min(remaining, maxTimeout));
    return true;
  }

  function end() {
    playId++;
    audio?.pause();
    show("ended", "本首结束。");
  }

  // Only align at start/resume or when the owner supplies a fresh time anchor. No ticking seek.
  function align() {
    if (!summary?.playing || !audio || !valid()) return false;
    const start = summary.startedAt ? Date.parse(summary.startedAt) : Infinity;
    let position = summary.position + Math.max(0, Date.now() + serverOffset - start) / 1000;
    const duration = audio.duration;
    if (Number.isFinite(duration) && duration > 0) {
      if (summary.loop) position %= duration;
      else if (position >= duration) {
        end();
        return false;
      }
    }
    if (Math.abs(audio.currentTime - position) > 3) {
      try {
        audio.currentTime = position;
      } catch {
        // A non-seekable stream may still play from its current point.
      }
    }
    return true;
  }

  function wait(delay: number, message: string) {
    recovery = setTimeout(
      () => {
        recovery = undefined;
        sync();
      },
      Math.min(delay, maxTimeout),
    );
    show("loading", message);
  }

  function retryLater() {
    retried = true;
    const jitter = 500 + Math.floor((options.random ?? Math.random)() * 1000);
    wait(
      Math.max(rateUntil - Date.now(), 0) + jitter,
      rateUntil > Date.now() ? "请求过于频繁，稍后自动重试。" : "音源暂不可用，稍后自动重试。",
    );
  }

  function failure(error: unknown) {
    release();
    if (error instanceof ApiError) {
      const code = error.code ?? "";
      if (
        error.status === 401 ||
        ["TABLE_MUSIC_SEAT", "TABLE_NOT_FOUND", "TABLE_STATUS", "TABLE_MUSIC_UNSUPPORTED"].includes(
          code,
        )
      ) {
        leave();
        options.revoked();
        return;
      }
      if (["TABLE_MUSIC_STALE", "TABLE_MUSIC_CURRENT", "TABLE_MUSIC_TRACK"].includes(code)) {
        // The server also rejects an in-flight source after an unrelated queue edit.
        awaitingCheck = code === "TABLE_MUSIC_STALE" && !retried;
        show("error", "曲目已变化，请核对本桌后重试。");
        options.recheck();
        return;
      }
      if (
        code === "MUSIC_INVALID_RESPONSE" ||
        (error.status > 0 && error.status < 500 && error.status !== 429 && error.status !== 408)
      ) {
        show("error", musicError(error));
        return;
      }
      if (error.status === 429) rateUntil = Date.now() + retryDelay(error);
    }
    if (!retried && offlineUntil === Infinity) retryLater();
    else {
      show(
        "error",
        error instanceof ApiError ? musicError(error) : "本机无法播放，检查网络后请重试。",
      );
    }
  }

  function waitForMetadata() {
    clearTimeout(metadata);
    metadata = setTimeout(() => failure(new ApiError("", 408)), 15_000);
    show("loading", "等待音源就绪…");
  }

  async function play() {
    // Metadata may arrive while a foreground or reconnect seat check is still pending.
    // Keep the loaded element, but only the confirmed summary can start it again.
    if (offlineUntil !== Infinity) return show("waiting", "等待核对本桌。");
    if (!audio || !align()) return;
    const id = ++playId;
    try {
      // Keep this call synchronous with retry() for browser autoplay policies.
      const playing = audio.play();
      show("loading", "正在播放…");
      await playing;
      if (id === playId && valid()) show("playing");
    } catch (error) {
      if (id !== playId) return;
      if (error instanceof Error && error.name === "NotAllowedError") {
        show("blocked", "浏览器阻止了播放，请点击恢复。");
      } else if (error instanceof Error && error.name === "NotSupportedError") {
        release();
        show("error", "浏览器无法直接播放该音源，请重试。");
      } else failure(error);
    }
  }

  function attach(element: AudioPort, source: MusicSource) {
    const ready = () => {
      if (detach !== remove) return;
      clearTimeout(metadata);
      if (summary?.playing && view.status === "loading") void play();
    };
    const ended = () => {
      if (detach === remove && summary?.playing && !summary.loop) end();
    };
    const failed = () => {
      if (detach !== remove) return;
      if (!summary?.playing || view.status === "ended" || view.status === "blocked") release();
      else if (!element.error || element.error.code === 2) failure(undefined);
      else {
        release();
        show("error", "浏览器无法直接播放该音源，请重试。");
      }
    };
    function remove() {
      element.removeEventListener("loadedmetadata", ready);
      element.removeEventListener("ended", ended);
      element.removeEventListener("error", failed);
    }
    detach = remove;
    element.addEventListener("loadedmetadata", ready, { once: true });
    element.addEventListener("ended", ended);
    element.addEventListener("error", failed);
    element.preload = "metadata";
    element.loop = !!summary?.loop;
    element.volume = view.volume;
    waitForMetadata();
    element.src = source.url;
    element.load();
    valid();
  }

  async function load(trackId: string) {
    const controller = new AbortController();
    request = controller;
    show("loading", "正在获取音源…");
    try {
      const result = await options.source(trackId, controller.signal);
      if (request !== controller) return;
      request = undefined;
      const source = parseMusicSource(result);
      if (!source) return show("error", "未取得有效的完整播放许可。");
      if (source.sourceRevision !== summary?.sourceRevision) {
        failure(new ApiError("", 409, "TABLE_MUSIC_STALE"));
        return;
      }
      expiresAt = source.expiresAt ? Date.parse(source.expiresAt) : Infinity;
      localExpiry = expiresAt - serverOffset;
      if (localExpiry <= Date.now()) return show("error", "播放许可已过期，请重试。");
      audio ??= options.audio ? options.audio() : new Audio();
      attach(audio, source);
    } catch (error) {
      if (!controller.signal.aborted) failure(error);
    }
  }

  function sync(calibrate = false) {
    if (!view.joined || disposed || view.companion) return;
    if (!summary?.playing || !summary.currentId) {
      cancel();
      audio?.pause();
      if (view.status !== "error" && view.status !== "blocked") {
        show("waiting", summary?.currentId ? "本桌已暂停。" : "等待本桌播放。");
      }
      return;
    }
    if (
      request ||
      recovery ||
      view.status === "error" ||
      view.status === "blocked" ||
      view.status === "ended"
    )
      return;
    if (audio && detach) {
      if (view.status === "loading") return;
      if (audio.readyState < 1) waitForMetadata();
      else if (audio.paused || view.status !== "playing") void play();
      else if (calibrate) align();
      return;
    }
    if (offlineUntil !== Infinity) return show("waiting", "正在等待重新连接本桌。");
    if (rateUntil > Date.now()) return wait(rateUntil - Date.now(), "请求过于频繁，稍后重试。");
    void load(summary.currentId);
  }

  function update(next: MusicSummary) {
    const prev = summary;
    if (
      disposed ||
      next.module !== options.module ||
      next.tableId !== options.tableId ||
      (prev && next.version < prev.version)
    )
      return;
    const serverTime = Date.parse(next.serverTime);
    if (prev?.version === next.version && serverTime < Date.parse(prev.serverTime)) return;
    const switched =
      next.currentId !== prev?.currentId || next.sourceRevision !== prev?.sourceRevision;
    const resumed = connected && offlineUntil !== Infinity;
    if (resumed) {
      if (offlineUntil <= Date.now()) valid();
      offlineUntil = Infinity;
    }
    const reanchored = prev?.version === next.version && prev.serverTime !== next.serverTime;
    const restart = next.position === 0 && next.startedAt !== prev?.startedAt;
    summary = next;
    if (!prev || serverTime > Date.parse(prev.serverTime)) serverOffset = serverTime - Date.now();
    if (!view.joined) return;
    if (switched) {
      release();
      retried = false;
      show("waiting");
    } else if (awaitingCheck && next.playing && offlineUntil === Infinity) {
      awaitingCheck = false;
      retryLater();
      return;
    } else if (audio && detach) {
      if (!valid()) return;
      audio.loop = next.loop;
    }
    if (view.status === "ended" && (next.loop || restart)) show("waiting");
    sync(resumed || reanchored || restart || next.loop !== prev?.loop);
  }

  return {
    update,
    join,
    leave: () => leave(),
    companion(active: boolean) {
      if (disposed || active === view.companion) return;
      // Suspend only this element. Keep the opt-in and channel: joining again would
      // take playback away from a tab that took over while this screen was quiet.
      if (active) release();
      if (view.status === "playing" || view.status === "loading") {
        show("waiting", "", { companion: active });
      } else show(view.status, view.message, { companion: active });
      if (!active) sync();
    },
    retry() {
      if (
        disposed ||
        view.companion ||
        !view.joined ||
        !summary?.playing ||
        (view.status !== "error" && view.status !== "blocked")
      )
        return;
      retried = false;
      awaitingCheck = false;
      show("waiting");
      sync();
    },
    volume,
    toggleMute() {
      volume(view.volume > 0 ? 0 : audibleVolume);
    },
    online(value: boolean) {
      if (disposed || connected === value) return;
      connected = value;
      // Going online is not authorization: wait for update() after the owner's seat check.
      if (connected) return;
      offlineUntil = Math.min(offlineUntil, Date.now() + offlineGrace);
      if (detach) valid();
      else if (view.joined && (request || recovery)) {
        cancel();
        show("waiting", "正在等待重新连接本桌。");
      }
    },
    dispose() {
      disposed = true;
      leave();
      audio = undefined;
      summary = undefined;
    },
  };
}
