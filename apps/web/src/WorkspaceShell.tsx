import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  ArrowUpRight,
  Boxes,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  UserRound,
} from "lucide-react";
import { AgencyIcon } from "./agency/AgencyIcon";
import { LegalNotice } from "./agency/LegalNotice";
import { ImportantAnnouncementReminder } from "./Announcements";
import { useAuth } from "./Auth";
import { resolveModuleEntry } from "./module-ui/registry";
import { usePlatform } from "./platform/PlatformProvider";
import { Logo } from "./ui";

export function WorkspaceShell() {
  const { user, logout } = useAuth();
  const { modules } = usePlatform();
  const [open, setOpen] = useState(false);
  const gm = user?.role === "gm";
  const base = gm ? "/gm" : "/app";
  const hasTaGrant = (user?.grants ?? []).some(
    (g) => g.module === "ta" && (g.state === "available" || g.state === "active"),
  );
  const items: { path: string; label: string; icon: ReactNode }[] = [
    { path: "", label: "工作台", icon: <LayoutDashboard size={22} /> },
    {
      path: "/missions",
      label: gm || hasTaGrant ? "任务调度" : "外勤任务",
      icon: <AgencyIcon name="briefcase" />,
    },
    ...(gm
      ? [
          {
            path: "/characters",
            label: "特工档案室",
            icon: <AgencyIcon name="dossier" />,
          },
          {
            path: "/character",
            label: "我的特工卡",
            icon: <UserRound size={20} />,
          },
        ]
      : [
          {
            path: "/character",
            label: "我的角色卡",
            icon: <AgencyIcon name="dossier" />,
          },
        ]),
    { path: "/mail", label: "内部邮件", icon: <Mail size={22} /> },
    { path: "/announcements", label: "机构公告", icon: <AgencyIcon name="agent-alert" /> },
    {
      path: "/archives",
      label: gm || hasTaGrant ? "档案室（含 GM）" : "公开档案",
      icon: <AgencyIcon name="manual" />,
    },
  ];
  const otherModules = modules
    .filter((m) => m.id !== "ta")
    .map((m) => ({ module: m, entry: resolveModuleEntry(m, gm ? "gm" : "player") }))
    .filter((item) => item.entry !== null && item.entry.to !== null);

  // Page number on the spine: position of the current section in the menu.
  const { pathname } = useLocation();
  const folio =
    1 +
    Math.max(
      0,
      items.findIndex(({ path }) => path && pathname.startsWith(base + path)),
    );
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open]);
  return (
    <>
      {!gm && <ImportantAnnouncementReminder />}
      <div className="workspace">
        <aside className={`sidebar ${open ? "is-open" : ""}`}>
          <Link to="/workspace" className="side-brand">
            <Logo />
          </Link>
          <div className="side-label">{gm ? "管理层工作区" : "员工工作区"}</div>
          <nav>
            {items.map(({ path, label, icon }) => (
              <NavLink key={path} end={!path} to={base + path} onClick={() => setOpen(false)}>
                {icon}
                {label}
              </NavLink>
            ))}
            <NavLink to="/workspace" end onClick={() => setOpen(false)}>
              <Boxes size={20} />
              模块大厅
            </NavLink>
            {gm && (
              <NavLink to="/workspace/grants" onClick={() => setOpen(false)}>
                <KeyRound size={20} />
                主持授权
              </NavLink>
            )}
            {otherModules.map(({ module, entry }) =>
              entry?.to ? (
                <Link key={module.id} to={entry.to} onClick={() => setOpen(false)}>
                  <Layers size={18} />
                  {module.name ?? module.id}
                </Link>
              ) : null,
            )}
          </nav>
          <div className="sidebar-bottom">
            <div className="employee-badge">
              <span>{user?.displayName.slice(0, 1)}</span>
              <div>
                <b>{user?.displayName}</b>
                <small>
                  {gm ? "平台 GM · 总经理" : hasTaGrant ? "临时总经理 · 特工" : "外勤特工"}
                </small>
              </div>
            </div>
            <button onClick={logout}>
              <LogOut size={16} />
              安全退出
            </button>
          </div>
          <div className="side-folio" aria-hidden="true">
            <i />
            {folio}
          </div>
        </aside>
        {open && (
          <button className="sidebar-scrim" aria-label="关闭菜单" onClick={() => setOpen(false)} />
        )}
        <div className="workspace-main">
          <header className="workspace-bar">
            <button
              className="icon-button mobile-menu"
              onClick={() => setOpen(!open)}
              aria-label="切换菜单"
              aria-expanded={open}
            >
              <Menu />
            </button>
            <span>三角机构 / {gm ? "总经理管理系统" : "员工服务系统"}</span>
            <span>
              <i className="status-light" /> 已安全接入
            </span>
            <Link to="/workspace">
              模块大厅 <ArrowUpRight size={14} />
            </Link>
          </header>
          <main className="page">
            <Outlet />
          </main>
          <footer className="workspace-footer">
            <LegalNotice />
          </footer>
        </div>
      </div>
    </>
  );
}
