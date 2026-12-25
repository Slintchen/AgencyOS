import { api, getToken, isCurrentSession, sessionGeneration, STUDIO_HANDOFF_KEY } from "../api";
import type { RulesModule } from "./types";

/** Only older servers may infer support from the generic lifecycle alone. */
export function studioLaunch(module: RulesModule | undefined, has: (cap: string) => boolean) {
  if (
    !has("tables.scenario-studio-v1") ||
    module?.state !== "running" ||
    typeof module.id !== "string" ||
    !validModule(module.id) ||
    !module.capabilities.includes(`${module.id}.scenario-studio-v1`)
  )
    return;
  if (!has("tables.scenario-adapters-v1"))
    return module.tables?.generic === true ? "generic" : undefined;
  if (module.studio?.launch === "generic" && module.tables?.generic === true) return "generic";
  if (module.studio?.launch === "module" && module.tables?.generic === false) return "module";
}

export type ReleaseSummary = {
  id: string;
  draftId: string;
  module: string;
  revision: number;
  title: string;
  firstChapterTitle: string;
  publishedAt?: string;
};

type ReleasePage = { items: ReleaseSummary[]; nextBefore?: string };

function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value)
  );
}

export { uuid as validStudioId };

function validModule(module: string) {
  return module.length <= 40 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(module);
}

function title(value: unknown): value is string {
  return typeof value === "string" && value.length <= 256 && !!value.trim();
}

function invalidPage(): never {
  throw Error("服务器返回的发布记录不完整或不匹配，请重新读取。");
}

export async function listReleases(
  module: string,
  signal: AbortSignal,
  { draftId, before }: { draftId?: string; before?: string } = {},
): Promise<ReleasePage> {
  signal.throwIfAborted();
  const session = sessionGeneration();
  if (!getToken()) throw Error("请先登录平台。");
  if (
    !validModule(module) ||
    (draftId !== undefined && !uuid(draftId)) ||
    (before !== undefined && !uuid(before))
  )
    throw Error("请检查发布记录的筛选条件。");
  const query = new URLSearchParams({ module });
  if (draftId) query.set("draftId", draftId);
  if (before) query.set("before", before);
  const page = await api<unknown>(`/scenario-studio/releases?${query}`, {
    signal,
    cache: "no-store",
  }).finally(() => {
    signal.throwIfAborted();
    if (!isCurrentSession(session)) throw Error("登录状态已改变，请重新读取发布记录。");
  });
  if (
    !page ||
    typeof page !== "object" ||
    !("items" in page) ||
    !Array.isArray(page.items) ||
    page.items.length > 50
  )
    invalidPage();
  const seen = new Set<string>();
  const items: ReleaseSummary[] = page.items.map((item) => {
    if (
      !item ||
      item.module !== module ||
      !uuid(item.id) ||
      !uuid(item.draftId) ||
      (draftId !== undefined && item.draftId !== draftId) ||
      seen.has(item.id) ||
      item.id === before ||
      !Number.isSafeInteger(item.revision) ||
      item.revision < 1 ||
      !title(item.title) ||
      !title(item.firstChapterTitle) ||
      (item.publishedAt !== undefined &&
        (typeof item.publishedAt !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T/.test(item.publishedAt) ||
          !Number.isFinite(Date.parse(item.publishedAt))))
    )
      invalidPage();
    const { id, revision, firstChapterTitle, publishedAt } = item;
    seen.add(id);
    return {
      id,
      draftId: item.draftId,
      module,
      revision,
      title: item.title,
      firstChapterTitle,
      ...(publishedAt !== undefined && { publishedAt }),
    };
  });
  if (!("nextBefore" in page)) return { items };
  if (!uuid(page.nextBefore) || page.nextBefore !== items.at(-1)?.id) invalidPage();
  return { items, nextBefore: page.nextBefore };
}

// An explicit same-tab navigation, never a shareable URL or a table creation request.
export function launchUrl(
  module: string,
  id: string,
  mode: "generic" | "module" = "generic",
): string {
  if (!validModule(module) || !uuid(id)) throw Error("请检查规则模块和发布号。");
  if (mode === "module" && module !== "coc7") throw Error("请复制发布号，在对应模块内开桌。");
  const path = mode === "module" ? "/coc/scenarios" : `/workspace/modules/${module}/tables`;
  try {
    if (getToken()) {
      const handoff = crypto.randomUUID();
      sessionStorage.setItem(
        STUDIO_HANDOFF_KEY,
        JSON.stringify({ module, id, handoff, created: Date.now() }),
      );
      return `${path}?create=1&handoff=${handoff}`;
    }
  } catch {
    throw Error("此浏览器无法预填，请复制发布号，开桌时手动粘贴。");
  }
  throw Error("请先登录平台。");
}

export function takeRelease(module: string, handoff: string): string | undefined {
  try {
    if (!uuid(handoff) || !getToken()) return;
    const raw = sessionStorage.getItem(STUDIO_HANDOFF_KEY);
    if (!raw) return;
    const receipt = JSON.parse(raw);
    if (receipt?.handoff !== handoff) return;
    sessionStorage.removeItem(STUDIO_HANDOFF_KEY);
    const age = Date.now() - receipt.created;
    if (
      receipt.module !== module ||
      !validModule(module) ||
      !uuid(receipt.id) ||
      !Number.isSafeInteger(receipt.created) ||
      age < 0 ||
      age >= 5 * 60_000
    )
      return;
    return receipt.id;
  } catch {
    return undefined;
  }
}
