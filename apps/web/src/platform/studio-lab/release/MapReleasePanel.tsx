import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Draft } from "../local";
import { ReleasePanel as PreparedPanel } from "../ReleasePanel";
import { projectReleaseMaps } from "./mapProjection";

type Props = { draft: Draft; close: () => void };

export function ReleasePanel(props: Props) {
  return props.draft.library.some((r) => r.mapSource !== undefined || r.mapUse !== undefined) ? (
    <MapReleasePanel {...props} />
  ) : (
    <PreparedPanel {...props} />
  );
}

function MapReleasePanel({ draft, close }: Props) {
  const request = useMemo(() => ({ draft }), [draft]);
  const [result, setResult] = useState<
    { request: typeof request } & ({ copy: Draft } | { error: string })
  >();
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // Let a StrictMode cleanup retire the first attempt before decoding any images.
    queueMicrotask(async () => {
      if (signal.aborted) return;
      try {
        const copy = await projectReleaseMaps(request.draft, signal);
        if (!signal.aborted) setResult({ request, copy });
      } catch (error) {
        if (!signal.aborted)
          setResult({
            request,
            error: error instanceof Error ? error.message : "无法准备地图，请返回编辑。",
          });
      }
    });
    return () => controller.abort();
  }, [request]);

  // Never leave the previous copy (or its upload/retry state) mounted on a new draft.
  const current = result?.request === request ? result : undefined;
  return current && "copy" in current ? (
    <PreparedPanel
      draft={current.copy}
      close={close}
      referenceEffects={draft.library.some((r) => r.mapUse === "reference" && r.mapEffects?.length)}
    />
  ) : (
    <Preparation close={close} error={current?.error} />
  );
}

function Preparation({ close, error }: Pick<Props, "close"> & { error?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} className="release-panel" aria-label="发布私有快照" onCancel={close}>
      <header>
        <strong>发布私有快照</strong>
      </header>
      {error ? (
        <p className="release-error" role="alert">
          本机预检未通过，未上传剧本。{error}
        </p>
      ) : (
        <p role="status">正在本机准备随稿地图，未上传剧本。创作参考不生成实桌模板。</p>
      )}
      <button type="button" className="outline" onClick={close}>
        返回编辑
      </button>
    </dialog>
  );
}
