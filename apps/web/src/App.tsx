import { DesktopEntry, DesktopChrome, loginDestination } from "./desktop";
import { lazy, Suspense, useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, Navigate, NavLink, Outlet, Route, Routes, useNavigate } from "react-router-dom";
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  BriefcaseBusiness,
  LayoutDashboard,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, ApiError, getToken, post, setToken } from "./api";
import type { User } from "./api";
import { AuthContext, useAuth } from "./Auth";
export { useAuth } from "./Auth";
import { Landing } from "./Landing";
import { About } from "./About";
import { AuthQuote } from "./AuthQuote";
import { InternalMail } from "./Mail";
import { Announcements, ImportantAnnouncementReminder } from "./Announcements";
import { NotificationToasts } from "./Notifications";
import { Missions, Reports } from "./Missions";
import { Dashboard } from "./Dashboard";
const Archives = lazy(() => import("./Archives").then((module) => ({ default: module.Archives })));
function ArchivePage() {
  return (
    <Suspense fallback={<Loading label="正在接入档案室…" />}>
      <Archives />
    </Suspense>
  );
}
import { ReportEditor } from "./MissionReportForm";
import { Bookshelf, CharacterEditor } from "./Character";
import { FieldRoom } from "./Room";
import { TerminologyProvider } from "./Terminology";
import { AbyssEntry, CocShell, CocDashboard } from "./coc7/CocApp";
const CocCharacters = lazy(() =>
  import("./coc7/Characters").then((m) => ({ default: m.CocCharacters })),
);
const CocCharacterEditor = lazy(() =>
  import("./coc7/Characters").then((m) => ({ default: m.CocCharacterEditor })),
);
const CocScenarios = lazy(() =>
  import("./coc7/Scenarios").then((m) => ({ default: m.CocScenarios })),
);
const CocScenarioDetail = lazy(() =>
  import("./coc7/Scenarios").then((m) => ({ default: m.CocScenarioDetail })),
);
const CocRoom = lazy(() => import("./coc7/Room").then((m) => ({ default: m.CocRoom })));
function CocLayout() {
  return (
    <Suspense fallback={<Loading label="正在接入深渊档案…" />}>
      <CocShell />
    </Suspense>
  );
}

