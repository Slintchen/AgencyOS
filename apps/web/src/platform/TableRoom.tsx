import { CurrentChapter } from "./CurrentChapter";
import { studioLaunch } from "./versions";
import { Encounter } from "./encounter";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  Dices,
  FileSpreadsheet,
  KeyRound,
  Lock,
  MessageSquare,
  Music2,
  Play,
  Puzzle,
  RefreshCw,
  Send,
  Square,
  Terminal,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import { ApiError, dateTime, isCurrentSession, sessionGeneration } from "../api";
import { useAuth } from "../Auth";
import { hasSupportedSheets, hasUnsupportedSheetFormat } from "../module-ui/registry";
import {
  createOperationId,
  endTable,
  getTable,
  joinTable,
  fetchModules,
  leaveTable,
  listSheets,
  listTableMessages,
  listTableRolls,
  listTableSheets,
  postTableMessage,
  rollFreeDice,
  startTable,
} from "./api";
import { canResumeGenericTable } from "./recent-room";
import { useRememberRoom } from "./useRememberRoom";
import { FocusChat, RoomBar } from "../mobile/RoomBar";
import { useMobileRoom } from "../mobile/roomMode";
import { SessionBreak } from "./SessionBreak";
import { tableClosing } from "./tableClosing";
import { DiceRollCard } from "./DiceRollCard";
import {
  canDisplayRealtimeTableMessage,
  canHostEndGenericTable,
  didTableAccessNarrow,
  genericTableStatusLabels,
  mergeDiceRollsNewestFirst,
  mergeTableMessages,
  rollAsTableMessage,
} from "./helpers";
import { useReportGenericModule } from "./GenericModuleShell";
import { tableFeatures } from "./tableFeatures";
import { usePlatform } from "./PlatformProvider";
import { useGenericTableRealtime, watchTableMusic } from "./realtime";
import { genericMusicSeat } from "./genericMusic";
import { MusicPanel } from "./music/MusicPanel";
import "./music/music.css";
import "./generic-music.css";
import {
  joinCandidates,
  multiclassSeats,
  seatLabel,
  supportsMulticlass,
  tableSeats,
} from "./rule-sets";
import "./rule-sets.css";
import { SheetRenderer } from "./sheets/SheetRenderer";
import { TableNpcSeats } from "./sheets/TableNpcSeats";
import { getTableSettings, runTableCommand, saveTableSettings } from "./troupe/api";
import { ChannelTabs, ChannelTarget, SheetTarget } from "./scene-chat/ChannelPicker";
import { ChannelLabel } from "./scene-chat/ChannelLabel";
import type { ChannelTo } from "./scene-chat/channels";
import { useChannels } from "./scene-chat/useChannels";
import { createFeed, tableLine, type RoomChat } from "./tactical-map/chat";
import { TableCustomSheetsPanel } from "./troupe/TableCustomSheetsPanel";
import { DiceBridgePanel } from "./troupe/DiceBridgePanel";
import { isBotWhisper, privateCommand } from "./dice-bots/direct";
import { isCustomTroupeModule } from "./troupe/types";
import BoardDrawer from "./board/BoardDrawer";
import { tacticalPresentation } from "./tactical-map/presentation";
import {
  endedTableSheetsNotice,
  formatSnapshotNotice,
  mergeAuthoritativeSheetRead,
  mergeSheetSaveResponse,
  seatAtTable,
  type SheetAuthorityState,
  type SheetRefreshOutcome,
} from "./sheets/helpers";
import type {
  DiceRoll,
  DiceVisibility,
  GenericTable,
  Sheet,
  SheetActionResult,
  TableMessage,
} from "./types";

// The rulebook tab (its reader, pdf.js and Markdown rendering) loads only when it is opened.
const TableRulebooks = lazy(() => import("./rulebooks/TableRulebooks"));

export function TableRoom() {
  const { tableId } = useParams();
  const { user, sessionGen } = useAuth();
  // Never reuse private sheet choices or the room password across accounts or tables.
  return <SessionTable key={`${sessionGen}:${user?.id}:${tableId}`} tableId={tableId} />;
}

