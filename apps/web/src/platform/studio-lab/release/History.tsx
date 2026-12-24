import * as React from "react";
import { Copy } from "lucide-react";
import { isCurrentSession, sessionGeneration } from "../../../api";
import { useReleaseCatalog } from "../../ReleasePicker";
import { launchUrl } from "../../versions";
import type { Edition, Target } from "./publication";

function useLaunch() {
  const [session] = React.useState(sessionGeneration);
  const [error, setError] = React.useState("");
  function launch(module: string, id: string) {
    if (!isCurrentSession(session)) return;
    try {
      window.location.assign(launchUrl(module, id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法预填，请手动复制发布号。");
    }
  }
  return { launch, error };
}

export function Published({
  edition,
  target,
  close,
}: {
  edition: Edition;
  target: Target;
  close: () => void;
}) {
  const [note, setNote] = React.useState("");
  const { launch, error } = useLaunch();
  async function copy() {
    try {
      await navigator.clipboard.writeText(edition.id);
      setNote("发布号已复制。");
    } catch {
      setNote("请选中上方发布号，手动复制。");
    }
  }
  return (
    <>
      <p role="status">
        已为「{target.name}」发布只读版本 r{edition.revision}
        。本机工程仍可编辑，已开桌的版本和进度不变。
      </p>
      <strong>私有剧本发布号</strong>
      <code className="release-id" tabIndex={0}>
        {edition.id}
      </code>
      <p>
        前往开桌表单将预填此版本，不会自动开桌。也可用同一账号在此模块「发起新桌」时选择「手填发布号」。仍需开桌权限。
      </p>
      {error && (
        <p role="alert" className="release-error">
          {error}
        </p>
      )}
      <p role="status">{note}</p>
      <div className="export-actions">
        <button onClick={close}>继续编辑</button>
        <button className="outline" onClick={() => launch(target.id, edition.id)}>
          前往开桌表单
        </button>
        <button className="primary" onClick={copy} autoFocus>
          <Copy aria-hidden />
          复制发布号
        </button>
      </div>
    </>
  );
}

export function HistoryList({
  catalog,
  disabled,
}: {
  catalog: ReturnType<typeof useReleaseCatalog>;
  disabled: boolean;
}) {
  const { launch, error } = useLaunch();
  return (
    <details className="release-history">
      <summary>历史发布版</summary>
      <p>仅预填新桌表单，不上传本机稿，不改变旧桌。新桌从所选版本的首章开始。</p>
      {error && (
        <p role="alert" className="release-error">
          {error}
        </p>
      )}
      {catalog.items.map((item) => (
        <div className="release-row" key={item.id}>
          <div>
            <strong>
              {item.title} · r{item.revision} · 首章：{item.firstChapterTitle}
            </strong>
            <code tabIndex={0}>{item.id}</code>
          </div>
          <button
            type="button"
            className="outline"
            disabled={disabled}
            onClick={() => launch(item.module, item.id)}
          >
            用此版开桌
          </button>
        </div>
      ))}
      {catalog.loading ? (
        <p role="status">正在读取历史发布版…</p>
      ) : catalog.error ? (
        <p role="alert">无法读取历史发布版，仍可在开桌时手填发布号。</p>
      ) : !catalog.items.length ? (
        <p>这份草稿尚无发布版。</p>
      ) : null}
      {!catalog.loading && (catalog.error || catalog.nextBefore) && (
        <button type="button" disabled={disabled} onClick={catalog.loadMore}>
          {catalog.error ? "重试读取" : "加载更早版本"}
        </button>
      )}
    </details>
  );
}

// Parent keys this component by draft and phase; after a freeze, reread the first page.
export function ReleaseHistory({
  module,
  draftId,
  disabled,
}: {
  module: string;
  draftId: string;
  disabled: boolean;
}) {
  const catalog = useReleaseCatalog(module, draftId);
  return <HistoryList catalog={catalog} disabled={disabled} />;
}
