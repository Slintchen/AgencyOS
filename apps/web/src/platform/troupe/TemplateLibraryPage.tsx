import { useCallback, useEffect, useState } from "react";
import { Plus, Puzzle, Trash2 } from "lucide-react";
import { dateTime } from "../../api";
import {
  createSavedTemplate,
  deleteSavedTemplate,
  listSavedTemplates,
  updateSavedTemplate,
} from "./api";
import { SheetTemplateBuilder, type SheetTemplateDraft } from "./SheetTemplateBuilder";
import type { SavedSheetTemplate } from "./types";

const EMPTY_DRAFT: SheetTemplateDraft = {
  name: "",
  description: "",
  sheetStyle: "paper",
  widgets: [],
};

export function TemplateLibraryPage() {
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

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await listSavedTemplates();
      setTemplates(list);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function startNew() {
    setEditingId(null);
    setDraft({ name: "", description: "", sheetStyle: "paper", widgets: [] });
    setStatusMsg(null);
  }

  function selectTemplate(tpl: SavedSheetTemplate) {
    setEditingId(tpl.id);
    setDraft({
      name: tpl.name,
      description: tpl.description,
      sheetStyle: tpl.sheetStyle ?? "paper",
      widgets: structuredClone(tpl.widgets),
    });
    setStatusMsg(null);
  }

  async function handleSave(next: SheetTemplateDraft) {
    setSaving(true);
    setStatusMsg(null);
    try {
      if (editingId) {
        const updated = await updateSavedTemplate(editingId, {
          name: next.name,
          description: next.description,
          sheetStyle: next.sheetStyle,
          widgets: next.widgets,
        });
        setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        setStatusMsg({ kind: "ok", text: `已更新样板「${updated.name}」。` });
      } else {
        const created = await createSavedTemplate({
          name: next.name,
          description: next.description,
          sheetStyle: next.sheetStyle,
          widgets: next.widgets,
        });
        setTemplates((prev) => [created, ...prev]);
        setEditingId(created.id);
        setStatusMsg({ kind: "ok", text: `已保存新样板「${created.name}」到样板库。` });
      }
    } catch (e) {
      setStatusMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveAsNew(next: SheetTemplateDraft) {
    setSaving(true);
    setStatusMsg(null);
    try {
      const created = await createSavedTemplate({
        name: next.name,
        description: next.description,
        sheetStyle: next.sheetStyle,
        widgets: next.widgets,
      });
      setTemplates((prev) => [created, ...prev]);
      setEditingId(created.id);
      setStatusMsg({ kind: "ok", text: `已另存为新样板「${created.name}」。` });
    } catch (e) {
      setStatusMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(tpl: SavedSheetTemplate) {
    if (!window.confirm(`确认删除样板「${tpl.name}」？不会影响已经应用到各桌的独立卡面。`)) {
      return;
    }
    try {
      await deleteSavedTemplate(tpl.id);
      setTemplates((prev) => prev.filter((t) => t.id !== tpl.id));
      if (editingId === tpl.id) startNew();
    } catch (e) {
      setError((e as Error).message);
    }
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
                    <b style={{ fontSize: 14 }}>{tpl.name}</b>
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
                  </div>
                  {tpl.description && (
                    <small style={{ color: "var(--p-muted)" }}>{tpl.description}</small>
                  )}
                  <small style={{ color: "var(--p-subtle)" }}>
                    {tpl.widgets.length} 个组件 · 更新于 {dateTime(tpl.updatedAt)}
                  </small>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <SheetTemplateBuilder
        initial={draft}
        primaryActionLabel={editingId ? "保存修改" : "保存到样板库"}
        onSave={handleSave}
        secondaryActionLabel={editingId ? "另存为新样板" : undefined}
        onSecondarySave={editingId ? handleSaveAsNew : undefined}
        saving={saving}
        statusMsg={statusMsg}
      />
    </div>
  );
}
