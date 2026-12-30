import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  TriangleAlert,
  Boxes,
  Cloud,
  Dices,
  Palette,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  KeyRound,
  Mail,
  PackagePlus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { api, post, put, del, sessionGeneration, isCurrentSession, ApiError } from "../api";
import { useAuth } from "../Auth";
import { usePlatform } from "./PlatformProvider";
import { BotManager } from "./dice-bots/BotManager";
import { PackSettings } from "./character-packs/PackSettings";
import "./system-settings.css";
import "./themes/agency-settings.css";

type Hosting = {
  id: string;
  name: string;
  policy: "default" | "gm" | "peers";
  enabled: boolean;
  installed: boolean;
};
type Smtp = {
  host: string;
  port: number;
  secure: boolean;
  from: string;
  username: string;
  enabled: boolean;
  hasPassword: boolean;
};
type RegistrationPolicy = {
  emailVerification: boolean;
  codeTtlSeconds: number;
  resendSeconds: number;
  humanVerification: "off";
};
type RegistrationStats = {
  policy: RegistrationPolicy;
  sentToday: number;
  registeredToday: number;
  limitedToday: number;
  failedToday: number;
  dailyLimit: number;
  lastDelivery: "sent" | "failed" | null;
  lastDeliveryAt: string | null;
};
type SdkPack = { id: string; name: string; version: string; sha256: string };
type Preview = SdkPack & {
  web?: true;
  addWeb?: true;
  upgradeFrom?: string;
  sdk: string;
  entry: string;
  fileCount: number;
  previewId: string;
  expiresAt: string;
  requiresTrust: true;
};
type Settings = {
  cloudEnabled?: boolean;
  cloudQuotaMiB?: number;
  hosting: Hosting[];
  smtp: Smtp | null;
  sdkModules?: (SdkPack & {
    state: "running" | "pending" | "loading" | "failed";
    previousVersion?: string;
  })[];
};
type Account = {
  id: string;
  displayName: string;
  email: string;
  role: "gm" | "player";
  createdAt: string;
  temporaryPasswordUntil: string | null;
};
type Directory = { items: Account[]; total: number; limit: number; offset: number };
const sections = [
  { name: "开桌权限", icon: Boxes },
  { name: "用户列表", icon: Users },
  { name: "发信邮箱", icon: Mail },
  { name: "安装模块", icon: PackagePlus },
  { name: "角色素材包", icon: Palette },
  { name: "云存储", icon: Cloud },
  { name: "平台级骰娘", icon: Dices },
];
const policies = [
  ["peers", "玩家与 GM 平级"],
  ["gm", "仅平台 GM"],
  ["default", "沿用默认"],
] as const;
function feedback(e: unknown) {
  return e instanceof Error ? e.message : "操作失败，请稍后重试。";
}
function ConfirmPassword() {
  return (
    <label>
      当前平台 GM 密码
      <input
        name="currentPassword"
        className="p-input"
        type="password"
        required
        autoComplete="current-password"
        maxLength={128}
        placeholder="输入你自己的登录密码以确认"
      />
    </label>
  );
}

