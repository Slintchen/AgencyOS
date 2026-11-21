import {
  randomInt,
  randomUUID,
  randomBytes,
  scrypt,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";

export const qualityIds = [
  "attentiveness",
  "duplicity",
  "dynamism",
  "empathy",
  "initiative",
  "persistence",
  "presence",
  "professionalism",
  "subtlety",
] as const;
export type QualityId = (typeof qualityIds)[number];
export type Role = "player" | "gm";
export type UserDoc = {
  _id: string;
  email: string;
  displayName: string;
  role: Role;
  passwordHash: string;
  createdAt: Date;
};
export type AuthUser = { id: string; email: string; displayName: string; role: Role };
export type MissionStatus = "published" | "active" | "awaiting_reports" | "completed";
export type MissionDoc = {
  _id: string;
  code: string;
  name: string;
  type: string;
  scheduledAt: string;
  summary: string;
  capacity: number;
  participantIds: string[];
  createdBy: string;
  gmNotes: string;
  status: MissionStatus;
  roomId: string | null;
  chaos: number;
  createdAt: Date;
  updatedAt: Date;
  reportData: Record<string, ReportDoc>;
  reportRevision: number;
  settlementPlan?: SettlementPlan;
  completedAt?: Date;
  finalizedAt?: Date;
  finalGrade?: string;
  chaosAtEnd?: number;
  rollAdjustmentRevision?: number;
  pendingRollAdjustment?: PendingRollAdjustment;
};
export const trackIds = ["competency", "reality", "anomaly"] as const;
export type TrackId = (typeof trackIds)[number];
export type GrowthAward = Partial<Record<TrackId, number>>;
export type GrowthEvent = {
  id: string;
  kind: "time" | "reward";
  track: TrackId;
  position: number;
  struck: { track: TrackId; position: number }[];
  actorId: string;
  missionId?: string;
  at: Date;
};
export type SettlementPlan = {
  outcome: string;
  reportQuality: string;
  finalGrade: string;
  looseEnds: number;
  awards: { playerId: string; commendations: number; demerits: number; growth?: GrowthAward }[];
  createdAt: Date;
};
export type CharacterDoc = ReturnType<typeof makeCharacter>;
export type MessageDoc = {
  _id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  kind: "text" | "image" | "roll" | "system";
  text: string;
  mediaId?: string;
  createdAt: Date;
  roll?: RollRecord;
};
type RollAdjustment = { dieIndex: number; from: number; to: 3; chaosDelta: number; at: Date };
export type RollRecord = Omit<ReturnType<typeof rollDice>, "resolution"> & {
  resolution: "raw_no_qa_adjustments" | "qa_adjusted";
  adjustedDice?: number[];
  adjustments?: RollAdjustment[];
  abilityId?: string;
  abilityName?: string;
  abilitySourceReference?: string;
  abilityExtraCondition?: string;
  abilityExtraEffect?: string;
};
export const rollSchema = z
  .object({
    purpose: z.enum(["ability", "ask_the_agency", "direct_conflict"]),
    abilityId: z.string().trim().min(1).max(500).optional(),
    quality: z.enum(qualityIds).optional(),
    label: z.string().trim().max(200).default(""),
    additionalBurnout: z.number().int().min(0).max(100).default(0),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.purpose === "ability") {
      if (!body.abilityId)
        ctx.addIssue({
          code: "custom",
          path: ["abilityId"],
          message: "请选择角色卡中的异常能力。",
        });
      if (!body.label)
        ctx.addIssue({
          code: "custom",
          path: ["label"],
          message: "请填写使用这个异常能力要达成什么。",
        });
    } else if (body.abilityId)
      ctx.addIssue({
        code: "custom",
        path: ["abilityId"],
        message: "只有异常能力掷骰可选择能力。",
      });
    if (body.purpose === "ask_the_agency" && !body.quality)
      ctx.addIssue({
        code: "custom",
        path: ["quality"],
        message: "请选择现实改写请求所用的素质。",
      });
  });
