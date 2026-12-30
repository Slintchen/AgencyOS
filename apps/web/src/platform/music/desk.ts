import { ApiError } from "../../api";
import { createOperationId } from "../api";
import { lostAccess } from "./feed";
import {
  musicError,
  retryDelay,
  type MusicAccount,
  type MusicAction,
  type MusicApi,
  type MusicBinding,
  type MusicCommand,
  type MusicQueue,
  type MusicSummary,
} from "./protocol";

export type DeskView = {
  expanded: boolean;
  queue?: MusicQueue;
  binding?: MusicBinding;
  accounts?: MusicAccount[];
  problem: string;
  feedback: string;
  failed: boolean;
  busy: boolean;
  retry: boolean;
};
export const emptyDesk: DeskView = {
  expanded: false,
  problem: "",
  feedback: "",
  failed: false,
  busy: false,
  retry: false,
};

type Options = {
  library?: boolean;
  api: Pick<MusicApi, "queue" | "binding" | "accounts" | "command">;
  changed: (view: DeskView) => void;
  check: () => Promise<boolean>;
  receipt: (version: number) => void;
  revoked: () => void;
};

/** Host-only projections are invalidated independently. Neither is keyed by playback version. */
export function createMusicDesk({ api, changed, check, receipt, revoked, library }: Options) {
  let view = emptyDesk;
  let summary: MusicSummary | undefined;
  let pending: MusicCommand | undefined;
  let waitingFor = -1;
  let queueRequest: AbortController | undefined;
  let personalRequest: AbortController | undefined;
  let sending: AbortController | undefined;
  let cooldown: ReturnType<typeof setTimeout> | undefined;
  let open = 0;
  let disposed = false;
  let ready = false;

  function show(patch: Partial<DeskView>) {
    if (disposed) return;
    view = {
      ...view,
      ...patch,
      busy: !!sending || cooldown !== undefined || waitingFor > (summary?.version ?? -1),
      retry: !!pending && !sending,
    };
    changed(view);
  }
  function block(error: unknown) {
    const delay = retryDelay(error);
    if (!delay || cooldown !== undefined) return;
    cooldown = setTimeout(() => {
      cooldown = undefined;
      show({});
    }, delay);
  }
  function failure(error: unknown) {
    if (lostAccess(error)) return revoked();
    block(error);
    show({ problem: musicError(error) });
  }
  function cancelReads() {
    queueRequest?.abort();
    personalRequest?.abort();
    queueRequest = personalRequest = undefined;
  }
  function load() {
    if (disposed || !ready || !view.expanded || !summary || cooldown !== undefined) return;
    if (!view.queue && !queueRequest) {
      const request = (queueRequest = new AbortController());
      void api
        .queue(request.signal)
        .then((queue) => {
          if (request.signal.aborted) return;
          if (queue.queueVersion === summary?.queueVersion) show({ queue });
          else {
            // A concurrent edit may be visible to this read before the matching event arrives.
            show({ problem: "歌单正在变化，请重新核对。" });
            void check();
          }
        })
        .catch((e) => {
          if (!request.signal.aborted) failure(e);
        })
        .finally(() => {
          if (queueRequest === request) queueRequest = undefined;
        });
    }
    if (!library && !view.binding && !personalRequest) {
      const request = (personalRequest = new AbortController());
      const { signal } = request;
      // The host must still be able to unbind when the account catalogue is unavailable.
      const failed = (error: unknown) => {
        if (!signal.aborted) failure(error);
      };
      const binding = api.binding(signal).then((value) => {
        if (signal.aborted) return;
        show({ binding: value });
        if (summary && value.version > summary.version) void check();
      }, failed);
      const accounts = api.accounts(signal).then((value) => {
        if (!signal.aborted) show({ accounts: value });
      }, failed);
      void Promise.all([binding, accounts]).finally(() => {
        if (personalRequest === request) personalRequest = undefined;
      });
    }
  }
  async function expand(expanded: boolean) {
    if (disposed || (cooldown !== undefined && expanded)) return;
    const epoch = ++open;
    ready = false;
    cancelReads();
    show({ expanded, binding: undefined, accounts: undefined, problem: "" });
    if (!expanded) return;
    const ok = await check();
    if (disposed || epoch !== open) return;
    if (!ok) return show({ problem: "尚未核对本桌状态，请稍后重试。" });
    ready = true;
    load();
  }

  function update(next: MusicSummary) {
    if (disposed) return;
    const differentQueue = next.queueVersion !== summary?.queueVersion;
    const differentAccount = next.sourceRevision !== summary?.sourceRevision;
    summary = next;
    if (differentQueue) {
      queueRequest?.abort();
      queueRequest = undefined;
    }
    if (differentAccount) {
      personalRequest?.abort();
      personalRequest = undefined;
    }
    show({
      ...(differentQueue && { queue: undefined }),
      ...(differentAccount && { binding: undefined, accounts: undefined }),
    });
    if (differentQueue || differentAccount) load();
  }

  async function send(action?: MusicAction): Promise<boolean> {
    if (disposed || view.busy || !summary || (pending && action)) return false;
    if (action) {
      // Keep the original selection even if the host edits it before retrying a lost reply.
      const snapshot = action.action === "import" ? { ...action, ids: [...action.ids] } : action;
      pending = { ...snapshot, version: summary.version, operationId: createOperationId() };
    }
    if (!pending) return false;
    const request = (sending = new AbortController());
    show({ feedback: "", failed: false });
    try {
      const result = await api.command(pending, request.signal);
      if (disposed) return false;
      const feedback =
        pending.action === "import"
          ? `已添加 ${pending.ids.length} 首网易云曲目。`
          : "本桌操作已生效。";
      pending = undefined;
      waitingFor = result;
      receipt(result);
      show({ feedback });
      return true;
    } catch (error) {
      if (disposed) return false;
      if (lostAccess(error)) {
        revoked();
        return false;
      }
      block(error);
      // A lost reply may have followed a successful commit. Never manufacture a new UUID
      // or substitute the latest version when the host retries the pending operation.
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408
      ) {
        pending = undefined;
        if (error.status === 409) await check();
      }
      show({ feedback: musicError(error), failed: true });
      return false;
    } finally {
      sending = undefined;
      show({});
    }
  }

  return {
    update,
    expand,
    send,
    dismiss() {
      if (disposed || sending || !pending) return;
      pending = undefined;
      show({ feedback: "", failed: false });
      void check();
    },
    dispose() {
      disposed = true;
      cancelReads();
      clearTimeout(cooldown);
      sending?.abort();
      pending = undefined;
    },
  };
}
