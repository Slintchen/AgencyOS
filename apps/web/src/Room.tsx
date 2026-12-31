import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { io } from "socket.io-client";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Download,
  Dices,
  ImagePlus,
  MessageSquare,
  Send,
  Settings2,
} from "lucide-react";
import {
  dateTime,
  getToken,
  missionTypes,
  taApi,
  taDownload,
  taPatch,
  taPost,
  upload,
} from "./api";
import { AgencyIcon } from "./agency/AgencyIcon";
import Companion from "./mobile/companion/Companion";
import { taScreens } from "./mobile/companion/TaCompanion";
import { FocusChat, RoomBar } from "./mobile/RoomBar";
import { useChatActions } from "./mobile/ChatActions";
import { useMobileRoom } from "./mobile/roomMode";
import { TableTools } from "./platform/TableTools";
import { useEmployee } from "./Company";
import {
  isMissionHost,
  isMissionObserver,
  isMissionParticipant,
  isPlatformGm,
} from "./platform/permissions";
import { canResumeMission } from "./platform/recent-room";
import { useChatDraft } from "./mobile/useChatDraft";
import { useRememberRoom } from "./platform/useRememberRoom";
import { SessionBreak } from "./platform/SessionBreak";
import { clearDraft, useDraftBusy, useDraftScope, useDraftState } from "./drafts";
import { DraftNotice, Loading, Logo, Modal, Notice } from "./ui";
import { MediaImage } from "./Character";
import { useResource } from "./useResource";
import { RollResult, settleDuration } from "./RollResult";
import type { RollAnimation } from "./RollResult";
import { cubeRollDuration } from "./CubeRollIntro";
import { RollDialog } from "./RollDialog";
import { FieldArrival } from "./FieldArrival";
const QuickRules = lazy(() =>
  import("./Archives").then((module) => ({ default: module.QuickRules })),
);

