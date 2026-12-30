import { useEffect, useState } from "react";
import { Music2, Volume2 } from "lucide-react";
import { MusicHost } from "./MusicHost";
import { initialMusic, startMusicSession, type MusicSeat, type MusicView } from "./session";

type Session = ReturnType<typeof startMusicSession>;
type Props = MusicSeat & { tableName: string; sessionGen: number; netease?: boolean };

/** Key the whole subtree, including host input, before a new seat can render. */
export function MusicPanel(props: Props) {
  const { tableId, module, userId, sessionGen, host, active, library, netease } = props;
  return (
    <SeatPanel
      key={JSON.stringify([tableId, module, userId, sessionGen, host, active, library, netease])}
      {...props}
    />
  );
}

function SeatPanel({
  tableId,
  module,
  userId,
  host,
  active,
  channel,
  tableName,
  library,
  netease,
}: Props) {
  const [view, setView] = useState(initialMusic);
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    const room = startMusicSession({
      tableId,
      module,
      userId,
      host,
      active,
      // Both public catalogues skip the legacy account and binding reads.
      library: library || netease,
      channel,
      online: navigator.onLine !== false,
      changed: setView,
    });
    setSession(room);
    const network = () => room.network(navigator.onLine !== false);
    const foreground = () => {
      if (!document.hidden) room.foreground();
    };
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    document.addEventListener("visibilitychange", foreground);
    return () => {
      room.dispose();
      window.removeEventListener("online", network);
      window.removeEventListener("offline", network);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [tableId, module, userId, host, active, library, netease, channel]);
  if (view.revoked) return null;
  return (
    <MusicControls
      tableName={tableName}
      library={library}
      netease={netease}
      host={host}
      active={active}
      view={view}
      session={session}
    />
  );
}

export function MusicControls({
  view,
  session,
  tableName,
  host,
  active,
  library,
  netease,
}: {
  view: MusicView;
  session: Session | null;
  tableName: string;
  host: boolean;
  active: boolean;
  library?: boolean;
  netease?: boolean;
}) {
  const { summary, desk, player, online, joining, problem } = view;
  return (
    <section className="table-music music-player" aria-label="桌内配乐">
      <h3>
        <Music2 size={18} aria-hidden="true" />
        桌内配乐
      </h3>
      {!online && <p role="status">当前离线，回网后自动核对本桌状态。</p>}
      {problem && (
        <div role="alert">
          {problem}{" "}
          <button type="button" disabled={!online} onClick={() => void session?.check()}>
            重新核对
          </button>
        </div>
      )}
      {!summary && !problem && online && <p role="status">正在读取配乐…</p>}
      {summary && (
        <>
          <div className="music-current" aria-live="polite">
            <span>
              {!active
                ? "已结束"
                : summary.playing
                  ? "本桌播放中"
                  : summary.currentId
                    ? "本桌已暂停"
                    : "暂无曲目"}
            </span>
            {summary.currentId && <strong>{summary.title || "未命名曲目"}</strong>}
          </div>
          {active && host && (
            <MusicHost
              tableName={tableName}
              library={library}
              netease={netease}
              summary={summary}
              busy={!online || desk.busy || desk.retry}
              expanded={desk.expanded}
              onExpand={(open) => void session?.desk?.expand(open)}
              reload={() => void session?.desk?.expand(true)}
              accounts={desk.accounts}
              binding={desk.binding}
              queue={desk.queue}
              problem={desk.problem}
              command={(action) => session?.desk?.send(action) ?? Promise.resolve(false)}
            >
              {desk.feedback && <p role={desk.failed ? "alert" : "status"}>{desk.feedback}</p>}
              {desk.retry && (
                <div className="music-host-row">
                  <span>结果尚未确认，按原请求重试不会重复执行。</span>
                  <button
                    type="button"
                    disabled={!online || desk.busy}
                    onClick={() => void session?.desk?.send()}
                  >
                    按原请求重试
                  </button>
                  <button type="button" onClick={() => session?.desk?.dismiss()}>
                    不再重试，重新核对
                  </button>
                </div>
              )}
            </MusicHost>
          )}
          {active && (
            <div className="music-local">
              {player.joined ? (
                <>
                  <label>
                    本机音量 · {Math.round(player.volume * 100)}%
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={player.volume}
                      aria-label="本机音量"
                      onChange={(e) => session?.player?.volume(e.target.valueAsNumber)}
                    />
                  </label>
                  <button type="button" onClick={() => session?.player?.leave()}>
                    退出聆听
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={joining || !online || !summary.currentId}
                  onClick={() => void session?.join()}
                >
                  <Volume2 size={16} aria-hidden="true" />
                  {joining ? "正在核对…" : "加入聆听"}
                </button>
              )}
              {player.message && (
                <p role={player.status === "error" ? "alert" : "status"}>本机：{player.message}</p>
              )}
              {player.joined && !player.coordination && (
                <p>无法协调其他标签页，请手动关闭其他页面的声音。</p>
              )}
              {player.joined &&
                summary.playing &&
                (player.status === "error" || player.status === "blocked") && (
                  <button type="button" disabled={!online} onClick={() => session?.player?.retry()}>
                    {player.status === "blocked" ? "点击恢复播放" : "重试本机播放"}
                  </button>
                )}
              <small>
                {netease
                  ? "加入后，本机将直连音源。网易云音乐使用匿名访问，受限曲目可能无法播放。"
                  : library
                    ? "加入后，本机将直接连接管理员配置的公开音源，无需绑定音乐账号。"
                    : "仅在加入后连接外部音源。能否收听取决于你的播放许可。"}
              </small>
            </div>
          )}
        </>
      )}
    </section>
  );
}
