import { createContext, useContext, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useParams } from "react-router-dom";
import {
  ArrowLeft,
  FileSpreadsheet,
  Gamepad2,
  Layers,
  LayoutList,
  Menu,
  Moon,
  Puzzle,
  Sun,
  X,
} from "lucide-react";
import { useAuth } from "../Auth";
import { hasSupportedSheets } from "../module-ui/registry";
import { usePlatform } from "./PlatformProvider";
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
  }, [report, moduleId]);
}

export function GenericModuleShell() {
  const { moduleId: paramModuleId } = useParams();
  const { user } = useAuth();
  const { moduleById } = usePlatform();
  const { theme, isDark, toggleTheme } = usePlatformTheme();
  const [open, setOpen] = useState(false);
  const [reportedModuleId, setReportedModuleId] = useState<string | undefined>(undefined);
  const location = useLocation();

  const activeModuleId = paramModuleId ?? reportedModuleId;
  const activeModule = moduleById(activeModuleId);
  const isPixelTroupe = isCustomTroupeModule(activeModule);
  const supportsSheets = !!activeModule && hasSupportedSheets(activeModule);
  const role = user?.role ?? "player";
  const isPlatformGm = role === "gm";
  const moduleGrants = (user?.grants ?? []).filter(
    (g) => g.module === activeModuleId && (g.state === "available" || g.state === "active"),
  );
  const canManageTemplates =
    isPixelTroupe &&
    (isPlatformGm || moduleGrants.length > 0 || (user?.canLaunch ?? []).includes("dice-chat"));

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
  const tablesHref = activeModuleId
    ? `/workspace/modules/${encodeURIComponent(activeModuleId)}/tables`
    : "/workspace";
  const sheetsHref = activeModuleId
    ? `/workspace/modules/${encodeURIComponent(activeModuleId)}/sheets`
    : null;

  const templatesHref = isPixelTroupe
    ? `/workspace/modules/${encodeURIComponent(activeModuleId!)}/templates`
    : null;

  return (
    <GenericModuleShellContext.Provider value={setReportedModuleId}>
      <div
        className={`platform-app ${isPixelTroupe ? "is-pixel" : ""}`}
        data-platform-theme={theme}
      >
        <aside className={`platform-sidebar ${open ? "is-open" : ""}`}>
          <Link to={tablesHref} className="platform-brand">
            <span className="platform-module-emblem" aria-hidden="true">
              {isPixelTroupe ? <Gamepad2 size={19} /> : <Layers size={19} />}
            </span>
            <span className="platform-brand-text">
              <b>{moduleTitle}</b>
              <small>
                {isPixelTroupe
                  ? "像素桌游 · 自定义卡面"
                  : activeModule?.version
                    ? `v${activeModule.version} · 通用模块`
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

          <div className="platform-nav-section">{isPixelTroupe ? "通用团" : "模块功能"}</div>
          <nav className="platform-nav" aria-label="模块导航">
            {activeModuleId && (
              <NavLink to={tablesHref}>
                <LayoutList size={17} />
                <span>桌列表</span>
              </NavLink>
            )}
            {canManageTemplates && templatesHref && (
              <NavLink to={templatesHref}>
                <Puzzle size={17} />
                <span>角色卡样板</span>
              </NavLink>
            )}
            {!isPixelTroupe && supportsSheets && sheetsHref && (
              <NavLink to={sheetsHref}>
                <FileSpreadsheet size={17} />
                <span>角色卡</span>
              </NavLink>
            )}
          </nav>

          <div className="platform-sidebar-footer">
            <div className="platform-user-box">
              <span className="platform-avatar">{user?.displayName.slice(0, 1) ?? "?"}</span>
              <div>
                <b>{user?.displayName}</b>
                <small>
                  {isPlatformGm ? "平台 GM" : "玩家"}
                  {moduleGrants.length > 0 ? ` · 持本模块授权` : ""}
                </small>
              </div>
            </div>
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
          </header>

          <main className="platform-page">
            <Outlet />
          </main>
        </div>
      </div>
    </GenericModuleShellContext.Provider>
  );
}
