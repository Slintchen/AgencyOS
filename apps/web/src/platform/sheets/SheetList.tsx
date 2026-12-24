import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowUpRight, Plus, RefreshCw } from "lucide-react";
import { dateTime, isCurrentSession, sessionGeneration } from "../../api";
import { useAuth } from "../../Auth";
import {
  hasSupportedSheets,
  hasUnsupportedSheetFormat,
  SUPPORTED_SHEET_FORMAT,
} from "../../module-ui/registry";
import { createOperationId, createSheet, listSheets } from "../api";
import { usePlatform } from "../PlatformProvider";
import type { Sheet } from "../types";
import { pickLabel } from "./helpers";
import { seatLabels, SheetCreateDialog } from "./creation/SheetCreateDialog";
import { sheetFilter } from "./creation/rules";
import { localCharacter } from "./creation/edit";
import "./creation/forge.css";

const CardWorkshop = lazy(() => import("./creation/CardWorkshop"));

export function SheetList() {
  const { moduleId } = useParams();
  const { user, sessionGen } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { moduleById, loading: modulesLoading, hasCapability } = usePlatform();
  const module = moduleById(moduleId);

  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [creatingIn, setCreatingIn] = useState<string>();
  const [workshop, setWorkshop] = useState<string>();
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
      opRef.current = null;
    };
  }, [load, sessionGen]);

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
  const { rules, selected, visible, initialKind } = sheetFilter(
    template,
    sheets,
    params.get("ruleSet"),
  );
  const integrated =
    !!user &&
    module.capabilities.includes(`${moduleId}.dnd-card-create-v1`) &&
    hasCapability(`${moduleId}.sdk-web-v1`) &&
    !!initialKind?.ruleSet;
  const scope = JSON.stringify([user?.id, sessionGen, moduleId, module.version]);

  const create = async (
    payload: {
      name: string;
      kind: string;
      values?: Record<string, unknown>;
    },
    localId?: string,
  ) => {
    const gen = sessionGeneration();
    const key = JSON.stringify([scope, payload]);
    if (opRef.current?.key !== key) opRef.current = { key, id: createOperationId() };
    const operation = opRef.current;
    const created = await createSheet({ module: moduleId, ...payload, operationId: operation.id });
    if (!isCurrentSession(gen) || opRef.current !== operation) return;
    if (localId && user) localCharacter(user.id, created, localId);
    opRef.current = null;
    setCreatingIn(undefined);
    setWorkshop(undefined);
    navigate(`/workspace/sheets/${encodeURIComponent(created.id)}`);
  };

  if (integrated && workshop === scope) {
    return (
      <Suspense fallback={<p role="status">正在打开建卡工具…</p>}>
        <CardWorkshop
          key={scope}
          sync={module.capabilities.includes(`${moduleId}.card-sync-v1`)}
          moduleId={moduleId}
          userId={user.id}
          template={template}
          initialEdition={initialKind.ruleSet!}
          rules={rules}
          sheets={sheets}
          onCreate={create}
          onLeave={() => setWorkshop(undefined)}
        />
      </Suspense>
    );
  }

  return (
    <div>
      <div className="p-head">
        <div>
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
          {integrated && (
            <button type="button" className="p-btn" onClick={() => setCreatingIn(scope)}>
              快速预设
            </button>
          )}
          <button
            type="button"
            className="p-btn primary"
            disabled={!initialKind}
            onClick={() => {
              opRef.current = null;
              if (integrated) setWorkshop(scope);
              else setCreatingIn(scope);
            }}
          >
            <Plus size={15} />
            创建角色卡
          </button>
        </div>
      </div>

      {module.capabilities.includes(`${moduleId}.dnd-card-web-v1`) && (
        <details className="p-card" open={!integrated}>
          <summary>{integrated ? "旧版角色簿与文件导入" : "独立车卡工具与 Wiki"}</summary>
          <a
            className="p-btn primary"
            href={
              hasCapability(`${moduleId}.sdk-web-v1`)
                ? `/api/module-web/${encodeURIComponent(moduleId)}/`
                : "/dnd-card/"
            }
            target="_blank"
            rel="noreferrer"
          >
            打开车卡与 Wiki
          </a>{" "}
          <a href="https://github.com/Slintchen/AgencyOS-DND" target="_blank" rel="noreferrer">
            改版源码
          </a>{" "}
          ·{" "}
          <a
            href="https://github.com/FullPeople/DND-card-web/blob/e48c8e1a993fd4210e4f3b8a417d2c50afe1e449/LICENSE"
            target="_blank"
            rel="noreferrer"
          >
            非商用共享许可
          </a>
          {hasCapability("admin.sdk-web-v1") && !hasCapability(`${moduleId}.sdk-web-v1`) && (
            <p>
              当前使用旧版独立网页入口。若尚未部署，请让平台 GM
              上传同版整合包补装网页，无需卸载模块。
            </p>
          )}
          <p>
            在 FullPeople 角色簿点 AgencyOS
            导出，再在这里导入。仅创建同版桌卡，含姓名、职业及各自等级、最终属性和技能。装备、生命、法术等需核对；完整原卡保留在车卡工具中。
          </p>
          <label>
            导入桌卡{" "}
            <input
              type="file"
              accept=".json"
              disabled={loading}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                const gen = sessionGeneration(),
                  seq = reqStateRef.current.seq;
                const current = () => isCurrentSession(gen) && seq === reqStateRef.current.seq;
                try {
                  if (file.size > 65536)
                    throw Error("请选择角色簿的 AgencyOS 导出文件，不是完整备份。");
                  const { tableCard } = await import("./table-card");
                  const payload = tableCard(JSON.parse(await file.text()), template);
                  if (
                    !current() ||
                    !window.confirm(
                      `新建 ${payload.name} 的 ${payload.edition} 版桌卡？${payload.careers.map((row) => `${row.name} ${row.level} 级`).join(" / ")}。仅导入上方列出的字段。`,
                    )
                  )
                    return;
                  const key = JSON.stringify([moduleId, payload]);
                  if (opRef.current?.key !== key) opRef.current = { key, id: createOperationId() };
                  setLoading(true);
                  const created = await createSheet({
                    module: moduleId,
                    kind: payload.kind,
                    name: payload.name,
                    values: payload.values,
                    operationId: opRef.current.id,
                  });
                  if (current() && opRef.current?.key === key)
                    navigate(`/workspace/sheets/${encodeURIComponent(created.id)}`);
                } catch (err) {
                  if (current())
                    setError(
                      err instanceof SyntaxError ? "无法读取桌卡文件。" : (err as Error).message,
                    );
                } finally {
                  if (current()) setLoading(false);
                }
              }}
            />
          </label>
        </details>
      )}
      {error && <div className="p-alert error">{error}</div>}

      {rules.length > 0 && (
        <div className="p-forge-filter" role="group" aria-label="按规则版本筛选">
          {["", ...rules].map((rule) => (
            <button
              key={rule}
              type="button"
              className={`p-btn${selected === rule ? " primary" : ""}`}
              aria-pressed={selected === rule}
              onClick={() => {
                const next = new URLSearchParams(params);
                if (rule) next.set("ruleSet", rule);
                else next.delete("ruleSet");
                setParams(next, { replace: true });
              }}
            >
              {rule ? `${rule} 版` : "全部"}
            </button>
          ))}
        </div>
      )}

      {loading && !sheets.length ? (
        <div className="p-empty">正在加载角色卡…</div>
      ) : !visible.length ? (
        <div className="p-empty">
          <h3>{selected ? `还没有 ${selected} 版角色卡` : "还没有该模块的角色卡"}</h3>
          <p>点击“创建角色卡”建立{selected ? ` ${selected} 版角色卡` : "你的第一张卡"}。</p>
        </div>
      ) : (
        <div className="p-grid">
          {visible.map((s) => {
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
                  {kind?.ruleSet && (
                    <span className="p-badge accent p-rule-badge">{kind.ruleSet} 版</span>
                  )}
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

      {creatingIn === scope && initialKind && (
        <SheetCreateDialog
          moduleName={module.name ?? moduleId}
          template={template}
          initialKind={initialKind}
          sheets={sheets}
          onClose={() => setCreatingIn(undefined)}
          onCreate={create}
        />
      )}
    </div>
  );
}
