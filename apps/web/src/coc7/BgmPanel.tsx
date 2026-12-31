import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Music2, Pause, Play, Plus, Volume2, X } from "lucide-react";
import { ApiError, api, onSessionChange, patch } from "../api";
import { useCompanionActive } from "../mobile/companion/activity";
import { releaseLegacyAudio } from "./musicMode";
import { addTrackAction } from "../platform/music/host";
import { CocError, useCoc } from "./shared";
import { MusicAccountPanel } from "./MusicAccountPanel";
import { useAuth } from "../Auth";
import { canLaunchModule, canReadModuleGmMaterial } from "../platform/permissions";
import { useTableRefresh } from "./tableEvents";

type Track = { id: string; songId: string; title: string };
type MusicState = {
  version: number;
  tracks: Track[];
  currentId: string | null;
  playing: boolean;
  loop: boolean;
  position: number;
  startedAt: string | null;
  serverTime: string;
  provider?: "library" | "api-enhanced" | "netease-public";
  providerConfigured: boolean;
  sourceRevision?: string;
};
export function BgmPanel({
  scenarioId,
  keeper,
  active,
}: {
  scenarioId: string;
  keeper: boolean;
  active: boolean;
}) {
  const { user, meLoaded } = useAuth();
  const companion = useCompanionActive();
  const canManageAccount =
    canLaunchModule(user, meLoaded, "coc7") || canReadModuleGmMaterial(user, "coc7");
  const {
    data: music,
    error: loadError,
    refresh,
  } = useCoc<MusicState>("/scenarios/" + scenarioId + "/music");
  const [input, setInput] = useState(""),
    [title, setTitle] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [audioError, setAudioError] = useState(""),
    [joined, setJoined] = useState(false),
    [volume, setVolume] = useState(0.35),
    [notice, setNotice] = useState(""),
    [sourceRetry, setSourceRetry] = useState(0);
  const audio = useRef<HTMLAudioElement>(null),
    currentSource = useRef(""),
    localPlaying = useRef(false),
    pending = useRef<{ signature: string; body: any } | null>(null),
    clockOffset = useRef(0);
  useTableRefresh(scenarioId, ["music"], () => void refresh(), 4000);
  const track = music?.tracks.find((t) => t.id === music.currentId);
  const library = music?.provider === "library";
  const add = addTrackAction({ input, title }, library);
  async function command(action: string, fields: Record<string, unknown> = {}) {
    if (!music) return;
    setBusy(true);
    setError("");
    const signature = JSON.stringify({ action, ...fields });
    if (pending.current?.signature !== signature)
      pending.current = {
        signature,
        body: {
          version: music.version,
          operationId: crypto.randomUUID(),
          action,
          ...fields,
        },
      };
    try {
      await patch("/coc7/scenarios/" + scenarioId + "/music", pending.current.body);
      pending.current = null;
      if (action === "add") {
        setInput("");
        setTitle("");
      }
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      // A definitive version conflict did not apply this operation. A network
      // failure remains retryable with its original UUID to avoid duplicates.
      if (e instanceof ApiError && e.status === 409) pending.current = null;
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  const {
    serverTime,
    startedAt,
    playing,
    loop,
    position: startPosition,
    version,
    sourceRevision,
  } = music ?? {};
  const trackId = track?.id;
  useEffect(() => {
    if (serverTime) clockOffset.current = new Date(serverTime).getTime() - Date.now();
  }, [serverTime]);
  useEffect(() => {
    if (audio.current) audio.current.volume = volume;
  }, [volume]);
  // This legacy player exposes native controls. Preserve their mute and pause
  // choices, including when the same element loads another source on reconnect.
  const hasPlayer = !!music;
  useLayoutEffect(() => {
    const player = audio.current;
    if (!companion || !hasPlayer || !player) return;
    const muted = player.muted;
    player.muted = true;
    return () => {
      player.muted = muted;
    };
  }, [companion, hasPlayer]);
  // Keep the element for a pause/resume, never across listeners or source generations.
  // React may already have cleared the DOM ref when the effect cleanup runs.
  useEffect(() => {
    const player = audio.current;
    if (!player || !joined || !active || !trackId) return;
    const reset = () => {
      currentSource.current = "";
      localPlaying.current = false;
      releaseLegacyAudio(player);
    };
    const off = onSessionChange(reset);
    return () => {
      off();
      reset();
    };
  }, [joined, active, scenarioId, trackId, sourceRevision, sourceRetry]);
  useEffect(() => {
    const player = audio.current;
    if (!player || startPosition === undefined || loop === undefined) return;
    let live = true;
    player.loop = loop;
    if (!joined || !active || !playing || !trackId) {
      player.pause();
      localPlaying.current = false;
      return;
    }
    const play = () => {
      const elapsed = startedAt
        ? (Date.now() + clockOffset.current - new Date(startedAt).getTime()) / 1000
        : 0;
      const target = Math.max(0, startPosition + elapsed);
      try {
        if (Number.isFinite(player.duration) && player.duration > 0) {
          const position = loop
            ? target % player.duration
            : Math.min(target, Math.max(0, player.duration - 0.1));
          if (Math.abs(player.currentTime - position) > 2) player.currentTime = position;
        }
      } catch {
        /* A source may not yet have metadata. */
      }
      void player
        .play()
        .then(() => {
          if (live) {
            setAudioError("");
            localPlaying.current = true;
          }
        })
        .catch(() => {
          if (live) {
            localPlaying.current = false;
            setAudioError("浏览器尚未允许播放，请点击播放器中的播放按钮。");
          }
        });
    };
    const sourceKey = `${scenarioId}:${trackId}:${sourceRevision ?? "anonymous"}:${sourceRetry}`;
    if (currentSource.current === sourceKey) {
      play();
      return () => {
        live = false;
      };
    }
    player.pause();
    setAudioError("");
    setNotice("正在连接音乐来源…");
    const request = new AbortController();
    const cancel = () => {
      live = false;
      request.abort();
    };
    const off = onSessionChange(cancel);
    api<{ url: string }>("/coc7/scenarios/" + scenarioId + "/music/tracks/" + trackId + "/source", {
      signal: request.signal,
      cache: "no-store",
    })
      .then((source) => {
        if (!live) return;
        currentSource.current = sourceKey;
        player.src = source.url;
        player.load();
        setNotice("");
        play();
      })
      .catch((e) => {
        if (live) {
          currentSource.current = "";
          setNotice("");
          setAudioError(e.message);
        }
      });
    const loaded = () => {
      if (live) play();
    };
    player.addEventListener("loadedmetadata", loaded);
    return () => {
      off();
      cancel();
      player.removeEventListener("loadedmetadata", loaded);
    };
  }, [
    joined,
    active,
    scenarioId,
    trackId,
    playing,
    version,
    sourceRevision,
    loop,
    startedAt,
    startPosition,
    sourceRetry,
  ]);
  function leave() {
    setJoined(false);
    audio.current?.pause();
    setNotice("");
    setAudioError("");
  }
  return (
    <section className="abyss-panel abyss-bgm">
      <small>ATMOSPHERE{music && (library ? " / PUBLIC LIBRARY" : " / NETEASE MUSIC")}</small>
      <h3>
        <Music2 size={18} />
        调查背景音乐
      </h3>
      {music && (
        <>
          <p className="abyss-bgm-current">
            {track?.title || "尚未选择音乐"}
            <span>{active && music.playing ? "正在播放" : "已暂停"}</span>
          </p>
          {keeper && active && canManageAccount && !library && (
            <MusicAccountPanel
              sourceRevision={music.sourceRevision}
              onChanged={() => {
                currentSource.current = "";
                void refresh();
                setSourceRetry((n) => n + 1);
              }}
            />
          )}
          {keeper && active && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (add && !busy) void command("add", { input: add.input, title: add.title });
                }}
              >
                <label>
                  {library ? "曲库编号" : "网易云歌曲链接或 ID"}
                  <input
                    aria-label={library ? "曲库编号" : "BGM歌曲链接或ID"}
                    maxLength={500}
                    required
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      pending.current = null;
                    }}
                    placeholder={library ? "library:10001" : "music.163.com/song?id=…"}
                  />
                </label>
                <label>
                  曲目名称（可选）
                  <input
                    aria-label="BGM曲目名称"
                    maxLength={100}
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      pending.current = null;
                    }}
                    placeholder="留空自动读取"
                  />
                </label>
                <button type="submit" disabled={busy || !add}>
                  <Plus size={14} />
                  加入播放列表
                </button>
              </form>
              <div className="abyss-bgm-controls">
                <button
                  disabled={busy || !track}
                  onClick={() => void command(music.playing ? "pause" : "play")}
                >
                  {music.playing ? <Pause size={15} /> : <Play size={15} />}{" "}
                  {music.playing ? "暂停音乐" : "播放音乐"}
                </button>
                <label className="abyss-check">
                  <input
                    type="checkbox"
                    checked={music.loop}
                    onChange={(e) => void command("loop", { loop: e.target.checked })}
                    disabled={busy}
                  />
                  单曲循环
                </label>
              </div>
            </>
          )}
          {music.tracks.length > 0 && (
            <ol className="abyss-bgm-tracks">
              {music.tracks.map((t) => (
                <li key={t.id} className={t.id === music.currentId ? "current" : ""}>
                  <button
                    disabled={!keeper || !active || busy}
                    onClick={() => void command("select", { trackId: t.id })}
                  >
                    {t.title}
                  </button>
                  {keeper && active && (
                    <button
                      aria-label={"移除BGM " + t.title}
                      disabled={busy}
                      onClick={() => void command("remove", { trackId: t.id })}
                    >
                      <X size={13} />
                    </button>
                  )}
                </li>
              ))}
            </ol>
          )}
          <div className="abyss-bgm-listen">
            {companion ? (
              <span>本机：副屏静音</span>
            ) : !joined ? (
              <button
                disabled={!track || !active}
                onClick={() => {
                  setJoined(true);
                  setAudioError("");
                }}
              >
                <Volume2 size={16} />
                加入聆听
              </button>
            ) : (
              <button onClick={leave}>关闭本机声音</button>
            )}
            <label>
              本机音量
              <input
                type="range"
                aria-label="BGM本机音量"
                disabled={companion}
                min={0}
                max={1}
                step={0.01}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
              />
            </label>
          </div>
          <audio
            ref={audio}
            controls={!companion && joined && active && music.playing}
            preload="none"
            onPlay={() => {
              if (!active || !music.playing) audio.current?.pause();
              else setAudioError("");
            }}
            onError={() => {
              if (joined)
                setAudioError(
                  library
                    ? "该曲目当前无法播放，请重试或联系管理员检查公开音源。"
                    : "该曲目当前无法播放，可重新连接音源，或请守密人检查音乐登录与曲目权限。",
                );
            }}
            onEnded={() => {
              if (!music.loop) setNotice("本首音乐已结束。");
            }}
          />
          {notice && <p className="abyss-muted">{notice}</p>}
          <CocError error={audioError} />
          {!companion && joined && active && music.playing && track && (
            <button
              type="button"
              className="abyss-bgm-retry"
              onClick={() => {
                audio.current?.pause();
                currentSource.current = "";
                setAudioError("");
                setSourceRetry((n) => n + 1);
              }}
            >
              重新连接音源
            </button>
          )}
          <p className="abyss-bgm-provider">
            {library
              ? "音乐来源：管理员配置的公开曲库。加入后本机直连音源，无需绑定音乐账号。"
              : music.providerConfigured
                ? "音乐来源：自部署网易云 API Enhanced。受限歌曲可能无法播放。"
                : "音乐来源：网易云公开外链。受限歌曲可能无法播放。"}
            每位参与者需点击加入聆听；音量仅影响本机。
          </p>
        </>
      )}
      <CocError error={error || loadError} />
    </section>
  );
}
