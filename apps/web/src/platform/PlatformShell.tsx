import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { ArrowUpRight, Boxes, KeyRound, LogOut, Menu, Moon, Sun, X } from "lucide-react";
import agencyOsMark from "../assets/agency-os-mark.svg";
import { useAuth } from "../Auth";
import { usePlatformTheme } from "./theme";
import "./platform.css";

export function PlatformShell() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const { theme, isDark, toggleTheme } = usePlatformTheme();
  const location = useLocation();
  const role = user?.role ?? "player";
  const isPlatformGm = role === "gm";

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

  const activeGrants = (user?.grants ?? []).filter(
    (g) => g.state === "available" || g.state === "active",
  );

  return (
    <div className="platform-app" data-platform-theme={theme}>
      <aside className={`platform-sidebar ${open ? "is-open" : ""}`}>
        <Link to="/workspace" className="platform-brand">
          <img
            className="platform-brand-mark"
            src={agencyOsMark}
            width={40}
            height={35}
            alt=""
            aria-hidden="true"
          />
          <span className="platform-brand-text">
            <b>AgencyOS</b>
            <small>通用跑团平台</small>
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

        <div className="platform-nav-section">平台</div>
        <nav className="platform-nav" aria-label="平台导航">
          <NavLink end to="/workspace">
            <Boxes size={18} />
            模块大厅
          </NavLink>
          {isPlatformGm && (
            <NavLink to="/workspace/grants">
              <KeyRound size={18} />
              主持授权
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
                {activeGrants.length > 0 ? ` · ${activeGrants.length} 项主持授权` : ""}
              </small>
            </div>
          </div>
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
          <span className="platform-topbar-title">AgencyOS 通用工作区</span>
          <div className="platform-topbar-right">
            <Link to="/">
              平台首页 <ArrowUpRight size={13} />
            </Link>
          </div>
        </header>

        <main className="platform-page">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
