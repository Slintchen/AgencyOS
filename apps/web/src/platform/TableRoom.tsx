import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Dices,
  FileSpreadsheet,
  KeyRound,
  Lock,
  MessageSquare,
  Play,
  RefreshCw,
  Send,
  Square,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { ApiError, dateTime, isCurrentSession, sessionGeneration } from "../api";
import { useAuth } from "../Auth";
import { hasSupportedSheets, hasUnsupportedSheetFormat } from "../module-ui/registry";
import {
  createOperationId,
  endTable,
  getTable,
  joinTable,
  leaveTable,
  listSheets,
  listTableMessages,
  listTableRolls,
  listTableSheets,
  postTableMessage,
  rollFreeDice,
  startTable,
} from "./api";
import { DiceRollCard } from "./DiceRollCard";
import {
  genericTableStatusLabels,
  mergeDiceRollsNewestFirst,
  mergeTableMessages,
  rollAsTableMessage,
} from "./helpers";
import { usePlatform } from "./PlatformProvider";
import { useGenericTableRealtime } from "./realtime";
import { SheetRenderer } from "./sheets/SheetRenderer";
import type {
  DiceRoll,
  DiceVisibility,
  GenericTable,
  Sheet,
  SheetActionResult,
  TableMessage,
} from "./types";

