import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Puzzle, RefreshCw, Save } from "lucide-react";
import { isCurrentSession, sessionGeneration } from "../../api";
import { useAuth } from "../../Auth";
import { DiceRollCard } from "../DiceRollCard";
import type { ChannelTo } from "../scene-chat/channels";
import type { DiceRoll, GenericTable } from "../types";
import {
  createSavedTemplate,
  getTableSheetTemplate,
  listSavedTemplates,
  listTableCustomSheets,
  rollCustomSheetWidget,
  saveTableCustomSheet,
  saveTableSheetTemplate,
} from "./api";
import { CustomSheetRenderer } from "./CustomSheetRenderer";
import { SheetTemplateBuilder, type SheetTemplateDraft } from "./SheetTemplateBuilder";
import {
  isTemplateAtLeastAsNew,
  shouldApplyPublishedTemplate,
  type CustomTableSheet,
  type CustomWidget,
  type SavedSheetTemplate,
  type TableSheetTemplate,
} from "./types";

export function TableCustomSheetsPanel({
  table,
  mode,
  visible = true,
  onBindPawn,
  defaultDie = 100,
  refreshNonce = 0,
  templateRefreshNonce = 0,
  onSwitchToTemplateTab,
  onRollResult,
  speakIn,
}: {
  table: GenericTable;
  mode: "sheets" | "template";
  visible?: boolean;
  onBindPawn?: (owner: string) => void;
  defaultDie?: number;
  refreshNonce?: number;
  templateRefreshNonce?: number;
  onSwitchToTemplateTab?: () => void;
  onRollResult?: (roll: DiceRoll) => void;
  /** The scene channel a roll goes to; throws while none is chosen. */
  speakIn?: () => ChannelTo;
}) {
  const { user } = useAuth();
  const [template, setTemplate] = useState<TableSheetTemplate | null>(null);
  const [builderTemplate, setBuilderTemplate] = useState<TableSheetTemplate | null>(null);
  const [library, setLibrary] = useState<SavedSheetTemplate[]>([]);
  const [sheets, setSheets] = useState<CustomTableSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sheetsRefreshFailed, setSheetsRefreshFailed] = useState(false);
  const [templateRefreshFailed, setTemplateRefreshFailed] = useState(false);

  // Selected owner in the table custom sheets tab
  const [selectedOwnerId, setSelectedOwnerId] = useState<string>("");
  const [draftCharName, setDraftCharName] = useState("");
  const [draftValues, setDraftValues] = useState<Record<string, unknown>>({});
  const [savingSheet, setSavingSheet] = useState(false);
  const [sheetMsg, setSheetMsg] = useState<{ kind: "ok" | "error" | "warn"; text: string } | null>(
    null,
  );
  const [rollingWidgetId, setRollingWidgetId] = useState<string | null>(null);
  const [lastRoll, setLastRoll] = useState<DiceRoll | null>(null);

  // Template builder saving state
  const [savingTpl, setSavingTpl] = useState(false);
  const [tplMsg, setTplMsg] = useState<{ kind: "ok" | "error" | "warn"; text: string } | null>(
    null,
  );

  const loadSeqRef = useRef(0);
  const sheetsSeqRef = useRef(0);
  const tplSeqRef = useRef(0);
  const tplSaveSeqRef = useRef(0);
  const publishedTemplateRef = useRef<TableSheetTemplate | null>(null);
  const builderDirtyRef = useRef(false);
  const initializedRef = useRef(false);
  const wasShowingSheetsRef = useRef(visible && mode === "sheets");
  const { host, member, played, secrets, viewer } = table.access;
  const accessScope = useMemo(
    () => ({ host, member, played, secrets, viewer }),
    [host, member, played, secrets, viewer],
  );
  const currentAccessScopeRef = useRef(accessScope);

  // A template revision orders content, but the same revision can project different widgets after a role change.
  useLayoutEffect(() => {
    currentAccessScopeRef.current = accessScope;
  }, [accessScope]);

  const handleBuilderDirtyChange = useCallback((dirty: boolean) => {
    builderDirtyRef.current = dirty;
  }, []);

  const syncPublishedTemplate = useCallback(
    (tpl: TableSheetTemplate | null, { forceBuilder = false, isLatestRequest = true } = {}) => {
      if (!shouldApplyPublishedTemplate(tpl, publishedTemplateRef.current, isLatestRequest)) {
        return false;
      }
      publishedTemplateRef.current = tpl;
      setTemplate((prev) => (JSON.stringify(prev) === JSON.stringify(tpl) ? prev : tpl));
      if (forceBuilder || !builderDirtyRef.current) {
        setBuilderTemplate((prev) => (JSON.stringify(prev) === JSON.stringify(tpl) ? prev : tpl));
      }
      return true;
    },
    [],
  );

  useEffect(() => {
    publishedTemplateRef.current = null;
  }, [table.id]);

  const loadAll = useCallback(async () => {
    const gen = sessionGeneration();
    const targetTableId = table.id;
    const lSeq = ++loadSeqRef.current;
    const sSeq = ++sheetsSeqRef.current;
    const tSeq = ++tplSeqRef.current;
    setLoading(true);
    setError("");
    setSheetsRefreshFailed(false);
    setTemplateRefreshFailed(false);
    try {
      const [tpl, list, lib] = await Promise.all([
        getTableSheetTemplate(targetTableId),
        listTableCustomSheets(targetTableId),
        accessScope.host ? listSavedTemplates().catch(() => []) : Promise.resolve([]),
      ]);
      if (
        !isCurrentSession(gen) ||
        mountedTableIdRef.current !== targetTableId ||
        currentAccessScopeRef.current !== accessScope
      ) {
        return;
      }
      syncPublishedTemplate(tpl, { isLatestRequest: tplSeqRef.current === tSeq });
      if (sheetsSeqRef.current === sSeq) setSheets(list);
      if (loadSeqRef.current === lSeq) setLibrary(lib);
      initializedRef.current = true;
    } catch (e) {
      if (
        !isCurrentSession(gen) ||
        mountedTableIdRef.current !== targetTableId ||
        loadSeqRef.current !== lSeq
      ) {
        return;
      }
      setError((e as Error).message);
    } finally {
      if (
        isCurrentSession(gen) &&
        mountedTableIdRef.current === targetTableId &&
        loadSeqRef.current === lSeq
      ) {
        setLoading(false);
      }
    }
  }, [table.id, accessScope, syncPublishedTemplate]);

  const refreshPanel = useCallback(
    ({ includeTemplate }: { includeTemplate: boolean }) => {
      const gen = sessionGeneration();
      const targetTableId = table.id;
      const sSeq = ++sheetsSeqRef.current;
      const isCurrentScope = () =>
        isCurrentSession(gen) &&
        mountedTableIdRef.current === targetTableId &&
        currentAccessScopeRef.current === accessScope;
      const isCurrentSheetsRead = () => isCurrentScope() && sheetsSeqRef.current === sSeq;

      // A failed or slow list read must not block a template that is already available.
      void listTableCustomSheets(targetTableId).then(
        (list) => {
          if (!isCurrentSheetsRead()) return;
          setSheets(list);
          setSheetsRefreshFailed(false);
        },
        () => {
          if (isCurrentSheetsRead()) setSheetsRefreshFailed(true);
        },
      );

      if (!includeTemplate) return;
      const tSeq = ++tplSeqRef.current;
      void getTableSheetTemplate(targetTableId).then(
        (tpl) => {
          if (!isCurrentScope()) return;
          const isLatestRequest = tplSeqRef.current === tSeq;
          const applied = syncPublishedTemplate(tpl, { isLatestRequest });
          if (applied || isLatestRequest) setTemplateRefreshFailed(false);
        },
        () => {
          if (isCurrentScope() && tplSeqRef.current === tSeq) setTemplateRefreshFailed(true);
        },
      );
    },
    [table.id, accessScope, syncPublishedTemplate],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!refreshNonce) return;
    refreshPanel({ includeTemplate: false });
  }, [refreshNonce, refreshPanel]);

  useEffect(() => {
    if (!templateRefreshNonce) return;
    refreshPanel({ includeTemplate: true });
  }, [templateRefreshNonce, refreshPanel]);

  useEffect(() => {
    const sync = (e: Event) => {
      if ((e as CustomEvent).detail === table.id) refreshPanel({ includeTemplate: false });
    };
    window.addEventListener("agencyos-sheet-sync", sync);
    return () => window.removeEventListener("agencyos-sheet-sync", sync);
  }, [table.id, refreshPanel]);
  // Whenever the user switches back into the sheets tab, refresh both sheets and the latest
  // published template (preserving any unsaved host edits in the template builder).
  useEffect(() => {
    const showingSheets = visible && mode === "sheets";
    if (showingSheets && !wasShowingSheetsRef.current && initializedRef.current) {
      refreshPanel({ includeTemplate: true });
    }
    wasShowingSheetsRef.current = showingSheets;
  }, [visible, mode, refreshPanel]);

  // All selectable character slots: seated players (+ current user if member) + any existing sheets.
  const memberSlots = useMemo(() => {
    const map = new Map<string, { id: string; displayName: string }>();
    for (const p of table.players) map.set(p.id, { id: p.id, displayName: p.displayName });
    for (const s of sheets) {
      if (!map.has(s.ownerId)) map.set(s.ownerId, { id: s.ownerId, displayName: s.ownerName });
    }
    if (table.access.member && user && !map.has(user.id)) {
      map.set(user.id, { id: user.id, displayName: user.displayName });
    }
    return Array.from(map.values());
  }, [table.players, table.access.member, sheets, user]);

  const activeOwnerId = useMemo(() => {
    if (selectedOwnerId && memberSlots.some((m) => m.id === selectedOwnerId)) {
      return selectedOwnerId;
    }
    if (user && memberSlots.some((m) => m.id === user.id)) return user.id;
    return memberSlots[0]?.id ?? "";
  }, [selectedOwnerId, memberSlots, user]);

  const activeSlot = memberSlots.find((m) => m.id === activeOwnerId) ?? null;
  const activeSlotName = activeSlot?.displayName ?? "";
  const activeSheet = useMemo(
    () => sheets.find((s) => s.ownerId === activeOwnerId) ?? null,
    [sheets, activeOwnerId],
  );

  // Track last synced server snapshot per owner so saves send ONLY dirty fields and
  // responses reconcile cleanly without clobbering newer input typed while saving.
  const baselineRef = useRef<{
    ownerId: string;
    characterName: string;
    values: Record<string, unknown>;
  } | null>(null);
  const mountedTableIdRef = useRef(table.id);
  mountedTableIdRef.current = table.id;

  const isSameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  useEffect(() => {
    if (!activeOwnerId || !activeSlotName) return;
    const serverName = activeSheet?.characterName ?? `${activeSlotName} 的角色`;
    const serverValues = structuredClone(activeSheet?.values ?? {});
    const prevBase = baselineRef.current;

    if (!prevBase || prevBase.ownerId !== activeOwnerId) {
      baselineRef.current = {
        ownerId: activeOwnerId,
        characterName: serverName,
        values: serverValues,
      };
      setDraftCharName(serverName);
      setDraftValues(structuredClone(serverValues));
      setSheetMsg(null);
      setLastRoll(null);
      return;
    }

    // Reconcile incoming server snapshot with current draft: only update fields the user hasn't edited locally.
    setDraftCharName((cur) => (cur === prevBase.characterName ? serverName : cur));
    setDraftValues((cur) => {
      const merged: Record<string, unknown> = { ...cur };
      const allKeys = new Set([...Object.keys(prevBase.values), ...Object.keys(serverValues)]);
      for (const k of allKeys) {
        if (isSameJson(cur[k], prevBase.values[k])) {
          if (Object.hasOwn(serverValues, k)) {
            merged[k] = structuredClone(serverValues[k]);
          } else {
            delete merged[k];
          }
        }
      }
      return merged;
    });
    baselineRef.current = {
      ownerId: activeOwnerId,
      characterName: serverName,
      values: serverValues,
    };
  }, [activeOwnerId, activeSlotName, activeSheet]);

  const builderInitial = useMemo<SheetTemplateDraft>(
    () =>
      builderTemplate
        ? {
            name: builderTemplate.name,
            description: builderTemplate.description,
            sheetStyle: builderTemplate.sheetStyle ?? "paper",
            backgroundImage: builderTemplate.backgroundImage ?? null,
            backgroundMode: builderTemplate.backgroundMode ?? "cover",
            widgetBgColor: builderTemplate.widgetBgColor ?? null,
            widgetOpacity: builderTemplate.widgetOpacity ?? 100,
            widgets: builderTemplate.widgets,
            sourceTemplateId: builderTemplate.sourceTemplateId,
          }
        : {
            name: `${table.title} 角色卡`,
            description: "",
            sheetStyle: "paper",
            backgroundImage: null,
            backgroundMode: "cover",
            widgetBgColor: null,
            widgetOpacity: 100,
            widgets: [],
            sourceTemplateId: null,
          },
    [builderTemplate, table.title],
  );

  async function handleSaveTableTemplate(draft: SheetTemplateDraft) {
    const gen = sessionGeneration();
    const targetTableId = table.id;
    const saveSeq = ++tplSaveSeqRef.current;
    const tSeq = ++tplSeqRef.current;
    setSavingTpl(true);
    setTplMsg(null);
    try {
      const saved = await saveTableSheetTemplate(targetTableId, {
        name: draft.name,
        description: draft.description,
        sheetStyle: draft.sheetStyle,
        backgroundImage: draft.backgroundImage ?? null,
        backgroundMode: draft.backgroundMode ?? "cover",
        widgetBgColor: draft.widgetBgColor ?? null,
        widgetOpacity: draft.widgetOpacity ?? 100,
        widgets: draft.widgets,
        sourceTemplateId: draft.sourceTemplateId,
      });
      if (
        !isCurrentSession(gen) ||
        mountedTableIdRef.current !== targetTableId ||
        currentAccessScopeRef.current !== accessScope
      ) {
        return;
      }
      let supersededByNewer: TableSheetTemplate | null = null;
      if (tplSaveSeqRef.current === saveSeq) {
        const hadConcurrentRead = tplSeqRef.current !== tSeq;
        const current = publishedTemplateRef.current;
        if (isTemplateAtLeastAsNew(saved, current)) {
          // Older reads may still apply if they carry a strictly newer server revision.
          tplSeqRef.current += 1;
          builderDirtyRef.current = false;
          syncPublishedTemplate(saved, { forceBuilder: true });
          setTemplateRefreshFailed(false);
          if (hadConcurrentRead) {
            refreshPanel({ includeTemplate: true });
          }
        } else {
          // A newer published version (e.g. from another tab) is already displayed; keep it
          // instead of regressing the sheet to this delayed save response.
          supersededByNewer = current;
          builderDirtyRef.current = false;
          if (current) {
            setBuilderTemplate((prev) =>
              JSON.stringify(prev) === JSON.stringify(current) ? prev : current,
            );
          }
        }
      }
      setTplMsg({
        kind: supersededByNewer ? "warn" : "ok",
        text: supersededByNewer
          ? `样板已提交，但本桌已有更新的已发布版本「${supersededByNewer.name}」，界面已保留最新版本。`
          : `已保存为本桌专属角色卡样板「${saved.name}」（${saved.widgets.length} 个组件），玩家现在可立即填写。`,
      });
    } catch (e) {
      if (isCurrentSession(gen) && mountedTableIdRef.current === targetTableId) {
        setTplMsg({ kind: "error", text: (e as Error).message });
      }
    } finally {
      if (isCurrentSession(gen) && mountedTableIdRef.current === targetTableId) {
        setSavingTpl(false);
      }
    }
  }

  async function handleSaveToLibrary(draft: SheetTemplateDraft) {
    const gen = sessionGeneration();
    const targetTableId = table.id;
    setSavingTpl(true);
    setTplMsg(null);
    try {
      const created = await createSavedTemplate({
        name: draft.name,
        description: draft.description,
        sheetStyle: draft.sheetStyle,
        backgroundImage: draft.backgroundImage ?? null,
        backgroundMode: draft.backgroundMode ?? "cover",
        widgetBgColor: draft.widgetBgColor ?? null,
        widgetOpacity: draft.widgetOpacity ?? 100,
        widgets: draft.widgets,
      });
      if (!isCurrentSession(gen) || mountedTableIdRef.current !== targetTableId) return;
      setLibrary((prev) => [created, ...prev]);
      setTplMsg({
        kind: "ok",
        text: `已另存到我的样板库「${created.name}」，下次开桌可直接复用！`,
      });
    } catch (e) {
      if (isCurrentSession(gen) && mountedTableIdRef.current === targetTableId) {
        setTplMsg({ kind: "error", text: (e as Error).message });
      }
    } finally {
      if (isCurrentSession(gen) && mountedTableIdRef.current === targetTableId) {
        setSavingTpl(false);
      }
    }
  }

  async function handleSaveSheet() {
    if (!activeOwnerId || savingSheet) return;
    const gen = sessionGeneration();
    const targetTableId = table.id;
    const targetOwnerId = activeOwnerId;
    const prevBase = baselineRef.current;
    const submittedName = draftCharName.trim() || `${activeSlot?.displayName ?? "角色"}`;
    const submittedValues = structuredClone(draftValues);

    // Send only dirty fields (or all fields on initial sheet creation) so concurrent saves never overwrite untouched fields.
    const dirtyValues: Record<string, unknown> = {};
    if (!activeSheet || !prevBase || prevBase.ownerId !== targetOwnerId) {
      Object.assign(dirtyValues, submittedValues);
    } else {
      for (const [k, v] of Object.entries(submittedValues)) {
        if (!isSameJson(v, prevBase.values[k])) {
          dirtyValues[k] = v;
        }
      }
    }
    const nameDirty =
      !activeSheet ||
      !prevBase ||
      prevBase.ownerId !== targetOwnerId ||
      submittedName !== prevBase.characterName;

    setSavingSheet(true);
    setSheetMsg(null);
    try {
      const saved = await saveTableCustomSheet(targetTableId, targetOwnerId, {
        ...(nameDirty ? { characterName: submittedName } : {}),
        values: dirtyValues,
      });
      if (!isCurrentSession(gen) || mountedTableIdRef.current !== targetTableId) return;
      // Invalidate any earlier in-flight list refresh so it cannot overwrite the just-saved sheet.
      sheetsSeqRef.current++;
      // Advance baseline for submitted fields BEFORE setSheets triggers reconciliation, so any
      // newer edits typed while saving remain strictly different from baseline and are preserved!
      if (baselineRef.current && baselineRef.current.ownerId === targetOwnerId) {
        baselineRef.current = {
          ownerId: targetOwnerId,
          characterName: nameDirty ? submittedName : baselineRef.current.characterName,
          values: {
            ...baselineRef.current.values,
            ...dirtyValues,
          },
        };
      }
      setSheets((prev) => {
        const idx = prev.findIndex((s) => s.ownerId === saved.ownerId);
        if (idx === -1) return [saved, ...prev];
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      });
      window.dispatchEvent(new CustomEvent("agencyos-tactical-sync", { detail: targetTableId }));
      setSheetMsg({ kind: "ok", text: "角色卡已保存。" });
    } catch (e) {
      if (isCurrentSession(gen) && mountedTableIdRef.current === targetTableId) {
        setSheetMsg({ kind: "error", text: (e as Error).message });
      }
    } finally {
      if (isCurrentSession(gen) && mountedTableIdRef.current === targetTableId) {
        setSavingSheet(false);
      }
    }
  }

  async function handleRollWidget(widget: CustomWidget) {
    if (!activeOwnerId || rollingWidgetId) return;
    const gen = sessionGeneration();
    const targetTableId = table.id;
    const targetOwnerId = activeOwnerId;
    setRollingWidgetId(widget.id);
    setSheetMsg(null);
    try {
      const roll = await rollCustomSheetWidget(targetTableId, targetOwnerId, {
        widgetId: widget.id,
        ...speakIn?.(),
      });
      if (!isCurrentSession(gen) || mountedTableIdRef.current !== targetTableId) return;
      setLastRoll(roll);
      onRollResult?.(roll);
    } catch (e) {
      if (isCurrentSession(gen) && mountedTableIdRef.current === targetTableId) {
        setSheetMsg({ kind: "error", text: (e as Error).message });
      }
    } finally {
      if (isCurrentSession(gen) && mountedTableIdRef.current === targetTableId) {
        setRollingWidgetId(null);
      }
    }
  }

  if (loading) {
    return <div className="p-empty">正在读取本桌自定义角色卡…</div>;
  }

  if (error) {
    return <div className="p-alert error">{error}</div>;
  }

  const canDesignTemplate = table.access.host && table.status !== "ended";
  const isOwner = !!user && activeOwnerId === user.id;
  const canEditThisSheet =
    table.status !== "ended" && (table.access.host || (isOwner && table.access.member));

  const sheetsView = !template ? (
    <div className="p-empty">
      <h3>本桌尚未设置角色卡样板</h3>
      <p>
        {table.access.host
          ? "每一桌都可以拼装自己专属的角色卡格式，或直接从我的样板库一键载入。"
          : "请等待本桌主持人配置本桌角色卡样板。"}
      </p>
      <div className="p-actions" style={{ justifyContent: "center" }}>
        {canDesignTemplate && onSwitchToTemplateTab && (
          <button type="button" className="p-btn primary" onClick={onSwitchToTemplateTab}>
            <Puzzle size={15} />
            前往设计本桌角色卡样板
          </button>
        )}
        <button
          type="button"
          className="p-btn"
          onClick={() => refreshPanel({ includeTemplate: true })}
        >
          <RefreshCw size={14} />
          刷新样板与角色卡
        </button>
      </div>
    </div>
  ) : !memberSlots.length ? (
    <div className="p-empty">
      <h3>本桌角色卡样板已就绪：{template.name}</h3>
      <p>目前还没有玩家入座；玩家加入本桌后即可在此填写专属角色卡。</p>
      <button
        type="button"
        className="p-btn small"
        onClick={() => refreshPanel({ includeTemplate: true })}
      >
        <RefreshCw size={13} />
        刷新卡面
      </button>
    </div>
  ) : (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <div className="p-actions">
          {memberSlots.map((slot) => {
            const existing = sheets.find((s) => s.ownerId === slot.id);
            const active = slot.id === activeOwnerId;
            return (
              <button
                key={slot.id}
                type="button"
                className={`p-btn small ${active ? "primary" : ""}`}
                onClick={() => setSelectedOwnerId(slot.id)}
              >
                {existing?.characterName || slot.displayName}（{slot.displayName}）
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="p-btn small"
          onClick={() => refreshPanel({ includeTemplate: true })}
        >
          <RefreshCw size={13} />
          刷新卡面
        </button>
      </div>

      <section className="px-panel">
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
            marginBottom: 14,
            paddingBottom: 12,
            borderBottom: "2px dashed var(--p-line)",
          }}
        >
          <div className="p-field" style={{ marginBottom: 0, flex: "1 1 220px" }}>
            <label htmlFor={`custom-char-name-${activeOwnerId}`}>
              角色名（样板：{template.name}）
            </label>
            <input
              id={`custom-char-name-${activeOwnerId}`}
              className="p-input"
              maxLength={80}
              disabled={!canEditThisSheet}
              value={draftCharName}
              onChange={(e) => setDraftCharName(e.target.value)}
            />
          </div>
          {canEditThisSheet && onBindPawn && (
            <button type="button" className="p-btn small" onClick={() => onBindPawn(activeOwnerId)}>
              绑定棋子
            </button>
          )}
          {canEditThisSheet && (
            <button
              type="button"
              className="p-btn primary"
              disabled={savingSheet}
              onClick={() => void handleSaveSheet()}
            >
              <Save size={15} />
              {savingSheet ? "保存中…" : "保存角色卡"}
            </button>
          )}
        </div>

        {sheetMsg && <div className={`p-alert ${sheetMsg.kind}`}>{sheetMsg.text}</div>}

        {lastRoll && (
          <div style={{ marginBottom: 14 }}>
            <DiceRollCard roll={lastRoll} />
          </div>
        )}

        <CustomSheetRenderer
          widgets={template.widgets}
          sheetStyle={template.sheetStyle ?? "paper"}
          backgroundImage={template.backgroundImage ?? null}
          backgroundMode={template.backgroundMode ?? "cover"}
          widgetBgColor={template.widgetBgColor ?? null}
          widgetOpacity={template.widgetOpacity ?? 100}
          defaultDie={defaultDie}
          values={draftValues}
          onChange={(k, v) => setDraftValues((prev) => ({ ...prev, [k]: v }))}
          role={{
            isOwner,
            isHost: table.access.host,
            canSeeSecrets: table.access.secrets,
          }}
          readOnly={!canEditThisSheet}
          canRoll={
            table.status === "active" && (table.access.host || (isOwner && table.access.member))
          }
          rollingWidgetId={rollingWidgetId}
          onRollWidget={(w) => void handleRollWidget(w)}
        />
      </section>
    </div>
  );

  return (
    <div>
      {(sheetsRefreshFailed || templateRefreshFailed) && (
        <div className="p-alert warn" role="status">
          {templateRefreshFailed && <div>卡面样板刷新失败，请重试。</div>}
          {sheetsRefreshFailed && <div>角色卡列表刷新失败，请重试。</div>}
        </div>
      )}
      {/* Keep the template builder mounted across tab switches on the same table so unsaved edits persist. */}
      <div style={{ display: mode === "template" ? "block" : "none" }}>
        {!table.access.host ? (
          <div className="p-alert warn">仅本桌主持人可编辑本桌角色卡样板。</div>
        ) : table.status === "ended" ? (
          <div className="p-empty">本桌已结束，不能再修改卡面样板。</div>
        ) : (
          <SheetTemplateBuilder
            initial={builderInitial}
            primaryActionLabel="保存为本桌专属样板"
            onSave={handleSaveTableTemplate}
            secondaryActionLabel="另存到我的样板库"
            onSecondarySave={handleSaveToLibrary}
            libraryTemplates={library}
            defaultDie={defaultDie}
            saving={savingTpl}
            statusMsg={tplMsg}
            onDirtyChange={handleBuilderDirtyChange}
          />
        )}
      </div>
      <div style={{ display: mode === "sheets" ? "block" : "none" }}>{sheetsView}</div>
    </div>
  );
}
