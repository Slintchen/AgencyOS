import { useEffect, useState } from "react";
import { onSessionChange } from "../../api";
import {
  accountRequests,
  accountStatus,
  providerName,
  removalLabel,
  type AccountView,
} from "./host";
import type { MusicAccount } from "./protocol";

export function MusicAccountList({
  accounts,
  remove,
}: {
  accounts: MusicAccount[];
  remove: (account: MusicAccount) => void;
}) {
  const [confirm, setConfirm] = useState("");
  if (!accounts.length) return <p className="music-host-note">未配置音乐账号服务。</p>;
  return (
    <ul className="music-accounts-list">
      {accounts.map((account) => {
        const { provider, status, tableIds } = account;
        const label = removalLabel(account);
        const name = providerName(provider);
        return (
          <li key={provider}>
            <div className="music-host-row">
              <strong>{name}</strong>
              <span>{accountStatus[status]}</span>
              {(status === "connected" || tableIds.length > 0) && (
                <span>已关联 {tableIds.length} 桌</span>
              )}
              {label && provider !== confirm && (
                <button
                  type="button"
                  onClick={() => setConfirm(provider)}
                  aria-label={`${name}：${label}`}
                >
                  {label}
                </button>
              )}
            </div>
            {label && provider === confirm && (
              <div className="music-host-row">
                <span>
                  {status === "cleanup-only"
                    ? `确认清理本平台保存的${name}旧登录？`
                    : `确认移除本平台保存的${name}登录？你在所有桌的该账号关联都会撤销。`}
                </span>
                <button type="button" onClick={() => setConfirm("")}>
                  取消
                </button>
                <button type="button" onClick={() => remove(account)}>
                  确认{label}
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function MusicAccounts() {
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState<AccountView>({});
  const [requests] = useState(() => accountRequests(setView));
  useEffect(() => {
    const off = onSessionChange(requests.dispose);
    return () => {
      off();
      requests.dispose();
    };
  }, [requests]);

  function toggle() {
    if (expanded) requests.cancel();
    else void requests.refresh();
    setExpanded(!expanded);
  }

  return (
    <section
      id="music-accounts"
      className="p-card table-music music-accounts"
      aria-label="音乐账号"
    >
      <button
        type="button"
        aria-expanded={expanded}
        disabled={view.pending === "remove"}
        onClick={toggle}
      >
        音乐账号 · {expanded ? "收起" : "展开"}
      </button>
      {expanded && (
        <>
          <p className="music-host-note">
            账号不会自动关联任何桌。主持时可逐桌授权读取曲目信息，不授予整桌播放权。
            当前客户端不提供连接入口，不影响选择获准的免登录曲目。
          </p>
          {view.pending && (
            <span role="status">
              {view.pending === "remove" ? "正在清理本人登录…" : "正在读取音乐账号…"}
            </span>
          )}
          {view.notice && <span role="status">{view.notice}</span>}
          {view.problem && <span role="alert">{view.problem}</span>}
          {view.accounts && <MusicAccountList accounts={view.accounts} remove={requests.refresh} />}
          <button
            type="button"
            disabled={!!view.pending || view.cooling}
            onClick={() => void requests.refresh()}
          >
            {view.cooling ? "稍后再试" : "重新读取账号状态"}
          </button>
        </>
      )}
    </section>
  );
}
