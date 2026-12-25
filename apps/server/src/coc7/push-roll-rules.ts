import { ApiError } from "../sdk/index.js";
import type { rollForCard } from "./card-roll.js";
import type { PushCommand } from "./push-schema.js";
import { percentileResult } from "./rules.js";

export type PushRequest = {
  status: "pending" | "approved" | "rejected" | "rolled";
  justification?: string;
  consequence?: string;
  bonus?: number;
  rejectionNote?: string;
  childId?: string;
};

export type SourceCheck = ReturnType<typeof rollForCard>["roll"] & {
  pushRequest?: PushRequest;
  luck?: unknown;
  combatId?: string;
  attackId?: string;
  opposedId?: string;
  npcId?: string;
  pushed?: boolean;
  pushOf?: string;
};

export function forbidden(): never {
  throw new ApiError(409, "COC_PUSH_FORBIDDEN", "此检定不能孤注一掷，或申请状态已经变化。");
}

// A regular success can still have missed a hard check. Never use the textual level alone.
export function requireFailedCheck(r: SourceCheck | undefined): asserts r is SourceCheck {
  if (
    !r ||
    (r.kind !== "skill" && r.kind !== "attribute") ||
    !r.characterId ||
    !r.key ||
    r.npcId !== undefined ||
    r.combatId !== undefined ||
    r.attackId !== undefined ||
    r.opposedId !== undefined ||
    r.luck !== undefined ||
    r.pushed ||
    r.pushOf !== undefined ||
    !Number.isInteger(r.value) ||
    r.value < 1 ||
    r.value > 100 ||
    !Number.isInteger(r.target) ||
    r.target < 0 ||
    !["regular", "hard", "extreme"].includes(r.difficulty) ||
    !Number.isInteger(r.bonus) ||
    Math.abs(r.bonus) > 2 ||
    r.success !== false ||
    percentileResult(r.value, r.target, r.difficulty).success
  )
    forbidden();
}

// States only move forward: the current status is also the version checked by the message CAS.
export function transition(r: SourceCheck, cmd: PushCommand): PushRequest {
  const prior = r.pushRequest;
  switch (cmd.action) {
    case "request":
      if (prior) forbidden();
      return { status: "pending", ...(cmd.justification && { justification: cmd.justification }) };
    case "approve":
      if (prior?.status !== "pending") forbidden();
      return {
        ...prior,
        status: cmd.rollNow ? "rolled" : "approved",
        bonus: cmd.bonus ?? r.bonus,
        ...(cmd.consequence && { consequence: cmd.consequence }),
      };
    case "reject":
      if (prior?.status !== "pending" && prior?.status !== "approved") forbidden();
      return {
        ...prior,
        status: "rejected",
        ...(cmd.rejectionNote && { rejectionNote: cmd.rejectionNote }),
      };
    case "roll":
      if (prior?.status !== "approved") forbidden();
      return { ...prior, status: "rolled" };
  }
}
