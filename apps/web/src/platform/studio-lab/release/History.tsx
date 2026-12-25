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

function useCopy() {
  const [note, setNote] = React.useState("");
  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setNote("发布号已复制。");
    } catch {
      setNote("请选中发布号，手动复制。");
    }
  }
  return { copy, note };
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
  const { copy, note } = useCopy();
  const { launch, error } = useLaunch();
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
      {target.launch === "generic" ? (
        <p>
          前往开桌表单将预填此版本，不会自动开桌。也可用同一账号在此模块「发起新桌」时选择「手填发布号」。仍需开桌权限。
        </p>
      ) : (
        <p>
          请使用同一账号在「{target.name}」内选择此版本或使用发布号。开桌方式和权限由该模块决定。
        </p>
      )}
      {error && (
        <p role="alert" className="release-error">
          {error}
        </p>
      )}
      <p role="status">{note}</p>
      <div className="export-actions">
        <button onClick={close}>继续编辑</button>
        {target.launch === "generic" && (
          <button className="outline" onClick={() => launch(target.id, edition.id)}>
            前往开桌表单
          </button>
        )}
        <button className="primary" onClick={() => copy(edition.id)} autoFocus>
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
  launch: mode,
}: {
  catalog: ReturnType<typeof useReleaseCatalog>;
  disabled: boolean;
  launch: Target["launch"];
}) {
  const { launch, error } = useLaunch();
  const { copy, note } = useCopy();
  return (
    <details className="release-history">
      <summary>历史发布版</summary>
      <p>
        {mode === "generic"
          ? "仅预填新桌表单，不上传本机稿，不改变旧桌。新桌从所选版本的首章开始。"
          : "复制发布号，在对应模块内开桌。不会更改旧桌。"}
      </p>
      {note && <p role="status">{note}</p>}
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
            onClick={() => (mode === "generic" ? launch(item.module, item.id) : copy(item.id))}
          >
            {mode === "generic" ? "用此版开桌" : "复制发布号"}
          </button>
        </div>
      ))}
      {catalog.loading ? (
        <p role="status">正在读取历史发布版…</p>
      ) : catalog.error ? (
        <p role="alert">无法读取历史发布版，请稍后重试。</p>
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
  launch,
  draftId,
  disabled,
}: {
  module: string;
  launch: Target["launch"];
  draftId: string;
  disabled: boolean;
}) {
  const catalog = useReleaseCatalog(module, draftId);
  return <HistoryList catalog={catalog} disabled={disabled} launch={launch} />;
}
