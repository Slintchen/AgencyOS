import type { Server, Socket } from "socket.io";
import type { AuthUser } from "./accounts.js";
import { ApiError } from "./errors.js";
import type { TableAccess, TableService } from "./tables.js";

// Per-table push. A socket joins a table's channel with `table:join({tableId})`; the platform
// admits it by the same table access REST uses (hosts and players, observers where the table's
// module allows them). A module pushes to its own tables with an audience, and each socket in
// the channel is checked against that audience by its access at the moment of sending, so a
// player who left, or a platform GM who has played there, never receives the table's secrets.

/**
 * Who receives a table event: everyone in the table's channel; only those who may read the
 * table's secrets (its hosts, and platform GMs who have never played there; the readers REST
 * shows host-only material to); or the named users, for whispers and private rolls.
 */
export type TableAudience = "table" | "secrets" | { users: readonly string[] };

/** Platform events only. Do not expose this audience through the module SDK. */
type ChannelAudience = TableAudience | "seats";

export const tableRoom = (tableId: string) => `table:${tableId}`;

/** A table's channel: its hosts and players; observers only where its module allows them. */
export const admitted = (access: TableAccess, spectators: boolean) =>
  access.host || access.member || (spectators && access.viewer);

export function receives(audience: ChannelAudience, access: TableAccess, userId: string) {
  if (audience === "table") return true;
  if (audience === "seats") return access.host || access.member;
  if (audience === "secrets") return access.secrets;
  return audience.users.includes(userId);
}

export type TableChannel = ReturnType<typeof createTableChannel>;

export function createTableChannel(
  io: Server,
  tables: TableService,
  options: {
    /**
     * Whether observers may join the tables of a module, or undefined when no module with this
     * id is running (its tables have no channel then).
     */
    spectators(module: string): boolean | undefined;
    log(err: unknown, message: string): void;
  },
) {
  // Events of one table go out in the order they were sent, although each is checked on its own.
  const queues = new Map<string, Promise<void>>();

  // A socket's latest table:join or table:leave for a table decides. Only joins still being
  // checked are recorded: a later join replaces the token, a leave deletes it, and a join that
  // finds its token gone or replaced does not complete. So a leave is never undone by the join
  // it followed, and nothing is kept once a request is answered.
  const pending = (socket: Socket) =>
    (socket.data.pendingTableJoins ??= new Map<string, symbol>()) as Map<string, symbol>;

  /**
   * Admits `socket` to the table's channel, after `check` (the session), or throws the
   * ApiError that says why not.
   */
  async function join(
    socket: Socket,
    tableId: string,
    check: () => Promise<void> = async () => {},
  ) {
    const token = Symbol("join");
    pending(socket).set(tableId, token);
    try {
      await check();
      const record = await tables.get(tableId);
      if (!record || (record.unlisted && options.spectators(record.module) === undefined))
        throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
      const spectators = options.spectators(record.module);
      if (spectators === undefined)
        throw new ApiError(503, "TABLE_UNAVAILABLE", "这张桌所属的规则模块暂不可用。");
      const seats = await tables.seats(tableId);
      if (!seats || (seats.table.unlisted && !seats.of(socket.data.user as AuthUser).viewer))
        throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
      if (!admitted(seats.of(socket.data.user as AuthUser), spectators))
        throw new ApiError(403, "TABLE_FORBIDDEN", "只有这张桌的主持人和玩家可以接收它的推送。");
      if (pending(socket).get(tableId) !== token)
        throw new ApiError(
          409,
          "TABLE_JOIN_SUPERSEDED",
          "加入完成前，这个连接又对同一张桌发出了加入或离开请求，以后者为准。",
        );
      await socket.join(tableRoom(tableId));
    } finally {
      // Only its own token: a later join's stays until that join is answered.
      if (pending(socket).get(tableId) === token) pending(socket).delete(tableId);
    }
  }

  /** Takes `socket` out of the table's channel, also when a join of it is still being checked. */
  function leave(socket: Socket, tableId: string) {
    pending(socket).delete(tableId);
    return socket.leave(tableRoom(tableId));
  }

  async function deliver(
    module: string,
    tableId: string,
    audience: ChannelAudience,
    event: string,
    payload: unknown,
    musicHostTerm: number,
  ) {
    const room = tableRoom(tableId);
    const sockets = await io.in(room).fetchSockets();
    if (!sockets.length) return;
    const seats = await tables.seats(tableId);
    if (!seats) return;
    if (seats.module !== module) {
      options.log(
        new Error(`Module ${module} pushed ${event} to a table of ${seats.module}`),
        "A rules module pushed to another module's table; nothing was sent",
      );
      return;
    }
    const spectators = options.spectators(module);
    if (
      audience === "seats" &&
      (!event.startsWith("table:") ||
        spectators === undefined ||
        seats.table.module !== module ||
        seats.table.id !== tableId)
    )
      return;
    if (event === "table:music") {
      // A play queued before a handover (including A → B → A) or settlement is obsolete.
      // Compare the private term with the live projection, never add it to the wire payload.
      const music = payload as { module?: unknown; tableId?: unknown; playing?: unknown } | null;
      if (
        audience !== "seats" ||
        music?.module !== module ||
        music.tableId !== tableId ||
        typeof music.playing !== "boolean" ||
        seats.table.status === "recruiting" ||
        (music.playing &&
          (seats.table.status !== "active" || musicHostTerm !== (seats.table.musicHostTerm ?? 0)))
      )
        return;
    }
    for (const socket of sockets) {
      const user = socket.data.user as AuthUser;
      const access = seats.of(user);
      // Someone who is no longer at the table (left, or lost a host grant's table) is dropped.
      if (!admitted(access, spectators ?? false)) socket.leave(room);
      else if (receives(audience, access, user.id)) socket.emit(event, payload);
    }
  }

  /** Best effort by default; retryable callers handle dispatch failures themselves. */
  function emit(
    module: string,
    tableId: string,
    audience: ChannelAudience,
    event: string,
    payload: unknown,
    onFailure: "log" | "throw" = "log",
    musicHostTerm = 0,
  ) {
    const dispatch = (queues.get(tableId) ?? Promise.resolve()).then(() =>
      deliver(module, tableId, audience, event, payload, musicHostTerm),
    );
    // Even an event whose caller retries must not block later events on this table.
    const tail = dispatch.catch((err) => {
      if (onFailure === "log") options.log(err, "Could not push a table event");
    });
    queues.set(tableId, tail);
    void tail.then(() => {
      if (queues.get(tableId) === tail) queues.delete(tableId);
    });
    return onFailure === "throw" ? dispatch : tail;
  }

  return { join, leave, emit };
}
