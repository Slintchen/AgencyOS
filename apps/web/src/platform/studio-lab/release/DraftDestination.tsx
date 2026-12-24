import * as React from "react";
import type { DraftSummary } from "./publication";

type Props = {
  drafts?: DraftSummary[];
  existing?: DraftSummary;
  disabled: boolean;
  confirmed: boolean;
  select: (draft?: DraftSummary) => void;
  confirm: (checked: boolean) => void;
};

export function DraftDestination({
  drafts,
  existing,
  disabled,
  confirmed,
  select,
  confirm,
}: Props): React.ReactElement {
  return (
    <>
      <label className="release-target">
        发布到
        <select
          disabled={disabled || !drafts}
          value={existing?.id ?? ""}
          onChange={(event) => select(drafts?.find((d) => d.id === event.target.value))}
        >
          <option value="">新建个人草稿</option>
          {drafts?.map((draft) => (
            <option key={draft.id} value={draft.id}>
              {draft.title} · r{draft.revision} · {draft.id}
            </option>
          ))}
        </select>
      </label>
      {existing && (
        <div className="release-replace">
          <p>
            将整稿替换《{existing.title}》 · r{existing.revision}
            ，包括标题、全部章节和资源。未发布的改动将被覆盖，已发布版本和旧桌不变。
          </p>
          <p>
            草稿编号：<code>{existing.id}</code>
          </p>
          <label>
            <input
              type="checkbox"
              disabled={disabled}
              checked={confirmed}
              onChange={(event) => confirm(event.target.checked)}
            />
            我已核对目标，确认整稿替换
          </label>
        </div>
      )}
    </>
  );
}
