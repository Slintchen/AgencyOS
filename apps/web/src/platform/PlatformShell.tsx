import { InstallApp } from "./InstallApp";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  ArrowUpRight,
  Boxes,
  BookOpen,
  LibraryBig,
  Dices,
  KeyRound,
  LogOut,
  Map,
  Menu,
  Moon,
  PersonStanding,
  Settings,
  Smartphone,
  Sun,
  X,
} from "lucide-react";
import agencyLogo from "../assets/run/logo.webp";
import { isAgencyTheme } from "./themes/resolve";
import agencyOsMark from "../assets/agency-os-mark.svg";
import { useAuth } from "../Auth";
import { PlatformProfileLink } from "./PlatformProfileLink";
import { usePlatformTheme } from "./theme";
import { pageStyle, shellLook, shellStyle, useThemeStylesheet } from "./themes/look";
import { useHallTheme } from "./themes/useThemes";
import "./platform.css";
import "./themes/agency-shell.css";

/**
 * The hall theme's look on the rest of the workspace, so a themed hall never sits in the
 * standard frame: the sidebar and the top bar take it on every page, and the other pages
 * (profile, host grants) sit on a sheet of the hall's paper against its wall.
 */
function useShellTheme(isDark: boolean, onHall: boolean) {
  const { theme: themed } = useHallTheme();
  useThemeStylesheet(themed);
  const agency = isAgencyTheme(themed);
  const look = shellLook(themed?.hall);
  const typed = !!look?.typography;
  useEffect(() => {
    // The type families a theme names (old-style, typewriter, serif) are web fonts.
    if (typed) void import("../fonts.css");
  }, [typed]);
  const { style, tone } = shellStyle(look, isDark);
  const frame =
    themed && (tone || Object.keys(style).length)
      ? { "data-shell-theme": themed.id, "data-shell-tone": tone, style }
      : {};
  const page = pageStyle(themed?.hall, isDark);
  // The hall draws its own background image; the other pages show it on the wall.
  const wall = onHall ? { backgroundColor: page.wall.backgroundColor } : page.wall;
  const sheet =
    themed && !onHall && (Object.keys(page.wall).length || Object.keys(page.paper).length)
      ? { "data-page-theme": themed.id, "data-page-tone": page.tone, style: page.paper }
      : {};
  return { agency, id: themed?.id, frame, wall: themed ? wall : undefined, sheet };
}

export function PlatformShell() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const { theme, isDark, toggleTheme } = usePlatformTheme();
  const location = useLocation();
  const onHall = location.pathname.replace(/\/+$/, "") === "/workspace";
  const shell = useShellTheme(isDark, onHall);
  const role = user?.role ?? "player";
  const isPlatformGm = role === "gm";

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const activeGrants = (user?.grants ?? []).filter(
    (g) => g.state === "available" || g.state === "active",
  );

  const themeToggle = (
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
  );

  return (
    <div
      className={`platform-app${shell.agency ? " agency-workspace" : ""}`}
      data-on-hall={onHall || undefined}
      data-platform-theme={theme}
      data-theme={shell.id}
    >
      <aside
        id="platform-navigation"
        className={`platform-sidebar ${open ? "is-open" : ""}`}
        {...shell.frame}
      >
        {open && (
          <button
            type="button"
            ref={closeButton}
            className="platform-menu-btn platform-nav-close"
            aria-label="收起导航"
            onClick={() => {
              setOpen(false);
              menuButton.current?.focus();
            }}
          >
            <X size={18} />
          </button>
        )}
        <Link to="/workspace" className="platform-brand" onClick={() => setOpen(false)}>
          <img
            className="platform-brand-mark"
            src={shell.agency ? agencyLogo : agencyOsMark}
            width={40}
            height={35}
            alt=""
            aria-hidden="true"
          />
          <span className="platform-brand-text">
            <b>AgencyOS</b>
            <small>{shell.agency ? "开源跑团平台" : "通用跑团平台"}</small>
          </span>
        </Link>

        {!shell.agency && themeToggle}
        {!shell.agency && <div className="platform-nav-section">平台</div>}
        <nav className="platform-nav" aria-label="平台导航" onClick={() => setOpen(false)}>
          <NavLink end to="/workspace">
            <Boxes size={18} />
            模块大厅
          </NavLink>
          <NavLink to="/mobile" className="mobile-entry">
            <Smartphone size={18} />
            手机版
          </NavLink>
          <a href="/studio-lab.html">
            <BookOpen size={18} />
            剧本工作室
          </a>
          <NavLink to="/workspace/store">
            <LibraryBig size={18} />
            剧本商店
          </NavLink>
          <NavLink to="/workspace/map-editor">
            <Map size={18} />
            地图编辑器
          </NavLink>
          <NavLink to="/workspace/tokens">
            <PersonStanding size={18} />
            沙盘棋子目录
          </NavLink>
          <NavLink to="/workspace/dice-bots">
            <Dices size={18} />
            我的骰娘
          </NavLink>
          {isPlatformGm && (
            <NavLink to="/workspace/settings">
              <Settings size={18} />
              系统设置
            </NavLink>
          )}
          {isPlatformGm && (
            <NavLink to="/workspace/grants">
              <KeyRound size={18} />
              主持授权
            </NavLink>
          )}
        </nav>

        {shell.agency && themeToggle}
        <div className="platform-sidebar-footer">
          <PlatformProfileLink
            grantNote={activeGrants.length ? `${activeGrants.length} 项主持授权` : undefined}
          />
          <button type="button" className="p-btn small" onClick={logout}>
            <LogOut size={15} />
            退出登录
          </button>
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

      <div className="platform-main-wrap" style={shell.wall}>
        <header className="platform-topbar" {...shell.frame}>
          <button
            type="button"
            className="platform-menu-btn"
            ref={menuButton}
            aria-controls="platform-navigation"
            aria-label="切换侧边菜单"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
          <span className="platform-topbar-title">
            {shell.agency ? (
              <>
                <span className="agency-mobile-brand">AgencyOS</span>
                <span className="agency-desktop-brand">平台工作区</span>
              </>
            ) : (
              "AgencyOS 通用工作区"
            )}
          </span>
          <div className="platform-topbar-right">
            <InstallApp />
            {shell.agency && <Link to="/about">关于与署名</Link>}
            <Link to="/">
              平台首页 <ArrowUpRight size={13} />
            </Link>
          </div>
        </header>

        <main className="platform-page" {...shell.sheet}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
