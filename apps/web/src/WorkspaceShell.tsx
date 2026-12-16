import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { ArrowLeft, LayoutDashboard, Mail, Menu, UserRound } from "lucide-react";
import { AgencyIcon } from "./agency/AgencyIcon";
import { LegalNotice } from "./agency/LegalNotice";
import { ImportantAnnouncementReminder } from "./Announcements";
import { useEmployee, useCompany } from "./Company";
import { SidebarAccountId, SidebarSignature } from "./platform/SidebarSignature";
import { Logo } from "./ui";

export function WorkspaceShell() {
  const { user } = useEmployee();
  const [open, setOpen] = useState(false);
  const company = useCompany();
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
    { path: "/announcements", label: "内部公告", icon: <AgencyIcon name="agent-alert" /> },
    {
      path: "/archives",
      label: gm || hasTaGrant ? "档案室（含 GM）" : "公开档案",
      icon: <AgencyIcon name="manual" />,
    },
  ];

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
          <Link to={base} className="side-brand">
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
          </nav>
          <div className="sidebar-bottom">
            {user && (
              <Link
                className="employee-badge"
                to="/workspace/profile"
                onClick={() => setOpen(false)}
                aria-label={`个人资料 ${user.displayName}`}
              >
                <span aria-hidden="true">{Array.from(user.displayName)[0] ?? "?"}</span>
                <div>
                  <b>{user.displayName}</b>
                  <SidebarSignature signature={user.signature} />
                  <SidebarAccountId id={user.id} player={!gm} />
                  <small>
                    {gm
                      ? company?.id === "hq"
                        ? "平台 GM · 总经理"
                        : "分公司总经理"
                      : hasTaGrant
                        ? "临时总经理 · 特工"
                        : "外勤特工"}
                  </small>
                </div>
              </Link>
            )}
            <Link to={`/ta/branches/${company?.id ?? "hq"}`}>公司官网</Link>
            <Link to="/ta/branches">切换公司</Link>
            <Link to="/workspace" onClick={() => setOpen(false)}>
              <ArrowLeft size={16} />
              返回模块大厅
            </Link>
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
            <span>
              {company?.name ?? "三角机构"} / {gm ? "总经理管理系统" : "员工服务系统"}
            </span>
            <span>
              <i className="status-light" /> 已安全接入
            </span>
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
