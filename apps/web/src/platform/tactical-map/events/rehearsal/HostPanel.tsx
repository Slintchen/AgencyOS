import { useEffect, useId, useRef, useState } from "react";
import { Logs, Pause, Play, SkipForward } from "lucide-react";
import type { Pawn } from "../../model";
import type { Command, Simulation } from "../simulator";
import {
  variableKey,
  variableRef,
  type Script,
  type Selection,
  type Value,
  type Variable,
} from "../types";
import { typeLabels, validValue } from "../variables/model";

type Controls = { run: Simulation; send: (command: Command) => void };
type ErrorLink = { locate?: (selection: Selection) => void };

function WatchValue({
  variable,
  value,
  set,
}: {
  variable: Variable;
  value: Value;
  set: (value: Value) => void;
}) {
  const [draft, edit] = useState<string>();
  const label = `${variable.scope === "scene" ? "地图" : "全局"} · ${variable.name}`;
  if (typeof value === "boolean")
    return (
      <button aria-label={label} aria-pressed={value} onClick={() => set(!value)}>
        {String(value)}
      </button>
    );
  const text = variable.type === "string";
  const next = text || draft === "" ? draft : Number(draft);
  const invalid = draft !== undefined && !validValue(variable.type, next);
  // Draft keystrokes must not trigger a variable listener; settle on Enter or blur only.
  function apply() {
    if (invalid) return;
    if (next !== value && validValue(variable.type, next)) set(next);
    edit(undefined);
  }
  return (
    <>
      <input
        aria-label={label}
        title={`${label} · ${typeLabels[variable.type]}`}
        type={text ? "text" : "number"}
        step={variable.type === "int" ? 1 : "any"}
        aria-invalid={invalid}
        maxLength={4000}
        value={draft ?? String(value)}
        onChange={(e) => edit(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.stopPropagation();
            edit(undefined);
          }
        }}
      />
      {invalid && (
        <small role="alert">请输入有效的{typeLabels[variable.type]}，按 Esc 取消。</small>
      )}
    </>
  );
}

function Watch({ run, send }: Controls) {
  const roundId = useId();
  const vars = run.book.variables.filter(
    (v) => v.scope === "global" || v.scene === run.project.active,
  );
  const time = String(run.values[variableKey({ variable: "current_time" })] ?? "");
  return (
    <section className="ev-run-watch">
      <div className="ev-run-row">
        <h3>变量监视</h3>
        <small>仅主持可见</small>
      </div>
      {vars.length > 0 && (
        <div className="ev-run-values">
          {vars.map((v) => {
            const ref = variableRef(v);
            const key = variableKey(ref);
            const value = run.values[key] ?? v.initialValue;
            return (
              <div className="ev-run-value" key={key}>
                <small>{v.scope === "scene" ? "地图" : "全局"}</small>
                <span title={typeLabels[v.type]}>{v.name}</span>
                <WatchValue
                  variable={v}
                  value={value}
                  set={(next) => send({ type: "set", ref, value: next })}
                />
              </div>
            );
          })}
        </div>
      )}
      <small>{vars.length ? "点击数值可修改，只影响本次试跑。" : "本场景暂无自定义变量。"}</small>
      <form
        className="ev-run-row"
        onSubmit={(e) => {
          e.preventDefault();
          send({ type: "round", round: Number(new FormData(e.currentTarget).get("round")) });
        }}
      >
        <label htmlFor={roundId}>第 {run.round} 回合</label>
        <input
          id={roundId}
          key={run.round}
          name="round"
          type="number"
          min={run.round + 1}
          max={100000}
          defaultValue={Math.min(run.round + 1, 100000)}
          aria-label="目标回合"
          required
          disabled={run.round >= 100000}
        />
        <button disabled={run.round >= 100000} type="submit" data-close-rail>
          推进
        </button>
      </form>
      <small title={time}>当前时间 · {time.replace("T", " ")}</small>
    </section>
  );
}

