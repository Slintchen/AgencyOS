import assert from "node:assert/strict";
import test from "node:test";
import { resolveBindings } from "../src/platform/tactical-map/events/map/bindings";
import { emptyBook, type Script } from "../src/platform/tactical-map/events/types";
import { pawn } from "../src/platform/tactical-map/inn";
import type { Workspace } from "../src/platform/tactical-map/MapDialogs";
import { emptyScene } from "../src/platform/tactical-map/model";
import { editRoom, makeRoom, serializeProject } from "../src/platform/tactical-map/scenes";
import { prepareStudioMapCommand } from "../src/platform/tactical-map/studioMapCommand";

function shortcut(overrides: Partial<KeyboardEvent> = {}) {
  return Object.assign(new Event("keydown", { cancelable: true }), {
    key: "s",
    ctrlKey: true,
    ...overrides,
  }) as KeyboardEvent;
}

function editor(blur: () => void, field: Partial<HTMLInputElement> = {}, modal = () => false) {
  const input = Object.assign(field, { blur });
  return {
    isConnected: true,
    ownerDocument: { querySelector: () => (modal() ? {} : null) },
    querySelector: () => input,
  } as unknown as HTMLElement;
}

test("Ctrl+S serializes the focused pawn's new name without a separate click", () => {
  const scene = emptyScene("门厅", 5, 5);
  scene.pawns = [pawn("guard", "新棋子", 0, 1, 1)];
  const project = { active: "room", rooms: [makeRoom(scene, "room")] };
  const design = { current: { project, sheets: [] } };
  const root = editor(() => {
    const pawns = [{ ...scene.pawns[0], name: "灯塔守卫甲" }];
    design.current = { project: editRoom(project, "room", { ...scene, pawns }), sheets: [] };
  });
  const save = prepareStudioMapCommand(shortcut(), false, root, design);
  assert.equal(save?.action, "save");
  assert.equal(serializeProject(save.project).scenes[0].scene.pawns[0].name, "灯塔守卫甲");
});

function zone(id: string, x: number): Script {
  return {
    id,
    home: "room",
    title: "踏入",
    audience: { kind: "host" },
    steps: [],
    triggers: [{ type: "enter_zone", id: `trigger-${id}`, scene: "room", x, y: 1, radius: 0 }],
  };
}

test("Cmd+S respects the decision on a deferred event coordinate conflict", () => {
  for (const accept of [false, true]) {
    const book = { ...emptyBook, events: [zone("first", 0), zone("other", 3)] };
    const project = { active: "room", rooms: [makeRoom(emptyScene("门厅", 5, 5), "room")], book };
    const design = { current: { project, sheets: [] } };
    let x = 3;
    const root = editor(
      () => {
        const next = resolveBindings(book, zone("first", x), project, () => accept);
        if (next) design.current = { project: { ...project, book: next }, sheets: [] };
        else x = 0;
      },
      {
        type: "number",
        get valueAsNumber() {
          return x;
        },
      },
    );
    const cmd = shortcut({ ctrlKey: false, metaKey: true, key: "S" });
    const result = prepareStudioMapCommand(cmd, false, root, design);
    assert.ok(cmd.defaultPrevented);
    if (accept) {
      assert.equal(result?.action, "save");
      const events = serializeProject(result.project).book!.events;
      assert.deepEqual(events[0].triggers, zone("first", 3).triggers);
      assert.equal(events[1].triggers[0].type, "manual");
    } else {
      assert.equal(result?.action, undefined);
      assert.deepEqual(design.current.project.book.events, [zone("first", 0), zone("other", 3)]);
    }
  }
});

test("an invalid coordinate keeps the field focused and reports its allowed range", () => {
  const root = editor(() => assert.fail("invalid coordinate was discarded"), {
    type: "number",
    ariaInvalid: "true",
    title: "X · 列：0–4，整数",
    valueAsNumber: 5,
  });
  const project = { active: "room", rooms: [makeRoom(emptyScene("门厅", 5, 5), "room")] };
  for (const cmd of [shortcut(), "save", "export"] as const) {
    const result = prepareStudioMapCommand(cmd, false, root, { current: { project, sheets: [] } });
    assert.equal(result?.action, undefined);
    assert.match(result?.error ?? "", /X · 列：0–4/);
  }
});

function workspace(): Workspace {
  const room = makeRoom(emptyScene("门厅", 5, 5), "room");
  return { project: { active: room.id, rooms: [room] }, sheets: [] };
}

test("undo and Escape reach an invalid field; cancelling its draft preserves other edits", () => {
  const design = { current: workspace() };
  const scene = design.current.project.rooms[0].history.scene;
  scene.pawns = [pawn("guard", "灯塔守卫乙", 0, 1, 1)];
  const field = { type: "number", ariaInvalid: "true", valueAsNumber: 999 };
  const root = editor(() => {}, field);
  for (const event of [shortcut({ key: "z" }), shortcut({ key: "Escape", ctrlKey: false })]) {
    event.stopImmediatePropagation = () => assert.fail("field shortcut was intercepted");
    assert.equal(prepareStudioMapCommand(event, false, root, design), undefined);
    assert.equal(event.defaultPrevented, false);
  }
  field.ariaInvalid = "false";
  field.valueAsNumber = 0;
  const saved = prepareStudioMapCommand(shortcut(), false, root, design);
  assert.equal(saved?.action, "save");
  assert.equal(serializeProject(saved.project).scenes[0].scene.pawns[0].name, "灯塔守卫乙");
});

test("modals, composition, auto-repeat and busy commands leave the field alone", () => {
  const design = { current: workspace() };
  const ignore = () => assert.fail("the pending field must not blur");
  const root = editor(ignore);
  for (const e of [shortcut({ repeat: true }), shortcut({ isComposing: true })]) {
    assert.equal(prepareStudioMapCommand(e, false, root, design), undefined);
    assert.ok(e.defaultPrevented);
  }
  const modal = editor(ignore, {}, () => true);
  assert.equal(prepareStudioMapCommand(shortcut(), false, modal, design), undefined);
  assert.equal(prepareStudioMapCommand(shortcut(), true, root, design), undefined);
  const refresh = shortcut({ key: "F5", ctrlKey: false });
  assert.equal(prepareStudioMapCommand(refresh, true, root, design), undefined);
  assert.ok(refresh.defaultPrevented);
  const plain = shortcut({ ctrlKey: false });
  assert.equal(prepareStudioMapCommand(plain, false, root, design), undefined);
  assert.equal(plain.defaultPrevented, false);
});

test("a dialog opened or a session closed during blur never delivers a stale design", () => {
  const design: { current: Workspace | null } = { current: workspace() };
  let open = false;
  const modal = editor(
    () => {
      open = true;
    },
    {},
    () => open,
  );
  assert.equal(prepareStudioMapCommand(shortcut(), false, modal, design), undefined);
  const closing = editor(() => {
    design.current = null;
  });
  assert.equal(prepareStudioMapCommand(shortcut(), false, closing, design), undefined);
});

test("a rehearsal change stays out of the saved and exported design", () => {
  for (const command of [shortcut(), "save", "export"] as const) {
    const design = { current: workspace() };
    const root = editor(() => {
      design.current.project.rooms[0].run = emptyScene("本次试跑", 5, 5);
    });
    const ready = prepareStudioMapCommand(command, false, root, design);
    assert.ok(ready?.action);
    assert.equal(serializeProject(ready.project).scenes[0].scene.name, "门厅");
  }
});
