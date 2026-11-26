import type { FastifyInstance, FastifyRequest } from "fastify";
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

type PortraitDoc = {
  _id: string;
  cardId: string;
  ownerId: string;
  uploadedBy: string;
  mimeType: string;
  size: number;
  data: Binary;
  createdAt: Date;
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
      };
      // Store the picture before pointing the card at it, so the card never names a missing image.
      // The picture it replaces is deleted afterwards; with two uploads at once, each deletes
      // what it replaced and the card keeps the later one.
      await portraits.insertOne(portrait);
      let before: Card | null;
      try {
        before = await cards.findOneAndUpdate(
          { _id: card._id },
          {
            $set: {
              portrait: { id: portrait._id, mimeType, size: buffer.length, updatedAt: now },
            },
          },
          { returnDocument: "before" },
        );
        // The card disappeared between the access check and the update.
        if (!before) throw new ApiError(404, "COC_CARD", "调查员档案不存在。");
      } catch (error) {
        // Nothing names the new picture, so it goes. If this cleanup fails too, the original
        // error is still the one reported.
        await portraits.deleteOne({ _id: portrait._id }).catch(() => undefined);
        throw error;
      }
      if (before.portrait) await portraits.deleteOne({ _id: before.portrait.id });
      return reply.code(201).send({ data: cardView((await cards.findOne({ _id: card._id }))!) });
    },
  );

  app.delete("/api/v1/coc7/characters/:id/portrait", async (req) => {
    const card = await accessibleCard(req);
    const before = await cards.findOneAndUpdate(
      { _id: card._id },
      { $unset: { portrait: "" } },
      { returnDocument: "before" },
    );
    if (before?.portrait) await portraits.deleteOne({ _id: before.portrait.id });
    return { data: cardView((await cards.findOne({ _id: card._id }))!) };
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
