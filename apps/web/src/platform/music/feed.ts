import { ApiError } from "../../api";
import { musicError, parseSummary, retryDelay, type MusicApi, type MusicSummary } from "./protocol";

export type MusicObserver = {
  live: (joined: boolean) => void;
  event: (payload: unknown) => void;
  revoked: () => void;
};
/** A passive tap on the room's connection. It does not own a socket or table membership. */
export type MusicChannel = (tableId: string, observer: MusicObserver) => () => void;

export function lostAccess(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.status === 401 ||
      error.code === "TABLE_STATUS" ||
      (error.status === 403 && error.code !== "TABLE_MUSIC_DENIED") ||
      (error.status === 404 && error.code !== "TABLE_MUSIC_TRACK"))
  );
}

type Options = {
  tableId: string;
  module: string;
  active: boolean;
  online: boolean;
  channel: MusicChannel;
  read: MusicApi["summary"];
  apply: (summary: MusicSummary, verified: boolean) => void;
  problem: (message: string) => void;
  revoked: () => void;
  random?: () => number;
};

/** Single-flight per mounted seat. A PATCH receipt is a lower bound, never a playback state. */
export function createMusicFeed(options: Options) {
  let current: MusicSummary | undefined;
  let observedAt = 0;
  let online = options.online;
  let live = false;
  let engaged = false;
  let closed = false;
  let recovering = true;
  let missed = false;
  let backoff = 0;
  let notBefore = 0;
  let expected = -1;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let receipt: ReturnType<typeof setTimeout> | undefined;
  let inFlight: { controller: AbortController; result: Promise<boolean> } | undefined;
  let unsubscribe: (() => void) | undefined;

  function cancel() {
    clearTimeout(poll);
    clearTimeout(receipt);
    inFlight?.controller.abort();
    inFlight = undefined;
  }
  function dispose() {
    if (closed) return;
    closed = true;
    cancel();
    unsubscribe?.();
  }
  function revoke() {
    if (closed) return;
    dispose();
    options.revoked();
  }

  function schedule(delay?: number) {
    clearTimeout(poll);
    if (closed || !online || inFlight) return;
    let fallback = false;
    if (delay === undefined) {
      if (live && current && !recovering && current.version >= expected) {
        if (!engaged) return;
        delay = 90000;
      } else {
        if (!options.active && current) return;
        fallback = true;
        delay = [5000, 10000, 20000, 30000][Math.min(backoff, 3)];
      }
      delay = Math.round(delay * (0.8 + (options.random ?? Math.random)() * 0.4));
    }
    poll = setTimeout(
      () => {
        if (fallback) backoff++;
        void check();
      },
      Math.max(delay, notBefore - Date.now()),
    );
  }

  function accept(next: MusicSummary, verified: boolean) {
    if (current && current.version >= next.version) return false;
    current = next;
    observedAt = Date.now();
    if (next.version >= expected) clearTimeout(receipt);
    options.apply(next, verified);
    return true;
  }

  async function read(signal: AbortSignal) {
    const requested = current?.version;
    try {
      const next = await options.read(requested, signal);
      if (signal.aborted || closed) return false;
      const advanced = next && accept(next, true);
      if (!current) return false;
      // A compact unchanged reply contains no clock. Preserve the previous server offset when
      // re-aligning after a rejoin/background pause, not the old wall time of the last event.
      if (recovering && !advanced) {
        const now = Date.parse(current.serverTime) + Math.max(0, Date.now() - observedAt);
        options.apply({ ...current, serverTime: new Date(now).toISOString() }, true);
      }
      recovering = false;
      if (live) backoff = 0;
      options.problem("");
      return current.version >= expected;
    } catch (error) {
      if (closed || signal.aborted) return false;
      if (lostAccess(error)) revoke();
      else {
        notBefore = Date.now() + retryDelay(error);
        options.problem(musicError(error));
      }
      return false;
    }
  }

  function check(align = false): Promise<boolean> {
    if (closed || !online) return Promise.resolve(false);
    if (align) recovering = true;
    if (inFlight) return inFlight.result;
    if (Date.now() < notBefore) {
      schedule(0);
      return Promise.resolve(false);
    }
    clearTimeout(poll);
    missed = false;
    const controller = new AbortController();
    const result = read(controller.signal).finally(() => {
      if (inFlight?.controller !== controller) return;
      inFlight = undefined;
      schedule(missed ? 100 : undefined);
    });
    inFlight = { controller, result };
    return result;
  }

  function event(payload: unknown) {
    if (closed || !live || !online || !payload || typeof payload !== "object") return;
    if (
      !("tableId" in payload) ||
      payload.tableId !== options.tableId ||
      ("module" in payload && payload.module !== options.module)
    )
      return;
    const summary = parseSummary(payload);
    if (!summary) {
      // Coalesce incomplete notifications without letting them replace an in-flight read.
      if (inFlight) missed = true;
      else schedule(100);
    } else if (accept(summary, false)) {
      options.problem("");
    }
  }

  function connection(value: boolean) {
    if (closed || live === value) return;
    live = value;
    backoff = 0;
    if (live) {
      recovering = true;
      schedule(0);
    } else schedule();
  }

  // Let a pending initial table:join and capability reply share the first HTTP check. The
  // timeout also handles a room that never gets push; historical seats only read once.
  schedule(options.active ? 300 : 0);
  if (options.active)
    unsubscribe = options.channel(options.tableId, { live: connection, event, revoked: revoke });
  if (closed) unsubscribe?.();

  return {
    check,
    dispose,
    revoke,
    receipt(version: number) {
      if (closed || version <= (current?.version ?? -1) || version <= expected) return;
      expected = version;
      clearTimeout(receipt);
      receipt = setTimeout(
        () => {
          if ((current?.version ?? -1) < expected) void check();
        },
        live ? 2000 : 0,
      );
    },
    engage(value: boolean) {
      if (engaged === value || closed) return;
      engaged = value;
      if (live && current && !recovering) schedule();
    },
    online(value: boolean) {
      if (online === value || closed) return;
      online = value;
      recovering = true;
      backoff = 0;
      if (!online) cancel();
      else schedule(300);
    },
  };
}
