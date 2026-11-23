import { useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, ShieldCheck } from "lucide-react";
import { post } from "./api";
import { loginDestination, useAuth } from "./Auth";
import { AgencyCover } from "./agency/AgencyCover";
import { LegalNotice } from "./agency/LegalNotice";
import { AuthQuote } from "./AuthQuote";
import { Logo, Notice } from "./ui";

export function AuthPage({ mode }: { mode: "register" | "player" | "gm" }) {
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
          <LegalNotice />
        </div>
      </section>
    </div>
  );
}
