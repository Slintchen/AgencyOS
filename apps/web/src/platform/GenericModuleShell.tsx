import { createContext, useContext, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useParams } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  FileSpreadsheet,
  Gamepad2,
  Layers,
  LayoutDashboard,
  LayoutList,
  Menu,
  Moon,
  Puzzle,
  Sun,
  X,
} from "lucide-react";
import { useAuth } from "../Auth";
import { hasDungeonOverview, hasSupportedSheets } from "../module-ui/registry";
import { hasArchive } from "./dungeon/archive/availability";
import { usePlatform } from "./PlatformProvider";
import { PlatformProfileLink } from "./PlatformProfileLink";
import { usePlatformTheme } from "./theme";
import { isCustomTroupeModule } from "./troupe/types";
import "./platform.css";
import "./pixel.css";

const GenericModuleShellContext = createContext<((moduleId: string | undefined) => void) | null>(
  null,
);

/** Lets table/sheet detail pages (whose URL has no `:moduleId`) report their module to the shell. */
export function useReportGenericModule(moduleId: string | undefined) {
  const report = useContext(GenericModuleShellContext);
  useEffect(() => {
    if (!report || !moduleId) return;
    report(moduleId);
    return () => report(undefined);
  }, [report, moduleId]);
}

export function GenericModuleShell() {
  const { moduleId: paramModuleId, tableId, sheetId } = useParams();
  const { user } = useAuth();
  const { moduleById, hasCapability } = usePlatform();
  const { theme, isDark, toggleTheme } = usePlatformTheme();
  const [open, setOpen] = useState(false);
  const [reportedModuleId, setReportedModuleId] = useState<string | undefined>(undefined);
  const location = useLocation();

  const activeModuleId = paramModuleId ?? reportedModuleId;
  const activeModule = moduleById(activeModuleId);
  const isPixelTroupe = isCustomTroupeModule(activeModule);
  const isDungeon =
    !isPixelTroupe && activeModule?.capabilities.includes(`${activeModule.id}.pixel-dungeon-v1`);
  const nonCommercial = activeModule?.capabilities.includes(`${activeModule.id}.nc-sa-v1`);
  useEffect(() => {
    if (isDungeon) void import("./dungeon/styles");
  }, [isDungeon]);
  const supportsSheets = !!activeModule && hasSupportedSheets(activeModule);
  const moduleGrants = (user?.grants ?? []).filter(
    (g) => g.module === activeModuleId && (g.state === "available" || g.state === "active"),
  );

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const moduleTitle = activeModule?.name ?? activeModuleId ?? "规则模块";
  const encodedMod = activeModuleId ? encodeURIComponent(activeModuleId) : null;
  const overviewHref =
    (isPixelTroupe || hasDungeonOverview(activeModule)) && encodedMod
      ? `/workspace/modules/${encodedMod}/overview`
      : null;
  const tablesHref = encodedMod ? `/workspace/modules/${encodedMod}/tables` : "/workspace";
  const bookshelfHref =
    isPixelTroupe && encodedMod ? `/workspace/modules/${encodedMod}/bookshelf` : null;
  const sheetsHref = encodedMod ? `/workspace/modules/${encodedMod}/sheets` : null;
  const templatesHref =
    isPixelTroupe && encodedMod ? `/workspace/modules/${encodedMod}/templates` : null;

  return (
    <GenericModuleShellContext.Provider value={setReportedModuleId}>
      <div
        className={`platform-app ${isPixelTroupe ? "is-pixel" : isDungeon ? "pixel-dungeon" : ""}`}
        data-platform-theme={theme}
        data-dungeon-index={isDungeon && paramModuleId ? true : undefined}
      >
        <aside className={`platform-sidebar ${open ? "is-open" : ""}`}>
          <Link to={overviewHref ?? tablesHref} className="platform-brand">
            <span className="platform-module-emblem" aria-hidden="true">
              {isPixelTroupe ? <Gamepad2 size={19} /> : !isDungeon && <Layers size={19} />}
            </span>
            <span className="platform-brand-text">
              <b>{moduleTitle}</b>
              <small>
                {isPixelTroupe
                  ? activeModule?.tables.openHosting.enabled
                    ? "像素桌游 · 平级开桌制卡"
                    : "像素桌游 · 通用团"
                  : activeModule?.version
                    ? `v${activeModule.version} · ${isDungeon ? "像素地下城" : "通用模块"}`
                    : "通用规则模块"}
              </small>
            </span>
          </Link>

          <button
            type="button"
            className="platform-theme-toggle"
            aria-pressed={isDark}
            onClick={toggleTheme}
          >
            {isDark ? <Sun size={16} /> : <Moon size={16} />}
            <span>{isDark ? "切换日间模式" : "切换夜间模式"}</span>
            <span className={`platform-theme-pill ${isDark ? "is-dark" : ""}`} aria-hidden="true">
              <span className="platform-theme-thumb" />
            </span>
          </button>

          <div className="platform-nav-section">
            {isPixelTroupe ? "通用团" : isDungeon ? "冒险营地" : "模块功能"}
          </div>
          <nav className="platform-nav" aria-label="模块导航">
            {overviewHref && (
              <NavLink to={overviewHref}>
                {isDungeon ? (
                  <span className="dungeon-icon dungeon-keep" aria-hidden="true" />
                ) : (
                  <LayoutDashboard size={17} />
                )}
                <span>{isPixelTroupe ? "总览工作台" : "冒险总览"}</span>
              </NavLink>
            )}
            {activeModuleId && (
              <NavLink to={tablesHref} className={isDungeon && tableId ? "active" : undefined}>
                {isDungeon ? (
                  <span className="dungeon-icon" aria-hidden="true" />
                ) : (
                  <LayoutList size={17} />
                )}
                <span>桌列表</span>
              </NavLink>
            )}
            {bookshelfHref && (
              <NavLink to={bookshelfHref}>
                <BookOpen size={17} />
                <span>已持有角色卡</span>
              </NavLink>
            )}
            {templatesHref && (
              <NavLink to={templatesHref}>
                <Puzzle size={17} />
                <span>角色卡样板</span>
              </NavLink>
            )}
            {!isPixelTroupe && supportsSheets && sheetsHref && (
              <NavLink to={sheetsHref} className={isDungeon && sheetId ? "active" : undefined}>
                {isDungeon ? (
                  <span className="dungeon-icon dungeon-knight" aria-hidden="true" />
                ) : (
                  <FileSpreadsheet size={17} />
                )}
                <span>角色卡</span>
              </NavLink>
            )}
            {encodedMod && hasArchive(activeModule, hasCapability) && (
              <NavLink to={`/workspace/modules/${encodedMod}/archive`}>
                {isDungeon ? (
                  <span className="dungeon-icon dungeon-book" aria-hidden="true" />
                ) : (
                  <BookOpen size={19} aria-hidden="true" />
                )}
                <span>档案馆</span>
              </NavLink>
            )}
          </nav>

          <div className="platform-sidebar-footer">
            <PlatformProfileLink grantNote={moduleGrants.length ? "持本模块授权" : undefined} />
            <Link className="p-btn small" to="/workspace">
              <ArrowLeft size={15} />
              返回模块大厅
            </Link>
          </div>
        </aside>

        {open && (
          <button
            type="button"
            className="platform-scrim"
            aria-label="关闭侧边菜单"
            onClick={() => setOpen(false)}
          />
        )}

        <div className="platform-main-wrap">
          <header className="platform-topbar">
            <button
              type="button"
              className="platform-menu-btn"
              aria-label="切换侧边菜单"
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <X size={18} /> : <Menu size={18} />}
            </button>
            <span className="platform-topbar-title">{moduleTitle}</span>
            {nonCommercial && (
              <span className="platform-topbar-right">非商业使用 · 相同方式共享</span>
            )}
          </header>

          <main className="platform-page">
            <Outlet />
          </main>
        </div>
      </div>
    </GenericModuleShellContext.Provider>
  );
}
