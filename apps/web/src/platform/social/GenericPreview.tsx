import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { isCurrentSession } from "../../api";
import { useAuth } from "../../Auth";
import { hasSupportedSheets } from "../../module-ui/registry";
import { joinTable } from "../api";
import { GenericJoinForm, type JoinChoice } from "../GenericJoinForm";
import { usePlatform } from "../PlatformProvider";
import { supportsMulticlass, tableSeats } from "../rule-sets";
import { isCustomTroupeModule } from "../troupe/types";
import { useSocialEnabled, type Preview } from "./api";

type Props = { data: Preview; onClose: () => void };

export default function GenericPreview({ data, onClose }: Props) {
  const { sessionGen, user } = useAuth();
  return (
    <PreviewJoin
      key={`${sessionGen}:${user?.id}:${data.room.id}:${data.expiresAt}`}
      data={data}
      onClose={onClose}
    />
  );
}

function PreviewJoin({ data, onClose }: Props) {
  const { room } = data;
  const { sessionGen } = useAuth();
  const { moduleById, loading, hasCapability } = usePlatform();
  const social = useSocialEnabled();
  const navigate = useNavigate();
  const module = moduleById(room.module);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const table = useMemo(
    () => ({ module: room.module, allowMulticlass: data.allowMulticlass, private: data.private }),
    [room.module, data.allowMulticlass, data.private],
  );

  if (!module && loading) return <p role="status">正在读取模块信息…</p>;
  if (
    !social ||
    !module?.tables.generic ||
    module.state !== "running" ||
    !hasCapability("tables.generic-v1")
  ) {
    return (
      <div className="p-alert warn" role="alert">
        当前模块或服务端暂不支持邀请入桌。
      </div>
    );
  }
  const sheets = hasSupportedSheets(module);
  const seats = tableSeats(
    isCustomTroupeModule(module) ? null : module.sheets,
    room.ruleSet,
    sheets && hasCapability("tables.rule-sets-v1"),
  );
  if (seats.error)
    return (
      <div className="p-alert warn" role="alert">
        {seats.error}
      </div>
    );
  const multiclass = supportsMulticlass(module, hasCapability);

  async function join(choice: JoinChoice) {
    if (busy || !isCurrentSession(sessionGen)) return;
    if (!data.admission || Date.parse(data.expiresAt) <= Date.now()) {
      setError("报名预览已过期，请重新打开邀请或输入邀请码。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await joinTable(room.id, { ...choice, admission: data.admission });
      if (!live.current || !isCurrentSession(sessionGen)) return;
      onClose();
      navigate(`/workspace/tables/${encodeURIComponent(room.id)}`);
    } catch (err) {
      if (!live.current || !isCurrentSession(sessionGen)) return;
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      {multiclass && <p>{data.allowMulticlass ? "允许兼职" : "不允许兼职"}</p>}
      {data.private && <p>公开 · 需密码。收到邀请后仍需输入房间密码。</p>}
      {error && (
        <div className="p-alert error" role="alert">
          {error}
        </div>
      )}
      <GenericJoinForm
        table={table}
        seatedKind={sheets ? seats.player : undefined}
        multiclass={multiclass}
        busy={busy}
        onJoin={join}
        preview
      />
    </>
  );
}
