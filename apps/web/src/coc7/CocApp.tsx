import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CircleHelp,
  FileText,
  LayoutDashboard,
  Menu,
  Plus,
  X,
} from "lucide-react";
import { useAuth } from "../Auth";
import { AbyssMark, HeroArt } from "./art";
import { CocRules } from "./CocRules";
import { CocModal, CocError, useCoc } from "./shared";
import type { Card, Scenario } from "./types";
import { statusLabel } from "./types";
import "./styles/index.css";

export function AbyssEntry({ onNavigate }: { onNavigate?: () => void }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  return (
    <>
      <button className="abyss-entry" onClick={() => setOpen(true)}>
        <AbyssMark size={24} />
        直面深渊<span>DLC</span>
      </button>
      {open && (
        <CocModal title="你是否有直面古神的勇气？" close={() => setOpen(false)}>
          <div className="abyss-entry-body">
            <HeroArt />
            <p>当你凝视深渊时，深渊也在凝视你。</p>
            <p className="abyss-muted">
              进入《克苏鲁的呼唤》第七版。
              <br />
              带上另一份身份，走进未知的调查。
            </p>
            <div className="abyss-actions">
              <button onClick={() => setOpen(false)}>否</button>
              <button
                className="abyss-primary"
                onClick={() => {
                  setOpen(false);
                  onNavigate?.();
                  navigate("/coc");
                }}
              >
                是
              </button>
            </div>
          </div>
        </CocModal>
      )}
    </>
  );
}
export function CocShell() {
  const { user } = useAuth();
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
    <div className="abyss-app">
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
            <CircleHelp size={18} />
            规则备忘<span>IV</span>
          </button>
        </nav>
        <div className="abyss-side-bottom">
          <b>{user?.displayName}</b>
          <span>{user?.role === "gm" ? "守密人" : "调查员"}</span>
          <Link to={user?.role === "gm" ? "/gm" : "/app"}>
            <ArrowLeft size={16} />
            返回三角机构
          </Link>
        </div>
      </aside>
      <div className="abyss-main">
        <header className="abyss-topbar">
          <button className="abyss-menu" aria-label="切换深渊菜单" onClick={() => setMenu(!menu)}>
            {menu ? <X /> : <Menu />}
          </button>
          <span>直面深渊</span>
        </header>
        <main>
          <Outlet />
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
  const { user } = useAuth();
  const { data: cards, error } = useCoc<Card[]>("/characters"),
    { data: scenarios, error: scenarioError } = useCoc<Scenario[]>("/scenarios");
  const relevant =
    scenarios?.filter(
      (s) => s.keeperId === user?.id || s.participants.some((p) => p.userId === user?.id),
    ) ?? [];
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
          <Link
            className="abyss-primary"
            to={user?.role === "gm" ? "/coc/scenarios" : "/coc/characters/new"}
          >
            {user?.role === "gm" ? "发布新的调查" : "建立调查员档案"}
            <ArrowUpRight size={17} />
          </Link>
        </div>
        <HeroArt />
      </section>
      <CocError error={error || scenarioError} />
      <div className="abyss-metrics">
        <Link to="/coc/characters">
          <strong>{cards?.length ?? "—"}</strong>
          <p>{user?.role === "gm" ? "已收录调查员" : "我的调查员档案"}</p>
        </Link>
        <Link to="/coc/scenarios">
          <strong>{scenarios?.filter((s) => s.status === "recruiting").length ?? "—"}</strong>
          <p>等待启程的调查</p>
        </Link>
        <Link to="/coc/scenarios">
          <strong>{relevant.filter((s) => s.status === "active").length}</strong>
          <p>我的进行中调查</p>
        </Link>
      </div>
      <div className="abyss-section-title">
        <div>
          <small>CASE FILES</small>
          <h2>我的调查</h2>
        </div>
        <Link to="/coc/scenarios">
          全部招募启事 <ArrowUpRight size={16} />
        </Link>
      </div>
      {relevant.length ? (
        <div className="abyss-case-list">
          {relevant.slice(0, 6).map((s) => (
            <Link key={s.id} to={"/coc/scenarios/" + s.id}>
              <span className={"abyss-tag " + s.status}>{statusLabel[s.status]}</span>
              <div>
                <h3>{s.title}</h3>
                <p>
                  {s.era} · 守密人 {s.keeperName}
                </p>
              </div>
              <ArrowUpRight />
            </Link>
          ))}
        </div>
      ) : (
        <div className="abyss-empty">
          <AbyssMark size={56} />
          <h3>调查尚未开始</h3>
          <p>建立一位调查员，然后选择一则招募启事。</p>
          <Link to="/coc/scenarios">
            寻找调查 <ArrowUpRight size={15} />
          </Link>
        </div>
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
