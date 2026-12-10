import type { BoardOp } from "./api";
import { LIMITS } from "./model";

// How the clue board's operations go out: split into requests the server takes.

/** The most bytes one request carries (the server takes 2 MB). */
export const BATCH_BYTES = 1_500_000;

/** Operations waiting to be sent, with the tokens of the local changes they carry. */
export type Queued = { ops: BoardOp[]; tokens: Map<string, number>; bytes: number };

const opId = (op: BoardOp) => (op.op === "put" || op.op === "restore" ? op.object.id : op.id);

/**
 * Operations split into requests the server takes (at most `LIMITS.ops` and `BATCH_BYTES` each),
 * each with the tokens of the ids it names: a local change shows until its last request is
 * answered.
 */
export function requests(ops: BoardOp[], tokens: Map<string, number>): Queued[] {
  const out: Queued[] = [];
  let current: Queued | null = null;
  for (const op of ops) {
    const bytes = JSON.stringify(op).length;
    if (!current || current.ops.length >= LIMITS.ops || current.bytes + bytes > BATCH_BYTES) {
      current = { ops: [], tokens: new Map(), bytes: 0 };
      out.push(current);
    }
    current.ops.push(op);
    current.bytes += bytes;
  }
  for (const [id, token] of tokens) {
    const last = [...out].reverse().find((q) => q.ops.some((op) => opId(op) === id));
    (last ?? out[out.length - 1])?.tokens.set(id, token);
  }
  return out;
}
