import { useState } from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../Auth";
import { resolveModuleEntry } from "../module-ui/registry";
import { ContinueRoom } from "./ContinueRoom";
import { DossierDesk, DossierFolder, DossierSteps, WarningMark } from "./HallDossier";
import { dossierCode, HALL_THEMES, useHallTheme, type HallTheme } from "./hall-theme";
import { ModuleCard } from "./ModuleCard";
import { usePlatform } from "./PlatformProvider";
import "./module-directory.css";

function HallThemePicker({
  value,
  onChange,
}: {
  value: HallTheme;
  onChange: (theme: HallTheme) => void;
}) {
  return (
    <fieldset className="hall-theme-picker">
      <legend>大厅主题</legend>
      <div className="hall-theme-options">
        {HALL_THEMES.map((theme) => (
          <label key={theme.id} title={theme.description}>
            <input
              type="radio"
              name="hall-theme"
              value={theme.id}
              checked={value === theme.id}
              onChange={() => onChange(theme.id)}
            />
            <span>{theme.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ModuleDirectory() {
  const { user, meLoaded, sessionGen, refreshMe } = useAuth();
  const [roomRefresh, setRoomRefresh] = useState(0);
  const { protocol, moduleList, modules, loading, error, hasCapability, refreshModules } =
    usePlatform();
  const { hallTheme, setHallTheme } = useHallTheme();
  const dossier = hallTheme === "dossier";
  const role = user?.role ?? "player";
  const canExportSnapshot = hasCapability("offline.snapshot-v1");
  const activeGrants = (user?.grants ?? []).filter(
    (grant) => grant.state === "available" || grant.state === "active",
  );
  const cards = modules.map((module) => ({ module, entry: resolveModuleEntry(module, role) }));
  const availableCount = cards.filter(({ entry }) => entry?.to).length;

  const content = (
    <>
      <div className="p-head module-directory-head">
        <div className="module-directory-title">
          {dossier && <WarningMark />}
          <div>
            {dossier && <p className="hall-kicker">AGENCYOS · 规则模块档案室</p>}
            <h1>模块大厅</h1>
            {moduleList && (
              <p>{availableCount ? `${availableCount} 个模块可用` : "暂无可进入的模块"}</p>
            )}
          </div>
        </div>
        <div className="p-actions">
          <HallThemePicker value={hallTheme} onChange={setHallTheme} />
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

      {dossier && <DossierSteps />}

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
        <>
          {dossier && (
            <div className="hall-section-head">
              <h2>规则模块档案</h2>
              <span>共 {cards.length} 份</span>
            </div>
          )}
          <div className="p-grid module-directory-grid">
            {cards.map(({ module, entry }, index) => {
              const name = module.name ?? module.id ?? `未加载模块 #${index + 1}`;
              const card = (
                <ModuleCard
                  key={module.id ?? `unloaded-${index}`}
                  module={module}
                  entry={entry}
                  name={name}
                  canLaunch={meLoaded && !!module.id && !!user?.canLaunch.includes(module.id)}
                  canExportSnapshot={canExportSnapshot}
                />
              );
              if (!dossier) return card;
              return (
                <DossierFolder
                  key={module.id ?? `unloaded-${index}`}
                  code={dossierCode(module.id, index)}
                  mark={module.state === "running" ? module.card?.accent : undefined}
                  label={`${name} · 规则模块`}
                >
                  {card}
                </DossierFolder>
              );
            })}
          </div>
        </>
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
    </>
  );

  return (
    <div className="module-directory" data-hall-theme={hallTheme}>
      {dossier ? <DossierDesk>{content}</DossierDesk> : content}
    </div>
  );
}
