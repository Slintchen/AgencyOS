import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, ShieldCheck } from "lucide-react";
import { ApiError, post } from "./api";
import type { User } from "./api";
import { loginDestination, useAuth } from "./Auth";
import { AgencyCover } from "./agency/AgencyCover";
import { LegalNotice } from "./agency/LegalNotice";
import { AuthQuote } from "./AuthQuote";
import { Logo, Notice } from "./ui";
import {
  cookieChoice,
  readSavedPassword,
  rememberPassword,
  rememberSession,
  saveCookieChoice,
  savePassword,
  shouldRememberPassword,
} from "./browserLogin";
import "./login-options.css";

export function AuthPage({ mode }: { mode: "register" | "player" | "gm" }) {
  const [error, setError] = useState("");
  const [temporary, setTemporary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(cookieChoice);
  const [cookiePrompt, setCookiePrompt] = useState(() => cookieChoice() === null);
  const [cookieHint, setCookieHint] = useState("");
  const [remember, setRemember] = useState(shouldRememberPassword);
  const [keepSignedIn, setKeepSignedIn] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const { user, login, loading } = useAuth();
  const navigate = useNavigate();
  const register = mode === "register";
  const gm = mode === "gm";
  const cookiesAllowed = consent === "allow";
  const allowAutofill = cookiesAllowed && remember;

  useEffect(() => {
    if (register || loading || user || !allowAutofill || !shouldRememberPassword()) return;
    const controller = new AbortController();
    void readSavedPassword(controller.signal).then((saved) => {
      const email = emailInput.current;
      const password = passwordInput.current;
      if (controller.signal.aborted || !saved || !email || !password) return;
      if (!email.value && !password.value) {
        email.value = saved.id;
        password.value = saved.password;
      }
    });
    return () => controller.abort();
  }, [allowAutofill, loading, register, user]);

  if (!loading && user) return <Navigate to={loginDestination(user)} replace />;

  function chooseCookies(choice: "allow" | "deny") {
    saveCookieChoice(choice);
    setConsent(choice);
    setCookiePrompt(false);
    setCookieHint("");
    if (choice === "deny") {
      setRemember(false);
      setKeepSignedIn(false);
    }
  }

  function changeLoginOption(option: "remember" | "keep", checked: boolean) {
    if (!cookiesAllowed) {
      setCookiePrompt(true);
      setCookieHint(
        option === "remember"
          ? "需要允许 Cookies 才能记住账号和密码。"
          : "需要允许 Cookies 才能保存登录状态。",
      );
      return;
    }
    if (option === "remember") setRemember(checked);
    else setKeepSignedIn(checked);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || loading) return;
    if (!register && consent === null) {
      setCookiePrompt(true);
      setCookieHint("请先选择是否允许 Cookies。选择不允许后仍可登录。");
      return;
    }
    setError("");
    setBusy(true);
    const d = new FormData(e.currentTarget);
    const email = String(d.get("email") ?? "");
    const password = String(d.get("password") ?? "");
    const newPassword = String(d.get("newPassword") ?? "");
    if (temporary && (newPassword !== d.get("repeat") || newPassword === password)) {
      setBusy(false);
      setError("请确认两次新密码相同，且与临时密码不同。");
      return;
    }
    const keep = !register && cookiesAllowed && keepSignedIn;
    try {
      const result = await post<{ user: User; token: string }>(
        register ? "/auth/register" : "/auth/login",
        {
          email,
          password,
          ...(temporary && { newPassword }),
          ...(register
            ? { displayName: d.get("displayName") }
            : { role: gm ? "gm" : "player", ...(keep ? { keepSignedIn: true } : {}) }),
        },
      );
      rememberSession(keep);
      if (!register) {
        rememberPassword(allowAutofill);
        if (allowAutofill) void savePassword(result.user.email, temporary ? newPassword : password);
      }
      login(result.user, result.token);
      navigate(loginDestination(result.user));
    } catch (e) {
      if (e instanceof ApiError && e.code === "TEMPORARY_PASSWORD") setTemporary(true);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-page">
      <section className="auth-brand-panel">
        <AgencyCover />
        <Link to="/">
          <Logo />
        </Link>
        <AuthQuote key={mode} />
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
                ref={emailInput}
                onChange={() => setTemporary(false)}
                autoComplete={register ? "email" : allowAutofill ? "username" : "off"}
                placeholder="employee@example.com"
                required
              />
            </label>
            <label>
              {temporary ? "临时密码" : "密码"}
              <input
                type="password"
                name="password"
                ref={passwordInput}
                autoComplete={
                  register ? "new-password" : allowAutofill ? "current-password" : "off"
                }
                minLength={register ? 10 : 1}
                placeholder={register ? "至少 10 个字符" : "请输入密码"}
                required
              />
            </label>
            {temporary && (
              <>
                <label>
                  新密码
                  <input
                    required
                    minLength={10}
                    maxLength={128}
                    name="newPassword"
                    type="password"
                    autoComplete="new-password"
                    placeholder="至少 10 个字符"
                  />
                </label>
                <label>
                  确认新密码
                  <input
                    required
                    minLength={10}
                    maxLength={128}
                    name="repeat"
                    type="password"
                    autoComplete="new-password"
                  />
                </label>
                <button
                  className="button secondary small"
                  type="button"
                  onClick={() => {
                    setTemporary(false);
                    setError("");
                  }}
                >
                  返回普通登录
                </button>
              </>
            )}
            {!register && (
              <div className="auth-login-options">
                <fieldset aria-label="登录选项" disabled={busy || loading}>
                  <label>
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(event) => changeLoginOption("remember", event.target.checked)}
                    />
                    记住我
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={keepSignedIn}
                      onChange={(event) => changeLoginOption("keep", event.target.checked)}
                    />
                    保持登录
                  </label>
                </fieldset>
                {remember && <p className="muted">由浏览器密码管理器保存和填充。</p>}
                {cookieHint && <p role="status">{cookieHint}</p>}
                {cookiePrompt && (
                  <section className="auth-cookie-consent" aria-label="Cookies 存储偏好">
                    <p>是否允许 Cookies？允许后可使用记住我和保持登录。</p>
                    <div className="auth-cookie-actions">
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => chooseCookies("allow")}
                      >
                        允许 Cookies
                      </button>
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => chooseCookies("deny")}
                      >
                        不允许
                      </button>
                    </div>
                  </section>
                )}
              </div>
            )}
            {error && <Notice>{error}</Notice>}
            <button className="button primary full" disabled={busy || loading}>
              {busy
                ? "正在验证…"
                : temporary
                  ? "设置新密码并登录"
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
          <LegalNotice />
        </div>
      </section>
    </div>
  );
}
