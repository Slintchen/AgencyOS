import * as React from "react";
import { ApiError } from "../api";
import { createOperationId } from "../platform/api";
import { noRelease, ReleasePicker, type ReleaseChoice } from "../platform/ReleasePicker";
import { takeRelease, validStudioId } from "../platform/versions";

export function investigationPrefill(handoff: string | null): ReleaseChoice {
  if (handoff === null) return noRelease;
  const id = takeRelease("coc7", handoff);
  return id ? { mode: "selected", id } : { mode: "expired", id: "" };
}

// The key includes the password and the keeper's private notes. Keep it only in
// this open form, never in the reusable recruitment draft or the request itself.
export type LaunchOperation = { key: string; id: string };

export function prepareInvestigation(
  fields: object,
  choice: ReleaseChoice,
  supported: boolean,
  canLaunch: boolean,
  previous?: LaunchOperation,
) {
  const denied = "当前账号没有新的开桌权限。若刚才未收到结果，请保持原提交内容重试。";
  if (choice.mode === "none") {
    if (!canLaunch) throw Error(denied);
    return { body: fields, operation: undefined };
  }
  if (!supported || choice.mode === "expired")
    throw Error("工作室选版不可用，请重新选择或明确改开普通桌。");
  const scenarioReleaseId = choice.id.trim().toLowerCase();
  if (!validStudioId(scenarioReleaseId))
    throw Error("请填写完整的发布号（UUID），或选择不绑定剧本。");
  const request = { ...fields, scenarioReleaseId };
  const key = JSON.stringify(request);
  // A lost response may already have spent the last grant. Only an unchanged
  // replay can recover that table without starting a new investigation.
  const retry = previous?.key === key;
  if (!canLaunch && !retry) throw Error(denied);
  const operation = retry ? previous : { key, id: createOperationId() };
  return { body: { ...request, operationId: operation.id }, operation };
}

export function launchFailure(error: unknown) {
  if (error instanceof ApiError) {
    if (!error.status || error.status >= 500 || error.code === "COC_BUSY")
      return "尚未确认是否已发布。请保持表单不变，稍后再次点击「发布调查启事」找回原桌；改动后提交会发起新调查。";
    if (error.code === "COC_OPERATION_CONFLICT")
      return "该操作编号已用于不同的调查，请先核对已发布的启事。";
    if (error.code === "STUDIO_NOT_FOUND" || error.code === "STUDIO_MODULE")
      return "所选发布版不可用，请重新选择本人在此模块的版本，或明确改开普通桌。";
  }
  return error instanceof Error ? error.message : "未能发布调查启事。";
}

type Props = {
  choice: ReleaseChoice;
  choose: (next: ReleaseChoice) => void;
  supported: boolean;
  catalog: boolean;
  loading: boolean;
  busy: boolean;
  refresh: () => void;
};

export function StudioLaunch({
  choice,
  choose,
  supported,
  catalog,
  loading,
  busy,
  refresh,
}: Props) {
  const [open, setOpen] = React.useState(choice.mode !== "none");
  if (!supported) {
    if (choice.mode === "none") return null;
    return (
      <div className="coc-studio-launch" role="alert">
        {loading ? "正在确认工作室支持…" : "此服务器暂不支持工作室选版。未改为普通桌。"}
        <div className="abyss-actions">
          <button type="button" onClick={refresh} disabled={loading || busy}>
            重试读取
          </button>
          <button type="button" onClick={() => choose(noRelease)} disabled={busy}>
            改开普通桌
          </button>
        </div>
      </div>
    );
  }
  return (
    <details
      className="coc-studio-launch"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        工作室剧本（选填）
        {choice.mode !== "none" && (
          <span>
            {choice.mode === "expired" || !choice.id.trim() ? " · 待重新选择" : " · 已选版"}
          </span>
        )}
      </summary>
      {open && (
        <>
          <p>
            选版信息仅供守密人核对，发布启事后不能换版。公开名称和简介由你填写，不会从原稿复制。
          </p>
          <ReleasePicker
            moduleId={catalog ? "coc7" : undefined}
            choice={choice}
            choose={(next) => {
              // Without a catalog the shared field treats erasing the input as
              // opting out. Here an intended binding needs explicit cancellation.
              if (!catalog && choice.mode !== "expired" && next.mode === "none")
                choose({ mode: "manual", id: "" });
              else choose(next);
            }}
            disabled={busy}
          />
          {!catalog && choice.mode !== "none" && choice.mode !== "expired" && (
            <button type="button" onClick={() => choose(noRelease)} disabled={busy}>
              改开普通桌
            </button>
          )}
        </>
      )}
    </details>
  );
}
