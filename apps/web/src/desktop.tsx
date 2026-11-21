import { supportsProtocol } from "./client-protocol";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "./Auth";
import { api, post, setToken } from "./api";
import "./desktop.css";
type Preferences = {
  server: string;
  mode: "triangle" | "coc7";
  background: boolean;
  opacity: number;
  blur: number;
};
declare global {
  interface Window {
    agencyDesktop?: {
      config: Preferences;
      saveSettings: (p: Preferences) => Promise<Preferences>;
      chooseBackground: () => Promise<{ cancelled: boolean }>;
    };
  }
}
let preferences = window.agencyDesktop?.config;
export function loginDestination(user: { role: string }) {
  return preferences?.mode === "coc7" ? "/coc" : user.role === "gm" ? "/gm" : "/app";
}
export function DesktopEntry() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState(preferences?.mode ?? "triangle"),
    [role, setRole] = useState("player"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [compatibility, setCompatibility] = useState("正在检查服务器兼容性…"),
    [incompatible, setIncompatible] = useState(false);
  useEffect(() => {
    if (!window.agencyDesktop) return;
    let live = true;
    api<any>("/protocol")
      .then((p) => {
        if (!live) return;
        const bad = !supportsProtocol(p);
        setIncompatible(bad);
        setCompatibility(
          bad
            ? "服务器协议不兼容，请更新客户端。"
            : `公开接口 ${p.apiVersion} · 契约 ${p.contractVersion}`,
        );
      })
      .catch(() => {
        if (live) setCompatibility("服务器暂未提供版本信息；登录时将再次检查连接。");
      });
    return () => {
      live = false;
    };
  }, []);
  if (!window.agencyDesktop) return <Navigate to="/" replace />;
  async function choose(next: "triangle" | "coc7") {
    setMode(next);
    preferences = { ...preferences!, mode: next };
    await window.agencyDesktop!.saveSettings(preferences);
  }
  async function enter(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await choose(mode);
      if (user) {
        navigate(loginDestination(user));
        return;
      }
      const s = await post<any>("/auth/login", {
        email: f.get("email"),
        password: f.get("password"),
        role,
      });
      login(s.user, s.token);
      navigate(loginDestination(s.user));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className={"desktop-entry " + mode}>
      <section>
        <span className="desktop-sigil">△</span>
        <small>AGENCYOS · DESKTOP</small>
        <h1>{mode === "triangle" ? "稳定现实，接入机构。" : "直面深渊，记录未知。"}</h1>
        <p>同一账户，两个独立的故事。</p>
        <div className="desktop-modes">
          <button
            type="button"
            className={mode === "triangle" ? "selected" : ""}
            onClick={() => void choose("triangle")}
          >
            △ 三角机构
          </button>
          <button
            type="button"
            className={mode === "coc7" ? "selected" : ""}
            onClick={() => void choose("coc7")}
          >
            ◈ 克苏鲁的呼唤 7
          </button>
        </div>
        <form onSubmit={enter}>
          {!user && (
            <>
              <label>
                登录身份
                <select value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="player">玩家 / 调查员</option>
                  <option value="gm">总经理 / 守密人</option>
                </select>
              </label>
              <label>
                电子邮箱
                <input type="email" name="email" required autoComplete="username" />
              </label>
              <label>
                密码
                <input type="password" name="password" required autoComplete="current-password" />
              </label>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="desktop-primary" disabled={busy || incompatible}>
            {busy ? "正在接入…" : user ? "进入工作区" : "登录"}
          </button>
        </form>
        <p>
          <Link to="/register">注册账户</Link> · <Link to="/about">关于与许可</Link>
        </p>
        <small>
          {preferences?.server}
          <br />
          {compatibility}
        </small>
      </section>
    </main>
  );
}
export function DesktopChrome() {
  const [open, setOpen] = useState(false),
    [p, setP] = useState(preferences),
    [error, setError] = useState(""),
    [stamp, setStamp] = useState(0);
  if (!window.agencyDesktop || !p) return null;
  const image = p.background ? `url("agency://app/desktop-background?v=${stamp}")` : undefined;
  return (
    <>
      <div
        className="desktop-wallpaper"
        style={{ backgroundImage: image, opacity: p.opacity, filter: `blur(${p.blur}px)` }}
      />
      <div className="desktop-controls">
        <Link to="/desktop">模式</Link>
        <button
          onClick={() => {
            setP(preferences);
            setOpen(true);
          }}
        >
          客户端设置
        </button>
      </div>
      {open && (
        <div className="desktop-settings-backdrop">
          <section
            role="dialog"
            aria-modal="true"
            aria-label="客户端设置"
            className="desktop-settings"
          >
            <h2>客户端设置</h2>
            <p>外观设置仅保存在本机，页面布局保持统一。</p>
            <label>
              服务器地址
              <input value={p.server} onChange={(e) => setP({ ...p, server: e.target.value })} />
            </label>
            <small>切换服务器会退出当前会话。</small>
            <button
              onClick={async () => {
                try {
                  const r = await window.agencyDesktop!.chooseBackground();
                  if (!r.cancelled) {
                    setP({ ...p, background: true });
                    setStamp(Date.now());
                  }
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              选择背景图片
            </button>
            <button onClick={() => setP({ ...p, background: false })}>移除背景</button>
            <label>
              背景可见度
              <input
                type="range"
                min="0"
                max="0.6"
                step="0.02"
                value={p.opacity}
                onChange={(e) => setP({ ...p, opacity: Number(e.target.value) })}
              />
            </label>
            <label>
              背景模糊
              <input
                type="range"
                min="0"
                max="24"
                value={p.blur}
                onChange={(e) => setP({ ...p, blur: Number(e.target.value) })}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button
              className="desktop-primary"
              onClick={async () => {
                try {
                  if (p.server !== preferences?.server) setToken(null);
                  preferences = await window.agencyDesktop!.saveSettings(p);
                  setP(preferences);
                  setOpen(false);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              保存设置
            </button>
            <button
              onClick={() => {
                setP(preferences);
                setOpen(false);
                setError("");
              }}
            >
              关闭
            </button>
          </section>
        </div>
      )}
    </>
  );
}