function mergeMessages(current: any[], incoming: any[], liveAt?: number) {
  const merged = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    const previous = merged.get(message.id);
    const priorEdits = previous?.roll?.adjustments?.length ?? 0;
    const edits = message.roll?.adjustments ?? [];
    const firstLiveEvent =
      liveAt !== undefined && message.kind === "roll" && !previous?.rollAnimation;
    if (previous && (edits.length < priorEdits || (edits.length === priorEdits && !firstLiveEvent)))
      continue;
    if (liveAt !== undefined && message.kind === "roll") {
      const animation: RollAnimation = {
        faces: [...(previous?.rollAnimation?.faces ?? [])],
        introAt: edits.length ? previous?.rollAnimation?.introAt : liveAt,
        seed: edits.length ? previous?.rollAnimation?.seed : Date.now(),
        before: previous?.rollAnimation?.before,
      };
      const adjustmentStart = Math.max(
        liveAt,
        (animation.introAt ?? -Infinity) + cubeRollDuration + settleDuration,
      );
      if (edits.length && adjustmentStart > liveAt) animation.before ??= previous?.roll;
      const firstNewEdit = firstLiveEvent
        ? Math.min(priorEdits, Math.max(0, edits.length - 1))
        : priorEdits;
      for (const edit of edits.slice(firstNewEdit))
        animation.faces[edit.dieIndex] = adjustmentStart;
      merged.set(message.id, { ...message, rollAnimation: animation });
    } else {
      merged.set(message.id, message);
    }
  }
  return [...merged.values()].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function FieldRoom() {
  const { id } = useParams();
  const { sessionGen } = useEmployee();
  return <SessionField key={`${id}:${sessionGen}`} />;
}
function SessionField() {
  const { mobile, toggle } = useMobileRoom();
  const { id } = useParams();
  const { user, sessionGen } = useEmployee();
  const room = useResource<any>(`/ta/rooms/${id}`);
  const [messages, setMessages] = useState<any[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [connectionError, setConnectionError] = useState("");
  const [rollOpen, setRollOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [chaosOpen, setChaosOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [tab, setTab] = useState<"all" | "rolls">("all");
  const end = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const currentRoom = useRef(id);
  currentRoom.current = id;
  const historyStarted = useRef(false);
  const mission = room.data?.mission;
  const resumable = mission?.id === id && canResumeMission(mission, user?.id);
  useRememberRoom(user?.id, sessionGen, "ta", id, resumable);
  const [text, setText] = useChatDraft({
    userId: user?.id,
    sessionGen,
    kind: "ta",
    id,
    mobile,
    allowed: resumable && !room.error,
    target: "table",
  });
  const active = mission?.status === "active";
  const isHost = isMissionHost(mission, user?.id);
  const isParticipant = isMissionParticipant(mission, user?.id);
  const isObserver = isMissionObserver(mission, user);
  const canInteract = active && (isHost || isParticipant);
  const chat = useChatActions(mobile, messages, tab, canInteract ? "table" : null);
  const base = isPlatformGm(user) ? "/gm" : "/app";
  const append = (message: any) => {
    const liveAt = performance.now();
    if (message.roomId === currentRoom.current)
      setMessages((old) => mergeMessages(old, [message], liveAt));
  };
  async function history(before?: string) {
    const requestedRoom = id;
    setHistoryBusy(true);
    try {
      const result = await taApi<any>(
        `/rooms/${id}/messages?limit=50${before ? `&before=${encodeURIComponent(before)}` : ""}`,
      );
      if (currentRoom.current !== requestedRoom) return;
      setMessages((old) => mergeMessages(old, result.items));
      if (before || !historyStarted.current) setCursor(result.cursor);
      historyStarted.current = true;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setHistoryBusy(false);
    }
  }
  const syncHistory = useEffectEvent(() => void history());
  const syncRoom = useEffectEvent(() => void room.reload());
  useEffect(() => {
    setMessages([]);
    setCursor(null);
    historyStarted.current = false;
    syncHistory();
    const socket = io({ auth: { token: getToken(), taBranchId: null } });
    socket.on("connect", () => {
      socket.emit("room:join", { roomId: id }, (result: any) => {
        setConnected(result.ok);
        setConnectionError(result.ok ? "" : "未能加入此房间，请刷新。");
        if (result.ok) {
          syncHistory();
          syncRoom();
        }
      });
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => {
      setConnected(false);
      setConnectionError("实时连接中断，系统正在重新连接。您仍可刷新历史记录。");
    });
    socket.on("message:created", append);
    socket.on("message:updated", append);
    socket.on("mission:updated", (m: any) => {
      if (m.id === id) syncRoom();
    });
    return () => {
      socket.disconnect();
    };
  }, [id]);
  const latestMessage = messages.at(-1);
  useEffect(() => {
    if (mobile) return;
    const introAt = latestMessage?.rollAnimation?.introAt;
    const scanning = introAt !== undefined && performance.now() < introAt + cubeRollDuration;
    end.current?.scrollIntoView({ behavior: scanning ? "instant" : "smooth" });
  }, [
    latestMessage?.id,
    latestMessage?.roll?.adjustments?.length,
    latestMessage?.rollAnimation?.introAt,
    tab,
    mobile,
  ]);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (sending || !text.trim()) return;
    setSending(true);
    setError("");
    try {
      const m = await taPost(`/rooms/${id}/messages`, {
        kind: "text",
        text: chat.compose(text.trim(), 5000),
      });
      append(m);
      chat.sent();
      setText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }
  async function sendImage(file?: File) {
    if (!file) return;
    setSending(true);
    setError("");
    try {
      const media = await upload(file, "chat", id);
      append(await taPost(`/rooms/${id}/messages`, { kind: "image", mediaId: media.id, text: "" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
      if (imageInput.current) imageInput.current.value = "";
    }
  }
  async function adjustRoll(rollId: string, dieIndex: number) {
    append(await taPost(`/rooms/${id}/rolls/${rollId}/adjust`, { dieIndex }));
    await room.reload();
  }
  async function exportChat(format: string) {
    setError("");
    try {
      await taDownload(
        `/rooms/${id}/export?format=${format}`,
        `${mission?.code ?? "triangle"}-外勤记录.${format}`,
      );
      setExportOpen(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const companion = user &&
    id &&
    mission?.id === id &&
    !room.error &&
    !room.loading &&
    (isHost || isParticipant || isObserver) && (
      <Companion
        me={user.id}
        tableId={id}
        mobile={mobile}
        screens={taScreens({
          me: user.id,
          role: isHost ? "host" : isParticipant ? "player" : "observer",
          room: room.data,
          messages,
          connected,
          onRolled: append,
          more: cursor && (
            <button
              type="button"
              className="history-button"
              disabled={historyBusy}
              onClick={() => history(cursor)}
            >
              {historyBusy ? "正在调取…" : "加载更早的记录"}
            </button>
          ),
        })}
      />
    );
  return (
    <FieldArrival
      key={id}
      ready={!!mission && !room.error}
      missionCode={mission?.code}
      missionName={mission?.name}
    >
      <div className="field-workspace">
        <header className="field-header">
          <Link to={user?.role === "gm" ? "/gm" : "/app"} className="field-brand">
            <Logo compact />
            <span>
              AgencyOS<small>外勤通讯</small>
            </span>
          </Link>
          <div className="field-mission">
            <span>
              {mission?.code ?? "外勤行动"}
              {mission && (isHost ? " · 外勤主持" : isParticipant ? " · 参与特工" : " · 旁观只读")}
            </span>
            <h1 tabIndex={-1}>{mission?.name ?? "正在接入外勤界面"}</h1>
          </div>
          <div className={`connection-status ${connected ? "online" : ""}`}>
            <i className="status-light" />
            {connected ? "实时连接已建立" : "连接中…"}
          </div>
          {!mobile && companion}
          {active && isHost && user && id && mission.id === id && (
            <SessionBreak
              kind="ta"
              id={id}
              title={mission.name}
              userId={user.id}
              sessionGen={sessionGen}
              className="button secondary small"
              busy={sending}
              unsent={!!text.trim()}
            />
          )}
          <Link className="button secondary small" to={user?.role === "gm" ? "/gm" : "/app"}>
            <ArrowLeft size={15} />
            返回面板
          </Link>
        </header>
        {room.error ? (
          <div className="field-error">
            <Notice>{room.error}</Notice>
            <Link to={user?.role === "gm" ? "/gm/missions" : "/app/missions"}>返回任务栏</Link>
          </div>
        ) : room.loading ? (
          <Loading />
        ) : (
          <div className="field-body">
            <section className={mobile ? "chat-main m2-room" : "chat-main"}>
              {mobile && (
                <RoomBar
                  view={tab}
                  closeLabel="切换到完整外勤界面"
                  title={mission?.name ?? "外勤通讯"}
                  detail={`三角机构 · ${!canInteract ? "只读" : connected ? "已连接" : "连接中…"}`}
                  close={toggle}
                >
                  {companion}
                </RoomBar>
              )}
              <div className="chat-toolbar">
                {!mobile && <FocusChat open={toggle} />}
                <div className="tabs">
                  <button className={tab === "all" ? "active" : ""} onClick={() => setTab("all")}>
                    <MessageSquare size={15} />
                    外勤通讯
                  </button>
                  <button
                    className={tab === "rolls" ? "active" : ""}
                    onClick={() => setTab("rolls")}
                  >
                    <Dices size={15} />
                    掷骰记录
                  </button>
                </div>
                <button
                  className="button secondary small field-quick-mobile"
                  onClick={() => setRulesOpen(true)}
                >
                  <BookOpen size={14} />
                  规则速查
                </button>
                <button className="button secondary small" onClick={() => setExportOpen(true)}>
                  <Download size={15} />
                  导出记录 <ChevronDown size={13} />
                </button>
              </div>
              {connectionError && (
                <div className="connection-notice">
                  {connectionError} <button onClick={() => history()}>刷新记录</button>
                </div>
              )}
              {error && (
                <div className="chat-notice">
                  <Notice>{error}</Notice>
                </div>
              )}
              <div
                className="message-stream"
                data-m2-feed=""
                aria-live="polite"
                aria-relevant="additions"
              >
                <div className="stream-start">
                  <span>▲</span>
                  <b>{active ? "外勤通讯记录" : "外勤通讯已归档"}</b>
                  <p>每一条消息、每一次掷骰，都是本次行动的一部分。</p>
                </div>
                {cursor && (
                  <button
                    className="history-button"
                    disabled={historyBusy}
                    onClick={() => history(cursor)}
                  >
                    {historyBusy ? "正在调取…" : "加载更早的记录"}
                  </button>
                )}
                {messages
                  .filter((m) => tab === "all" || m.kind === "roll")
                  .map((m) =>
                    m.kind === "system" ? (
                      <div className="system-message" key={m.id} {...chat.bind(m)}>
                        {m.text}
                      </div>
                    ) : (
                      <article
                        className={`chat-message ${m.senderId === user?.id ? "own" : ""}`}
                        key={m.id}
                      >
                        <div className="message-avatar">{m.senderName?.slice(0, 1) || "▲"}</div>
                        <div className="message-content">
                          <header>
                            <b>{m.senderName}</b>
                            <time>{dateTime(m.createdAt)}</time>
                          </header>
                          {m.kind === "roll" ? (
                            <RollResult
                              roll={m.roll}
                              animation={m.rollAnimation}
                              qaRemaining={room.data?.qaRemaining?.[m.roll.quality]}
                              unlimitedQa={room.data?.unlimitedQa === true}
                              onAdjust={
                                active &&
                                isParticipant &&
                                m.senderId === user?.id &&
                                m.roll.quality &&
                                m.roll.purpose !== "direct_conflict"
                                  ? (dieIndex) => adjustRoll(m.id, dieIndex)
                                  : undefined
                              }
                            />
                          ) : m.kind === "image" ? (
                            <div className="chat-image">
                              <MediaImage
                                id={m.mediaId}
                                alt={m.text || `${m.senderName}发送的图片`}
                              />
                              {m.text && <p>{m.text}</p>}
                            </div>
                          ) : (
                            <p className="message-text" {...chat.bind(m)}>
                              {m.text}
                            </p>
                          )}
                        </div>
                      </article>
                    ),
                  )}
                {!messages.length && !historyBusy && (
                  <p className="no-messages">通讯频道已就绪。开始您今日的工作。</p>
                )}
                <div ref={end} />
              </div>
              {chat.controls}
              <div className="composer-wrap">
                {canInteract ? (
                  <>
                    <div className="composer-tools">
                      <button disabled={sending} onClick={() => imageInput.current?.click()}>
                        <ImagePlus size={18} />
                        发送图片
                      </button>
                      <button disabled={sending} onClick={() => setRollOpen(true)}>
                        <Dices size={18} />
                        发起掷骰 <span>6d4</span>
                      </button>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        hidden
                        ref={imageInput}
                        onChange={(e) => sendImage(e.target.files?.[0])}
                      />
                    </div>
                    <form className="composer" onSubmit={send}>
                      <textarea
                        aria-label="外勤消息"
                        rows={2}
                        maxLength={5000}
                        placeholder="输入外勤消息…"
                        value={text}
                        disabled={sending}
                        onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => {
                          if (
                            e.key === "Enter" &&
                            !e.shiftKey &&
                            !e.nativeEvent.isComposing &&
                            e.keyCode !== 229
                          ) {
                            e.preventDefault();
                            if (text.trim()) void send(e);
                          }
                        }}
                      />
                      <button className="button primary" disabled={sending || !text.trim()}>
                        {sending ? "发送中" : "发送"}
                        <Send size={16} />
                      </button>
                    </form>
                    <span className="composer-hint">Enter 发送 · Shift + Enter 换行</span>
                  </>
                ) : active && isObserver ? (
                  <div className="room-archived">
                    <CheckArchive />
                    您当前以平台 GM 旁观者身份查看本次外勤，聊天与掷骰为只读。
                  </div>
                ) : (
                  <div className="room-archived">
                    <CheckArchive />
                    本次外勤已结束。聊天与掷骰记录已转为只读。
                    <Link
                      to={
                        isHost || isObserver
                          ? `${base}/missions/${id}/reports`
                          : `${base}/missions/${id}/report`
                      }
                    >
                      前往任务报告 <ArrowUpRight size={15} />
                    </Link>
                  </div>
                )}
              </div>
            </section>
            <aside className="field-sidebar">
              <section className="field-reference" aria-label="规则参考">
                <button onClick={() => setRulesOpen(true)}>
                  <span>
                    <BookOpen size={17} />
                    规则速查
                  </span>
                  <ArrowUpRight size={15} />
                </button>
                <p>查阅规则、术语与已授权档案。支持模糊关键词。</p>
              </section>
              {isHost || isObserver ? (
                <div className="chaos-panel">
                  <span>当前混沌池</span>
                  <b>{mission?.chaos ?? 0}</b>
                  {isHost && active && (
                    <button onClick={() => setChaosOpen(true)}>
                      <Settings2 size={14} />
                      调整混沌池
                    </button>
                  )}
                </div>
              ) : (
                <section className="field-live-summary" aria-label="外勤实时信息">
                  <h2>
                    <AgencyIcon name="agent-anomaly" size={20} />
                    外勤状态
                  </h2>
                  <dl>
                    <div>
                      <dt>通讯</dt>
                      <dd>{connected ? "已连接" : "连接中"}</dd>
                    </div>
                    <div>
                      <dt>行动阶段</dt>
                      <dd>{active ? "外勤中" : "已结束"}</dd>
                    </div>
                    <div>
                      <dt>参团人数</dt>
                      <dd>{mission?.participantIds?.length ?? 0}</dd>
                    </div>
                    <div>
                      <dt>掷骰次数</dt>
                      <dd>{room.data?.rollCount ?? 0}</dd>
                    </div>
                  </dl>
                </section>
              )}
              <section className="field-brief">
                <h3>
                  <AgencyIcon name="briefcase" size={20} />
                  任务简报
                </h3>
                <span className="status-tag">{missionTypes[mission?.type] ?? "外勤行动"}</span>
                <p>{mission?.summary}</p>
                <small>{dateTime(mission?.scheduledAt)}</small>
              </section>
              <section className="field-roster">
                <h3>
                  <AgencyIcon name="participant" size={20} />
                  外勤小组 <span>{room.data?.participants?.length ?? 0}</span>
                </h3>
                {(room.data?.participants ?? []).map((p: any) => (
                  <div key={p.id}>
                    <span>{p.displayName?.slice(0, 1)}</span>
                    <div>
                      <b>{p.displayName}</b>
                      <small>外勤特工</small>
                    </div>
                  </div>
                ))}
              </section>
              <div className="field-reminder">
                <span>▲</span>
                <p>
                  保护现实。
                  <br />
                  收容异常。
                  <br />
                  控制自己。
                </p>
              </div>
            </aside>
          </div>
        )}
        {user && id && mission?.id === id && !room.error && (
          <TableTools
            key={`${id}:${user.id}`}
            moduleId="ta"
            tableId={id}
            me={user.id}
            host={isHost}
            member={isParticipant}
            ended={mission.status === "completed"}
            names={
              new Map(
                (room.data?.participants ?? []).map((p: { id: string; displayName: string }) => [
                  p.id,
                  p.displayName,
                ]),
              )
            }
          />
        )}
        {rulesOpen && (
          <Suspense
            fallback={
              <div className="quick-rules-loading" role="status">
                正在准备规则速查…
              </div>
            }
          >
            <QuickRules onClose={() => setRulesOpen(false)} />
          </Suspense>
        )}
        {canInteract && rollOpen && (
          <RollDialog
            mobile={mobile}
            roomId={id!}
            gm={isHost}
            onClose={() => setRollOpen(false)}
            onRolled={append}
          />
        )}
        {chaosOpen && (
          <ChaosDialog
            roomId={id!}
            chaos={mission?.chaos ?? 0}
            onClose={() => setChaosOpen(false)}
            onSaved={room.reload}
          />
        )}
        {exportOpen && (
          <Modal title="导出本次外勤记录" onClose={() => setExportOpen(false)}>
            <p>导出全部聊天、图片引用与每一次掷骰结果。</p>
            <div className="export-options">
              <button className="button secondary" onClick={() => exportChat("txt")}>
                <Download size={18} />
                文本记录 .txt
              </button>
              <button className="button primary" onClick={() => exportChat("json")}>
                <Download size={18} />
                完整数据 .json
              </button>
            </div>
          </Modal>
        )}
      </div>
    </FieldArrival>
  );
}
function ChaosDialog({
  roomId,
  chaos,
  onClose,
  onSaved,
}: {
  roomId: string;
  chaos: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const scope = useDraftScope(`chaos:${roomId}`);
  const [value, setValue] = useDraftState<{ from: number; to: string } | null>(
    scope,
    "value",
    null,
  );
  const [reason, setReason] = useDraftState(scope, "reason", "");
  const [busy, setBusy] = useDraftBusy(scope);
  const [error, setError] = useState("");
  // A total typed against an older pool would undo the rolls made since: start from the new one.
  const moved = value !== null && value.from !== chaos;
  const total = value && !moved ? value.to : String(chaos);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await taPatch(`/rooms/${roomId}/chaos`, { value: Number(total), reason });
      clearDraft(scope);
      await onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="调整混沌池"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <DraftNotice scope={scope} locked={busy} />
        <label>
          调整后的数量
          <input
            type="number"
            value={total}
            min={0}
            max={999999}
            required
            onChange={(e) => setValue({ from: chaos, to: e.target.value })}
          />
        </label>
        <label>
          调整原因
          <input
            value={reason}
            placeholder="例如：花费混沌发动效果"
            maxLength={300}
            required
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {moved && (
          <Notice>
            混沌池已由 {value.from} 变为 {chaos}，请重新填写调整后的数量。
          </Notice>
        )}
        {error && <Notice>{error}</Notice>}
        <div className="form-actions">
          <button className="button primary" disabled={busy || moved}>
            确认调整
          </button>
        </div>
      </form>
    </Modal>
  );
}
function CheckArchive() {
  return <span className="tiny-triangle" />;
}
