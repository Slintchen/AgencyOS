import {
  adaptedRules,
  hasAdaptations,
  readDeclarations,
  ruleKey,
  type RuleDeclaration,
  type RuleRef,
} from "../../../../../../packages/studio-core/adaptations.js";
import { ApiError, api, getToken, isCurrentSession, sessionGeneration } from "../../../api";
import type { ModuleList, ProtocolInfo } from "../../types";
import { studioLaunch } from "../../versions";
import type { Draft } from "../local";
import {
  inspectRelease,
  releaseContent,
  suggestionsCapability,
  type RuleGrant,
} from "../resources";

const rulesCapability = "tables.scenario-rules-v1";

export type Target = {
  id: string;
  name: string;
  launch: "generic" | "module";
  capabilities: string[];
  tacticalMap: boolean;
  rules?: RuleDeclaration[];
};

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

// Read server capabilities and module settings without sending any manuscript data.
export async function loadTargets(signal: AbortSignal): Promise<Target[]> {
  signal.throwIfAborted();
  const session = sessionGeneration();
  if (!getToken()) throw Error("请先登录平台，再从模块大厅进入工作室发布。未上传任何内容。");
  const [protocol, list] = await Promise.all([
    api<ProtocolInfo>("/protocol", { signal, cache: "no-store" }),
    api<ModuleList>("/modules", { signal, cache: "no-store" }),
  ]);
  signal.throwIfAborted();
  if (!isCurrentSession(session)) throw Error("登录状态已改变，请重新读取模块声明。");
  if (
    !strings(protocol?.capabilities) ||
    !Array.isArray(list?.modules) ||
    !list.modules.every((m) => strings(m?.capabilities))
  )
    throw Error("无法确认服务器和规则模块的能力，请重新打开发布面板。");

  // /protocol is the union of the platform and *all* modules. A different module's
  // extension must not satisfy this manuscript's requirements.
  const declared = new Set(list.modules.flatMap((m) => m.capabilities));
  const platform = protocol.capabilities.filter(
    (cap) => !declared.has(cap) && cap !== suggestionsCapability,
  );
  if (
    !platform.includes("tables.scenario-studio-v1") ||
    !platform.includes("tables.scenario-resources-v1")
  )
    throw Error("服务器尚未启用剧本工作室和章节资源，无法发布私有快照。");
  const targets: Target[] = [];
  for (const m of list.modules) {
    const launch = studioLaunch(m, (cap) => platform.includes(cap));
    if (!launch || typeof m.id !== "string") continue;
    const rules =
      platform.includes(rulesCapability) &&
      m.capabilities.includes(`${m.id}.scenario-rules-v1`) &&
      m.studio?.launch === launch
        ? readDeclarations(m.studio.rules)
        : [];
    targets.push({
      id: m.id,
      launch,
      ...(rules.length ? { rules } : {}),
      name: typeof m.name === "string" && m.name.trim() ? m.name : m.id,
      tacticalMap: m.tables.features?.tacticalMap === true,
      capabilities: [
        ...platform.filter((cap) => cap !== "offline.snapshot-v1" || m.offline === true),
        ...m.capabilities.filter((cap) => cap !== rulesCapability),
      ],
    });
  }
  if (!targets.length) throw Error("没有正在运行且支持剧本工作室的规则模块。");
  return targets;
}

export type Edition = { id: string; revision: number };
export type DraftSummary = Edition & { module: string; title: string; hasAdaptation?: true };
const uuid = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

// Retain only the receipt, never a second copy of the server's private draft or release.
function receipt(value: unknown, module: string, draft?: Edition): Edition {
  if (
    !value ||
    typeof value !== "object" ||
    !("id" in value) ||
    typeof value.id !== "string" ||
    !uuid.test(value.id) ||
    !("revision" in value) ||
    typeof value.revision !== "number" ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1 ||
    !("module" in value) ||
    value.module !== module ||
    (draft &&
      (!("draftId" in value) || value.draftId !== draft.id || value.revision !== draft.revision))
  )
    throw Error("服务器返回的剧本编号或修订号不匹配，无法确认发布结果。");
  return { id: value.id, revision: value.revision };
}

