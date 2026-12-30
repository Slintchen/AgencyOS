import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { ApiError, post } from "./api";
import type { User } from "./api";
import { loginDestination, useAuth } from "./Auth";
import { RegistrationCode, useRegistrationCode } from "./RegistrationCode";
import { PlatformFrame, RunDie } from "./platform/themes/PlatformFrame";
import "./platform/account.css";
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
import "./registration-code.css";

function AccountFrame({ mobile, children }: { mobile: boolean; children: ReactNode }) {
  return mobile ? <>{children}</> : <PlatformFrame page="account">{children}</PlatformFrame>;
}

type AuthPageProps = {
  mode: "register" | "player" | "gm";
  mobile?: boolean;
};

export function AuthPage(props: AuthPageProps) {
  return <AuthForm key={props.mode} {...props} />;
}

function AuthForm({ mode, mobile = false }: AuthPageProps) {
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
  const verification = useRegistrationCode(register, emailInput, setError);
  const blocked = busy || loading || verification.blocked;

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

  if (!loading && user)
    return <Navigate to={mobile ? "/mobile" : loginDestination(user)} replace />;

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
    if (blocked) return;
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
            ? {
                displayName: d.get("displayName"),
                ...(verification.required && { code: d.get("code") }),
              }
            : { role: gm ? "gm" : "player", ...(keep ? { keepSignedIn: true } : {}) }),
        },
      );
      rememberSession(keep);
      if (!register) {
        rememberPassword(allowAutofill);
        if (allowAutofill) void savePassword(result.user.email, temporary ? newPassword : password);
      }
      login(result.user, result.token);
      navigate(mobile ? "/mobile" : loginDestination(result.user), { replace: mobile });
    } catch (e) {
      if (e instanceof ApiError && e.code === "TEMPORARY_PASSWORD") setTemporary(true);
      if (register) verification.handleError(e);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AccountFrame mobile={mobile}>
      <main className="os-account-main">
        {!mobile && (
          <div className="os-welcome" aria-hidden="true">
            <div className="os-die-line">
              <RunDie />
              <span>按下运行</span>
            </div>
            <div className="os-welcome-end">开始跑团。</div>
          </div>
        )}
        <section className="os-form-panel">
          {!mobile && (
            <Link className="os-back" to="/">
              <ArrowLeft size={15} /> 返回平台首页
            </Link>
          )}
          <div className="auth-form-wrap">
            <h1>
              {temporary ? "设置新密码" : register ? "注册账号" : gm ? "平台 GM 登录" : "用户登录"}
            </h1>
            <p className="muted">
              {temporary
                ? "首次使用临时密码登录，请设置一个新密码。"
                : register
                  ? "创建 AgencyOS 账号后，在模块大厅选择规则和跑团房间。"
                  : gm
                    ? "仅限平台 GM 使用。分公司总经理请使用普通登录入口。"
                    : mobile
                      ? "登录后选择规则，或回到上次的团桌。"
                      : "登录后进入模块大厅，继续您的跑团。"}
            </p>
            <form onSubmit={submit}>
              {register && (
                <label>
                  昵称
                  <input
                    name="displayName"
                    autoComplete="name"
                    placeholder="其他玩家如何称呼您"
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
                  readOnly={register && busy}
                  onChange={() => {
                    setTemporary(false);
                    if (register) verification.changeEmail();
                  }}
                  autoComplete={register ? "email" : allowAutofill ? "username" : "off"}
                  placeholder="you@example.com"
                  required
                />
              </label>
              {register && <RegistrationCode {...verification.field} disabled={busy || loading} />}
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
              {error && (
                <p className="os-auth-error" role="alert">
                  {error}
                </p>
              )}
              <button className="button primary full os-enter" disabled={blocked}>
                {busy
                  ? "正在验证…"
                  : temporary
                    ? "设置新密码并登录"
                    : register
                      ? "创建账号"
                      : gm
                        ? "进入管理系统"
                        : "登录平台"}
              </button>
            </form>
            <div className="auth-switch">
              {register ? (
                <>
                  已有账号？<Link to={mobile ? "/mobile" : "/login"}>用户登录</Link>
                </>
              ) : gm ? (
                <Link to={mobile ? "/mobile" : "/login"}>返回用户登录</Link>
              ) : (
                <>
                  还没有账号？<Link to={mobile ? "/mobile/register" : "/register"}>注册账号</Link>
                </>
              )}
              {!gm && (
                <Link className="gm-link" to={mobile ? "/mobile/gm" : "/login/gm"}>
                  <ShieldCheck size={15} />
                  平台 GM 登录
                </Link>
              )}
            </div>
            {!mobile && (
              <Link
                className="mobile-entry"
                to={gm ? "/mobile/gm" : register ? "/mobile/register" : "/mobile"}
              >
                使用手机版
              </Link>
            )}
          </div>
        </section>
      </main>
    </AccountFrame>
  );
}