function Accounts({ emailEnabled }: { emailEnabled: boolean }) {
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const [offset, setOffset] = useState(0);
  const [directory, setDirectory] = useState<Directory>();
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<"gm" | Account>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    setError("");
    setDirectory(undefined);
    const params = new URLSearchParams({
      q: query.trim(),
      offset: String(offset),
      limit: "20",
      ...(role ? { role } : {}),
    });
    const timer = setTimeout(
      () => {
        void api<Directory>(`/admin/users?${params}`, { signal: abort.signal })
          .then((data) => {
            if (!abort.signal.aborted) setDirectory(data);
          })
          .catch((e) => {
            if (!abort.signal.aborted) setError(feedback(e));
          });
      },
      query ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, role, offset, version]);
  // Open after the labelled contents mount, so keyboard focus starts inside the form.
  useEffect(() => {
    if (editing) dialog.current?.showModal();
  }, [editing]);
  function show(value: "gm" | Account) {
    setEditing(value);
    setFormError("");
    setNotice("");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy) return;
    const form = new FormData(event.currentTarget);
    const currentPassword = form.get("currentPassword");
    const password = form.get("password");
    if (password !== form.get("repeat")) {
      setFormError("两次密码不一致。");
      return;
    }
    setBusy(true);
    setFormError("");
    try {
      if (editing === "gm") {
        const created = await post<Account>("/admin/gms", {
          currentPassword,
          email: form.get("email"),
          displayName: form.get("displayName"),
          password,
        });
        setNotice(`已创建平台 GM：${created.displayName}（${created.email}）。`);
        setQuery("");
        setOffset(0);
        setRole("");
      } else {
        const result = await post<{ delivery: string }>(`/admin/users/${editing.id}/password`, {
          currentPassword,
          ...(!emailEnabled && { temporaryPassword: password }),
        });
        setNotice(
          result.delivery === "email"
            ? `临时密码已发往 ${editing.email}，请提醒对方在 30 分钟内登录。`
            : "密码已重置。请私下转告对方临时密码，30 分钟内有效。",
        );
      }
      dialog.current?.close();
      setVersion((v) => v + 1);
    } catch (e) {
      setFormError(feedback(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="p-card sys-panel">
      <div className="sys-heading">
        <div>
          <h2>用户列表</h2>
          <p>可按昵称、邮箱或完整玩家 ID 搜索玩家和平台 GM。</p>
        </div>
        <button type="button" className="p-btn primary" onClick={() => show("gm")}>
          <UserPlus size={16} />
          创建平台 GM
        </button>
      </div>
      <div className="sys-filter">
        <label>
          <Search size={16} />
          <input
            type="search"
            aria-label="查找用户"
            className="p-input"
            value={query}
            maxLength={100}
            onChange={(e) => {
              setQuery(e.target.value);
              setOffset(0);
            }}
            placeholder="昵称、邮箱或玩家 ID"
          />
        </label>
        <select
          aria-label="账号身份"
          className="p-select"
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">全部身份</option>
          <option value="player">玩家</option>
          <option value="gm">平台 GM</option>
        </select>
      </div>
      {notice && (
        <div className="sys-success" role="status">
          {notice}
        </div>
      )}
      {error ? (
        <div className="p-alert error" role="alert">
          {error}
        </div>
      ) : !directory ? (
        <p role="status">正在查询账号…</p>
      ) : (
        <>
          {directory.items.length === 0 && (
            <p role="status">没有匹配的账号。请更换关键词或身份筛选条件。</p>
          )}
          <div className="sys-list">
            {directory.items.length > 0 && (
              <div className="sys-account-head" aria-hidden="true">
                <span>账号与身份</span>
                <span>注册与密码状态</span>
                <span>操作</span>
              </div>
            )}
            {directory.items.map((account) => (
              <div key={account.id} className="sys-account">
                <div>
                  <strong>{account.displayName}</strong>{" "}
                  <span className={account.role === "gm" ? "sys-tag active" : "sys-tag"}>
                    {account.role === "gm" ? "平台 GM" : "玩家"}
                  </span>
                  <small>{account.email}</small>
                  <small className="sys-id">ID · {account.id}</small>
                </div>
                <div>
                  <small>注册于 {new Date(account.createdAt).toLocaleDateString("zh-CN")}</small>
                  {account.temporaryPasswordUntil && (
                    <small className="sys-warning">
                      {Date.parse(account.temporaryPasswordUntil) > Date.now()
                        ? "待设置个人密码"
                        : "临时密码已过期"}
                    </small>
                  )}
                </div>
                {account.id === user?.id ? (
                  <Link className="p-btn small" to="/workspace/profile">
                    个人资料
                  </Link>
                ) : (
                  <button
                    className="p-btn small"
                    aria-label={`重置密码 · ${account.displayName}（${account.email}）`}
                    onClick={() => show(account)}
                  >
                    <KeyRound size={14} />
                    重置密码
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="sys-footer">
            <small>共 {directory.total} 个账号</small>
            <div className="p-actions">
              <button
                className="p-btn small"
                disabled={!offset}
                onClick={() => setOffset(Math.max(0, offset - directory.limit))}
              >
                <ChevronLeft size={14} />
                上一页
              </button>
              <span>
                {Math.floor(offset / directory.limit) + 1} /{" "}
                {Math.max(1, Math.ceil(directory.total / directory.limit))}
              </span>
              <button
                className="p-btn small"
                disabled={offset + directory.limit >= directory.total}
                onClick={() => setOffset(offset + directory.limit)}
              >
                下一页
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </>
      )}
      <dialog
        className="sys-dialog"
        ref={dialog}
        onClose={() => setEditing(undefined)}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        aria-label={editing === "gm" ? "创建平台 GM" : "重置密码"}
      >
        {editing && (
          <form className="sys-form" key={editing === "gm" ? "gm" : editing.id} onSubmit={submit}>
            <div className="sys-heading">
              <h2>{editing === "gm" ? "创建平台 GM" : "重置密码"}</h2>
              <button
                type="button"
                className="p-btn ghost small"
                aria-label="关闭"
                disabled={busy}
                onClick={() => dialog.current?.close()}
              >
                <X size={17} />
              </button>
            </div>
            {editing === "gm" ? (
              <>
                <p className="sys-caution">
                  新账号可以管理所有用户、模块和发信设置。请只授予可信任的管理员。
                </p>
                <label>
                  昵称
                  <input className="p-input" name="displayName" maxLength={60} required />
                </label>
                <label>
                  登录邮箱
                  <input
                    className="p-input"
                    type="email"
                    name="email"
                    required
                    autoComplete="off"
                  />
                </label>
              </>
            ) : (
              <>
                <strong>
                  {editing.displayName} · {editing.email}
                </strong>
                <p className="sys-caution">
                  重置将注销此账号的所有会话。
                  {emailEnabled
                    ? "系统会自动发邮件，发送失败则保留原密码。"
                    : "尚未启用发信，请私下告知对方临时密码。"}
                  对方需在 30 分钟内登录并设置新密码。
                </p>
              </>
            )}
            {(editing === "gm" || !emailEnabled) && (
              <>
                <label>
                  {editing === "gm" ? "新账号密码" : "临时密码"}
                  <input
                    name="password"
                    className="p-input"
                    type="password"
                    minLength={10}
                    maxLength={128}
                    required
                    autoComplete="new-password"
                    placeholder="至少 10 个字符"
                  />
                </label>
                <label>
                  再次确认密码
                  <input
                    className="p-input"
                    name="repeat"
                    type="password"
                    required
                    autoComplete="new-password"
                  />
                </label>
              </>
            )}
            <ConfirmPassword />
            {formError && (
              <div className="p-alert error" role="alert">
                {formError}
              </div>
            )}
            <div className="p-actions">
              <button
                type="button"
                className="p-btn"
                disabled={busy}
                onClick={() => dialog.current?.close()}
              >
                取消
              </button>
              <button
                className={editing === "gm" ? "p-btn primary" : "p-btn danger"}
                disabled={busy}
              >
                {busy
                  ? "正在处理…"
                  : editing === "gm"
                    ? "确认创建"
                    : emailEnabled
                      ? "重置并发送邮件"
                      : "确认重置"}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  );
}

function MailSettings({ smtp, onSave }: { smtp: Smtp | null; onSave: (s: Smtp) => void }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [enabled, setEnabled] = useState(!!smtp?.enabled);
  const [stats, setStats] = useState<RegistrationStats | null>();
  const [statsError, setStatsError] = useState("");
  const [refreshing, setRefreshing] = useState(true);
  const [policyError, setPolicyError] = useState("");
  const [policyNotice, setPolicyNotice] = useState("");
  const [draft, setDraft] = useState<boolean>();
  const verified = stats?.policy.emailVerification;
  const requireSmtp = !!verified || (!!smtp?.enabled && stats === undefined);
  const canToggle = !!verified || (!!smtp?.enabled && enabled);
  const policyChanged = canToggle && draft !== undefined && draft !== verified;
  const canSavePolicy = policyChanged && !busy && !refreshing;

  useEffect(() => {
    if (!refreshing) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api<RegistrationStats>("/admin/registration-stats", { signal, cache: "no-store" })
      .then((next) => {
        if (signal.aborted) return;
        if (typeof next?.policy?.emailVerification !== "boolean") {
          throw new Error("未收到有效的注册策略，请刷新重试。");
        }
        setStats(next);
        setDraft((value) => (value === next.policy.emailVerification ? undefined : value));
        if (next.policy.emailVerification) setEnabled(true);
      })
      .catch((e) => {
        if (signal.aborted) return;
        // Old servers have no registration policy. Keep their SMTP controls available.
        if (e instanceof ApiError && [404, 405].includes(e.status)) setStats(null);
        else setStatsError(feedback(e));
      })
      .finally(() => {
        if (!signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
  }, [refreshing]);

  async function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stats || !canSavePolicy) return;
    const password = event.currentTarget.querySelector<HTMLInputElement>(
      '[name="currentPassword"]',
    );
    if (!password?.value) return;
    const currentPassword = password.value;
    password.value = "";
    setBusy("policy");
    setPolicyError("");
    setPolicyNotice("");
    try {
      const policy = await put<RegistrationPolicy>("/admin/registration-policy", {
        emailVerification: draft,
        currentPassword,
      });
      setStats({ ...stats, policy });
      setDraft(undefined);
      setPolicyNotice(policy.emailVerification ? "注册邮箱验证已开启。" : "注册邮箱验证已关闭。");
    } catch (e) {
      setPolicyError(feedback(e));
    } finally {
      setBusy("");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (requireSmtp && !enabled)) return;
    const form = event.currentTarget;
    const input = new FormData(form);
    setBusy("save");
    setError("");
    setResult("");
    try {
      const saved = await put<Smtp>("/admin/smtp", {
        host: input.get("host"),
        port: Number(input.get("port")),
        secure: input.get("secure") === "tls",
        username: input.get("username"),
        from: input.get("from"),
        enabled,
        password: input.get("password") || undefined,
        currentPassword: input.get("currentPassword"),
      });
      form
        .querySelectorAll<HTMLInputElement>('input[type="password"]')
        .forEach((i) => (i.value = ""));
      onSave(saved);
      setEnabled(saved.enabled);
      if (!saved.enabled) setDraft(undefined);
      setDirty(false);
      setResult("发信设置已保存。可以发送测试邮件确认配置。");
    } catch (e) {
      setError(feedback(e));
    } finally {
      setBusy("");
    }
  }
  async function test() {
    setBusy("test");
    setError("");
    setResult("");
    try {
      await post("/admin/smtp/test");
      setResult(`测试邮件已提交至发信服务器，收件人：${user?.email}。`);
    } catch (e) {
      setError(feedback(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="p-card sys-panel">
      <div className="sys-heading">
        <div>
          <h2>配置发信邮箱</h2>
          <p>
            使用邮箱服务商提供的 SMTP 地址和授权码。建议先保存并测试，确认收到邮件后再开启自动发信。
          </p>
        </div>
        <span className={`sys-tag ${smtp?.enabled ? "active" : ""}`}>
          {smtp?.enabled ? "发信已开启" : "发信未开启"}
        </span>
      </div>
      <form
        aria-label="配置发信邮箱"
        className="sys-form"
        onSubmit={submit}
        onChange={() => {
          setDirty(true);
          setResult("");
        }}
      >
        <div className="sys-columns">
          <label>
            SMTP 服务器
            <input
              className="p-input"
              name="host"
              placeholder="smtp.example.com"
              defaultValue={smtp?.host}
              required
            />
          </label>
          <label>
            端口
            <input
              className="p-input"
              name="port"
              type="number"
              min={1}
              max={65535}
              required
              defaultValue={smtp?.port ?? 465}
            />
          </label>
          <label>
            连接方式
            <select
              className="p-select"
              name="secure"
              defaultValue={smtp?.secure === false ? "starttls" : "tls"}
            >
              <option value="tls">SSL / TLS（通常为 465）</option>
              <option value="starttls">STARTTLS（通常为 587）</option>
            </select>
          </label>
          <label>
            发件人邮箱
            <input
              className="p-input"
              name="from"
              type="email"
              required
              placeholder="mail@example.com"
              defaultValue={smtp?.from}
            />
          </label>
          <label>
            SMTP 登录名
            <input
              name="username"
              className="p-input"
              defaultValue={smtp?.username}
              required
              autoComplete="off"
            />
          </label>
          <label>
            邮箱授权码
            <input
              className="p-input"
              type="password"
              name="password"
              autoComplete="new-password"
              required={!smtp?.hasPassword}
              placeholder={smtp?.hasPassword ? "留空保留已保存的授权码" : "填写发信服务授权码"}
            />
          </label>
        </div>
        <label className="sys-toggle">
          <input
            type="checkbox"
            name="enabled"
            checked={enabled}
            disabled={!!busy || requireSmtp}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          启用 SMTP 自动发信（重置用户密码时，自动发送临时密码）
        </label>
        {verified && <small>请先在下方关闭注册邮箱验证并保存，再关闭 SMTP 自动发信。</small>}
        {requireSmtp && !verified && statsError && (
          <small>请先刷新注册统计，确认验证状态后再关闭 SMTP。</small>
        )}
        <ConfirmPassword />
        {error && (
          <div className="p-alert error" role="alert">
            {error}
          </div>
        )}
        {result && (
          <div className="sys-success" role="status">
            {result}
          </div>
        )}
        <small>
          测试邮件只使用已保存的配置，发送到当前平台 GM 的邮箱。即使未开启自动发信也可测试。
        </small>
        {dirty && !busy && <small role="status">有未保存的更改。请先保存，再发送测试邮件。</small>}
        <div className="p-actions">
          <button disabled={!!busy} className="p-btn primary">
            {busy === "save" ? "保存中…" : "保存设置"}
          </button>
          <button
            type="button"
            className="p-btn"
            disabled={!!busy || !smtp || dirty}
            onClick={test}
          >
            <Send size={15} />
            {busy === "test" ? "正在发送…" : "发测试邮件给我"}
          </button>
        </div>
      </form>
      {stats !== null && (
        <>
          <div className="sys-heading">
            <div>
              <h2>注册邮箱验证</h2>
              <p>开启后，新用户注册时必须填写邮箱验证码。已有账号登录不受影响。</p>
            </div>
            {stats && (
              <span className={`sys-tag ${verified ? "active" : ""}`}>
                {verified ? "验证已开启" : "验证未开启"}
              </span>
            )}
          </div>
          {stats && (
            <form className="sys-form" aria-label="注册邮箱验证" onSubmit={savePolicy}>
              <div>
                <label className="sys-toggle">
                  <input
                    type="checkbox"
                    name="emailVerification"
                    disabled={!canToggle || !!busy || refreshing}
                    checked={draft ?? verified}
                    onChange={(event) => {
                      setDraft(
                        event.target.checked === verified ? undefined : event.target.checked,
                      );
                      setPolicyError("");
                      setPolicyNotice("");
                    }}
                  />
                  注册时验证邮箱
                </label>
                {!canToggle && <small>请先在上方启用 SMTP 自动发信并保存。</small>}
                <small>
                  验证码有效期 {stats.policy.codeTtlSeconds} 秒 · 重发冷却{" "}
                  {stats.policy.resendSeconds} 秒 · 人机验证未接入
                </small>
              </div>
              {policyChanged && <ConfirmPassword />}
              {policyError && (
                <div className="p-alert error" role="alert">
                  {policyError}
                </div>
              )}
              {policyNotice && (
                <div className="sys-success" role="status">
                  {policyNotice}
                </div>
              )}
              <button type="submit" className="p-btn primary" disabled={!canSavePolicy}>
                {busy === "policy" ? "保存中…" : "保存注册设置"}
              </button>
            </form>
          )}
          <div className="sys-list">
            <div className="sys-policy">
              <div>
                <strong>今日注册统计（北京时间）</strong>
                {stats && (
                  <>
                    <small>
                      验证码已发送 {stats.sentToday} · 注册成功 {stats.registeredToday} · 触发限流{" "}
                      {stats.limitedToday} · 发送失败 {stats.failedToday}
                    </small>
                    <small>
                      全站每 24 小时最多发送 {stats.dailyLimit} 封验证码邮件（滚动计算） ·{" "}
                      最近一次发信：
                      {stats.lastDelivery === "sent"
                        ? "已发送"
                        : stats.lastDelivery === "failed"
                          ? "失败"
                          : "暂无记录"}
                      {stats.lastDeliveryAt &&
                        ` · ${new Date(stats.lastDeliveryAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`}
                    </small>
                  </>
                )}
                {statsError && (
                  <div className="p-alert error" role="alert">
                    读取注册统计失败：{statsError}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="p-btn small"
                disabled={refreshing || !!busy}
                onClick={() => {
                  setStatsError("");
                  setPolicyError("");
                  setPolicyNotice("");
                  setRefreshing(true);
                }}
              >
                <RefreshCw size={15} />
                {refreshing ? "正在刷新…" : "刷新统计"}
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export default function SystemSettings() {
  const { refreshMe } = useAuth();
  const { refreshModules } = usePlatform();
  const [section, setSection] = useState(0);
  const [settings, setSettings] = useState<Settings>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<Preview>();
  const warning = useRef<HTMLDialogElement>(null);
  const [trustError, setTrustError] = useState("");
  const [trusted, setTrusted] = useState(false);
  useEffect(() => {
    if (preview) warning.current?.showModal();
  }, [preview]);
  const waiting = useRef<AbortController | null>(null);
  useEffect(() => () => waiting.current?.abort(), []);
  const isZip = file?.name.toLowerCase().endsWith(".zip");
  const maxUpload = isZip ? 8 * 1024 * 1024 : 256 * 1024;
  function cancelPreview() {
    if (busy || !preview) return;
    warning.current?.close();
    setPreview(undefined);
    setTrusted(false);
    setTrustError("");
    void del(`/admin/modules/previews/${preview.previewId}`).catch(() => {});
  }
  async function followReload(
    id: string,
    removing = false,
    expectedDigest?: string,
    restoredVersion?: string,
  ) {
    const gen = sessionGeneration();
    const controller = new AbortController();
    waiting.current = controller;
    setNotice(
      removing
        ? "正在移除失败的模块包并重新连接…"
        : restoredVersion
          ? `正在恢复 ${restoredVersion} 并重新连接…`
          : "已确认安装，正在重载 API 并核对模块状态…",
    );
    for (let n = 0; n < 30; n++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (controller.signal.aborted || !isCurrentSession(gen)) return;
      try {
        const fresh = await api<Settings>("/admin/settings", { signal: controller.signal });
        if (controller.signal.aborted || !isCurrentSession(gen)) return;
        const item = fresh.sdkModules?.find((m) => m.id === id);
        setSettings(fresh);
        if (
          removing
            ? !item
            : item &&
              (!expectedDigest || item.sha256 === expectedDigest) &&
              (!restoredVersion || item.version === restoredVersion) &&
              ["running", "failed"].includes(item.state)
        ) {
          await Promise.all([refreshModules(), refreshMe()]);
          if (item?.state === "failed") {
            setNotice("");
            setError(
              item.previousVersion
                ? `「${item.name}」升级失败或加载中断。请检查服务端日志，可在下方恢复 ${item.previousVersion}。`
                : `「${item.name}」启动失败或加载中断，已停止自动重试。请检查服务端日志，排除问题后移除失败包并重新安装。`,
            );
          } else setNotice(removing ? "已移除失败的模块包。" : `「${item?.name}」已启用。`);
          return;
        }
      } catch (e) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) throw e;
      }
    }
    setNotice("");
    setError("暂未确认 API 重载结果，请稍后刷新查看。无需重复上传。");
  }
  async function confirmCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || !trusted || busy) return;
    const form = event.currentTarget;
    const currentPassword = new FormData(form).get("currentPassword");
    setBusy("confirm");
    setTrustError("");
    try {
      const result = await post<{ id: string; reloading: boolean }>("/admin/modules/confirm", {
        previewId: preview.previewId,
        sha256: preview.sha256,
        trustServerCode: true,
        ...(preview.web && { trustWeb: true }),
        ...(preview.upgradeFrom && { upgradeFrom: preview.upgradeFrom }),
        currentPassword,
      });
      warning.current?.close();
      setPreview(undefined);
      setTrusted(false);
      if (result.reloading) await followReload(result.id, false, preview.sha256);
      else {
        setNotice("模块包已保存，当前 API 由外部程序托管，请重启 API 后查看启用结果。");
        await load();
      }
    } catch (e) {
      if (warning.current?.open) {
        setTrustError(feedback(e));
        const password = form.querySelector<HTMLInputElement>('input[type="password"]');
        if (password) password.value = "";
      } else {
        setNotice("");
        setError(feedback(e));
      }
    } finally {
      setBusy("");
    }
  }
  async function removeFailed({
    id,
    previousVersion,
    sha256,
  }: SdkPack & { previousVersion?: string }) {
    if (
      busy ||
      !window.confirm(
        previousVersion
          ? `移除升级失败的包并重新运行「${id}」${previousVersion}？恢复仅涉及模块包，不回滚数据。API 将重载，在线用户会短暂断线。`
          : `移除启动失败的模块「${id}」？已有数据会保留。API 将重载，在线用户会短暂断线。`,
      )
    )
      return;
    setBusy("remove");
    setError("");
    setNotice("");
    try {
      const result = await del<{ restoredVersion?: string }>(
        `/admin/modules/failed/${encodeURIComponent(id)}${previousVersion ? `?restoreFor=${sha256}` : ""}`,
      );
      await followReload(id, !result.restoredVersion, undefined, result.restoredVersion);
    } catch (e) {
      setError(feedback(e));
    } finally {
      setBusy("");
    }
  }
  const load = useCallback(async () => {
    setBusy("load");
    setError("");
    try {
      setSettings(await api<Settings>("/admin/settings"));
    } catch (e) {
      setError(feedback(e));
    } finally {
      setBusy("");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function change(m: Hosting, policy: Hosting["policy"]) {
    if (m.policy === policy || busy) return;
    setBusy(m.id);
    setError("");
    setNotice("");
    try {
      const updated = await put<Hosting>(`/admin/hosting/${encodeURIComponent(m.id)}`, { policy });
      setSettings(
        (s) => s && { ...s, hosting: s.hosting.map((row) => (row.id === m.id ? updated : row)) },
      );
      setNotice(`已更新「${m.name}」的开桌权限。`);
      await Promise.all([refreshMe(), refreshModules()]);
    } catch (e) {
      setError(feedback(e));
    } finally {
      setBusy("");
    }
  }
  async function install(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    const form = event.currentTarget;
    setBusy("upload");
    setError("");
    setNotice("");
    try {
      const body = new FormData();
      body.set("file", file);
      const installed = await api<Preview | { name: string }>("/admin/modules", {
        method: "POST",
        body,
      });
      setFile(undefined);
      form.reset();
      if ("requiresTrust" in installed) {
        setPreview(installed);
        setTrusted(false);
        setTrustError("");
        return;
      }
      setNotice(`「${installed.name}」已安装，可以从模块大厅进入。`);
      await Promise.all([refreshMe(), refreshModules(), load()]);
    } catch (e) {
      setError(feedback(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="sys-settings">
      <div className="p-head">
        <div>
          <h1>系统设置</h1>
          <p>仅平台 GM 可管理</p>
        </div>
        <button
          className="p-btn small"
          disabled={!!busy}
          onClick={() => {
            setNotice("");
            setSettings(undefined);
            void load();
          }}
        >
          <RefreshCw size={14} />
          刷新
        </button>
      </div>
      <nav className="sys-nav" aria-label="系统设置分类">
        {sections.map(({ name, icon: Icon }, index) => (
          <button
            key={name}
            type="button"
            aria-pressed={section === index}
            disabled={!!busy}
            onClick={() => {
              setSection(index);
              setNotice("");
              if (settings) setError("");
              setFile(undefined);
            }}
          >
            <Icon size={17} />
            {name}
          </button>
        ))}
      </nav>
      {error && (
        <div role="alert" className="p-alert error">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="sys-success">
          <Check size={16} />
          {notice}
        </div>
      )}
      {!settings ? (
        busy && <p role="status">正在读取设置…</p>
      ) : (
        <>
          {section === 0 && (
            <section className="p-card sys-panel">
              <div className="sys-heading">
                <div>
                  <h2>谁可以开新桌？</h2>
                  <p>逐个模块选择，立即生效。已有桌的主持人不会改变。</p>
                </div>
                <span className="sys-tag">{settings.hosting.length} 个模块</span>
              </div>
              {settings.hosting.length === 0 && <p>暂无可配置开桌权限的模块。</p>}
              <div className="sys-list sys-hosting">
                {settings.hosting.map((m) => (
                  <div key={m.id} className="sys-policy" aria-busy={busy === m.id}>
                    <div>
                      <strong>{m.name}</strong>
                      <small>
                        {m.enabled
                          ? "所有用户都可以开桌"
                          : m.policy === "gm"
                            ? "仅平台 GM 可以开桌"
                            : "平台 GM 或持有单次授权的用户可开桌"}
                      </small>
                    </div>
                    <div role="group" aria-label={`${m.name}开桌权限`} className="sys-switch">
                      {policies.map(([id, label]) => (
                        <button
                          type="button"
                          key={id}
                          aria-pressed={m.policy === id}
                          disabled={!!busy}
                          onClick={() => void change(m, id)}
                        >
                          {id === m.policy && <Check size={14} aria-hidden="true" />}
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="sys-note">
                <ShieldCheck size={19} />
                <div>
                  <strong>桌 GM 不等于平台 GM</strong>
                  <p>
                    平级时，开桌者只能主持自己的桌。选择「仅平台
                    GM」会暂停单次开桌授权。「沿用默认」按模块和部署设置判断，通用团默认平级。
                  </p>
                </div>
              </div>
            </section>
          )}
          {section === 1 && <Accounts emailEnabled={!!settings.smtp?.enabled} />}
          {section === 2 && (
            <MailSettings
              smtp={settings.smtp}
              onSave={(smtp) => setSettings({ ...settings, smtp })}
            />
          )}
          {section === 4 && <PackSettings />}
          {section === 6 && <BotManager scope="global" />}
          {section === 5 && (
            <section className="p-card sys-panel">
              <div className="sys-heading">
                <div>
                  <h2>平台云存储</h2>
                  <p>
                    仅存放完整剧本工程和封面。独立地图仍保存在本机或个人
                    GitHub。关闭后，本站作者的分享也会暂停，仓库作品仍可浏览。
                  </p>
                </div>
              </div>
              <label className="sys-toggle">
                <input
                  type="checkbox"
                  disabled={!!busy || settings.cloudEnabled === undefined}
                  checked={!!settings.cloudEnabled}
                  onChange={async (e) => {
                    const enabled = e.target.checked;
                    setBusy("cloud");
                    setError("");
                    setNotice("");
                    try {
                      await put("/admin/cloud-storage", { enabled });
                      setSettings({ ...settings, cloudEnabled: enabled });
                      setNotice(enabled ? "已开启平台云存储。" : "已关闭平台云存储。");
                    } catch (err) {
                      setError(feedback(err));
                    } finally {
                      setBusy("");
                    }
                  }}
                />
                允许用户使用平台云存储
              </label>
              <form
                className="sys-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const quotaMiB = Number(new FormData(e.currentTarget).get("quotaMiB"));
                  setBusy("quota");
                  setNotice("");
                  setError("");
                  try {
                    await put("/admin/cloud-storage", { enabled: settings.cloudEnabled, quotaMiB });
                    setSettings({ ...settings, cloudQuotaMiB: quotaMiB });
                    setNotice(`每人剧本书架容量已调整为 ${quotaMiB} MiB。`);
                  } catch (err) {
                    setError(feedback(err));
                  } finally {
                    setBusy("");
                  }
                }}
              >
                <label>
                  每位用户的剧本书架容量（MiB）
                  <input
                    className="p-input"
                    type="number"
                    min={1}
                    max={10240}
                    step={1}
                    required
                    name="quotaMiB"
                    defaultValue={settings.cloudQuotaMiB ?? 50}
                  />
                </label>
                <p>默认每人 50 MiB。调低后保留已有作品，超额用户需释放空间才能继续上传。</p>
                <button
                  className="p-btn primary"
                  disabled={!!busy || settings.cloudQuotaMiB === undefined}
                >
                  保存容量
                </button>
              </form>
              <p>
                {settings.cloudEnabled === undefined
                  ? "当前服务端尚不支持此功能。"
                  : "切换立即生效。关闭后保留服务器上的备份，重新开启前无法读取或写入。不会影响本机保存和个人 GitHub 连接。"}
              </p>
            </section>
          )}
          {section === 3 && (
            <section className="p-card sys-panel">
              <div className="sys-heading">
                <div>
                  <h2>安装模块</h2>
                  <p>声明式模块立即生效。完整 SDK 模块会先检查文件，确认后安装并自动重载 API。</p>
                </div>
                <a className="p-btn small" href="/module.json" download="module.json">
                  <Download size={15} />
                  下载声明式示例
                </a>
              </div>
              <form className="sys-upload" onSubmit={install}>
                <label>
                  <Upload size={25} />
                  <strong>{file?.name ?? "选择模块包"}</strong>
                  <small>
                    {file
                      ? `${Math.ceil(file.size / 1024)} KiB · 点击重新选择`
                      : "JSON 清单最大 256 KiB · ZIP 最大 8 MiB"}
                  </small>
                  <input
                    type="file"
                    disabled={!!busy}
                    aria-label="选择模块包"
                    accept=".zip,.json"
                    onChange={(e) => {
                      setFile(e.target.files?.[0]);
                      setNotice("");
                      setError("");
                    }}
                  />
                </label>
                {file && file.size > maxUpload && (
                  <div className="p-alert error" role="alert">
                    文件过大。请选择不超过 {isZip ? "8 MiB 的 ZIP 模块包" : "256 KiB 的 JSON 清单"}
                    。
                  </div>
                )}
                <button
                  className="p-btn primary"
                  type="submit"
                  disabled={!!busy || !file || file.size > maxUpload}
                >
                  <PackagePlus size={16} />
                  {busy === "upload" ? "正在检查…" : "安装到大厅"}
                </button>
              </form>
              <div className="sys-note sys-risk">
                <TriangleAlert size={18} />
                <div>
                  <strong>完整 SDK 模块会在服务器上执行代码</strong>
                  <p>
                    ZIP 根目录须有指定入口文件的
                    module.json。请先检查代码并确认来源可信。可为同版模块补装网页（不替换规则代码），或上传更高版本并确认升级。不会运行依赖安装脚本。
                  </p>
                </div>
              </div>
              <dialog
                ref={warning}
                className="sys-dialog sys-trust"
                aria-labelledby="sdk-warning-title"
                onCancel={(e) => {
                  e.preventDefault();
                  cancelPreview();
                }}
              >
                {preview && (
                  <form key={preview.previewId} className="sys-form" onSubmit={confirmCode}>
                    <div className="sys-heading">
                      <h2 id="sdk-warning-title">
                        {preview.upgradeFrom
                          ? `升级模块 ${preview.upgradeFrom} → ${preview.version}？`
                          : preview.addWeb
                            ? "为现有模块补装网页？"
                            : preview.web
                              ? "安装服务端代码与网页？"
                              : "安装服务端代码？"}
                      </h2>
                      <button
                        className="p-btn ghost small"
                        type="button"
                        disabled={!!busy}
                        aria-label="取消安装"
                        onClick={cancelPreview}
                      >
                        <X size={17} />
                      </button>
                    </div>
                    <div className="sys-note sys-risk">
                      <TriangleAlert size={20} />
                      <div>
                        <strong>此模块将获得与 API 服务相同的权限</strong>
                        <p>
                          它可以读写数据库和服务器文件、访问密钥并连接外部网络。恶意代码可能导致资料泄露、数据丢失或服务中断。文件检查不代表代码安全。
                        </p>
                        {preview.upgradeFrom && (
                          <p>
                            升级会替换现有服务端代码{preview.web && "并安装新版网页"}
                            。平台会备份旧包，启动失败时可恢复，但不会备份或回滚桌和角色卡数据。请先确认兼容性并自行备份数据。
                          </p>
                        )}
                        {preview.web && (
                          <p>
                            随包网页将公开提供，在平台同一来源运行，可访问浏览器中的本站数据。请同时审查网页脚本。
                            {preview.addWeb && "已核对同版服务端代码，保留现有桌和角色卡。"}
                          </p>
                        )}
                      </div>
                    </div>
                    <dl className="sys-package-info">
                      <dt>模块</dt>
                      <dd>
                        {preview.name} · {preview.id}
                      </dd>
                      <dt>版本</dt>
                      <dd>
                        {preview.version} · SDK {preview.sdk}
                      </dd>
                      <dt>入口</dt>
                      <dd>
                        {preview.entry}（共 {preview.fileCount} 个文件）
                      </dd>
                      <dt>SHA-256</dt>
                      <dd>
                        <code>{preview.sha256}</code>
                      </dd>
                    </dl>
                    <p>
                      目前还没有执行代码。确认后 API
                      将重载，在线用户会短暂断线。请避开正在跑团的时段。确认在 5 分钟后失效。
                    </p>
                    <label className="sys-toggle">
                      <input
                        type="checkbox"
                        required
                        checked={trusted}
                        onChange={(e) => setTrusted(e.target.checked)}
                      />
                      我信任此模块的来源，并接受上述风险
                    </label>
                    <ConfirmPassword />
                    {trustError && (
                      <div role="alert" className="p-alert error">
                        {trustError}
                      </div>
                    )}
                    <div className="p-actions">
                      <button
                        type="button"
                        className="p-btn"
                        onClick={cancelPreview}
                        disabled={!!busy}
                      >
                        取消
                      </button>
                      <button type="submit" disabled={!trusted || !!busy} className="p-btn danger">
                        {busy
                          ? "正在确认…"
                          : preview.upgradeFrom
                            ? "确认升级并重载"
                            : "确认安装并重载"}
                      </button>
                    </div>
                  </form>
                )}
              </dialog>
              {!!settings.sdkModules?.length && (
                <div className="sys-list">
                  <h3>服务端 SDK 模块</h3>
                  {settings.sdkModules.map((m) => (
                    <div className="sys-policy" key={m.id}>
                      <div>
                        <strong>
                          {m.name} · {m.version}
                        </strong>
                        <small>{m.id}</small>
                      </div>
                      <div className="p-actions">
                        <span className="sys-tag" data-state={m.state}>
                          {
                            {
                              pending: "待重载",
                              loading: "正在加载",
                              running: "运行中",
                              failed: "启动失败",
                            }[m.state]
                          }
                        </span>
                        {m.state === "loading" && (
                          <small>
                            若加载中断，首次加载满 5 分钟后请刷新，
                            {m.previousVersion ? "再恢复旧包。" : "再移除失败包并重新安装。"}
                          </small>
                        )}
                        {m.state === "failed" && (
                          <button
                            className="p-btn small danger"
                            disabled={!!busy}
                            onClick={() => void removeFailed(m)}
                          >
                            {m.previousVersion ? `恢复 ${m.previousVersion}` : "移除失败包"}
                          </button>
                        )}
                        {m.state === "running" && (
                          <Link className="p-btn small" to="/workspace">
                            返回大厅
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {settings.hosting.some((m) => m.installed) && (
                <div className="sys-list">
                  <h3>已安装的声明式模块</h3>
                  {settings.hosting
                    .filter((m) => m.installed)
                    .map((m) => (
                      <div key={m.id} className="sys-policy">
                        <strong>{m.name}</strong>
                        <Link className="p-btn small" to={`/workspace/modules/${m.id}/tables`}>
                          进入模块
                        </Link>
                      </div>
                    ))}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