export function TableRoom() {
  const { tableId } = useParams();
  const { user, refreshMe } = useAuth();
  const { moduleById } = usePlatform();

  const [table, setTable] = useState<GenericTable | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyAction, setBusyAction] = useState("");

  const [tab, setTab] = useState<"chat" | "rolls" | "sheets">("chat");
  const [messages, setMessages] = useState<TableMessage[]>([]);
  const [moreMessages, setMoreMessages] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [rolls, setRolls] = useState<DiceRoll[]>([]);
  const [moreRolls, setMoreRolls] = useState(false);

  const [tableSheets, setTableSheets] = useState<Sheet[]>([]);
  const [selectedSheetId, setSelectedSheetId] = useState<string>("");
  const [ownSheets, setOwnSheets] = useState<Sheet[]>([]);

  // Join inputs (password is never persisted).
  const [joinPassword, setJoinPassword] = useState("");
  const [joinSheetId, setJoinSheetId] = useState("");

  // Chat compose with stable operationId per logical send.
  const [chatText, setChatText] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const chatOpRef = useRef<{ text: string; id: string } | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);

  // Free dice form (never auto-retried).
  const [diceExpr, setDiceExpr] = useState("1d20");
  const [dicePurpose, setDicePurpose] = useState("");
  const [diceVis, setDiceVis] = useState<DiceVisibility>("table");
  const [rolling, setRolling] = useState(false);

  const module = moduleById(table?.module);
  const supportsSheets = !!module && hasSupportedSheets(module);
  const unsupportedSheetFormat = !!module && hasUnsupportedSheetFormat(module);
  const seatedKind = useMemo(
    () => (supportsSheets ? (module?.sheets?.kinds.find((k) => k.seat !== "none") ?? null) : null),
    [supportsSheets, module],
  );

  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    if (!table) return map;
    for (const h of table.hosts) map.set(h.id, h.displayName);
    for (const p of table.players) map.set(p.id, p.displayName);
    if (user) map.set(user.id, user.displayName);
    return map;
  }, [table, user]);

  const loadTable = useCallback(async () => {
    if (!tableId) return null;
    const gen = sessionGeneration();
    try {
      const next = await getTable(tableId);
      if (!isCurrentSession(gen)) return null;
      setTable(next);
      setError("");
      if (!next.access.viewer) {
        // Clear any stale privileged data on access loss.
        setMessages([]);
        setRolls([]);
        setTableSheets([]);
      } else if (next.status === "ended") {
        setTableSheets([]);
      }
      return next;
    } catch (e) {
      if (!isCurrentSession(gen)) return null;
      const err = e as Error;
      setError(err.message);
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
        setTable(null);
        setMessages([]);
        setRolls([]);
        setTableSheets([]);
      }
      return null;
    } finally {
      if (isCurrentSession(gen)) setLoading(false);
    }
  }, [tableId]);

  const loadLatestMessages = useCallback(async () => {
    if (!tableId) return;
    const gen = sessionGeneration();
    try {
      const page = await listTableMessages(tableId, { limit: 50 });
      if (!isCurrentSession(gen)) return;
      setMessages((prev) => mergeTableMessages(prev, page.items));
      setMoreMessages((prev) => prev || page.more);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
        if (isCurrentSession(gen)) setMessages([]);
      }
    }
  }, [tableId]);

  const loadRolls = useCallback(async () => {
    if (!tableId) return;
    const gen = sessionGeneration();
    try {
      const page = await listTableRolls(tableId, { limit: 50 });
      if (!isCurrentSession(gen)) return;
      setRolls((prev) => mergeDiceRollsNewestFirst(prev, page.items));
      setMoreRolls((prev) => prev || page.more);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
        if (isCurrentSession(gen)) setRolls([]);
      }
    }
  }, [tableId]);

  const loadSeatedSheets = useCallback(async () => {
    if (!tableId) return;
    const gen = sessionGeneration();
    try {
      const list = await listTableSheets(tableId);
      if (!isCurrentSession(gen)) return;
      setTableSheets(list);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
        if (isCurrentSession(gen)) setTableSheets([]);
      }
    }
  }, [tableId]);

  const refreshAll = useCallback(async () => {
    const next = await loadTable();
    if (!next || !next.access.viewer) return;
    await Promise.all([
      loadLatestMessages(),
      loadRolls(),
      next.status !== "ended" ? loadSeatedSheets() : Promise.resolve(),
    ]);
  }, [loadTable, loadLatestMessages, loadRolls, loadSeatedSheets]);

  useEffect(() => {
    setLoading(true);
    setTable(null);
    setMessages([]);
    setMoreMessages(false);
    setRolls([]);
    setMoreRolls(false);
    setTableSheets([]);
    void refreshAll();
  }, [tableId, refreshAll]);

  // Load user's own sheets of the seated kind when joining a recruiting table.
  useEffect(() => {
    if (
      !table ||
      table.status !== "recruiting" ||
      table.access.host ||
      table.access.member ||
      !seatedKind
    ) {
      return;
    }
    const gen = sessionGeneration();
    void listSheets(table.module)
      .then((list) => {
        if (!isCurrentSession(gen)) return;
        const matching = list.filter((s) => s.kind === seatedKind.id);
        setOwnSheets(matching);
        setJoinSheetId((prev) =>
          matching.some((s) => s.id === prev)
            ? prev
            : seatedKind.seat === "required"
              ? (matching[0]?.id ?? "")
              : "",
        );
      })
      .catch(() => {});
  }, [table, seatedKind]);

  useGenericTableRealtime(table?.access.viewer ? tableId : undefined, {
    onMessage: (msg) => {
      setMessages((prev) => mergeTableMessages(prev, [msg]));
      if (msg.kind === "roll" && msg.roll) {
        setRolls((prev) => mergeDiceRollsNewestFirst(prev, [msg.roll!]));
      }
    },
    onTableChanged: () => {
      void (async () => {
        const next = await loadTable();
        void refreshMe();
        if (next?.access.viewer && next.status !== "ended") {
          void loadSeatedSheets();
        }
      })();
    },
    onSheetChanged: () => {
      if (table?.access.viewer && table.status !== "ended") {
        void loadSeatedSheets();
      }
    },
    onRejoin: () => {
      void refreshAll();
    },
    onPoll: () => {
      void refreshAll();
    },
  });

  async function handleLoadOlderMessages() {
    if (!tableId || !messages.length || loadingHistory) return;
    const before = messages[0].id;
    const el = streamRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    setLoadingHistory(true);
    try {
      const page = await listTableMessages(tableId, { before, limit: 50 });
      setMessages((prev) => mergeTableMessages(prev, page.items));
      setMoreMessages(page.more);
      requestAnimationFrame(() => {
        if (el) el.scrollTop = prevTop + (el.scrollHeight - prevHeight);
      });
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setLoadingHistory(false);
    }
  }

  async function handleJoin(e: FormEvent) {
    e.preventDefault();
    if (!tableId || busyAction) return;
    if (seatedKind?.seat === "required" && !joinSheetId) {
      setActionError("加入本桌必须先选择一张可入座的角色卡。");
      return;
    }
    setBusyAction("join");
    setActionError("");
    try {
      const next = await joinTable(tableId, {
        password: joinPassword || undefined,
        sheetId: joinSheetId || undefined,
      });
      setJoinPassword("");
      setTable(next);
      await refreshAll();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusyAction("");
    }
  }

  async function handleLifecycle(kind: "leave" | "start" | "end") {
    if (!tableId || busyAction) return;
    if (
      kind === "end" &&
      !window.confirm("确认结束本桌？结束后无法继续聊天、掷骰或运行卡面动作。")
    ) {
      return;
    }
    setBusyAction(kind);
    setActionError("");
    try {
      const next =
        kind === "leave"
          ? await leaveTable(tableId)
          : kind === "start"
            ? await startTable(tableId)
            : await endTable(tableId);
      setTable(next);
      if (kind === "end") {
        setTableSheets([]);
        void refreshMe();
      }
      await refreshAll();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusyAction("");
    }
  }

  async function handleSendChat(e: FormEvent) {
    e.preventDefault();
    if (!tableId || sendingChat) return;
    const text = chatText.trim();
    if (!text) return;
    if (!chatOpRef.current || chatOpRef.current.text !== text) {
      chatOpRef.current = { text, id: createOperationId() };
    }
    setSendingChat(true);
    setActionError("");
    try {
      const posted = await postTableMessage(tableId, { text, operationId: chatOpRef.current.id });
      chatOpRef.current = null;
      setChatText("");
      setMessages((prev) => mergeTableMessages(prev, [posted]));
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setSendingChat(false);
    }
  }

  async function handleFreeRoll(e: FormEvent) {
    e.preventDefault();
    if (!tableId || rolling) return;
    const expression = diceExpr.trim();
    if (!expression) return;
    setRolling(true);
    setActionError("");
    try {
      const rolled = await rollFreeDice({
        tableId,
        expression,
        purpose: dicePurpose.trim() || undefined,
        visibility: diceVis,
      });
      setRolls((prev) => mergeDiceRollsNewestFirst(prev, [rolled]));
      setMessages((prev) =>
        mergeTableMessages(prev, [rollAsTableMessage(tableId, rolled, user?.displayName ?? null)]),
      );
      setDicePurpose("");
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setRolling(false);
    }
  }

  if (loading && !table) {
    return <div className="p-empty">正在接入本桌…</div>;
  }

  if (!table) {
    return (
      <div className="p-empty">
        <h3>无法打开这张桌</h3>
        <p>{error || "没有找到这张桌，或所属模块暂不可用。"}</p>
        <Link className="p-btn primary" to="/workspace">
          返回模块大厅
        </Link>
      </div>
    );
  }

  const canJoin = table.status === "recruiting" && !table.access.host && !table.access.member;
  const canLeave = table.status === "recruiting" && table.access.member;
  const canStart = table.status === "recruiting" && table.access.host;
  const canEnd = table.status === "active" && table.access.host;
  const canPost = table.status !== "ended" && (table.access.host || table.access.member);
  const canFreeRoll =
    !!module?.dice.freeRolls &&
    table.status === "active" &&
    (table.access.host || table.access.member);
  const isObserver = table.access.viewer && !table.access.host && !table.access.member;

  return (
    <div>
      <div className="p-head">
        <div>
          <div style={{ marginBottom: 6 }}>
            <Link
              className="p-btn ghost small"
              to={`/workspace/modules/${encodeURIComponent(table.module)}/tables`}
              style={{ paddingLeft: 0 }}
            >
              <ArrowLeft size={14} />
              返回 {module?.name ?? table.module} 桌列表
            </Link>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <h1>{table.title}</h1>
            <span
              className={`p-badge ${
                table.status === "active" ? "ok" : table.status === "recruiting" ? "accent" : ""
              }`}
            >
              {genericTableStatusLabels[table.status]}
            </span>
            {table.private && (
              <span className="p-badge warn">
                <Lock size={11} />
                私密
              </span>
            )}
            {table.access.host && <span className="p-badge accent">本桌主持人</span>}
            {table.access.member && <span className="p-badge ok">已入座玩家</span>}
            {isObserver && <span className="p-badge">旁观只读</span>}
          </div>
          {table.summary && <p style={{ marginTop: 4 }}>{table.summary}</p>}
        </div>

        <div className="p-actions">
          <button type="button" className="p-btn small" onClick={() => void refreshAll()}>
            <RefreshCw size={14} />
            刷新
          </button>
          {canLeave && (
            <button
              type="button"
              className="p-btn small"
              disabled={!!busyAction}
              onClick={() => void handleLifecycle("leave")}
            >
              <UserMinus size={14} />
              退出本桌
            </button>
          )}
          {canStart && (
            <button
              type="button"
              className="p-btn primary small"
              disabled={!!busyAction}
              onClick={() => void handleLifecycle("start")}
            >
              <Play size={14} />
              开始本桌
            </button>
          )}
          {canEnd && (
            <button
              type="button"
              className="p-btn danger small"
              disabled={!!busyAction}
              onClick={() => void handleLifecycle("end")}
            >
              <Square size={14} />
              结束本桌
            </button>
          )}
          {user?.role === "gm" && table.status !== "ended" && (
            <Link
              className="p-btn small"
              to={`/workspace/grants?module=${encodeURIComponent(table.module)}&tableId=${encodeURIComponent(table.id)}`}
            >
              <KeyRound size={14} />
              移交主持
            </Link>
          )}
        </div>
      </div>

      {error && <div className="p-alert error">{error}</div>}
      {actionError && <div className="p-alert error">{actionError}</div>}
      {unsupportedSheetFormat && (
        <div className="p-alert warn">
          该模块声明了卡面格式 {module?.sheets?.format}，当前客户端仅支持格式
          1；桌内聊天与掷骰仍可正常使用。
        </div>
      )}

      {canJoin && (
        <section className="p-card" style={{ marginBottom: 18 }}>
          <div className="p-card-head">
            <h3>加入本桌</h3>
          </div>
          <form
            onSubmit={handleJoin}
            style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}
          >
            {table.private && (
              <div className="p-field" style={{ marginBottom: 0, minWidth: 200 }}>
                <label htmlFor="join-table-pw">房间密码</label>
                <input
                  id="join-table-pw"
                  type="password"
                  className="p-input"
                  value={joinPassword}
                  onChange={(e) => setJoinPassword(e.target.value)}
                  required
                  autoComplete="off"
                />
              </div>
            )}
            {seatedKind && (
              <div className="p-field" style={{ marginBottom: 0, minWidth: 240 }}>
                <label htmlFor="join-table-sheet">
                  携卡入座（{seatedKind.seat === "required" ? "必选" : "可选"}）
                </label>
                <select
                  id="join-table-sheet"
                  className="p-select"
                  value={joinSheetId}
                  onChange={(e) => setJoinSheetId(e.target.value)}
                  required={seatedKind.seat === "required"}
                >
                  {seatedKind.seat === "optional" && <option value="">不带卡加入</option>}
                  {seatedKind.seat === "required" && !ownSheets.length && (
                    <option value="">暂无可用角色卡</option>
                  )}
                  {ownSheets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="submit"
              className="p-btn primary"
              disabled={!!busyAction || (seatedKind?.seat === "required" && !joinSheetId)}
            >
              <UserPlus size={15} />
              {busyAction === "join" ? "正在加入…" : "加入本桌"}
            </button>
            {seatedKind && !ownSheets.length && (
              <Link
                className="p-btn small"
                to={`/workspace/modules/${encodeURIComponent(table.module)}/sheets`}
              >
                <FileSpreadsheet size={14} />
                先去创建角色卡
              </Link>
            )}
          </form>
        </section>
      )}

      <div className="p-table-layout">
        <div>
          {!table.access.viewer ? (
            <div className="p-empty">
              <h3>加入后可查看聊天与掷骰记录</h3>
              <p>只有本桌主持人、入座玩家及旁观的平台 GM 可以查看桌内记录。</p>
            </div>
          ) : (
            <>
              <div className="p-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "chat"}
                  className={`p-tab ${tab === "chat" ? "active" : ""}`}
                  onClick={() => setTab("chat")}
                >
                  <MessageSquare size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
                  桌内聊天 ({messages.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "rolls"}
                  className={`p-tab ${tab === "rolls" ? "active" : ""}`}
                  onClick={() => setTab("rolls")}
                >
                  <Dices size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
                  掷骰记录 ({rolls.length})
                </button>
                {supportsSheets && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "sheets"}
                    className={`p-tab ${tab === "sheets" ? "active" : ""}`}
                    onClick={() => setTab("sheets")}
                  >
                    <FileSpreadsheet
                      size={14}
                      style={{ verticalAlign: "middle", marginRight: 5 }}
                    />
                    桌上角色卡 ({tableSheets.length})
                  </button>
                )}
              </div>

              {tab === "chat" && (
                <div className="p-chat-box">
                  <div className="p-chat-stream" ref={streamRef}>
                    {moreMessages && (
                      <button
                        type="button"
                        className="p-btn small"
                        style={{ alignSelf: "center" }}
                        disabled={loadingHistory}
                        onClick={() => void handleLoadOlderMessages()}
                      >
                        {loadingHistory ? "正在加载…" : "加载更早记录"}
                      </button>
                    )}
                    {!messages.length ? (
                      <div style={{ textAlign: "center", color: "var(--p-subtle)", padding: 28 }}>
                        暂无消息。
                      </div>
                    ) : (
                      messages.map((m) => {
                        if (m.kind === "roll" && m.roll) {
                          return (
                            <DiceRollCard
                              key={m.id}
                              roll={m.roll}
                              actorLabel={m.authorName ?? nameById.get(m.roll.actorId) ?? "掷骰"}
                            />
                          );
                        }
                        return (
                          <div key={m.id} className={`p-msg ${m.kind}`}>
                            <div className="p-msg-head">
                              <b>{m.kind === "system" ? "系统 / 模块" : m.authorName || "成员"}</b>
                              <span style={{ marginLeft: "auto" }}>{dateTime(m.createdAt)}</span>
                            </div>
                            <div className="p-msg-body">{m.text}</div>
                          </div>
                        );
                      })
                    )}
                  </div>
                  {canPost ? (
                    <form className="p-chat-compose" onSubmit={handleSendChat}>
                      <input
                        className="p-input"
                        value={chatText}
                        onChange={(e) => setChatText(e.target.value)}
                        maxLength={2000}
                        placeholder="输入消息…"
                        disabled={sendingChat}
                      />
                      <button
                        type="submit"
                        className="p-btn primary"
                        disabled={sendingChat || !chatText.trim()}
                      >
                        <Send size={15} />
                        发送
                      </button>
                    </form>
                  ) : (
                    <div
                      style={{
                        borderTop: "1px solid var(--p-line)",
                        padding: "10px 14px",
                        fontSize: 13,
                        color: "var(--p-subtle)",
                      }}
                    >
                      {table.status === "ended"
                        ? "本桌已结束，聊天记录为只读。"
                        : "当前为旁观只读模式。"}
                    </div>
                  )}
                </div>
              )}

              {tab === "rolls" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {canFreeRoll && (
                    <form className="p-card" onSubmit={handleFreeRoll}>
                      <div className="p-card-head">
                        <h3>自由骰</h3>
                        <span className="p-badge">平台只返回骰面与总和</span>
                      </div>
                      <div
                        style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 10 }}
                      >
                        <input
                          className="p-input"
                          value={diceExpr}
                          onChange={(e) => setDiceExpr(e.target.value)}
                          placeholder="如 1d20、2d20kh1+3"
                          maxLength={200}
                          required
                        />
                        <input
                          className="p-input"
                          value={dicePurpose}
                          onChange={(e) => setDicePurpose(e.target.value)}
                          placeholder="用途（选填）"
                          maxLength={500}
                        />
                        <select
                          className="p-select"
                          value={diceVis}
                          onChange={(e) => setDiceVis(e.target.value as DiceVisibility)}
                        >
                          <option value="table">全桌可见</option>
                          <option value="hosts">仅主持人可见</option>
                          <option value="private">仅本人可见</option>
                        </select>
                      </div>
                      <div className="p-actions" style={{ justifyContent: "flex-end" }}>
                        <button type="submit" className="p-btn primary small" disabled={rolling}>
                          <Dices size={14} />
                          {rolling ? "掷骰中…" : "掷骰"}
                        </button>
                      </div>
                    </form>
                  )}
                  {!rolls.length ? (
                    <div className="p-empty">暂无可见的掷骰记录。</div>
                  ) : (
                    rolls.map((r) => (
                      <DiceRollCard
                        key={r.id}
                        roll={r}
                        actorLabel={nameById.get(r.actorId) ?? r.actorId.slice(0, 8)}
                      />
                    ))
                  )}
                  {moreRolls && (
                    <button
                      type="button"
                      className="p-btn small"
                      onClick={async () => {
                        if (!tableId || !rolls.length) return;
                        const oldest = rolls[rolls.length - 1];
                        const page = await listTableRolls(tableId, {
                          before: oldest.id,
                          limit: 50,
                        });
                        setRolls((prev) => mergeDiceRollsNewestFirst(prev, page.items));
                        setMoreRolls(page.more);
                      }}
                    >
                      加载更早骰记录
                    </button>
                  )}
                </div>
              )}

              {tab === "sheets" && supportsSheets && module?.sheets && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {table.status === "ended" ? (
                    <div className="p-empty">本桌已结束，不再关联桌上角色卡。</div>
                  ) : !tableSheets.length ? (
                    <div className="p-empty">当前没有入座的角色卡。</div>
                  ) : (
                    <>
                      <div className="p-actions">
                        {tableSheets.map((s) => {
                          const active =
                            (selectedSheetId && tableSheets.some((x) => x.id === selectedSheetId)
                              ? selectedSheetId
                              : tableSheets[0].id) === s.id;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              className={`p-btn small ${active ? "primary" : ""}`}
                              onClick={() => setSelectedSheetId(s.id)}
                            >
                              {s.name}（{s.owner.displayName}）
                            </button>
                          );
                        })}
                      </div>
                      {(() => {
                        const activeSheet =
                          tableSheets.find((s) => s.id === selectedSheetId) ?? tableSheets[0];
                        return (
                          <SheetRenderer
                            key={activeSheet.id}
                            sheet={activeSheet}
                            template={module.sheets}
                            fixedTableId={table.id}
                            onSheetUpdated={(next) =>
                              setTableSheets((prev) =>
                                prev.map((s) => (s.id === next.id ? next : s)),
                              )
                            }
                            onActionResult={(result: SheetActionResult) => {
                              const rollMsgs = result.rolls.map((r) =>
                                rollAsTableMessage(table.id, r, nameById.get(r.actorId) ?? null),
                              );
                              setMessages((prev) =>
                                mergeTableMessages(prev, [...rollMsgs, ...result.messages]),
                              );
                              if (result.rolls.length) {
                                setRolls((prev) => mergeDiceRollsNewestFirst(prev, result.rolls));
                              }
                            }}
                            onUncertainAction={() => {
                              void loadLatestMessages();
                              void loadRolls();
                              void loadSeatedSheets();
                            }}
                          />
                        );
                      })()}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <aside style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <section className="p-card">
            <div className="p-card-head">
              <h3>参与成员</h3>
            </div>
            <div>
              <small style={{ color: "var(--p-subtle)", display: "block", marginBottom: 4 }}>
                主持人
              </small>
              <div className="p-chips" style={{ marginBottom: 12 }}>
                {table.hosts.map((h) => (
                  <span key={h.id} className="p-badge accent">
                    {h.displayName}
                  </span>
                ))}
              </div>
              <small style={{ color: "var(--p-subtle)", display: "block", marginBottom: 4 }}>
                玩家（{table.players.length}）
              </small>
              {table.players.length ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {table.players.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        fontSize: 14,
                      }}
                    >
                      <span>{p.displayName}</span>
                      {p.sheetId && table.status !== "ended" && table.access.viewer && (
                        <Link
                          className="p-btn ghost small"
                          to={`/workspace/sheets/${encodeURIComponent(p.sheetId)}?tableId=${encodeURIComponent(table.id)}`}
                        >
                          查看卡
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <small style={{ color: "var(--p-subtle)" }}>暂无玩家入座</small>
              )}
            </div>
          </section>

          <section className="p-card">
            <div className="p-card-head">
              <h3>桌信息</h3>
            </div>
            <div style={{ fontSize: 13, color: "var(--p-muted)", display: "grid", gap: 4 }}>
              <div>模块：{module?.name ?? table.module}</div>
              <div>创建时间：{dateTime(table.createdAt)}</div>
              {table.startedAt && <div>开始时间：{dateTime(table.startedAt)}</div>}
              {table.endedAt && <div>结束时间：{dateTime(table.endedAt)}</div>}
              <div>
                秘密权限：{table.access.secrets ? "可见" : "不可见"}
                {table.access.played && !table.access.member ? "（曾参与本桌）" : ""}
              </div>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
