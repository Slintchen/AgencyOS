import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageSquare, Play, RotateCcw, SkipForward } from "lucide-react";
import { controllable, pawnPosition, same, visibleScene, type Mode, type Scene } from "../../model";
import { activeRoom, makeRoom, type Project } from "../../scenes";
import { Weather } from "../../Weather";
import {
  approach,
  isExhausted,
  nearby,
  simulate,
  startSimulation,
  type Command,
} from "../simulator";
import { emptyBook, type Selection } from "../types";
import { HostPanel } from "./HostPanel";
import "../../live.css";
import "./rehearsal.css";

type Options = {
  project: Project;
  mode: Mode;
  selected?: string;
  notify: (message: string) => void;
  locate?: (selection: Selection) => void;
};

function begin(source: Project, mode: Mode, generation: number) {
  return {
    generation,
    source: mode === "edit" ? undefined : source,
    mode,
    run:
      mode === "edit"
        ? undefined
        : startSimulation(source, source.book ?? emptyBook, Date.now(), mode === "player"),
  };
}

function switchView(previous: ReturnType<typeof begin>, source: Project, mode: Mode) {
  if (mode === previous.mode && (mode === "edit" || source === previous.source)) return previous;
  const generation = previous.generation + 1;
  if (mode === "edit" || !previous.run || source !== previous.source)
    return begin(source, mode, generation);

  // Switching seats is not a reset. Retire old callbacks, keep the same clock, map,
  // queue and trace. The current job was already started under the previous seat;
  // settle its state steps if the player can't advance its private presentation.
  const run = { ...previous.run, player: mode === "player" };
  return {
    generation,
    mode,
    source,
    run:
      run.player && run.active && !run.active.visible
        ? simulate(run, { type: "skip" }, Date.now())
        : run,
  };
}

// Neither the original history nor the other rooms, definitions or raw run belong on the
// player board. Movement comes back as a destination, never as a replacement for this room.
function playerView(project: Project): Project {
  const { id, run, free } = activeRoom(project);
  const scene = visibleScene(run!, "player");
  return { active: id, rooms: [{ ...makeRoom(scene, id), run: scene, free }] };
}

function Dialogue({
  text,
  advance,
  paused,
}: {
  text: string;
  advance: () => void;
  paused: boolean;
}) {
  // The speaker may be part of the published line. Never infer one from the event or its binding.
  const match = /^([^：:\n]{1,20})[：:]\s*([\s\S]+)$/.exec(text);
  return (
    <section className="ev-dialogue" aria-label="演出对白">
      <div aria-live="polite" aria-atomic="true">
        <strong>{match?.[1] ?? "旁白"}</strong>
        <p>{match?.[2] ?? text}</p>
      </div>
      <button className="ev-run-primary" onClick={advance} disabled={paused} title="继续（Enter）">
        <Play fill="currentColor" />
        继续
      </button>
    </section>
  );
}

const directions: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

