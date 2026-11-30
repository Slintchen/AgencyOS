import type { ModuleStorage } from "../sdk/index.js";
import type { Card, Message } from "./api.js";
import { noPush, type Coc7Push } from "./push.js";

/** Character mutations enqueue messages in the same atomic write; delivery is safe to retry. */
export async function flushCardMessages(
  storage: ModuleStorage,
  card: Card,
  push: Coc7Push = noPush,
) {
  const cards = storage.collection<Card>("coc7Characters"),
    messages = storage.collection<Message>("coc7Messages");
  for (const m of card._pendingMessages ?? []) {
    const { _delivery, ...payload } = m as Message & { _delivery?: string };
    const destination =
      _delivery === "whisper" ? storage.collection<any>("coc7Whispers") : messages;
    const written = await destination.updateOne(
      { _id: m._id },
      { $setOnInsert: payload },
      { upsert: true },
    );
    if (written.upsertedCount) {
      const w = payload as Message & { senderId?: string; recipientId?: string };
      if (_delivery === "whisper")
        push.changed(w.scenarioId, "whispers", { users: [w.senderId!, w.recipientId!] });
      else push.chat(w.scenarioId, w.visibility);
    }
    await cards.updateOne({ _id: card._id }, { $pull: { _pendingMessages: { _id: m._id } } });
  }
}
