import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { api, isCurrentSession, sessionGeneration } from "../../../api";
import { createOperationId } from "../../api";
import { localCharacter } from "../../sheets/creation/edit";
import type { Sheet } from "../../types";

type Props = {
  moduleId: string;
  userId: string;
  edition: string;
  frame: RefObject<HTMLIFrameElement | null>;
  sheet: Sheet;
  localId: string;
  disabled: boolean;
  reload: () => void;
};
type Original = { version: number; json: string | null; updatedAt?: string };
type Action = "read" | "save" | "clear" | "restore";

function editor(
  target: Window,
  localId: string,
  edition: string,
  signal: AbortSignal,
  json?: string,
) {
  const request = createOperationId();
  return new Promise<{ localId: string; json?: string }>((resolve, reject) => {
    function stop() {
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", cancel);
      clearTimeout(timer);
    }
    function cancel() {
      stop();
      reject(Error("未能确认编辑器状态，请重新打开并核对本机角色簿。"));
    }
    function receive(event: MessageEvent) {
      const data = event.data;
      if (
        event.origin !== location.origin ||
        event.source !== target ||
        data?.type !== "agencyos:card-v1" ||
        data.request !== request
      )
        return;
      stop();
      if (typeof data.error === "string") return reject(Error(data.error));
      const card = data.card;
      if (
        card?.edition !== edition ||
        typeof card.localId !== "string" ||
        !card.localId ||
        card.localId.length > 256 ||
        (json === undefined
          ? card.localId !== localId || typeof card.json !== "string"
          : card.localId === localId)
      )
        return cancel();
      resolve(card);
    }
    const timer = window.setTimeout(cancel, 20000);
    signal.addEventListener("abort", cancel, { once: true });
    window.addEventListener("message", receive);
    target.postMessage(
      {
        type: "agencyos:read-v1",
        action: json === undefined ? "backup" : "restore",
        request,
        localId,
        json,
      },
      location.origin,
    );
  });
}

export function PrivateCard({
  moduleId,
  userId,
  edition,
  frame,
  sheet,
  localId,
  disabled,
  reload,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [remote, setRemote] = useState<Original>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState<Action>();
  const [gen] = useState(sessionGeneration);
  useLayoutEffect(() => {
    if (disabled) dialog.current?.close();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [sheet.id, userId, localId, disabled]);

  async function run(action: Action) {
    const target = frame.current?.contentWindow;
    if (
      !target ||
      pending.current ||
      disabled ||
      !isCurrentSession(gen) ||
      sheet.owner.id !== userId ||
      !sheet.access.owner ||
      sheet.snapshot ||
      sheet.module !== moduleId
    )
      return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    const valid = () =>
      !signal.aborted && isCurrentSession(gen) && target === frame.current?.contentWindow;
    const path = `/${encodeURIComponent(moduleId)}/sheets/${encodeURIComponent(sheet.id)}/original`;
    setBusy(true);
    setMessage("");
    setConfirm(undefined);
    try {
      if (action !== "read" && !remote) throw Error("请先读取原稿状态。");
      if (action === "restore" && remote?.json) {
        const restored = await editor(target, localId, edition, signal, remote.json);
        if (!valid()) return;
        if (localCharacter(userId, sheet, restored.localId) !== restored.localId)
          throw Error("副本已写入本机，但无法关联桌卡。请检查浏览器存储设置。");
        reload();
        return;
      }
      let body: string | undefined;
      if (action === "clear" || action === "save") {
        const json =
          action === "save" ? (await editor(target, localId, edition, signal)).json : null;
        if (!valid()) return;
        body = JSON.stringify({ version: remote?.version, sheetVersion: sheet.version, json });
        const bytes = new TextEncoder().encode(body).length;
        if (bytes > 8 * 1024 * 1024)
          throw Error("上传请求超过 8 MiB，请先在本机导出备份或缩小图片。");
        if (bytes > 4 * 1024 * 1024 && !window.confirm("原稿超过 4 MiB，仍要上传完整内容吗？"))
          return;
      }
      const value = await api<Original>(path, {
        method: body ? "PUT" : "GET",
        body,
        signal,
        cache: "no-store",
      });
      if (!valid()) return;
      if (
        !Number.isSafeInteger(value?.version) ||
        value.version < 0 ||
        (value.json !== null &&
          (typeof value.json !== "string" || JSON.parse(value.json)?.edition !== edition)) ||
        (value.updatedAt !== undefined && !Number.isFinite(Date.parse(value.updatedAt)))
      )
        throw Error("原稿数据异常，请重新读取。");
      setRemote(value);
      if (body)
        setMessage(
          action === "save" ? "已保存私有原稿，桌卡未变。" : "已清除服务器原稿。本机角色仍在。",
        );
    } catch (e) {
      if (valid()) {
        setRemote(undefined);
        setMessage((e as Error).message);
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <>
      <button
        className="p-btn small"
        disabled={disabled}
        onClick={() => {
          dialog.current?.showModal();
          void run("read");
        }}
      >
        私有原稿
      </button>
      <dialog
        className="workshop-review"
        ref={dialog}
        aria-label="私有原稿"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => {
          setRemote(undefined);
          setConfirm(undefined);
          setMessage("");
          setBusy(false);
        }}
      >
        <h2>
          {sheet.name} · {edition} 版
        </h2>
        <p>
          完整原稿包括角色笔记、图片、装备和已选词条。仅本人可取回，不会写入桌卡或分享给主持。其他设备需手动取回。
        </p>
        {remote && (
          <p>
            {remote.json
              ? `服务器原稿 · 第 ${remote.version} 版 · ${new Date(remote.updatedAt!).toLocaleString()}`
              : "服务器暂无原稿"}
          </p>
        )}
        <p role="status">{busy ? "正在核对原稿…" : message}</p>
        {!busy && confirm && (
          <p>
            {confirm === "restore"
              ? "取回后将新建本机副本，并将桌卡关联到副本。原角色仍保留。"
              : confirm === "save"
                ? "将当前本机角色完整上传，替换服务器原稿。请确认本机改动已保存。"
                : "清除后无法从服务器取回，请先保留本机副本。"}
          </p>
        )}
        <div className="p-actions">
          <button
            className="p-btn small ghost"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            关闭
          </button>
          {confirm ? (
            <>
              <button className="p-btn small" onClick={() => setConfirm(undefined)}>
                取消
              </button>
              <button className="p-btn small" disabled={busy} onClick={() => void run(confirm)}>
                {confirm === "save" ? "确认上传" : confirm === "restore" ? "确认取回" : "确认清除"}
              </button>
            </>
          ) : !remote ? (
            <button className="p-btn small" disabled={busy} onClick={() => void run("read")}>
              重新读取
            </button>
          ) : (
            <>
              {remote.json && (
                <>
                  <button
                    className="p-btn small ghost"
                    disabled={busy}
                    onClick={() => setConfirm("clear")}
                  >
                    清除原稿
                  </button>
                  <button
                    className="p-btn small"
                    disabled={busy}
                    onClick={() => setConfirm("restore")}
                  >
                    取回为副本
                  </button>
                </>
              )}
              <button className="p-btn small" disabled={busy} onClick={() => setConfirm("save")}>
                保存完整原稿
              </button>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
