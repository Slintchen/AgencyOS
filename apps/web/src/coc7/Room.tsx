import { InvestigationTools } from "./InvestigationTools";
import { ArchiveDownload } from "./ArchiveDownload";
import { Snapshot } from "./Snapshot";
import { usePlatform } from "../platform/PlatformProvider";
import { tableFeatures } from "../platform/tableFeatures";
import { CombatPanel } from "./CombatPanel";
import { CustomDiceDialog, LuckDialog, usePlayOperation } from "./PlayControls";
import { API } from "../api";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Backpack,
  BookOpen,
  Dices,
  Download,
  ImagePlus,
  MessageCircle,
  Send,
  Square,
} from "lucide-react";
import { api, download, getToken, post } from "../api";
import { useAuth } from "../Auth";
import {
  isCocScenarioKeeper,
  isCocScenarioObserver,
  isCocScenarioParticipant,
} from "../platform/permissions";
import { CocError, CocModal, occupationLabel, useCoc } from "./shared";
import { CocRules } from "./CocRules";
import { ResourceEditor } from "./Characters";
import { GrowthEditor } from "./GrowthEditor";
import { Recovery, conditionNames } from "./Recovery";
import { RoomBackpack } from "./RoomBackpack";
import { NpcPanel } from "./Npcs";
import { RollDialog, RollResult } from "./Rolls";
import { WhisperPanel } from "./WhisperPanel";
import type { WhisperPeer } from "./WhisperPanel";
import { BgmPanel } from "./BgmPanel";
import type { Card, Catalog, Message, Scenario } from "./types";
import { canResumeScenario } from "../platform/recent-room";
import { useRememberRoom } from "../platform/useRememberRoom";
import { useTableRefresh } from "./tableEvents";
import { ChannelTabs, ChannelTarget } from "../platform/scene-chat/ChannelPicker";
import { ChannelLabel } from "../platform/scene-chat/ChannelLabel";
import type { ChannelTo } from "../platform/scene-chat/channels";
import { useChannels } from "../platform/scene-chat/useChannels";
import { createFeed, type RoomChat } from "../platform/tactical-map/chat";
import { mapLine } from "./mapLine";

