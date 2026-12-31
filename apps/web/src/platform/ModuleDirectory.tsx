import { useState } from "react";
import type { ReactNode } from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../Auth";
import { resolveModuleEntry } from "../module-ui/registry";
import { ContinueRoom } from "./ContinueRoom";
import { SocialEntry } from "./social/Entry";
import { HallBoard } from "./HallBoard";
import { dossierCode } from "./dossier";
import { DossierDesk, DossierFolder, DossierSteps, WarningMark } from "./HallDossier";
import { ModuleCard } from "./ModuleCard";
import { usePlatform } from "./PlatformProvider";
import { usePlatformTheme } from "./theme";
import { lookStyle, useThemeStylesheet } from "./themes/look";
import { ThemePicker } from "./themes/ThemePicker";
import { useHallTheme } from "./themes/useThemes";
import "../fonts.css";
import { isAgencyTheme } from "./themes/resolve";
import "./module-directory.css";
import "./themes/agency-hall.css";

export function ModuleDirectory() {
  const { user, meLoaded, sessionGen, refreshMe } = useAuth();
  const [roomRefresh, setRoomRefresh] = useState(0);
  const { protocol, moduleList, modules, loading, error, hasCapability, refreshModules } =
    usePlatform();
  const { theme, ready } = useHallTheme();
  const agency = isAgencyTheme(theme);
  const { isDark } = usePlatformTheme();
  useThemeStylesheet(theme);
  const hall = theme?.hall ?? { layout: "grid" as const };
  // The wall around the hall (palette.background) is drawn by PlatformShell.
  const look = lookStyle(hall, isDark);
  const role = user?.role ?? "player";
  const canExportSnapshot = hasCapability("offline.snapshot-v1");
  const activeGrants = (user?.grants ?? []).filter(
    (grant) => grant.state === "available" || grant.state === "active",
  );
  const cards = modules.map((module) => ({ module, entry: resolveModuleEntry(module, role) }));
  const availableCount = cards.filter(({ entry }) => entry?.to).length;

  const head = (
    <div className="p-head module-directory-head">
      <div className="module-directory-title">
        {hall.layout === "dossier" && <WarningMark />}
        <div>
          {hall.kicker && <p className="hall-kicker">{hall.kicker}</p>}
          <h1>{hall.title ?? "模块大厅"}</h1>
          {moduleList && !agency && (
            <p>{availableCount ? `${availableCount} 个模块可用` : "暂无可进入的模块"}</p>
          )}
          {hall.intro && <p className="hall-intro">{hall.intro}</p>}
        </div>
      </div>
      <div className="p-actions">
        <SocialEntry key={sessionGen} />
        <ThemePicker className="p-btn" />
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
  );

  const notices = (
    <>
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
                `${grant.module}（${grant.tableId ? `指定桌 ${grant.tableTitle ?? grant.tableId}` : user?.canLaunch.includes(grant.module) ? "可发起新桌" : "新桌授权暂停使用"}）`,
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
    </>
  );

  const placeholder =
    loading && !cards.length ? (
      <div className="p-empty">正在读取服务端已安装的规则模块…</div>
    ) : !cards.length ? (
      <div className="p-empty">
        <h3>未发现已安装模块</h3>
        <p>服务端尚未返回任何规则模块清单。</p>
      </div>
    ) : null;

  const moduleCards = cards.map(({ module, entry }, index) => {
    const name = module.name ?? module.id ?? `未加载模块 #${index + 1}`;
    const key = module.id ?? `unloaded-${index}`;
    const node = (
      <ModuleCard
        key={key}
        module={module}
        entry={entry}
        name={name}
        canLaunch={meLoaded && !!module.id && !!user?.canLaunch.includes(module.id)}
        canExportSnapshot={canExportSnapshot}
      />
    );
    return { key, name, module, index, node };
  });

  const version = (protocol || moduleList) && (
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
  );

  let content: ReactNode;
  if (!ready) content = <div className="p-empty">正在加载大厅主题…</div>;
  else if (hall.layout === "board")
    content = (
      <HallBoard
        config={hall}
        head={head}
        notices={notices}
        cards={placeholder ? null : moduleCards}
        body={placeholder}
        footer={version}
      />
    );
  else if (hall.layout === "dossier")
    content = (
      <DossierDesk>
        {head}
        <DossierSteps steps={hall.steps ?? []} />
        {notices}
        {placeholder ?? (
          <>
            <div className="hall-section-head">
              <h2>规则模块档案</h2>
              <span>共 {cards.length} 份</span>
            </div>
            <div className="p-grid module-directory-grid">
              {moduleCards.map(({ key, name, module, index, node }) => (
                <DossierFolder
                  key={key}
                  code={dossierCode(module.id, index)}
                  mark={module.state === "running" ? module.card?.accent : undefined}
                  label={`${name} · 规则模块`}
                >
                  {node}
                </DossierFolder>
              ))}
            </div>
          </>
        )}
        {version}
      </DossierDesk>
    );
  else
    content = (
      <>
        {head}
        {notices}
        {agency && (
          <div className="agency-section-head">
            <h2>规则模块</h2>
            {moduleList && (
              <span>
                {availableCount} 个可用
                {availableCount !== cards.length && ` · ${cards.length - availableCount} 个不可用`}
              </span>
            )}
          </div>
        )}
        {placeholder ?? (
          <div className="p-grid module-directory-grid">{moduleCards.map(({ node }) => node)}</div>
        )}
        {version}
      </>
    );

  const folder = hall.layout === "dossier" ? hall.folder : undefined;
  return (
    <div
      className="module-directory"
      data-hall-layout={ready ? hall.layout : undefined}
      data-theme={theme?.id}
      style={folder ? { ...look, ["--theme-folder" as string]: folder } : look}
    >
      {content}
    </div>
  );
}
