import { api, ApiError, isCurrentSession } from "../../../api";
import { requestTimeout } from "../../requestTimeout";
import { playback, type Command, type Playback } from "./projection";

export type State = {
  view?: Playback;
  busy?: boolean;
  disconnected?: boolean;
  error?: string;
};

type Channel = {
  tableId: string;
  host: boolean;
  session: number;
  update: (state: State) => void;
  read: () => Promise<void>;
  request?: (path: string, init: RequestInit) => Promise<unknown>;
};

// Notices are invalidations, never playback data. Collapse a burst from the
// server action pump into a single trailing GET; don't abort a command on notice.
export function connect({ tableId, host, session, update, read, request = api }: Channel) {
  const path = `/tables/${encodeURIComponent(tableId)}/tactical-events`;
  let pending: AbortController | undefined;
  let again = false;
  let closed = false;
  let revision = -1;
  let state: State = {};
  const active = () => !closed && isCurrentSession(session);
  function publish(next: State) {
    state = next;
    update(state);
  }

  async function sync(command?: Command) {
    if (!active()) return;
    if (pending && !command) {
      again = true;
      return;
    }
    pending?.abort();
    pending = new AbortController();
    const lifetime = pending.signal;
    let timeout: ReturnType<typeof requestTimeout> | undefined;
    try {
      timeout = requestTimeout(15_000, lifetime);
      const { signal } = timeout;
      if (command) publish({ view: state.view, busy: true });
      const suffix = command && ("triggerId" in command ? "trigger" : "control");
      const result = command
        ? await request(`${path}/${encodeURIComponent(command.id)}/${suffix}`, {
            method: "POST",
            signal,
            body: JSON.stringify(
              "triggerId" in command
                ? { revision, triggerId: command.triggerId }
                : { revision, action: command.action },
            ),
          })
        : await request(path, { signal });
      if (lifetime.aborted || !active()) return;
      const view = playback(result, host);
      if (view.revision < revision) throw Error("演出进度已过期。");
      revision = view.revision;
      publish({ view, error: state.error });
    } catch (e) {
      if (lifetime.aborted || !active()) return;
      // A failed POST may already have taken effect. Recover the authoritative
      // cursor without replaying it or keeping any previously visible lines.
      if (command) {
        const error =
          e instanceof ApiError && e.status === 409
            ? "演出进度已变，请核对当前步骤。"
            : "操作未确认，请核对演出进度后再试。";
        publish({ error });
        again = true;
      } else {
        publish({ disconnected: true });
      }
    } finally {
      timeout?.dispose?.();
      if (!lifetime.aborted && active()) {
        pending = undefined;
        if (command) void read();
        if (again) {
          again = false;
          void sync();
        }
      }
    }
  }

  function clear() {
    pending?.abort();
    pending = undefined;
    again = false;
  }

  return {
    refresh: () => sync(),
    rejoin() {
      if (!active()) return;
      clear();
      publish({});
      return sync();
    },
    send(expected: number, command: Command) {
      if (!host || state.busy || state.view?.revision !== expected) return;
      return sync(command);
    },
    dismiss() {
      if (active() && state.view) publish({ view: state.view });
    },
    close() {
      closed = true;
      clear();
      state = {};
    },
  };
}
