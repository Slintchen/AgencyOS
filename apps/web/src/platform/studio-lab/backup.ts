import { ApiError, api, isCurrentSession, post, sessionGeneration } from "../../api";
import {
  mapResourceIssue,
  projectAdaptationsIssue,
} from "../../../../../packages/studio-core/project.js";
import type { Draft } from "./local";

export const completeProjectNotice =
  "完整工程包含主持笔记、隐藏线索、事件和变量等主持秘密，也会带上全部规则适配和地图联动（含已移除标记的数据）、地图源稿、原图和未使用的素材，不受章节公开设置限制。";

const MiB = 1024 * 1024;
export const shelfProjectLimit = 100 * MiB;
const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
const size = (n: number) => `${n.toLocaleString("zh-CN")} 字节`;

function serializeDraft(draft: Draft) {
  const issue = projectAdaptationsIssue(draft);
  if (issue) throw Error(`工程内容无效，${issue}。`);
  return JSON.stringify(draft);
}

export function githubBackup(draft: Draft): string {
  const payload = serializeDraft(draft);
  const length = bytes(payload);
  if (length > 32 * MiB)
    throw Error(
      `工程按 UTF-8 计算为 ${size(length)}，超过 GitHub 同步的 32 MiB 限制。仍可导出本机文件。`,
    );
  return payload;
}

type Quota = { enabled: boolean; usedBytes: number; limitBytes: number };

function checkShelfResources(draft: Draft) {
  for (const resource of draft.library) {
    const issue = mapResourceIssue(resource, draft.formatVersion, true);
    if (issue) throw Error(`书架不接受资源「${resource.name}」：${issue}。仍可导出本机文件。`);
  }
  return draft;
}

// Direct uploads bypass Studio's import check. Decode only these external files.
async function readShelfFile(raw: string) {
  const { parseDraft, verifyDraftMaps } = await import("./local");
  const draft = checkShelfResources(parseDraft(raw));
  await verifyDraftMaps(draft);
  return draft;
}

// The shelf stores the original JSON, not a re-serialized copy with a fresh local ID.
export async function uploadShelfProject(input: Draft | string, cover: string | null) {
  const session = sessionGeneration();
  const payload = typeof input === "string" ? input : serializeDraft(input);
  const length = bytes(payload);
  if (length > shelfProjectLimit)
    throw Error(
      `工程按 UTF-8 计算为 ${size(length)}，超过书架单稿 100 MiB 限制。仍可导出本机文件。`,
    );

  const draft = typeof input === "string" ? await readShelfFile(input) : checkShelfResources(input);
  if (!isCurrentSession(session)) throw Error("登录状态已改变，请重新确认上传。");
  const quota = await api<Quota>("/bookshelf", { cache: "no-store" });
  if (!isCurrentSession(session)) throw Error("登录状态已改变，请重新确认上传。");
  if (!quota.enabled) throw Error("平台尚未开启书架存储，仍可导出本机文件。");
  const remaining = Math.max(0, quota.limitBytes - quota.usedBytes);
  // The server normalizes the PNG and makes the final quota decision.
  const needed = length + (cover ? atob(cover).length : 0);
  if (needed > remaining)
    throw Error(
      `工程与封面预计需要 ${size(needed)}，书架只剩 ${size(remaining)}。请释放空间或导出本机文件。`,
    );
  try {
    await post("/bookshelf", { payload, cover });
  } catch (error) {
    if (draft.formatVersion >= 3 && error instanceof ApiError && error.code === "SHELF_PROJECT") {
      const feature = draft.library.some((r) => r.mapEffects?.length)
        ? "地图联动"
        : `格式 ${draft.formatVersion}`;
      throw Error(
        `${error.message} 旧版书架可能不支持${feature}，请核对服务器版本或导出本机文件。`,
        { cause: error },
      );
    }
    throw error;
  }
}
