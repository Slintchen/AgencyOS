import { Bookshelf } from "./shelf/StorePage";
import { SyncPanel } from "./sync/SyncPanel";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "../Auth";
import { isCurrentSession, post, sessionGeneration, type AccountProfile, type Me } from "../api";
import { savePassword, shouldRememberPassword } from "../browserLogin";
import { Loading } from "../ui";
import { editProfileDraft, profileChanges } from "./profile-draft";
import { usePlatform } from "./PlatformProvider";
import { MusicAccounts } from "./music/MusicAccounts";
import "./music/music.css";
import "./profile.css";

type Feedback = { kind: "ok" | "error"; message: string };

function FormFeedback({ feedback }: { feedback: Feedback | null }) {
  if (!feedback) return null;
  return (
    <p className={`p-alert ${feedback.kind}`} role={feedback.kind === "error" ? "alert" : "status"}>
      {feedback.message}
    </p>
  );
}

function ProfileDetails({ user }: { user: Me }) {
  const { saveProfile } = useAuth();
  const [draft, setDraft] = useState<Partial<AccountProfile>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const displayName = draft.displayName ?? user.displayName;
  const signature = draft.signature ?? user.signature;
  const changes = profileChanges(user, draft);

  function edit(field: keyof AccountProfile, value: string) {
    setDraft((current) => editProfileDraft(current, user, field, value));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (changes.displayName === "") {
      setFeedback({ kind: "error", message: "请输入昵称。" });
      return;
    }

    if (!Object.keys(changes).length) return;

    setSaving(true);
    setFeedback(null);
    try {
      const saved = await saveProfile(changes);
      if (!saved) return;
      setDraft({});
      setFeedback({ kind: "ok", message: "个人资料已保存。" });
    } catch (error) {
      setFeedback({ kind: "error", message: (error as Error).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="p-card profile-card" aria-labelledby="profile-heading">
      <div className="p-card-head">
        <h2 id="profile-heading">账号资料</h2>
      </div>
      <dl className="profile-account">
        <dt>邮箱</dt>
        <dd>{user.email}</dd>
        <dt>{user.role === "gm" ? "账号" : "玩家"} ID</dt>
        <dd>{user.id}</dd>
        {user.signature && (
          <>
            <dt>当前签名</dt>
            <dd>{user.signature}</dd>
          </>
        )}
      </dl>
      <form onSubmit={submit}>
        <fieldset disabled={saving}>
          <label className="p-field">
            昵称
            <input
              className="p-input"
              name="displayName"
              autoComplete="nickname"
              value={displayName}
              onChange={(event) => edit("displayName", event.target.value)}
              maxLength={60}
              required
            />
          </label>
          <label className="p-field">
            个人签名
            <input
              className="p-input"
              name="signature"
              value={signature}
              onChange={(event) => edit("signature", event.target.value)}
              maxLength={160}
              autoComplete="off"
            />
            <small className="profile-limit">{signature.length} / 160</small>
          </label>
        </fieldset>
        <FormFeedback feedback={feedback} />
        <div className="p-actions">
          <button className="p-btn primary" disabled={saving || !Object.keys(changes).length}>
            {saving ? "保存中…" : "保存资料"}
          </button>
        </div>
      </form>
    </section>
  );
}

function PasswordForm({ email }: { email: string }) {
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    const currentPassword = String(fields.get("currentPassword") ?? "");
    const newPassword = String(fields.get("newPassword") ?? "");
    if (newPassword !== fields.get("confirmPassword")) {
      setFeedback({ kind: "error", message: "两次输入的新密码不一致。" });
      return;
    }

    const gen = sessionGeneration();
    setSaving(true);
    setFeedback(null);
    try {
      await post("/auth/password", { currentPassword, newPassword });
      if (!isCurrentSession(gen)) return;
      if (shouldRememberPassword()) void savePassword(email, newPassword);
      form.reset();
      setFeedback({ kind: "ok", message: "密码已更新，其他登录会话已退出。" });
    } catch (error) {
      if (isCurrentSession(gen)) setFeedback({ kind: "error", message: (error as Error).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="p-card profile-card" aria-labelledby="password-heading">
      <div className="p-card-head">
        <h2 id="password-heading">修改密码</h2>
      </div>
      <p className="profile-hint">修改后其他设备和浏览器会话需要重新登录。</p>
      <form onSubmit={submit}>
        <fieldset disabled={saving}>
          <label className="p-field">
            当前密码
            <input
              className="p-input"
              type="password"
              name="currentPassword"
              autoComplete="current-password"
              maxLength={128}
              required
            />
          </label>
          <label className="p-field">
            新密码
            <input
              className="p-input"
              type="password"
              name="newPassword"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              aria-describedby="password-length"
              required
            />
            <small className="profile-hint" id="password-length">
              10–128 个字符
            </small>
          </label>
          <label className="p-field">
            确认新密码
            <input
              className="p-input"
              type="password"
              name="confirmPassword"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
            />
          </label>
        </fieldset>
        <FormFeedback feedback={feedback} />
        <div className="p-actions">
          <button className="p-btn primary" disabled={saving}>
            {saving ? "验证中…" : "更新密码"}
          </button>
        </div>
      </form>
    </section>
  );
}

export default function ProfilePage() {
  const { user, meLoaded, sessionGen } = useAuth();
  const { hasCapability } = usePlatform();
  if (!user || !meLoaded) return <Loading label="正在读取个人资料…" />;

  return (
    <div>
      <div className="p-head">
        <h1>个人资料</h1>
        <Link className="p-btn" to="/workspace">
          <ArrowLeft size={15} aria-hidden="true" /> 返回模块大厅
        </Link>
      </div>
      <Bookshelf key={`shelf-${sessionGen}`} />
      <div className="profile-grid" key={sessionGen}>
        <ProfileDetails user={user} />
        <PasswordForm email={user.email} />
      </div>
      {hasCapability("tables.music-v1") && <MusicAccounts key={`music-${user.id}-${sessionGen}`} />}
      <details className="p-card profile-sync" key={`sync-${sessionGen}`}>
        <summary>云同步设置 · GitHub 私有仓库</summary>
        <SyncPanel kind="settings" />
      </details>
    </div>
  );
}
