import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Puzzle, Trash2 } from "lucide-react";
import { dateTime, isCurrentSession, sessionGeneration } from "../../api";
import { usePlatform } from "../PlatformProvider";
import {
  createSavedTemplate,
  deleteSavedTemplate,
  listSavedTemplates,
  updateSavedTemplate,
} from "./api";
import { SheetTemplateBuilder, type SheetTemplateDraft } from "./SheetTemplateBuilder";
import { isCustomTroupeModule, type SavedSheetTemplate } from "./types";

const EMPTY_DRAFT: SheetTemplateDraft = {
  name: "",
  description: "",
  sheetStyle: "paper",
  backgroundImage: null,
  backgroundMode: "cover",
  widgetBgColor: null,
  widgetOpacity: 100,
  widgets: [],
};

export function TemplateLibraryPage() {
  const { moduleById, loading: modulesLoading } = usePlatform();
  const diceChatModule = moduleById("dice-chat");
  const supported = isCustomTroupeModule(diceChatModule);

  const [templates, setTemplates] = useState<SavedSheetTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SheetTemplateDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    kind: "ok" | "error" | "warn";
    text: string;
  } | null>(null);
  // Monotonic epoch incremented whenever the user switches editing target (new / select / delete)
  // so late save/create responses never hijack the currently open template.
  const editEpochRef = useRef(0);
  const saveSeqRef = useRef(0);

  const load = useCallback(async () => {
    if (!supported) {
      setLoading(false);
      return;
    }
    const gen = sessionGeneration();
    setLoading(true);
    setError("");
    try {
      const list = await listSavedTemplates();
      if (!isCurrentSession(gen)) return;
      setTemplates(list);
    } catch (e) {
      if (!isCurrentSession(gen)) return;
      setError((e as Error).message);
    } finally {
      if (isCurrentSession(gen)) setLoading(false);
    }
  }, [supported]);

  useEffect(() => {
    void load();
  }, [load]);

  function startNew() {
    editEpochRef.current++;
    setEditingId(null);
    setDraft({
      name: "",
      description: "",
      sheetStyle: "paper",
      backgroundImage: null,
      backgroundMode: "cover",
      widgetBgColor: null,
      widgetOpacity: 100,
      widgets: [],
    });
    setStatusMsg(null);
  }

  function selectTemplate(tpl: SavedSheetTemplate) {
    editEpochRef.current++;
    setEditingId(tpl.id);
    setDraft({
      name: tpl.name,
      description: tpl.description,
      sheetStyle: tpl.sheetStyle ?? "paper",
      backgroundImage: tpl.backgroundImage ?? null,
      backgroundMode: tpl.backgroundMode ?? "cover",
      widgetBgColor: tpl.widgetBgColor ?? null,
      widgetOpacity: tpl.widgetOpacity ?? 100,
      widgets: structuredClone(tpl.widgets),
    });
    setStatusMsg(null);
  }

  const editingTemplate = editingId ? (templates.find((t) => t.id === editingId) ?? null) : null;
  const isEditingBuiltin = Boolean(editingTemplate?.builtin);

  async function handleSave(next: SheetTemplateDraft) {
    if (isEditingBuiltin) {
      await handleSaveAsNew(next);
      return;
    }
    const gen = sessionGeneration();
    const reqEpoch = editEpochRef.current;
    const targetId = editingId;
    const seq = ++saveSeqRef.current;
    setSaving(true);
    setStatusMsg(null);
    try {
      if (targetId) {
        const updated = await updateSavedTemplate(targetId, {
          name: next.name,
          description: next.description,
          sheetStyle: next.sheetStyle,
          backgroundImage: next.backgroundImage ?? null,
          backgroundMode: next.backgroundMode ?? "cover",
          widgetBgColor: next.widgetBgColor ?? null,
          widgetOpacity: next.widgetOpacity ?? 100,
          widgets: next.widgets,
        });
        if (!isCurrentSession(gen)) return;
        setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        if (editEpochRef.current === reqEpoch) {
          setStatusMsg({ kind: "ok", text: `已更新样板「${updated.name}」。` });
        }
      } else {
        const created = await createSavedTemplate({
          name: next.name,
          description: next.description,
          sheetStyle: next.sheetStyle,
          backgroundImage: next.backgroundImage ?? null,
          backgroundMode: next.backgroundMode ?? "cover",
          widgetBgColor: next.widgetBgColor ?? null,
          widgetOpacity: next.widgetOpacity ?? 100,
          widgets: next.widgets,
        });
        if (!isCurrentSession(gen)) return;
        setTemplates((prev) => [created, ...prev]);
        if (editEpochRef.current === reqEpoch) {
          setEditingId(created.id);
          setStatusMsg({ kind: "ok", text: `已保存新样板「${created.name}」到样板库。` });
        }
      }
    } catch (e) {
      if (isCurrentSession(gen) && editEpochRef.current === reqEpoch) {
        setStatusMsg({ kind: "error", text: (e as Error).message });
      }
    } finally {
      if (isCurrentSession(gen) && saveSeqRef.current === seq) {
        setSaving(false);
      }
    }
  }

  async function handleSaveAsNew(next: SheetTemplateDraft) {
    const gen = sessionGeneration();
    const reqEpoch = editEpochRef.current;
    const seq = ++saveSeqRef.current;
    setSaving(true);
    setStatusMsg(null);
    try {
      const created = await createSavedTemplate({
        name: next.name,
        description: next.description,
        sheetStyle: next.sheetStyle,
        backgroundImage: next.backgroundImage ?? null,
        backgroundMode: next.backgroundMode ?? "cover",
        widgetBgColor: next.widgetBgColor ?? null,
        widgetOpacity: next.widgetOpacity ?? 100,
        widgets: next.widgets,
      });
      if (!isCurrentSession(gen)) return;
      setTemplates((prev) => [created, ...prev]);
      if (editEpochRef.current === reqEpoch) {
        setEditingId(created.id);
        setStatusMsg({ kind: "ok", text: `已另存为新样板「${created.name}」。` });
      }
    } catch (e) {
      if (isCurrentSession(gen) && editEpochRef.current === reqEpoch) {
        setStatusMsg({ kind: "error", text: (e as Error).message });
      }
    } finally {
      if (isCurrentSession(gen) && saveSeqRef.current === seq) {
        setSaving(false);
      }
    }
  }

  async function handleDelete(tpl: SavedSheetTemplate) {
    if (!window.confirm(`确认删除样板「${tpl.name}」？不会影响已经应用到各桌的独立卡面。`)) {
      return;
    }
    const gen = sessionGeneration();
    const reqEpoch = editEpochRef.current;
    try {
      await deleteSavedTemplate(tpl.id);
      if (!isCurrentSession(gen)) return;
      setTemplates((prev) => prev.filter((t) => t.id !== tpl.id));
      if (editEpochRef.current === reqEpoch && editingId === tpl.id) startNew();
    } catch (e) {
      if (isCurrentSession(gen)) setError((e as Error).message);
    }
  }

  if (modulesLoading && !diceChatModule) {
    return <div className="p-empty">正在读取模块信息…</div>;
  }

  if (!supported) {
    return (
      <div className="p-empty">
        <h3>当前模块版本不支持自定义卡面样板</h3>
        <p>该模块未声明新版自定义通用团能力，请使用标准通用角色卡入口。</p>
        <Link className="p-btn primary" to="/workspace/modules/dice-chat/tables">
          返回桌列表
        </Link>
      </div>
    );
  }

  return (
    <div>
      <div className="p-head">
        <div>
          <h1>
            <Puzzle size={22} style={{ verticalAlign: "middle", marginRight: 8 }} />
            角色卡样板工坊
          </h1>
          <p>拖拽拼装自定义角色卡样板并保存到样板库；开桌后可在任意桌中一键载入或单独魔改。</p>
        </div>
        <div className="p-actions">
          <button type="button" className="p-btn primary" onClick={startNew}>
            <Plus size={15} />
            新建空白样板
          </button>
        </div>
      </div>

      {error && <div className="p-alert error">{error}</div>}

      {/* Saved templates strip */}
      <section className="px-panel" style={{ marginBottom: 16 }}>
        <div className="px-panel-title">
          <span>已保存的样板库（{templates.length}）</span>
          <small style={{ fontWeight: 400, color: "var(--p-subtle)" }}>
            点击任意样板即可载入画板继续编辑
          </small>
        </div>
        {loading ? (
          <div style={{ fontSize: 13, color: "var(--p-subtle)" }}>正在读取样板库…</div>
        ) : templates.length === 0 ? (
          <div style={{ fontSize: 13, color: "var(--p-muted)" }}>
            样板库目前为空。直接在下方画板拼装你的第一张角色卡样板并点击「保存到样板库」即可！
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
              gap: 10,
            }}
          >
            {templates.map((tpl) => {
              const active = editingId === tpl.id;
              return (
                <div
                  key={tpl.id}
                  onClick={() => selectTemplate(tpl)}
                  style={{
                    border: active ? "3px solid var(--p-accent)" : "2px solid var(--p-line-strong)",
                    background: active ? "var(--p-accent-tint)" : "var(--p-surface-alt)",
                    padding: "10px 12px",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <b style={{ fontSize: 14 }}>{tpl.name}</b>
                      {tpl.builtin && (
                        <span
                          style={{
                            fontSize: 11,
                            padding: "1px 6px",
                            border: "1px solid var(--p-accent)",
                            color: "var(--p-accent)",
                            whiteSpace: "nowrap",
                          }}
                        >
                          内置示例
                        </span>
                      )}
                    </div>
                    {!tpl.builtin && (
                      <button
                        type="button"
                        className="px-mini-btn danger"
                        aria-label={`删除 ${tpl.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDelete(tpl);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                  {tpl.description && (
                    <small style={{ color: "var(--p-muted)" }}>{tpl.description}</small>
                  )}
                  <small style={{ color: "var(--p-subtle)" }}>
                    {tpl.widgets.length} 个组件 ·{" "}
                    {tpl.builtin
                      ? "系统内置 · 只读（载入后可另存）"
                      : `更新于 ${dateTime(tpl.updatedAt)}`}
                  </small>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <SheetTemplateBuilder
        initial={draft}
        primaryActionLabel={
          isEditingBuiltin ? "另存为我的样板" : editingId ? "保存修改" : "保存到样板库"
        }
        onSave={handleSave}
        secondaryActionLabel={editingId && !isEditingBuiltin ? "另存为新样板" : undefined}
        onSecondarySave={editingId && !isEditingBuiltin ? handleSaveAsNew : undefined}
        saving={saving}
        statusMsg={statusMsg}
      />
    </div>
  );
}
