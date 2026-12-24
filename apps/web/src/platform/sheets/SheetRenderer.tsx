import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { AlertTriangle, Play, RotateCcw, Save, X } from "lucide-react";
import { ApiError, isCurrentSession, sessionGeneration } from "../../api";
import { SUPPORTED_SHEET_FORMAT } from "../../module-ui/registry";
import { getSheet, patchSheet, runSheetAction } from "../api";
import { DiceRollCard } from "../DiceRollCard";
import type { ChannelTo } from "../scene-chat/channels";
import type { Sheet, SheetAction, SheetActionResult, SheetField, SheetTemplate } from "../types";
import {
  buildActionParams,
  buildSheetPatch,
  defaultForField,
  endSheetAction,
  formatActionPostRefreshWarning,
  formatUncertainActionNotice,
  formatValuePreview,
  getInFlightSheetAction,
  getSheetActionNotice,
  isSheetActionAvailable,
  isSheetSnapshot,
  kindFields,
  pickLabel,
  reconcileIncomingSheet,
  reconcileSavedSheetWithDraft,
  resolveLateSaveResponse,
  setSheetActionNotice,
  subscribeSheetActionLock,
  tryBeginSheetAction,
  type SheetRefreshOutcome,
} from "./helpers";
import { SheetFieldControl } from "./SheetFieldControl";
import { SheetNavigation, visibleSheetGroups } from "./SheetNavigation";
import { PaperCard } from "./paper";
import "./navigation.css";
import "./paper/paper.css";

export type SheetCommitResult = { sheet: Sheet; needsRefetch: boolean } | null;

