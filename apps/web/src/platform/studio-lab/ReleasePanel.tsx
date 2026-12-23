import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Copy, X } from "lucide-react";
import { ApiError, onSessionChange } from "../../api";
import type { Draft } from "./local";
import { loadTargets, prepareRelease, type Target } from "./release/publication";
import "./release/panel.css";

function withTimeout(signal: AbortSignal, ms: number) {
  return typeof AbortSignal.any === "function" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.any([signal, AbortSignal.timeout(ms)])
    : signal;
}

function message(error: unknown) {
  if (error instanceof ApiError && error.status === 401) return "登录已过期，请重新登录后再发布。";
  if (error instanceof SyntaxError) return "服务器响应无效，无法确认结果。";
  return error instanceof Error ? error.message : "无法完成请求，请稍后重试。";
}

function Published({ id, target, close }: { id: string; target: Target; close: () => void }) {
  const [note, setNote] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      setNote("发布号已复制。");
    } catch {
      setNote("请选中上方发布号，手动复制。");
    }
  }
  return (
    <>
      <p role="status">已为「{target.name}」发布只读版本。本机工程仍可编辑，不会影响该版本。</p>
      <strong>私有剧本发布号</strong>
      <code className="release-id" tabIndex={0}>
        {id}
      </code>
      <p>
        请保存发布号。使用同一账号在此模块「发起新桌」时，粘贴到「私有剧本发布号（选填）」即可复用。仍需开桌权限。
      </p>
      <p role="status">{note}</p>
      <div className="export-actions">
        <button onClick={close}>继续编辑</button>
        <a
          className="outline"
          href={`/workspace/modules/${encodeURIComponent(target.id)}/tables?create=1`}
        >
          前往开桌表单
        </a>
        <button className="primary" onClick={copy} autoFocus>
          <Copy aria-hidden />
          复制发布号
        </button>
      </div>
    </>
  );
}

export function ReleasePanel({ draft, close }: { draft: Draft; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [targets, setTargets] = useState<Target[]>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [published, setPublished] = useState("");
  const target = targets?.find((m) => m.id === selected) ?? targets?.[0];
  const plan = useMemo(() => prepareRelease(draft, target), [draft, target]);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    const unsubscribe = onSessionChange(() => {
      controller.abort();
      setTargets([]);
      setPublished("");
      setBusy(false);
      setError("登录状态已改变，请关闭面板并重新确认发布。");
    });
    loadTargets(withTimeout(signal, 30_000)).then(
      (list) => {
        if (!signal.aborted) setTargets(list);
      },
      (e) => {
        if (signal.aborted) return;
        setError(message(e));
        setTargets([]);
      },
    );
    return () => {
      controller.abort();
      unsubscribe();
      element.close();
    };
  }, []);

  const blocked = !target || !!plan.issues.length || busy;
  async function confirm() {
    const signal = request.current?.signal;
    if (blocked || !signal || signal.aborted) return;
    setError("");
    setBusy(true);
    try {
      const result = await plan.confirm(withTimeout(signal, 90_000));
      if (!signal.aborted) setPublished(result.id);
    } catch (e) {
      if (!signal.aborted) {
        const uncertain =
          !plan.uploaded && (!(e instanceof ApiError) || !e.status || e.status >= 500);
        setError(message(e) + (uncertain ? " 未确认草稿是否已保存，再次上传可能产生副本。" : ""));
      }
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="release-panel"
      aria-label="发布私有快照"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <strong>发布私有快照</strong>
        <button aria-label="关闭" disabled={busy} onClick={close}>
          <X />
        </button>
      </header>
      <p>
        《{draft.title}》 · {draft.chapters.length} 章 · {draft.library.length} 项资源
      </p>
      {published && target ? (
        <Published id={published} target={target} close={close} />
      ) : (
        <>
          <p>
            {plan.uploaded
              ? "重试时将从已上传的个人草稿生成只读版本。"
              : "确认后将整稿上传到当前账号，新建个人草稿并生成只读版本。"}
            不加入书架、不分享、不自动开桌。
          </p>
          <div className="release-scope">
            <p>
              <strong>主持：</strong>
              用此版本开桌后，所有主持（含接任者）可读全稿，包括大纲、附录、主持笔记、演出提示和全部资源（含未关联项）。
            </p>
            <p>
              <strong>地图：</strong>实桌地图工程及其中的 PNG
              切片随稿上传，资源库中单独添加的配图不上传。主持需在招募时另行部署，实桌事件每桌仅触发一次。
            </p>
            <p>
              <strong>玩家：</strong>
              开团后可读当前章编号、标题、公开描述、人物对白、分支选项，以及公开资源的编号、名称、类型与说明。
            </p>
          </div>
          {target && (
            <label className="release-target">
              规则模块
              <select
                value={target.id}
                disabled={busy || plan.uploaded}
                onChange={(event) => {
                  setSelected(event.target.value);
                  setError("");
                }}
              >
                {targets?.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div aria-live="polite">
            {!targets ? (
              <p>正在检查可用模块和扩展，尚未上传剧本…</p>
            ) : plan.issues.length ? (
              <div className="release-error">
                <strong>
                  {target ? "发布前请修正" : "本机预检（未确认模块）发现"} {plan.issues.length}{" "}
                  项问题
                  {plan.issues.length > 10 && "（显示前 10 项）"}
                </strong>
                <ul>
                  {plan.issues.slice(0, 10).map((issue, i) => (
                    <li key={i}>{issue}</li>
                  ))}
                </ul>
              </div>
            ) : target && !error && !busy ? (
              <p>本机检查通过。发布时服务器会再次校验。</p>
            ) : null}
          </div>
          {error && (
            <p role="alert" className="release-error">
              {plan.uploaded && "个人草稿已上传，发布结果未确认。"}
              {error}
            </p>
          )}
          <div className="export-actions">
            <button className="outline" disabled={busy} onClick={close}>
              返回编辑
            </button>
            <button className="primary" disabled={blocked} onClick={confirm}>
              {busy ? "正在发布…" : plan.uploaded ? "重试发布" : "确认上传并发布"}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
