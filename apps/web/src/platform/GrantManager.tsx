import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, KeyRound, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { dateTime, isCurrentSession, sessionGeneration } from "../api";
import { useAuth } from "../Auth";
import { createGrant, createOperationId, listContacts, listGrants, revokeGrant } from "./api";
import { usePlatform } from "./PlatformProvider";
import type { Contact, GrantState, HostGrant } from "./types";

const stateLabels: Record<GrantState, { text: string; tone: string }> = {
  available: { text: "可用（未使用）", tone: "ok" },
  pending: { text: "待确认", tone: "warn" },
  active: { text: "主持中", tone: "accent" },
  ended: { text: "桌已结束", tone: "" },
  expired: { text: "已过期", tone: "" },
  revoked: { text: "已撤销", tone: "danger" },
};

export function GrantManager() {
  const [searchParams] = useSearchParams();
  const initialModule = searchParams.get("module") ?? "";
  const initialTableId = searchParams.get("tableId") ?? "";

  const { user, refreshMe } = useAuth();
  const { modules } = usePlatform();

  const [grants, setGrants] = useState<HostGrant[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [revoking, setRevoking] = useState("");

  const [creating, setCreating] = useState(!!initialModule || !!initialTableId);
  const [mode, setMode] = useState<"launch" | "table">(initialTableId ? "table" : "launch");
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedModule, setSelectedModule] = useState(initialModule);
  const [tableIdInput, setTableIdInput] = useState(initialTableId);
  const [expiresLocal, setExpiresLocal] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const opRef = useRef<{ key: string; id: string } | null>(null);

  const runningModules = modules.filter((m) => m.state === "running" && !!m.id);

  useEffect(() => {
    if (!selectedModule && runningModules.length > 0) {
      setSelectedModule(runningModules[0].id!);
    }
  }, [selectedModule, runningModules]);

  const load = useCallback(async () => {
    const gen = sessionGeneration();
    setError("");
    try {
      const [grantList, contactList] = await Promise.all([listGrants(), listContacts()]);
      if (!isCurrentSession(gen)) return;
      setGrants(grantList);
      setContacts(contactList);
    } catch (e) {
      if (!isCurrentSession(gen)) return;
      setError((e as Error).message);
    } finally {
      if (isCurrentSession(gen)) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const eligibleContacts = contacts.filter((c) => c.id !== user?.id);
  const pickedContact = eligibleContacts.find((c) => c.id === selectedUserId) ?? null;

  async function handleSubmitGrant(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setFormError("");
    if (!selectedUserId) {
      setFormError("请从联系人列表中选择要授权的用户（按用户 ID 核对）。");
      return;
    }
    if (!selectedModule) {
      setFormError("请选择规则模块。");
      return;
    }
    if (
      mode === "launch" &&
      runningModules.find((m) => m.id === selectedModule)?.tables.openHosting.policy === "gm"
    ) {
      setFormError("该模块仅允许平台 GM 开桌。请在系统设置中更改，或选择移交已有桌。");
      return;
    }
    const targetTableId = mode === "table" ? tableIdInput.trim() : "";
    if (mode === "table" && !targetTableId) {
      setFormError("请输入或带入要移交主持的桌 ID（UUID）。");
      return;
    }
    if (!confirming) {
      setConfirming(true);
      return;
    }
    const expiresAt =
      mode === "launch" && expiresLocal ? new Date(expiresLocal).toISOString() : undefined;
    const key = JSON.stringify({ selectedUserId, selectedModule, targetTableId, expiresAt });
    if (!opRef.current || opRef.current.key !== key) {
      opRef.current = { key, id: createOperationId() };
    }
    setSubmitting(true);
    try {
      await createGrant({
        userId: selectedUserId,
        module: selectedModule,
        tableId: mode === "table" ? targetTableId : null,
        expiresAt,
        operationId: opRef.current.id,
      });
      opRef.current = null;
      setConfirming(false);
      setCreating(false);
      setSelectedUserId("");
      setTableIdInput("");
      setExpiresLocal("");
      setStatusMsg({ kind: "ok", text: "主持授权已发放。" });
      await load();
      void refreshMe();
    } catch (err) {
      setFormError((err as Error).message);
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevoke(grant: HostGrant) {
    if (revoking || grant.state !== "available") return;
    if (!window.confirm(`确认撤销对 ${grant.userName ?? grant.userId} 的未使用授权？`)) return;
    setRevoking(grant.id);
    setStatusMsg(null);
    try {
      await revokeGrant(grant.id);
      setStatusMsg({ kind: "ok", text: "已撤销该未使用授权。" });
      await load();
      void refreshMe();
    } catch (err) {
      setStatusMsg({ kind: "error", text: (err as Error).message });
    } finally {
      setRevoking("");
    }
  }

  return (
    <div>
      <div className="p-head">
        <div>
          <div style={{ marginBottom: 6 }}>
            <Link className="p-btn ghost small" to="/workspace" style={{ paddingLeft: 0 }}>
              <ArrowLeft size={14} />
              返回模块大厅
            </Link>
          </div>
          <h1>主持授权管理</h1>
          <p>仅平台 GM 可管理。可授权玩家在指定模块发起一张新桌，或将已有桌的主持权移交给对方。</p>
        </div>
        <div className="p-actions">
          <button type="button" className="p-btn" disabled={loading} onClick={() => void load()}>
            <RefreshCw size={15} />
            刷新
          </button>
          <button
            type="button"
            className="p-btn primary"
            onClick={() => {
              opRef.current = null;
              setConfirming(false);
              setFormError("");
              setCreating(true);
            }}
          >
            <Plus size={15} />
            发放授权
          </button>
        </div>
      </div>

      <div className="p-alert warn">
        <AlertTriangle size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
        重要提示：授权一旦用于某张桌（含移交已有桌），将持续至该桌结束且
        <strong>不可中途撤销</strong>；移交已有桌会<strong>替换原主持人</strong>
        （并非共同主持）。被授权者已阅读过的模块 GM / 守密人规则资料与本桌秘密无法收回。
      </div>

      {error && <div className="p-alert error">{error}</div>}
      {statusMsg && <div className={`p-alert ${statusMsg.kind}`}>{statusMsg.text}</div>}

      {loading && !grants.length ? (
        <div className="p-empty">正在读取授权列表…</div>
      ) : !grants.length ? (
        <div className="p-empty">
          <h3>暂无主持授权记录</h3>
          <p>点击“发放授权”向某位用户授予临时主持权限。</p>
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="p-data-table">
            <thead>
              <tr>
                <th>被授权人</th>
                <th>模块</th>
                <th>类型 / 对应桌</th>
                <th>状态</th>
                <th>创建 / 有效期</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {grants.map((g) => {
                const st = stateLabels[g.state] ?? { text: g.state, tone: "" };
                const mod = modules.find((m) => m.id === g.module);
                return (
                  <tr key={g.id}>
                    <td>
                      <b>{g.userName || "未知用户"}</b>
                      <div style={{ fontSize: 11, color: "var(--p-subtle)" }}>{g.userId}</div>
                    </td>
                    <td>{mod?.name ?? g.module}</td>
                    <td>
                      {g.tableId ? (
                        <>移交已有桌：{g.tableTitle || g.tableId}</>
                      ) : g.usedTableId ? (
                        <>发起新桌（已用于 {g.tableTitle || g.usedTableId}）</>
                      ) : (
                        "允许发起一张新桌"
                      )}
                    </td>
                    <td>
                      <span className={`p-badge ${st.tone}`}>{st.text}</span>
                    </td>
                    <td style={{ fontSize: 12, color: "var(--p-muted)" }}>
                      <div>创建：{dateTime(g.createdAt)}</div>
                      {g.expiresAt && <div>过期：{dateTime(g.expiresAt)}</div>}
                      {g.usedAt && <div>使用：{dateTime(g.usedAt)}</div>}
                      {g.revokedAt && <div>撤销：{dateTime(g.revokedAt)}</div>}
                    </td>
                    <td>
                      {g.state === "available" ? (
                        <button
                          type="button"
                          className="p-btn danger small"
                          disabled={revoking === g.id}
                          onClick={() => void handleRevoke(g)}
                        >
                          <Trash2 size={13} />
                          撤销
                        </button>
                      ) : (
                        <span style={{ fontSize: 12, color: "var(--p-subtle)" }}>不可撤销</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <div
          className="platform-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) {
              setConfirming(false);
              setCreating(false);
            }
          }}
        >
          <section
            className="platform-modal"
            role="dialog"
            aria-modal="true"
            aria-label="发放主持授权"
          >
            <div className="platform-modal-head">
              <h2>
                <KeyRound size={17} style={{ verticalAlign: "middle", marginRight: 6 }} />
                发放主持授权
              </h2>
              <button
                type="button"
                className="p-btn ghost small"
                aria-label="关闭"
                disabled={submitting}
                onClick={() => {
                  setConfirming(false);
                  setCreating(false);
                }}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSubmitGrant}>
              <div className="p-field">
                <label htmlFor="grant-mode">授权方式</label>
                <select
                  id="grant-mode"
                  className="p-select"
                  value={mode}
                  disabled={submitting}
                  onChange={(e) => {
                    setMode(e.target.value as "launch" | "table");
                    setConfirming(false);
                  }}
                >
                  <option value="launch">允许发起一张新桌（使用前可撤销 / 可设有效期）</option>
                  <option value="table">移交已有桌的主持权（立即生效，替换原主持人）</option>
                </select>
              </div>

              <div className="p-field">
                <label htmlFor="grant-user">被授权用户（按联系人 ID 核对）</label>
                <select
                  id="grant-user"
                  className="p-select"
                  value={selectedUserId}
                  disabled={submitting}
                  required
                  onChange={(e) => {
                    setSelectedUserId(e.target.value);
                    setConfirming(false);
                  }}
                >
                  <option value="">请选择用户…</option>
                  {eligibleContacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.displayName}（{c.role === "gm" ? "平台 GM" : "玩家"} · {c.id.slice(0, 8)}）
                    </option>
                  ))}
                </select>
              </div>

              <div className="p-field">
                <label htmlFor="grant-module">规则模块</label>
                <select
                  id="grant-module"
                  className="p-select"
                  value={selectedModule}
                  disabled={submitting}
                  required
                  onChange={(e) => {
                    setSelectedModule(e.target.value);
                    setConfirming(false);
                  }}
                >
                  {runningModules.map((m) => (
                    <option key={m.id!} value={m.id!}>
                      {m.name ?? m.id}（{m.id}）
                      {mode === "launch" && m.tables.openHosting.policy === "gm"
                        ? " · 仅平台 GM"
                        : ""}
                    </option>
                  ))}
                </select>
              </div>

              {mode === "table" ? (
                <div className="p-field">
                  <label htmlFor="grant-table-id">已有桌 ID（UUID）</label>
                  <input
                    id="grant-table-id"
                    className="p-input"
                    value={tableIdInput}
                    disabled={submitting}
                    required
                    placeholder="从具体任务、剧本或通用桌页点击“移交主持”自动带入"
                    onChange={(e) => {
                      setTableIdInput(e.target.value);
                      setConfirming(false);
                    }}
                  />
                  <small>移交会替换原主持人，且被移交者不得曾以玩家身份加入过该桌。</small>
                </div>
              ) : (
                <div className="p-field">
                  <label htmlFor="grant-expires">未使用前的过期时间（选填）</label>
                  <input
                    id="grant-expires"
                    type="datetime-local"
                    className="p-input"
                    value={expiresLocal}
                    disabled={submitting}
                    onChange={(e) => {
                      setExpiresLocal(e.target.value);
                      setConfirming(false);
                    }}
                  />
                  <small>一旦用于发起新桌，授权将持续至该桌结束，不再受此过期时间限制。</small>
                </div>
              )}

              {confirming && pickedContact && (
                <div className="p-alert warn">
                  <strong>请二次核对授权信息：</strong>
                  <div>
                    目标用户：{pickedContact.displayName}（ID: {pickedContact.id}）
                  </div>
                  <div>模块：{selectedModule}</div>
                  <div>
                    范围：
                    {mode === "table"
                      ? `移交已有桌 ${tableIdInput.trim()}（将替换原主持人，立即生效且不可撤销）`
                      : `允许发起一张新桌${expiresLocal ? `（未使用前截止 ${expiresLocal}）` : ""}`}
                  </div>
                  <div>提示：对方查看过的 GM / 守密人规则资料与本桌秘密在桌结束后无法收回。</div>
                </div>
              )}

              {formError && <div className="p-alert error">{formError}</div>}

              <div className="p-actions" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="p-btn"
                  disabled={submitting}
                  onClick={() => {
                    if (confirming) setConfirming(false);
                    else setCreating(false);
                  }}
                >
                  {confirming ? "返回修改" : "取消"}
                </button>
                <button type="submit" className="p-btn primary" disabled={submitting}>
                  {submitting ? "正在提交…" : confirming ? "确认发放授权" : "下一步：核对影响"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
