import { useMemo, useState } from "react";
import type { Mode, Point } from "../model";
import type { Project } from "../scenes";
import type { Sheet } from "../sheets";
import { getSheet } from "../library";
import { validPropTile } from "./actions/tiles";
import { findStep, moveStep, removeStep, replaceStep } from "./tree";
import { validateBook } from "./validation";
import {
  emptyBook,
  type Book,
  type Editor,
  type EventTool,
  type Insert,
  type Issue,
  type Script,
  type Selection,
} from "./types";

type Options = {
  project: Project;
  sheets: Sheet[];
  mode: Mode;
  active: boolean;
  commit: (book: Book) => void;
  activate: () => void;
  go: (id: string) => void;
  notify: (message: string) => void;
};

type Pick = { scene: string; original: Project; apply: (point: Point) => void };
type Dialog = "variables" | "issues" | Insert;

export function useEditor({
  project,
  sheets,
  mode,
  active,
  commit,
  activate,
  go,
  notify,
}: Options) {
  const editing = mode === "edit";
  const book = project.book ?? emptyBook;
  const [selection, choose] = useState<Selection>();
  const [focusIssue, locate] = useState<Issue>();
  const [tool, setTool] = useState<EventTool>("select");
  const [marks, mark] = useState(true);
  const [pick, target] = useState<Pick>();
  const [dialog, open] = useState<Dialog>();
  const [expanded, expand] = useState(active);
  const [hostGraph, showHostGraph] = useState(true);
  const [inspecting, inspect] = useState(false);
  const picking = pick?.original === project && editing;
  const scenes = useMemo(
    () => book.events.filter((e) => e.home === project.active),
    [book, project.active],
  );
  const current = scenes.find((e) => e.id === selection?.eventId) ?? scenes[0];
  const step =
    current && current.id === selection?.eventId && selection.stepId
      ? findStep(current, selection.stepId)
      : undefined;
  const issues = useMemo(
    () =>
      editing ? validateBook(book, project, (tile) => validPropTile(tile, sheets, getSheet)) : [],
    [book, editing, project, sheets],
  );
  const shown = editing ? expanded : mode === "host" && hostGraph && !!scenes.length;

  function cancel() {
    locate(undefined);
    target(undefined);
    setTool("select");
  }
  function reset() {
    cancel();
    inspect(false);
    open(undefined);
    choose(undefined);
  }
  function enter() {
    if (!editing) return;
    cancel();
    activate();
    expand(true);
    mark(true);
  }
  function focus(next: Selection, show: boolean) {
    choose(next);
    expand(true);
    inspect(show);
  }
  function select(next: Selection, show = false) {
    const event = book.events.find((e) => e.id === next.eventId);
    if (!event || !editing) return;
    cancel();
    if (event.home !== project.active && project.rooms.some((r) => r.id === event.home))
      go(event.home);
    focus(next, show);
  }
  function change(next: Book, focus?: Selection, showDetails = false) {
    if (!editing) return;
    locate(undefined);
    target(undefined);
    commit(next);
    if (focus) choose(focus);
    if (showDetails) {
      expand(true);
      inspect(true);
    }
  }
  function update(event: Script, stepId?: string) {
    change(
      { ...book, events: book.events.map((e) => (e.id === event.id ? event : e)) },
      { eventId: event.id, stepId },
    );
  }
  function editTree(eventId: string, apply: (event: Script) => Script, stepId?: string) {
    const event = scenes.find((e) => e.id === eventId);
    if (!editing || !event) return;
    try {
      update(apply(event), stepId);
    } catch (error) {
      notify(error instanceof Error ? error.message : "无法修改步骤");
    }
  }
  function showIssue(issue: Issue) {
    open(undefined);
    if (issue.eventId) {
      enter();
      select({ eventId: issue.eventId, stepId: issue.stepId }, true);
      locate({ ...issue });
      notify(issue.message);
    } else open("variables");
  }
  function show(value: boolean) {
    if (editing) expand(value);
    else showHostGraph(value);
    if (!value) cancel();
  }
  const editor: Editor = {
    book,
    project,
    sheets,
    current,
    step,
    issues,
    focusIssue,
    enter,
    change,
    select,
    update,
    notify,
    replace(next) {
      if (current) editTree(current.id, (e) => replaceStep(e, next), next.id);
    },
    remove({ eventId, stepId }) {
      const event = scenes.find((e) => e.id === eventId);
      if (!editing || !event) return;
      if (stepId) {
        const step = findStep(event, stepId);
        if (
          !step ||
          !confirm(step.kind === "condition" ? "删除本条件及其所有分支和步骤？" : "删除这个步骤？")
        )
          return;
        editTree(eventId, (e) => removeStep(e, stepId));
      } else if (confirm(`删除「${event.title}」及其全部步骤和地图绑定？`)) {
        change({ ...book, events: book.events.filter((e) => e !== event) });
        cancel();
        inspect(false);
      }
    },
    add(position) {
      if (!editing) return;
      cancel();
      expand(true);
      open(position);
    },
    connect(position, stepId) {
      editTree(position.eventId, (e) => moveStep(e, stepId, position), stepId);
    },
    variables() {
      if (!editing) return;
      cancel();
      open("variables");
    },
    pick(scene, apply) {
      if (!editing) return;
      if (!project.rooms.some((room) => room.id === scene)) return notify("请先选择有效场景");
      enter();
      target({ scene, original: project, apply });
    },
    picking,
    picked(point) {
      if (!picking || !pick) return;
      target(undefined);
      pick.apply(point);
    },
    cancelPick: cancel,
    tool,
    setTool(next) {
      if (!editing) return;
      target(undefined);
      activate();
      mark(true);
      setTool(next);
    },
    markers: marks && (active || shown || mode === "host"),
    toggleMarkers: () => mark(!marks),
  };
  function addStep() {
    if (current) editor.add({ eventId: current.id, after: step?.id ?? current.steps.at(-1)?.id });
    else {
      enter();
      notify("请先在地图上点选一格，或通过「新建事件」创建事件。");
    }
  }
  return {
    editor,
    scenes,
    shown,
    show,
    reset,
    cancel,
    focus,
    addStep,
    dialog,
    open,
    showIssue,
    inspecting,
    inspect,
    pickRoom: picking ? project.rooms.find((room) => room.id === pick?.scene) : undefined,
  };
}

export type Studio = ReturnType<typeof useEditor>;