export function SheetRenderer({
  sheet,
  template,
  paperCard = false,
  onWorkshop,
  fixedTableId,
  onSheetUpdated,
  getAuthoritySeq,
  onRefreshSheet,
  onActionResult,
  onUncertainAction,
  onDirtyChange,
  speakIn,
  onTableChange,
}: {
  sheet: Sheet;
  template: SheetTemplate;
  /** Opted into by the standalone sheet page only, never the table's quick controls. */
  paperCard?: boolean;
  onWorkshop?: (sheet: Sheet) => void;
  /** When embedded inside a table room, bind actions to this table id. */
  fixedTableId?: string;
  onSheetUpdated: (
    next: Sheet,
    meta?: { source: "save" | "adopt"; startAuthoritySeq?: number },
  ) => SheetCommitResult | void;
  /** Reads the host page's synchronous authority sequence so in-flight saves detect concurrent reads. */
  getAuthoritySeq?: () => number;
  /**
   * Optional order-checked sheet loader from the host page so conflict / post-action reads
   * share the same response sequence, permission merging, and access-revocation handling.
   */
  onRefreshSheet?: () => Promise<SheetRefreshOutcome>;
  onActionResult?: (result: SheetActionResult) => void;
  onUncertainAction?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  /** The scene channel an action speaks in; throws while none is chosen. */
  speakIn?: () => ChannelTo;
  /** Told which table the actions are for, when it is chosen here. */
  onTableChange?: (tableId: string) => void;
}) {
  // Committed server snapshot paired with the current draft. Auto-refreshes with the same
  // version never overwrite unsaved edits; newer versions while dirty surface `conflictSheet`.
  const [baseSheet, setBaseSheet] = useState<Sheet>(sheet);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(sheet.name);
  const [draftValues, setDraftValues] = useState<Record<string, unknown>>(() =>
    structuredClone(sheet.values),
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    kind: "ok" | "error" | "warn";
    text: string;
  } | null>(() => getSheetActionNotice(sheet.id, sessionGeneration()));
  // Version conflict state: preserves local draft while showing latest server version.
  const [conflictSheet, setConflictSheet] = useState<Sheet | null>(null);

  const baseSheetRef = useRef(baseSheet);
  baseSheetRef.current = baseSheet;
  const draftRef = useRef({ name: draftName, values: draftValues });
  draftRef.current = { name: draftName, values: draftValues };
  const savingRef = useRef(false);
  const runningActionRef = useRef(false);
  const pendingActionRef = useRef(false);
  const navId = useId();
  const modalRef = useRef<HTMLElement | null>(null);
  const pendingFocusReturnRef = useRef<HTMLElement | null>(null);
  // Tracks ONLY explicit user edits from form `onChange` handlers (never programmatic syncs),
  // so whitespace trimming or confirmation refetches never misclassify synced text as new drafts.
  const userEditRef = useRef<{
    counter: number;
    nameSeq: number;
    fieldSeq: Map<string, number>;
  }>({ counter: 0, nameSeq: 0, fieldSeq: new Map() });
  // Monotonic counter bumped whenever a newer external `sheet` snapshot is reconciled,
  // plus mounted flag so an unmounted editor never emits late callbacks.
  const lifecycleRef = useRef({ snapshotSeq: 0, mounted: true });

  useEffect(() => {
    const lifecycle = lifecycleRef.current;
    lifecycle.mounted = true;
    return () => {
      lifecycle.mounted = false;
    };
  }, []);

  // Selected table for running actions when on standalone sheet page.
  const [selectedTableId, setSelectedTableId] = useState<string>(
    fixedTableId ?? sheet.tables[0]?.id ?? "",
  );
  const activeTableId = fixedTableId ?? selectedTableId;

  // Action modal & execution state (never auto-retried; bound to the table open when clicked).
  const [pendingAction, setPendingAction] = useState<{
    action: SheetAction;
    tableId: string;
    tableTitle: string;
    rowId?: string;
    params: Record<string, unknown>;
    errors: Record<string, string>;
    submitError?: string;
  } | null>(null);
  pendingActionRef.current = !!pendingAction;
  const [runningAction, setRunningAction] = useState<string | null>(() =>
    getInFlightSheetAction(sheet.id, sessionGeneration()),
  );
  runningActionRef.current = !!runningAction;
  const [lastResult, setLastResult] = useState<SheetActionResult | null>(null);

  // Sync action execution lock & persisted outcome notices from the session-scoped registry so
  // switching tabs, switching seated sheets, or navigating away & back preserves both the lock
  // and any uncertain-outcome / error warning.
  useEffect(() => {
    const sheetId = baseSheet.id;
    const syncLock = () => {
      const gen = sessionGeneration();
      const active = getInFlightSheetAction(sheetId, gen);
      runningActionRef.current = !!active;
      setRunningAction(active);
      const notice = getSheetActionNotice(sheetId, gen);
      if (notice) {
        setStatusMsg(notice);
      }
    };
    syncLock();
    return subscribeSheetActionLock(sheetId, syncLock);
  }, [baseSheet.id]);

  const busy = saving || !!runningAction;
  const fieldsLocked = busy || !!pendingAction;

  // Trap keyboard focus inside the action-parameter modal while it is open.
  const hasPendingAction = !!pendingAction;
  useEffect(() => {
    if (!hasPendingAction) return;
    pendingFocusReturnRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const modal = modalRef.current;
    const focusFirst = () => {
      if (!modal) return;
      const first = modal.querySelector<HTMLElement>(
        'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      (first ?? modal).focus();
    };
    focusFirst();
    const onFocusIn = (ev: FocusEvent) => {
      if (!modal || !ev.target) return;
      if (!modal.contains(ev.target as Node)) {
        focusFirst();
      }
    };
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [hasPendingAction]);

  // Restore keyboard focus to the triggering control once both the modal AND any post-action
  // refresh lock have cleared — unless the user already focused another interactive control.
  useEffect(() => {
    if (fieldsLocked) return;
    const target = pendingFocusReturnRef.current;
    if (!target) return;
    pendingFocusReturnRef.current = null;
    const active = document.activeElement;
    const focusUnassigned =
      !active || active === document.body || active === document.documentElement;
    const targetDisabled = "disabled" in target && Boolean((target as HTMLButtonElement).disabled);
    if (focusUnassigned && target.isConnected && !targetDisabled && !target.closest("[inert]")) {
      target.focus();
    }
  }, [fieldsLocked]);

  const kind = useMemo(
    () => template.kinds.find((k) => k.id === baseSheet.kind) ?? null,
    [template.kinds, baseSheet.kind],
  );

  function pruneFieldErrors(nextBase: Sheet) {
    const editable = new Set(nextBase.editable);
    setFieldErrors((prev) => {
      const next: Record<string, string> = {};
      for (const [key, msg] of Object.entries(prev)) {
        if (
          key === "__name"
            ? nextBase.access.owner
            : editable.has(key) && Object.hasOwn(nextBase.values, key)
        ) {
          next[key] = msg;
        }
      }
      return next;
    });
  }

  // Reconcile incoming `sheet` snapshots: apply latest visibility & edit rights immediately,
  // prune drafts for lost/read-only fields, preserve remaining editable drafts, and flag conflicts.
  useEffect(() => {
    const currentBase = baseSheetRef.current;
    if (sheet === currentBase) return;
    const baseKind = template.kinds.find((k) => k.id === currentBase.kind) ?? null;
    const decision = reconcileIncomingSheet(
      currentBase,
      sheet,
      baseKind,
      draftRef.current.name,
      draftRef.current.values,
      template.language,
    );
    if (decision.action === "ignore") return;
    lifecycleRef.current.snapshotSeq++;
    if (decision.action === "reset") {
      setBaseSheet(decision.base);
      setDraftName(decision.base.name);
      setDraftValues(structuredClone(decision.base.values));
      setFieldErrors({});
      setConflictSheet(null);
      if (currentBase.id !== decision.base.id) {
        savingRef.current = false;
        pendingFocusReturnRef.current = null;
        userEditRef.current.nameSeq = 0;
        userEditRef.current.fieldSeq.clear();
        setSaving(false);
        setStatusMsg(getSheetActionNotice(decision.base.id, sessionGeneration()));
        setLastResult(null);
        setPendingAction(null);
      }
      return;
    }
    if (decision.action === "preserve-draft") {
      setBaseSheet(decision.base);
      setDraftName(decision.draftName);
      setDraftValues(decision.draftValues);
      pruneFieldErrors(decision.base);
      return;
    }
    // Newer server version arrived while user holds still-editable local drafts: apply latest
    // permissions/visibility immediately, keep only editable drafts, and show conflict panel.
    setBaseSheet(decision.base);
    setDraftName(decision.draftName);
    setDraftValues(decision.draftValues);
    pruneFieldErrors(decision.base);
    setConflictSheet(decision.latest);
    setStatusMsg({
      kind: "warn",
      text: `角色卡已在服务端更新到 v${decision.latest.version}；已同步最新可见与编辑权限并保留仍可编辑字段的草稿，请比对差异后选择采用最新版或基于最新版覆盖保存。`,
    });
  }, [sheet, template.kinds, template.language]);

  useEffect(() => {
    if (fixedTableId) return;
    if (!baseSheet.tables.some((t) => t.id === selectedTableId)) {
      setSelectedTableId(baseSheet.tables[0]?.id ?? "");
    }
  }, [fixedTableId, baseSheet.tables, selectedTableId]);

  useEffect(() => onTableChange?.(activeTableId), [onTableChange, activeTableId]);

  // Cancel an open action-parameter modal immediately if its bound table or action becomes unavailable.
  useEffect(() => {
    if (!pendingAction || runningAction) return;
    if (
      !isSheetActionAvailable(
        baseSheet,
        pendingAction.tableId,
        pendingAction.action,
        pendingAction.rowId,
      )
    ) {
      const boundTitle = pendingAction.tableTitle;
      setPendingAction(null);
      setStatusMsg({
        kind: "warn",
        text: `动作已取消：「${boundTitle}」或该动作当前已不可用。`,
      });
    }
  }, [pendingAction, baseSheet, runningAction]);

  const patchInfo = useMemo(() => {
    if (!kind) {
      return {
        dirty: false,
        dirtyFields: [],
        payload: { version: baseSheet.version },
        errors: {},
      };
    }
    return buildSheetPatch(baseSheet, kind, draftName, draftValues, template.language);
  }, [baseSheet, kind, draftName, draftValues, template.language]);

  useEffect(() => {
    onDirtyChange?.(patchInfo.dirty);
  }, [patchInfo.dirty, onDirtyChange]);

  if (template.format !== SUPPORTED_SHEET_FORMAT) {
    return (
      <div className="p-alert warn">
        不支持的卡面声明格式（format {template.format}），当前客户端仅支持格式{" "}
        {SUPPORTED_SHEET_FORMAT}，请升级客户端。
      </div>
    );
  }

  if (!kind) {
    return <div className="p-alert error">模板中未找到角色卡种类 `{baseSheet.kind}`。</div>;
  }

  const editableSet = new Set(baseSheet.editable);
  const activeTableEntry = baseSheet.tables.find((t) => t.id === activeTableId) ?? null;
  const allowedActionIds = new Set(activeTableEntry?.actions ?? []);
  const allowedActions = kind.actions.filter((a) => allowedActionIds.has(a.id));
  const topActions = allowedActions.filter((a) => !a.group && !a.list);

  function adoptServerSheet(next: Sheet, msg?: { kind: "ok" | "error" | "warn"; text: string }) {
    setBaseSheet(next);
    setDraftName(next.name);
    setDraftValues(structuredClone(next.values));
    setFieldErrors({});
    setConflictSheet(null);
    if (msg !== undefined) setStatusMsg(msg);
  }

  function isStillActive(gen: number, targetSheetId: string) {
    return (
      lifecycleRef.current.mounted &&
      isCurrentSession(gen) &&
      baseSheetRef.current.id === targetSheetId
    );
  }

  async function fetchOrderedLatest(targetSheetId: string): Promise<SheetRefreshOutcome> {
    if (onRefreshSheet) {
      return await onRefreshSheet();
    }
    try {
      const latest = await getSheet(targetSheetId);
      return { status: "ok", sheet: latest };
    } catch (e) {
      return { status: "error", message: (e as Error).message };
    }
  }

  function commitToHost(
    candidate: Sheet,
    meta: { source: "save" | "adopt"; startAuthoritySeq?: number },
  ): { accepted: true; sheet: Sheet; needsRefetch: boolean } | { accepted: false } {
    const res = onSheetUpdated(candidate, meta);
    if (res === null) {
      return { accepted: false };
    }
    if (res !== undefined) {
      return { accepted: true, sheet: res.sheet, needsRefetch: res.needsRefetch };
    }
    const refreshArrived =
      meta.source === "adopt" ||
      (meta.startAuthoritySeq !== undefined &&
        lifecycleRef.current.snapshotSeq !== meta.startAuthoritySeq);
    const local = resolveLateSaveResponse(candidate, baseSheetRef.current, refreshArrived);
    return { accepted: true, sheet: local.sheet, needsRefetch: local.needsRefetch };
  }

  function isRequestBusy() {
    return savingRef.current || runningActionRef.current;
  }

  function isFieldEditLocked() {
    return savingRef.current || runningActionRef.current || pendingActionRef.current;
  }

  function collectUserEditsSince(sinceSeq: number) {
    const editedFields = new Set<string>();
    for (const [fid, seq] of userEditRef.current.fieldSeq.entries()) {
      if (seq > sinceSeq) editedFields.add(fid);
    }
    return {
      nameEdited: userEditRef.current.nameSeq > sinceSeq,
      editedFields,
    };
  }

  function applyPostSaveSheet(nextBase: Sheet, saveStartEditSeq: number, suffixWarn?: string) {
    const merged = reconcileSavedSheetWithDraft(
      nextBase,
      kind,
      draftRef.current.name,
      draftRef.current.values,
      template.language,
      collectUserEditsSince(saveStartEditSeq),
    );
    if (merged.hasRemainingDraft) {
      setBaseSheet(merged.base);
      setDraftName(merged.draftName);
      setDraftValues(merged.draftValues);
      pruneFieldErrors(merged.base);
      setConflictSheet(null);
      setStatusMsg({
        kind: "warn",
        text: `已保存先前修改（版本 v${merged.base.version}），保留了保存期间的新增输入，请继续保存。${suffixWarn ? ` ${suffixWarn}` : ""}`,
      });
    } else {
      adoptServerSheet(merged.base, {
        kind: suffixWarn ? "warn" : "ok",
        text: suffixWarn
          ? `已保存（版本 v${merged.base.version}）。${suffixWarn}`
          : `已保存（版本 v${merged.base.version}）。`,
      });
    }
  }

  function applyPostActionSheet(nextBase: Sheet, actionStartEditSeq: number) {
    const merged = reconcileSavedSheetWithDraft(
      nextBase,
      kind,
      draftRef.current.name,
      draftRef.current.values,
      template.language,
      collectUserEditsSince(actionStartEditSeq),
    );
    if (merged.hasRemainingDraft) {
      setBaseSheet(merged.base);
      setDraftName(merged.draftName);
      setDraftValues(merged.draftValues);
      pruneFieldErrors(merged.base);
      setConflictSheet(null);
    } else {
      adoptServerSheet(merged.base);
    }
  }

  async function submitSave(overrideVersion?: number) {
    if (isRequestBusy() || busy || !kind) return;
    const targetSheet = baseSheet;
    const built = buildSheetPatch(targetSheet, kind, draftName, draftValues, template.language);
    if (Object.keys(built.errors).length > 0) {
      setFieldErrors(built.errors);
      setStatusMsg({ kind: "error", text: "请先修正标红的字段错误。" });
      return;
    }
    if (!built.dirty && overrideVersion === undefined) return;
    const gen = sessionGeneration();
    const startAuthoritySeq = getAuthoritySeq
      ? getAuthoritySeq()
      : lifecycleRef.current.snapshotSeq;
    const saveStartEditSeq = userEditRef.current.counter;
    savingRef.current = true;
    setSaving(true);
    setFieldErrors({});
    setSheetActionNotice(targetSheet.id, null, gen);
    setStatusMsg(null);
    try {
      const payload = {
        ...built.payload,
        version: overrideVersion ?? built.payload.version,
      };
      const saved = await patchSheet(targetSheet.id, payload);
      if (!isStillActive(gen, targetSheet.id)) return;
      const committed = commitToHost(saved, { source: "save", startAuthoritySeq });
      if (!committed.accepted) return;
      applyPostSaveSheet(committed.sheet, saveStartEditSeq);
      if (committed.needsRefetch) {
        const confirmStartSeq = lifecycleRef.current.snapshotSeq;
        const confirmed = await fetchOrderedLatest(targetSheet.id);
        if (!isStillActive(gen, targetSheet.id)) return;
        if (confirmed.status === "ok") {
          const finalSheet = onRefreshSheet
            ? confirmed.sheet
            : resolveLateSaveResponse(
                confirmed.sheet,
                baseSheetRef.current,
                lifecycleRef.current.snapshotSeq !== confirmStartSeq,
              ).sheet;
          if (!onRefreshSheet) {
            const res = commitToHost(finalSheet, { source: "adopt" });
            if (!res.accepted) return;
            applyPostSaveSheet(res.sheet, saveStartEditSeq);
          } else {
            applyPostSaveSheet(finalSheet, saveStartEditSeq);
          }
        } else if (confirmed.status === "error") {
          applyPostSaveSheet(
            committed.sheet,
            saveStartEditSeq,
            `刷新最新权限视图失败（${confirmed.message}），请稍后手动刷新。`,
          );
        }
      }
    } catch (err) {
      if (!isStillActive(gen, targetSheet.id)) return;
      if (err instanceof ApiError && err.code === "SHEET_VERSION") {
        // Refetch via the shared order-checked loader (when provided) so stale conflict reads
        // share sequence & permission-merging rules, and surface failures if refetch fails.
        const conflictFetchStartSeq = lifecycleRef.current.snapshotSeq;
        const fetched = await fetchOrderedLatest(targetSheet.id);
        if (!isStillActive(gen, targetSheet.id)) return;
        if (fetched.status === "revoked") return;
        if (fetched.status === "error") {
          setStatusMsg({
            kind: "error",
            text: `${err.message} 重新读取最新版本失败（${fetched.message}），已保留你的草稿，请稍后刷新角色卡或重试保存。`,
          });
          return;
        }
        if (fetched.status === "superseded") {
          if (lifecycleRef.current.snapshotSeq === conflictFetchStartSeq) {
            setStatusMsg({ kind: "warn", text: err.message });
          }
          return;
        }
        const ordered = onRefreshSheet
          ? fetched.sheet
          : resolveLateSaveResponse(
              fetched.sheet,
              baseSheetRef.current,
              lifecycleRef.current.snapshotSeq !== conflictFetchStartSeq,
            ).sheet;
        const decision = reconcileIncomingSheet(
          baseSheetRef.current,
          ordered,
          kind,
          draftRef.current.name,
          draftRef.current.values,
          template.language,
        );
        if (decision.action === "reset") {
          adoptServerSheet(decision.base, {
            kind: "warn",
            text: `角色卡已更新到 v${ordered.version} 且原编辑字段已不可写，已自动同步服务端最新版本。`,
          });
          if (!onRefreshSheet) commitToHost(decision.base, { source: "adopt" });
        } else if (decision.action === "conflict") {
          setBaseSheet(decision.base);
          setDraftName(decision.draftName);
          setDraftValues(decision.draftValues);
          pruneFieldErrors(decision.base);
          setConflictSheet(decision.latest);
          setStatusMsg({
            kind: "warn",
            text: `角色卡已被更新到 v${ordered.version}，已同步最新权限，请比对差异后选择采用最新版或覆盖保存。`,
          });
        } else if (decision.action === "preserve-draft") {
          setBaseSheet(decision.base);
          setDraftName(decision.draftName);
          setDraftValues(decision.draftValues);
          pruneFieldErrors(decision.base);
          setConflictSheet(ordered);
          setStatusMsg({ kind: "warn", text: err.message });
        } else {
          setStatusMsg({ kind: "error", text: err.message });
        }
      } else if (err instanceof ApiError && err.details?.length) {
        const mapped: Record<string, string> = {};
        for (const d of err.details) {
          if (d.path?.startsWith("values.")) {
            mapped[d.path.slice("values.".length).split(".")[0]] = d.message || err.message;
          }
        }
        setFieldErrors(mapped);
        setStatusMsg({ kind: "error", text: err.message });
      } else {
        setStatusMsg({ kind: "error", text: (err as Error).message });
      }
    } finally {
      savingRef.current = false;
      if (isStillActive(gen, targetSheet.id)) setSaving(false);
    }
  }

  function handleDiscard() {
    if (isRequestBusy() || busy) return;
    if (conflictSheet) {
      const committed = commitToHost(conflictSheet, { source: "adopt" });
      if (!committed.accepted) return;
      adoptServerSheet(committed.sheet);
    } else {
      adoptServerSheet(baseSheet);
    }
    setSheetActionNotice(baseSheetRef.current.id, null, sessionGeneration());
    setStatusMsg(null);
  }

  function requestRunAction(action: SheetAction, rowId?: string) {
    if (isRequestBusy() || busy) return;
    if (!activeTableId) {
      setStatusMsg({ kind: "warn", text: "请先选择一张正在进行的桌，再执行动作。" });
      return;
    }
    const targetTable = baseSheet.tables.find((t) => t.id === activeTableId);
    if (!targetTable || !isSheetActionAvailable(baseSheet, activeTableId, action, rowId)) {
      setStatusMsg({ kind: "warn", text: "该动作在当前桌上已不可用，请刷新角色卡确认。" });
      return;
    }
    if (patchInfo.dirty) {
      setStatusMsg({
        kind: "warn",
        text: "你有未保存的角色卡修改。请先“保存修改”或“放弃草稿”，再执行动作。",
      });
      return;
    }
    if (action.params.length > 0) {
      const initial: Record<string, unknown> = {};
      for (const p of action.params) initial[p.id] = defaultForField(p);
      setPendingAction({
        action,
        tableId: targetTable.id,
        tableTitle: targetTable.title,
        rowId,
        params: initial,
        errors: {},
      });
      return;
    }
    void executeAction(action, targetTable.id, targetTable.title, rowId, undefined);
  }

  async function executeAction(
    action: SheetAction,
    targetTableId: string,
    targetTableTitle: string,
    rowId: string | undefined,
    params: Record<string, unknown> | undefined,
  ) {
    if (!targetTableId || isRequestBusy() || busy || !kind) return;
    const currentPatch = buildSheetPatch(
      baseSheetRef.current,
      kind,
      draftRef.current.name,
      draftRef.current.values,
      template.language,
    );
    if (currentPatch.dirty) {
      setPendingAction(null);
      setStatusMsg({
        kind: "warn",
        text: "你有未保存的角色卡修改。请先“保存修改”或“放弃草稿”，再执行动作。",
      });
      return;
    }
    let to: ChannelTo | undefined;
    try {
      to = speakIn?.();
    } catch (e) {
      const text = (e as Error).message;
      setStatusMsg({ kind: "warn", text });
      setPendingAction((prev) => (prev ? { ...prev, submitError: text } : null));
      return;
    }
    const targetSheetId = baseSheetRef.current.id;
    const actionLabel = pickLabel(action.label, template.language) || action.id;
    const tableTitle = targetTableTitle || targetTableId;
    const gen = sessionGeneration();
    if (!tryBeginSheetAction(targetSheetId, action.id, gen)) return;
    const actionStartEditSeq = userEditRef.current.counter;
    runningActionRef.current = true;
    setRunningAction(action.id);
    setStatusMsg(null);
    setLastResult(null);
    try {
      const result = await runSheetAction(targetSheetId, action.id, {
        tableId: targetTableId,
        item: rowId,
        params,
        ...to,
      });
      if (!isCurrentSession(gen)) return;
      // Forward result & show completion immediately upon server success so a later or superseded
      // sheet refresh failure can never erase confirmation that the action already ran.
      const doneNotice = {
        kind: "ok" as const,
        text: `「${tableTitle}」动作「${actionLabel}」已执行完成。`,
      };
      onActionResult?.(result);
      setSheetActionNotice(targetSheetId, doneNotice, gen);
      if (isStillActive(gen, targetSheetId)) {
        setPendingAction(null);
        setLastResult(result);
        setStatusMsg(doneNotice);
      }
      const refreshStartSeq = lifecycleRef.current.snapshotSeq;
      const refreshed = await fetchOrderedLatest(targetSheetId);
      if (!isCurrentSession(gen)) return;
      if (refreshed.status === "ok") {
        if (isStillActive(gen, targetSheetId)) {
          const nextSheet = onRefreshSheet
            ? refreshed.sheet
            : resolveLateSaveResponse(
                refreshed.sheet,
                baseSheetRef.current,
                lifecycleRef.current.snapshotSeq !== refreshStartSeq,
              ).sheet;
          applyPostActionSheet(nextSheet, actionStartEditSeq);
          if (!onRefreshSheet) commitToHost(nextSheet, { source: "adopt" });
        }
      } else {
        const refreshWarn = formatActionPostRefreshWarning(tableTitle, actionLabel, refreshed);
        if (refreshWarn) {
          setSheetActionNotice(targetSheetId, refreshWarn, gen);
          if (isStillActive(gen, targetSheetId)) {
            setStatusMsg(refreshWarn);
          }
        }
      }
    } catch (err) {
      if (!isCurrentSession(gen)) return;
      const uncertain = !(err instanceof ApiError) || err.status === 0 || err.status >= 500;
      if (uncertain) {
        // Uncertain outcome: close the parameter modal so the user cannot re-submit directly
        // before inspecting the refreshed sheet/chat/rolls (never auto-retried).
        if (isStillActive(gen, targetSheetId)) {
          setPendingAction(null);
        }
        const refreshStartSeq = lifecycleRef.current.snapshotSeq;
        const refreshed = await fetchOrderedLatest(targetSheetId);
        if (!isCurrentSession(gen)) return;
        if (refreshed.status === "ok" && isStillActive(gen, targetSheetId)) {
          const nextSheet = onRefreshSheet
            ? refreshed.sheet
            : resolveLateSaveResponse(
                refreshed.sheet,
                baseSheetRef.current,
                lifecycleRef.current.snapshotSeq !== refreshStartSeq,
              ).sheet;
          applyPostActionSheet(nextSheet, actionStartEditSeq);
          if (!onRefreshSheet) commitToHost(nextSheet, { source: "adopt" });
        }
        onUncertainAction?.();
        const uncertainNotice = formatUncertainActionNotice(
          tableTitle,
          actionLabel,
          (err as Error).message,
          refreshed,
        );
        setSheetActionNotice(targetSheetId, uncertainNotice, gen);
        if (isStillActive(gen, targetSheetId)) {
          setStatusMsg(uncertainNotice);
        }
      } else {
        const errNotice = { kind: "error" as const, text: (err as Error).message };
        setSheetActionNotice(targetSheetId, errNotice, gen);
        if (isStillActive(gen, targetSheetId)) {
          setStatusMsg(errNotice);
          setPendingAction((prev) => (prev ? { ...prev, submitError: errNotice.text } : null));
        }
      }
    } finally {
      endSheetAction(targetSheetId, gen);
    }
  }

  function handleParamSubmit(e: FormEvent) {
    e.preventDefault();
    if (!pendingAction || isRequestBusy() || busy || !kind) return;
    if (
      buildSheetPatch(
        baseSheetRef.current,
        kind,
        draftRef.current.name,
        draftRef.current.values,
        template.language,
      ).dirty
    ) {
      setPendingAction(null);
      setStatusMsg({
        kind: "warn",
        text: "你有未保存的角色卡修改。请先“保存修改”或“放弃草稿”，再执行动作。",
      });
      return;
    }
    if (
      !isSheetActionAvailable(
        baseSheetRef.current,
        pendingAction.tableId,
        pendingAction.action,
        pendingAction.rowId,
      )
    ) {
      const boundTitle = pendingAction.tableTitle;
      setPendingAction(null);
      setStatusMsg({
        kind: "warn",
        text: `动作已取消：「${boundTitle}」或该动作当前已不可用。`,
      });
      return;
    }
    const { params, errors } = buildActionParams(
      pendingAction.action,
      pendingAction.params,
      template.language,
    );
    if (Object.keys(errors).length > 0) {
      setPendingAction({ ...pendingAction, errors, submitError: undefined });
      return;
    }
    setPendingAction((prev) => (prev ? { ...prev, errors: {}, submitError: undefined } : null));
    void executeAction(
      pendingAction.action,
      pendingAction.tableId,
      pendingAction.tableTitle,
      pendingAction.rowId,
      params,
    );
  }

  function handleModalKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.key === "Escape" && !runningAction) {
      e.preventDefault();
      setPendingAction(null);
      return;
    }
    if (e.key !== "Tab") return;
    const modal = modalRef.current;
    if (!modal) return;
    const focusables = Array.from(
      modal.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (!focusables.length) {
      e.preventDefault();
      modal.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || !modal.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || !modal.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }

  const allFieldsById = new Map(kindFields(kind).map((f) => [f.id, f]));
  const groups = visibleSheetGroups(
    kind.groups,
    baseSheet.values,
    allowedActions,
    template.language,
  );
  const longSheet = paperCard || groups.length >= 10;
  const showSave =
    !isSheetSnapshot(baseSheet) && (baseSheet.access.owner || baseSheet.editable.length > 0);
  const paperEditing = paperCard && showSave && editing;
  const standardGroups = paperCard ? [] : groups;
  const hasResult = lastResult && (lastResult.rolls.length > 0 || lastResult.messages.length > 0);

  function renderField(field: SheetField) {
    const listRowActions =
      field.type === "list" ? allowedActions.filter((a) => a.list === field.id) : undefined;
    return (
      <SheetFieldControl
        key={field.id}
        field={field}
        controlId={paperCard ? `${navId}-field-${field.id}` : undefined}
        value={draftValues[field.id]}
        editable={editableSet.has(field.id)}
        disabled={fieldsLocked}
        wrapComputedText={longSheet}
        templateLanguage={template.language}
        error={fieldErrors[field.id]}
        onChange={(next) => {
          if (isFieldEditLocked()) return;
          userEditRef.current.fieldSeq.set(field.id, ++userEditRef.current.counter);
          setDraftValues((prev) => ({ ...prev, [field.id]: next }));
        }}
        rowActions={listRowActions}
        runningAction={runningAction}
        onRunRowAction={(act, rowId) => requestRunAction(act, rowId)}
      />
    );
  }

  return (
    <div>
      <div
        className={longSheet ? "p-sheet-long" : undefined}
        inert={!!pendingAction}
        aria-hidden={!!pendingAction || undefined}
      >
        {/* Header: sheet name & access */}
        <section
          className="p-card"
          style={{ marginBottom: 16 }}
          id={longSheet ? `${navId}-top` : undefined}
          tabIndex={longSheet ? -1 : undefined}
          aria-label={longSheet ? "角色卡信息" : undefined}
        >
          <div className="p-card-head">
            {onWorkshop && showSave && baseSheet.access.owner && !paperEditing && (
              <button
                className="p-btn primary"
                type="button"
                disabled={fieldsLocked || patchInfo.dirty || !!conflictSheet}
                onClick={() => onWorkshop(baseSheet)}
              >
                编辑角色卡
              </button>
            )}
            {paperCard && showSave && (
              <button
                className={onWorkshop ? "p-btn" : "p-btn primary"}
                type="button"
                aria-pressed={paperEditing}
                disabled={fieldsLocked}
                onClick={() => setEditing(!paperEditing)}
              >
                {paperEditing
                  ? "返回纸面卡"
                  : onWorkshop
                    ? "桌面数值 · 清晰操作"
                    : "编辑模式 · 清晰操作"}
              </button>
            )}
            {(!paperCard || paperEditing) && (
              <div style={{ flex: 1, minWidth: longSheet ? "min(220px, 100%)" : 220 }}>
                {baseSheet.access.owner && !isSheetSnapshot(baseSheet) ? (
                  <div className="p-field" style={{ marginBottom: 0 }}>
                    <label htmlFor={`sheet-name-${baseSheet.id}`}>角色卡名称</label>
                    <input
                      id={`sheet-name-${baseSheet.id}`}
                      className="p-input"
                      value={draftName}
                      maxLength={80}
                      disabled={fieldsLocked}
                      onChange={(e) => {
                        if (isFieldEditLocked()) return;
                        userEditRef.current.nameSeq = ++userEditRef.current.counter;
                        setDraftName(e.target.value);
                      }}
                    />
                    {fieldErrors.__name && (
                      <span className="p-field-error">{fieldErrors.__name}</span>
                    )}
                  </div>
                ) : (
                  <div>
                    <h2 style={{ margin: 0 }}>{baseSheet.name}</h2>
                  </div>
                )}
              </div>
            )}
            <div className="p-chips">
              {paperCard && patchInfo.dirty && <span className="p-badge">草稿未保存</span>}
              <span className="p-badge">{pickLabel(kind.label, template.language) || kind.id}</span>
              <span className="p-badge">v{baseSheet.version}</span>
              <span className="p-chip">卡主：{baseSheet.owner.displayName}</span>
              {baseSheet.access.owner && <span className="p-badge ok">本人</span>}
              {isSheetSnapshot(baseSheet) && <span className="p-badge">结束时留下 · 只读</span>}
              {baseSheet.access.host && <span className="p-badge accent">本桌主持</span>}
              {baseSheet.access.secrets && !baseSheet.access.host && !baseSheet.access.owner && (
                <span className="p-badge">旁观（可见秘密）</span>
              )}
            </div>
          </div>

          {/* Table binding & top-level actions */}
          {!fixedTableId && baseSheet.tables.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <label
                htmlFor={`sheet-table-${baseSheet.id}`}
                style={{ fontSize: 13, fontWeight: 600 }}
              >
                动作所属桌：
              </label>
              <select
                id={`sheet-table-${baseSheet.id}`}
                className="p-select"
                style={{ width: "auto", minWidth: longSheet ? "min(200px, 100%)" : 200 }}
                value={selectedTableId}
                disabled={fieldsLocked}
                onChange={(e) => setSelectedTableId(e.target.value)}
              >
                {baseSheet.tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}（{t.status === "active" ? "进行中" : "招募中"}）
                  </option>
                ))}
              </select>
            </div>
          )}

          {topActions.length > 0 && (
            <div className="p-actions">
              {topActions.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  className="p-btn primary small"
                  disabled={fieldsLocked}
                  title={pickLabel(act.hint, template.language)}
                  onClick={() => requestRunAction(act)}
                >
                  <Play size={13} />
                  {runningAction === act.id
                    ? "执行中…"
                    : pickLabel(act.label, template.language) || act.id}
                </button>
              ))}
            </div>
          )}

          {showSave && (!paperCard || paperEditing || patchInfo.dirty) && (
            <div className="p-actions" style={{ justifyContent: "flex-end" }}>
              {patchInfo.dirty && (
                <button
                  type="button"
                  className="p-btn small"
                  disabled={fieldsLocked}
                  onClick={handleDiscard}
                >
                  <RotateCcw size={14} />
                  放弃草稿
                </button>
              )}
              <button
                id={longSheet ? `${navId}-save` : undefined}
                type="button"
                className="p-btn primary small"
                disabled={fieldsLocked || !patchInfo.dirty || (paperCard && !!conflictSheet)}
                onClick={() => void submitSave()}
              >
                <Save size={14} />
                {saving ? "保存中…" : "保存修改"}
              </button>
            </div>
          )}
        </section>

        {statusMsg && (
          <div
            className={`p-alert ${statusMsg.kind}`}
            role={statusMsg.kind === "ok" ? "status" : "alert"}
          >
            {statusMsg.text}
          </div>
        )}

        {/* Version conflict resolution panel */}
        {conflictSheet && (
          <section
            className="p-card"
            style={{ borderColor: "var(--p-warn-line)", marginBottom: 16 }}
          >
            <div className="p-card-head">
              <h3>
                <AlertTriangle size={16} style={{ verticalAlign: "middle", marginRight: 6 }} />
                版本冲突（你的基准 v{baseSheet.version} vs 服务端最新 v{conflictSheet.version}）
              </h3>
            </div>
            <div style={{ fontSize: 13 }}>
              {patchInfo.dirtyFields.map((fid) => {
                const label =
                  fid === "__name"
                    ? "角色卡名称"
                    : pickLabel(allFieldsById.get(fid)?.label, template.language) || fid;
                const localVal = fid === "__name" ? draftName : draftValues[fid];
                const serverVal = fid === "__name" ? conflictSheet.name : conflictSheet.values[fid];
                return (
                  <div
                    key={fid}
                    style={{
                      padding: "6px 0",
                      borderBottom: "1px solid var(--p-line)",
                      display: "grid",
                      gridTemplateColumns: longSheet ? "min(28%, 140px) 1fr 1fr" : "140px 1fr 1fr",
                      gap: 10,
                    }}
                  >
                    <b>{label}</b>
                    <span>本地草稿：{formatValuePreview(localVal)}</span>
                    <span>服务端最新：{formatValuePreview(serverVal)}</span>
                  </div>
                );
              })}
            </div>
            <div className="p-actions" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className="p-btn small"
                disabled={fieldsLocked}
                onClick={() => {
                  if (isRequestBusy() || busy) return;
                  const committed = commitToHost(conflictSheet, { source: "adopt" });
                  if (!committed.accepted) return;
                  setSheetActionNotice(baseSheetRef.current.id, null, sessionGeneration());
                  adoptServerSheet(committed.sheet, { kind: "ok", text: "已采用服务端最新版本。" });
                }}
              >
                采用服务端最新版
              </button>
              <button
                type="button"
                className="p-btn primary small"
                disabled={fieldsLocked}
                onClick={() => void submitSave(conflictSheet.version)}
              >
                基于 v{conflictSheet.version} 覆盖保存本地草稿
              </button>
            </div>
          </section>
        )}

        {/* Last action result feedback */}
        {hasResult && (
          <section className="p-card" style={{ marginBottom: 16 }}>
            <div className="p-card-head">
              <h3
                id={longSheet ? `${navId}-result` : undefined}
                tabIndex={longSheet ? -1 : undefined}
              >
                本次动作结果
              </h3>
              <button
                type="button"
                className="p-btn ghost small"
                onClick={() => setLastResult(null)}
              >
                收起
              </button>
            </div>
            {lastResult.rolls.map((r) => (
              <DiceRollCard key={r.id} roll={r} />
            ))}
            {lastResult.messages.map((m) => (
              <div key={m.id} className="p-msg system">
                <div className="p-msg-body">{m.text}</div>
              </div>
            ))}
          </section>
        )}

        {paperCard && (
          <PaperCard
            key={baseSheet.id}
            name={draftName}
            edition={kind.ruleSet}
            language={template.language}
            values={draftValues}
            groups={groups}
            actions={allowedActions}
            editing={paperEditing}
            dirty={patchInfo.dirty}
            errors={fieldErrors}
            locked={fieldsLocked}
            runningAction={runningAction}
            onAction={requestRunAction}
            renderField={renderField}
            topId={`${navId}-top`}
          />
        )}
        {!paperCard && longSheet && (
          <SheetNavigation
            key={baseSheet.id}
            prefix={navId}
            groups={groups}
            canSave={showSave && patchInfo.dirty && !fieldsLocked}
            hasResult={!!hasResult}
          />
        )}
        {standardGroups.map(({ id, label, hint, visibleFields, groupActions }) => {
          return (
            <section key={id} className="p-sheet-group">
              <div className="p-sheet-group-head">
                <div>
                  {longSheet && (
                    <button
                      type="button"
                      className="p-btn small p-sheet-return"
                      onClick={() => document.getElementById(navId)?.focus()}
                    >
                      返回目录
                    </button>
                  )}
                  <h3
                    id={longSheet ? `${navId}-group-${id}` : undefined}
                    tabIndex={longSheet ? -1 : undefined}
                  >
                    {label}
                  </h3>
                  {hint && <small style={{ color: "var(--p-subtle)" }}>{hint}</small>}
                </div>
                {groupActions.length > 0 && (
                  <div className="p-actions">
                    {groupActions.map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        className="p-btn primary small"
                        disabled={fieldsLocked}
                        title={pickLabel(act.hint, template.language)}
                        onClick={() => requestRunAction(act)}
                      >
                        <Play size={13} />
                        {runningAction === act.id
                          ? "执行中…"
                          : pickLabel(act.label, template.language) || act.id}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="p-sheet-fields">{visibleFields.map(renderField)}</div>
            </section>
          );
        })}
      </div>

      {/* Action parameter modal */}
      {pendingAction && (
        <div
          className="platform-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !runningAction) setPendingAction(null);
          }}
        >
          <section
            ref={modalRef}
            tabIndex={-1}
            className="platform-modal"
            role="dialog"
            aria-modal="true"
            aria-label={pickLabel(pendingAction.action.label, template.language)}
            onKeyDown={handleModalKeyDown}
          >
            <div className="platform-modal-head">
              <h2>{pickLabel(pendingAction.action.label, template.language)}</h2>
              <button
                type="button"
                className="p-btn ghost small"
                aria-label="关闭"
                disabled={!!runningAction}
                onClick={() => setPendingAction(null)}
              >
                <X size={16} />
              </button>
            </div>
            <p style={{ marginTop: 0, fontSize: 13, color: "var(--p-subtle)" }}>
              目标桌：{pendingAction.tableTitle}
            </p>
            {pendingAction.action.hint && (
              <p style={{ marginTop: 0, fontSize: 13, color: "var(--p-muted)" }}>
                {pickLabel(pendingAction.action.hint, template.language)}
              </p>
            )}
            {pendingAction.submitError && (
              <div className="p-alert error" role="alert">
                {pendingAction.submitError}
              </div>
            )}
            <form onSubmit={handleParamSubmit}>
              {pendingAction.action.params.map((p) => (
                <SheetFieldControl
                  key={p.id}
                  field={p}
                  value={pendingAction.params[p.id]}
                  editable={true}
                  disabled={!!runningAction}
                  templateLanguage={template.language}
                  error={pendingAction.errors[p.id]}
                  onChange={(next) =>
                    setPendingAction((prev) =>
                      prev
                        ? {
                            ...prev,
                            submitError: undefined,
                            params: { ...prev.params, [p.id]: next },
                          }
                        : null,
                    )
                  }
                />
              ))}
              <div className="p-actions" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="p-btn"
                  disabled={!!runningAction}
                  onClick={() => setPendingAction(null)}
                >
                  取消
                </button>
                <button type="submit" className="p-btn primary" disabled={!!runningAction}>
                  <Play size={14} />
                  {runningAction ? "执行中…" : "确认执行"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
