import { createOperationId } from "../platform/api";
import type { CombatStatus } from "./types";

export type Invite = {
  id: string;
  characterId: string;
  source: string;
  success: string;
  failure: string;
};

type Roll = {
  rollMessageId: string;
  rollChannel: "table" | "whisper";
  value: number;
  target: number;
  success: boolean;
  createdAt: string;
};

export type Row = Partial<Invite & CombatStatus> & {
  id: string;
  kind: "status" | "item" | "sanity";
  state: "pending" | "invited" | "applied" | "ignored";
  origin: string;
  triggeredAt: string;
  characterName?: string;
  version?: number;
  freeSlots?: number;
  currentCondition?: CombatStatus["condition"];
  currentMajor?: boolean;
  san?: number;
  rolls?: Roll[];
  name?: string;
  quantity?: number;
};

export type Queue = { suggestions: Row[]; invitations: Invite[] };
export type Receipt = {
  state: "invited" | "applied" | "ignored";
  hint?: "none" | "permanent" | "indefinite" | "relapse" | "int";
  actualLoss?: number;
  slot?: number;
};

export const states = {
  pending: "待裁定",
  invited: "已邀请",
  ignored: "已忽略",
  applied: "已生效",
};
export const kinds = { sanity: "理智", item: "物品", status: "状态" };
export const actionable = (row: Row) => row.state === "pending" || row.state === "invited";
export const rollKey = (roll: Roll) => `${roll.rollChannel}:${roll.rollMessageId}`;
export const rollLabel = (roll: Roll) =>
  `${roll.rollChannel === "whisper" ? "私聊" : "桌内"} · ${roll.value}/${roll.target} ${roll.success ? "成功" : "失败"} · ${new Date(roll.createdAt).toLocaleString()}`;

export type Request = { id: string; label: string; path: string; body: string; whisper?: boolean };

/** Freeze the wire body at review time. A retry must not reread the draft or current card version. */
export function ruling(path: string, row: Row, label: string, fields: object): Request {
  return {
    id: row.id,
    label: `${row.characterName || "目标未确认"} · ${label}`,
    path,
    body: JSON.stringify({
      suggestionId: row.id,
      operationId: createOperationId(),
      confirm: true,
      ...fields,
    }),
  };
}

export function applyRuling(
  path: string,
  row: Row,
  form: FormData,
  conditions: Record<CombatStatus["condition"], string>,
) {
  if (!actionable(row) || !row.characterId || row.version === undefined)
    throw Error("目标已变化，请重新核对。");
  const text = (key: string) => String(form.get(key) ?? "").trim();
  const reason = text("reason");
  if (!reason || reason.length > 500) throw Error("请填写 1–500 字裁定原因。");
  const common = { action: row.kind, version: row.version, reason };
  if (row.kind === "item") {
    const name = text("name"),
      quantity = Number(text("quantity"));
    if (
      !name ||
      name.length > 100 ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 99999
    )
      throw Error("请核对物品名称和数量（1–99999）。");
    if (row.freeSlots === 0) throw Error("背包已满，请腾出空槽后重读。");
    return ruling(path, row, `发放「${name}」× ${quantity}`, { ...common, name, quantity });
  }
  if (row.kind === "status") {
    const condition = text("condition") as CombatStatus["condition"],
      major = form.has("major");
    if (!Object.hasOwn(conditions, condition)) throw Error("请选择伤势状态。");
    return ruling(
      path,
      row,
      `改为${conditions[condition]}、${major ? "重伤" : "无重伤"}，HP 不变`,
      {
        ...common,
        condition,
        major,
      },
    );
  }
  const roll = row.rolls?.find((item) => rollKey(item) === text("roll"));
  if (row.state !== "invited" || !roll) throw Error("请选择本次邀请对应的理智原骰。");
  const loss = text("actualLoss"),
    actualLoss = Number(loss),
    sourceKey = text("sourceKey");
  if (!loss || !Number.isInteger(actualLoss) || actualLoss < 0 || actualLoss > 999)
    throw Error("请填写实际损失（0–999）。");
  if (
    sourceKey.length > 64 ||
    /[.$]/.test(sourceKey) ||
    sourceKey.includes("\0") ||
    sourceKey in Object.prototype
  )
    throw Error("恐怖源代号不可用，请更换或留空。");
  return ruling(path, row, `${rollLabel(roll)}，裁定损失 ${actualLoss} SAN`, {
    ...common,
    rollMessageId: roll.rollMessageId,
    rollChannel: roll.rollChannel,
    actualLoss,
    ...(sourceKey && { sourceKey }),
  });
}

/** The server's id names one table, trigger, step, effect and card. A custom UUID from that
 * digest gives this invitation just one whisper even across tabs, reloads and lost replies. */
export function privateRoll(base: string, invite: Invite, keeperId: string): Request {
  const { id, characterId } = invite;
  if (!keeperId || !/^[a-f0-9]{64}$/.test(id)) throw Error("无法确认私聊邀请。");
  const operationId = `${id.slice(0, 8)}-${id.slice(8, 12)}-8${id.slice(13, 16)}-8${id.slice(17, 20)}-${id.slice(20, 32)}`;
  return {
    id,
    label: "向 KP 私发理智检定",
    path: `${base}/whispers/${encodeURIComponent(keeperId)}/rolls`,
    whisper: true,
    body: JSON.stringify({
      operationId,
      characterId,
      kind: "sanity",
      bonus: 0,
      difficulty: "regular",
      purpose: "面对恐怖",
    }),
  };
}