// GET returns the signed-in author's latest 200 drafts across all modules.
export async function listDrafts(module: string, signal: AbortSignal): Promise<DraftSummary[]> {
  signal.throwIfAborted();
  const session = sessionGeneration();
  if (!getToken()) throw Error("请先登录平台。");
  const data = await api<unknown>("/scenario-studio", { signal, cache: "no-store" });
  signal.throwIfAborted();
  if (!isCurrentSession(session)) throw Error("登录状态已改变，请重新确认发布。");
  if (!Array.isArray(data)) throw Error("无法读取个人草稿列表。");
  const seen = new Set<string>();
  return data
    .filter((item) => item?.module === module)
    .map((item) => {
      const { id, revision } = receipt(item, module);
      if (
        seen.has(id) ||
        (item.hasAdaptation !== undefined && item.hasAdaptation !== true) ||
        typeof item.title !== "string" ||
        item.title.length > 256 ||
        !item.title.trim()
      )
        throw Error("个人草稿信息不完整，请重新读取。");
      seen.add(id);
      return {
        id,
        module,
        revision,
        title: item.title,
        ...(item.hasAdaptation === true ? { hasAdaptation: true as const } : {}),
      };
    });
}

export type RuleChoice = RuleRef | "plain";

// The caller supplies a choice, never a declaration. Resolve the grant only from
// this target's live capabilities, exact edition, and still-tagged local data.
function ruleGrants(draft: Draft, target: Target): RuleGrant[] {
  if (
    !target.capabilities.includes(rulesCapability) ||
    !target.capabilities.includes(`${target.id}.scenario-rules-v1`)
  )
    return [];
  const declarations = readDeclarations(target.rules);
  return adaptedRules(draft, target.id).flatMap((rule) => {
    const declaration = declarations.find((entry) => entry.edition === rule.edition);
    return declaration ? [{ rule, declaration, targetModule: target.id }] : [];
  });
}

function mapEffectsHint(draft: Draft, count: number, target?: Target, choice?: RuleChoice) {
  if (!target || choice === "plain" || !draft.library.some((r) => r.mapEffects?.length)) return;
  if (target.id !== "coc7") return "地图联动仅支持 CoC7。本次不上传联动，本机工程不变。";
  if (!choice) {
    if (!target.capabilities.includes(suggestionsCapability))
      return "本服 CoC7 模块不支持地图联动，请升级模块或选择不含联动的发布方式。";
    return;
  }
  return count
    ? `所选适配含 ${count} 项随稿地图联动。实桌触发后由守密人裁定，不自动改卡。`
    : "所选适配不含地图联动。其他规则或版次的联动不会上传。";
}

