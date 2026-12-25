import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, Dices, LockKeyhole, MessageCircle, Send } from "lucide-react";
import { api, post } from "../api";
import { clearDraft, useDraftBusy, useDraftRef, useDraftScope, useDraftState } from "../drafts";
import { useAuth } from "../Auth";
import { CocError, CocModal } from "./shared";
import { RollForm, RollResult } from "./Rolls";
import { PushRoll, type PushShortcuts } from "./PushRoll";
import { blocksPushLuck } from "./pushRollRules";
import type { Card, Catalog, Message } from "./types";
import { CustomDiceDialog, LuckDialog, usePlayOperation } from "./PlayControls";
import { useTableRefresh } from "./tableEvents";
import { catchUpMessages, mergeRoomMessages, type MessagePage } from "./messages";

export type WhisperPeer = {
  userId: string;
  name: string;
  role: "gm" | "player";
  characterName?: string;
  unread: number;
};
function mergeMessages(a: Message[], b: Message[]) {
  return mergeRoomMessages([...a, ...b]);
}

export function WhisperPanel({
  scenarioId,
  characters,
  catalog,
  keeper,
  active,
  pushEnabled,
  onBackpack,
  onResource,
  close,
}: PushShortcuts & {
  scenarioId: string;
  pushEnabled?: boolean;
  characters: Card[];
  catalog: Catalog | null;
  keeper: boolean;
  active: boolean;
  close: () => void;
}) {
  const [peers, setPeers] = useState<WhisperPeer[]>([]),
    [peerId, setPeerId] = useState(""),
    [error, setError] = useState(""),
    [loaded, setLoaded] = useState(false);
  const refreshPeers = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const list = await api<WhisperPeer[]>("/coc7/scenarios/" + scenarioId + "/whispers/peers", {
          signal,
        });
        if (!signal?.aborted) {
          setPeers(list);
          setLoaded(true);
          setError("");
        }
      } catch (e) {
        if (!signal?.aborted) {
          setError((e as Error).message);
          setLoaded(true);
        }
      }
    },
    [scenarioId],
  );
  const read = useCallback(() => {
    void refreshPeers();
  }, [refreshPeers]);
  useEffect(() => {
    const aborter = new AbortController();
    void refreshPeers(aborter.signal);
    return () => aborter.abort();
  }, [refreshPeers]);
  useTableRefresh(scenarioId, ["whispers"], () => void refreshPeers(), 4500);
  const peer = peers.find((p) => p.userId === peerId);
  return (
    <CocModal title="私聊 · 幕后的低语" close={close} wide>
      <div className="abyss-whisper-disclosure">
        <LockKeyhole size={16} />
        <span>
          私聊仅对话双方可见，不会进入公共聊天。调查结束后，KP
          可导出全部私聊；玩家仅可导出自己参与的私聊。
        </span>
      </div>
      <CocError error={error} />
      <div className={"abyss-whisper-layout " + (peer ? "has-thread" : "")}>
        <nav className="abyss-whisper-peers" aria-label="私聊对象">
          <small>选择对话对象</small>
          {peers.map((p) => (
            <button
              key={p.userId}
              type="button"
              className={p.userId === peerId ? "selected" : ""}
              aria-pressed={p.userId === peerId}
              onClick={() => setPeerId(p.userId)}
            >
              <span className={"abyss-whisper-avatar " + p.role}>
                {p.role === "gm" ? "K" : (p.characterName || p.name).slice(0, 1)}
              </span>
              <span>
                <b>{p.role === "gm" ? "守密人" : p.characterName || p.name}</b>
                <small>{p.name}</small>
              </span>
              {p.unread > 0 && (
                <em aria-label={p.unread + " 条未读私聊"}>{p.unread > 99 ? "99+" : p.unread}</em>
              )}
            </button>
          ))}
          {loaded && !peers.length && <p className="abyss-muted">本次调查暂无可私聊对象。</p>}
          {!loaded && <p className="abyss-muted">正在读取调查成员…</p>}
        </nav>
        {peer ? (
          <WhisperThread
            key={peer.userId}
            peer={peer}
            scenarioId={scenarioId}
            characters={characters}
            catalog={catalog}
            keeper={keeper}
            active={active}
            pushEnabled={pushEnabled}
            onBackpack={onBackpack}
            onResource={onResource}
            onRead={read}
            back={() => setPeerId("")}
          />
        ) : (
          <div className="abyss-whisper-welcome">
            <MessageCircle size={36} />
            <h3>有些发现，只告诉一个人。</h3>
            <p>选择一位调查员或守密人，开始本次调查的私聊。</p>
          </div>
        )}
      </div>
    </CocModal>
  );
}

