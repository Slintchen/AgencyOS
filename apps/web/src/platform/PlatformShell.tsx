import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  ArrowUpRight,
  Boxes,
  FileSpreadsheet,
  KeyRound,
  Layers,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import { useAuth } from "../Auth";
import { resolveModuleEntry } from "../module-ui/registry";
import { usePlatform } from "./PlatformProvider";
import "./platform.css";

export function PlatformShell() {
  const { user, logout } = useAuth();
  const { modules } = usePlatform();
  const [open, setOpen] = useState(false);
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

  const runningEntries = modules
    .map((m) => ({ module: m, entry: resolveModuleEntry(m, role) }))
    .filter((item) => item.entry !== null && item.entry.to !== null);

  const activeGrants = (user?.grants ?? []).filter(
    (g) => g.state === "available" || g.state === "active",
  );

  return (
    <div className="platform-app">
      <aside className={`platform-sidebar ${open ? "is-open" : ""}`}>
        <Link to="/workspace" className="platform-brand">
          <span className="platform-brand-mark" aria-hidden="true">
            A
          </span>
          <span className="platform-brand-text">
            <b>AgencyOS</b>
            <small>通用跑团平台</small>
          </span>
        </Link>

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

        <div className="platform-nav-section">可用规则模块</div>
        <nav className="platform-nav" aria-label="规则模块">
          {runningEntries.length ? (
            runningEntries.map(({ module, entry }) => {
              if (!entry || !entry.to) return null;
              return (
                <div key={module.id ?? module.name}>
                  <NavLink to={entry.to}>
                    <Layers size={17} />
                    <span>{module.name ?? module.id}</span>
                    <span className="platform-nav-tag">
                      {entry.kind === "dedicated" ? "专属" : "通用"}
                    </span>
                  </NavLink>
                  {entry.kind === "generic-tables" && entry.sheetsTo && (
                    <NavLink to={entry.sheetsTo} style={{ paddingLeft: 32, fontSize: 13 }}>
                      <FileSpreadsheet size={15} />
                      <span>角色卡</span>
                    </NavLink>
                  )}
                </div>
              );
            })
          ) : (
            <span className="platform-nav-item" style={{ fontSize: 13 }}>
              暂无可用模块
            </span>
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
