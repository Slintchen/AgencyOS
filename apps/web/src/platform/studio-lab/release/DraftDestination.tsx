import * as React from "react";
import {
  ruleKey,
  ruleLabel,
  type RuleRef,
} from "../../../../../../packages/studio-core/adaptations.js";
import type { DraftSummary, RuleChoice } from "./publication";

type AdaptationSelection = {
  rules: RuleRef[];
  target: { id: string; name: string };
  choice?: RuleChoice;
  choose: (choice?: RuleChoice) => void;
};

function RuleSelection({
  rules,
  target,
  choice,
  choose,
  disabled,
  replacing,
}: AdaptationSelection & { disabled: boolean; replacing: boolean }) {
  return (
    <div className="release-rules">
      <label className="release-target">
        规则适配
        <select
          disabled={disabled}
          value={choice === "plain" ? "plain" : choice ? ruleKey(choice) : ""}
          onChange={(event) => {
            const key = event.target.value;
            choose(key === "plain" ? "plain" : rules.find((rule) => ruleKey(rule) === key));
          }}
        >
          <option value="">请选择发布方式</option>
          {rules.map((rule) => (
            <option key={ruleKey(rule)} value={ruleKey(rule)}>
              {ruleLabel(rule)}
            </option>
          ))}
          <option value="plain">
            {replacing ? "纯文本（清除原草稿适配）" : "纯文本（不带适配）"}
          </option>
        </select>
      </label>
      <p aria-live="polite">
        {choice && choice !== "plain" && (
          <strong>
            {ruleLabel(choice)} → {target.name}（{target.id}）。
            {choice.module !== target.id && "将按所选模块使用这份适配，请核对玩法与数值。"}
          </strong>
        )}
        {!rules.length && "没有仍带标记且版次受目标支持的适配。"}
        {choice === "plain"
          ? "不上传任何规则适配或地图联动。正文、主持笔记、资源和随稿地图仍按原范围上传。"
          : rules.length
            ? "原稿无需填写或匹配模块代码。只上传所选规则和版次的适配，剧情提示与人物数值仅供主持查看。"
            : "请确认按纯文本发布，或返回编辑核对规则标记和适配内容。"}
        本机工程不变。
      </p>
    </div>
  );
}

type Props = {
  drafts?: DraftSummary[];
  existing?: DraftSummary;
  disabled: boolean;
  confirmed: boolean;
  select: (draft?: DraftSummary) => void;
  confirm: (checked: boolean) => void;
  adaptation?: AdaptationSelection;
};

export function DraftDestination({
  drafts,
  existing,
  disabled,
  confirmed,
  select,
  confirm,
  adaptation,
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
              {draft.title} · r{draft.revision}
              {draft.hasAdaptation && " · 含规则适配"} · {draft.id}
            </option>
          ))}
        </select>
      </label>
      {adaptation && (
        <RuleSelection {...adaptation} disabled={disabled} replacing={!!existing?.hasAdaptation} />
      )}
      {existing && (
        <div className="release-replace">
          <p>
            将整稿替换《{existing.title}》 · r{existing.revision}
            ，包括标题、全部章节和资源。未发布的改动将被覆盖，已发布版本和旧桌不变。
          </p>
          <p>
            草稿编号：<code>{existing.id}</code>
          </p>
          {existing.hasAdaptation && (
            <p>
              {adaptation?.choice === "plain"
                ? "此操作会清除该个人草稿中的规则适配。要保留原稿，请改为新建个人草稿。"
                : "该个人草稿含规则适配，整稿替换时将一并覆盖。"}
            </p>
          )}
          <label>
            <input
              type="checkbox"
              disabled={disabled || (!!adaptation && !adaptation.choice)}
              checked={confirmed}
              onChange={(event) => confirm(event.target.checked)}
            />
            我已核对目标，确认整稿替换
            {existing.hasAdaptation &&
              (adaptation?.choice === "plain" ? "并清除原规则适配" : "（含原规则适配）")}
          </label>
        </div>
      )}
    </>
  );
}