function WhisperThread({
  peer,
  scenarioId,
  characters,
  catalog,
  keeper,
  active,
  pushEnabled,
  onBackpack,
  onResource,
  onRead,
  back,
}: PushShortcuts & {
  peer: WhisperPeer;
  pushEnabled?: boolean;
  scenarioId: string;
  characters: Card[];
  catalog: Catalog | null;
  keeper: boolean;
  active: boolean;
  onRead: () => void;
  back: () => void;
}) {
  const { user } = useAuth();
  const base = "/coc7/scenarios/" + scenarioId + "/whispers/" + peer.userId,
    scope = useDraftScope("coc-whisper:" + base);
  const [messages, setMessages] = useState<Message[]>([]),
    [hasMore, setHasMore] = useState(false),
    [content, setContent] = useDraftState(scope, "content", ""),
    [error, setError] = useState(""),
    [loadError, setLoadError] = useState(""),
    [busy, setBusy] = useDraftBusy(scope),
    [olderBusy, setOlderBusy] = useState(false),
    [rolling, setRolling] = useState(false),
    [newRoll, setNewRoll] = useState(""),
    [loaded, setLoaded] = useState(false);
  const [diceOpen, setDiceOpen] = useState(false),
    [luckMessage, setLuckMessage] = useState<Message | null>(null),
    [refreshKey, setRefreshKey] = useState(0);
  const knownIds = useRef<string[]>([]),
    confirmed = useRef<Message[] | undefined>(undefined),
    pollThread = useRef<() => void>(() => {});
  useEffect(() => {
    knownIds.current = messages.map((m) => m.id);
  }, [messages]);
  const changed = () => setRefreshKey((k) => k + 1),
    op = usePlayOperation(changed);

  const scroller = useRef<HTMLDivElement>(null),
    tail = useRef<HTMLDivElement>(null),
    lastRead = useRef(""),
    sendAttempt = useDraftRef<{ content: string; operationId: string } | null>(
      scope,
      "attempt",
      null,
    );
  useEffect(() => {
    if (!active) setRolling(false);
  }, [active]);
  useEffect(() => {
    let live = true,
      polling = false,
      queued = false;
    const aborter = new AbortController();
    async function poll() {
      if (polling) {
        queued = true;
        return;
      }
      queued = false;
      polling = true;
      try {
        const result = await catchUpMessages(
          (before) =>
            api<MessagePage>(base + "/messages" + (before ? "?before=" + before : ""), {
              signal: aborter.signal,
            }),
          confirmed.current,
        );
        if (!live) return;
        const nearBottom =
          !scroller.current ||
          scroller.current.scrollHeight -
            scroller.current.scrollTop -
            scroller.current.clientHeight <
            90;
        const mutations: Message[] = [];
        const fresh = new Set(result.items.map((m) => m.id));
        const ids = knownIds.current.filter((id) => !fresh.has(id));
        for (let i = 0; live && i < ids.length; i += 500) {
          const r = await post<{ items: Message[] }>(base + "/messages/updates", {
            ids: ids.slice(i, i + 500),
          });
          mutations.push(...r.items);
        }
        if (!live) return;
        setMessages((previous) => mergeMessages(previous, [...result.items, ...mutations]));
        setLoaded(true);
        setLoadError("");
        // Local sends and Luck refreshes are not proof that intervening messages were read.
        if (confirmed.current === undefined || !result.hasMore) setHasMore(result.hasMore);
        confirmed.current = result.items.slice(-100);
        const latest = result.items.filter((m) => m.userId !== user?.id).at(-1);
        if (latest && lastRead.current !== latest.id) {
          lastRead.current = latest.id;
          void post(base + "/read", { messageId: latest.id })
            .then(() => {
              if (live) onRead();
            })
            .catch(() => {
              if (live && lastRead.current === latest.id) lastRead.current = "";
            });
        }
        if (nearBottom)
          setTimeout(() => {
            if (live) tail.current?.scrollIntoView({ block: "nearest" });
          }, 40);
      } catch (e) {
        if (live) {
          setLoadError((e as Error).message);
          setLoaded(true);
        }
      } finally {
        polling = false;
        if (live && queued) void poll();
      }
    }
    void poll();
    pollThread.current = () => void poll();
    return () => {
      live = false;
      aborter.abort();
      pollThread.current = () => {};
    };
  }, [base, onRead, user?.id, refreshKey]);
  useTableRefresh(scenarioId, ["whispers"], () => pollThread.current(), 3000);
  async function older() {
    const first = messages[0];
    if (!first) return;
    setOlderBusy(true);
    setError("");
    try {
      const r = await api<{ items: Message[]; hasMore: boolean }>(
        base + "/messages?before=" + first.id,
      );
      setMessages((previous) => mergeMessages(r.items, previous));
      setHasMore(r.hasMore);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOlderBusy(false);
    }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    const text = content.trim();
    if (!text || busy) return;
    setBusy(true);
    setError("");
    if (sendAttempt.current?.content !== text)
      sendAttempt.current = { content: text, operationId: crypto.randomUUID() };
    try {
      const m = await post<Message>(base + "/messages", sendAttempt.current);
      setMessages((previous) => mergeMessages(previous, [m]));
      clearDraft(scope);
      setTimeout(
        () =>
          tail.current?.scrollIntoView({
            block: "nearest",
            behavior: "smooth",
          }),
        40,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="abyss-whisper-thread">
      {op.notice}
      {diceOpen && (
        <CustomDiceDialog
          scenarioId={scenarioId}
          endpoint={base + "/dice"}
          close={() => setDiceOpen(false)}
          saved={(m) => {
            setMessages((v) => mergeMessages(v, [m]));
            setNewRoll(m.id);
            changed();
          }}
        />
      )}
      {luckMessage && (
        <LuckDialog
          scenarioId={scenarioId}
          message={luckMessage}
          endpoint={base + "/rolls/" + luckMessage.id + "/luck"}
          luck={characters.find((c) => c.ownerId === user?.id)?.resources.luck ?? 0}
          close={() => setLuckMessage(null)}
          saved={changed}
        />
      )}

      <header>
        <button
          type="button"
          className="abyss-whisper-back"
          aria-label="返回私聊对象"
          onClick={back}
        >
          <ArrowLeft size={16} />
        </button>
        <div>
          <small>
            {peer.role === "gm" ? "KEEPER / PRIVATE LINE" : "INVESTIGATOR / PRIVATE LINE"}
          </small>
          <h3>
            {peer.role === "gm" ? "守密人 · " : ""}
            {peer.characterName || peer.name}
          </h3>
        </div>
        <LockKeyhole size={17} />
      </header>
      {rolling && active && catalog && characters.length ? (
        <div className="abyss-whisper-roll-form">
          <button type="button" className="abyss-back" onClick={() => setRolling(false)}>
            <ArrowLeft size={15} />
            返回私聊
          </button>
          <h3>仅向对方发起检定</h3>
          <p className="abyss-muted">结果只出现在这段私聊中。</p>
          <RollForm
            characters={characters}
            catalog={catalog}
            endpoint={base + "/rolls"}
            rolled={(m) => {
              setMessages((previous) => mergeMessages(previous, [m]));
              setNewRoll(m.id);
              setRolling(false);
              setTimeout(
                () =>
                  tail.current?.scrollIntoView({
                    block: "nearest",
                    behavior: "smooth",
                  }),
                40,
              );
            }}
          />
        </div>
      ) : (
        <>
          <div className="abyss-whisper-messages" ref={scroller} aria-label="私聊消息记录">
            {hasMore && (
              <button
                type="button"
                className="abyss-load-older"
                disabled={olderBusy}
                onClick={() => void older()}
              >
                {olderBusy ? "正在读取…" : "读取更早的私聊"}
              </button>
            )}
            {!loaded && <p className="abyss-whisper-empty">正在接通私密线路…</p>}
            {loaded && !messages.length && !loadError && (
              <p className="abyss-whisper-empty">这里还没有低语。写下你想单独告诉对方的事。</p>
            )}
            {messages.map((m) => (
              <article
                className={"abyss-whisper-message " + (m.userId === user?.id ? "own" : "")}
                key={m.id}
              >
                <div>
                  <b>{m.author}</b>
                  <time>
                    {new Date(m.createdAt).toLocaleTimeString("zh-CN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </div>
                {active &&
                  !m.retractedAt &&
                  m.kind === "text" &&
                  (m.userId === user?.id || keeper) && (
                    <button
                      disabled={op.busy}
                      onClick={() => {
                        if (window.confirm("撤回这条私聊？"))
                          void op.run(base + "/messages/" + m.id + "/retract", {
                            operationId: crypto.randomUUID(),
                          });
                      }}
                    >
                      撤回
                    </button>
                  )}
                {active &&
                  m.userId === user?.id &&
                  m.roll &&
                  "value" in m.roll &&
                  ["skill", "attribute", "weapon"].includes(m.roll.kind ?? "") &&
                  !m.roll.luck &&
                  !blocksPushLuck(m) &&
                  !m.roll.malfunction &&
                  !["critical", "fumble"].includes(m.roll.level) &&
                  m.roll.value > 2 &&
                  characters.some(
                    (c) =>
                      c.ownerId === user?.id &&
                      c.id === ("characterId" in m.roll! ? m.roll.characterId : undefined) &&
                      c.resources.luck > 0,
                  ) && <button onClick={() => setLuckMessage(m)}>燃运</button>}
                {m.roll ? (
                  <RollResult message={m} animate={m.id === newRoll} />
                ) : (
                  <p>{m.content}</p>
                )}
                {pushEnabled && m.kind === "roll" && (
                  <PushRoll
                    message={m}
                    scenarioId={scenarioId}
                    characters={characters}
                    keeper={keeper}
                    active={active}
                    peer={peer}
                    onBackpack={onBackpack}
                    onResource={onResource}
                    saved={(message) => {
                      if (message) {
                        setMessages((v) => mergeMessages(v, [message]));
                        if (message.id !== m.id) setNewRoll(message.id);
                      }
                      pollThread.current();
                    }}
                  />
                )}
              </article>
            ))}
            <div ref={tail} />
          </div>
          <CocError error={error || loadError} />
          {active ? (
            <form className="abyss-whisper-composer" onSubmit={send}>
              <div>
                <button
                  type="button"
                  disabled={busy || !catalog || !characters.length}
                  onClick={() => setRolling(true)}
                >
                  <Dices size={16} />
                  私聊掷骰
                </button>
                <button type="button" onClick={() => setDiceOpen(true)}>
                  自定义骰
                </button>
                <small>仅对话双方可见</small>
              </div>
              <div>
                <textarea
                  aria-label={"发送给" + (peer.characterName || peer.name) + "的私聊"}
                  maxLength={6000}
                  rows={2}
                  value={content}
                  disabled={busy}
                  placeholder="把这句话留在你们之间…"
                  onChange={(e) => setContent(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      if (content.trim() && !busy) void send(e);
                    }
                  }}
                />
                <button
                  className="abyss-primary"
                  aria-label="发送私聊"
                  disabled={busy || !content.trim()}
                >
                  <Send size={17} />
                </button>
              </div>
            </form>
          ) : (
            <p className="abyss-whisper-closed">调查已封存，这段私聊仅供查阅。</p>
          )}
        </>
      )}
    </section>
  );
}
