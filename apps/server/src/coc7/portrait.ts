import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from "fastify";
import { Binary, type Collection, type Db } from "mongodb";
import { randomUUID } from "node:crypto";
import { ApiError, detectImage } from "../domain.js";
import type { Card } from "./api.js";

/**
 * Largest accepted portrait; the contract publishes it as `x-max-file-bytes`. Clients should
 * shrink photos before uploading. The "4 MB" error text below must be changed with it: the error
 * catalogue is read from string literals.
 */
export const portraitMaxBytes = 4 * 1024 * 1024;

/**
 * The longest the database may spend on the update that points a card at a new picture. A write
 * whose reply was lost may still be applied later, but not after this.
 */
const updateTimeoutMs = 30 * 1000;

/**
 * How long after its last claim a picture no card names may be removed. An upload claims its
 * picture right before pointing the card at it, and cleanup deletes only pictures whose claim is
 * older than this, checked inside the delete itself, so a claim and a delete cannot both
 * succeed. The time is far beyond `updateTimeoutMs`: a picture still unnamed after it belongs to
 * an update that has ended without naming it.
 */
export const settleMs = 10 * 60 * 1000;

/** How often cleanup looks at every card, for cards that never change again. */
const sweepEveryMs = 60 * 60 * 1000;

type PortraitDoc = {
  _id: string;
  cardId: string;
  ownerId: string;
  uploadedBy: string;
  mimeType: string;
  size: number;
  data: Binary;
  createdAt: Date;
  /** When an upload last claimed the picture for its card; see `settleMs`. */
  claimedAt: Date;
};

/**
 * An investigator's picture. It is kept apart from the card so that card lists stay small,
 * and changing it leaves the card version alone: a keeper's approval of the sheet still holds.
 * Anyone who can read the card can read its portrait; its owner and GMs can change it,
 * also while the card is enrolled, because the picture does not affect play.
 */
