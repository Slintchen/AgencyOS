import type { Db } from "mongodb";
import type { ChannelFields } from "./scene-chat.js";
import type { TableDoc } from "./tables.js";

/** A player's or host's chat message, as the table admits it (see `_messages`). */
export type AdmittedMessage = {
  _id: string;
  tableId: string;
  module: string;
  /** Null for a module's system message, admitted by sheet work (`admitWorkMessage`). */
  authorId: string | null;
  kind: "text" | "system";
  text: string;
  operationId?: string;
  privateTo?: string;
  createdAt: Date;
  /** The post that admitted it: copies of one post share the id, never this. Never returned. */
  attempt: string;
} & ChannelFields;

// The lifecycle owner and chat must agree on a single write boundary. Generic tables
// already have one in genericTables. For module-owned tables this is the synchronized
// table record; the module's current projection is also checked on every request.
type JournalDoc = Pick<TableDoc, "_id" | "module" | "status" | "hostIds" | "participantIds"> & {
  _messages?: AdmittedMessage[];
};

export function messageJournal(
  db: Db,
  collection: string,
  publish: (message: AdmittedMessage) => Promise<void>,
) {
  const col = db.collection<JournalDoc>(collection);
  /**
   * Publishes the chat messages the table admitted and takes them off it; each is in the chat
   * before it leaves the table, so it is always in one place or the other.
   */
  async function settleMessages(tableId: string) {
    const doc = await col.findOne({ _id: tableId }, { projection: { _messages: 1 } });
    const admitted = doc?._messages ?? [];
    if (!admitted.length) return;
    for (const message of admitted) await publish(message);
    await col.updateOne(
      { _id: tableId },
      { $pull: { _messages: { attempt: { $in: admitted.map((m) => m.attempt) } } } },
    );
  }

  return {
    settleMessages,
    /**
     * Admits a message to the table's chat: only while the table has not ended and `authorId`
     * hosts or plays there, in one write on the table, and once per message id. False when not.
     */
    async admitMessage(message: AdmittedMessage) {
      const admitted = await col.updateOne(
        {
          _id: message.tableId,
          module: message.module,
          status: { $ne: "ended" },
          // A host's or player's post always has its author.
          $or: [{ hostIds: message.authorId! }, { participantIds: message.authorId! }],
          "_messages._id": { $ne: message._id },
        },
        { $push: { _messages: message } },
      );
      return admitted.matchedCount > 0;
    },
    /** An admitted message not yet published, by id. */
    async admittedMessage(tableId: string, id: string) {
      const doc = await col.findOne(
        { _id: tableId, "_messages._id": id },
        { projection: { _messages: 1 } },
      );
      return doc?._messages?.find((m) => m._id === id) ?? null;
    },
  };
}