function mergeRoomMessages(rows: Message[]) {
  const map = new Map<string, Message>();
  for (const m of rows) {
    const old = map.get(m.id);
    if (!old || (m.updatedAt ?? m.createdAt) >= (old.updatedAt ?? old.createdAt)) map.set(m.id, m);
  }
  return [...map.values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}
export function CocRoom() {
  const { id } = useParams(),
    { user, sessionGen } = useAuth();
  const {
    data: room,
    error: loadError,
    refused,
    refresh,
  } = useCoc<{ scenario: Scenario; characters: Card[] }>("/scenarios/" + id + "/room");
  const scenario = room?.scenario;
  const { moduleById } = usePlatform();
  const features = tableFeatures(moduleById("coc7"));
  const current = scenario?.id === id ? scenario : undefined;
  const keeps = !!current && isCocScenarioKeeper(current, user?.id),
    plays = !!current && isCocScenarioParticipant(current, user?.id),
    watches = !!current && isCocScenarioObserver(current, user);
  const keeperScope = keeps && !refused ? `${id}:${user?.id}:${sessionGen}` : "";
  // `messages` and `older` hold what the chosen channel shows; a new `generation` means they
  // are fetched again from nothing.
  const channels = useChannels(
    features.sceneChat && current && current.status !== "recruiting" && (keeps || plays || watches)
      ? id
      : undefined,
    { secrets: keeps || watches, ended: !!current && current.status !== "active" },
  );
  const { admit, note, query, speakIn, generation, view } = channels;
  const [feed] = useState(createFeed);
  useRememberRoom(
    user?.id,
    sessionGen,
    "coc7",
    id,
    scenario?.id === id && canResumeScenario(scenario, user?.id),
  );
  const { data: catalog } = useCoc<Catalog>("/catalog");
  const [messages, setMessages] = useState<Message[]>([]),
    [older, setOlder] = useState<Message[]>([]),
    [hasMore, setHasMore] = useState(false),
    [content, setContent] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [rollOpen, setRollOpen] = useState(false),
    [whispers, setWhispers] = useState(false),
    [whisperCount, setWhisperCount] = useState(0),
    [presentation, setPresentation] = useState<"narration" | "bubble">("narration"),
    [rules, setRules] = useState(false),
    [end, setEnd] = useState(false),
    [resource, setResource] = useState<Card | null>(null),
    [growth, setGrowth] = useState<Card | null>(null),
    [backpackId, setBackpackId] = useState<string | null>(null),
    [newRoll, setNewRoll] = useState("");
  const [customDiceOpen, setCustomDiceOpen] = useState(false),
    [luckMessage, setLuckMessage] = useState<Message | null>(null),
    [npcId, setNpcId] = useState(""),
    [npcRevision, setNpcRevision] = useState(0),
    [speakers, setSpeakers] = useState<{ scope: string; rows: { id: string; name: string }[] }>();
  const npcs = speakers?.scope === keeperScope ? speakers.rows : [];
  const [combatLuckIds, setCombatLuckIds] = useState<string[]>([]);
  const loadedIds = useRef<string[]>([]),
    pollNow = useRef<() => void>(() => {}),
    whispersNow = useRef<() => void>(() => {});
  const retractOp = usePlayOperation(() => pollNow.current());
  useEffect(() => {
    loadedIds.current = [...new Set([...older, ...messages].map((m) => m.id))];
  }, [older, messages]);
  useEffect(() => {
    setNpcId("");
    if (!keeperScope) return;
    let live = true;
    void api<{ id: string; name: string }[]>(`/coc7/scenarios/${id}/npcs`)
      .then((rows) => {
        if (live) setSpeakers({ scope: keeperScope, rows });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, keeperScope]);
  const tail = useRef<HTMLDivElement>(null),
    scroller = useRef<HTMLDivElement>(null);
  const lastId = useRef("");
  const paginationInitialized = useRef(false);
  const history = useRef(0);
  // What a failed poll put on the page; the next one that succeeds takes it back.
  const pollError = useRef("");
  useEffect(() => {
    setNewRoll("");
    setWhisperCount(0);
    setWhispers(false);
  }, [id]);
  useEffect(() => {
    let live = true;
    const path = (extra: Record<string, string> = {}) => {
      const q = new URLSearchParams({ ...query(), ...extra }).toString();
      return `/coc7/scenarios/${id}/messages${q ? "?" + q : ""}`;
    };
    history.current++;
    setMessages([]);
    setOlder([]);
    setHasMore(false);
    loadedIds.current = [];
    paginationInitialized.current = false;
    lastId.current = "";
    // In one channel, the newest of all of them tells which others have something new.
    let newest: string | undefined;
    async function pollOthers() {
      const r = await api<{ items: Message[] }>(`/coc7/scenarios/${id}/messages`);
      if (!live) return;
      const last = r.items.at(-1)?.createdAt ?? "";
      if (newest !== undefined)
        admit(
          r.items.filter((m) => m.createdAt > newest!),
          true,
        );
      else note(r.items);
      if (newest === undefined || last > newest) newest = last;
    }
    async function poll() {
      try {
        const r = await api<{ items: Message[]; hasMore: boolean }>(path());
        if (live) {
          const said = pollError.current;
          pollError.current = "";
          if (said) setError((now) => (now === said ? "" : now));
          note(r.items);
          const atBottom =
            !scroller.current ||
            scroller.current.scrollHeight -
              scroller.current.scrollTop -
              scroller.current.clientHeight <
              100;
          const updates: Message[] = [];
          for (let start = 0; start < loadedIds.current.length; start += 500) {
            const patch = await post<{ items: Message[] }>(
              `/coc7/scenarios/${id}/messages/updates`,
              { ids: loadedIds.current.slice(start, start + 500) },
            );
            updates.push(...patch.items);
          }
          if (!live) return;
          setMessages((previous) => mergeRoomMessages([...previous, ...r.items, ...updates]));
          if (!paginationInitialized.current) {
            setHasMore(r.hasMore);
            paginationInitialized.current = true;
          }
          const next = r.items.at(-1)?.id ?? "";
          if (next !== lastId.current && atBottom)
            setTimeout(
              () =>
                tail.current?.scrollIntoView({
                  block: "end",
                  behavior: "smooth",
                }),
              80,
            );
          lastId.current = next;
        }
      } catch (e) {
        if (live) setError((pollError.current = (e as Error).message));
      }
    }
    const pollAll = () => {
      void poll();
      if (view !== "all") void pollOthers().catch(() => {});
    };
    pollNow.current = pollAll;
    pollAll();
    return () => {
      live = false;
    };
  }, [id, generation, view, admit, note, query]);
  useEffect(() => {
    let live = true;
    const pollWhispers = () => {
      void api<WhisperPeer[]>("/coc7/scenarios/" + id + "/whispers/peers")
        .then((peers) => {
          if (live) setWhisperCount(peers.reduce((n, p) => n + p.unread, 0));
        })
        .catch(() => {});
    };
    whispersNow.current = pollWhispers;
    pollWhispers();
    return () => {
      live = false;
    };
  }, [id]);
  // The chat, the room (scenario and cards) and the unread whisper count follow the table's
  // push notices; without push they are polled as before.
  const heard = () => {
    pollNow.current();
    feed.tell();
  };
  useTableRefresh(id, ["chat"], heard, 4500);
  useTableRefresh(id, ["room", "scenario"], () => void refresh(), 4500);
  useTableRefresh(id, ["whispers"], () => whispersNow.current(), 4500);
  /** Puts a message just made on the page, if the shown channel is the one it went to. */
  function show(m: Message) {
    const shown = admit([m], true);
    setMessages((v) => [...v.filter((x) => x.id !== m.id), ...shown]);
  }
  /** Says something, here or over the map. */
  async function say(
    body: { content: string; presentation?: string; npcId?: string } & ChannelTo,
  ): Promise<Message> {
    const asked = history.current;
    const m = await post<Message>("/coc7/scenarios/" + id + "/messages", body);
    if (asked === history.current) show(m);
    return m;
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!content.trim()) return;
    setBusy(true);
    setError("");
    try {
      await say({
        content,
        presentation,
        ...speakIn(),
        ...(keeperScope && npcId ? { npcId } : {}),
      });
      setContent("");
      setTimeout(() => tail.current?.scrollIntoView({ block: "end" }), 50);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function upload(file: File) {
    setBusy(true);
    setError("");
    try {
      const to = speakIn();
      const asked = history.current;
      const body = new FormData();
      body.append("file", file);
      const where = new URLSearchParams({ presentation, ...(npcId ? { npcId } : {}), ...to });
      const m = await api<Message>(`/coc7/scenarios/${id}/images?${where}`, {
        method: "POST",
        body,
      });
      if (asked === history.current) show(m);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function loadOlder() {
    try {
      const first = older[0] ?? messages[0];
      if (!first) return;
      const asked = history.current;
      const r = await api<{ items: Message[]; hasMore: boolean }>(
        `/coc7/scenarios/${id}/messages?${new URLSearchParams({ ...query(), before: first.id })}`,
      );
      if (asked !== history.current) return;
      note(r.items);
      setOlder((v) => [...r.items, ...v]);
      setHasMore(r.hasMore);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function finish() {
    setBusy(true);
    setError("");
    try {
      await post("/coc7/scenarios/" + id + "/end");
      setEnd(false);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!room) return <CocError error={loadError} />;
  const s = room.scenario,
    own = isCocScenarioKeeper(s, user?.id),
    participant = isCocScenarioParticipant(s, user?.id),
    observer = isCocScenarioObserver(s, user),
    active = s.status === "active",
    canInteract = active && (own || participant);
  const all = Array.from(
    new Map(mergeRoomMessages([...older, ...messages]).map((m) => [m.id, m])).values(),
  );
  const me = user?.id ?? "";
  const mapChat: RoomChat = {
    channels,
    role: { secrets: own || observer, ended: !active },
    limit: 6000,
    closed: canInteract ? undefined : "调查已封存，记录只读。",
    async load(before) {
      const q = before ? `?before=${before}` : "";
      const r = await api<{ items: Message[]; hasMore: boolean }>(
        `/coc7/scenarios/${id}/messages${q}`,
      );
      return { lines: r.items.map((m) => mapLine(m, me)), more: r.hasMore };
    },
    async changed(ids) {
      const r = await post<{ items: Message[] }>(`/coc7/scenarios/${id}/messages/updates`, { ids });
      return r.items.map((m) => mapLine(m, me));
    },
    send: async (text, to) => ({ line: mapLine(await say({ content: text, ...to }), me) }),
    listen: feed.listen,
  };
  return (
    <div className="abyss-field">
      {user && id && s.id === id && !refused && (
        <InvestigationTools
          key={`${id}:${user.id}:${own}:${participant}`}
          scenario={s}
          me={user.id}
          chat={mapChat}
        />
      )}
      <header className="abyss-field-header">
        <Link to={"/coc/scenarios/" + id}>
          <ArrowLeft size={18} />
          <span>调查档案</span>
        </Link>
        <div>
          <small>{active ? "INVESTIGATION IN PROGRESS" : "INVESTIGATION ARCHIVE"}</small>
          <h1>{s.title}</h1>
        </div>
        <span className={"abyss-tag " + s.status}>{active ? "调查进行中" : "记录已封存"}</span>
      </header>
      <div className="abyss-field-layout">
        <section className="abyss-chat">
          <header>
            <span>
              <i />
              调查记录
            </span>
            <div className="abyss-actions">
              <button
                title="轻量文本，仅含最早的 20,000 条可见记录，不含图片文件"
                onClick={() =>
                  void download(`/coc7/scenarios/${id}/export`, s.title + "-调查记录.txt").catch(
                    (e) => setError(e.message),
                  )
                }
              >
                <Download size={16} />
                导出记录
              </button>
              {current &&
                !refused &&
                moduleById("coc7")?.capabilities.includes("coc7.archive-v1") && (
                  <ArchiveDownload
                    key={`${s.id}:${sessionGen}:${active}:${own}:${observer}`}
                    id={s.id}
                    title={s.title}
                    active={active}
                    secrets={own || observer}
                  />
                )}
            </div>
          </header>
          <ChannelTabs channels={channels} />
          <div className="abyss-messages" ref={scroller}>
            {hasMore && (
              <button className="abyss-load-older" onClick={() => void loadOlder()}>
                读取更早的记录
              </button>
            )}
            {retractOp.notice}
            {all.map((m) => (
              <article
                key={m.id}
                className={`abyss-message ${m.kind} ${m.userId === user?.id ? "own" : ""} ${["text", "image"].includes(m.kind) ? ((m.authorRole ?? (m.userId === s.keeperId ? "gm" : "player")) === "gm" ? (m.presentation ?? "narration") : "bubble") : ""}`}
              >
                <div className="abyss-message-author">
                  <b>{m.author}</b>
                  <ChannelLabel of={m} />
                  {(m.authorRole === "gm" || m.userId === s.keeperId) && m.kind === "text" && (
                    <span className="abyss-keeper-label">{m.npcId ? "NPC" : "守密人"}</span>
                  )}
                  {m.visibility === "keeper" && m.kind === "roll" && (
                    <span className="abyss-npc-secret">暗骰 · 仅守密人</span>
                  )}
                  <time>
                    {new Date(m.createdAt).toLocaleTimeString("zh-CN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </div>
                {active &&
                  !m.retractedAt &&
                  ["text", "image"].includes(m.kind) &&
                  (own || m.userId === user?.id) && (
                    <button
                      className="abyss-retract"
                      disabled={retractOp.busy}
                      onClick={() => {
                        if (window.confirm("撤回这条消息？将保留已撤回占位。"))
                          void retractOp.run(`/coc7/scenarios/${id}/messages/${m.id}/retract`, {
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
                  (!m.roll.combatId || combatLuckIds.includes(m.id)) &&
                  !m.roll.malfunction &&
                  !["critical", "fumble"].includes(m.roll.level) &&
                  m.roll.value > 2 &&
                  room.characters.some(
                    (c) =>
                      c.id === ("characterId" in m.roll! ? m.roll.characterId : undefined) &&
                      c.ownerId === user?.id &&
                      c.resources.luck > 0,
                  ) && (
                    <button className="abyss-luck" onClick={() => setLuckMessage(m)}>
                      燃运（结算前）
                    </button>
                  )}
                {m.kind === "image" && m.imageUrl ? (
                  <ProtectedImage path={m.imageUrl} />
                ) : m.kind === "roll" && m.roll ? (
                  <RollResult message={m} animate={newRoll === m.id} />
                ) : (
                  <p>
                    {m.kind === "system" && m.visibility === "keeper" && "【守密人记录】"}
                    {m.kind === "system" && (m.scene || m.faction) && (
                      <>
                        <ChannelLabel of={m} />{" "}
                      </>
                    )}
                    {m.content}
                  </p>
                )}
              </article>
            ))}
            <div ref={tail} />
          </div>
          <CocError error={error} />
          {canInteract ? (
            <form className="abyss-composer" onSubmit={submit}>
              <div className="abyss-composer-tools">
                <ChannelTarget channels={channels} />
                <button
                  type="button"
                  disabled={busy || !room.characters.length}
                  onClick={() => setRollOpen(true)}
                >
                  <Dices size={18} />
                  发起检定
                </button>
                <button type="button" onClick={() => setCustomDiceOpen(true)}>
                  自定义骰
                </button>
                <label className="abyss-image-button">
                  <ImagePlus size={18} />
                  图片
                  <input
                    type="file"
                    aria-label="发送调查图片"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void upload(f);
                      e.target.value = "";
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="abyss-private-button"
                  onClick={() => setWhispers(true)}
                >
                  <MessageCircle size={17} />
                  私聊
                  {whisperCount > 0 && (
                    <span className="unread-count" aria-label={whisperCount + " 条未读私聊"}>
                      {whisperCount > 99 ? "99+" : whisperCount}
                    </span>
                  )}
                </button>
                {keeperScope && (
                  <label className="abyss-presentation-picker">
                    发言身份
                    <select
                      aria-label="发言身份"
                      value={npcId}
                      onChange={(e) => {
                        setNpcId(e.target.value);
                        if (e.target.value) setPresentation("bubble");
                      }}
                    >
                      <option value="">守密人／旁白</option>
                      {npcs.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        void api<{ id: string; name: string }[]>(`/coc7/scenarios/${id}/npcs`)
                          .then((rows) => setSpeakers({ scope: keeperScope, rows }))
                          .catch((e) => setError(e.message))
                      }
                    >
                      更新 NPC
                    </button>
                    消息样式
                    <select
                      aria-label="守密人消息样式"
                      value={presentation}
                      onChange={(e) => setPresentation(e.target.value as "narration" | "bubble")}
                    >
                      <option value="narration">叙事横框</option>
                      <option value="bubble">气泡对话</option>
                    </select>
                  </label>
                )}
              </div>
              <div>
                <textarea
                  aria-label="调查现场消息"
                  placeholder="低声说出你的发现…"
                  maxLength={6000}
                  rows={2}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      if (content.trim() && !busy) void submit(e);
                    }
                  }}
                />
                <button
                  className="abyss-primary"
                  disabled={busy || !content.trim()}
                  aria-label="发送消息"
                >
                  <Send size={18} />
                </button>
              </div>
            </form>
          ) : active && observer ? (
            <div className="abyss-chat-closed">
              <p>您当前以平台 GM 旁观者身份查看本次调查，聊天、检定与角色操作为只读。</p>
            </div>
          ) : (
            <div className="abyss-chat-closed">
              <p>调查结束。愿幸存者仍能安眠。</p>
              {!observer && (
                <button type="button" onClick={() => setWhispers(true)}>
                  <MessageCircle size={17} />
                  私聊记录{whisperCount > 0 ? " · " + whisperCount + " 未读" : ""}
                </button>
              )}
            </div>
          )}
        </section>
        <aside className="abyss-field-sidebar">
          <CombatPanel
            autoCombat={features.autoCombat}
            treatment={moduleById("coc7")?.capabilities.includes("coc7.combat-treatment-v1")}
            consoleEnabled={moduleById("coc7")?.capabilities.includes("coc7.combat-console-v1")}
            channels={channels}
            onLuckAvailable={setCombatLuckIds}
            scenarioId={id!}
            keeper={own}
            userId={user?.id ?? ""}
            active={active}
            changed={() => {
              pollNow.current();
              void refresh();
            }}
          />
          {keeperScope &&
            active &&
            moduleById("coc7")?.capabilities.includes("coc7.recovery-v1") && (
              <Recovery
                key={keeperScope}
                scenarioId={s.id}
                characters={room.characters}
                refresh={refresh}
                saved={(npc) => {
                  pollNow.current();
                  void refresh();
                  if (npc) setNpcRevision((revision) => revision + 1);
                }}
              />
            )}
          <div className="abyss-panel">
            <small>FIELD COMPANIONS</small>
            <h2>{active ? "同行者" : "结团名单"}</h2>
            {!active && (
              <p className="abyss-muted">
                {s.snapshotStatus === "frozen"
                  ? "调查员快照 · 仅显示结团时的资料，不随人物卡更新。"
                  : s.snapshotStatus === "unavailable"
                    ? "这次调查未保存人物卡快照，仅保留报名名单。"
                    : "服务器未提供结团快照，名单可能不是结团时的姓名。"}
              </p>
            )}
            {s.participants.map((p) => (
              <div className="abyss-roster" key={p.userId}>
                <span>{p.characterName.slice(0, 1)}</span>
                <div>
                  <b>{p.characterName}</b>
                  <small>{p.displayName}</small>
                </div>
              </div>
            ))}
          </div>
          {(active || s.snapshotStatus === "frozen" ? room.characters : []).map((c) => (
            <div className="abyss-panel" key={c.id}>
              <h3>{c.profile.name}</h3>
              {occupationLabel(c, catalog) && (
                <small className="abyss-occupation">{occupationLabel(c, catalog)}</small>
              )}
              <div className="abyss-mini-resources">
                <span>
                  HP{" "}
                  <b>
                    {c.resources.hp}/{c.derived.hpMax}
                  </b>
                </span>
                <span>
                  SAN <b>{c.resources.san}</b>
                </span>
                <span>
                  MP{" "}
                  <b>
                    {c.resources.mp}/{c.derived.mpMax}
                  </b>
                </span>
                <span>
                  幸运 <b>{c.resources.luck}</b>
                </span>
                {c.combatStatus && (
                  <span className="abyss-injury">
                    意识 <b>{conditionNames[c.combatStatus.condition]}</b>
                    {c.combatStatus.major && <strong>重伤</strong>}
                  </span>
                )}
              </div>
              {active ? (
                <>
                  <Link to={"/coc/characters/" + c.id}>查看人物卡 ↗</Link>
                  <button onClick={() => setBackpackId(c.id)}>
                    <Backpack size={16} />
                    背包
                  </button>
                </>
              ) : (
                <Snapshot key={`${s.id}:${me}:${sessionGen}`} card={c} catalog={catalog} />
              )}
              {own && active && (
                <div className="abyss-actions">
                  <button onClick={() => setResource(c)}>更新状态</button>
                  <button onClick={() => setGrowth(c)}>添加成长</button>
                </div>
              )}
            </div>
          ))}
          {keeperScope && (
            <NpcPanel
              key={`${keeperScope}:${npcRevision}`}
              scenarioId={id!}
              active={active}
              compact
              channels={channels}
              onRolled={(m) => {
                show(m);
                setNewRoll(m.id);
              }}
            />
          )}
          <BgmPanel scenarioId={id!} keeper={own} active={active} />
          <button className="abyss-rules-button" onClick={() => setRules(true)}>
            <BookOpen size={18} />
            规则备忘
          </button>
          {own && active && (
            <button className="abyss-danger" onClick={() => setEnd(true)}>
              <Square size={16} />
              结束调查
            </button>
          )}
          <p className="abyss-muted">理智损失、伤害与疯狂由守密人裁定并记录。</p>
        </aside>
      </div>
      {customDiceOpen && (
        <CustomDiceDialog
          scenarioId={id!}
          channels={channels}
          close={() => setCustomDiceOpen(false)}
          saved={(m) => {
            setNewRoll(m.id);
            pollNow.current();
          }}
        />
      )}
      {luckMessage && (
        <LuckDialog
          scenarioId={id!}
          message={luckMessage}
          luck={room.characters.find((c) => c.ownerId === user?.id)?.resources.luck ?? 0}
          close={() => setLuckMessage(null)}
          saved={() => {
            pollNow.current();
            void refresh();
          }}
        />
      )}
      {rollOpen && catalog && (
        <RollDialog
          characters={room.characters}
          catalog={catalog}
          scenarioId={id!}
          channels={channels}
          close={() => setRollOpen(false)}
          rolled={(m) => {
            show(m);
            setNewRoll(m.id);
            setRollOpen(false);
            setTimeout(
              () =>
                tail.current?.scrollIntoView({
                  block: "end",
                  behavior: "smooth",
                }),
              50,
            );
          }}
        />
      )}
      {rules && <CocRules close={() => setRules(false)} />}{" "}
      {whispers && (
        <WhisperPanel
          scenarioId={id!}
          characters={room.characters}
          catalog={catalog}
          keeper={own}
          active={active}
          close={() => setWhispers(false)}
        />
      )}
      {active && end && (
        <CocModal title="将本次调查封存？" close={() => setEnd(false)}>
          <p>结束后房间记录保留，聊天与检定将转为只读。</p>
          {moduleById("coc7")?.capabilities.includes("coc7.snapshots-v1") && (
            <p>同时保存当前名单和人物卡快照。守密人可回看全部快照，玩家只能回看自己的卡。</p>
          )}
          <button className="abyss-danger" disabled={busy} onClick={() => void finish()}>
            结束调查
          </button>
        </CocModal>
      )}
      {active && resource && (
        <ResourceEditor
          card={resource}
          scenarioId={id!}
          close={() => setResource(null)}
          saved={() => {
            setResource(null);
            void refresh();
          }}
        />
      )}
      {active && growth && (
        <GrowthEditor
          card={growth}
          scenarioId={id!}
          close={() => setGrowth(null)}
          saved={() => {
            setGrowth(null);
            void refresh();
          }}
        />
      )}
      {active && backpackId && room.characters.find((c) => c.id === backpackId) && (
        <RoomBackpack
          card={room.characters.find((c) => c.id === backpackId)!}
          scenarioId={id!}
          keeper={own}
          active={active}
          close={() => setBackpackId(null)}
          saved={() => {
            void refresh();
          }}
        />
      )}
    </div>
  );
}
function ProtectedImage({ path }: { path: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let live = true,
      url = "";
    fetch(API + path, {
      headers: { Authorization: "Bearer " + getToken() },
    })
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.blob();
      })
      .then((blob) => {
        url = URL.createObjectURL(blob);
        if (live) setSrc(url);
        else URL.revokeObjectURL(url);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  return src ? (
    <a href={src} target="_blank" rel="noreferrer">
      <img src={src} alt="调查现场上传的图片" />
    </a>
  ) : (
    <p className="abyss-muted">正在读取图片…</p>
  );
}
