import { useId, useState, type FormEvent, type ReactNode } from "react";
import { accountStatus, addTrackAction, providerName, queueLimit } from "./host";
import { NeteaseBrowser } from "./NeteaseBrowser";
import type { MusicAccount, MusicAction, MusicBinding, MusicQueue, MusicSummary } from "./protocol";

type HostProps = {
  tableName: string;
  library?: boolean;
  netease?: boolean;
  children?: ReactNode;
  summary: MusicSummary;
  busy: boolean;
  expanded: boolean;
  onExpand: (open: boolean) => void;
  queue?: MusicQueue;
  binding?: MusicBinding;
  accounts?: MusicAccount[];
  problem: string;
  reload: () => void;
  command: (action: MusicAction) => Promise<boolean>;
};

function TableBinding({ tableName, binding, accounts, busy, command }: HostProps) {
  const scope = useId();
  if (!binding) return null;
  return (
    <section className="music-host-binding" aria-label="本桌音乐账号">
      <strong>
        「{tableName}」 · {binding.bound ? `已关联${providerName(binding.provider)}` : "未关联账号"}
      </strong>
      <p className="music-host-note" id={scope}>
        仅用于读取你可见的曲目信息，不授予整桌播放权。无需关联也能选择获准的免登录曲目。
      </p>
      {binding.bound ? (
        <button type="button" disabled={busy} onClick={() => void command({ action: "unbind" })}>
          解除本桌关联
        </button>
      ) : (
        accounts?.map(({ provider, status }) => (
          <div key={provider} className="music-host-row">
            <span>
              {providerName(provider)} · {accountStatus[status]}
            </span>
            {status === "connected" && (
              <button
                type="button"
                disabled={busy}
                aria-label={`在本桌使用${providerName(provider)}（${tableName}）`}
                aria-describedby={scope}
                onClick={() => void command({ action: "bind", provider })}
              >
                在本桌使用
              </button>
            )}
          </div>
        ))
      )}
      {!binding.bound && accounts && !accounts.some(({ status }) => status === "connected") && (
        <p className="music-host-note">暂无可关联的账号。本客户端未提供连接入口。</p>
      )}
      <a href="/workspace/profile#music-accounts">个人资料 · 管理音乐账号</a>
    </section>
  );
}

const emptyDraft = { input: "", title: "" };

export function MusicHost(props: HostProps) {
  const { summary, busy, expanded, onExpand, queue, problem, reload, command } = props;
  const [draft, setDraft] = useState(emptyDraft);
  const tracks = queue?.queueVersion === summary.queueVersion ? queue.tracks : undefined;
  const full = tracks && tracks.length >= queueLimit;
  const add = addTrackAction(draft, props.library, props.netease);
  const showAccounts = !props.library && !props.netease;
  const details = showAccounts ? "歌单与账号" : "歌单";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !tracks || full || !add) return;
    if (await command(add)) setDraft((current) => (current === draft ? emptyDraft : current));
  }

  return (
    <section className="music-host" aria-label="主持控制">
      <div className="music-host-row">
        <button
          type="button"
          disabled={busy || !summary.currentId}
          onClick={() => void command({ action: summary.playing ? "pause" : "play" })}
        >
          {summary.playing ? "暂停本桌配乐" : "播放本桌配乐"}
        </button>
        <button
          type="button"
          aria-pressed={summary.loop}
          disabled={busy}
          onClick={() => void command({ action: "loop", loop: !summary.loop })}
        >
          单曲循环<span aria-hidden="true"> · {summary.loop ? "开" : "关"}</span>
        </button>
        <button type="button" aria-expanded={expanded} onClick={() => onExpand(!expanded)}>
          {expanded ? "收起" : "展开"}
          {details}
        </button>
      </div>
      {expanded && props.netease && (
        <NeteaseBrowser
          key={summary.tableId}
          tableId={summary.tableId}
          queueVersion={summary.queueVersion}
          count={tracks?.length}
          busy={busy}
          command={command}
          reload={reload}
        />
      )}
      {props.children}
      {expanded && (
        <>
          {problem ? (
            <div className="music-host-row" role="alert">
              {problem}
              <button type="button" disabled={busy} onClick={reload}>
                重新读取
              </button>
            </div>
          ) : (
            (!tracks || (showAccounts && (!props.binding || !props.accounts))) && (
              <span role="status">正在读取{details}…</span>
            )
          )}
          {tracks && (
            <>
              <form className="music-host-add" onSubmit={submit}>
                {props.netease && <strong>手动添加</strong>}
                <label>
                  {props.library
                    ? props.netease
                      ? "曲库编号、单曲 ID 或链接"
                      : "曲库编号"
                    : "曲目 ID 或受支持的分享链接"}
                  <input
                    autoComplete="off"
                    placeholder={props.library ? "library:10001" : undefined}
                    spellCheck={false}
                    maxLength={500}
                    required
                    value={draft.input}
                    onChange={(event) => setDraft({ ...draft, input: event.target.value })}
                  />
                </label>
                {props.library && (
                  <span className="music-host-note">
                    {props.netease
                      ? "本服曲库使用管理员提供的编号，如 library:10001。网易云单曲可直接填 ID 或链接。"
                      : "请使用管理员提供的编号，如 library:10001。仅支持本服公开曲库。"}
                  </span>
                )}
                <label>
                  曲名（选填）
                  <input
                    autoComplete="off"
                    maxLength={100}
                    value={draft.title}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  />
                </label>
                <div className="music-host-row">
                  <button type="submit" disabled={busy || !add || full}>
                    添加曲目
                  </button>
                  <span className="music-host-note">
                    {tracks.length} / {queueLimit} 首{full && " · 歌单已满，请先移除曲目"}
                  </span>
                </div>
              </form>
              {tracks.length === 0 ? (
                <span className="music-host-note">歌单为空，添加第一首后即可播放。</span>
              ) : (
                <ol className="music-host-tracks" aria-label="本桌歌单">
                  {tracks.map(({ id, title }) => {
                    const current = id === summary.currentId;
                    return (
                      <li key={id} aria-current={current || undefined} className="music-host-row">
                        <span>
                          {current && <strong>当前 · </strong>}
                          {title}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`${current ? "从头开始" : "选择"}：${title}`}
                          onClick={() => void command({ action: "select", trackId: id })}
                        >
                          {current ? "从头开始" : "选择"}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`移除：${title}`}
                          onClick={() => void command({ action: "remove", trackId: id })}
                        >
                          移除
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          )}
          {showAccounts && <TableBinding {...props} />}
        </>
      )}
    </section>
  );
}
