import * as React from "react";
import { isCurrentSession, sessionGeneration } from "../api";
import { listReleases, type ReleaseSummary } from "./versions";

export type ReleaseChoice =
  { mode: "none" | "expired"; id: "" } | { mode: "selected" | "manual"; id: string };
export const noRelease: ReleaseChoice = { mode: "none", id: "" };

type FieldProps = {
  choice: ReleaseChoice;
  choose: (choice: ReleaseChoice) => void;
  disabled: boolean;
};

type Catalog = {
  items: ReleaseSummary[];
  nextBefore?: string;
  loading: boolean;
  error: boolean;
};

// Keep the cursor and previously loaded pages local to one keyed account/module/draft.
export function useReleaseCatalog(moduleId: string, draftId?: string) {
  const [catalog, setCatalog] = React.useState<Catalog>({ items: [], loading: true, error: false });
  const [request, setRequest] = React.useState<{ before?: string }>({});

  React.useEffect(() => {
    const controller = new AbortController();
    const gen = sessionGeneration();
    const current = () => !controller.signal.aborted && isCurrentSession(gen);
    setCatalog((prev) => ({ ...prev, loading: true, error: false }));
    void listReleases(moduleId, controller.signal, { draftId, before: request.before }).then(
      (page) => {
        if (!current()) return;
        setCatalog((prev) => ({
          items: request.before ? [...prev.items, ...page.items] : page.items,
          nextBefore: page.nextBefore,
          loading: false,
          error: false,
        }));
      },
      () => {
        if (current()) setCatalog((prev) => ({ ...prev, loading: false, error: true }));
      },
    );
    return () => controller.abort();
  }, [moduleId, draftId, request]);

  return { ...catalog, loadMore: () => setRequest({ before: catalog.nextBefore }) };
}

function CatalogPicker({ moduleId, ...props }: FieldProps & { moduleId: string }) {
  const catalog = useReleaseCatalog(moduleId);
  return <ReleaseField {...props} catalog={catalog} />;
}

export function ReleasePicker({ moduleId, ...props }: FieldProps & { moduleId?: string }) {
  return moduleId ? <CatalogPicker moduleId={moduleId} {...props} /> : <ReleaseField {...props} />;
}

function label(item: ReleaseSummary) {
  return `${item.title} · r${item.revision} · 首章：${item.firstChapterTitle}`;
}

export function ReleaseField({
  catalog,
  choice,
  choose,
  disabled,
}: FieldProps & { catalog?: Catalog & { loadMore: () => void } }) {
  const selected = catalog?.items.find((item) => item.id === choice.id);
  const manual = !catalog || choice.mode === "manual";
  const offPage = catalog && choice.mode === "selected" && !selected;
  const expired = choice.mode === "expired";
  return (
    <div className="p-field release-picker">
      {expired && (
        <div className="p-alert error" role="alert">
          工作室选版已失效，{catalog ? "请重新选择版本或手填发布号。" : "请手填发布号。"}
          <button
            type="button"
            className="p-btn small"
            disabled={disabled}
            onClick={() => choose(noRelease)}
          >
            改开普通桌
          </button>
        </div>
      )}
      {catalog ? (
        <>
          <label htmlFor="new-table-edition">私有剧本（选填）</label>
          <div className="release-picker-row">
            <select
              id="new-table-edition"
              className="p-select"
              value={manual || expired ? choice.mode : choice.id}
              disabled={disabled}
              aria-describedby="new-table-release-help"
              onChange={(event) => {
                const id = event.target.value;
                if (!id) choose(noRelease);
                else if (id === "manual") choose({ mode: "manual", id: "" });
                else choose({ mode: "selected", id });
              }}
            >
              {expired && (
                <option value="expired" disabled>
                  请重新选择
                </option>
              )}
              <option value="">不绑定剧本</option>
              <option value="manual">手填发布号</option>
              {offPage && <option value={choice.id}>工作室所选版本 · {choice.id}</option>}
              {catalog.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {label(item)} · {item.id.slice(0, 8)}
                </option>
              ))}
            </select>
            {(catalog.nextBefore || catalog.error) && (
              <button
                type="button"
                className="p-btn small"
                disabled={disabled || catalog.loading}
                onClick={catalog.loadMore}
              >
                {catalog.error ? "重试读取" : "加载更早版本"}
              </button>
            )}
          </div>
          {catalog.loading ? (
            <small role="status">正在读取发布记录…</small>
          ) : catalog.error ? (
            <small role="alert">暂时无法读取发布记录，可重试或手填发布号。</small>
          ) : !catalog.items.length && !offPage ? (
            <small>你还没有在本模块发布剧本。</small>
          ) : null}
        </>
      ) : (
        <label htmlFor="new-table-release">私有剧本发布号（选填）</label>
      )}
      {manual && (
        <input
          id="new-table-release"
          className="p-input"
          aria-label={catalog ? "私有剧本发布号" : undefined}
          value={choice.id}
          onChange={(event) => {
            const id = event.target.value;
            choose(!catalog && !id ? noRelease : { mode: "manual", id });
          }}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          required={!!catalog}
          aria-describedby="new-table-release-help"
          placeholder={catalog ? "粘贴剧本工作室的发布号" : "粘贴剧本工作室的发布号，留空不绑定"}
        />
      )}
      <small id="new-table-release-help">
        {catalog && manual && !choice.id.trim() && <strong>开普通桌请选择「不绑定剧本」。 </strong>}
        {selected && <strong>{label(selected)}。 </strong>}
        {offPage && <strong>发布号：{choice.id}。 </strong>}
        仅限本人在本模块的发布版。每桌从首章独立开始，地图需另行部署。移交主持后，新主持也能阅读完整剧本和主持笔记。
      </small>
    </div>
  );
}
