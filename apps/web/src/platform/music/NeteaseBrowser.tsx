import { useEffect, useRef, useState, type FormEvent } from "react";
import { queueLimit } from "./host";
import {
  browseNetease,
  musicError,
  retryDelay,
  type MusicAction,
  type NeteaseResult,
} from "./protocol";

const modes = {
  search: { name: "关键词搜索", label: "歌曲或歌手", submit: "搜索", limit: 100 },
  song: { name: "单曲", label: "单曲链接或 ID", submit: "预览单曲", limit: 500 },
  playlist: { name: "公开歌单", label: "公开歌单链接或 ID", submit: "预览歌单", limit: 500 },
};
type Kind = keyof typeof modes;
type Props = {
  tableId: string;
  queueVersion: number;
  count?: number;
  busy: boolean;
  command: (action: MusicAction) => Promise<boolean>;
  reload: () => void;
};

function duration(seconds: number | null) {
  if (seconds === null) return "时长未知";
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

export function NeteaseBrowser({ tableId, queueVersion, count, busy, command, reload }: Props) {
  const [kind, setKind] = useState<Kind>("search");
  const [input, setInput] = useState("");
  const [result, setResult] = useState<NeteaseResult>();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState("");
  const [loading, setLoading] = useState(false);
  const [cooling, setCooling] = useState(false);
  const request = useRef<AbortController | null>(null);
  const cooldown = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      request.current?.abort();
      clearTimeout(cooldown.current);
    },
    [],
  );

  const mode = modes[kind];
  const available = count === undefined ? 0 : Math.max(0, queueLimit - count);
  // Queue IDs are private to this table. Only use catalogue membership from the same snapshot.
  const stale = result && result.queueVersion !== queueVersion;
  const tracks = result && !stale ? result.tracks : [];
  const candidates = tracks.filter((track) => !track.inQueue).map((track) => track.id);
  const ids = candidates.filter((id) => chosen.has(id));
  const blocked = busy || count === undefined;

  function clearPreview() {
    request.current?.abort();
    request.current = null;
    setLoading(false);
    setResult(undefined);
    setChosen(new Set());
    setProblem("");
  }

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = input.trim();
    if (!query || blocked || request.current || cooling || document.hidden) return;
    clearPreview();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const value = await browseNetease(tableId, { kind, input: query }, controller.signal);
      if (controller.signal.aborted) return;
      const unique = new Map<string, NeteaseResult["tracks"][number]>();
      for (const track of value.tracks) {
        if (!unique.has(track.id) || track.inQueue) unique.set(track.id, track);
      }
      setResult({ ...value, tracks: [...unique.values()] });
      if (value.queueVersion > queueVersion) reload();
    } catch (error) {
      if (controller.signal.aborted) return;
      setProblem(musicError(error));
      const delay = retryDelay(error);
      if (delay > 0) {
        setCooling(true);
        cooldown.current = setTimeout(() => setCooling(false), delay);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  function toggle(id: string) {
    if (blocked || stale) return;
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else if (next.size < available) next.add(id);
    setChosen(next);
  }

  function selectAvailable() {
    const next = new Set(ids);
    for (const id of candidates) {
      if (next.size >= available) break;
      next.add(id);
    }
    setChosen(next);
  }

  async function add() {
    if (blocked || !ids.length || ids.length > available || document.hidden) return;
    // A rejected command keeps the selection; an uncertain receipt is retried by the desk.
    if (await command({ action: "import", ids })) {
      setResult((current) => (current === result ? undefined : current));
    }
  }

  return (
    <section className="music-netease" aria-label="网易云音乐">
      <strong>网易云音乐</strong>
      <p className="music-host-note">匿名直连，受限曲目可能无法播放。</p>
      <div className="music-netease-modes" role="group" aria-label="查找方式">
        {(["search", "song", "playlist"] as const).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === kind}
            onClick={() => {
              if (key === kind) return;
              clearPreview();
              setKind(key);
              setInput("");
            }}
          >
            {modes[key].name}
          </button>
        ))}
      </div>
      <form onSubmit={preview}>
        <label>
          {mode.label}
          <input
            autoComplete="off"
            spellCheck={false}
            maxLength={mode.limit}
            value={input}
            onChange={(event) => {
              clearPreview();
              setInput(event.target.value);
            }}
          />
        </label>
        <button type="submit" disabled={blocked || cooling || loading || !input.trim()}>
          {mode.submit}
        </button>
      </form>
      {loading && <span role="status">正在查询网易云音乐…</span>}
      {problem && <span role="alert">{problem}</span>}
      {cooling && <span role="status">请稍候，查询按钮将自动恢复。</span>}
      {stale && <span role="status">本桌歌单已变化，请重新{mode.submit}后再添加。</span>}
      {result && !stale && (
        <>
          <p role="status" className="music-host-note">
            {result.name && <strong>{result.name} · </strong>}
            {tracks.length
              ? `预览 ${tracks.length} 首`
              : "未找到曲目，请更换关键词或检查链接与 ID。"}
            {result.truncated && " · 仅显示部分结果"}
            {tracks.length > candidates.length &&
              ` · ${tracks.length - candidates.length} 首已在歌单`}
          </p>
          {tracks.length > 0 && (
            <>
              <ul className="music-netease-results" aria-label="曲目预览">
                {tracks.map(({ id, title, artist, album, duration: seconds, inQueue }) => (
                  <li key={id}>
                    <label>
                      <input
                        type="checkbox"
                        aria-label={`勾选：${title}`}
                        checked={chosen.has(id)}
                        disabled={
                          blocked || inQueue || (!chosen.has(id) && ids.length >= available)
                        }
                        onChange={() => toggle(id)}
                      />
                      <span>
                        <strong>{title}</strong>
                        <span className="music-host-note">
                          {artist || "未知歌手"} · {album || "未知专辑"} · {duration(seconds)}
                        </span>
                        {inQueue && <span className="music-host-note">已在歌单</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="music-host-row">
                <button
                  type="button"
                  disabled={blocked || ids.length >= Math.min(available, candidates.length)}
                  onClick={selectAvailable}
                >
                  全选可添加
                </button>
                <button
                  type="button"
                  disabled={busy || !ids.length}
                  onClick={() => setChosen(new Set())}
                >
                  清空选择
                </button>
              </div>
              {count !== undefined && (
                <p className="music-host-note" role="status">
                  已选 {ids.length} 首 · 本桌 {count} / {queueLimit} 首
                  {!available
                    ? " · 歌单已满，请先移除曲目"
                    : candidates.length > available && ` · 最多可选 ${available} 首`}
                </p>
              )}
              <button
                type="button"
                disabled={blocked || !ids.length || ids.length > available}
                onClick={() => void add()}
              >
                添加所选（{ids.length}）
              </button>
            </>
          )}
        </>
      )}
    </section>
  );
}
