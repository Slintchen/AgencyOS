import {
  musicError,
  readAccounts,
  removeAccount,
  retryDelay,
  type MusicAccount,
  type MusicAction,
} from "./protocol";

export const accountStatus = {
  unconfigured: "未配置",
  available: "可连接",
  connected: "已连接",
  expired: "需重新连接",
  "cleanup-only": "仅可清理旧登录",
} satisfies Record<MusicAccount["status"], string>;

export function providerName(provider: string) {
  return provider === "netease" ? "网易云音乐" : provider;
}

export const queueLimit = 30;

export function addTrackAction(
  draft: { input: string; title: string },
  library = false,
  netease = false,
): Extract<MusicAction, { action: "add" }> | undefined {
  const input = draft.input.trim();
  const title = draft.title.trim();
  if (!input || input.length > 500 || title.length > 100) return;
  if (
    library &&
    (!netease || input.startsWith("library:")) &&
    !/^library:[1-9][0-9]{0,17}$/.test(input)
  )
    return;
  if (netease && !library && input.startsWith("library:")) return;
  return { action: "add", input, ...(title && { title }) };
}

export function removalLabel({ status, tableIds }: MusicAccount) {
  if (status === "cleanup-only") return "清理旧登录";
  if (status === "connected" || status === "expired" || tableIds.length)
    return "撤销全部关联并移除登录";
}

export type AccountView = {
  pending?: "read" | "remove";
  accounts?: MusicAccount[];
  notice?: string;
  problem?: string;
  cooling?: boolean;
};

/** One profile session. Folding may cancel a read but must not reset Retry-After. */
export function accountRequests(
  show: (view: AccountView) => void,
  api = { readAccounts, removeAccount },
) {
  let request: AbortController | undefined;
  let cooldown: ReturnType<typeof setTimeout> | undefined;

  async function refresh(remove?: MusicAccount) {
    if (request || cooldown !== undefined || (remove && !removalLabel(remove))) return;
    request = new AbortController();
    const { signal } = request;
    show({ pending: remove ? "remove" : "read" });
    let notice: string | undefined;
    try {
      if (remove) {
        await api.removeAccount(remove.provider, signal);
        if (signal.aborted) return;
        const name = providerName(remove.provider);
        notice =
          remove.status === "cleanup-only"
            ? `已清理本平台保存的${name}旧登录。`
            : `已移除本平台保存的${name}登录，并撤销你在所有桌的该账号关联。`;
      }
      const accounts = await api.readAccounts(signal);
      if (!signal.aborted) show({ accounts, notice });
    } catch (error) {
      if (signal.aborted) return;
      const reason =
        remove && !notice ? "未能确认清理结果，请重新读取状态。" : "未能读取账号状态。";
      const feedback = { notice, problem: reason + musicError(error) };
      const delay = retryDelay(error);
      if (delay > 0) {
        cooldown = setTimeout(() => {
          cooldown = undefined;
          show(feedback);
        }, delay);
        show({ ...feedback, cooling: true });
      } else show(feedback);
    } finally {
      if (!signal.aborted) request = undefined;
    }
  }

  function cancel() {
    request?.abort();
    request = undefined;
  }

  function dispose() {
    cancel();
    clearTimeout(cooldown);
    cooldown = undefined;
  }

  return { refresh, cancel, dispose };
}
