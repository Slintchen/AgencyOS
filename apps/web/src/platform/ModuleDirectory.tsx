import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  FileSpreadsheet,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "../Auth";
import {
  hasSupportedSheets,
  hasUnsupportedSheetFormat,
  resolveModuleEntry,
} from "../module-ui/registry";
import { downloadOfflineSnapshot } from "./api";
import { usePlatform } from "./PlatformProvider";
import type { RulesModule } from "./types";

function stateBadge(state: RulesModule["state"]) {
  if (state === "running") return <span className="p-badge ok">运行中</span>;
  if (state === "failed") return <span className="p-badge danger">启动失败</span>;
  return <span className="p-badge warn">已拒绝加载</span>;
}

export function ModuleDirectory() {
  const { user, meLoaded, refreshMe } = useAuth();
  const { protocol, moduleList, modules, loading, error, hasCapability, refreshModules } =
    usePlatform();
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(
    null,
  );
  const role = user?.role ?? "player";
  const canExportSnapshot = hasCapability("offline.snapshot-v1");
  const activeGrants = (user?.grants ?? []).filter(
    (g) => g.state === "available" || g.state === "active",
  );

  async function handleExport(moduleId: string) {
    setExporting(moduleId);
    setExportMessage(null);
    try {
      await downloadOfflineSnapshot(moduleId);
      setExportMessage({ kind: "ok", text: `已导出模块 ${moduleId} 的只读离线快照。` });
    } catch (e) {
      setExportMessage({ kind: "error", text: (e as Error).message });
    } finally {
      setExporting(null);
    }
  }

  return (
    <div>
      <div className="p-head">
        <div>
          <h1>模块大厅</h1>
          <p>
            选择已安装的规则模块开始跑团。
            {protocol ? ` 服务端契约 ${protocol.contractVersion}` : ""}
            {moduleList ? ` · 模块 SDK ${moduleList.sdk}` : ""}
          </p>
        </div>
        <div className="p-actions">
          {role === "gm" && (
            <Link className="p-btn" to="/workspace/grants">
              <KeyRound size={15} />
              管理主持授权
            </Link>
          )}
          <button
            type="button"
            className="p-btn"
            disabled={loading}
            onClick={() => {
              void refreshMe();
              void refreshModules();
            }}
          >
            <RefreshCw size={15} />
            刷新列表
          </button>
        </div>
      </div>

      {!meLoaded && (
        <div className="p-alert info">正在同步账号权限与主持授权，写操作将在同步完成后开放。</div>
      )}

      {error && <div className="p-alert error">{error}</div>}
      {exportMessage && <div className={`p-alert ${exportMessage.kind}`}>{exportMessage.text}</div>}

      {activeGrants.length > 0 && (
        <div className="p-alert info">
          你当前持有 {activeGrants.length} 项有效主持授权：
          {activeGrants
            .map(
              (g) =>
                `${g.module}（${g.tableId ? `指定桌 ${g.tableTitle ?? g.tableId}` : "可发起新桌"}）`,
            )
            .join("；")}
        </div>
      )}

      {loading && !modules.length ? (
        <div className="p-empty">正在读取服务端已安装的规则模块…</div>
      ) : !modules.length ? (
        <div className="p-empty">
          <h3>未发现已安装模块</h3>
          <p>服务端尚未返回任何规则模块清单。</p>
        </div>
      ) : (
        <div className="p-grid">
          {modules.map((mod, idx) => {
            const entry = resolveModuleEntry(mod, role);
            const running = mod.state === "running";
            const unsupportedFormat = running && hasUnsupportedSheetFormat(mod);
            const supportsSheets = running && hasSupportedSheets(mod);
            const canLaunch = meLoaded && !!mod.id && (user?.canLaunch ?? []).includes(mod.id);
            const offlineReady = running && mod.offline && canExportSnapshot && !!mod.id;

            return (
              <section
                key={mod.id ?? `unloaded-${idx}`}
                className={`p-card ${running ? "" : "muted"}`}
                aria-label={mod.name ?? mod.id ?? `模块 ${idx + 1}`}
              >
                <div className="p-card-head">
                  <div>
                    <h2>{mod.name ?? mod.id ?? `未加载模块 #${idx + 1}`}</h2>
                    <small style={{ color: "var(--p-subtle)" }}>
                      {mod.id ? `id: ${mod.id}` : "无 id"}
                      {mod.version ? ` · v${mod.version}` : ""}
                      {mod.sdk ? ` · SDK ${mod.sdk}` : ""}
                      {mod.bundled ? " · 内置" : " · 已安装"}
                    </small>
                  </div>
                  {stateBadge(mod.state)}
                </div>

                {running ? (
                  <div className="p-chips">
                    {entry && <span className="p-chip">{entry.badge}</span>}
                    {mod.tables.generic && (
                      <span className="p-chip">通用桌（{mod.tables.kind ?? "table"}）</span>
                    )}
                    {supportsSheets && <span className="p-chip">卡面格式 1</span>}
                    {mod.dice.freeRolls && <span className="p-chip">自由骰</span>}
                    {mod.tables.openHosting.enabled && <span className="p-chip">开放多 GM</span>}
                    {canLaunch && <span className="p-chip">可发起新桌</span>}
                    <span className="p-chip">
                      {offlineReady ? "支持离线快照导出" : "暂不支持离线导出"}
                    </span>
                  </div>
                ) : (
                  <div className="p-alert warn" style={{ marginBottom: 0 }}>
                    <AlertTriangle size={14} style={{ verticalAlign: "middle", marginRight: 6 }} />
                    {mod.reason
                      ? `${mod.reason.code}：${mod.reason.message}`
                      : "模块不可用，无法进入。"}
                  </div>
                )}

                {unsupportedFormat && (
                  <div className="p-alert warn" style={{ marginBottom: 0 }}>
                    该模块声明了卡面格式 {mod.sheets?.format}，当前客户端仅支持格式
                    1，请升级客户端以绘制角色卡。
                  </div>
                )}

                {running && entry?.kind === "unsupported" && (
                  <div className="p-alert" style={{ marginBottom: 0 }}>
                    此客户端暂无可用界面。
                  </div>
                )}

                {running && (
                  <div className="p-actions" style={{ marginTop: "auto" }}>
                    {entry?.to && (
                      <Link className="p-btn primary small" to={entry.to}>
                        {entry.kind === "dedicated"
                          ? "进入专属界面"
                          : entry.kind === "generic-tables"
                            ? "进入通用桌"
                            : "管理角色卡"}
                        <ArrowUpRight size={14} />
                      </Link>
                    )}
                    {entry?.kind === "generic-tables" && entry.sheetsTo && (
                      <Link className="p-btn small" to={entry.sheetsTo}>
                        <FileSpreadsheet size={14} />
                        我的角色卡
                      </Link>
                    )}
                    {offlineReady && mod.id && (
                      <button
                        type="button"
                        className="p-btn small"
                        disabled={exporting === mod.id}
                        onClick={() => void handleExport(mod.id!)}
                      >
                        <Download size={14} />
                        {exporting === mod.id ? "导出中…" : "导出快照"}
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
