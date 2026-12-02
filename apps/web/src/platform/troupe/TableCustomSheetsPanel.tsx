import { useCallback, useEffect, useMemo, useState } from "react";
import { Puzzle, RefreshCw, Save } from "lucide-react";
import { useAuth } from "../../Auth";
import { DiceRollCard } from "../DiceRollCard";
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
import type {
  CustomTableSheet,
  CustomWidget,
  SavedSheetTemplate,
  TableSheetTemplate,
} from "./types";

export function TableCustomSheetsPanel({
  table,
  mode,
  defaultDie = 100,
  refreshNonce = 0,
  onSwitchToTemplateTab,
  onRollResult,
}: {
  table: GenericTable;
  mode: "sheets" | "template";
  defaultDie?: number;
  refreshNonce?: number;
  onSwitchToTemplateTab?: () => void;
  onRollResult?: (roll: DiceRoll) => void;
}) {
  const { user } = useAuth();
  const [template, setTemplate] = useState<TableSheetTemplate | null>(null);
  const [library, setLibrary] = useState<SavedSheetTemplate[]>([]);
  const [sheets, setSheets] = useState<CustomTableSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [tpl, list, lib] = await Promise.all([
        getTableSheetTemplate(table.id),
        listTableCustomSheets(table.id),
        table.access.host ? listSavedTemplates().catch(() => []) : Promise.resolve([]),
      ]);
      setTemplate(tpl);
      setSheets(list);
      setLibrary(lib);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [table.id, table.access.host]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshNonce]);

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

  useEffect(() => {
    if (!activeOwnerId || !activeSlotName) return;
    setDraftCharName(activeSheet?.characterName ?? `${activeSlotName} 的角色`);
    setDraftValues(structuredClone(activeSheet?.values ?? {}));
    setSheetMsg(null);
    setLastRoll(null);
  }, [activeOwnerId, activeSlotName, activeSheet]);

  const builderInitial = useMemo<SheetTemplateDraft>(
    () =>
      template
        ? {
            name: template.name,
            description: template.description,
            sheetStyle: template.sheetStyle ?? "paper",
            widgets: template.widgets,
            sourceTemplateId: template.sourceTemplateId,
          }
        : {
            name: `${table.title} 角色卡`,
            description: "",
            sheetStyle: "paper",
            widgets: [],
            sourceTemplateId: null,
          },
    [template, table.title],
  );

  async function handleSaveTableTemplate(draft: SheetTemplateDraft) {
    setSavingTpl(true);
    setTplMsg(null);
    try {
      const saved = await saveTableSheetTemplate(table.id, {
        name: draft.name,
        description: draft.description,
        sheetStyle: draft.sheetStyle,
        widgets: draft.widgets,
        sourceTemplateId: draft.sourceTemplateId,
      });
      setTemplate(saved);
      setTplMsg({
        kind: "ok",
        text: `已保存为本桌专属角色卡样板「${saved.name}」（${saved.widgets.length} 个组件），玩家现在可立即填写。`,
      });
    } catch (e) {
      setTplMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setSavingTpl(false);
    }
  }

  async function handleSaveToLibrary(draft: SheetTemplateDraft) {
    setSavingTpl(true);
    setTplMsg(null);
    try {
      const created = await createSavedTemplate({
        name: draft.name,
        description: draft.description,
        sheetStyle: draft.sheetStyle,
        widgets: draft.widgets,
      });
      setLibrary((prev) => [created, ...prev]);
      setTplMsg({
        kind: "ok",
        text: `已另存到 GM 样板库「${created.name}」，下次开桌可直接复用！`,
      });
    } catch (e) {
      setTplMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setSavingTpl(false);
    }
  }

  async function handleSaveSheet() {
    if (!activeOwnerId || savingSheet) return;
    setSavingSheet(true);
    setSheetMsg(null);
    try {
      const saved = await saveTableCustomSheet(table.id, activeOwnerId, {
        characterName: draftCharName.trim() || `${activeSlot?.displayName ?? "角色"}`,
        values: draftValues,
      });
      setSheets((prev) => {
        const idx = prev.findIndex((s) => s.ownerId === saved.ownerId);
        if (idx === -1) return [saved, ...prev];
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      });
      setSheetMsg({ kind: "ok", text: "角色卡已保存。" });
    } catch (e) {
      setSheetMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setSavingSheet(false);
    }
  }

  async function handleRollWidget(widget: CustomWidget) {
    if (!activeOwnerId || rollingWidgetId) return;
    setRollingWidgetId(widget.id);
    setSheetMsg(null);
    try {
      const roll = await rollCustomSheetWidget(table.id, activeOwnerId, {
        widgetId: widget.id,
      });
      setLastRoll(roll);
      onRollResult?.(roll);
    } catch (e) {
      setSheetMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setRollingWidgetId(null);
    }
  }

  if (loading) {
    return <div className="p-empty">正在读取本桌自定义角色卡…</div>;
  }

  if (error) {
    return <div className="p-alert error">{error}</div>;
  }

  if (mode === "template") {
    if (!table.access.host) {
      return <div className="p-alert warn">仅本桌主持人可编辑本桌角色卡样板。</div>;
    }
    if (table.status === "ended") {
      return <div className="p-empty">本桌已结束，不能再修改卡面样板。</div>;
    }
    return (
      <SheetTemplateBuilder
        initial={builderInitial}
        primaryActionLabel="保存为本桌专属样板"
        onSave={handleSaveTableTemplate}
        secondaryActionLabel="另存到 GM 样板库"
        onSecondarySave={handleSaveToLibrary}
        libraryTemplates={library}
        defaultDie={defaultDie}
        saving={savingTpl}
        statusMsg={tplMsg}
      />
    );
  }

  // `sheets` mode
  if (!template) {
    return (
      <div className="p-empty">
        <h3>本桌尚未设置角色卡样板</h3>
        <p>
          {table.access.host
            ? "每一桌都可以拼装自己专属的角色卡格式，或直接从 GM 样板库一键载入。"
            : "请等待本桌主持人配置本桌角色卡样板。"}
        </p>
        {table.access.host && table.status !== "ended" && onSwitchToTemplateTab && (
          <button type="button" className="p-btn primary" onClick={onSwitchToTemplateTab}>
            <Puzzle size={15} />
            前往设计本桌角色卡样板
          </button>
        )}
      </div>
    );
  }

  if (!memberSlots.length) {
    return (
      <div className="p-empty">
        <h3>本桌角色卡样板已就绪：{template.name}</h3>
        <p>目前还没有玩家入座；玩家加入本桌后即可在此填写专属角色卡。</p>
      </div>
    );
  }

  const isOwner = !!user && activeOwnerId === user.id;
  const canEditThisSheet =
    table.status !== "ended" && (table.access.host || (isOwner && table.access.member));

  return (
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
        <button type="button" className="p-btn small" onClick={() => void loadAll()}>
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
}
