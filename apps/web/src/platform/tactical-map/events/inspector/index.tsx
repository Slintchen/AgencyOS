import { ArrowLeft, MousePointer2, Trash2 } from "lucide-react";
import { ActionFields } from "../actions";
import { eventCode } from "../map/bindings";
import { stepLabel, walkSteps } from "../tree";
import type { Editor, Script, Step } from "../types";
import { BranchFields } from "./conditions";
import { EventFields } from "./event";
import { IconButton, NumberField } from "./fields";
import { code, StepOrder } from "./order";
import { VariableFields } from "./values";
import "./inspector.css";

function StepFields({ editor, event, step }: { editor: Editor; event: Script; step: Step }) {
  switch (step.kind) {
    case "presentation":
      return (
        <label className="ei-stack">
          对话文本
          <textarea
            aria-label="对话文本"
            value={step.text}
            rows={4}
            required
            maxLength={4000}
            placeholder="角色：台词"
            onChange={(e) => editor.replace({ ...step, text: e.target.value })}
          />
        </label>
      );
    case "wait":
      return (
        <label className="ei-field">
          等待时长
          <span className="ei-inline">
            <NumberField
              label="等待时长（毫秒）"
              min={50}
              max={30000}
              value={step.durationMs}
              onChange={(durationMs) => editor.replace({ ...step, durationMs })}
            />
            毫秒
          </span>
        </label>
      );
    case "variable":
      return <VariableFields editor={editor} step={step} />;
    case "condition":
      return <BranchFields editor={editor} event={event} step={step} />;
    case "tactical_action":
      return (
        <ActionFields
          editor={editor}
          action={step.action}
          onChange={(action) => editor.replace({ ...step, action })}
        />
      );
    case "action":
      return <p>已保留导入的模块命令「{step.action}」。本机不编辑或执行此命令。</p>;
  }
}

export function Inspector({ editor }: { editor: Editor }) {
  const { current: event, step } = editor;
  if (!event)
    return (
      <div className="ei-empty">
        <MousePointer2 />
        创建一个事件，或选中蓝图中的节点。
      </div>
    );
  const number = step
    ? code(walkSteps(event.steps).findIndex((item) => item.id === step.id))
    : eventCode(editor.book.events.findIndex((item) => item.id === event.id));
  const title = step ? "节点属性" : "事件属性";
  const issues = editor.issues.filter(
    (issue) => issue.eventId === event.id && issue.stepId === step?.id,
  );
  return (
    <section className="ev-inspector" key={`${event.id}/${step?.id ?? ""}`} aria-label={title}>
      <div className="ei-heading">
        {step && (
          <IconButton
            label="返回事件属性"
            onClick={() => editor.select({ eventId: event.id }, true)}
          >
            <ArrowLeft />
          </IconButton>
        )}
        <h3>{title}</h3>
        <strong>{number}</strong>
        <IconButton
          label={step ? "删除当前节点" : "删除当前事件"}
          onClick={() => editor.remove({ eventId: event.id, stepId: step?.id })}
        >
          <Trash2 />
        </IconButton>
      </div>
      <div className="ei-form">
        {issues.length > 0 && (
          <div className="ei-issues" role="status">
            {issues
              .slice(0, 3)
              .map((issue) => issue.message)
              .join("；")}
            {issues.length > 3 && `（共 ${issues.length} 处）`}
          </div>
        )}
        {step ? (
          <>
            <div className="ei-row">
              <strong>{stepLabel(step)}</strong>
              <span className="ei-clip">{event.title}</span>
            </div>
            <StepFields editor={editor} event={event} step={step} />
            <StepOrder editor={editor} event={event} step={step} />
          </>
        ) : (
          <EventFields editor={editor} event={event} />
        )}
      </div>
    </section>
  );
}
