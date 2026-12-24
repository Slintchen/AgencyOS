import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, isCurrentSession } from "../../../api";
import { useAuth } from "../../../Auth";
import { hasDungeonOverview, hasSupportedSheets } from "../../../module-ui/registry";
import { usePlatform } from "../../PlatformProvider";
import { readLog, type AdventureLog } from "./api";
import { Journal } from "./Journal";
import "./overview.css";

export default function DungeonOverview() {
  const { moduleId } = useParams();
  const { user, sessionGen, meLoaded } = useAuth();
  const { moduleById, loading, refreshModules, error } = usePlatform();
  const module = moduleById(moduleId);
  if (loading && !module)
    return (
      <div className="p-empty" role="status">
        正在读取模块信息…
      </div>
    );
  if (
    !user ||
    !isCurrentSession(sessionGen) ||
    !moduleId ||
    !module ||
    !hasDungeonOverview(module)
  ) {
    return (
      <div className="p-empty">
        <h3>{error ? "暂时无法读取模块信息" : "当前模块未开放冒险总览"}</h3>
        {error && (
          <button className="p-btn" type="button" onClick={() => void refreshModules()}>
            重新读取
          </button>
        )}
        <Link className="p-btn" to="/workspace">
          返回模块大厅
        </Link>
      </div>
    );
  }
  return (
    <PersonalLog
      key={`${sessionGen}:${user.id}:${moduleId}`}
      moduleId={moduleId}
      generation={sessionGen}
      name={user.displayName}
      canLaunch={meLoaded && user.canLaunch.includes(moduleId)}
      sheets={hasSupportedSheets(module)}
    />
  );
}

function PersonalLog({
  moduleId,
  generation,
  ...profile
}: {
  moduleId: string;
  generation: number;
  name: string;
  canLaunch: boolean;
  sheets: boolean;
}) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<AdventureLog | string | null>(null);
  const refresh = () => {
    setResult(null);
    setRevision((number) => number + 1);
  };
  useEffect(() => {
    if (!isCurrentSession(generation)) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isCurrentSession(generation);
    void readLog(moduleId, controller.signal).then(
      (log) => {
        if (current()) setResult(log);
      },
      (error) => {
        if (current())
          setResult(
            error instanceof ApiError && error.status === 404
              ? "当前服务器未开放冒险总览。"
              : "暂时无法读取冒险记录，请重试。",
          );
      },
    );
    return () => controller.abort();
  }, [generation, moduleId, revision]);

  if (!result)
    return (
      <div className="p-empty" role="status">
        正在翻开冒险手记…
      </div>
    );
  if (typeof result === "string") {
    return (
      <div className="p-empty">
        <p role="alert">{result}</p>
        <button type="button" className="p-btn primary" onClick={refresh}>
          重新读取
        </button>
        <Link className="p-btn" to={`/workspace/modules/${encodeURIComponent(moduleId)}/tables`}>
          前往桌列表
        </Link>
      </div>
    );
  }
  return <Journal log={result} moduleId={moduleId} refresh={refresh} {...profile} />;
}
