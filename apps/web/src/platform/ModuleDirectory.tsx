import { useState } from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../Auth";
import { resolveModuleEntry } from "../module-ui/registry";
import { ContinueRoom } from "./ContinueRoom";
import { ModuleCard } from "./ModuleCard";
import { usePlatform } from "./PlatformProvider";
import "./module-directory.css";

export function ModuleDirectory() {
  const { user, meLoaded, sessionGen, refreshMe } = useAuth();
  const [roomRefresh, setRoomRefresh] = useState(0);
  const { protocol, moduleList, modules, loading, error, hasCapability, refreshModules } =
    usePlatform();
  const role = user?.role ?? "player";
  const canExportSnapshot = hasCapability("offline.snapshot-v1");
  const activeGrants = (user?.grants ?? []).filter(
    (grant) => grant.state === "available" || grant.state === "active",
  );
  const cards = modules.map((module) => ({ module, entry: resolveModuleEntry(module, role) }));
  const availableCount = cards.filter(({ entry }) => entry?.to).length;

  return (
    <div className="module-directory">
      <div className="p-head">
        <div>
          <h1>模块大厅</h1>
          {moduleList && (
            <p>{availableCount ? `${availableCount} 个模块可用` : "暂无可进入的模块"}</p>
          )}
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
              setRoomRefresh((version) => version + 1);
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

      {activeGrants.length > 0 && (
        <div className="p-alert info">
          你当前持有 {activeGrants.length} 项有效主持授权：
          {activeGrants
            .map(
              (grant) =>
                `${grant.module}（${grant.tableId ? `指定桌 ${grant.tableTitle ?? grant.tableId}` : "可发起新桌"}）`,
            )
            .join("；")}
        </div>
      )}

      {user && meLoaded && (
        <ContinueRoom
          key={`${user.id}:${sessionGen}`}
          userId={user.id}
          sessionGen={sessionGen}
          refreshVersion={roomRefresh}
        />
      )}

      {loading && !cards.length ? (
        <div className="p-empty">正在读取服务端已安装的规则模块…</div>
      ) : !cards.length ? (
        <div className="p-empty">
          <h3>未发现已安装模块</h3>
          <p>服务端尚未返回任何规则模块清单。</p>
        </div>
      ) : (
        <div className="p-grid module-directory-grid">
          {cards.map(({ module, entry }, index) => (
            <ModuleCard
              key={module.id ?? `unloaded-${index}`}
              module={module}
              entry={entry}
              name={module.name ?? module.id ?? `未加载模块 #${index + 1}`}
              canLaunch={meLoaded && !!module.id && !!user?.canLaunch.includes(module.id)}
              canExportSnapshot={canExportSnapshot}
            />
          ))}
        </div>
      )}

      {(protocol || moduleList) && (
        <details className="module-directory-version">
          <summary>平台版本</summary>
          <dl className="module-card-metadata">
            {protocol && (
              <>
                <dt>服务端契约</dt>
                <dd>{protocol.contractVersion}</dd>
              </>
            )}
            {moduleList && (
              <>
                <dt>模块 SDK</dt>
                <dd>{moduleList.sdk}</dd>
              </>
            )}
          </dl>
        </details>
      )}
    </div>
  );
}
