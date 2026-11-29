import type { ModuleStorage } from "../sdk/index.js";
import type { Card, Message } from "./api.js";

/** Character mutations enqueue messages in the same atomic write; delivery is safe to retry. */
export async function flushCardMessages(storage: ModuleStorage, card: Card) {
  const cards = storage.collection<Card>("coc7Characters"),
    messages = storage.collection<Message>("coc7Messages");
  for (const m of card._pendingMessages ?? []) {
    const { _delivery, ...payload } = m as Message & { _delivery?: string };
    const destination =
      _delivery === "whisper" ? storage.collection<any>("coc7Whispers") : messages;
    await destination.updateOne({ _id: m._id }, { $setOnInsert: payload }, { upsert: true });
    await cards.updateOne({ _id: card._id }, { $pull: { _pendingMessages: { _id: m._id } } });
  }
}