export function prepareRelease(
  draft: Draft,
  target?: Target,
  existing?: DraftSummary,
  choice?: RuleChoice,
) {
  const localRules = hasAdaptations(draft, target?.id);
  const needsChoice = localRules || !!existing?.hasAdaptation;
  const grants = target && localRules ? ruleGrants(draft, target) : [];
  const grant =
    choice && choice !== "plain"
      ? grants.find(({ rule }) => ruleKey(rule) === ruleKey(choice))
      : undefined;
  const clearAdaptation = !!existing?.hasAdaptation && choice === "plain";
  const { issues, effectCount } = inspectRelease(draft, target?.capabilities, grant);
  if (target && needsChoice && !choice)
    issues.push("请明确选择规则适配，或确认按纯文本发布（不带适配）。");
  if (choice && choice !== "plain" && !grant)
    issues.push("未找到所选适配，或目标不支持这个版次。请重新选择或按纯文本发布。");
  if (clearAdaptation && !target?.capabilities.includes(rulesCapability))
    issues.push("服务器当前无法确认清除规则适配，请改为新建个人草稿。");
  if (target && !target.tacticalMap && draft.library.some((item) => item.setup))
    issues.push(`「${target.name}」未启用战术地图，无法发布包含沙盘工程的剧本。`);

  const session = sessionGeneration();
  let content: ReturnType<typeof releaseContent> | undefined;
  let saved: Edition | undefined;
  let pending: Promise<Edition> | undefined;
  let checking: Promise<void> | undefined;
  let stale = false;
  function checkSession(signal: AbortSignal) {
    signal.throwIfAborted();
    if (!getToken() || !isCurrentSession(session)) throw Error("登录状态已改变，请重新确认发布。");
  }
  // The author can explicitly send the same copy for a read-only server check.
  // Never send the draft ID, revision or local-only metadata to this endpoint.
  async function checkOnly(signal: AbortSignal) {
    checkSession(signal);
    if (!target?.capabilities.includes("tables.scenario-adapters-v1") || issues.length || pending)
      throw Error("当前不能单独检查，请先核对模块和内容。");
    content ??= releaseContent(draft, grant);
    const result = await api<{ module: string; valid: boolean }>("/scenario-studio/check", {
      method: "POST",
      body: JSON.stringify({ ...content, module: target.id }),
      signal,
    });
    checkSession(signal);
    if (result?.module !== target.id || result.valid !== true)
      throw Error("服务器返回的模块或检查结果不匹配。");
  }
  async function publish(signal: AbortSignal) {
    checkSession(signal);
    if (!target || issues.length) throw Error("请先选择可用模块并修正发布检查中的问题。");
    if (!saved) {
      const current = existing && receipt(existing, target.id);
      // Preserve the legacy chapter ID mapping across checks and manual upload retries.
      content ??= releaseContent(draft, grant);
      const body = JSON.stringify({
        ...content,
        ...(current ? { revision: current.revision } : { module: target.id }),
        // An omitted adaptation must never silently erase another draft's data.
        ...(current && clearAdaptation ? { adaptation: null } : {}),
      });
      const path = current ? `/scenario-studio/${current.id}` : "/scenario-studio";
      const uploaded = await api<unknown>(path, { method: current ? "PUT" : "POST", body, signal });
      checkSession(signal);
      const next = receipt(uploaded, target.id);
      if (current && (current.id !== next.id || next.revision !== current.revision + 1))
        throw Error("更新的草稿编号或修订号不匹配，未继续发布。");
      saved = next;
      content = undefined;
    }
    const result = await api<unknown>(`/scenario-studio/${saved.id}/releases`, {
      method: "POST",
      body: JSON.stringify({ revision: saved.revision }),
      signal,
    });
    checkSession(signal);
    return receipt(result, target.id, saved);
  }
  return {
    issues,
    needsChoice,
    mapEffectsHint:
      choice && issues.length ? undefined : mapEffectsHint(draft, effectCount, target, choice),
    rules: grants.map(({ rule }) => ({ ...rule })),
    selectedRule: grant && { ...grant.rule },
    get uploaded() {
      return !!saved;
    },
    get draftId() {
      return saved?.id;
    },
    get stale() {
      return stale;
    },
    check(signal: AbortSignal) {
      return (checking ??= checkOnly(signal).finally(() => {
        checking = undefined;
      }));
    },
    // Ignore double activation and retain success. Only the freeze is idempotent:
    // after an interrupted freeze retry the same personal draft and revision.
    confirm(signal: AbortSignal) {
      if (checking) return Promise.reject(Error("请等待服务器检查完成，再确认发布。"));
      return (pending ??= publish(signal).catch((error) => {
        // Never retry or silently adopt a newer revision after a conflict.
        stale =
          error instanceof ApiError &&
          (error.code === "STUDIO_REVISION" ||
            error.code === "STUDIO_NOT_FOUND" ||
            // A stale summary omitted an adaptation. Never infer a request to clear it.
            (error.code === "STUDIO_ADAPTATION" && !!existing && !grant && !clearAdaptation));
        if (!stale) pending = undefined;
        throw error;
      }));
    },
  };
}
