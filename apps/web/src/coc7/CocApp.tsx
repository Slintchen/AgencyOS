import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  TableProperties,
  FileText,
  Layers,
  LayoutDashboard,
  Menu,
  Moon,
  Plus,
  X,
} from "lucide-react";
import { useAuth } from "../Auth";
import { SidebarAccountId, SidebarSignature } from "../platform/SidebarSignature";
import { canLaunchModule } from "../platform/permissions";
import { usePlatform } from "../platform/PlatformProvider";
import { TableNightContext, TableTextureContext } from "../platform/theme";
import { useNight, useTextures } from "./textures";
import { AbyssMark, HeroArt } from "./art";
import { CocRules } from "./CocRules";
import { DashboardStatistics, RecentSummary } from "./DashboardStatistics";
import "./styles/index.css";

export function CocShell() {
  const { user } = useAuth();
  const { enabled, toggle } = useTextures();
  const night = useNight();
  const textures = enabled ? undefined : "off";
  useEffect(() => {
    const previousTitle = document.title;
    document.title = "直面深渊 · 克苏鲁的呼唤 7";
    return () => {
      document.title = previousTitle;
    };
  }, []);
  const location = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [location.pathname]);
  const [menu, setMenu] = useState(false),
    [rules, setRules] = useState(false);
  return (
    <div className="abyss-app" data-textures={textures} data-night={night.enabled || undefined}>
      <aside className={`abyss-sidebar ${menu ? "open" : ""}`}>
        <Link to="/coc" className="abyss-brand">
          <AbyssMark size={92} />
          <span>
            直面深渊<small>克苏鲁的呼唤 · 第七版</small>
          </span>
        </Link>
        <div className="abyss-divider" />
        <nav>
          <NavLink end to="/coc" onClick={() => setMenu(false)}>
            <LayoutDashboard size={18} />
            调查工作台<span>I</span>
          </NavLink>
          <NavLink to="/coc/scenarios" onClick={() => setMenu(false)}>
            <FileText size={18} />
            {user?.role === "gm" ? "剧本管理" : "招募启事"}
            <span>II</span>
          </NavLink>
          <NavLink to="/coc/characters" onClick={() => setMenu(false)}>
            <BookOpen size={18} />
            {user?.role === "gm" ? "调查员档案室" : "我的调查员"}
            <span>III</span>
          </NavLink>
          <button onClick={() => setRules(true)}>
            <TableProperties size={18} />
            速查表<span aria-hidden="true">IV</span>
          </button>
        </nav>
        <button
          type="button"
          role="switch"
          aria-label="腐蚀纹理"
          aria-checked={enabled}
          className="abyss-textures"
          onClick={toggle}
        >
          <Layers size={18} aria-hidden="true" />
          腐蚀纹理
          <span aria-hidden="true">{enabled ? "开" : "关"}</span>
        </button>
        <button
          type="button"
          role="switch"
          aria-label="夜间模式"
          aria-checked={night.enabled}
          className="abyss-textures"
          onClick={night.toggle}
        >
          <Moon size={18} aria-hidden="true" />
          夜间模式
          <span aria-hidden="true">{night.enabled ? "开" : "关"}</span>
        </button>
        <div className="abyss-side-bottom">
          {user && (
            <Link
              className="abyss-profile-link"
              to="/workspace/profile"
              onClick={() => setMenu(false)}
              aria-label={`个人资料 ${user.displayName}`}
            >
              <b>{user.displayName}</b>
              <SidebarSignature signature={user.signature} />
              <SidebarAccountId id={user.id} player={user.role !== "gm"} />
              <span>{user.role === "gm" ? "平台 GM · 守密人" : "调查员"}</span>
            </Link>
          )}
          <Link to="/workspace">
            <ArrowLeft size={16} />
            返回模块大厅
          </Link>
        </div>
      </aside>
      <div className="abyss-main">
        <header className="abyss-topbar">
          <button
            className="abyss-menu"
            aria-label="切换深渊菜单"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </button>
          <span>直面深渊</span>
        </header>
        <main>
          <TableTextureContext.Provider value={textures}>
            <TableNightContext.Provider value={night.enabled}>
              <Outlet />
            </TableNightContext.Provider>
          </TableTextureContext.Provider>
        </main>
        <footer className="abyss-footer">
          <span>在理智的边缘，记录不可名状之事。</span>
          <span>
            Call of Cthulhu 是 Chaosium Inc. 的商标；本平台并非其官方产品，未经其发布或认可。
          </span>
        </footer>
      </div>
      {rules && <CocRules close={() => setRules(false)} />}
    </div>
  );
}
export function CocDashboard() {
  const { user, meLoaded, sessionGen } = useAuth();
  const { moduleList, moduleById, error } = usePlatform();
  const canLaunch = canLaunchModule(user, meLoaded, "coc7");
  const personal = moduleById("coc7")?.capabilities.includes("coc7.statistics-v1");
  return (
    <>
      <section className="abyss-hero">
        <div>
          <div className="abyss-eyebrow">调查工作台</div>
          <h1>
            有些真相，
            <br />
            <em>不该被知晓。</em>
          </h1>
          <p>
            一封来历不明的信，一扇不该打开的门。
            <br />
            在一切归于寂静之前，留下你的调查记录。
          </p>
          <Link className="abyss-primary" to={canLaunch ? "/coc/scenarios" : "/coc/characters/new"}>
            {canLaunch ? "发布新的调查" : "建立调查员档案"}
            <ArrowUpRight size={17} />
          </Link>
        </div>
        <HeroArt />
      </section>
      {!user || (!moduleList && !error) ? (
        <p role="status">正在查阅调查记录…</p>
      ) : personal ? (
        <DashboardStatistics key={`${sessionGen}:${user.id}`} />
      ) : (
        <RecentSummary key={`${sessionGen}:${user.id}`} />
      )}
      <section className="abyss-note">
        <p>每一个名字，都是一段尚未完结的故事。</p>
        <Link to="/coc/characters/new">
          <Plus size={17} />
          新建调查员
        </Link>
      </section>
    </>
  );
}
