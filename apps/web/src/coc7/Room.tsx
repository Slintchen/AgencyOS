import { FieldTools, useFieldDrawer } from "./FieldDrawer";
import { FieldDock } from "./FieldDock";
import { FieldWindow } from "./fieldWindow";
import "./field-drawer.css";
import { investigationTable, InvestigationTools } from "./InvestigationTools";
import Companion from "../mobile/companion/Companion";
import { FocusChat, RoomBar } from "../mobile/RoomBar";
import { useChatActions } from "../mobile/ChatActions";
import { CocDossier, useDossier } from "../mobile/CocDossier";
import "../mobile/field-tools.css";
import { useMobileRoom } from "../mobile/roomMode";
import { ArchiveDownload } from "./ArchiveDownload";
import { Snapshot } from "./Snapshot";
import { usePlatform } from "../platform/PlatformProvider";
import { tableFeatures } from "../platform/tableFeatures";
import { studioLaunch } from "../platform/versions";
import { StudioChapter } from "./StudioChapter";
import { StudioSuggestions } from "./StudioSuggestions";
import { StudioRecap, type StudioRecapData } from "./StudioRecap";
import { HandbookActions } from "./HandbookActions";
import { HandbookClues, HandbookResources } from "./HandbookClues";
import "./studio-chapter.css";
import "./handbook.css";
import "./handbookActions.css";
import "./handbookClues.css";
import { CombatPanel } from "./CombatPanel";
import { ChasePanel } from "./ChasePanel";
import { CustomDiceDialog, LuckDialog, usePlayOperation } from "./PlayControls";
import { API } from "../api";
import { lazy, useEffect, useRef, useState } from "react";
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
  X,
  Swords,
} from "lucide-react";
import { api, download, getToken, post } from "../api";
import { useAuth } from "../Auth";
import { AddFriend } from "../platform/social/Controls";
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
import { RollDialog, RollResult, type RollPreset } from "./Rolls";
import { OpposedLink } from "./OpposedLink";
import { FormalOpposed } from "./FormalOpposed";
import { SanityPanel } from "./SanityPanel";
import { ExperiencePanel } from "./ExperiencePanel";
import { MythosPanel } from "./MythosPanel";
import { PushRoll } from "./PushRoll";
import { blocksPushLuck } from "./pushRollRules";
import { canLinkRoll } from "./opposedLinkRules";
import { WhisperPanel } from "./WhisperPanel";
import type { WhisperPeer } from "./WhisperPanel";
import { BgmPanel } from "./BgmPanel";
import { musicMode } from "./musicMode";
import { MusicPanel } from "../platform/music/MusicPanel";
import "../platform/music/music.css";
import type { Card, Catalog, Message, Scenario } from "./types";
import { canResumeScenario } from "../platform/recent-room";
import { useChatDraft } from "../mobile/useChatDraft";
import { useRememberRoom } from "../platform/useRememberRoom";
import { SessionBreak } from "../platform/SessionBreak";
import { useTableRefresh, watchRoomMusic } from "./tableEvents";
import { useMapMessages, useMessages } from "./useMessages";
import { ChannelTabs, ChannelTarget } from "../platform/scene-chat/ChannelPicker";
import { ChannelLabel } from "../platform/scene-chat/ChannelLabel";
import type { ChannelTo } from "../platform/scene-chat/channels";
import { useChannels, type Channels } from "../platform/scene-chat/useChannels";
import { DiceBridgePanel } from "../platform/troupe/DiceBridgePanel";
import { isBotWhisper, privateCommand } from "../platform/dice-bots/direct";
import { createFeed, type RoomChat } from "../platform/tactical-map/chat";
import { mapLine } from "./mapLine";

const MapScreen = lazy(() => import("../mobile/companion/MapScreen"));
const SheetScreen = lazy(() => import("../mobile/companion/SheetScreen"));
const DiceScreen = lazy(() => import("../mobile/companion/DiceScreen"));
const ClueScreen = lazy(() => import("../mobile/companion/ClueScreen"));
const CombatScreen = lazy(() => import("../mobile/companion/CombatScreen"));
const KeeperScreen = lazy(() => import("../mobile/companion/KeeperScreen"));