export type PendingRollAdjustment = {
  id: string;
  rollId: string;
  playerId: string;
  quality: QualityId;
  roll: RollRecord & { adjustments: RollAdjustment[] };
  chaosDelta: number;
  unlimitedQa?: boolean;
};
export const adjustRollSchema = z.object({ dieIndex: z.number().int().min(0).max(5) }).strict();
export type ReportDoc = {
  _id: string;
  missionId: string;
  playerId: string;
  playerName: string;
  outcome: string;
  alias: string;
  behavior: string;
  focus: string;
  domain: string;
  looseEnds: number;
  objectives: string[];
  narrative: string;
  reportedChaos?: number;
  otherOutcome?: string;
  looseEndEntries?: { name: string; count: number; notes: string }[];
  objectiveEntries?: { objective: string; reward: string; agent: string }[];
  reviewStatus: "submitted" | "approved" | "changes_requested";
  reviewNote: string;
  submittedAt: Date;
  reviewedAt?: Date;
};
export const registerSchema = z
  .object({
    email: z
      .string()
      .email()
      .max(254)
      .transform((v) => v.trim().toLowerCase()),
    password: z.string().min(10).max(128),
    displayName: z.string().trim().min(1).max(60),
  })
  .strict();
export const loginSchema = z
  .object({
    email: z
      .string()
      .email()
      .max(254)
      .transform((v) => v.trim().toLowerCase()),
    password: z.string().min(1).max(128),
    role: z.enum(["player", "gm"]).optional(),
  })
  .strict();
export const missionSchema = z
  .object({
    code: z.string().trim().min(1).max(40),
    name: z.string().trim().min(1).max(100),
    type: z.enum(["retrieval", "cleanup", "disruption"]),
    scheduledAt: z.string().datetime({ offset: true }),
    summary: z.string().trim().min(1).max(5000),
    capacity: z.number().int().min(1).max(20),
    gmNotes: z.string().max(20000).default(""),
  })
  .strict();
export const missionPatchSchema = missionSchema
  .omit({ gmNotes: true })
  .partial()
  .extend({ gmNotes: z.string().max(20000).optional() })
  .strict();
const short = z.string().max(500);
const prose = z.string().max(10000);
const qualityBudget = z
  .object({ current: z.number().int().min(0).max(9), max: z.number().int().min(0).max(9) })
  .strict()
  .refine((q) => q.current <= q.max, "QA 当前值不能超过上限");