export function useRehearsal({ project, mode, selected, notify, locate }: Options) {
  const [previous, setSession] = useState(() => begin(project, mode, 0));
  // Compute the new projection before returning anything to the board, not in an effect.
  const session = switchView(previous, project, mode);
  if (session !== previous) setSession(session);
  const resetButton = useRef<HTMLButtonElement>(null);
  const reset = () => setSession(begin(project, mode, session.generation + 1));
  const run = session.run;
  const player = mode === "player";
  const snapshot = run?.project;
  const view = useMemo(
    () => (snapshot && player ? playerView(snapshot) : (snapshot ?? project)),
    [snapshot, player, project],
  );
  const { id, run: scene, free } = activeRoom(view);
  const candidates = scene?.pawns.filter((p) => controllable(p, mode));
  const actor =
    candidates?.find((p) => p.id === selected) ??
    candidates?.find((p) => p.player && !p.hidden) ??
    candidates?.[0];
  const active = run?.active;
  const visible = !!active && (!player || active.visible);
  const line = visible && active.step?.kind === "presentation" ? active.step : undefined;
  const target = run && actor && !active ? nearby(run, actor.id)[0] : undefined;

  const send = useCallback(
    (command: Command) => {
      const now = Date.now();
      setSession((s) =>
        s.run && s.generation === session.generation
          ? { ...s, run: simulate(s.run, command, now) }
          : s,
      );
    },
    [session.generation],
  );

  // Clock watches are independent of the precise, pausable deadline of a wait step.
  const clock = !!run && (!!run.book.events.length || (!player && !!run.book.variables.length));
  useEffect(() => {
    if (!clock) return;
    const timer = window.setInterval(() => send({ type: "tick" }), 1000);
    return () => window.clearInterval(timer);
  }, [clock, send]);
  const deadline = !active?.paused ? active?.waitUntil : undefined;
  useEffect(() => {
    if (deadline === undefined) return;
    const timer = window.setTimeout(
      () => send({ type: "tick" }),
      Math.max(0, deadline - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [deadline, send]);

  const interact = useCallback(() => {
    if (!run || !actor || run.active || run.locked) return;
    if (target) {
      send({ type: "interact", id: actor.id, eventId: target.id });
    } else if (player) {
      send({ type: "interact", id: actor.id });
    } else {
      const to = approach(run, actor.id);
      if (to) send({ type: "move", id: actor.id, to });
      else notify("没有可到达的交互点");
    }
  }, [run, actor, target, player, send, notify]);

  useEffect(() => {
    if (!run) return;
    function keydown(e: KeyboardEvent) {
      const studio = resetButton.current?.closest(".tm-studio");
      if (
        !studio ||
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey
      )
        return;
      const el = e.target instanceof Element ? e.target : null;
      if (el && el !== document.body && !studio.contains(el)) return;
      if (
        el?.closest(
          'input, textarea, select, [contenteditable], [role="textbox"], [role="menu"]',
        ) ||
        document.querySelector('dialog[open], [aria-modal="true"]')
      )
        return;
      if (e.key === "Enter" && line && !active?.paused && !el?.closest("button, a, summary")) {
        e.preventDefault();
        if (!e.repeat) send({ type: "advance" });
      } else if (e.key.toLowerCase() === "e" && !active) {
        e.preventDefault();
        if (!e.repeat) interact();
      } else if (
        Object.hasOwn(directions, e.key) &&
        actor &&
        !run?.locked &&
        !el?.closest('[role="slider"], [role="tablist"]')
      ) {
        const [dx, dy] = directions[e.key];
        const pos = pawnPosition(actor, free);
        e.preventDefault();
        send({ type: "move", id: actor.id, to: { x: pos.x + dx, y: pos.y + dy } });
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [run, active, actor, free, line, interact, send]);

  function commit(next: Scene) {
    if (!scene || !run) return;
    for (const p of next.pawns) {
      const prior = scene.pawns.find((q) => q.id === p.id);
      const to = pawnPosition(p, free);
      if (prior && !same(pawnPosition(prior, free), to)) {
        if (!run.locked && controllable(prior, mode)) send({ type: "move", id: p.id, to });
        return;
      }
    }
    if (!player) send({ type: "roster", scene: next });
  }

  const toolbar = run && (
    <div className="ev-map-tools">
      {player && (
        <strong className="ev-run-name" title={scene?.name}>
          {scene?.name}
        </strong>
      )}
      {player && actor && isExhausted(actor) && (
        <small role="status" title={actor.name}>
          本回合移动额度已耗尽
        </small>
      )}
      {!player && run.book.events.length > 0 && (
        <button
          className="ev-run-primary"
          disabled={!actor || run.locked}
          onClick={() => actor && send({ type: "cross", id: actor.id })}
        >
          <Play fill="currentColor" />
          {id === "corridor" ? "穿过长廊" : "横穿场景"}
        </button>
      )}
      <button ref={resetButton} onClick={reset}>
        <RotateCcw />
        重置试跑
      </button>
      {player && (
        <button disabled={!visible} onClick={() => send({ type: "skip" })}>
          <SkipForward />
          跳过演出
        </button>
      )}
      {target && (
        <button
          className="ev-run-primary"
          disabled={run.locked}
          onClick={interact}
          aria-keyshortcuts="E"
        >
          <MessageSquare />
          交互 (E)
        </button>
      )}
    </div>
  );
  const overlay = run && scene && (
    <>
      <Weather key={`${session.generation}:${id}`} scene={{ ...scene, id }} volume={0} />
      {line && (
        <Dialogue
          key={line.id}
          text={line.text}
          paused={!!active?.paused}
          advance={() => send({ type: "advance" })}
        />
      )}
    </>
  );
  const panel = run && !player && (
    <HostPanel
      key={session.generation}
      run={run}
      locate={locate}
      actor={actor}
      target={target}
      interact={interact}
      send={send}
    />
  );

  return {
    project: view,
    commit,
    go: (scene: string) => {
      if (!player) send({ type: "scene", scene });
    },
    portal: (id: string) => {
      if (!player) send({ type: "portal", id });
    },
    setFree: (free: boolean) => {
      if (!player) send({ type: "free", free });
    },
    reset,
    trace: !player && run ? run.trace : [],
    panel: panel || null,
    toolbar: toolbar ?? null,
    overlay: overlay ?? null,
    busy: visible,
    locked: run?.locked ?? false,
  };
}
