import {
  Braces,
  ClipboardList,
  CloudLightning,
  Compass,
  DoorOpen,
  GitFork,
  Grid2X2,
  Hourglass,
  MapPin,
  MessageSquareText,
  Route,
  Smile,
  X,
  type LucideIcon,
} from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { defaultStep, findStep, insertStep, stepLabel, stepTitles, type StepChoice } from "./tree";
import type { Editor, Insert } from "./types";
import "./menu.css";

const groups: {
  title: string;
  requiresPawn?: boolean;
  items: [StepChoice, LucideIcon, string][];
}[] = [
  {
    title: "事件流程",
    items: [
      ["presentation", MessageSquareText, "显示旁白或台词"],
      ["wait", Hourglass, "停顿后继续"],
      ["variable", Braces, "赋值、增减或取反"],
      ["condition", GitFork, "按条件执行不同步骤"],
    ],
  },
  {
    title: "地图与演出",
    items: [
      ["cell", Grid2X2, "物件、光源与遮挡"],
      ["weather", CloudLightning, "天气、音效与闪光"],
    ],
  },
  {
    title: "棋子操作",
    requiresPawn: true,
    items: [
      ["move", Route, "指定目标格和速度"],
      ["face", Compass, "转向指定方向"],
      ["emotion", Smile, "表情图标与跳跃"],
      ["manage", ClipboardList, "显隐、姿态与移动额度"],
      ["portal", DoorOpen, "使用脚下的传送点"],
      ["transfer", MapPin, "将棋子传送到集结点"],
    ],
  },
];

export function StepMenu({
  editor,
  target,
  close,
}: {
  editor: Editor;
  target: Insert;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const menuId = useId();
  const [error, setError] = useState("");
  const { project, book } = editor;
  const event = book.events.find((e) => e.id === target.eventId);
  const previous = event && target.after && findStep(event, target.after);
  const needsVariable = !book.variables.length;
  const hasPawn = project.rooms.some((r) => r.history.scene.pawns.length);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  function insert(choice: StepChoice) {
    if (choice === "variable" && needsVariable) {
      close();
      editor.variables();
      return;
    }
    try {
      if (!event) throw Error("找不到这个事件，请重新选择。");
      const step = defaultStep(choice, event, book, project);
      editor.update(insertStep(event, target, step), step.id);
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法添加节点，请重新选择插入位置。");
    }
  }

  return (
    <dialog className="ev-step-menu" aria-label="添加节点" ref={dialog} onCancel={close}>
      <div className="ev-step-heading">
        <h2>添加节点</h2>
        <button type="button" aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <p className="ev-step-destination">
        <span>{event?.title || "未命名事件"}</span>
        {previous
          ? `插入「${stepLabel(previous)}」之后`
          : target.branchId
            ? "插入分支开头"
            : "插入事件开头"}
      </p>
      {error && (
        <p className="ev-step-error" role="alert">
          {error}
        </p>
      )}
      <div className="ev-step-choices">
        {groups.map(({ title, requiresPawn, items }) => {
          const blocked = requiresPawn && !hasPawn;
          return (
            <div key={title} role="group" aria-label={title}>
              <h3>
                {title}
                {blocked && <small>先在「棋子」图层放置一枚棋子</small>}
              </h3>
              <div className="ev-step-grid">
                {items.map(([choice, Icon, detail]) => (
                  <button
                    type="button"
                    key={choice}
                    aria-label={stepTitles[choice]}
                    aria-describedby={`${menuId}-${choice}`}
                    disabled={blocked}
                    onClick={() => insert(choice)}
                  >
                    <Icon aria-hidden="true" />
                    <span>
                      <strong>{stepTitles[choice]}</strong>
                      <small id={`${menuId}-${choice}`}>
                        {choice === "variable" && needsVariable ? "先前往变量编辑 →" : detail}
                      </small>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </dialog>
  );
}
