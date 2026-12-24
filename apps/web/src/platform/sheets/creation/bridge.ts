import type { SheetTemplate } from "../../types";
import { tableCard } from "../table-card";

export function cardReply(
  event: Pick<MessageEvent, "origin" | "source" | "data">,
  origin: string,
  frame: Window | null,
  request?: string,
) {
  const { data } = event;
  if (
    !frame ||
    event.origin !== origin ||
    event.source !== frame ||
    data?.type !== "agencyos:card-v1"
  )
    return;
  if (data.ready === true && !data.request) return { ready: true } as const;
  if (!request || data.request !== request) return;
  return {
    ready: false,
    card: data.card as unknown,
    error: typeof data.error === "string" ? data.error.slice(0, 240) : "",
  } as const;
}

export function reviewCard(card: unknown, template: SheetTemplate, edition: string) {
  if (!card || typeof card !== "object" || !("edition" in card) || card.edition !== edition)
    throw Error(
      `当前角色不是 ${edition} 版，请在角色簿中选择同版角色，或在「规则与扩展」中核对基础版本。`,
    );
  if (
    !("name" in card) ||
    typeof card.name !== "string" ||
    !card.name.trim() ||
    card.name.length > 80
  )
    throw Error("请填写 1–80 字的角色名。");
  if (
    !("level" in card) ||
    !Number.isInteger(card.level) ||
    Number(card.level) < 1 ||
    Number(card.level) > 20
  )
    throw Error("请先在「职业」中选取一个已启用的职业，确认总等级为 1–20 级。");
  return tableCard(card, template);
}
