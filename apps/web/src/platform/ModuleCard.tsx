import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Download, FileSpreadsheet } from "lucide-react";
import {
  hasUnsupportedSheetFormat,
  SUPPORTED_SHEET_FORMAT,
  type ResolvedModuleEntry,
} from "../module-ui/registry";
import { downloadOfflineSnapshot } from "./api";
import { ModuleCardSurface } from "./ModuleCardSurface";
import type { RulesModule } from "./types";

// Local labels for the modules shipped or demonstrated in this Web app.
const descriptions = new Map([
  ["ta", "成立或加入分公司，扮演特工，执行外勤任务并处理异常。"],
  ["coc7", "创建调查员，加入守密人主持的调查，追踪线索，揭开真相。"],
  ["dice-chat", "自定义角色卡与规则，在沙盘上探索场景，与同伴聊天和掷骰。"],
]);

function playDescription(module: RulesModule, entry: ResolvedModuleEntry | null) {
  const label = module.id && descriptions.get(module.id);
  if (label) return label;
  if (entry?.kind === "generic-tables") return "浏览此规则模块的桌，加入跑团。";
  if (entry?.kind === "generic-sheets") return "创建和管理此规则模块的角色卡。";
  return null;
}

type ModuleCardProps = {
  agency: boolean;
  module: RulesModule;
  entry: ResolvedModuleEntry | null;
  name: string;
  canLaunch: boolean;
  canExportSnapshot: boolean;
};

export function ModuleCard({
  agency,
  module,
  entry,
  name,
  canLaunch,
  canExportSnapshot,
}: ModuleCardProps) {
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(
    null,
  );
  const running = module.state === "running";
  const appearance = running ? module.card : undefined;
  const description = running ? playDescription(module, entry) : null;
  const snapshotModule = running && module.offline && canExportSnapshot ? module.id : null;

  async function exportSnapshot(moduleId: string) {
    setExporting(true);
    setExportMessage(null);
    try {
      await downloadOfflineSnapshot(moduleId);
      setExportMessage({ kind: "ok", text: "已导出只读离线快照。" });
    } catch (error) {
      setExportMessage({ kind: "error", text: (error as Error).message });
    } finally {
      setExporting(false);
    }
  }

  return (
    <ModuleCardSurface
      agency={agency}
      moduleId={module.id}
      appearance={appearance}
      name={name}
      unavailable={!running}
    >
      <div className="module-card-heading">
        <div className="p-card-head">
          <h2>{name}</h2>
          {module.state === "failed" && <span className="p-badge danger">启动失败</span>}
          {module.state === "refused" && <span className="p-badge warn">已拒绝加载</span>}
        </div>
        <div className="p-chips">
          <span className="p-chip">{module.bundled ? "内置" : "选装"}</span>
          {entry?.to && canLaunch && <span className="p-chip">可发起新桌</span>}
        </div>
      </div>

      {description && <p className="module-card-description">{description}</p>}

      {!running && (
        <p className="p-alert warn module-card-message">
          {module.reason?.message ?? "模块不可用，无法进入。"}
        </p>
      )}
      {running && hasUnsupportedSheetFormat(module) && (
        <p className="p-alert warn module-card-message">
          当前客户端支持卡面格式 {SUPPORTED_SHEET_FORMAT}。请升级客户端以使用该模块的角色卡。
        </p>
      )}
      {running && !entry?.to && (
        <p className="p-alert module-card-message">此客户端暂无可用界面。</p>
      )}

      <div className="module-card-footer">
        {entry?.to && (
          <div className="p-actions">
            <Link className="p-btn primary small" to={entry.to} aria-label={`进入模块 ${name}`}>
              进入模块 <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
            {entry.kind === "generic-tables" && entry.sheetsTo && (
              <Link className="p-btn small" to={entry.sheetsTo}>
                <FileSpreadsheet size={14} aria-hidden="true" />
                我的角色卡
              </Link>
            )}
          </div>
        )}

        <details className="module-card-details">
          <summary>模块详情</summary>
          <dl className="module-card-metadata">
            <dt>模块 ID</dt>
            <dd>{module.id ?? "未提供"}</dd>
            {module.version && (
              <>
                <dt>模块版本</dt>
                <dd>{module.version}</dd>
              </>
            )}
            {module.sdk && (
              <>
                <dt>模块 SDK</dt>
                <dd>{module.sdk}</dd>
              </>
            )}
            {module.sheets && (
              <>
                <dt>卡面格式</dt>
                <dd>{module.sheets.format}</dd>
              </>
            )}
            {module.tables.generic && (
              <>
                <dt>桌类型</dt>
                <dd>{module.tables.kind ?? "table"}</dd>
              </>
            )}
            {module.reason && (
              <>
                <dt>错误代码</dt>
                <dd>{module.reason.code}</dd>
              </>
            )}
          </dl>

          {running && (
            <div className="p-chips module-card-capabilities">
              {entry?.to && <span className="p-chip">{entry.badge}</span>}
              {module.tables.chat && <span className="p-chip">桌内聊天</span>}
              {module.tables.board && <span className="p-chip">线索板</span>}
              {module.tables.rulebooks && <span className="p-chip">桌内规则书</span>}
              {module.tables.features?.autoCombat && <span className="p-chip">NPC 自律</span>}
              {module.dice.freeRolls && <span className="p-chip">自由骰</span>}
              {module.tables.openHosting.enabled && <span className="p-chip">开放多 GM</span>}
              <span className="p-chip">{snapshotModule ? "支持离线快照" : "暂不支持离线导出"}</span>
            </div>
          )}
          {snapshotModule && (
            <button
              type="button"
              className="p-btn small"
              disabled={exporting}
              onClick={() => void exportSnapshot(snapshotModule)}
            >
              <Download size={14} aria-hidden="true" />
              {exporting ? "导出中…" : "导出快照"}
            </button>
          )}
          {exportMessage && (
            <p className={`p-alert ${exportMessage.kind} module-card-message`} role="status">
              {exportMessage.text}
            </p>
          )}
        </details>
      </div>
    </ModuleCardSurface>
  );
}
