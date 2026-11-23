import { useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import {
  Archive,
  ArrowUpRight,
  BookOpen,
  BriefcaseBusiness,
  LayoutDashboard,
  LogOut,
  Mail,
  Megaphone,
  Menu,
} from "lucide-react";
import { ImportantAnnouncementReminder } from "./Announcements";
import { useAuth } from "./Auth";
import { AbyssEntry } from "./coc7/CocApp";
import { Logo } from "./ui";

export function WorkspaceShell() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const gm = user?.role === "gm";
  return (
    <>
      {!gm && <ImportantAnnouncementReminder />}
      <div className="workspace">
        <aside className={`sidebar ${open ? "is-open" : ""}`}>
          <Link to="/" className="side-brand">
            <Logo inverse />
          </Link>
          <div className="side-system">
            <span className="status-light" /> AGENCY OS <span>01.0</span>
          </div>
          <div className="side-label">{gm ? "管理层工作区" : "员工工作区"}</div>
          <nav>
            <NavLink end to={gm ? "/gm" : "/app"} onClick={() => setOpen(false)}>
              <LayoutDashboard size={18} />
              工作台<span>00</span>
            </NavLink>
            <NavLink to={gm ? "/gm/missions" : "/app/missions"} onClick={() => setOpen(false)}>
              <BriefcaseBusiness size={18} />
              {gm ? "任务调度" : "外勤任务"}
              <span>01</span>
            </NavLink>
            <NavLink to={gm ? "/gm/characters" : "/app/character"} onClick={() => setOpen(false)}>
              <BookOpen size={18} />
              {gm ? "特工档案室" : "我的角色卡"}
              <span>02</span>
            </NavLink>
            <NavLink to={gm ? "/gm/mail" : "/app/mail"} onClick={() => setOpen(false)}>
              <Mail size={18} />
              内部邮件<span>03</span>
            </NavLink>
            <NavLink
              to={gm ? "/gm/announcements" : "/app/announcements"}
              onClick={() => setOpen(false)}
            >
              <Megaphone size={18} />
              机构公告<span>04</span>
            </NavLink>
            <NavLink to={gm ? "/gm/archives" : "/app/archives"} onClick={() => setOpen(false)}>
              <Archive size={18} />
              {gm ? "全部档案" : "公开档案"}
              <span>05</span>
            </NavLink>
            <AbyssEntry onNavigate={() => setOpen(false)} />
          </nav>
          <div className="sidebar-bottom">
            <div className="employee-badge">
              <span>{user?.displayName.slice(0, 1)}</span>
              <div>
                <b>{user?.displayName}</b>
                <small>{gm ? "总经理 · MANAGEMENT" : "外勤特工 · PERSONNEL"}</small>
              </div>
            </div>
            <button onClick={logout}>
              <LogOut size={16} />
              安全退出
            </button>
            <p>
              您的每一份努力，
              <br />
              都让世界更加正常。
            </p>
          </div>
        </aside>
        <div className="workspace-main">
          <header className="workspace-bar">
            <button
              className="icon-button mobile-menu"
              onClick={() => setOpen(!open)}
              aria-label="切换菜单"
            >
              <Menu />
            </button>
            <span>三角机构 / {gm ? "总经理管理系统" : "员工服务系统"}</span>
            <span>
              <i className="status-light" /> 已安全接入
            </span>
            <Link to="/">
              机构首页 <ArrowUpRight size={14} />
            </Link>
          </header>
          <main className="page">
            <Outlet />
          </main>
          <footer className="workspace-footer">
            <span>TRIANGLE AGENCY · INTERNAL USE ONLY</span>
            <span>所有信息均属机构财产</span>
          </footer>
        </div>
      </div>
    </>
  );
}