export async function registerPortraits(
  app: FastifyInstance,
  db: Db,
  options: {
    cards: Collection<Card>;
    loadCard: (id: string, req: FastifyRequest, readOnly?: boolean) => Promise<Card>;
    cardView: (card: Card) => unknown;
  },
) {
  const { cards, loadCard, cardView } = options;
  const portraits = db.collection<PortraitDoc>("coc7Portraits");
  await portraits.createIndex({ cardId: 1 });
  // Every route allows exactly the people who may read the card: its owner and GMs. The third
  // argument of `loadCard` skips the enrolment lock that guards sheet edits, which a picture
  // does not need.
  const accessibleCard = (req: FastifyRequest) =>
    loadCard((req.params as { id: string }).id, req, true);

  /**
   * Deletes pictures the card no longer names. The one just replaced goes at once. Older
   * leftovers of the card, from writes whose outcome was unknown, go once they are past
   * `settleMs`; a newer picture may still be waiting for its card update. The change itself has
   * already taken effect, so a failure here is only logged and the next change tries again.
   */
  async function recycle(cardId: string, replaced: string | undefined, log: FastifyBaseLogger) {
    try {
      if (replaced) await portraits.deleteOne({ _id: replaced });
      const current = await cards.findOne({ _id: cardId }, { projection: { portrait: 1 } });
      await portraits.deleteMany({
        cardId,
        claimedAt: { $lt: new Date(Date.now() - settleMs) },
        ...(current?.portrait ? { _id: { $ne: current.portrait.id } } : {}),
      });
    } catch (error) {
      log.warn({ err: error, cardId }, "portrait cleanup failed; the next change retries it");
    }
  }

  // Leftovers of cards that never change again are collected at start-up and then every hour.
  async function sweep() {
    try {
      const named = new Set(
        (
          await cards
            .find({ portrait: { $exists: true } }, { projection: { portrait: 1 } })
            .toArray()
        )
          .map((c) => c.portrait?.id)
          .filter((id) => id !== undefined),
      );
      const cutoff = new Date(Date.now() - settleMs);
      const stale = await portraits
        .find({ claimedAt: { $lt: cutoff } }, { projection: { _id: 1 } })
        .toArray();
      const orphans = stale.map((p) => p._id).filter((id) => !named.has(id));
      // The claim is checked again in the delete: a picture claimed since it was listed stays.
      if (orphans.length)
        await portraits.deleteMany({ _id: { $in: orphans }, claimedAt: { $lt: cutoff } });
    } catch (error) {
      app.log.warn({ err: error }, "portrait cleanup failed; the next sweep retries it");
    }
  }
  let sweeper: NodeJS.Timeout | undefined;
  app.addHook("onReady", async () => {
    await sweep();
    sweeper = setInterval(() => void sweep(), sweepEveryMs);
    sweeper.unref();
  });
  app.addHook("onClose", async () => clearInterval(sweeper));

  app.post(
    "/api/v1/coc7/characters/:id/portrait",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const card = await accessibleCard(req);
      // With `throwFileSizeLimit` on (the plugin default) an oversized file throws the plugin's own
      // error, which answers REQUEST_ERROR; turned off, the file is cut short and marked
      // `truncated`, so the documented COC_PORTRAIT_TOO_LARGE can be sent.
      const part = await req.file({
        limits: { fileSize: portraitMaxBytes, files: 1 },
        throwFileSizeLimit: false,
      });
      if (!part) throw new ApiError(400, "COC_PORTRAIT", "请选择立绘图片。");
      const buffer = await part.toBuffer();
      if (part.file.truncated)
        throw new ApiError(413, "COC_PORTRAIT_TOO_LARGE", "立绘不能超过 4 MB。");
      const mimeType = detectImage(buffer);
      if (!mimeType)
        throw new ApiError(400, "COC_PORTRAIT", "立绘只支持 PNG、JPEG、WebP 和 GIF 图片。");
      const now = new Date();
      const portrait: PortraitDoc = {
        _id: randomUUID(),
        cardId: card._id,
        ownerId: card.ownerId,
        uploadedBy: req.user.id,
        mimeType,
        size: buffer.length,
        data: new Binary(buffer),
        createdAt: now,
        claimedAt: now,
      };
      // Store the picture before pointing the card at it, so the card never names a missing image.
      // If the insert's outcome is unknown, an unnamed picture may remain; cleanup collects it.
      await portraits.insertOne(portrait);
      // Claim it again right before naming it. The insert's reply may have taken longer than
      // `settleMs`, and cleanup may already have removed the picture; then this claim finds
      // nothing and the card is left alone. Otherwise cleanup cannot remove it for `settleMs`.
      const claim = await portraits.updateOne(
        { _id: portrait._id },
        { $set: { claimedAt: new Date() } },
      );
      if (claim.matchedCount === 0)
        throw new ApiError(409, "COC_PORTRAIT_RETRY", "立绘上传耗时过长，请重新上传。");
      const named = { id: portrait._id, mimeType, size: buffer.length, updatedAt: now };
      let updated: Card | null;
      let replaced: string | undefined;
      let previous: Card["portrait"];
      try {
        const before = await cards.findOneAndUpdate(
          { _id: card._id },
          { $set: { portrait: named } },
          { returnDocument: "before", maxTimeMS: updateTimeoutMs },
        );
        previous = before?.portrait;
        replaced = previous?.id;
        updated = before && { ...before, portrait: named };
      } catch (error) {
        // An error does not say whether the update happened, or whether it still will: a write
        // sent before a lost connection can land after this point. So the picture is never
        // deleted here. If the card already names it, the upload took effect and succeeds;
        // otherwise the error is reported and the picture stays until cleanup finds it still
        // unnamed after `settleMs`.
        const after = await cards.findOne({ _id: card._id }).catch(() => null);
        if (after?.portrait?.id !== portrait._id) throw error;
        // Which picture the update replaced is unknown; cleanup finds it the same way.
        updated = after;
      }
      if (!updated) {
        // The update matched no card (it disappeared after the access check), so nothing can
        // ever name this picture.
        await portraits.deleteOne({ _id: portrait._id }).catch(() => undefined);
        throw new ApiError(404, "COC_CARD", "调查员档案不存在。");
      }
      // Only an update held up for longer than `settleMs` after the claim could find its picture
      // removed. Then the card goes back to the picture it had (kept, as nothing was recycled
      // yet), and only if it still names the lost one. A failed check counts as present.
      const present = await portraits
        .countDocuments({ _id: portrait._id }, { limit: 1 })
        .catch(() => 1);
      if (!present) {
        await cards
          .updateOne(
            { _id: card._id, "portrait.id": portrait._id },
            previous ? { $set: { portrait: previous } } : { $unset: { portrait: "" } },
          )
          .catch(() => undefined);
        throw new ApiError(409, "COC_PORTRAIT_RETRY", "立绘上传耗时过长，请重新上传。");
      }
      await recycle(card._id, replaced, req.log);
      return reply.code(201).send({ data: cardView(updated) });
    },
  );

  app.delete("/api/v1/coc7/characters/:id/portrait", async (req) => {
    const card = await accessibleCard(req);
    const before = await cards.findOneAndUpdate(
      { _id: card._id },
      { $unset: { portrait: "" } },
      { returnDocument: "before" },
    );
    if (!before) throw new ApiError(404, "COC_CARD", "调查员档案不存在。");
    await recycle(card._id, before.portrait?.id, req.log);
    return { data: cardView({ ...before, portrait: undefined }) };
  });

  app.get("/api/v1/coc7/characters/:id/portrait", async (req, reply) => {
    const card = await accessibleCard(req);
    const image = card.portrait && (await portraits.findOne({ _id: card.portrait.id }));
    // Bytes, not the JSON envelope: clients read the media type, as for room images.
    if (!image) throw new ApiError(404, "COC_PORTRAIT_NOT_FOUND", "这名调查员还没有立绘。");
    return reply
      .type(image.mimeType)
      .header("Content-Length", image.size)
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "private, no-store")
      .header("Vary", "Authorization")
      .send(Buffer.from(image.data.value()));
  });
}
