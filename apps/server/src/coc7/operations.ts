import type { Db } from "mongodb";
import type { Card, Message } from "./api.js";

/** Character mutations enqueue messages in the same atomic write; delivery is safe to retry. */
export async function flushCardMessages(db: Db, card: Card) {
  const cards = db.collection<Card>("coc7Characters"),
    messages = db.collection<Message>("coc7Messages");
  for (const m of card._pendingMessages ?? []) {
    const { _delivery, ...payload } = m as Message & { _delivery?: string };
    const destination = _delivery === "whisper" ? db.collection<any>("coc7Whispers") : messages;
    await destination.updateOne(
      { _id: m._id },
      { $setOnInsert: payload },
      { upsert: true },
    );
    await cards.updateOne(
      { _id: card._id },
      { $pull: { _pendingMessages: { _id: m._id } } },
    );
  }
}
