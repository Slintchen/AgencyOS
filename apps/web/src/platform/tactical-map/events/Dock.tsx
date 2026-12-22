import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  AlertTriangle,
  Braces,
  ChevronDown,
  Grid2X2,
  Plus,
  SlidersHorizontal,
  Workflow,
  X,
} from "lucide-react";
import { Dialog } from "../MapDialogs";
import type { Mode } from "../model";
import { Graph } from "./graph";
import { Inspector } from "./inspector";
import { Variables } from "./variables";
import { StepMenu } from "./StepMenu";
import { walkSteps } from "./tree";
import type { Trace } from "./types";
import type { Studio } from "./useEditor";
import "./dock.css";

export function EventDialogs({ studio }: { studio: Studio }) {
  const { dialog, editor, open, showIssue } = studio;
  const close = () => open(undefined);
  if (dialog === "variables") return <Variables editor={editor} close={close} />;
  if (dialog === "issues")
    return (
      <Dialog title="检查事件与变量" close={close}>
        <p>试跑前请先修正以下 {editor.issues.length} 处问题。选择一项可定位编辑。</p>
        <div className="ev-issues">
          {editor.issues.slice(0, 100).map((issue, i) => {
            const title = editor.book.events.find((ev) => ev.id === issue.eventId)?.title;
            return (
              <button key={i} onClick={() => showIssue(issue)}>
                <strong>
                  {title || (issue.eventId ? "未命名事件" : "变量编辑")} · {issue.message}
                </strong>
                <small>{issue.path}</small>
              </button>
            );
          })}
          {editor.issues.length > 100 && <p>仅列出前 100 处，修改后重新检查。</p>}
        </div>
      </Dialog>
    );
  return dialog ? <StepMenu editor={editor} target={dialog} close={close} /> : null;
}

export function ExpandGraph({ studio }: { studio: Studio }) {
  return (
    !studio.shown && (
      <button
        className="ev-open"
        aria-expanded="false"
        title="展开事件蓝图"
        onClick={() => studio.show(true)}
      >
        <Workflow />
        <span>事件蓝图 {studio.scenes.length}</span>
      </button>
    )
  );
}

const clamp = (percent: number) => Math.min(76, Math.max(27, percent));
export function WorkArea({
  studio,
  mode,
  trace,
  children,
}: {
  studio: Studio;
  mode: Mode;
  trace: Trace[];
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [defaultSplit, setDefaultSplit] = useState(59);
  const [customSplit, resize] = useState<number>();
  const split = customSplit ?? defaultSplit;
  useLayoutEffect(() => {
    const work = root.current!;
    const measure = () => setDefaultSplit(work.clientWidth <= 540 ? 50 : 59);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(work);
    return () => observer.disconnect();
  }, []);
  const [layout, arrange] = useState(0);
  const { shown, show, editor, scenes, inspecting, inspect, open, addStep } = studio;
  const editing = mode === "edit";
  const count = scenes.reduce((n, e) => n + 1 + walkSteps(e.steps).length, 0);
  function autoLayout() {
    if (scenes.some((e) => e.positions)) {
      const events = editor.book.events.map((e) => {
        if (e.home !== editor.project.active || !e.positions) return e;
        const next = { ...e };
        delete next.positions;
        return next;
      });
      editor.change({ ...editor.book, events });
    }
    arrange((value) => value + 1);
    inspect(false);
  }
  return (
    <div
      ref={root}
      className="tm-work"
      data-split={shown}
      style={{ "--ev-split": `${split}%` } as CSSProperties}
    >
      {children}
      {editing && editor.picking && (
        <button className="ev-pick" onClick={editor.cancelPick}>
          在「{studio.pickRoom?.history.scene.name}」点选目标格 · Esc 取消 <X />
        </button>
      )}
      {shown && (
        <>
          <div
            className="ev-grip"
            role="separator"
            tabIndex={0}
            aria-label="调整地图与蓝图高度"
            aria-orientation="horizontal"
            aria-valuemin={27}
            aria-valuemax={76}
            aria-valuenow={Math.round(split)}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const box = root.current!.getBoundingClientRect();
              resize(clamp(((e.clientY - box.top) * 100) / Math.max(1, box.height)));
            }}
            onDoubleClick={() => resize(undefined)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              e.stopPropagation();
              resize(clamp(split + (e.key === "ArrowUp" ? -4 : 4)));
            }}
          />
          <section
            className="ev-dock"
            aria-label="事件蓝图"
            data-edit={editing}
            data-inspect={inspecting}
          >
            <div className="ev-bar">
              <h3>事件蓝图</h3>
              <small>{count} 个节点</small>
              <div className="tm-grow" />
              {editing && (
                <>
                  {editor.issues.length > 0 && (
                    <button
                      title="检查事件与变量"
                      aria-label="检查事件与变量"
                      onClick={() => open("issues")}
                    >
                      <AlertTriangle />
                      {editor.issues.length}
                    </button>
                  )}
                  <button
                    className="ev-tabs"
                    aria-pressed={inspecting}
                    onClick={() => inspect(!inspecting)}
                  >
                    {inspecting ? <Workflow /> : <SlidersHorizontal />}
                    {inspecting ? "蓝图" : "属性"}
                  </button>
                  <button title="变量编辑" aria-label="变量编辑" onClick={editor.variables}>
                    <Braces />
                    变量 <span>{editor.book.variables.length}</span>
                  </button>
                  <button
                    title="自动排列"
                    aria-label="自动排列"
                    onClick={autoLayout}
                    disabled={!count}
                  >
                    <Grid2X2 />
                    <span>自动排列</span>
                  </button>
                  <button
                    className="tm-primary"
                    title="在当前节点后添加步骤 (A)"
                    aria-label="添加节点"
                    onClick={addStep}
                  >
                    <Plus />
                    <span>添加节点</span>
                  </button>
                </>
              )}
              <button
                title="收起蓝图，保留当前图层"
                aria-expanded="true"
                aria-label="收起蓝图"
                onClick={() => show(false)}
              >
                <ChevronDown />
                <span>收起蓝图</span>
              </button>
            </div>
            <div className="ev-diagram">
              <Graph
                key={editor.project.active}
                editor={editor}
                readOnly={!editing}
                trace={trace}
                layout={layout}
              />
            </div>
            {editing && (
              <div className="ev-detail">
                <Inspector editor={editor} />
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