function Trigger({ run, send }: Controls) {
  const [chosen, choose] = useState("");
  const events = run.book.events.filter((e) => e.home === run.project.active);
  const manual = (e: Script) => e.triggers.some((t) => t.type === "manual");
  const event =
    events.find((e) => e.id === chosen) ?? events.find((e) => manual(e) && !e.binding) ?? events[0];
  if (!event) return null;
  return (
    <div className="ev-run-row">
      <select
        aria-label="试跑事件"
        value={event.id}
        title={event.title}
        onChange={(e) => choose(e.target.value)}
      >
        {events.map((e) => (
          <option key={e.id} value={e.id}>
            {e.title}
          </option>
        ))}
      </select>
      <button
        data-close-rail
        disabled={!!run.active}
        title={manual(event) ? "触发选中的手动事件" : "不检查触发条件，直接试演此事件"}
        onClick={() => send({ type: manual(event) ? "manual" : "preview", eventId: event.id })}
      >
        <Play fill="currentColor" />
        {manual(event) ? "手动运行" : "直接试演"}
      </button>
    </div>
  );
}

function ExecutionLog({ log, locate }: Pick<Simulation, "log"> & ErrorLink) {
  const list = useRef<HTMLOListElement>(null);
  const follow = useRef(true);
  const last = log.at(-1);
  useEffect(() => {
    const el = list.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [last]);
  return (
    <section className="ev-run-log">
      <div className="ev-run-row">
        <h3>执行记录</h3>
        <Logs aria-hidden="true" />
      </div>
      <ol
        aria-label="执行记录"
        role="log"
        ref={list}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
        }}
      >
        {log.map(({ message, status, eventId, stepId }, index) => (
          <li key={index} data-status={status}>
            <b>{String(index + 1).padStart(2, "0")}</b>
            <span>
              {status === "error" && "错误 · "}
              {message}
              {status === "error" && eventId && locate && (
                <button
                  type="button"
                  data-close-rail
                  title="退出本次试跑，返回编辑并定位错误"
                  onClick={() => locate({ eventId, stepId })}
                >
                  返回编辑定位
                </button>
              )}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function HostPanel({
  run,
  send,
  locate,
  actor,
  target,
  interact,
}: Controls &
  ErrorLink & {
    actor?: Pawn;
    target?: Script;
    interact: () => void;
  }) {
  const active = run.active;
  if (!run.book.events.length && !run.book.variables.length) {
    return (
      <details className="ev-run-options">
        <summary>试跑记录</summary>
        <div className="ev-run-panel">
          <ExecutionLog log={run.log} />
        </div>
      </details>
    );
  }
  const interaction = run.book.events.some(
    (e) => e.binding?.kind === "interact" && e.home === run.project.active,
  );
  const status = !active
    ? "可移动"
    : active.paused
      ? "已暂停"
      : active.step?.kind === "presentation"
        ? "对话中"
        : "演出中";
  return (
    <div className="ev-run-panel">
      <Watch run={run} send={send} />
      <Trigger run={run} send={send} />
      <ExecutionLog log={run.log} locate={locate} />
      <section className="ev-run-controls">
        <div className="ev-run-row">
          <strong>
            {actor ? `(${actor.x}, ${actor.y}) · ${status}` : active ? status : "无可移动棋子"}
            {run.locked && " · 移动锁定"}
            {run.queue.length > 0 && ` · 排队 ${run.queue.length}`}
          </strong>
          {active && (
            <button onClick={() => send({ type: active.paused ? "resume" : "pause" })}>
              {active.paused ? (
                <>
                  <Play />
                  恢复
                </>
              ) : (
                <>
                  <Pause />
                  暂停
                </>
              )}
            </button>
          )}
        </div>
        <div className="ev-run-row">
          <button
            className="ev-run-primary"
            data-close-rail
            aria-keyshortcuts="E"
            onClick={interact}
            disabled={!interaction || !actor || !!active}
          >
            {target ? `与${target.title}交互` : "走近交互点"}
          </button>
          <button
            data-close-rail
            disabled={!active}
            onClick={() => send({ type: "skip" })}
            title="跳过演出，保留状态变化"
          >
            <SkipForward />
            跳过演出
          </button>
        </div>
        <small>点击地图移动，走近角色后按 E 交互。按 Esc 返回编辑。</small>
      </section>
    </div>
  );
}
