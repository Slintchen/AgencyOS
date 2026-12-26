import { useEffect, useRef, useState } from "react";
import { FileArchive } from "lucide-react";
import { API, getToken, onSessionChange } from "../api";
import { CocError, CocModal } from "./shared";

type SaveWindow = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
};

// The server writes an uncommented end-of-directory record last. Even if a proxy turns a
// broken upstream stream into a clean EOF, don't commit a partial ZIP to the chosen file.
function checkedZip() {
  const tail = new Uint8Array(22);
  let size = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const last = chunk.subarray(-22);
      tail.copyWithin(0, last.length);
      tail.set(last, 22 - last.length);
      size += chunk.length;
      controller.enqueue(chunk);
    },
    flush() {
      const end = new DataView(tail.buffer);
      if (size < 22 || end.getUint32(0, true) !== 0x06054b50 || end.getUint16(20, true) !== 0)
        throw new Error("完整包下载中断，请重试。");
    },
  });
}

async function saveArchive(id: string, name: string, signal: AbortSignal) {
  // Ask for a destination during the user gesture, not after a potentially long request.
  const file = await (window as SaveWindow).showSaveFilePicker?.({ suggestedName: name });
  signal.throwIfAborted();
  const response = await fetch(`${API}/coc7/scenarios/${id}/archive`, {
    headers: { Authorization: `Bearer ${getToken()}` },
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error?.message || "导出失败，请重试。");
  }
  if (!response.body || response.headers.get("content-type")?.split(";")[0] !== "application/zip")
    throw new Error("未收到完整包，请检查服务版本后重试。");
  const body = response.body.pipeThrough(checkedZip());
  if (file) {
    // pipeTo aborts the writable on disconnect; only a successful close commits the file.
    await body.pipeTo(await file.createWritable(), { signal });
    return;
  }
  const blob = await new Response(body).blob();
  signal.throwIfAborted();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

export function ArchiveDownload({
  id,
  title,
  active,
  secrets,
}: {
  id: string;
  title: string;
  active: boolean;
  secrets: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const cancel = () => pending.current?.abort();
    const unsubscribe = onSessionChange(cancel);
    return () => {
      unsubscribe();
      cancel();
    };
  }, []);

  function close() {
    pending.current?.abort();
    pending.current = null;
    setOpen(false);
    setBusy(false);
    setError("");
  }
  async function save() {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError("");
    const name = title.replace(/[<>:"/\\|?*]/g, "_").slice(0, 70) + "-完整调查记录.zip";
    try {
      await saveArchive(id, name, request.signal);
      if (!request.signal.aborted) setOpen(false);
    } catch (e) {
      if (!request.signal.aborted && !(e instanceof DOMException && e.name === "AbortError"))
        setError(
          e instanceof Error && e.name === "Error" ? e.message : "下载中断或无法保存，请重试。",
        );
      request.abort();
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        <FileArchive size={16} />
        完整包
      </button>
      {open && (
        <CocModal title="导出完整调查记录" close={close}>
          <div className="abyss-form">
            <p>包含你可见的全部频道记录、骰点和图片，不受文本导出的 20,000 条限制。</p>
            <p>
              {active
                ? "调查进行中，不含私聊。"
                : secrets
                  ? "已结团，守密人可导出本桌全部私聊。"
                  : "已结团，仅包含你参与的私聊。"}
              请妥善保管，勿随意转发。
            </p>
            {!active && (
              <p>
                如有工作室复盘，仅附上你可见的已发线索和已生效的裁定摘要（类别、角色名、时间），不含剧本原稿、地图或未裁定的建议。
              </p>
            )}
            <p className="abyss-muted">
              完整解压 ZIP 后打开 index.html 离线阅读，缺失的图片列在 missing.txt 中。
            </p>
            <CocError error={error} />
            <div className="abyss-actions">
              <button type="button" onClick={close}>
                {busy ? "取消下载" : "取消"}
              </button>
              <button
                type="button"
                className="abyss-primary"
                disabled={busy}
                onClick={() => void save()}
              >
                {busy ? "正在打包并下载…" : "下载完整包"}
              </button>
            </div>
          </div>
        </CocModal>
      )}
    </>
  );
}
