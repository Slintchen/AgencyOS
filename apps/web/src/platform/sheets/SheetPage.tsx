import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { ApiError, isCurrentSession, sessionGeneration } from "../../api";
import { getSheet } from "../api";
import { usePlatform } from "../PlatformProvider";
import { useSheetRealtime } from "../realtime";
import type { Sheet } from "../types";
import { SheetRenderer } from "./SheetRenderer";

export function SheetPage() {
  const { sheetId } = useParams();
  const [searchParams] = useSearchParams();
  const initialTableId = searchParams.get("tableId") ?? undefined;
  const { moduleById, loading: modulesLoading } = usePlatform();

  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const versionRef = useRef<number | null>(null);
  const activeSheetIdRef = useRef<string | undefined>(sheetId);
  // Shared response-order & access-revocation state: any sheet switch or 403/404 invalidates
  // earlier loads and callbacks from an already-unmounted editor.
  const reqStateRef = useRef({ seq: 0, accessEpoch: 0, active: false });

  const load = useCallback(async (): Promise<Sheet | null> => {
    const targetId = activeSheetIdRef.current;
    if (!targetId) return null;
    const gen = sessionGeneration();
    const seq = ++reqStateRef.current.seq;
    try {
      const next = await getSheet(targetId);
      if (
        !isCurrentSession(gen) ||
        activeSheetIdRef.current !== targetId ||
        seq !== reqStateRef.current.seq
      )
        return null;
      reqStateRef.current.active = true;
      setSheet(next);
      versionRef.current = next.version;
      setError("");
      return next;
    } catch (e) {
      if (
        !isCurrentSession(gen) ||
        activeSheetIdRef.current !== targetId ||
        seq !== reqStateRef.current.seq
      )
        return null;
      setError((e as Error).message);
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
        reqStateRef.current.active = false;
        reqStateRef.current.accessEpoch++;
        versionRef.current = null;
        setSheet(null);
      }
      return null;
    } finally {
      if (
        isCurrentSession(gen) &&
        activeSheetIdRef.current === targetId &&
        seq === reqStateRef.current.seq
      ) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const reqState = reqStateRef.current;
    activeSheetIdRef.current = sheetId;
    reqState.seq++;
    reqState.accessEpoch++;
    reqState.active = false;
    versionRef.current = null;
    setLoading(true);
    setSheet(null);
    setError("");
    void load();
    return () => {
      reqState.seq++;
      reqState.accessEpoch++;
      reqState.active = false;
    };
  }, [sheetId, load]);

  // Always refetch on `sheet:changed` (with newer version) or fallback poll so permission and
  // visibility revocations take effect immediately; `SheetRenderer` preserves still-editable drafts.
  useSheetRealtime(sheet?.id, (incomingVersion) => {
    if (
      incomingVersion !== undefined &&
      versionRef.current !== null &&
      incomingVersion <= versionRef.current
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

      {(() => {
        const boundSheetId = sheet.id;
        const boundAccessEpoch = reqStateRef.current.accessEpoch;
        const boundGen = sessionGeneration();
        return (
          <SheetRenderer
            sheet={sheet}
            template={module.sheets}
            fixedTableId={initialTableId}
            onRefreshSheet={load}
            onSheetUpdated={(next) => {
              if (
                !isCurrentSession(boundGen) ||
                !reqStateRef.current.active ||
                activeSheetIdRef.current !== boundSheetId ||
                reqStateRef.current.accessEpoch !== boundAccessEpoch ||
                next.id !== boundSheetId
              ) {
                return;
              }
              setSheet(next);
              versionRef.current = next.version;
            }}
          />
        );
      })()}
    </div>
  );
}
