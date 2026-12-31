import { useEffect, useLayoutEffect, useState } from "react";
import { Music2, Volume2, VolumeX } from "lucide-react";
import { useCompanionActive } from "../../mobile/companion/activity";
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
  const companion = useCompanionActive();
  useLayoutEffect(() => {
    session?.player?.companion(companion);
  }, [session, companion]);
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
    // Android and the back/forward cache can report several lifecycle events for one return.
    let suspended = document.hidden;
    const background = () => {
      suspended = true;
    };
    const foreground = () => {
      if (document.hidden || !suspended) return;
      suspended = false;
      network();
      room.foreground();
    };
    const visibility = () => (document.hidden ? background() : foreground());
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    window.addEventListener("pagehide", background);
    window.addEventListener("pageshow", foreground);
    document.addEventListener("visibilitychange", visibility);
    document.addEventListener("freeze", background);
    document.addEventListener("resume", foreground);
    return () => {
      room.dispose();
      window.removeEventListener("online", network);
      window.removeEventListener("offline", network);
      window.removeEventListener("pagehide", background);
      window.removeEventListener("pageshow", foreground);
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("freeze", background);
      document.removeEventListener("resume", foreground);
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

function tableStatus({ online, verifying, summary, problem }: MusicView, active: boolean) {
  if (!active) return "已结束";
  if (!online || (verifying && problem)) return "本桌状态待核对";
  if (verifying) return "正在同步本桌…";
  if (summary?.playing) return "本桌播放中";
  return summary?.currentId ? "本桌已暂停" : "暂无曲目";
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
  const { summary, desk, player, online, joining, problem, verifying } = view;
  const percent = Math.round(player.volume * 100);
  const localState = joining
    ? "正在加入"
    : !player.joined
      ? "未加入"
      : player.volume === 0
        ? "已加入 · 静音"
        : player.status === "playing" && online && !verifying
          ? "正在聆听"
          : "已加入";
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
          <div className="music-mini">
            <div className="music-current" aria-live="polite">
              {summary.currentId && <strong>{summary.title || "未命名曲目"}</strong>}
              <span>{tableStatus(view, active)}</span>
              {active && <span>本机：{player.companion ? "副屏静音" : localState}</span>}
            </div>
            {active &&
              !player.companion &&
              (player.joined ? (
                <button type="button" onClick={() => session?.player?.leave()}>
                  退出聆听
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!session || joining || verifying || !online || !summary.currentId}
                  onClick={() => void session?.join()}
                >
                  {joining ? "正在核对…" : "加入聆听"}
                </button>
              ))}
            {active && !player.companion && player.joined && (
              <div className="music-volume">
                <button
                  type="button"
                  aria-label={player.volume ? "本机静音" : "恢复本机音量"}
                  onClick={() => session?.player?.toggleMute()}
                >
                  {player.volume ? (
                    <Volume2 size={18} aria-hidden="true" />
                  ) : (
                    <VolumeX size={18} aria-hidden="true" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={player.volume}
                  aria-label="本机音量"
                  aria-valuetext={`${percent}%`}
                  onChange={(e) => session?.player?.volume(e.target.valueAsNumber)}
                />
                <span aria-hidden="true">{percent}%</span>
              </div>
            )}
          </div>
          {active && !player.companion && (
            <div className="music-local">
              {player.message && (
                <p role={player.status === "error" ? "alert" : "status"}>本机：{player.message}</p>
              )}
              {player.joined && !player.coordination && (
                <p>无法协调其他标签页，请手动关闭其他页面的声音。</p>
              )}
              {player.joined &&
                summary.playing &&
                (player.status === "error" || player.status === "blocked") && (
                  <button
                    type="button"
                    disabled={!online || verifying}
                    onClick={() => session?.player?.retry()}
                  >
                    {player.status === "blocked" ? "点击恢复播放" : "重试本机播放"}
                  </button>
                )}
              {!player.joined && (
                <small>
                  {netease
                    ? "加入后，本机将直连音源。网易云音乐使用匿名访问，受限曲目可能无法播放。"
                    : library
                      ? "加入后，本机将直接连接管理员配置的公开音源，无需绑定音乐账号。"
                      : "仅在加入后连接外部音源。能否收听取决于你的播放许可。"}
                </small>
              )}
            </div>
          )}
          {active && host && (
            <MusicHost
              tableName={tableName}
              library={library}
              netease={netease}
              summary={summary}
              busy={!online || verifying || desk.busy || desk.retry}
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
        </>
      )}
    </section>
  );
}
