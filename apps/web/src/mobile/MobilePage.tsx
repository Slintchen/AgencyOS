import { lazy, useEffect, useState } from "react";
import { Link, Navigate, NavLink } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  Boxes,
  ChevronRight,
  CircleUserRound,
  Home,
  LogOut,
  Maximize,
  Minimize,
  Monitor,
  Moon,
  RefreshCw,
  Search,
  Sun,
  UserRound,
} from "lucide-react";
import { useAuth } from "../Auth";
import logo from "../assets/run/logo.webp";
import { resolveModuleEntry } from "../module-ui/registry";
import { useResumeTarget } from "../platform/ContinueRoom";
import { usePlatform } from "../platform/PlatformProvider";
import { SocialEntry } from "../platform/social/Entry";
import { usePlatformTheme } from "../platform/theme";
import type { RulesModule } from "../platform/types";
import bell from "./art/bell.svg";
import agency from "./art/agency.svg";
import spire from "./art/spire.svg";
import { ReceivePair } from "./companion/ReceivePair";
import { HomeCharacters } from "./HomeCharacters";
import { preferMobileRoom } from "./roomMode";
import "./mobile.css";
import "./home30.css";

const AuthPage = lazy(() => import("../AuthPage").then((m) => ({ default: m.AuthPage })));
type Page = "" | "gm" | "register" | "modules" | "me";

function cover(id?: string | null) {
  return id === "ta" ? agency : id === "coc7" ? bell : spire;
}

function recentModules(userId: string) {
  try {
    const ids: unknown = JSON.parse(
      localStorage.getItem(`agencyos.mobile.modules.v1.${userId}`) ?? "[]",
    );
    if (Array.isArray(ids))
      return ids.filter((id): id is string => typeof id === "string").slice(0, 3);
  } catch {
    // Module history is optional, including for restricted WebViews.
  }
  return [];
}

function rememberModule(userId: string, id: string | null) {
  if (!id) return;
  try {
    const ids = [id, ...recentModules(userId).filter((item) => item !== id)];
    localStorage.setItem(`agencyos.mobile.modules.v1.${userId}`, JSON.stringify(ids.slice(0, 3)));
  } catch {
    // Navigation must work even when storage is disabled.
  }
}

