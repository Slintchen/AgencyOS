import { api, del, post, put } from "../../api";
import type { BoardChange, DraftObject, ErasePath } from "./model";

// The clue board of a generic table (`tables.board-v1`).

export type BoardOp =
  /** With onlyIfAbsent the server rejects an existing or removed id instead of overwriting it. */
  | { op: "put"; object: DraftObject; onlyIfAbsent?: true }
  | { op: "patch"; id: string; set: Record<string, unknown> }
  /** Rubs out where the paths pass (relative to the object), adding them to its own. */
  | { op: "erase"; id: string; paths: ErasePath[] }
  | { op: "delete"; id: string }
  /** Puts a removed object back as it was (undo); its owner or a host only. */
  | { op: "restore"; object: DraftObject };

export type BoardRejection = { index: number; id: string; code: string; message: string };
export type BoardOpsResult = BoardChange & { rejected: BoardRejection[] };

const base = (tableId: string) => `/tables/${encodeURIComponent(tableId)}/board`;

/** The whole board, or (`since`) what changed after that number. */
export const getBoard = (tableId: string, since?: number) =>
  api<BoardChange>(since === undefined ? base(tableId) : `${base(tableId)}?since=${since}`);

export const postBoardOps = (tableId: string, ops: BoardOp[]) =>
  post<BoardOpsResult>(`${base(tableId)}/ops`, { ops });

export const lockBoard = (tableId: string, locked: boolean) =>
  put<BoardChange>(`${base(tableId)}/lock`, { locked });

export const clearBoard = (tableId: string) => del<BoardChange>(base(tableId));