function SessionTable({ tableId }: { tableId?: string }) {
  const { mobile, toggle } = useMobileRoom();
  const { user, sessionGen, refreshMe } = useAuth();
  const { moduleById, hasCapability } = usePlatform();
  const musicDialog = useRef<HTMLDialogElement>(null);

  const [table, setTable] = useState<GenericTable | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyAction, setBusyAction] = useState("");

  const [selectedTab, setTab] = useState<"chat" | "rolls" | "sheets" | "template" | "rules">(
    "chat",
  );
  const [messages, setMessages] = useState<TableMessage[]>([]);
  const [moreMessages, setMoreMessages] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [rolls, setRolls] = useState<DiceRoll[]>([]);
  const [moreRolls, setMoreRolls] = useState(false);
  const [loadingOlderRolls, setLoadingOlderRolls] = useState(false);

  const [tableSheets, setTableSheets] = useState<Sheet[]>([]);
  const [selectedSheetId, setSelectedSheetId] = useState<string>("");
  const [ownSheets, setOwnSheets] = useState<Sheet[] | null>(null);
  const [joinLoadError, setJoinLoadError] = useState("");

  // Route & access-scope epochs: prevent late responses from a previous table or a wider
  // pre-narrowing access scope (e.g. GM observer -> player) from overwriting current state.
  const activeTableIdRef = useRef<string | undefined>(tableId);
  const epochsRef = useRef({ table: 0, req: 0, history: 0, sheetsReq: 0 });
  const sheetAuthoritiesRef = useRef<Map<string, SheetAuthorityState>>(new Map());
  const prevAccessRef = useRef<GenericTable["access"] | null>(null);
  const prevStatusRef = useRef<GenericTable["status"] | null>(null);
  const userIdRef = useRef<string | undefined>(user?.id);
  userIdRef.current = user?.id;

  // Join inputs (password is never persisted).
  const [joinPassword, setJoinPassword] = useState("");
  const [joinPick, setJoinPick] = useState("");

  // Chat compose with stable operationId per logical send.
  const [chatText, setChatText] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const chatOpRef = useRef<{ key: string; id: string } | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  // The chat opens at its newest message and follows new ones, unless its reader scrolled up.
  const atNewest = useRef(true);

  // Free dice form (never auto-retried).
  const [diceExpr, setDiceExpr] = useState("1d20");
  const [dicePurpose, setDicePurpose] = useState("");
  const [diceVis, setDiceVis] = useState<DiceVisibility>("table");
  const [rolling, setRolling] = useState(false);

  // Custom troupe (dice-chat) per-table default die & slash command UI state.
  const [defaultDie, setDefaultDie] = useState<number>(100);
  const [editingDie, setEditingDie] = useState(false);
  const [dieDraft, setDieDraft] = useState("100");
  const [savingDie, setSavingDie] = useState(false);
  const settingsSeqRef = useRef(0);
  const settingsVersionRef = useRef(-1);
  const saveDieOpRef = useRef(0);
  const [externalDiceTable, setExternalDiceTable] = useState<string | null>(null);
  const [cmdReply, setCmdReply] = useState<string>("");
  const [cmdHelpOpen, setCmdHelpOpen] = useState(false);
  const [sheetRefreshNonce, setSheetRefreshNonce] = useState(0);
  const [templateRefreshNonce, setTemplateRefreshNonce] = useState(0);

  const displayedTable = table && table.id === tableId ? table : null;
  useReportGenericModule(displayedTable?.module);
  useRememberRoom(
    user?.id,
    sessionGen,
    "generic",
    displayedTable?.id,
    canResumeGenericTable(displayedTable),
  );
  const module = moduleById(displayedTable?.module);
  const isCustomTroupe = isCustomTroupeModule(module);
  const hasTactics = !!module?.tables.features?.tacticalMap && module.state === "running";
  const [mapRequest, requestMap] = useState<{
    scope: string;
    owner?: string;
    settings?: boolean;
  }>();
  const mapScope = `${displayedTable?.id}:${user?.id}:${displayedTable?.access.host}:${displayedTable?.access.member}`;
  const { chat: hasChat, rulebooks: hasRulebooks, board: hasBoard } = tableFeatures(module);
  // The map may give each of its scenes a channel of its own. `messages` and `rolls` hold what
  // the chosen view shows; a new `generation` means they are to be fetched again from nothing.
  const channels = useChannels(
    hasChat && tableFeatures(module).sceneChat && displayedTable?.access.viewer
      ? displayedTable.id
      : undefined,
    {
      secrets: !!displayedTable?.access.secrets,
      ended: displayedTable?.status === "ended",
    },
  );
  const { admit, note, query, speakIn, generation } = channels;
  const [feed] = useState(createFeed);
  const channelEpoch = useRef(0);
  const supportsSheets = !!module && hasSupportedSheets(module);
  const tabs = {
    chat: hasChat,
    rolls: hasChat || !!module?.dice.freeRolls,
    sheets: isCustomTroupe || supportsSheets,
    template: isCustomTroupe && !!displayedTable?.access.host,
    rules: hasRulebooks,
  };
  const tab = tabs[selectedTab]
    ? selectedTab
    : (Object.keys(tabs) as (keyof typeof tabs)[]).find((key) => tabs[key]);
  const wideTab = tab === "template" || tab === "rules";
  // The initial refresh may finish before a render with the new table. Read the current
  // module by its actual id instead of relying on the previous room's render closure.
  const chatModule = useRef<string | undefined>(undefined);
  const waitingForModules = useRef(false);
  const lookup = useRef(moduleById);
  lookup.current = moduleById;
  const unsupportedSheetFormat = !!module && hasUnsupportedSheetFormat(module);
  const seats = tableSeats(
    isCustomTroupe ? null : module?.sheets,
    displayedTable?.ruleSet,
    supportsSheets && hasCapability("tables.rule-sets-v1"),
  );
  const seatedKind = supportsSheets ? seats.player : undefined;
  const multiclass = supportsMulticlass(module, hasCapability);
  const { candidates, blocked } =
    displayedTable && seatedKind && ownSheets
      ? multiclassSeats(
          joinCandidates(ownSheets, displayedTable, seatedKind, user?.id),
          displayedTable,
          multiclass,
        )
      : { candidates: [], blocked: [] };
  const joinSheetId = candidates.some((s) => s.id === joinPick) ? joinPick : "";

  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    if (!displayedTable) return map;
    for (const h of displayedTable.hosts) map.set(h.id, h.displayName);
    for (const p of displayedTable.players) map.set(p.id, p.displayName);
    if (user) map.set(user.id, user.displayName);
    return map;
  }, [displayedTable, user]);

  const isCurrentTable = useCallback(
    (gen: number, targetId: string, tEpoch: number) =>
      isCurrentSession(gen) &&
      activeTableIdRef.current === targetId &&
      epochsRef.current.table === tEpoch,
    [],
  );

  const isCurrentHistory = useCallback(
    (gen: number, targetId: string, tEpoch: number, hEpoch: number) =>
      isCurrentTable(gen, targetId, tEpoch) && epochsRef.current.history === hEpoch,
    [isCurrentTable],
  );

  const applyTableState = useCallback((next: GenericTable): { narrowed: boolean } => {
    const narrowed = didTableAccessNarrow(prevAccessRef.current, next.access);
    prevAccessRef.current = next.access;
    const endedNow = next.status === "ended" && prevStatusRef.current !== "ended";
    prevStatusRef.current = next.status;
    chatModule.current = next.module;
    waitingForModules.current = !lookup.current(next.module);
    setTable(next);
    setError("");
    if (!next.access.viewer) {
      epochsRef.current.history++;
      sheetAuthoritiesRef.current.clear();
      setMessages([]);
      setMoreMessages(false);
      setRolls([]);
      setMoreRolls(false);
      setTableSheets([]);
      setSelectedSheetId("");
      return { narrowed: true };
    }
    if (narrowed) {
      // Drop cached history and invalidate any in-flight reads from the wider scope.
      epochsRef.current.history++;
      sheetAuthoritiesRef.current.clear();
      setMessages([]);
      setMoreMessages(false);
      setRolls([]);
      setMoreRolls(false);
      setTableSheets([]);
      setSelectedSheetId("");
      return { narrowed: true };
    }
    if (endedNow) {
      // The live sheets left the table; what it kept of them at the end (for its hosts) is
      // loaded next and stays as it is. A load of the live sheets still in flight is dropped, so
      // its answer cannot show them (editable) under the notice about kept copies.
      epochsRef.current.sheetsReq++;
      sheetAuthoritiesRef.current.clear();
      setTableSheets([]);
      setSelectedSheetId("");
    }
    return { narrowed: false };
  }, []);

  const loadLatestMessages = useCallback(
    async (opts?: {
      replace?: boolean;
      targetId?: string;
      gen?: number;
      tEpoch?: number;
      hEpoch?: number;
    }) => {
      const targetId = opts?.targetId ?? activeTableIdRef.current;
      if (!targetId) return;
      const gen = opts?.gen ?? sessionGeneration();
      const tEpoch = opts?.tEpoch ?? epochsRef.current.table;
      const hEpoch = opts?.hEpoch ?? epochsRef.current.history;
      const cEpoch = channelEpoch.current;
      if (!tableFeatures(lookup.current(chatModule.current)).chat) return;
      if (!isCurrentHistory(gen, targetId, tEpoch, hEpoch) || !prevAccessRef.current?.viewer) {
        return;
      }
      try {
        const page = await listTableMessages(targetId, { limit: 50, ...query() });
        if (!isCurrentHistory(gen, targetId, tEpoch, hEpoch)) return;
        if (cEpoch !== channelEpoch.current) return;
        note(page.items);
        if (opts?.replace) {
          setMessages(mergeTableMessages([], page.items));
          setMoreMessages(page.more);
        } else {
          setMessages((prev) => mergeTableMessages(prev, page.items));
          setMoreMessages((prev) => prev || page.more);
        }
      } catch (e) {
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
          if (isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
            setMessages([]);
            setMoreMessages(false);
          }
        }
      }
    },
    [isCurrentHistory, note, query],
  );

  const loadRolls = useCallback(
    async (opts?: {
      replace?: boolean;
      targetId?: string;
      gen?: number;
      tEpoch?: number;
      hEpoch?: number;
    }) => {
      const targetId = opts?.targetId ?? activeTableIdRef.current;
      if (!targetId) return;
      const gen = opts?.gen ?? sessionGeneration();
      const tEpoch = opts?.tEpoch ?? epochsRef.current.table;
      const hEpoch = opts?.hEpoch ?? epochsRef.current.history;
      const cEpoch = channelEpoch.current;
      if (!tableFeatures(lookup.current(chatModule.current)).chat) return;
      if (!isCurrentHistory(gen, targetId, tEpoch, hEpoch) || !prevAccessRef.current?.viewer) {
        return;
      }
      try {
        const page = await listTableRolls(targetId, { limit: 50, ...query() });
        if (!isCurrentHistory(gen, targetId, tEpoch, hEpoch)) return;
        if (cEpoch !== channelEpoch.current) return;
        note(page.items);
        if (opts?.replace) {
          setRolls(mergeDiceRollsNewestFirst([], page.items));
          setMoreRolls(page.more);
        } else {
          setRolls((prev) => mergeDiceRollsNewestFirst(prev, page.items));
          setMoreRolls((prev) => prev || page.more);
        }
      } catch (e) {
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
          if (isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
            setRolls([]);
            setMoreRolls(false);
          }
        }
      }
    },
    [isCurrentHistory, note, query],
  );

  const loadSeatedSheets = useCallback(
    async (opts?: {
      targetId?: string;
      gen?: number;
      tEpoch?: number;
      hEpoch?: number;
    }): Promise<
      | { status: "ok"; sheets: Sheet[] }
      | { status: "revoked" }
      | { status: "superseded" }
      | { status: "error"; message: string }
    > => {
      const targetId = opts?.targetId ?? activeTableIdRef.current;
      if (!targetId) return { status: "revoked" };
      const gen = opts?.gen ?? sessionGeneration();
      const tEpoch = opts?.tEpoch ?? epochsRef.current.table;
      const hEpoch = opts?.hEpoch ?? epochsRef.current.history;
      // Validate table, access scope, and session BEFORE bumping `sheetsReq` or issuing a request
      // so a late callback from a previous table can never invalidate the current table's in-flight load.
      if (!isCurrentHistory(gen, targetId, tEpoch, hEpoch) || !prevAccessRef.current?.viewer) {
        return { status: "revoked" };
      }
      const seq = ++epochsRef.current.sheetsReq;
      try {
        const list = await listTableSheets(targetId);
        if (!isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
          return { status: "revoked" };
        }
        if (seq !== epochsRef.current.sheetsReq) {
          return { status: "superseded" };
        }
        const map = sheetAuthoritiesRef.current;
        const incomingIds = new Set(list.map((s) => s.id));
        for (const existingId of Array.from(map.keys())) {
          if (!incomingIds.has(existingId)) map.delete(existingId);
        }
        const mergedList = list.map((incoming) => {
          const prev = map.get(incoming.id) ?? { sheet: null, authoritySeq: 0 };
          const merged = mergeAuthoritativeSheetRead(prev, incoming);
          map.set(incoming.id, merged.state);
          return merged.sheet;
        });
        setTableSheets(mergedList);
        return { status: "ok", sheets: mergedList };
      } catch (e) {
        if (!isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
          return { status: "revoked" };
        }
        if (seq !== epochsRef.current.sheetsReq) {
          return { status: "superseded" };
        }
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
          sheetAuthoritiesRef.current.clear();
          setTableSheets([]);
          return { status: "revoked" };
        }
        return { status: "error", message: (e as Error).message };
      }
    },
    [isCurrentHistory],
  );

  const loadTable = useCallback(async (): Promise<{
    table: GenericTable;
    narrowed: boolean;
  } | null> => {
    const targetId = activeTableIdRef.current;
    if (!targetId) return null;
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    const seq = ++epochsRef.current.req;
    try {
      const next = await getTable(targetId);
      if (!isCurrentTable(gen, targetId, tEpoch) || seq !== epochsRef.current.req) return null;
      const { narrowed } = applyTableState(next);
      return { table: next, narrowed };
    } catch (e) {
      if (!isCurrentTable(gen, targetId, tEpoch) || seq !== epochsRef.current.req) return null;
      const err = e as Error;
      setError(err.message);
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
        prevAccessRef.current = null;
        prevStatusRef.current = null;
        epochsRef.current.history++;
        sheetAuthoritiesRef.current.clear();
        setTable(null);
        setMessages([]);
        setMoreMessages(false);
        setRolls([]);
        setMoreRolls(false);
        setTableSheets([]);
        setSelectedSheetId("");
      }
      return null;
    } finally {
      if (isCurrentTable(gen, targetId, tEpoch) && seq === epochsRef.current.req) setLoading(false);
    }
  }, [applyTableState, isCurrentTable]);

  const refreshAll = useCallback(
    async (forceReplace = false, opts?: { manual?: boolean }) => {
      if (opts?.manual) setActionError("");
      const res = await loadTable();
      if (!res || !res.table.access.viewer) return;
      const replace = forceReplace || res.narrowed;
      const targetId = res.table.id;
      const tEpoch = epochsRef.current.table;
      const hEpoch = epochsRef.current.history;
      const [, , sheetsRes] = await Promise.all([
        loadLatestMessages({ replace, targetId, tEpoch, hEpoch }),
        loadRolls({ replace, targetId, tEpoch, hEpoch }),
        res.table.status !== "ended" || res.table.access.host
          ? loadSeatedSheets({ targetId, tEpoch, hEpoch })
          : Promise.resolve(null),
      ]);
      if (opts?.manual) {
        setTemplateRefreshNonce((n) => n + 1);
      }
      if (opts?.manual && sheetsRes && sheetsRes.status === "error") {
        setActionError(`刷新桌上角色卡失败：${sheetsRes.message}`);
      }
    },
    [loadTable, loadLatestMessages, loadRolls, loadSeatedSheets],
  );

  useEffect(() => {
    const epochs = epochsRef.current;
    const sheetAuthorities = sheetAuthoritiesRef.current;
    activeTableIdRef.current = tableId;
    epochs.table++;
    epochs.req++;
    epochs.history++;
    epochs.sheetsReq++;
    sheetAuthorities.clear();
    prevAccessRef.current = null;
    prevStatusRef.current = null;
    chatOpRef.current = null;
    setExternalDiceTable(null);
    atNewest.current = true;
    chatModule.current = undefined;
    setTab("chat");
    setLoading(true);
    setTable(null);
    setError("");
    setActionError("");
    setBusyAction("");
    setSendingChat(false);
    setRolling(false);
    setLoadingHistory(false);
    setLoadingOlderRolls(false);
    setMessages([]);
    setMoreMessages(false);
    setRolls([]);
    setMoreRolls(false);
    setTableSheets([]);
    setSelectedSheetId("");
    setOwnSheets(null);
    setJoinLoadError("");
    setJoinPassword("");
    setJoinPick("");
    setChatText("");
    setDefaultDie(100);
    setEditingDie(false);
    setDieDraft("100");
    setSavingDie(false);
    settingsSeqRef.current++;
    settingsVersionRef.current = -1;
    saveDieOpRef.current++;
    setCmdReply("");
    setCmdHelpOpen(false);
    void refreshAll(true);
    return () => {
      epochs.table++;
      epochs.req++;
      epochs.history++;
      epochs.sheetsReq++;
      sheetAuthorities.clear();
      prevAccessRef.current = null;
      prevStatusRef.current = null;
    };
  }, [tableId, refreshAll]);

  // Another channel, or other scenes to read: nothing already here or on its way may stay.
  const shownGeneration = useRef(generation);
  useEffect(() => {
    if (shownGeneration.current === generation) return;
    shownGeneration.current = generation;
    channelEpoch.current++;
    atNewest.current = true;
    setMessages([]);
    setMoreMessages(false);
    setRolls([]);
    setMoreRolls(false);
    void loadLatestMessages({ replace: true });
    void loadRolls({ replace: true });
  }, [generation, loadLatestMessages, loadRolls]);

  useLayoutEffect(() => {
    const el = streamRef.current;
    if (el && atNewest.current) el.scrollTop = el.scrollHeight;
  }, [messages, tab]);

  // A direct link can load table details before /modules has returned.
  useEffect(() => {
    if (waitingForModules.current && hasChat && displayedTable?.access.viewer) {
      waitingForModules.current = false;
      void loadLatestMessages();
      void loadRolls();
    }
  }, [hasChat, displayedTable?.access.viewer, loadLatestMessages, loadRolls]);

  const applyDefaultDieIfNewer = useCallback(
    (nextDie: number, nextVersion: number | undefined, fallbackSeq?: number): boolean => {
      if (typeof nextVersion === "number") {
        if (nextVersion <= settingsVersionRef.current) return false;
        settingsVersionRef.current = nextVersion;
      } else if (fallbackSeq === undefined || settingsSeqRef.current !== fallbackSeq) {
        return false;
      }
      setDefaultDie(nextDie);
      setDieDraft(String(nextDie));
      setDiceExpr(`1d${nextDie}`);
      return true;
    },
    [],
  );

  // Load per-table default die for custom troupe tables (ordered with saves via settingsVersionRef).
  useEffect(() => {
    if (!isCustomTroupe || !displayedTable?.access.viewer) return;
    const targetId = displayedTable.id;
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    const seq = ++settingsSeqRef.current;
    void getTableSettings(targetId)
      .then((s) => {
        if (!isCurrentTable(gen, targetId, tEpoch)) return;
        applyDefaultDieIfNewer(s.defaultDie, s.version, seq);
      })
      .catch(() => {});
  }, [
    isCustomTroupe,
    displayedTable?.id,
    displayedTable?.access.viewer,
    isCurrentTable,
    applyDefaultDieIfNewer,
  ]);

  // Load user's own sheets of the seated kind when joining a recruiting table.
  useEffect(() => {
    if (
      !displayedTable ||
      displayedTable.status !== "recruiting" ||
      displayedTable.access.host ||
      displayedTable.access.member ||
      !seatedKind
    ) {
      setOwnSheets(null);
      setJoinPick("");
      setJoinLoadError("");
      return;
    }
    let live = true;
    const targetId = displayedTable.id;
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    void listSheets(displayedTable.module)
      .then((list) => {
        if (!live || !isCurrentTable(gen, targetId, tEpoch)) return;
        const { candidates: matching } = multiclassSeats(
          joinCandidates(list, displayedTable, seatedKind, user?.id),
          displayedTable,
          multiclass,
        );
        setOwnSheets(list);
        setJoinLoadError("");
        setJoinPick((prev) =>
          matching.some((s) => s.id === prev)
            ? prev
            : seatedKind.seat === "required"
              ? (matching[0]?.id ?? "")
              : "",
        );
      })
      .catch((e: unknown) => {
        if (!live || !isCurrentTable(gen, targetId, tEpoch)) return;
        setOwnSheets(null);
        setJoinPick("");
        setJoinLoadError(e instanceof Error ? e.message : "读取角色卡失败。");
      });
    return () => {
      live = false;
    };
  }, [displayedTable, seatedKind, isCurrentTable, user?.id, multiclass]);

  useGenericTableRealtime(displayedTable?.access.viewer ? displayedTable.id : undefined, {
    onMessage: (msg) => {
      if (!hasChat || msg.tableId !== activeTableIdRef.current) return;
      if (!canDisplayRealtimeTableMessage(msg, prevAccessRef.current, userIdRef.current)) {
        return;
      }
      const shown = admit([msg], true).length > 0;
      if (displayedTable) feed.tell(tableLine(msg, displayedTable.hosts, userIdRef.current ?? ""));
      if (!shown) return;
      setMessages((prev) => mergeTableMessages(prev, [msg]));
      if (msg.kind === "roll" && msg.roll) {
        setRolls((prev) => mergeDiceRollsNewestFirst(prev, [msg.roll!]));
      }
    },
    onTableChanged: () => {
      void (async () => {
        const res = await loadTable();
        void refreshMe();
        if (!res || !res.table.access.viewer) return;
        const targetId = res.table.id;
        const tEpoch = epochsRef.current.table;
        const hEpoch = epochsRef.current.history;
        if (res.narrowed) {
          await Promise.all([
            loadLatestMessages({ replace: true, targetId, tEpoch, hEpoch }),
            loadRolls({ replace: true, targetId, tEpoch, hEpoch }),
            res.table.status !== "ended" || res.table.access.host
              ? loadSeatedSheets({ targetId, tEpoch, hEpoch })
              : Promise.resolve(),
          ]);
        } else if (res.table.status !== "ended" || res.table.access.host) {
          void loadSeatedSheets({ targetId, tEpoch, hEpoch });
        }
      })();
    },
    onSheetChanged: () => {
      if (displayedTable?.access.viewer && displayedTable.status !== "ended") {
        void loadSeatedSheets();
      }
    },
    onRejoin: () => {
      void refreshAll();
      feed.tell();
    },
    onPoll: () => {
      void refreshAll();
      feed.tell();
    },
  });

  async function handleLoadOlderMessages() {
    const targetId = displayedTable?.id;
    if (!targetId || !messages.length || loadingHistory) return;
    const before = messages[0].id;
    const el = streamRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    const hEpoch = epochsRef.current.history;
    const cEpoch = channelEpoch.current;
    setLoadingHistory(true);
    try {
      const page = await listTableMessages(targetId, { before, limit: 50, ...query() });
      if (!isCurrentHistory(gen, targetId, tEpoch, hEpoch)) return;
      if (cEpoch !== channelEpoch.current) return;
      note(page.items);
      setMessages((prev) => mergeTableMessages(prev, page.items));
      setMoreMessages(page.more);
      requestAnimationFrame(() => {
        if (activeTableIdRef.current === targetId && el) {
          el.scrollTop = prevTop + (el.scrollHeight - prevHeight);
        }
      });
    } catch (e) {
      if (isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
        setActionError((e as Error).message);
      }
    } finally {
      if (isCurrentTable(gen, targetId, tEpoch)) setLoadingHistory(false);
    }
  }

  async function handleLoadOlderRolls() {
    const targetId = displayedTable?.id;
    if (!targetId || !rolls.length || loadingOlderRolls) return;
    const oldest = rolls[rolls.length - 1];
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    const hEpoch = epochsRef.current.history;
    const cEpoch = channelEpoch.current;
    setLoadingOlderRolls(true);
    try {
      const page = await listTableRolls(targetId, { before: oldest.id, limit: 50, ...query() });
      if (!isCurrentHistory(gen, targetId, tEpoch, hEpoch)) return;
      if (cEpoch !== channelEpoch.current) return;
      note(page.items);
      setRolls((prev) => mergeDiceRollsNewestFirst(prev, page.items));
      setMoreRolls(page.more);
    } catch (e) {
      if (isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
        setActionError((e as Error).message);
      }
    } finally {
      if (isCurrentTable(gen, targetId, tEpoch)) setLoadingOlderRolls(false);
    }
  }

  async function handleJoin(e: FormEvent) {
    e.preventDefault();
    const targetId = displayedTable?.id;
    if (!targetId || busyAction || !module || seats.error || !isCurrentSession(sessionGen)) return;
    if (seatedKind?.seat === "required" && !joinSheetId) {
      setActionError("加入本桌必须先选择一张可入座的角色卡。");
      return;
    }
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    setBusyAction("join");
    setActionError("");
    try {
      const next = await joinTable(targetId, {
        password: joinPassword || undefined,
        sheetId: joinSheetId || undefined,
      });
      if (!isCurrentTable(gen, targetId, tEpoch)) return;
      epochsRef.current.req++;
      setJoinPassword("");
      const { narrowed } = applyTableState(next);
      await refreshAll(narrowed);
    } catch (err) {
      if (isCurrentTable(gen, targetId, tEpoch)) {
        setActionError((err as Error).message);
      }
    } finally {
      if (isCurrentTable(gen, targetId, tEpoch)) setBusyAction("");
    }
  }

  async function handleLifecycle(kind: "leave" | "start" | "end") {
    const targetTable = displayedTable;
    if (!targetTable || busyAction) return;
    const targetId = targetTable.id;
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    setBusyAction(kind);
    setActionError("");
    try {
      if (kind === "end") {
        const [{ modules }, current] = await Promise.all([fetchModules(), getTable(targetId)]);
        if (!isCurrentTable(gen, targetId, tEpoch)) return;
        const live = modules.find((m) => m.id === targetTable.module && m.state === "running");
        if (
          !live ||
          current.status !== targetTable.status ||
          !current.access.host ||
          prevStatusRef.current !== targetTable.status ||
          !prevAccessRef.current?.host
        ) {
          setActionError("未能确认本桌状态或保留设置，请刷新后再结束。");
          return;
        }
        if (!window.confirm(tableClosing(current, live, hasCapability("sheets.snapshots-v1"))))
          return;
      }
      const next =
        kind === "leave"
          ? await leaveTable(targetId)
          : kind === "start"
            ? await startTable(targetId)
            : await endTable(targetId);
      if (!isCurrentTable(gen, targetId, tEpoch)) return;
      epochsRef.current.req++;
      const { narrowed } = applyTableState(next);
      if (kind === "end") {
        void refreshMe();
      }
      await refreshAll(narrowed);
    } catch (err) {
      if (isCurrentTable(gen, targetId, tEpoch)) {
        setActionError((err as Error).message);
      }
    } finally {
      if (isCurrentTable(gen, targetId, tEpoch)) setBusyAction("");
    }
  }

  async function handleSaveDefaultDie(e: FormEvent) {
    e.preventDefault();
    const targetId = displayedTable?.id;
    if (!targetId || savingDie) return;
    const n = Number(dieDraft.trim());
    if (!Number.isInteger(n) || n < 1 || n > 1000) {
      setActionError("默认骰面必须是 1 到 1000 之间的整数。");
      return;
    }
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    const seq = ++settingsSeqRef.current;
    const saveOp = ++saveDieOpRef.current;
    setSavingDie(true);
    setActionError("");
    try {
      const saved = await saveTableSettings(targetId, { defaultDie: n });
      if (!isCurrentTable(gen, targetId, tEpoch)) return;
      applyDefaultDieIfNewer(saved.defaultDie, saved.version, seq);
      setEditingDie(false);
    } catch (err) {
      if (isCurrentTable(gen, targetId, tEpoch) && saveDieOpRef.current === saveOp) {
        setActionError((err as Error).message);
      }
    } finally {
      if (isCurrentTable(gen, targetId, tEpoch) && saveDieOpRef.current === saveOp) {
        setSavingDie(false);
      }
    }
  }

  /**
   * Sends what someone typed, here or over the map: a dice command of the troupe, or a message.
   * `reply` answers a command and is for its sender alone. Null when the room was left meanwhile;
   * throws when nothing was sent.
   */
  async function sendLine(
    targetId: string,
    text: string,
    to: ChannelTo,
    operationId: string,
  ): Promise<{ posted?: TableMessage; reply?: string } | null> {
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    const hEpoch = epochsRef.current.history;
    // Dice! slash commands (`/r`, `/ra`, `/rh`, `/rb`, `/rp`, `/sc`, `/st`, `/set`, `/help`)
    // The normal chat box and both map windows use this dispatcher.
    const local = /^[/.\\](?:内置|builtin)\s+(.+)$/isu.exec(text);
    const direct = privateCommand(text);
    if (direct) {
      if (channels.view !== "all") channels.setView("all");
      const posted = await postTableMessage(targetId, {
        text: direct,
        operationId,
        botPrivate: true,
      });
      if (!isCurrentTable(gen, targetId, tEpoch)) return null;
      if (isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
        const shown = admit([posted], true);
        setMessages((prev) => mergeTableMessages(prev, shown));
      }
      return { posted };
    }
    if (local) text = "/" + local[1].replace(/^[/.\\]/, "");
    if (isCustomTroupe && (local || externalDiceTable !== targetId) && /^[/.\\]/.test(text)) {
      const setSeq = /^[/.\\]\s*set\s+\S+/i.test(text) ? ++settingsSeqRef.current : undefined;
      let res;
      try {
        res = await runTableCommand(targetId, text, { ...to, builtin: !!local });
      } catch (error) {
        if (local || !(error instanceof ApiError) || error.code !== "DICE_BRIDGE_ACTIVE")
          throw error;
        if (!isCurrentTable(gen, targetId, tEpoch)) return null;
        setExternalDiceTable(targetId);
        return sendExternal();
      }
      if (!isCurrentTable(gen, targetId, tEpoch)) return null;
      if (res.defaultDieChanged && typeof res.defaultDie === "number") {
        applyDefaultDieIfNewer(res.defaultDie, res.defaultDieVersion, setSeq);
      }
      if (res.sheetUpdated) {
        setSheetRefreshNonce((n) => n + 1);
      }
      if (res.rolls?.length && isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
        const rolled = admit(res.rolls, true);
        setRolls((prev) => mergeDiceRollsNewestFirst(prev, rolled));
      }
      void loadLatestMessages({ targetId, gen, tEpoch, hEpoch });
      return { reply: res.reply };
    }
    return sendExternal();
    async function sendExternal() {
      const posted = await postTableMessage(targetId, { text, operationId, ...to });
      if (!isCurrentTable(gen, targetId, tEpoch)) return null;
      if (isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
        const shown = admit([posted], true);
        setMessages((prev) => mergeTableMessages(prev, shown));
      }
      return { posted };
    }
  }

  async function handleSendChat(e: FormEvent) {
    e.preventDefault();
    const targetId = displayedTable?.id;
    const text = chatText.trimEnd();
    if (!targetId || sendingChat || !text) return;
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    setSendingChat(true);
    setActionError("");
    try {
      const to = isBotWhisper(text) ? {} : speakIn();
      const key = JSON.stringify([targetId, text, to]);
      if (chatOpRef.current?.key !== key) chatOpRef.current = { key, id: createOperationId() };
      // Whoever speaks is back at the newest message.
      atNewest.current = true;
      const sent = await sendLine(targetId, text, to, chatOpRef.current.id);
      if (!sent) return;
      chatOpRef.current = null;
      setChatText("");
      setCmdReply(sent.reply ?? "");
    } catch (err) {
      if (isCurrentTable(gen, targetId, tEpoch)) {
        setActionError((err as Error).message);
      }
    } finally {
      if (isCurrentTable(gen, targetId, tEpoch)) setSendingChat(false);
    }
  }

  async function handleFreeRoll(e: FormEvent) {
    e.preventDefault();
    const targetId = displayedTable?.id;
    if (!targetId || rolling) return;
    const expression = diceExpr.trim();
    if (!expression) return;
    const gen = sessionGeneration();
    const tEpoch = epochsRef.current.table;
    const hEpoch = epochsRef.current.history;
    setRolling(true);
    setActionError("");
    try {
      const to = speakIn();
      const hasD1Term = /(?:^|[+\-*/(\s])(?:\d*)d1(?![0-9])/i.test(expression);
      if (isCustomTroupe && hasD1Term) {
        const purposeText = dicePurpose.trim();
        const res = await runTableCommand(targetId, "/r", {
          builtin: true,
          expression,
          purpose: purposeText || undefined,
          visibility: diceVis,
          ...to,
        });
        if (!isCurrentTable(gen, targetId, tEpoch)) return;
        setDicePurpose("");
        if (isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
          if (res.rolls?.length) {
            const shown = admit(res.rolls, true);
            setRolls((prev) => mergeDiceRollsNewestFirst(prev, shown));
            setMessages((prev) =>
              mergeTableMessages(
                prev,
                shown.map((r) => rollAsTableMessage(targetId, r, user?.displayName ?? null)),
              ),
            );
          }
          if (res.reply) setCmdReply(res.reply);
          void loadLatestMessages({ targetId, gen, tEpoch, hEpoch });
        }
        return;
      }
      const rolled = await rollFreeDice({
        tableId: targetId,
        expression,
        purpose: dicePurpose.trim() || undefined,
        visibility: diceVis,
        ...to,
      });
      if (!isCurrentTable(gen, targetId, tEpoch)) return;
      setDicePurpose("");
      if (isCurrentHistory(gen, targetId, tEpoch, hEpoch)) {
        const shown = admit([rolled], true);
        setRolls((prev) => mergeDiceRollsNewestFirst(prev, shown));
        setMessages((prev) =>
          mergeTableMessages(
            prev,
            shown.map((r) => rollAsTableMessage(targetId, r, user?.displayName ?? null)),
          ),
        );
      }
    } catch (err) {
      if (isCurrentTable(gen, targetId, tEpoch)) {
        setActionError((err as Error).message);
      }
    } finally {
      if (isCurrentTable(gen, targetId, tEpoch)) setRolling(false);
    }
  }

  if (loading && (!table || table.id !== tableId)) {
    return <div className="p-empty">正在接入本桌…</div>;
  }

  if (!table || table.id !== tableId) {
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

  const activeTable = table;
  const focused = mobile && table.access.viewer && (tab === "chat" || tab === "rolls");
  const music = genericMusicSeat(table, module, user?.id, hasCapability);
  const musicButton = music && (
    <button
      type="button"
      className={focused ? undefined : "p-btn small"}
      aria-haspopup="dialog"
      onClick={() => musicDialog.current?.showModal()}
    >
      {!focused && <Music2 size={14} aria-hidden="true" />}
      配乐
    </button>
  );
  const canJoin =
    activeTable.status === "recruiting" && !activeTable.access.host && !activeTable.access.member;
  const canLeave = activeTable.status === "recruiting" && activeTable.access.member;
  const canStart = activeTable.status === "recruiting" && activeTable.access.host;
  const canEnd = canHostEndGenericTable(activeTable);
  const canPost =
    activeTable.status !== "ended" && (activeTable.access.host || activeTable.access.member);
  const canFreeRoll =
    !!module?.dice.freeRolls &&
    activeTable.status === "active" &&
    (activeTable.access.host || activeTable.access.member);
  const isObserver =
    activeTable.access.viewer && !activeTable.access.host && !activeTable.access.member;
  const readOnly = canPost
    ? undefined
    : activeTable.status === "ended"
      ? "本桌已结束，聊天记录为只读。"
      : "当前为旁观只读模式。";
  const mapLine = (m: TableMessage) => tableLine(m, activeTable.hosts, user?.id ?? "");
  const mapChat: RoomChat | undefined = hasChat
    ? {
        channels,
        role: { secrets: activeTable.access.secrets, ended: activeTable.status === "ended" },
        limit: 2000,
        closed: readOnly,
        async load(before) {
          const page = await listTableMessages(activeTable.id, { before, limit: 50 });
          return { lines: page.items.map(mapLine), more: page.more };
        },
        async send(text, to, operationId) {
          const sent = await sendLine(activeTable.id, text, to, operationId);
          return sent && { line: sent.posted && mapLine(sent.posted), reply: sent.reply };
        },
        listen: feed.listen,
      }
    : undefined;

  return (
    <div>
      <div className="p-head">
        <div>
          {!mobile && table.access.viewer && (hasChat || tabs.rolls) && (
            <FocusChat
              open={() => {
                setTab(hasChat ? "chat" : "rolls");
                toggle();
              }}
            />
          )}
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
            {table.ruleSet ? (
              <span className="p-badge accent p-rule-badge">规则 {table.ruleSet}</span>
            ) : seats.error ? (
              <span className="p-badge warn p-rule-badge">规则版本未标明</span>
            ) : null}
            {multiclass && (
              <span className="p-badge">{table.allowMulticlass ? "允许兼职" : "不允许兼职"}</span>
            )}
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
            {isCustomTroupe &&
              table.access.viewer &&
              (editingDie && table.access.host && table.status !== "ended" ? (
                <form className="px-die-inline-form" onSubmit={handleSaveDefaultDie}>
                  <span>D</span>
                  <input
                    type="number"
                    className="p-input"
                    min={1}
                    max={1000}
                    step={1}
                    value={dieDraft}
                    onChange={(e) => setDieDraft(e.target.value)}
                    aria-label="默认骰面"
                  />
                  <button type="submit" className="p-btn primary small" disabled={savingDie}>
                    保存
                  </button>
                  <button
                    type="button"
                    className="p-btn small"
                    onClick={() => {
                      setDieDraft(String(defaultDie));
                      setEditingDie(false);
                    }}
                  >
                    取消
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  className="p-badge px-die-pill"
                  title={
                    table.access.host && table.status !== "ended"
                      ? "点击修改内置掷骰的默认骰面（1–1000）"
                      : "本桌默认骰面"
                  }
                  disabled={!table.access.host || table.status === "ended"}
                  onClick={() => {
                    setDieDraft(String(defaultDie));
                    setEditingDie(true);
                  }}
                >
                  <Dices size={11} />
                  {externalDiceTable === activeTable.id ? "内置骰" : "默认骰"} D{defaultDie}
                </button>
              ))}
          </div>
          {table.summary && <p style={{ marginTop: 4 }}>{table.summary}</p>}
        </div>

        <div className="p-actions">
          <button
            type="button"
            className="p-btn small"
            onClick={() => void refreshAll(false, { manual: true })}
          >
            <RefreshCw size={14} />
            刷新
          </button>
          {!focused && musicButton}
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
          {canStart && hasTactics && (
            <button
              type="button"
              className="p-btn small"
              onClick={() => requestMap({ scope: mapScope, settings: true })}
            >
              {tacticalPresentation(activeTable.module).name}设置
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
          {canEnd && table.status === "active" && user && (
            <SessionBreak
              kind="generic"
              id={table.id}
              title={table.title}
              userId={user.id}
              sessionGen={sessionGen}
              className="p-btn small"
              busy={!!busyAction || sendingChat || rolling || savingDie}
              unsent={!!chatText.trim()}
            />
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
      {/* Closing the dialog or switching chat layouts must not dispose a listening seat. */}
      {music && (
        <dialog ref={musicDialog} className="p-table-music" aria-label="桌内配乐">
          <header>
            <strong>{table.title}</strong>
            <button
              type="button"
              className="p-btn small"
              onClick={() => musicDialog.current?.close()}
            >
              <X size={16} aria-hidden="true" />
              收起配乐
            </button>
          </header>
          <MusicPanel
            {...music}
            netease={hasCapability("tables.music-netease-v1")}
            tableName={table.title}
            sessionGen={sessionGen}
            channel={watchTableMusic}
          />
        </dialog>
      )}
      {table.status === "active" &&
        (table.access.host || table.access.member) &&
        module?.state === "running" &&
        module.capabilities.includes(`${table.module}.encounter-v1`) && (
          <Encounter
            key={`${sessionGen}:${table.id}:${table.access.host}`}
            tableId={table.id}
            moduleId={table.module}
            capabilities={module.capabilities}
            host={table.access.host}
            edition={table.ruleSet ?? ""}
          />
        )}
      {module && seats.error && (canJoin || (table.access.host && table.status !== "ended")) && (
        <div className="p-alert warn" role="alert">
          {seats.error}
        </div>
      )}
      {table.hasScenario &&
        (table.access.host || (table.access.member && table.status !== "recruiting")) && (
          <CurrentChapter
            key={`${sessionGen}:${table.id}:${table.access.host}:${table.status}`}
            tableId={table.id}
            host={table.access.host}
            status={table.status}
            openMap={
              canStart &&
              hasTactics &&
              hasCapability("tables.tactical-events-v1") &&
              hasCapability("tables.tactical-setup-v1") &&
              hasCapability("tables.scenario-resources-v1") &&
              studioLaunch(module, hasCapability) === "generic"
                ? () => requestMap({ scope: mapScope })
                : undefined
            }
          />
        )}
      {unsupportedSheetFormat && (
        <div className="p-alert warn">
          该模块声明了卡面格式 {module?.sheets?.format}，当前客户端仅支持格式
          1；其他已启用的桌内工具仍可使用。
        </div>
      )}

      {canJoin && module && !seats.error && (
        <section className="p-card" style={{ marginBottom: 18 }}>
          <div className="p-card-head">
            <h3>加入本桌</h3>
          </div>
          {joinLoadError && (
            <div className="p-alert error" role="alert">
              读取角色卡失败：{joinLoadError} 请刷新重试。
            </div>
          )}
          {seatedKind?.ruleSet && (
            <p role="status">
              本桌只接受 {seatedKind.ruleSet} 规则的角色卡。
              {ownSheets &&
                !candidates.length &&
                !blocked.length &&
                "你还没有可以入座的同版角色卡。"}
            </p>
          )}
          {blocked.length > 0 && (
            <div className="p-alert warn" role="status">
              本桌不允许兼职，你有 {blocked.length} 张兼职角色卡不能入座。请选择单职业角色卡。
            </div>
          )}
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
              <div
                className="p-field"
                style={{ marginBottom: 0, minWidth: "min(240px, 100%)", maxWidth: "100%" }}
              >
                <label htmlFor="join-table-sheet">
                  携卡入座（{seatedKind.seat === "required" ? "必选" : "可选"}）
                </label>
                <select
                  id="join-table-sheet"
                  className="p-select"
                  value={joinSheetId}
                  onChange={(e) => setJoinPick(e.target.value)}
                  required={seatedKind.seat === "required"}
                  disabled={!!busyAction || !candidates.length}
                >
                  {seatedKind.seat === "optional" && <option value="">不带卡加入</option>}
                  {seatedKind.seat === "required" && !candidates.length && (
                    <option value="">
                      {joinLoadError
                        ? "读取失败"
                        : ownSheets
                          ? "暂无可用角色卡"
                          : "正在读取角色卡…"}
                    </option>
                  )}
                  {candidates.map((s) => (
                    <option key={s.id} value={s.id}>
                      {seatLabel(s, multiclass)}
                      {seatedKind.ruleSet && ` · ${seatedKind.ruleSet}`}
                    </option>
                  ))}
                  {blocked.map((s) => (
                    <option key={s.id} value={s.id} disabled>
                      {seatLabel(s, multiclass)} · 不能入座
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
            {seatedKind && ownSheets && !candidates.length && (
              <Link
                className="p-btn small"
                to={`/workspace/modules/${encodeURIComponent(table.module)}/sheets${seatedKind.ruleSet ? `?ruleSet=${encodeURIComponent(seatedKind.ruleSet)}` : ""}`}
              >
                <FileSpreadsheet size={14} />
                先去创建角色卡
              </Link>
            )}
          </form>
        </section>
      )}

      <div
        className="p-table-layout"
        style={wideTab ? { gridTemplateColumns: "minmax(0, 1fr)" } : undefined}
      >
        <div className={focused ? "m2-room m2-generic" : undefined}>
          {focused && (
            <>
              <RoomBar
                title={table.title}
                detail={`${module?.name ?? "通用桌"} · ${isObserver ? "旁观只读" : table.status === "ended" ? "已结束" : table.status === "recruiting" ? "招募中" : "进行中"}`}
                close={toggle}
              >
                {musicButton}
                {hasChat && (
                  <button type="button" onClick={() => setTab(tab === "chat" ? "rolls" : "chat")}>
                    {tab === "chat" ? "骰子" : "聊天"}
                  </button>
                )}
              </RoomBar>
              {(actionError || error) && (
                <div role="alert" className="p-alert error">
                  {actionError || error}
                </div>
              )}
            </>
          )}
          {!table.access.viewer ? (
            <div className="p-empty">
              <h3>加入后可查看桌内内容</h3>
              <p>只有本桌主持人、入座玩家及旁观的平台 GM 可以查看桌内记录。</p>
            </div>
          ) : (
            <>
              {!tab && module && (hasBoard || !music) && (
                <div className="p-empty">
                  {hasBoard ? "点击右侧「线索板」开始协作。" : "本桌没有启用桌内工具。"}
                </div>
              )}
              {tab && !focused && (
                <div className="p-tabs" role="tablist">
                  {tabs.chat && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === "chat"}
                      className={`p-tab ${tab === "chat" ? "active" : ""}`}
                      onClick={() => setTab("chat")}
                    >
                      <MessageSquare
                        size={14}
                        style={{ verticalAlign: "middle", marginRight: 5 }}
                      />
                      桌内聊天 ({messages.length})
                    </button>
                  )}
                  {tabs.rolls && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === "rolls"}
                      className={`p-tab ${tab === "rolls" ? "active" : ""}`}
                      onClick={() => setTab("rolls")}
                    >
                      <Dices size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
                      {hasChat ? `掷骰记录 (${rolls.length})` : "自由骰"}
                    </button>
                  )}
                  {tabs.sheets && (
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
                      {isCustomTroupe ? "桌上角色卡" : `桌上角色卡 (${tableSheets.length})`}
                    </button>
                  )}
                  {tabs.template && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === "template"}
                      className={`p-tab ${tab === "template" ? "active" : ""}`}
                      onClick={() => setTab("template")}
                    >
                      <Puzzle size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
                      本桌卡面样板
                    </button>
                  )}
                  {tabs.rules && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === "rules"}
                      className={`p-tab ${tab === "rules" ? "active" : ""}`}
                      onClick={() => setTab("rules")}
                    >
                      <BookOpen size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
                      规则书
                    </button>
                  )}
                </div>
              )}

              {(tab === "chat" || tab === "rolls") && hasChat && (
                <ChannelTabs channels={channels} />
              )}
              {tab === "sheets" && canPost && <SheetTarget channels={channels} />}
              {tab === "chat" && hasChat && (
                <div className="p-chat-box">
                  {module?.capabilities.includes(`${module.id}.dice-bridge-v1`) &&
                    canPost &&
                    user && (
                      <DiceBridgePanel
                        onSelection={setExternalDiceTable}
                        key={`${activeTable.id}:${user.id}:${activeTable.access.host}`}
                        tableId={activeTable.id}
                        manage={activeTable.access.host}
                      />
                    )}
                  <div
                    className="p-chat-stream"
                    data-m2-feed=""
                    ref={streamRef}
                    onScroll={({ currentTarget: el }) => {
                      atNewest.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                    }}
                  >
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
                              <b>
                                {m.botPrivate
                                  ? m.kind === "system"
                                    ? "骰娘私回 · 仅自己"
                                    : "私聊骰娘 · 仅自己"
                                  : m.kind === "system"
                                    ? "系统 / 模块"
                                    : m.authorName || "成员"}
                              </b>
                              {!m.botPrivate && <ChannelLabel of={m} />}
                              <span style={{ marginLeft: "auto" }}>{dateTime(m.createdAt)}</span>
                            </div>
                            <div className="p-msg-body">{m.text}</div>
                          </div>
                        );
                      })
                    )}
                  </div>
                  {isCustomTroupe && cmdReply && (
                    <div className="px-cmd-reply">
                      <pre>{cmdReply}</pre>
                      <button
                        type="button"
                        className="px-mini-btn"
                        aria-label="关闭指令提示"
                        onClick={() => setCmdReply("")}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )}
                  {isCustomTroupe && cmdHelpOpen && canPost && (
                    <div className="px-cmd-help-bar">
                      <span className="px-cmd-help-title">
                        快捷指令（点击填入，支持溯洄骰 / 格式）：
                      </span>
                      {[
                        ...(externalDiceTable === activeTable.id
                          ? [
                              { label: "私聊骰娘", cmd: "/bot .r d100" },
                              { label: "内置掷骰", cmd: "/内置 r d100" },
                            ]
                          : []),
                        {
                          label:
                            externalDiceTable === activeTable.id
                              ? "/r 骰娘"
                              : `/r (D${defaultDie})`,
                          cmd: "/r",
                        },
                        { label: "/r 2d6+3", cmd: "/r 2d6+3" },
                        { label: "/r 3d6k2", cmd: "/r 3d6k2" },
                        { label: "/ra 60", cmd: "/ra 60" },
                        { label: "/rh 暗骰", cmd: `/rh 1d${defaultDie}` },
                        { label: "/rb 奖励判定", cmd: "/rb 60" },
                        { label: "/rp 惩罚判定", cmd: "/rp 60" },
                        { label: "/sc 理智", cmd: "/sc 0/1d6" },
                        { label: "/st 属性", cmd: "/st show" },
                        { label: "/help 全部", cmd: "/help" },
                      ].map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          className="px-mini-btn"
                          onClick={() => setChatText(item.cmd)}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {canPost ? (
                    <form className="p-chat-compose" onSubmit={handleSendChat}>
                      {isBotWhisper(chatText) ? (
                        <strong>仅发给骰娘</strong>
                      ) : (
                        <ChannelTarget channels={channels} />
                      )}
                      {isCustomTroupe && (
                        <button
                          type="button"
                          className={`p-btn small ${cmdHelpOpen ? "primary" : ""}`}
                          title="展开/收起溯洄骰 / 指令快捷栏"
                          onClick={() => setCmdHelpOpen((v) => !v)}
                        >
                          <Terminal size={14} />/ 指令
                        </button>
                      )}
                      <input
                        className="p-input"
                        aria-label="桌内消息"
                        enterKeyHint="send"
                        value={chatText}
                        onChange={(e) => setChatText(e.target.value)}
                        maxLength={2000}
                        placeholder={
                          externalDiceTable === activeTable.id
                            ? "/r 发到所选频道 · /内置 r d6 · /bot .r d6 私聊骰娘"
                            : isCustomTroupe
                              ? `输入消息，或使用 /r、/ra、/rh、/rb、/rp、/sc、/st、/set、/help（默认 D${defaultDie}）…`
                              : "输入消息…"
                        }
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
                      {readOnly}
                    </div>
                  )}
                </div>
              )}

              {tab === "rolls" && (
                <div
                  className="m2-rolls"
                  style={{ display: "flex", flexDirection: "column", gap: 12 }}
                >
                  {canFreeRoll && (
                    <form className="p-card" onSubmit={handleFreeRoll}>
                      <div className="p-card-head">
                        <h3>自由骰</h3>
                        <span className="p-badge">平台只返回骰面与总和</span>
                      </div>
                      {focused && (
                        <div className="m2-faces" aria-label="快捷骰式">
                          {[4, 6, 8, 10, 12, 20, 100].map((n) => (
                            <button
                              type="button"
                              key={n}
                              className="p-btn small"
                              aria-pressed={diceExpr === `1d${n}`}
                              onClick={() => setDiceExpr(`1d${n}`)}
                            >
                              D{n}
                            </button>
                          ))}
                        </div>
                      )}
                      <div
                        className="m2-expression"
                        style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 10 }}
                      >
                        <input
                          className="p-input"
                          aria-label="骰式"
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
                          aria-label="骰子可见范围"
                          value={diceVis}
                          onChange={(e) => setDiceVis(e.target.value as DiceVisibility)}
                        >
                          <option value="table">
                            {channels.choosing ? "频道内可见" : "全桌可见"}
                          </option>
                          <option value="hosts">仅主持人可见</option>
                          <option value="private">仅本人可见</option>
                        </select>
                      </div>
                      <div className="p-actions" style={{ justifyContent: "flex-end" }}>
                        <ChannelTarget channels={channels} />
                        <button type="submit" className="p-btn primary small" disabled={rolling}>
                          <Dices size={14} />
                          {rolling ? "掷骰中…" : "掷骰"}
                        </button>
                      </div>
                    </form>
                  )}
                  {!rolls.length ? (
                    <div className="p-empty">
                      {hasChat
                        ? "暂无可见的掷骰记录。"
                        : "未启用桌内记录，仅显示本次打开页面后的骰点。"}
                    </div>
                  ) : (
                    rolls.map((r) => (
                      <DiceRollCard
                        key={r.id}
                        roll={r}
                        actorLabel={nameById.get(r.actorId) ?? r.actorId.slice(0, 8)}
                      />
                    ))
                  )}
                  {hasChat && moreRolls && (
                    <button
                      type="button"
                      className="p-btn small"
                      disabled={loadingOlderRolls}
                      onClick={() => void handleLoadOlderRolls()}
                    >
                      {loadingOlderRolls ? "正在加载…" : "加载更早骰记录"}
                    </button>
                  )}
                </div>
              )}

              {isCustomTroupe &&
                (() => {
                  const boundTableId = activeTable.id;
                  const boundGen = sessionGeneration();
                  const boundTableEpoch = epochsRef.current.table;
                  const boundHistoryEpoch = epochsRef.current.history;
                  const panelVisible = tab === "sheets" || tab === "template";
                  return (
                    <div style={{ display: panelVisible ? "block" : "none" }}>
                      <TableCustomSheetsPanel
                        key={boundTableId}
                        table={activeTable}
                        mode={tab === "template" ? "template" : "sheets"}
                        onBindPawn={
                          hasTactics ? (owner) => requestMap({ scope: mapScope, owner }) : undefined
                        }
                        visible={panelVisible}
                        defaultDie={defaultDie}
                        refreshNonce={sheetRefreshNonce}
                        templateRefreshNonce={templateRefreshNonce}
                        onSwitchToTemplateTab={() => setTab("template")}
                        speakIn={speakIn}
                        onRollResult={(roll) => {
                          if (
                            !isCurrentHistory(
                              boundGen,
                              boundTableId,
                              boundTableEpoch,
                              boundHistoryEpoch,
                            )
                          ) {
                            return;
                          }
                          const shown = admit([roll], true);
                          setRolls((prev) => mergeDiceRollsNewestFirst(prev, shown));
                          void loadLatestMessages({
                            targetId: boundTableId,
                            gen: boundGen,
                            tEpoch: boundTableEpoch,
                            hEpoch: boundHistoryEpoch,
                          });
                        }}
                      />
                    </div>
                  );
                })()}

              {!isCustomTroupe && supportsSheets && module?.sheets && (
                <div
                  style={{
                    display: tab === "sheets" ? "flex" : "none",
                    flexDirection: "column",
                    gap: 12,
                  }}
                >
                  {table.status !== "ended" && (
                    <TableNpcSeats
                      key={`${table.ruleSet}:${table.access.host}`}
                      table={table}
                      multiclass={multiclass}
                      template={{ ...module.sheets, kinds: seats.kinds }}
                      sheetNames={new Map(tableSheets.map((s) => [s.id, s.name]))}
                      onChanged={() => void refreshAll()}
                    />
                  )}
                  {table.status === "ended" && !tableSheets.length ? (
                    <div className="p-empty">{endedTableSheetsNotice(table)}</div>
                  ) : !tableSheets.length ? (
                    <div className="p-empty">当前没有入座的角色卡。</div>
                  ) : (
                    <>
                      {table.status === "ended" && (
                        <div className="p-alert info">
                          本桌已结束：以下是结束时桌上每张角色卡留下的只读副本，只有结束时的主持人能看到。
                        </div>
                      )}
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
                              {s.name}（{s.owner.displayName}
                              {seatAtTable(table, s.id) === "npc" ? " · NPC" : ""}）
                            </button>
                          );
                        })}
                      </div>
                      {(() => {
                        const activeSheet =
                          tableSheets.find((s) => s.id === selectedSheetId) ?? tableSheets[0];
                        const boundTableId = activeTable.id;
                        const boundGen = sessionGeneration();
                        const boundTableEpoch = epochsRef.current.table;
                        const boundHistoryEpoch = epochsRef.current.history;
                        return (
                          <>
                            {formatSnapshotNotice(activeSheet, (iso) => dateTime(iso)) && (
                              <div className="p-alert info">
                                {formatSnapshotNotice(activeSheet, (iso) => dateTime(iso))}
                              </div>
                            )}
                            <SheetRenderer
                              key={activeSheet.id}
                              sheet={activeSheet}
                              template={module.sheets}
                              fixedTableId={boundTableId}
                              speakIn={speakIn}
                              getAuthoritySeq={() =>
                                sheetAuthoritiesRef.current.get(activeSheet.id)?.authoritySeq ?? 0
                              }
                              onRefreshSheet={async (): Promise<SheetRefreshOutcome> => {
                                if (
                                  !isCurrentHistory(
                                    boundGen,
                                    boundTableId,
                                    boundTableEpoch,
                                    boundHistoryEpoch,
                                  )
                                ) {
                                  return { status: "revoked" };
                                }
                                const res = await loadSeatedSheets({
                                  targetId: boundTableId,
                                  gen: boundGen,
                                  tEpoch: boundTableEpoch,
                                  hEpoch: boundHistoryEpoch,
                                });
                                if (res.status !== "ok") return res;
                                const found = res.sheets.find((s) => s.id === activeSheet.id);
                                return found
                                  ? { status: "ok", sheet: found }
                                  : { status: "revoked" };
                              }}
                              onSheetUpdated={(next, meta) => {
                                if (
                                  !isCurrentHistory(
                                    boundGen,
                                    boundTableId,
                                    boundTableEpoch,
                                    boundHistoryEpoch,
                                  )
                                ) {
                                  return null;
                                }
                                const prevAuth = sheetAuthoritiesRef.current.get(next.id);
                                if (!prevAuth) return null;
                                const startSeq =
                                  meta?.source === "save" && meta.startAuthoritySeq !== undefined
                                    ? meta.startAuthoritySeq
                                    : -1;
                                const merged = mergeSheetSaveResponse(prevAuth, next, startSeq);
                                sheetAuthoritiesRef.current.set(next.id, merged.state);
                                setTableSheets((prev) =>
                                  prev.map((s) => (s.id === next.id ? merged.sheet : s)),
                                );
                                return { sheet: merged.sheet, needsRefetch: merged.needsRefetch };
                              }}
                              onActionResult={(result: SheetActionResult) => {
                                if (
                                  !isCurrentHistory(
                                    boundGen,
                                    boundTableId,
                                    boundTableEpoch,
                                    boundHistoryEpoch,
                                  )
                                )
                                  return;
                                const rolled = admit(result.rolls, true);
                                const said = admit(result.messages, true);
                                const rollMsgs = rolled.map((r) =>
                                  rollAsTableMessage(
                                    boundTableId,
                                    r,
                                    nameById.get(r.actorId) ?? null,
                                  ),
                                );
                                setMessages((prev) =>
                                  mergeTableMessages(prev, [...rollMsgs, ...said]),
                                );
                                if (rolled.length) {
                                  setRolls((prev) => mergeDiceRollsNewestFirst(prev, rolled));
                                }
                              }}
                              onUncertainAction={() => {
                                if (
                                  !isCurrentHistory(
                                    boundGen,
                                    boundTableId,
                                    boundTableEpoch,
                                    boundHistoryEpoch,
                                  )
                                ) {
                                  return;
                                }
                                void loadLatestMessages({
                                  targetId: boundTableId,
                                  gen: boundGen,
                                  tEpoch: boundTableEpoch,
                                  hEpoch: boundHistoryEpoch,
                                });
                                void loadRolls({
                                  targetId: boundTableId,
                                  gen: boundGen,
                                  tEpoch: boundTableEpoch,
                                  hEpoch: boundHistoryEpoch,
                                });
                                void loadSeatedSheets({
                                  targetId: boundTableId,
                                  gen: boundGen,
                                  tEpoch: boundTableEpoch,
                                  hEpoch: boundHistoryEpoch,
                                });
                              }}
                            />
                          </>
                        );
                      })()}
                    </>
                  )}
                </div>
              )}
              {tab === "rules" && hasRulebooks && (
                <Suspense fallback={<div className="p-empty">正在载入规则书…</div>}>
                  <TableRulebooks
                    key={activeTable.id}
                    tableId={activeTable.id}
                    isHost={activeTable.access.host}
                    ended={activeTable.status === "ended"}
                    kept={!!module?.tables?.rulebooksKept}
                  />
                </Suspense>
              )}
            </>
          )}
        </div>

        {!wideTab && (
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
        )}
      </div>
      {/* Those who may read the table: its hosts, players and spectating platform GMs. */}
      {(hasBoard || hasTactics) && user && activeTable.access.viewer && (
        <BoardDrawer
          board={hasBoard}
          tactics={hasTactics && (activeTable.access.host || activeTable.access.member)}
          request={mapRequest?.scope === mapScope ? mapRequest : undefined}
          table={activeTable}
          key={mapScope}
          tableId={activeTable.id}
          me={user.id}
          host={activeTable.access.host}
          member={activeTable.access.member}
          ended={activeTable.status === "ended"}
          chat={mapChat}
          names={
            new Map(
              [...activeTable.hosts, ...activeTable.players].map((p) => [p.id, p.displayName]),
            )
          }
        />
      )}
    </div>
  );
}