function MobileHeader() {
  const { isDark, toggleTheme } = usePlatformTheme();
  const [full, setFull] = useState(!!document.fullscreenElement);
  const [hint, setHint] = useState(false);
  useEffect(() => {
    const update = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  async function toggleFull() {
    setHint(false);
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setHint(true);
    }
  }
  return (
    <>
      <header className="mob-header">
        <Link to="/mobile" className="mob-brand">
          <img src={logo} alt="" width={40} height={35} />
          AgencyOS
        </Link>
        <button
          type="button"
          aria-label={isDark ? "切换日间模式" : "切换夜间模式"}
          onClick={toggleTheme}
        >
          {isDark ? <Sun /> : <Moon />}
        </button>
        {document.fullscreenEnabled && (
          <button type="button" aria-label={full ? "退出全屏" : "进入全屏"} onClick={toggleFull}>
            {full ? <Minimize /> : <Maximize />}
          </button>
        )}
      </header>
      {hint && <p role="status">浏览器未能进入全屏，仍可正常使用。</p>}
    </>
  );
}

function Hero({
  title,
  label,
  moduleId,
  to,
  action,
  onClick,
}: {
  title: string;
  label: string;
  moduleId?: string | null;
  to: string;
  action: string;
  onClick?: () => void;
}) {
  return (
    <section
      className="mob-hero"
      style={{
        backgroundImage: `linear-gradient(0deg,#041011fa,transparent 99%),url(${cover(moduleId)})`,
      }}
    >
      <span>{label}</span>
      <h1>{title}</h1>
      <Link to={to} aria-label={`${action}：${title}`} onClick={onClick}>
        {action} <ArrowRight size={18} />
      </Link>
    </section>
  );
}

function Welcome({
  userId,
  sessionGen,
  refreshVersion,
  first,
}: {
  userId: string;
  sessionGen: number;
  refreshVersion: number;
  first?: RulesModule;
}) {
  const { moduleById } = usePlatform();
  const target = useResumeTarget({ userId, sessionGen, refreshVersion });
  const mod = moduleById(target?.moduleId);
  if (target && mod?.state === "running")
    return (
      <Hero
        title={target.title}
        label={mod.name || target.moduleId}
        moduleId={mod.id}
        to={target.to}
        action="继续跑团"
        onClick={() => rememberModule(userId, target.moduleId)}
      />
    );
  if (!first) return null;
  return (
    <Hero
      title="下一站，团桌见。"
      label="规则大厅"
      moduleId={first.id}
      to="/mobile/modules"
      action="选择规则"
    />
  );
}

function Directory({ all }: { all: boolean }) {
  const { user, sessionGen, meLoaded, refreshMe } = useAuth();
  const { modules, moduleList, error, loading, refreshModules } = usePlatform();
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [recent] = useState(() => (user ? recentModules(user.id) : []));
  if (!user) return null;
  const cards = modules.map((mod) => ({ mod, entry: resolveModuleEntry(mod, user.role) }));
  const available = cards.filter((c) => c.entry?.to);
  const priority = [...recent, "coc7"];
  const rank = (mod: RulesModule) => {
    const index = priority.indexOf(mod.id ?? "");
    return index < 0 ? priority.length : index;
  };
  if (!all) available.sort((a, b) => rank(a.mod) - rank(b.mod));
  const visible = all
    ? cards.filter(({ mod }) =>
        `${mod.name ?? ""} ${mod.id ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : available.slice(0, 3);
  return (
    <main className={all ? "mob-directory" : "mob-directory mob-home"}>
      <div className="mob-heading">
        <h2>{all ? "规则模块" : `你好，${user.displayName}`}</h2>
        {!all && <ReceivePair />}
        <button
          type="button"
          aria-label="刷新列表"
          disabled={loading}
          onClick={() => {
            setRevision((n) => n + 1);
            void refreshMe();
            void refreshModules();
          }}
        >
          <RefreshCw size={18} />
        </button>
      </div>
      {all ? (
        <SocialEntry key={sessionGen} mobile />
      ) : (
        <>
          {meLoaded && !error && (
            <Welcome
              userId={user.id}
              sessionGen={sessionGen}
              refreshVersion={revision}
              first={available[0]?.mod}
            />
          )}
          <div className="mob-home-actions">
            <SocialEntry key={sessionGen} mobile />
            <Link className="mob-link" to="/workspace/store">
              <BookOpen size={19} />
              剧本商店
              <ChevronRight size={18} />
            </Link>
          </div>
          {meLoaded && !error && (
            <HomeCharacters
              key={revision}
              cards={available}
              onVisit={(id) => rememberModule(user.id, id)}
            />
          )}
          <div className="mob-summary">
            <h2>常用模组</h2>
            <span>{available.length} 个可用模块</span>
            <Link to="/mobile/modules">
              查看全部 <ChevronRight size={15} />
            </Link>
          </div>
        </>
      )}
      {all && (
        <label className="mob-search">
          <Search size={18} />
          <input
            aria-label="搜索规则模块"
            type="search"
            placeholder="搜索模块名或编号"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}
      {!meLoaded && <p role="status">正在同步账号权限…</p>}
      {error && <p role="alert">{error} 请点刷新重试。</p>}
      {loading && !moduleList && <p role="status">正在读取模块…</p>}
      {moduleList && !visible.length && (
        <p role="status">
          {all && query.trim()
            ? "没有匹配的模块"
            : modules.length
              ? "暂时没有可进入的模块"
              : "此服务器未安装规则模块"}
        </p>
      )}
      {visible.map(({ mod, entry }, index) => {
        const title = mod.name || mod.id || `未加载模块 ${index + 1}`;
        const body = (
          <>
            <img alt="" src={cover(mod.id)} />
            <div>
              <strong>{title}</strong>
              <small>{entry?.badge ?? (mod.state === "refused" ? "未启用" : "加载失败")}</small>
            </div>
          </>
        );
        const key = mod.id ?? `unknown:${index}`;
        return entry?.to ? (
          <Link
            className="mob-row"
            key={key}
            to={entry.to}
            onClick={() => rememberModule(user.id, mod.id)}
          >
            {body}
            <ChevronRight size={18} />
          </Link>
        ) : (
          <div key={key} className="mob-row" aria-disabled="true">
            {body}
          </div>
        );
      })}
    </main>
  );
}

function Account() {
  const { user, logout } = useAuth();
  if (!user) return null;
  return (
    <main className="mob-directory">
      <h1>{user.displayName}</h1>
      <p>
        {user.role === "gm" ? "平台 GM" : "用户"} · {location.host}
      </p>
      <Link className="mob-link" to="/workspace/profile">
        <CircleUserRound />
        个人资料
        <ChevronRight />
      </Link>
      {/* mobile:account-actions */}
      <Link className="mob-link" to="/workspace" onClick={() => preferMobileRoom(false)}>
        <Monitor />
        切换到完整版
        <ChevronRight />
      </Link>
      <button className="mob-link" type="button" onClick={logout}>
        <LogOut />
        退出登录
      </button>
    </main>
  );
}

export default function MobilePage({ page }: { page: Page }) {
  const { user, loading, sessionGen } = useAuth();
  useEffect(() => {
    preferMobileRoom(true);
  }, [page]);
  const { theme } = usePlatformTheme();
  const authMode = page === "register" || page === "gm" ? page : "player";
  if (!loading && (user ? authMode !== "player" : page === "me" || page === "modules"))
    return <Navigate to="/mobile" replace />;
  return (
    <div className="mob-app" data-mode={theme}>
      <div className="mob-shell">
        <MobileHeader />
        {loading ? (
          <p role="status">正在恢复登录…</p>
        ) : !user ? (
          <>
            <AuthPage key={authMode} mobile mode={authMode} />
            <Link className="mob-desktop" to="/" onClick={() => preferMobileRoom(false)}>
              <Monitor size={16} />
              返回完整版
            </Link>
          </>
        ) : (
          <>
            {page === "me" ? (
              <Account />
            ) : (
              <Directory key={`${sessionGen}:${user.id}:${page}`} all={page === "modules"} />
            )}
            <nav className="mob-nav" aria-label="手机导航">
              <NavLink end to="/mobile">
                <Home />
                首页
              </NavLink>
              <NavLink to="/mobile/modules">
                <Boxes />
                模块
              </NavLink>
              <NavLink to="/mobile/me">
                <UserRound />
                我的
              </NavLink>
            </nav>
          </>
        )}
      </div>
    </div>
  );
}
