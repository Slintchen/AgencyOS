import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Plus, RefreshCw, X } from "lucide-react";
import { dateTime, isCurrentSession, sessionGeneration } from "../../api";
import {
  hasSupportedSheets,
  hasUnsupportedSheetFormat,
  SUPPORTED_SHEET_FORMAT,
} from "../../module-ui/registry";
import { createOperationId, createSheet, listSheets } from "../api";
import { usePlatform } from "../PlatformProvider";
import type { Sheet } from "../types";
import { pickLabel } from "./helpers";

const seatLabels: Record<string, string> = {
  required: "入座必选",
  optional: "入座可选",
  none: "仅个人管理",
};

export function SheetList() {
  const { moduleId } = useParams();
  const navigate = useNavigate();
  const { moduleById, loading: modulesLoading, hasCapability } = usePlatform();
  const module = moduleById(moduleId);

  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [creating, setCreating] = useState(false);
  const [kindId, setKindId] = useState("");
  const [name, setName] = useState("");
  const [createError, setCreateError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const opRef = useRef<{ key: string; id: string } | null>(null);
  const reqStateRef = useRef({ seq: 0 });

  const supported = !!module && module.state === "running" && hasSupportedSheets(module);

  const load = useCallback(async () => {
    const seq = ++reqStateRef.current.seq;
    if (!moduleId || !supported) {
      setSheets([]);
      setLoading(false);
      return;
    }
    const gen = sessionGeneration();
    setError("");
    try {
      const list = await listSheets(moduleId);
      if (!isCurrentSession(gen) || seq !== reqStateRef.current.seq) return;
      setSheets(list);
    } catch (e) {
      if (!isCurrentSession(gen) || seq !== reqStateRef.current.seq) return;
      setError((e as Error).message);
    } finally {
      if (isCurrentSession(gen) && seq === reqStateRef.current.seq) setLoading(false);
    }
  }, [moduleId, supported]);

  useEffect(() => {
    const reqState = reqStateRef.current;
    setLoading(true);
    setSheets([]);
    void load();
    return () => {
      reqState.seq++;
    };
  }, [load]);

  if (modulesLoading && !module) {
    return <div className="p-empty">正在读取模块卡面模板…</div>;
  }

  if (!moduleId || !module || module.state !== "running") {
    return (
      <div className="p-empty">
        <h3>模块不可用</h3>
        <p>该模块不存在或未运行。</p>
        <Link className="p-btn primary" to="/workspace">
          返回模块大厅
        </Link>
      </div>
    );
  }

  if (hasUnsupportedSheetFormat(module)) {
    return (
      <div className="p-empty">
        <h3>不支持的角色卡格式</h3>
        <p>
          该模块声明了卡面格式 {module.sheets?.format}，当前客户端仅支持格式{" "}
          {SUPPORTED_SHEET_FORMAT}，请升级客户端。
        </p>
        <Link className="p-btn primary" to="/workspace">
          返回模块大厅
        </Link>
      </div>
    );
  }

  if (!module.sheets || !hasCapability("sheets.v1")) {
    return (
      <div className="p-empty">
        <h3>该模块未声明通用角色卡</h3>
        <Link className="p-btn" to="/workspace">
          返回模块大厅
        </Link>
      </div>
    );
  }

  const template = module.sheets;

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!moduleId || submitting) return;
    const trimmed = name.trim();
    const chosenKind = kindId || template.kinds[0]?.id;
    if (!trimmed || !chosenKind) return;
    const key = `${chosenKind}:${trimmed}`;
    if (!opRef.current || opRef.current.key !== key) {
      opRef.current = { key, id: createOperationId() };
    }
    setSubmitting(true);
    setCreateError("");
    try {
      // Create with minimal `{module, kind, name}` first, then edit fields using the instance's `editable`.
      const created = await createSheet({
        module: moduleId,
        kind: chosenKind,
        name: trimmed,
        operationId: opRef.current.id,
      });
      opRef.current = null;
      setName("");
      setCreating(false);
      navigate(`/workspace/sheets/${encodeURIComponent(created.id)}`);
    } catch (err) {
      setCreateError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="p-head">
        <div>
          <div style={{ marginBottom: 6 }}>
            <Link className="p-btn ghost small" to="/workspace" style={{ paddingLeft: 0 }}>
              <ArrowLeft size={14} />
              返回模块大厅
            </Link>
          </div>
          <h1>{module.name ?? moduleId} · 我的角色卡</h1>
          <p>
            可创建的卡种：
            {template.kinds
              .map(
                (k) =>
                  `${pickLabel(k.label, template.language)}（${seatLabels[k.seat] ?? k.seat}，上限 ${k.limit} 张）`,
              )
              .join("；")}
          </p>
        </div>
        <div className="p-actions">
          {module.tables.generic && (
            <Link
              className="p-btn"
              to={`/workspace/modules/${encodeURIComponent(moduleId)}/tables`}
            >
              通用桌列表
            </Link>
          )}
          <button type="button" className="p-btn" disabled={loading} onClick={() => void load()}>
            <RefreshCw size={15} />
            刷新
          </button>
          <button
            type="button"
            className="p-btn primary"
            onClick={() => {
              opRef.current = null;
              setKindId(template.kinds[0]?.id ?? "");
              setCreateError("");
              setCreating(true);
            }}
          >
            <Plus size={15} />
            创建角色卡
          </button>
        </div>
      </div>

      {error && <div className="p-alert error">{error}</div>}

      {loading && !sheets.length ? (
        <div className="p-empty">正在加载角色卡…</div>
      ) : !sheets.length ? (
        <div className="p-empty">
          <h3>还没有该模块的角色卡</h3>
          <p>点击“创建角色卡”建立你的第一张卡。</p>
        </div>
      ) : (
        <div className="p-grid">
          {sheets.map((s) => {
            const kind = template.kinds.find((k) => k.id === s.kind);
            return (
              <section key={s.id} className="p-card">
                <div className="p-card-head">
                  <div>
                    <h2>{s.name}</h2>
                    <small style={{ color: "var(--p-subtle)" }}>
                      {kind ? pickLabel(kind.label, template.language) : s.kind} · v{s.version}
                    </small>
                  </div>
                  {kind && <span className="p-badge">{seatLabels[kind.seat] ?? kind.seat}</span>}
                </div>
                <div className="p-chips">
                  <span className="p-chip">更新于 {dateTime(s.updatedAt)}</span>
                  {s.tables.length > 0 && (
                    <span className="p-badge ok">入座于 {s.tables.length} 张未结束桌</span>
                  )}
                </div>
                <div className="p-actions" style={{ marginTop: "auto" }}>
                  <Link
                    className="p-btn primary small"
                    to={`/workspace/sheets/${encodeURIComponent(s.id)}`}
                  >
                    查看 / 编辑
                    <ArrowUpRight size={14} />
                  </Link>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {creating && (
        <div
          className="platform-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setCreating(false);
          }}
        >
          <section
            className="platform-modal"
            role="dialog"
            aria-modal="true"
            aria-label="创建角色卡"
          >
            <div className="platform-modal-head">
              <h2>创建角色卡 · {module.name ?? moduleId}</h2>
              <button
                type="button"
                className="p-btn ghost small"
                aria-label="关闭"
                disabled={submitting}
                onClick={() => setCreating(false)}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreate}>
              <div className="p-field">
                <label htmlFor="new-sheet-kind">角色卡种类</label>
                <select
                  id="new-sheet-kind"
                  className="p-select"
                  value={kindId}
                  onChange={(e) => setKindId(e.target.value)}
                >
                  {template.kinds.map((k) => {
                    const count = sheets.filter((s) => s.kind === k.id).length;
                    return (
                      <option key={k.id} value={k.id}>
                        {pickLabel(k.label, template.language)}（{count}/{k.limit}，
                        {seatLabels[k.seat] ?? k.seat}）
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="p-field">
                <label htmlFor="new-sheet-name">角色名称</label>
                <input
                  id="new-sheet-name"
                  className="p-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={80}
                  required
                  placeholder="创建后将进入角色卡详情页填写各字段"
                />
              </div>
              {createError && <div className="p-alert error">{createError}</div>}
              <div className="p-actions" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="p-btn"
                  disabled={submitting}
                  onClick={() => setCreating(false)}
                >
                  取消
                </button>
                <button type="submit" className="p-btn primary" disabled={submitting}>
                  {submitting ? "正在创建…" : "创建并打开"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
