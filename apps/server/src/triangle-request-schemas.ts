import { z } from "zod";
import {
  missionSchema,
  missionPatchSchema,
  characterPatchSchema,
  reportSchema,
  finalizeSchema,
  qualityIds,
  trackIds,
  rollSchema,
  adjustRollSchema,
} from "./domain.js";

export const triangleRequestSchemas = {
  "POST /characters/me/qa/spend": z
    .object({
      quality: z.enum(qualityIds),
      amount: z.number().int().min(1).max(9),
      reason: z.string().trim().min(1).max(300),
      operationId: z.string().uuid().optional(),
    })
    .strict(),
  "POST /missions": missionSchema,
  "PATCH /missions/{id}": missionPatchSchema,
  "PUT /missions/{id}/reports/me": reportSchema,
  "PATCH /missions/{id}/reports/{playerId}/review": z
    .object({
      status: z.enum(["approved", "changes_requested"]),
      note: z.string().max(5000).default(""),
    })
    .strict(),
  "POST /missions/{id}/finalize": finalizeSchema,
  "POST /missions/{id}/settlement/reject": z
    .object({ note: z.string().trim().min(1).max(2000) })
    .strict(),
  "PATCH /rooms/{id}/chaos": z
    .object({ value: z.number().int().min(0).max(999999), reason: z.string().min(1).max(300) })
    .strict(),
  "POST /rooms/{id}/messages": z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("text"), text: z.string().trim().min(1).max(5000) }).strict(),
    z
      .object({
        kind: z.literal("image"),
        mediaId: z.string().uuid(),
        text: z.string().max(1000).default(""),
      })
      .strict(),
  ]),
  "POST /rooms/{id}/rolls": rollSchema,
  "POST /rooms/{id}/rolls/{rollId}/adjust": adjustRollSchema,
  "POST /gm/characters/{id}/work-life/time": z
    .object({
      version: z.number().int().min(0),
      availableTime: z.number().int().min(0).max(30),
      operationId: z.string().uuid(),
    })
    .strict(),
  "POST /characters/me/work-life/mark": z
    .object({
      track: z.enum(trackIds),
      position: z.number().int().min(1).max(30),
      version: z.number().int().min(0),
      operationId: z.string().uuid(),
    })
    .strict(),
  "PATCH /characters/me": characterPatchSchema,
  "PATCH /gm/characters/{id}": characterPatchSchema,
};
