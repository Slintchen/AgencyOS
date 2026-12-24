import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { ApiError, isCurrentSession, sessionGeneration } from "../../api";
import { getSheet, patchSheet } from "../api";
import { useAuth } from "../../Auth";
import { useReportGenericModule } from "../GenericModuleShell";
import { usePlatform } from "../PlatformProvider";
import { useSheetRealtime } from "../realtime";
import { SheetTarget } from "../scene-chat/ChannelPicker";
import { useChannels } from "../scene-chat/useChannels";
import { tableFeatures } from "../tableFeatures";
import type { Sheet } from "../types";
import {
  mergeAuthoritativeSheetRead,
  mergeSheetSaveResponse,
  type SheetAuthorityState,
  type SheetRefreshOutcome,
} from "./helpers";
import { SheetRenderer } from "./SheetRenderer";

const CardWorkshop = lazy(() => import("./creation/CardWorkshop"));

export function SheetPage() {
  const { sheetId } = useParams();
  const [searchParams] = useSearchParams();
  const initialTableId = searchParams.get("tableId") ?? undefined;
  const { moduleById, hasCapability, loading: modulesLoading } = usePlatform();
  const { user, sessionGen } = useAuth();
  const [edit, setEdit] = useState<Sheet>();

  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  useReportGenericModule(sheet?.module);
  // Outside the table's room the sheet still rolls into that table's chat, so the channel is
  // chosen here: for the table the page was opened from, or the one picked on the sheet.
  const [actionTable, setActionTable] = useState(initialTableId);
  const table = sheet?.tables.find((t) => t.id === actionTable);
  const channels = useChannels(
    table?.status === "active" &&
      table.actions.length > 0 &&
      tableFeatures(moduleById(sheet?.module)).sceneChat
      ? table.id
      : undefined,
    { secrets: !!sheet?.access.secrets, ended: false },
  );
  const activeSheetIdRef = useRef<string | undefined>(sheetId);
  // Shared synchronous response-order, permission-authority & access-revocation state:
  // tracks the latest accepted permissions/visibility independently from content version and
  // prevents nearly simultaneous save responses or unmounted editors from restoring stale rights.
  const reqStateRef = useRef<{
    seq: number;
    accessEpoch: number;
    active: boolean;
    authority: SheetAuthorityState;
  }>({
    seq: 0,
    accessEpoch: 0,
    active: false,
    authority: { sheet: null, authoritySeq: 0 },
  });

  const load = useCallback(
    async (opts?: {
      expectedId?: string;
      expectedAccessEpoch?: number;
      expectedGen?: number;
      fromRenderer?: boolean;
    }): Promise<SheetRefreshOutcome> => {
      const targetId = opts?.expectedId ?? activeSheetIdRef.current;
      if (!targetId) return { status: "revoked" };
      const gen = opts?.expectedGen ?? sessionGeneration();
      // Validate sheet id, session, and access epoch BEFORE bumping `seq` or sending a request so
      // a late callback from a previous sheet or revoked view cannot invalidate the active load.
      if (
        !isCurrentSession(gen) ||
        activeSheetIdRef.current !== targetId ||
        (opts?.expectedAccessEpoch !== undefined &&
          (!reqStateRef.current.active ||
            reqStateRef.current.accessEpoch !== opts.expectedAccessEpoch))
      ) {
        return { status: "revoked" };
      }
      const seq = ++reqStateRef.current.seq;
      if (!opts?.fromRenderer) setRefreshError("");
      try {
        const next = await getSheet(targetId);
        if (!isCurrentSession(gen) || activeSheetIdRef.current !== targetId) {
          return { status: "revoked" };
        }
        if (seq !== reqStateRef.current.seq) {
          return reqStateRef.current.active ? { status: "superseded" } : { status: "revoked" };
        }
        const merged = mergeAuthoritativeSheetRead(reqStateRef.current.authority, next);
        reqStateRef.current.authority = merged.state;
        reqStateRef.current.active = true;
        setSheet(merged.sheet);
        setError("");
        setRefreshError("");
        return { status: "ok", sheet: merged.sheet };
      } catch (e) {
        if (!isCurrentSession(gen) || activeSheetIdRef.current !== targetId) {
          return { status: "revoked" };
        }
        if (seq !== reqStateRef.current.seq) {
          return reqStateRef.current.active ? { status: "superseded" } : { status: "revoked" };
        }
        const message = (e as Error).message;
        setError(message);
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
          reqStateRef.current.active = false;
          reqStateRef.current.accessEpoch++;
          reqStateRef.current.authority = {
            sheet: null,
            authoritySeq: reqStateRef.current.authority.authoritySeq + 1,
          };
          setSheet(null);
          setRefreshError("");
          return { status: "revoked" };
        }
        if (!opts?.fromRenderer) {
          setRefreshError(message);
        }
        return { status: "error", message };
      } finally {
        if (
          isCurrentSession(gen) &&
          activeSheetIdRef.current === targetId &&
          seq === reqStateRef.current.seq
        ) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const reqState = reqStateRef.current;
    activeSheetIdRef.current = sheetId;
    reqState.seq++;
    reqState.accessEpoch++;
    reqState.active = false;
    reqState.authority = {
      sheet: null,
      authoritySeq: reqState.authority.authoritySeq + 1,
    };
    setLoading(true);
    setEdit(undefined);
    setSheet(null);
    setError("");
    setRefreshError("");
    void load();
    return () => {
      reqState.seq++;
      reqState.accessEpoch++;
      reqState.active = false;
      reqState.authority = {
        sheet: null,
        authoritySeq: reqState.authority.authoritySeq + 1,
      };
    };
  }, [sheetId, sessionGen, load]);

  // Always refetch on `sheet:changed` (with newer version) or fallback poll so permission and
  // visibility revocations take effect immediately; `SheetRenderer` preserves still-editable drafts.
  useSheetRealtime(sheet?.id, (incomingVersion) => {
    const currentVersion = reqStateRef.current.authority.sheet?.version ?? null;
    if (
      incomingVersion !== undefined &&
      currentVersion !== null &&
      incomingVersion <= currentVersion
    ) {
      return;
    }
    void load();
  });

  if (loading && (!sheet || sheet.id !== sheetId)) {
    return <div className="p-empty">正在读取角色卡…</div>;
  }

  if (!sheet || sheet.id !== sheetId) {
    return (
      <div className="p-empty">
        <h3>无法打开这张角色卡</h3>
        <p>{error || "角色卡不存在，或你已不再拥有访问权限。"}</p>
        <Link className="p-btn primary" to="/workspace">
          返回模块大厅
        </Link>
      </div>
    );
  }

  const module = moduleById(sheet.module);
  if (modulesLoading && !module) {
    return <div className="p-empty">正在读取模块卡面模板…</div>;
  }

  if (!module || !module.sheets) {
    return (
      <div className="p-empty">
        <h3>缺少该模块的卡面模板</h3>
        <p>模块 {sheet.module} 当前未运行或未提供卡面声明。</p>
        <Link className="p-btn" to="/workspace">
          返回模块大厅
        </Link>
      </div>
    );
  }

  const edition = module.sheets.kinds.find((k) => k.id === sheet.kind)?.ruleSet;
  const canOpen =
    user &&
    module.id === sheet.module &&
    sheet.access.owner &&
    user.id === sheet.owner.id &&
    !sheet.snapshot &&
    module.state === "running" &&
    edition &&
    module.capabilities.includes(`${module.id}.dnd-card-edit-v1`) &&
    hasCapability(`${module.id}.sdk-web-v1`);
  if (canOpen && edit && edit.id === sheet.id && user && edition) {
    const epoch = reqStateRef.current.accessEpoch;
    const current = () =>
      isCurrentSession(sessionGen) &&
      reqStateRef.current.active &&
      reqStateRef.current.accessEpoch === epoch &&
      activeSheetIdRef.current === edit.id;
    return (
      <Suspense fallback={<p role="status">正在打开车卡工具…</p>}>
        <CardWorkshop
          key={JSON.stringify([sessionGen, module.version, edit.id])}
          sync={module.capabilities.includes(`${module.id}.card-sync-v1`)}
          moduleId={sheet.module}
          userId={sheet.owner.id}
          template={module.sheets}
          rules={[edition]}
          initialEdition={edition}
          sheets={[]}
          edit={edit}
          stale={edit.version !== sheet.version}
          onLeave={() => setEdit(undefined)}
          onUpdate={async (patch) => {
            const state = reqStateRef.current.authority;
            if (!current() || !state.sheet?.access.owner || state.sheet.version !== edit.version)
              throw Error("桌卡已更新，请返回纸面卡后重新打开，本机原稿仍保留。");
            if (patch) {
              let result: Sheet;
              try {
                result = await patchSheet(edit.id, patch);
              } catch (error) {
                if (current()) void load();
                throw error;
              }
              if (!current()) return;
              const merged = mergeSheetSaveResponse(
                reqStateRef.current.authority,
                result,
                state.authoritySeq,
              );
              reqStateRef.current.authority = merged.state;
              setSheet(merged.sheet);
              if (merged.needsRefetch) void load();
            }
            setEdit(undefined);
          }}
        />
      </Suspense>
    );
  }
  return (
    <div>
      <div className="p-head">
        <div>
          <div style={{ display: "flex", gap: 10, marginBottom: 6 }}>
            <Link
              className="p-btn ghost small"
              to={`/workspace/modules/${encodeURIComponent(sheet.module)}/sheets`}
              style={{ paddingLeft: 0 }}
            >
              <ArrowLeft size={14} />
              返回角色卡列表
            </Link>
            {initialTableId && (
              <Link
                className="p-btn ghost small"
                to={`/workspace/tables/${encodeURIComponent(initialTableId)}`}
              >
                返回所在桌
              </Link>
            )}
          </div>
          <h1>{sheet.name}</h1>
        </div>
        <div className="p-actions">
          <button type="button" className="p-btn small" onClick={() => void load()}>
            <RefreshCw size={14} />
            刷新角色卡
          </button>
        </div>
      </div>

      {refreshError && (
        <div className="p-alert error" role="alert" style={{ marginBottom: 16 }}>
          刷新角色卡失败：{refreshError}
        </div>
      )}

      <SheetTarget channels={channels} />

      {(() => {
        const boundSheetId = sheet.id;
        const boundAccessEpoch = reqStateRef.current.accessEpoch;
        const boundGen = sessionGeneration();
        return (
          <SheetRenderer
            key={sheet.id}
            onWorkshop={canOpen ? setEdit : undefined}
            paperCard={module.capabilities.includes(`${module.id}.dnd-card-web-v1`)}
            sheet={sheet}
            template={module.sheets}
            fixedTableId={initialTableId}
            onTableChange={setActionTable}
            speakIn={channels.speakIn}
            getAuthoritySeq={() => reqStateRef.current.authority.authoritySeq}
            onRefreshSheet={() =>
              load({
                expectedId: boundSheetId,
                expectedAccessEpoch: boundAccessEpoch,
                expectedGen: boundGen,
                fromRenderer: true,
              })
            }
            onSheetUpdated={(next, meta) => {
              if (
                !isCurrentSession(boundGen) ||
                !reqStateRef.current.active ||
                activeSheetIdRef.current !== boundSheetId ||
                reqStateRef.current.accessEpoch !== boundAccessEpoch ||
                next.id !== boundSheetId
              ) {
                return null;
              }
              const startSeq =
                meta?.source === "save" && meta.startAuthoritySeq !== undefined
                  ? meta.startAuthoritySeq
                  : -1;
              const merged = mergeSheetSaveResponse(reqStateRef.current.authority, next, startSeq);
              reqStateRef.current.authority = merged.state;
              setSheet(merged.sheet);
              return { sheet: merged.sheet, needsRefetch: merged.needsRefetch };
            }}
          />
        );
      })()}
    </div>
  );
}