export function CocRoom() {
  const { id } = useParams();
  const { sessionGen } = useAuth();
  return <InvestigationRoom key={`${sessionGen}:${id}`} />;
}

function InvestigationRoom() {
  const { mobile, toggle } = useMobileRoom();
  const dock = useDossier();
  const [tools, setTools] = useState<"encounters" | "story" | "sound" | null>(null);
  const [drawerTarget, setDrawerTarget] = useState<HTMLDivElement | null>(null);
  const [mindCard, setMindCard] = useState<string | null>(null);
  const [identityOpen, setIdentityOpen] = useState(false);
  const { id } = useParams(),
    { user, sessionGen } = useAuth();
  const {
    data: room,
    error: loadError,
    refused,
    refresh,
  } = useCoc<{ scenario: Scenario; characters: Card[]; studioRecap?: StudioRecapData }>(
    "/scenarios/" + id + "/room",
  );
  const scenario = room?.scenario;
  const { moduleById, hasCapability } = usePlatform();
  const features = tableFeatures(moduleById("coc7"));
  const pushEnabled = !!moduleById("coc7")?.capabilities.includes("coc7.push-roll-v1");
  const bridge = !!moduleById("coc7")?.capabilities.includes("coc7.dice-bridge-v1");
  const [externalDiceTable, setExternalDiceTable] = useState<string | null>(null);
  const current = scenario?.id === id ? scenario : undefined;
  const keeps = !!current && isCocScenarioKeeper(current, user?.id),
    plays = !!current && isCocScenarioParticipant(current, user?.id),
    watches = !!current && isCocScenarioObserver(current, user);
  const keeperScope =
    keeps && current?.status === "active" && !refused ? `${id}:${user?.id}:${sessionGen}` : "";
  const channels = useChannels(
    features.sceneChat && current && current.status !== "recruiting" && (keeps || plays || watches)
      ? id
      : undefined,
    { secrets: keeps || watches, ended: !!current && current.status !== "active" },
  );
  const { speakIn } = channels;
  const [feed] = useState(createFeed);
  const resumable = scenario?.id === id && canResumeScenario(scenario, user?.id);
  useRememberRoom(user?.id, sessionGen, "coc7", id, resumable);
  const [content, setContent] = useChatDraft({
    userId: user?.id,
    sessionGen,
    kind: "coc7",
    id,
    mobile,
    allowed: resumable && !refused,
    target: channels.ready ? channels.target : null,
  });
  const { data: catalog } = useCoc<Catalog>("/catalog");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [rollOpen, setRollOpen] = useState<boolean | RollPreset>(false),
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
  const [deployRequest, setDeployRequest] = useState<{ scope: string; request: string }>();
  const [link, setLink] = useState<{ scope: string; first: Message } | null>(null);
  const base = `/coc7/scenarios/${id}/messages`;
  const access =
    current && user && !refused && (keeps || plays || watches)
      ? `${id}:${user.id}:${sessionGen}:${keeps}:${watches}:${current.status}`
      : "";
  const { all, hasMore, loadOlder, pollNow, show, tail, scroller } = useMessages(
    base,
    access,
    sessionGen,
    channels,
    setError,
  );
  const mapMessages = useMapMessages(base, access && `${access}:${channels.scope}`, feed);
  const drawer = useFieldDrawer(access, mobile, scroller);
  const linkScope =
    keeperScope &&
    current?.status === "active" &&
    moduleById("coc7")?.capabilities.includes("coc7.opposed-links-v1")
      ? `${keeperScope}:${channels.generation}:${channels.view}`
      : "";
  const whispersNow = useRef<() => void>(() => {});
  const retractOp = usePlayOperation(() => pollNow.current());
  useEffect(() => {
    setNpcId("");
  }, [keeperScope]);
  useEffect(() => {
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
  }, [id, keeperScope, npcRevision]);
  useEffect(() => {
    setNewRoll("");
    setWhisperCount(0);
    setWhispers(false);
  }, [id, sessionGen]);
  useEffect(() => {
    setLuckMessage(null);
  }, [access, channels.generation]);
  useEffect(() => {
    setMindCard(null);
    setTools(null);
    setRollOpen(false);
    setResource(null);
    setGrowth(null);
    setBackpackId(null);
  }, [access]);
  useEffect(() => {
    setLink(null);
  }, [linkScope]);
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
  }, [id, sessionGen]);
  // The chat, the room (scenario and cards) and the unread whisper count follow the table's
  // push notices; without push they are polled as before.
  const heard = () => {
    pollNow.current();
    feed.tell();
  };
  useTableRefresh(id, ["chat"], heard, 4500);
  useTableRefresh(id, ["room", "scenario"], () => void refresh(), 4500, watches ? 4500 : 60000);
  useTableRefresh(id, ["whispers"], () => whispersNow.current(), 4500);
  /** Says something, here or over the map. */
  async function say(
    body: { content: string; presentation?: string; npcId?: string } & ChannelTo,
  ): Promise<Message> {
    if (privateCommand(body.content)) {
      if (!bridge) throw Error("本桌不支持私聊骰娘，未发送消息。");
      // CoC7 interprets the prefix itself. A direct message has no channel or NPC identity.
      body = { content: body.content.trim() };
      if (channels.view !== "all") channels.setView("all");
    }
    const m = await post<Message>(base, body);
    show(m);
    return m;
  }
  const direct = isBotWhisper(content);
  const chatView = `${access}:${channels.generation}:${channels.view}`;
  const chat = useChatActions(
    mobile,
    all,
    chatView,
    !direct && current?.status === "active" && (keeps || plays) ? channels.target : null,
  );
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !content.trim()) return;
    setBusy(true);
    setError("");
    try {
      const to = direct ? {} : speakIn();
      await say({
        content: chat.compose(content, 6000, to),
        presentation,
        ...to,
        ...(keeperScope && npcId ? { npcId } : {}),
      });
      chat.sent();
      setContent((draft) => (draft === content ? "" : draft));
      if (!mobile) setTimeout(() => tail.current?.scrollIntoView({ block: "end" }), 50);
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
      const body = new FormData();
      body.append("file", file);
      const where = new URLSearchParams({ presentation, ...(npcId ? { npcId } : {}), ...to });
      const m = await api<Message>(`/coc7/scenarios/${id}/images?${where}`, {
        method: "POST",
        body,
      });
      show(m);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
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
  if (!room || !access) return <CocError error={loadError || (room ? "无权查看本桌记录。" : "")} />;
  const s = room.scenario,
    own = isCocScenarioKeeper(s, user?.id),
    participant = isCocScenarioParticipant(s, user?.id),
    observer = isCocScenarioObserver(s, user),
    active = s.status === "active",
    canInteract = active && (own || participant);
  const me = user?.id ?? "";
  const dossier = mobile && (own || participant);
  const story = active
    ? s.hasScenario
    : !!(room.studioRecap?.clues.length || room.studioRecap?.outcomes.length);
  const pane = dossier && tools;
  const handbook = moduleById("coc7")?.capabilities.includes("coc7.studio-handbook-v1");
  const sanity = moduleById("coc7")?.capabilities.includes("coc7.sanity-v1");
  const music = musicMode(moduleById("coc7"), hasCapability, own || participant, s.status);
  const seat = s.participants.find((p) => p.userId === me);
  const seatedCards = own
    ? room.characters
    : room.characters.filter((c) => c.ownerId === me && c.id === seat?.characterId);
  const companion = canInteract && (
    <Companion
      key={access}
      me={me}
      tableId={s.id}
      mobile={mobile}
      screens={{
        ...(features.tacticalMap && {
          map: (locked: boolean) => (
            <MapScreen table={investigationTable(s, me)} me={me} locked={locked} />
          ),
        }),
        ...(seatedCards.length > 0 && {
          sheet: (locked: boolean) => (
            <SheetScreen
              scenario={s}
              cards={seatedCards}
              catalog={catalog}
              keeper={own}
              me={me}
              locked={locked}
            />
          ),
        }),
        dice: (locked) => (
          <CompanionDice
            key={`${chatView}:${locked}`}
            locked={locked}
            me={me}
            tableId={s.id}
            cards={seatedCards}
            catalog={catalog}
            channels={channels}
            messages={all}
            keeper={own}
            rolled={(m) => {
              show(m);
              setNewRoll(m.id);
              pollNow.current();
            }}
          />
        ),
        ...(features.board && {
          clues: (locked: boolean) => (
            <ClueScreen
              tableId={s.id}
              me={me}
              host={own}
              member={participant}
              ended={!active}
              names={
                new Map([
                  [s.keeperId, s.keeperName],
                  ...s.participants.map((p) => [p.userId, p.displayName] as const),
                ])
              }
              locked={locked}
            />
          ),
        }),
        combat: (locked) => (
          <CombatScreen
            key={channels.generation}
            scenarioId={s.id}
            userId={me}
            keeper={own}
            locked={locked}
          />
        ),
        ...(keeperScope && {
          keeper: (locked: boolean) => (
            <KeeperScreen scenario={s} npcRevision={npcRevision} locked={locked} />
          ),
        }),
      }}
    />
  );
  const dice = canInteract && bridge && (
    <DiceBridgePanel
      key={access}
      coc
      tableId={s.id}
      manage={own}
      onSelection={setExternalDiceTable}
    />
  );
  const mapChat: RoomChat = {
    channels,
    role: { secrets: own || observer, ended: !active },
    limit: 6000,
    closed: canInteract ? undefined : "调查已封存，记录只读。",
    async load(before) {
      const r = await mapMessages.load(before);
      return { lines: r.items.map((m) => mapLine(m, me)), more: r.hasMore };
    },
    async changed(ids) {
      const r = await post<{ items: Message[] }>(`/coc7/scenarios/${id}/messages/updates`, { ids });
      return r.items.map((m) => mapLine(m, me));
    },
    send: async (text, to) => ({ line: mapLine(await say({ content: text, ...to }), me) }),
    listen: mapMessages.listen,
  };
  const table = (
    <div className={mobile ? "abyss-field" : "abyss-field field-desk"}>
      {user && id && s.id === id && !refused && (
        <InvestigationTools
          key={`${id}:${user.id}:${sessionGen}:${own}:${participant}`}
          scenario={s}
          me={user.id}
          chat={mapChat}
          drawerTarget={dossier ? drawerTarget : null}
        />
      )}
      <header className="abyss-field-header" style={{ flexWrap: "wrap" }}>
        <Link to={"/coc/scenarios/" + id}>
          <ArrowLeft size={18} />
          <span>调查档案</span>
        </Link>
        <div style={{ flexBasis: "10rem" }}>
          <small>
            {own ? "守密人" : participant ? "在席调查员" : "旁观只读"} ·{" "}
            {active ? "INVESTIGATION IN PROGRESS" : "INVESTIGATION ARCHIVE"}
          </small>
          <h1>{s.title}</h1>
        </div>
        <span className={"abyss-tag " + s.status}>{active ? "调查进行中" : "记录已封存"}</span>
        {!mobile && companion}
        {!mobile && <FocusChat open={toggle} />}
      </header>
      <div
        className={
          dossier && dock.wide && (dock.open || pane)
            ? "abyss-field-layout m3-split"
            : !mobile && drawer.large && !drawer.popup
              ? "abyss-field-layout field-expanded"
              : "abyss-field-layout"
        }
      >
        <section
          className={mobile ? "abyss-chat m2-room" : "abyss-chat"}
          inert={!!pane && !dock.wide}
        >
          {mobile && (
            <RoomBar
              view={chatView}
              title={s.title}
              detail={`CoC7 · ${!active ? "已封存" : own ? "守密人" : participant ? "调查员" : "旁观只读"}`}
              close={() => {
                setTools(null);
                toggle();
              }}
            >
              {companion}
              {dossier && (
                <>
                  <button
                    type="button"
                    aria-expanded={!!pane}
                    onClick={() => setTools(pane ? null : "encounters")}
                  >
                    工具
                  </button>
                  <button
                    type="button"
                    aria-expanded={!pane && dock.open}
                    onClick={() => {
                      setTools(null);
                      dock.setOpened(!!pane || !dock.open);
                    }}
                  >
                    {!active ? "快照" : own ? "主持台" : "角色卡"}
                  </button>
                </>
              )}
            </RoomBar>
          )}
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
          <div className="abyss-messages" data-m2-feed="" ref={scroller}>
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
                  {m.botPrivate ? <span>私聊骰娘 · 仅自己</span> : <ChannelLabel of={m} />}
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
                  !m.roll.opposedId &&
                  !blocksPushLuck(m) &&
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
                  <p {...chat.bind(m)}>
                    {m.kind === "system" && m.botPrivate && "【骰娘私回 · 仅自己】"}
                    {m.kind === "system" &&
                      !m.botPrivate &&
                      m.visibility === "keeper" &&
                      "【守密人记录】"}
                    {m.kind === "system" && !m.botPrivate && (m.scene || m.faction) && (
                      <>
                        <ChannelLabel of={m} />{" "}
                      </>
                    )}
                    {m.content}
                  </p>
                )}
                {pushEnabled && m.kind === "roll" && (
                  <PushRoll
                    message={m}
                    scenarioId={s.id}
                    keeper={own}
                    active={canInteract}
                    characters={room.characters}
                    saved={(message) => {
                      if (message) show(message);
                      heard();
                    }}
                    onBackpack={setBackpackId}
                    onResource={setResource}
                  />
                )}
                {linkScope && canLinkRoll(m) && (
                  <button
                    className="abyss-link-roll"
                    onClick={() => setLink({ scope: linkScope, first: m })}
                  >
                    关联对抗
                  </button>
                )}
              </article>
            ))}
            <div ref={tail} />
          </div>
          {chat.controls}
          {linkScope && link?.scope === linkScope && (
            <OpposedLink
              key={link.first.id}
              first={link.first}
              messages={all}
              scenarioId={s.id}
              close={() => setLink(null)}
              published={(message) => {
                show(message);
                setLink(null);
              }}
            />
          )}
          <CocError error={error} />
          {canInteract ? (
            <form className="abyss-composer" onSubmit={submit}>
              {direct ? (
                <strong>仅发给骰娘 · 不发到频道</strong>
              ) : (
                mobile && (
                  <div className="m2-targets">
                    <ChannelTarget channels={channels} />
                    {keeperScope && (
                      <button
                        type="button"
                        aria-expanded={identityOpen}
                        onClick={() => setIdentityOpen((v) => !v)}
                      >
                        {npcId ? (npcs.find((n) => n.id === npcId)?.name ?? "NPC") : "守密人"} ·{" "}
                        {presentation === "bubble" ? "气泡" : "旁白"} ▾
                      </button>
                    )}
                  </div>
                )
              )}
              <div className="abyss-composer-tools">
                {!mobile && !direct && <ChannelTarget channels={channels} />}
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
                    disabled={busy || direct}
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
                {!direct && keeperScope && (!mobile || identityOpen) && (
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
                  placeholder={
                    bridge && externalDiceTable === s.id && !npcId
                      ? ".ra 侦察 · /bot .ra 侦察 私聊骰娘"
                      : "低声说出你的发现…"
                  }
                  maxLength={6000}
                  rows={2}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing &&
                      e.keyCode !== 229
                    ) {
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
        {dossier && (
          <CocDossier
            key={access}
            battle={() => setTools("encounters")}
            dock={pane ? { ...dock, open: false } : dock}
            occupied={
              !!(
                rollOpen ||
                mindCard !== null ||
                resource ||
                growth ||
                backpackId ||
                rules ||
                whispers ||
                customDiceOpen ||
                luckMessage
              )
            }
            scenario={s}
            cards={room.characters}
            catalog={catalog}
            keeper={own}
            me={me}
            check={setRollOpen}
            update={setResource}
            grow={setGrowth}
            pack={setBackpackId}
            mind={sanity ? setMindCard : undefined}
            rules={() => setRules(true)}
          />
        )}
        <FieldDock key={`tools:${access}`} drawer={drawer} title={s.title}>
          <aside
            className={`abyss-field-sidebar${pane ? " m35-pane" : mobile ? "" : " field-drawer"}`}
            data-page={(mobile ? pane : drawer.page) || undefined}
            aria-label="调查工具箱"
          >
            {!mobile && (
              <FieldTools
                drawer={drawer}
                active={active}
                manage={own && active}
                story={
                  story && (own || participant)
                    ? !active
                      ? "结团复盘"
                      : own
                        ? handbook
                          ? "主持手册"
                          : "当前章节"
                        : "本章见闻"
                    : undefined
                }
                sound={music && dice ? "配乐与骰娘" : music ? "配乐" : dice ? "骰娘" : undefined}
              />
            )}
            {dossier && (
              <div className="m35-head">
                <div className="m35-tabs">
                  <button
                    type="button"
                    aria-pressed={tools === "encounters"}
                    onClick={() => setTools("encounters")}
                  >
                    <Swords size={16} />
                    战斗与追逐
                  </button>
                  {story && (
                    <button
                      type="button"
                      aria-pressed={tools === "story"}
                      onClick={() => setTools("story")}
                    >
                      <BookOpen size={16} />
                      {!active ? "结团复盘" : own ? "手册与线索" : "见闻与线索"}
                    </button>
                  )}
                  {(music || dice) && (
                    <button
                      type="button"
                      aria-pressed={tools === "sound"}
                      onClick={() => setTools("sound")}
                    >
                      {music && dice ? "配乐与骰娘" : music ? "配乐" : "骰娘"}
                    </button>
                  )}
                  <button type="button" aria-label="关闭桌内工具" onClick={() => setTools(null)}>
                    <X size={20} />
                  </button>
                </div>
                <div className="m35-drawers" ref={setDrawerTarget} />
              </div>
            )}
            <div className="m35-story field-page" id="field-story">
              {!active && (own || participant) && (
                <StudioRecap
                  recap={room.studioRecap}
                  expanded={!mobile && drawer.page === "story"}
                />
              )}
              {canInteract &&
                s.hasScenario &&
                moduleById("coc7")?.capabilities.includes("coc7.studio-suggestions-v1") && (
                  <StudioSuggestions
                    key={`suggestions:${access}`}
                    tableId={s.id}
                    keeper={own}
                    session={sessionGen}
                    changed={() => {
                      whispersNow.current();
                      void refresh();
                    }}
                  />
                )}
              {canInteract && s.hasScenario && (
                <StudioChapter
                  key={`chapter:${access}`}
                  scenario={s}
                  keeper={own}
                  participant={participant}
                  session={sessionGen}
                  available={studioLaunch(moduleById("coc7"), hasCapability) === "module"}
                  handbook={handbook}
                  expanded={!mobile && drawer.page === "story"}
                  chapterMaps={
                    hasCapability("tables.chapter-maps-v1") &&
                    moduleById("coc7")?.capabilities.includes("coc7.chapter-maps-v1")
                  }
                  changed={() => {
                    setNpcRevision((revision) => revision + 1);
                    void refresh();
                  }}
                  renderResources={(actions) => {
                    const reader = { tableId: s.id, session: sessionGen, keeper: own, active };
                    return (
                      <HandbookResources
                        {...reader}
                        actions={actions}
                        board={
                          features.board &&
                          moduleById("coc7")?.tables.features?.board === true &&
                          hasCapability("tables.board-v1") &&
                          hasCapability("tables.board-put-once-v1")
                        }
                      >
                        {actions && <HandbookActions {...actions} />}
                        <HandbookClues {...reader} />
                      </HandbookResources>
                    );
                  }}
                />
              )}
            </div>
            <div className="field-page" id="field-rulings">
              <button className="abyss-rules-button" onClick={() => setRules(true)}>
                <BookOpen size={18} />
                速查表
              </button>
              <p className="abyss-muted">理智损失、伤害与疯狂由守密人裁定并记录。</p>
              {access &&
                (own || participant) &&
                moduleById("coc7")?.capabilities.includes("coc7.mythos-v1") && (
                  <MythosPanel
                    key={`mythos:${access}`}
                    scenario={s}
                    me={me}
                    changed={() => {
                      pollNow.current();
                      void refresh();
                    }}
                  />
                )}
              {access && (own || participant) && sanity && (
                <SanityPanel
                  key={`sanity:${access}`}
                  dialog={
                    mobile && active && mindCard !== null
                      ? {
                          id: mindCard,
                          select: setMindCard,
                          close: () => setMindCard(null),
                        }
                      : undefined
                  }
                  scenario={s}
                  me={me}
                  cards={room.characters}
                  channels={channels}
                  changed={() => {
                    pollNow.current();
                    whispersNow.current();
                    void refresh();
                  }}
                />
              )}
              {access &&
                (own || participant) &&
                moduleById("coc7")?.capabilities.includes("coc7.experience-v1") && (
                  <ExperiencePanel
                    key={`experience:${access}`}
                    scenario={s}
                    me={me}
                    cards={room.characters}
                    catalog={catalog}
                    changed={() => {
                      pollNow.current();
                      whispersNow.current();
                      void refresh();
                    }}
                  />
                )}
              {access &&
                canInteract &&
                moduleById("coc7")?.capabilities.includes("coc7.opposed-rolls-v1") && (
                  <FormalOpposed
                    key={`${access}:${channels.generation}`}
                    scenario={s}
                    me={me}
                    cards={room.characters}
                    catalog={catalog}
                    channels={channels}
                    changed={() => {
                      pollNow.current();
                      void refresh();
                    }}
                  />
                )}
            </div>
            <div className="m35-encounters field-page" id="field-encounters">
              {access &&
                (own || participant) &&
                moduleById("coc7")?.capabilities.includes("coc7.chase-v1") && (
                  <ChasePanel
                    key={`chase:${access}`}
                    scenario={s}
                    me={me}
                    changed={() => {
                      setNpcRevision((n) => n + 1);
                      void refresh();
                    }}
                    deploy={() => setDeployRequest({ scope: access, request: crypto.randomUUID() })}
                  />
                )}
              <CombatPanel
                mobile={!!dossier}
                deployRequest={deployRequest?.scope === access ? deployRequest.request : undefined}
                autoCombat={features.autoCombat}
                advanced={moduleById("coc7")?.capabilities.includes("coc7.advanced-combat-v1")}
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
            </div>
            <div className="field-page" id="field-crew">
              <div className="abyss-panel">
                <small>FIELD COMPANIONS</small>
                <h2>{active ? "同行者" : "结团名单"}</h2>
                {participant && (
                  <div className="abyss-actions">
                    守密人 {s.keeperName} <AddFriend tableId={s.id} userId={s.keeperId} />
                  </div>
                )}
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
                      {(own || participant) && p.userId !== me && (
                        <AddFriend tableId={s.id} userId={p.userId} />
                      )}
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
              {active && keeperScope && (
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
            </div>
            <div className="m35-sound field-page" id="field-sound">
              {dice}
              {music === "platform" ? (
                <div className="abyss-panel abyss-table-music">
                  <small>ATMOSPHERE</small>
                  <MusicPanel
                    tableId={s.id}
                    tableName={s.title}
                    module="coc7"
                    userId={me}
                    sessionGen={sessionGen}
                    host={own}
                    active={active}
                    channel={watchRoomMusic}
                    library={hasCapability("tables.music-library-v1")}
                    netease={hasCapability("tables.music-netease-v1")}
                  />
                </div>
              ) : music === "legacy" ? (
                <BgmPanel key={access} scenarioId={s.id} keeper={own} active={active} />
              ) : null}
            </div>
            {own && active && (
              <div className="field-page" id="field-session">
                <SessionBreak
                  kind="coc7"
                  id={s.id}
                  title={s.title}
                  userId={me}
                  sessionGen={sessionGen}
                  className="abyss-rules-button"
                  busy={busy}
                  unsent={!!content.trim()}
                />
                <button className="abyss-danger" disabled={busy} onClick={() => setEnd(true)}>
                  <Square size={16} />
                  结束调查
                </button>
              </div>
            )}
          </aside>
        </FieldDock>
      </div>
      {canInteract && customDiceOpen && (
        <CustomDiceDialog
          mobileUser={mobile ? me : undefined}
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
      {canInteract && rollOpen && catalog && (
        <RollDialog
          mobileUser={mobile ? me : undefined}
          preset={typeof rollOpen === "object" ? rollOpen : undefined}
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
          key={`${id}:${user?.id}:${sessionGen}`}
          pushEnabled={pushEnabled}
          onBackpack={(cardId) => {
            setWhispers(false);
            setBackpackId(cardId);
          }}
          onResource={(card) => {
            setWhispers(false);
            setResource(card);
          }}
          scenarioId={id!}
          characters={room.characters}
          catalog={catalog}
          keeper={own}
          active={active}
          close={() => setWhispers(false)}
        />
      )}
      {own && active && end && (
        <CocModal title="将本次调查封存？" close={() => setEnd(false)}>
          <p>
            <strong>
              守密人 · {s.title}（桌号尾号 {s.id.slice(-6)}）
            </strong>
          </p>
          <p>
            封存后不能续团。只想暂停，请返回选择「今晚先停」。此操作只结束本桌，不结束整场战役。
          </p>
          <p>
            结团时的守密人和在席玩家可回看记录，聊天与检定转为只读。进行中导出不含私聊；封存后守密人可导出全部私聊，玩家仅能导出本人参与的私聊。
          </p>
          <p>
            文本仅含最早 20,000 条可见记录，不含图片文件。
            {moduleById("coc7")?.capabilities.includes("coc7.archive-v1") &&
              "离线 ZIP 可带可见图片，缺件以包内说明为准。"}
          </p>
          {features.tacticalMap && <p>当前沙盘转为只读，不能再切换章节地图。</p>}
          {features.board && <p>线索板可回看，主持人仍可清空。</p>}
          {moduleById("coc7")?.capabilities.includes("coc7.chase-v1") && (
            <p>进行中的追逐会结束。请先处理需要保留的行动。</p>
          )}
          {moduleById("coc7")?.capabilities.includes("coc7.studio-suggestions-v1") && (
            <p>未裁定的事件建议失效，不自动扣点或发放物品。</p>
          )}
          {moduleById("coc7")?.capabilities.includes("coc7.snapshots-v1") && (
            <p>同时保存当前名单和人物卡快照。守密人可回看全部快照，玩家只能回看自己的卡。</p>
          )}
          <button className="abyss-danger" disabled={busy} onClick={() => void finish()}>
            结束调查
          </button>
        </CocModal>
      )}
      {own && active && resource && room.characters.some((c) => c.id === resource.id) && (
        <ResourceEditor
          compact={mobile}
          card={resource}
          scenarioId={id!}
          close={() => setResource(null)}
          saved={() => {
            setResource(null);
            void refresh();
          }}
        />
      )}
      {own && active && growth && room.characters.some((c) => c.id === growth.id) && (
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
  return (
    <FieldWindow.Provider value={drawer.popup ? drawer.host : null}>{table}</FieldWindow.Provider>
  );
}
// Dialog state belongs to the selected screen, not the chat behind it. Switching
// screens, locking or losing channel access discards the open dialog immediately.
function CompanionDice({
  locked,
  me,
  tableId,
  cards,
  catalog,
  channels,
  messages,
  keeper,
  rolled,
}: {
  locked: boolean;
  me: string;
  tableId: string;
  cards: Card[];
  catalog: Catalog | null;
  channels: Channels;
  messages: Message[];
  keeper: boolean;
  rolled: (m: Message) => void;
}) {
  const [dialog, open] = useState<"custom" | "check" | null>(null);
  const close = () => open(null);
  const results = messages
    .filter(
      (m) =>
        m.kind === "roll" &&
        m.roll &&
        !m.retractedAt &&
        !m.botPrivate &&
        (keeper || m.visibility !== "keeper"),
    )
    .slice(-20)
    .reverse();
  return (
    <>
      <DiceScreen
        locked={locked}
        hint="当前频道最近 20 条可见掷骰"
        results={results.map((m) => (
          <article key={m.id}>
            <strong>{m.author}</strong> <ChannelLabel of={m} />
            {m.visibility === "keeper" && <span>暗骰 · 仅守密人</span>}
            <RollResult message={m} animate={false} />
          </article>
        ))}
      >
        <button type="button" disabled={!catalog || !cards.length} onClick={() => open("check")}>
          发起检定
        </button>
        <button type="button" onClick={() => open("custom")}>
          自定义骰
        </button>
      </DiceScreen>
      {!locked && dialog === "custom" && (
        <CustomDiceDialog
          mobileUser={me}
          scenarioId={tableId}
          channels={channels}
          close={close}
          saved={rolled}
        />
      )}
      {!locked && dialog === "check" && catalog && (
        <RollDialog
          mobileUser={me}
          characters={cards}
          catalog={catalog}
          scenarioId={tableId}
          channels={channels}
          close={close}
          rolled={(m) => {
            rolled(m);
            close();
          }}
        />
      )}
    </>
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