const track = z.array(z.enum(["empty", "marked", "struck"])).length(30);
export const characterPatchSchema = z
  .object({
    version: z.number().int().min(0),
    name: z.string().trim().min(1).max(80).optional(),
    codename: short.optional(),
    pronouns: short.optional(),
    agencyTitle: short.optional(),
    agencyStanding: short.optional(),
    mvpCount: z.number().int().min(0).max(999).optional(),
    probationCount: z.number().int().min(0).max(999).optional(),
    anomaly: short.optional(),
    reality: short.optional(),
    competency: short.optional(),
    portraitMediaId: z.string().uuid().nullable().optional(),
    appearance: prose.optional(),
    notes: prose.optional(),
    realityTrigger: prose.optional(),
    burnoutRelease: prose.optional(),
    primeDirective: prose.optional(),
    sanctionedBehaviors: z.array(z.string().max(1000)).max(3).optional(),
    qualities: z
      .object(
        Object.fromEntries(qualityIds.map((q) => [q, qualityBudget])) as Record<
          (typeof qualityIds)[number],
          typeof qualityBudget
        >,
      )
      .strict()
      .optional(),
    additionalBurnout: z.number().int().min(0).max(100).optional(),
    commendations: z.number().int().min(-999999).max(999999).optional(),
    demerits: z.number().int().min(0).max(999999).optional(),
    abilities: z
      .array(
        z
          .object({
            id: short,
            name: short,
            trigger: prose.default(""),
            quality: z.enum(qualityIds).or(z.literal("")).default(""),
            onSuccess: prose.default(""),
            onFailure: prose.default(""),
            extraCondition: short.optional(),
            extraEffect: prose.default(""),
            sourceReference: short.optional(),
            practiced: z.boolean().default(false),
            question: prose.optional(),
            answers: z
              .array(
                z.object({
                  text: short,
                  code: short,
                  progress: z.number().int().min(0).max(30),
                  capacity: z.number().int().min(1).max(30),
                }),
              )
              .max(4)
              .optional(),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    requisitions: z
      .array(
        z
          .object({
            id: short.optional(),
            name: short,
            effect: prose.default(""),
            uses: z.number().int().min(0).max(999).optional(),
            maxUses: z.number().int().min(0).max(999).optional(),
            code: short.optional(),
          })
          .strict(),
      )
      .max(100)
      .optional(),
    relationships: z
      .array(
        z
          .object({
            id: short,
            name: short,
            playedBy: short.default(""),
            description: prose.default(""),
            connection: z.number().int().min(0).max(9),
            networked: z.boolean().default(false),
            bonus: prose.default(""),
            active: z.boolean().default(false),
          })
          .strict(),
      )
      .max(30)
      .optional(),
    workLife: z.object({ competency: track, reality: track, anomaly: track }).strict().optional(),
    customTracks: z
      .array(
        z
          .object({
            id: short,
            name: short,
            capacity: z.number().int().min(1).max(30),
            value: z.number().int().min(0).max(999),
          })
          .strict(),
      )
      .max(20)
      .optional(),
    customCounters: z
      .array(
        z
          .object({
            id: short.optional(),
            name: short,
            max: z.number().int().min(0).max(999),
            value: z.number().int().min(0).max(999),
          })
          .strict(),
      )
      .max(4)
      .optional(),
    onboarding: z
      .record(z.string(), z.string().max(5000))
      .refine((v) => Object.keys(v).length <= 30)
      .optional(),
    unlockedCodes: z
      .array(z.string().regex(/^[A-Z]\d+$/))
      .max(500)
      .optional(),
  })
  .strict();
export const reportSchema = z
  .object({
    outcome: z.enum(["captured", "neutralized", "escaped", "other"]),
    otherOutcome: short.optional(),
    alias: short,
    behavior: prose,
    focus: prose,
    domain: prose,
    reportedChaos: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    looseEnds: z.number().int().min(0).max(9999),
    looseEndEntries: z
      .array(
        z.object({ name: short, count: z.number().int().min(0).max(9999), notes: short }).strict(),
      )
      .max(50)
      .optional(),
    objectives: z.array(z.string().max(1000)).max(50).default([]),
    objectiveEntries: z
      .array(z.object({ objective: z.string().max(1000), reward: short, agent: short }).strict())
      .max(50)
      .optional(),
    narrative: prose.default(""),
  })
  .strict()
  .refine(
    (report) =>
      !report.looseEndEntries ||
      report.looseEndEntries.reduce((total, entry) => total + entry.count, 0) === report.looseEnds,
    { path: ["looseEnds"], message: "松散端合计须与明细一致。" },
  );
const growthAwardSchema = z
  .object(
    Object.fromEntries(
      trackIds.map((track) => [track, z.number().int().min(0).max(30).optional()]),
    ) as Record<TrackId, z.ZodOptional<z.ZodNumber>>,
  )
  .strict();
export const finalizeSchema = z
  .object({
    outcome: z.enum(["captured", "neutralized", "escaped", "other"]),
    reportQuality: z.enum(["exemplary", "complete", "incomplete"]),
    finalGrade: z.string().max(20).default(""),
    looseEnds: z.number().int().min(0).max(9999).default(0),
    additionalAwards: z
      .array(
        z
          .object({
            playerId: z.string().uuid(),
            commendations: z.number().int().min(-999).max(999),
            demerits: z.number().int().min(0).max(999),
            growth: growthAwardSchema.optional(),
          })
          .strict(),
      )
      .max(20)
      .default([]),
  })
  .strict();

export function makeCharacter(ownerId: string, ownerName: string) {
  return {
    _id: randomUUID() as string,
    ownerId,
    ownerName,
    name: ownerName,
    codename: "",
    pronouns: "",
    agencyTitle: "学员",
    agencyStanding: "良好信誉",
    mvpCount: 0,
    probationCount: 0,
    anomaly: "",
    reality: "",
    competency: "",
    portraitMediaId: null as string | null,
    appearance: "",
    notes: "",
    realityTrigger: "",
    burnoutRelease: "",
    primeDirective: "",
    sanctionedBehaviors: [] as string[],
    commendations: 0,
    demerits: 0,
    additionalBurnout: 0,
    qualities: Object.fromEntries(qualityIds.map((id) => [id, { current: 0, max: 0 }])) as Record<
      string,
      { current: number; max: number }
    >,
    abilities: [] as any[],
    requisitions: [] as any[],
    relationships: [] as any[],
    customTracks: [] as any[],
    customCounters: [] as any[],
    workLife: {
      competency: Array(30).fill("empty") as string[],
      reality: Array(30).fill("empty") as string[],
      anomaly: Array(30).fill("empty") as string[],
    },
    onboarding: {} as Record<string, string>,
    unlockedCodes: ["A1"],
    settledMissionIds: [] as string[],
    qaSpendIds: [] as string[],
    version: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    timeSpent: 0,
    timeBudget: 0,
    growthEvents: [] as GrowthEvent[],
    timeAllocationIds: [] as string[],
    peekCount: 0,
    peekReads: [] as {
      id: string;
      code: string;
      count: number;
      commendations: number;
      demerits: number;
      at: Date;
    }[],
  };
}
export const publicUser = (user: UserDoc): AuthUser => ({
  id: user._id,
  email: user.email,
  displayName: user.displayName,
  role: user.role,
});
export function publicDoc<T extends { _id: unknown }>(doc: T) {
  const { _id, ...rest } = doc;
  return { id: String(_id), ...rest };
}
export function publicCharacter(doc: CharacterDoc) {
  const { settledMissionIds, qaSpendIds, ...rest } = publicDoc(doc);
  return rest;
}
const scryptAsync = promisify(scrypt);
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${key.toString("hex")}`;
}
export async function verifyPassword(password: string, encoded: string) {
  const [, salt, key] = encoded.split(":");
  if (!salt || !key) return false;
  const candidate = (await scryptAsync(password, salt, 64)) as Buffer;
  const expected = Buffer.from(key, "hex");
  return expected.length === candidate.length && timingSafeEqual(expected, candidate);
}
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
export function calculateStandard(
  dice: number[],
  burnout = 0,
  purpose = "ability",
  naturalThrees?: number,
) {
  const threes = dice.filter((d) => d === 3).length;
  if (purpose === "direct_conflict")
    return {
      threes,
      effectiveThrees: threes,
      extraThrees: 0,
      chaos: 0,
      triscendence: false,
      success: threes > 0,
      burnout: 0,
    };
  const triscendence = (naturalThrees ?? threes) === 3;
  const effectiveThrees = triscendence ? threes : Math.max(0, threes - burnout);
  return {
    threes,
    effectiveThrees,
    extraThrees: purpose === "ability" ? Math.max(0, effectiveThrees - 1) : 0,
    chaos: triscendence || effectiveThrees === 3 ? 0 : 6 - threes + burnout,
    triscendence,
    success: triscendence || effectiveThrees > 0,
    burnout,
  };
}
export function rollDice(
  purpose: "ability" | "ask_the_agency" | "direct_conflict",
  quality: QualityId | undefined,
  label: string,
  burnout: number,
) {
  const dice = Array.from({ length: 6 }, () => randomInt(1, 5));
  return {
    dice,
    ...calculateStandard(dice, burnout, purpose),
    purpose,
    quality: quality ?? null,
    label,
    algorithm: "crypto.randomInt/standard-6d4",
    resolution: "raw_no_qa_adjustments" as const,
  };
}
export function detectImage(buffer: Buffer): string | null {
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255)
    return "image/jpeg";
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  if (buffer.length >= 6 && ["GIF87a", "GIF89a"].includes(buffer.toString("ascii", 0, 6)))
    return "image/gif";
  return null;
}
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
