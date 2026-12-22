import {
  Box,
  Braces,
  Check,
  Clock,
  GitBranch,
  Hand,
  Layers,
  MessageSquareMore,
  Play,
  Radio,
  SkipForward,
  TriangleAlert,
  Zap,
} from "lucide-react";
import { memo } from "react";
import type { Point } from "../../model";
import type { Project } from "../../scenes";
import { conditionDetail, rootSummary, stepSummary, stepLabel, summaryText } from "../tree";
import type { Book, Trace } from "../types";
import { branchHeight, height, width, type Card, type Port } from "./layout";

const stepIcons = {
  condition: GitBranch,
  variable: Braces,
  tactical_action: Box,
  presentation: MessageSquareMore,
  action: Zap,
  wait: Clock,
};
const statusIcons = { done: Check, active: Play, skipped: SkipForward, error: TriangleAlert };
const statusText = { done: "已执行", active: "执行中", skipped: "已跳过", error: "执行失败" };

type Props = {
  card: Card;
  book: Book;
  project: Project;
  readOnly: boolean;
  selected: boolean;
  issue?: string;
  status?: Trace["status"];
  moving?: Point;
  source?: Port;
  receiving: boolean;
};

// Keep the node DOM stable while the world pans or a single card is being dragged.
export const Node = memo(function Node({
  card,
  book,
  project,
  readOnly,
  selected,
  issue,
  status,
  moving,
  source,
  receiving,
}: Props) {
  const { event, step, code } = card;
  const title = step ? stepLabel(step) : event.title || "未命名事件";
  const summary = step ? stepSummary(step, book, project) : rootSummary(event, book);
  const Icon = status
    ? statusIcons[status]
    : step
      ? stepIcons[step.kind]
      : event.binding?.kind === "watch"
        ? Radio
        : event.binding?.kind === "interact"
          ? Hand
          : Layers;
  const tag = step ? `${code} #${String(card.number).padStart(2, "0")}` : code;
  const label = [tag, title, summaryText(summary), issue, status && statusText[status]]
    .filter(Boolean)
    .join(" · ");
  const style = { left: moving?.x ?? card.x, top: moving?.y ?? card.y, width, height: card.height };
  return (
    <div
      className="ev-card"
      role="group"
      data-card={card.key}
      data-root={!step}
      data-selected={selected}
      data-status={status}
      data-moving={!!moving}
      data-receiving={receiving}
      style={style}
    >
      <button
        type="button"
        className="ev-card-face"
        aria-label={label}
        title={label}
        aria-current={selected || undefined}
      >
        <span className="ev-card-head">
          <Icon aria-hidden="true" />
          <strong className="ev-clip">{title}</strong>
          {issue && <TriangleAlert className="ev-card-issue" aria-label={issue} />}
          {!step && <b>{code}</b>}
        </span>
        <span className="ev-card-body">
          {summary.scope && <span className="ev-scope">{summary.scope}</span>}
          <span className="ev-clip">{summary.body}</span>
          {summary.badge && <b>{summary.badge}</b>}
        </span>
        {card.outputs.slice(1).map(({ branch }, i) => {
          if (!branch) return null;
          const detail =
            "condition" in branch ? conditionDetail(branch.condition, book, project) : "其余情况";
          return (
            <span
              key={branch.id}
              className="ev-card-branch"
              style={{ height: branchHeight }}
              title={detail}
            >
              <b>{"condition" in branch ? `条件 ${i + 1}` : "否则"}</b>
              <span className="ev-clip">{detail}</span>
            </span>
          );
        })}
      </button>
      {step && <span className="ev-socket ev-in" aria-hidden="true" style={{ top: height / 2 }} />}
      {card.outputs.map((port, i) => {
        if (readOnly && !port.connected) return null;
        const name = port.branch ? ("condition" in port.branch ? `条件 ${i}` : "否则") : "后续";
        const hint = `${name}：点击添加步骤，拖至同一事件内的步骤重新连接，Shift + Enter 键盘连线`;
        return (
          <button
            type="button"
            key={i}
            data-output={i}
            disabled={readOnly}
            title={readOnly ? undefined : hint}
            aria-label={`${tag} ${title} · ${readOnly ? name : hint}`}
            className="ev-socket ev-out"
            data-open={!port.connected}
            data-source={source === port}
            style={{ top: port.offset }}
          />
        );
      })}
    </div>
  );
});
