import * as React from "react";
import { ChevronRight, MessageSquare, Pause, Play, SkipForward } from "lucide-react";
import type { State } from "./channel";
import type { Command, Cue, Playback } from "./projection";

type Controls = { busy?: boolean; send: (command: Command) => void };

// Enter on these controls belongs to the button, not the map chat shortcut.
function keepKey(e: React.KeyboardEvent) {
  if (e.key === "Enter" && e.repeat) e.preventDefault();
  if (e.key === "Enter" || e.key === "Escape" || e.key === " ") e.stopPropagation();
}

export function Launcher({ view, busy, send }: Controls & { view: Playback }) {
  const [selected, choose] = React.useState("");
  if (!view.host?.total) return null;
  const { manual, completed } = view.host;
  const event = manual.find((item) => item.id === selected) ?? manual[0];
  return (
    <section className="tw-cut-launch" aria-label="剧情演出" onKeyDown={keepKey}>
      <h3>剧情演出</h3>
      {event && (
        <>
          {manual.length > 1 ? (
            <select
              aria-label="手动事件"
              value={event.id}
              disabled={busy}
              onChange={(e) => choose(e.target.value)}
            >
              {manual.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          ) : (
            <b>{event.title}</b>
          )}
          <button
            type="button"
            className="tm-primary"
            disabled={busy}
            onClick={() => send({ id: event.id, triggerId: event.triggerId })}
          >
            <Play aria-hidden="true" /> 手动触发
          </button>
        </>
      )}
      <small role="status">
        {view.cues.length ? `${view.cues.length} 项进行中 · ` : ""}
        {completed ? `已完成 ${completed} 项 · ` : ""}
        {event ? "每个事件仅触发一次" : "暂无可手动触发的事件"}
      </small>
    </section>
  );
}

function Actions({ cue, busy, send }: Controls & { cue: Cue }) {
  const confirm = React.useRef<HTMLDialogElement>(null);
  if (!cue.host) return null;
  const { id, paused, line, host } = cue;
  return (
    <>
      {paused && host.action && (
        <p role="alert">动作尚未完成。请检查棋子和目标位置，再点“继续”重试。</p>
      )}
      <div className="tw-cut-actions">
        <button
          type="button"
          disabled={busy}
          onClick={() => send({ id, action: paused ? "resume" : "pause" })}
        >
          {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
          {paused ? "继续" : "暂停"}
        </button>
        {line && (
          <button
            type="button"
            className="tm-primary"
            disabled={busy || paused}
            onClick={() => send({ id, action: "advance" })}
          >
            推进对白 <ChevronRight aria-hidden="true" />
          </button>
        )}
        {!host.skipping && (
          <>
            <button
              type="button"
              aria-haspopup="dialog"
              disabled={busy}
              onClick={() => confirm.current?.showModal()}
            >
              <SkipForward aria-hidden="true" /> 跳过演出
            </button>
            <dialog ref={confirm} className="tw-cut-confirm" aria-label="跳过演出">
              <h3>跳过「{host.title}」？</h3>
              <p>余下对白和等待将被跳过，已跳过的对白无法重放。棋子和角色卡动作仍会结算。</p>
              <div className="tw-cut-actions">
                <button type="button" onClick={() => confirm.current?.close()}>
                  取消
                </button>
                <button
                  type="button"
                  className="tm-primary"
                  disabled={busy}
                  onClick={() => {
                    confirm.current?.close();
                    send({ id, action: "skip" });
                  }}
                >
                  确认跳过
                </button>
              </div>
            </dialog>
          </>
        )}
      </div>
    </>
  );
}

export function Dialogue({
  state,
  send,
  retry,
  dismiss,
}: Pick<Controls, "send"> & { state: State; retry: () => void; dismiss: () => void }) {
  const { view, busy, disconnected, error } = state;
  if (!view?.cues.length && !disconnected && !error) return null;
  return (
    <div className="tw-cut" role="region" aria-label="当前演出" tabIndex={0} onKeyDown={keepKey}>
      {(error || disconnected) && (
        <div className="tw-cut-notice" role="alert">
          {disconnected ? "演出同步中断，请重新读取。" : error}
          {(view || disconnected) && (
            <button type="button" onClick={disconnected ? retry : dismiss}>
              {disconnected ? "重新读取" : "知道了"}
            </button>
          )}
        </div>
      )}
      {view?.cues.map((cue) => (
        <article key={cue.id} aria-label={cue.host?.title ?? "剧情对白"}>
          <div role="status" aria-atomic="true">
            <div className="tw-cut-heading">
              <MessageSquare aria-hidden="true" />
              <b>{cue.host?.title ?? "剧情对白"}</b>
              {cue.paused && <strong>已暂停</strong>}
              {cue.host && !cue.line && <span>{cue.host.step}</span>}
            </div>
            {cue.line && (
              <p className="tw-cut-line" key={cue.line.id} tabIndex={0}>
                {cue.line.text}
              </p>
            )}
          </div>
          {cue.host && <Actions cue={cue} busy={busy} send={send} />}
        </article>
      ))}
    </div>
  );
}
