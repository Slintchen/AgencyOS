import type { SheetTemplate } from "../../types";
import { tableCard } from "../table-card";
import { projectSync } from "./sync";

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

export function reviewCard(card: unknown, template: SheetTemplate, edition: string, sync = false) {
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
  // File imports and older modules do not have a per-field review step. Only
  // the capability-gated workshop can opt in to the additional projection.
  const base = tableCard(card, template);
  if (!sync) return { ...base, sync: undefined, warnings: [] as string[] };
  const kind = template.kinds.find((k) => k.id === base.kind)!;
  const extra = projectSync("sync" in card ? card.sync : undefined, kind, template.language);
  if ("warnings" in card && Array.isArray(card.warnings)) {
    for (const warning of card.warnings.slice(0, 30)) {
      if (typeof warning === "string" && warning.trim()) extra.warnings.push(warning.slice(0, 240));
    }
  }
  return { ...base, sync: extra.values, warnings: extra.warnings };
}