export function Logo({
  inverse = false,
  compact = false,
}: {
  inverse?: boolean;
  compact?: boolean;
}) {
  return (
    <span className={`brand ${inverse ? "inverse" : ""}`}>
      <svg viewBox="0 0 60 54" aria-hidden="true">
        <path fill="currentColor" fillRule="evenodd" d="M30 1 59 53H1Zm0 20L18 43h24Z" />
      </svg>
      {!compact && (
        <span>
          <b>三角机构</b>
          <small>TRIANGLE AGENCY</small>
        </span>
      )}
    </span>
  );
}
export function Loading({ label = "正在接入 AgencyOS…" }: { label?: string }) {
  return (
    <div className="loading">
      <span className="loading-triangle" />
      {label}
    </div>
  );
}
export function Notice({
  children,
  kind = "error",
}: {
  children: ReactNode;
  kind?: "error" | "success" | "info";
}) {
  return (
    <div className={`notice ${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <BriefcaseBusiness size={34} strokeWidth={1.3} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", fn);
    return () => document.removeEventListener("keydown", fn);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon-button" aria-label="关闭" onClick={onClose}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
function Guard({ role }: { role?: "player" | "gm" }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to={role === "gm" ? "/login/gm" : "/login"} replace />;
  if (role && user.role !== role)
    return <Navigate to={user.role === "gm" ? "/gm" : "/app"} replace />;
  return <Outlet />;
}
function Shell() {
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
function AuthPage({ mode }: { mode: "register" | "player" | "gm" }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { user, login, loading } = useAuth();
  const navigate = useNavigate();
  const register = mode === "register";
  const gm = mode === "gm";
  if (!loading && user) return <Navigate to={loginDestination(user)} replace />;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const d = new FormData(e.currentTarget);
    try {
      const result = await post<any>(register ? "/auth/register" : "/auth/login", {
        email: d.get("email"),
        password: d.get("password"),
        ...(register ? { displayName: d.get("displayName") } : { role: gm ? "gm" : "player" }),
      });
      login(result.user, result.token);
      navigate(loginDestination(result.user));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-page">
      <section className="auth-brand-panel">
        <Link to="/">
          <Logo inverse />
        </Link>
        <AuthQuote key={mode} />
        <small>TRIANGLE AGENCY · AGENCYOS</small>
        <div className="auth-geometry" />
      </section>
      <section className="auth-form-panel">
        <Link className="back-link" to="/">
          <ArrowLeft size={16} />
          返回机构首页
        </Link>
        <div className="auth-form-wrap">
          <div className="form-stamp">
            {register ? "HR-001" : gm ? "GM-003" : "HR-002"} / 人事系统
          </div>
          <h2>{register ? "员工入职" : gm ? "管理员登录" : "员工登录"}</h2>
          <p className="muted">
            {register
              ? "请提交您的基本资料，机构将为您建立唯一的特工档案。"
              : gm
                ? "仅限经授权的总经理访问。"
                : "欢迎归岗。请使用员工账户接入您的工作面板。"}
          </p>
          <form onSubmit={submit}>
            {register && (
              <label>
                员工姓名
                <input
                  name="displayName"
                  autoComplete="name"
                  placeholder="您希望机构如何称呼您"
                  minLength={2}
                  maxLength={40}
                  required
                />
              </label>
            )}
            <label>
              电子邮箱
              <input
                type="email"
                name="email"
                autoComplete="email"
                placeholder="employee@example.com"
                required
              />
            </label>
            <label>
              密码
              <input
                type="password"
                name="password"
                autoComplete={register ? "new-password" : "current-password"}
                minLength={register ? 10 : 1}
                placeholder={register ? "至少 10 个字符" : "请输入密码"}
                required
              />
            </label>
            {error && <Notice>{error}</Notice>}
            <button className="button primary full" disabled={busy}>
              {busy
                ? "正在验证…"
                : register
                  ? "提交入职申请"
                  : gm
                    ? "进入管理系统"
                    : "登录员工系统"}
              <ArrowUpRight size={18} />
            </button>
          </form>
          <div className="auth-switch">
            {register ? (
              <>
                已是机构员工？<Link to="/login">员工登录 →</Link>
              </>
            ) : (
              <>
                还没有员工账户？<Link to="/register">办理入职 →</Link>
              </>
            )}
          </div>
          {!gm && (
            <Link className="gm-link" to="/login/gm">
              <ShieldCheck size={14} />
              总经理专用入口
            </Link>
          )}
          <p className="auth-note">
            {register
              ? "继续即表示您愿意履行外勤职责。您的个人异常将得到机构的妥善管理。"
              : "请妥善保管登录凭证。机构不会通过聊天索取您的密码。"}
          </p>
        </div>
      </section>
    </div>
  );
}
export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    let live = true,
      timer = 0;
    // Only a 401 means the session is gone. Rate limits (429), server errors and network failures keep the session and retry.
    const check = (attempt: number) =>
      api<User>("/auth/me")
        .then((u) => {
          if (live) {
            setUser(u);
            setLoading(false);
          }
        })
        .catch((e) => {
          if (!live) return;
          if (e instanceof ApiError && e.status === 401) {
            setToken(null);
            setLoading(false);
            return;
          }
          timer = window.setTimeout(
            () => void check(attempt + 1),
            Math.min(15000, 1000 * 2 ** attempt),
          );
        });
    void check(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);
  const login = (u: User, token: string) => {
    setToken(token);
    setUser(u);
  };
  const logout = () => {
    post("/auth/logout").catch(() => {});
    setToken(null);
    setUser(null);
  };
  return (
    <TerminologyProvider>
      <AuthContext.Provider value={{ user, loading, login, logout }}>
        <DesktopChrome />
        {user && <NotificationToasts key={user.id} />}
        <Routes>
          <Route path="/desktop" element={<DesktopEntry />} />
          <Route path="/" element={<Landing />} />
          <Route path="/about" element={<About />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="/login" element={<AuthPage mode="player" />} />
          <Route path="/login/gm" element={<AuthPage mode="gm" />} />
          <Route element={<Guard role="player" />}>
            <Route path="/app" element={<Shell />}>
              <Route index element={<Dashboard />} />
              <Route path="missions" element={<Missions />} />
              <Route path="character" element={<CharacterEditor />} />
              <Route path="mail" element={<InternalMail />} />
              <Route path="announcements" element={<Announcements />} />
              <Route path="archives" element={<ArchivePage />} />
              <Route path="missions/:id/report" element={<ReportEditor />} />
            </Route>
          </Route>
          <Route element={<Guard role="gm" />}>
            <Route path="/gm" element={<Shell />}>
              <Route index element={<Dashboard />} />
              <Route path="missions" element={<Missions />} />
              <Route path="characters" element={<Bookshelf />} />
              <Route path="mail" element={<InternalMail />} />
              <Route path="announcements" element={<Announcements />} />
              <Route path="archives" element={<ArchivePage />} />
              <Route path="characters/:id" element={<CharacterEditor />} />
              <Route path="missions/:id/reports" element={<Reports />} />
            </Route>
          </Route>
          <Route element={<Guard />}>
            <Route path="/field/:id" element={<FieldRoom />} />
            <Route path="/coc" element={<CocLayout />}>
              <Route index element={<CocDashboard />} />
              <Route path="characters" element={<CocCharacters />} />
              <Route path="characters/new" element={<CocCharacterEditor />} />
              <Route path="characters/:id" element={<CocCharacterEditor />} />
              <Route path="scenarios" element={<CocScenarios />} />
              <Route path="scenarios/:id" element={<CocScenarioDetail />} />
              <Route path="rooms/:id" element={<CocRoom />} />
            </Route>
          </Route>
          <Route
            path="*"
            element={
              <div className="not-found">
                <Logo />
                <h1>此楼层尚未获准访问。</h1>
                <Link to="/" className="button primary">
                  返回机构首页
                </Link>
              </div>
            }
          />
        </Routes>
      </AuthContext.Provider>
    </TerminologyProvider>
  );
}
