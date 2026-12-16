import { tableFeatures } from "../src/platform/tableFeatures.ts";
import test from "node:test";
import assert from "node:assert/strict";
import type { Me } from "../src/api.ts";
import {
  canLaunchModule,
  canReadModuleGmMaterial,
  hasActiveModuleGrant,
  isCocScenarioKeeper,
  isCocScenarioObserver,
  isCocScenarioParticipant,
  isMissionHost,
  isMissionObserver,
  isMissionParticipant,
  isPlatformGm,
} from "../src/platform/permissions.ts";
import {
  getDedicatedAdapter,
  hasSupportedSheets,
  hasUnsupportedSheetFormat,
  resolveModuleEntry,
} from "../src/module-ui/registry.ts";
import {
  canDisplayRealtimeTableMessage,
  canHostEndGenericTable,
  didTableAccessNarrow,
  formatDiceTerm,
  mergeDiceRollsNewestFirst,
  mergeTableMessages,
  rollAsTableMessage,
} from "../src/platform/helpers.ts";
import {
  buildActionParams,
  buildSheetPatch,
  defaultForField,
  endSheetAction,
  formatActionPostRefreshWarning,
  formatUncertainActionNotice,
  getInFlightSheetAction,
  getSheetActionNotice,
  endedTableSheetsNotice,
  formatSnapshotNotice,
  hostSeatKinds,
  isSheetActionAvailable,
  isSheetSnapshot,
  npcSeatCandidates,
  seatAtTable,
  mergeAuthoritativeSheetRead,
  mergeSheetSaveResponse,
  pickLabel,
  reconcileIncomingSheet,
  reconcileSavedSheetWithDraft,
  resolveLateSaveResponse,
  setSheetActionNotice,
  subscribeSheetActionLock,
  tryBeginSheetAction,
  validateFieldValue,
} from "../src/platform/sheets/helpers.ts";
import type {
  DiceRoll,
  RulesModule,
  Sheet,
  SheetAction,
  SheetField,
  SheetKind,
  SheetTemplate,
  TableMessage,
} from "../src/platform/types.ts";

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "u-player",
    email: "player@example.test",
    displayName: "Player",
    role: "player",
    grants: [],
    canLaunch: [],
    ...overrides,
  };
}

function makeField(overrides: Partial<SheetField> & Pick<SheetField, "id" | "type">): SheetField {
  return {
    label: { "zh-CN": overrides.id, en: overrides.id },
    hint: null,
    see: "table",
    edit: "owner",
    computed: false,
    default: null,
    min: null,
    max: null,
    maxLength: null,
    multiline: false,
    options: null,
    item: null,
    maxItems: null,
    ...overrides,
  };
}

test("permissions: platform GM, temporary host grant, observer, and participant matrix", () => {
  const gm = makeMe({ id: "u-gm", role: "gm", canLaunch: ["ta", "coc7", "dice-chat"] });
  const tempTaGm = makeMe({
    id: "u-temp",
    role: "player",
    canLaunch: ["ta"],
    grants: [
      {
        id: "g-1",
        userId: "u-temp",
        module: "ta",
        tableId: null,
        grantedBy: "u-gm",
        createdAt: "2026-01-01T00:00:00.000Z",
        expiresAt: null,
        revokedAt: null,
        usedTableId: null,
        usedAt: null,
        state: "available",
      },
    ],
  });
  const pendingGrantUser = makeMe({
    id: "u-pending",
    grants: [
      {
        id: "g-p",
        userId: "u-pending",
        module: "ta",
        tableId: null,
        grantedBy: "u-gm",
        createdAt: "2026-01-01T00:00:00.000Z",
        expiresAt: null,
        revokedAt: null,
        usedTableId: null,
        usedAt: "2026-01-01T00:01:00.000Z",
        state: "pending",
      },
    ],
  });

  assert.equal(isPlatformGm(gm), true);
  assert.equal(isPlatformGm(tempTaGm), false);

  // canLaunchModule stays false until /auth/me has loaded.
  assert.equal(canLaunchModule(gm, false, "ta"), false);
  assert.equal(canLaunchModule(gm, true, "ta"), true);
  assert.equal(canLaunchModule(tempTaGm, true, "ta"), true);
  assert.equal(canLaunchModule(tempTaGm, true, "coc7"), false);

  // Module GM material access: available/active grant or platform GM, never pending/revoked/ended.
  assert.equal(hasActiveModuleGrant(tempTaGm, "ta"), true);
  assert.equal(hasActiveModuleGrant(pendingGrantUser, "ta"), false);
  assert.equal(canReadModuleGmMaterial(gm, "ta"), true);
  assert.equal(canReadModuleGmMaterial(tempTaGm, "ta"), true);
  assert.equal(canReadModuleGmMaterial(pendingGrantUser, "ta"), false);

  // TA mission hostIds overrides createdBy when present; legacy fallback uses createdBy.
  const handedOverMission = {
    createdBy: "u-gm",
    hostIds: ["u-temp"],
    participantIds: ["u-gm"],
  };
  assert.equal(isMissionHost(handedOverMission, "u-temp"), true);
  assert.equal(isMissionHost(handedOverMission, "u-gm"), false);
  assert.equal(isMissionParticipant(handedOverMission, "u-gm"), true);
  assert.equal(isMissionObserver(handedOverMission, gm), false);

  const observedMission = {
    createdBy: "u-temp",
    hostIds: ["u-temp"],
    participantIds: ["u-player"],
  };
  assert.equal(isMissionObserver(observedMission, gm), true);
  assert.equal(isMissionObserver(observedMission, tempTaGm), false);

  const legacyMission = { createdBy: "u-gm", participantIds: ["u-player"] };
  assert.equal(isMissionHost(legacyMission, "u-gm"), true);

  // CoC7 keeper vs participant vs observer.
  const cocScenario = {
    keeperId: "u-temp",
    participants: [{ userId: "u-player" }],
  };
  assert.equal(isCocScenarioKeeper(cocScenario, "u-temp"), true);
  assert.equal(isCocScenarioKeeper(cocScenario, "u-gm"), false);
  assert.equal(isCocScenarioParticipant(cocScenario, "u-player"), true);
  assert.equal(isCocScenarioObserver(cocScenario, gm), true);
  assert.equal(isCocScenarioObserver(cocScenario, tempTaGm), false);
});

test("module registry: only ta/coc7 have dedicated adapters; unknown modules use generic UI", () => {
  assert.ok(getDedicatedAdapter("ta"));
  assert.ok(getDedicatedAdapter("coc7"));
  assert.equal(getDedicatedAdapter("dice-chat"), null);
  assert.equal(getDedicatedAdapter("custom-rpg"), null);

  const baseModule: RulesModule = {
    id: "custom-rpg",
    name: "Custom RPG",
    version: "1.0.0",
    api: "0.2.3",
    state: "running",
    capabilities: ["tables.generic-v1", "sheets.v1"],
    tables: {
      generic: true,
      kind: "table",
      chat: true,
      spectators: "platform_gm",
      openHosting: false,
    },
    dice: { freeRolls: true },
    entry: { api: "/api/v1/modules/custom-rpg", web: "https://untrusted.example/app.js" },
    sheets: { format: 1, language: "en", kinds: [] },
  };

  assert.equal(tableFeatures(baseModule).chat, true);
  const legacy = {
    ...baseModule,
    capabilities: ["coc7.combat-v1"],
    tables: { ...baseModule.tables, generic: false, chat: false },
  };
  assert.equal(tableFeatures(legacy).autoCombat, true);
  const custom = {
    ...legacy,
    tables: {
      ...legacy.tables,
      features: {
        chat: false,
        board: true,
        rulebooks: true,
        autoCombat: false,
        tacticalMap: false,
        music: false,
      },
    },
  };
  assert.equal(tableFeatures(custom).board, true);
  assert.equal(tableFeatures(custom).autoCombat, false);
  assert.equal(tableFeatures({ ...custom, state: "failed" }).board, false);
  const entry = resolveModuleEntry(baseModule, "player");
  assert.deepEqual(entry, {
    kind: "generic-tables",
    to: "/workspace/modules/custom-rpg/tables",
    sheetsTo: "/workspace/modules/custom-rpg/sheets",
    badge: "通用桌界面",
  });
  assert.equal(hasSupportedSheets(baseModule), true);
  assert.equal(hasUnsupportedSheetFormat(baseModule), false);

  const futureFormat: RulesModule = {
    ...baseModule,
    sheets: { format: 2, language: "en", kinds: [] },
  };
  assert.equal(hasSupportedSheets(futureFormat), false);
  assert.equal(hasUnsupportedSheetFormat(futureFormat), true);
  assert.equal(resolveModuleEntry(futureFormat, "player")?.kind, "generic-tables");

  const taMod: RulesModule = { ...baseModule, id: "ta" };
  assert.equal(resolveModuleEntry(taMod, "gm")?.to, "/ta/branches");
  assert.equal(resolveModuleEntry(taMod, "player")?.to, "/ta/branches");

  const failedMod: RulesModule = { ...baseModule, state: "failed", reason: "init failed" };
  assert.equal(resolveModuleEntry(failedMod, "gm"), null);
});

test("generic table helpers: message dedup, roll.id identity, and ordering", () => {
  const roll: DiceRoll = {
    id: "r-1",
    module: "dice-chat",
    tableId: "t-1",
    actorId: "u-1",
    expression: "2d6+1",
    terms: [
      {
        sign: 1,
        count: 2,
        sides: 6,
        keep: null,
        faces: [3, 5],
        kept: [3, 5],
        subtotal: 8,
      },
    ],
    modifier: 1,
    total: 9,
    visibility: "table",
    purpose: "test",
    createdAt: "2026-01-01T00:00:02.000Z",
  };
  const m1: TableMessage = {
    id: "m-1",
    tableId: "t-1",
    kind: "text",
    authorId: "u-1",
    authorName: "Alice",
    text: "hello",
    roll: null,
    createdAt: "2026-01-01T00:00:01.000Z",
  };
  const rollMsgFromApi = rollAsTableMessage("t-1", roll, null);
  const rollMsgFromPush: TableMessage = {
    ...rollMsgFromApi,
    authorName: "Alice",
  };

  const merged = mergeTableMessages([m1, rollMsgFromApi], [rollMsgFromPush]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, "m-1");
  assert.equal(merged[1].id, "r-1");
  assert.equal(merged[1].authorName, "Alice");

  const roll2: DiceRoll = { ...roll, id: "r-2", createdAt: "2026-01-01T00:00:03.000Z" };
  const log = mergeDiceRollsNewestFirst([roll], [roll2, roll]);
  assert.deepEqual(
    log.map((r) => r.id),
    ["r-2", "r-1"],
  );
  assert.equal(formatDiceTerm(roll.terms[0], 0), "2d6");
});

test("sheet helpers: localization, all 7 types validation, dirty-only patch, and action params", () => {
  assert.equal(pickLabel({ en: "Strength", "zh-CN": "力量" }, "en"), "力量");
  assert.equal(pickLabel({ en: "Strength", zh: "力量" }, "en"), "力量");
  assert.equal(pickLabel({ en: "Strength", fr: "Force" }, "en"), "Strength");

  const textField = makeField({ id: "bio", type: "text", maxLength: 5, multiline: false });
  assert.equal(validateFieldValue(textField, "hi\nno", "en").ok, false);
  assert.equal(validateFieldValue(textField, "123456", "en").ok, false);
  assert.deepEqual(validateFieldValue(textField, "12345", "en"), { ok: true, value: "12345" });

  const intField = makeField({ id: "lvl", type: "integer", min: 1, max: 10, default: 1 });
  assert.equal(validateFieldValue(intField, 2.5, "en").ok, false);
  assert.equal(validateFieldValue(intField, 0, "en").ok, false);
  assert.deepEqual(validateFieldValue(intField, "5", "en"), { ok: true, value: 5 });

  const numField = makeField({ id: "wt", type: "number", min: 0, max: 99.5, default: 1.5 });
  assert.deepEqual(validateFieldValue(numField, "12.5", "en"), { ok: true, value: 12.5 });

  const choiceField = makeField({
    id: "role",
    type: "choice",
    options: [
      { value: "scout", label: { en: "Scout" } },
      { value: "medic", label: { en: "Medic" } },
    ],
  });
  assert.equal(validateFieldValue(choiceField, "mage", "en").ok, false);
  assert.deepEqual(validateFieldValue(choiceField, "medic", "en"), { ok: true, value: "medic" });

  const boolField = makeField({ id: "ready", type: "boolean", default: false });
  assert.deepEqual(validateFieldValue(boolField, true, "en"), { ok: true, value: true });

  const resField = makeField({
    id: "hp",
    type: "resource",
    min: 0,
    max: 20,
    default: { current: 10, max: 10 },
  });
  assert.equal(validateFieldValue(resField, { current: 12, max: 10 }, "en").ok, false);
  assert.equal(validateFieldValue(resField, { current: 10, max: 25 }, "en").ok, false);
  assert.deepEqual(validateFieldValue(resField, { current: "8", max: "12" }, "en"), {
    ok: true,
    value: { current: 8, max: 12 },
  });

  const listField = makeField({
    id: "gear",
    type: "list",
    maxItems: 2,
    item: [
      makeField({ id: "title", type: "text", maxLength: 20 }),
      makeField({ id: "qty", type: "integer", min: 1, max: 99 }),
    ],
  });
  const listRes = validateFieldValue(
    listField,
    [
      { _key: "local-1", id: "row-existing", title: "Rope", qty: "2" },
      { _key: "local-2", title: "Torch", qty: 1 },
    ],
    "en",
  );
  assert.equal(listRes.ok, true);
  if (listRes.ok) {
    assert.deepEqual(listRes.value, [
      { id: "row-existing", title: "Rope", qty: 2 },
      { title: "Torch", qty: 1 },
    ]);
  }
  assert.equal(
    validateFieldValue(
      listField,
      [
        { title: "a", qty: 1 },
        { title: "b", qty: 1 },
        { title: "c", qty: 1 },
      ],
      "en",
    ).ok,
    false,
  );

  const computedField = makeField({ id: "bonus", type: "integer", computed: true, edit: "nobody" });
  const unknownField = makeField({ id: "mystery", type: "future_widget" });
  const hiddenField = makeField({ id: "secret", type: "text", see: "host", edit: "host" });

  assert.deepEqual(defaultForField(resField), { current: 10, max: 10 });
  assert.equal(defaultForField(unknownField), null);

  const kind: SheetKind = {
    id: "hero",
    label: { en: "Hero" },
    seat: "required",
    groups: [
      {
        id: "main",
        label: { en: "Main" },
        fields: [textField, intField, computedField, unknownField, hiddenField, listField],
      },
    ],
    actions: [],
  };
  const sheet: Sheet = {
    id: "s-1",
    module: "custom-rpg",
    kind: "hero",
    ownerId: "u-1",
    name: "Aria",
    values: {
      bio: "hi",
      lvl: 1,
      bonus: 4,
      mystery: { raw: 1 },
      gear: [{ id: "row-1", title: "Rope", qty: 1 }],
    },
    editable: ["bio", "lvl", "bonus", "mystery", "secret", "gear"],
    version: 3,
    access: { owner: true, host: false, viewer: true },
    tables: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  // Dirty-only: unchanged `bio`/`gear`, excluded `bonus`(computed)/`mystery`(unknown)/`secret`(not in values).
  const patch = buildSheetPatch(
    sheet,
    kind,
    "Aria",
    {
      bio: "hi",
      lvl: "2",
      bonus: 99,
      mystery: "tampered",
      secret: "tampered",
      gear: [{ _key: "k1", id: "row-1", title: "Rope", qty: 1 }],
    },
    "en",
  );
  assert.equal(patch.dirty, true);
  assert.deepEqual(patch.dirtyFields, ["lvl"]);
  assert.deepEqual(patch.payload, { version: 3, values: { lvl: 2 } });
  assert.deepEqual(patch.errors, {});

  // Action params validation.
  const action: SheetAction = {
    id: "strike",
    label: { en: "Strike" },
    hint: null,
    group: "main",
    list: null,
    who: "owner",
    params: [makeField({ id: "mod", type: "integer", min: -5, max: 5, default: 0 })],
  };
  const goodParams = buildActionParams(action, { mod: "2" }, "en");
  assert.deepEqual(goodParams, { params: { mod: 2 }, errors: {} });
  const badParams = buildActionParams(action, { mod: 9 }, "en");
  assert.ok(badParams.errors.mod);
});

test("table helpers: access narrowing detection and host end permission on recruiting/active", () => {
  const observer = { host: false, member: false, viewer: true, secrets: true, played: false };
  const gmAsPlayer = { host: false, member: true, viewer: true, secrets: false, played: true };
  const host = { host: true, member: false, viewer: true, secrets: true, played: false };
  const outsider = { host: false, member: false, viewer: false, secrets: false, played: false };

  // Initial load never counts as narrowing.
  assert.equal(didTableAccessNarrow(null, observer), false);
  // Platform GM observer -> seated player loses `secrets` even though `viewer` stays true.
  assert.equal(didTableAccessNarrow(observer, gmAsPlayer), true);
  // Host handed over to someone else while becoming outsider or player narrows access.
  assert.equal(didTableAccessNarrow(host, outsider), true);
  assert.equal(didTableAccessNarrow(host, gmAsPlayer), true);
  // Widening (outsider -> player) or unchanged scope does not narrow.
  assert.equal(didTableAccessNarrow(outsider, gmAsPlayer), false);
  assert.equal(didTableAccessNarrow(gmAsPlayer, gmAsPlayer), false);

  // Host may end both recruiting and active tables, but not already-ended tables.
  assert.equal(canHostEndGenericTable({ status: "recruiting", access: host }), true);
  assert.equal(canHostEndGenericTable({ status: "active", access: host }), true);
  assert.equal(canHostEndGenericTable({ status: "ended", access: host }), false);
  assert.equal(canHostEndGenericTable({ status: "recruiting", access: gmAsPlayer }), false);
  assert.equal(canHostEndGenericTable({ status: "active", access: observer }), false);

  // Realtime `hosts` roll visibility: allow actor's own roll, hosts, and secret-capable observers;
  // drop other users' `hosts` rolls once access narrowed (`secrets: false, host: false`).
  const ownHostsRollMsg: TableMessage = {
    id: "r-own",
    tableId: "t-1",
    kind: "roll",
    authorId: "u-player",
    authorName: "Player",
    text: null,
    roll: {
      id: "r-own",
      module: "dice-chat",
      tableId: "t-1",
      actorId: "u-player",
      expression: "1d20",
      terms: [],
      modifier: 0,
      total: 14,
      visibility: "hosts",
      purpose: "secret check",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const otherHostsRollMsg: TableMessage = {
    ...ownHostsRollMsg,
    id: "r-other",
    authorId: "u-host",
    roll: { ...ownHostsRollMsg.roll!, id: "r-other", actorId: "u-host" },
  };
  assert.equal(canDisplayRealtimeTableMessage(ownHostsRollMsg, gmAsPlayer, "u-player"), true);
  assert.equal(canDisplayRealtimeTableMessage(otherHostsRollMsg, gmAsPlayer, "u-player"), false);
  assert.equal(canDisplayRealtimeTableMessage(otherHostsRollMsg, observer, "u-gm"), true);
  assert.equal(canDisplayRealtimeTableMessage(otherHostsRollMsg, host, "u-host"), true);
});

test("reconcileIncomingSheet: preserves editable draft, revokes lost visibility/editability on conflict", () => {
  const kind: SheetKind = {
    id: "character",
    label: { en: "Character" },
    seat: "optional",
    groups: [
      {
        id: "main",
        label: { en: "Main" },
        fields: [
          makeField({ id: "concept", type: "text", maxLength: 80 }),
          makeField({ id: "luck", type: "integer", min: 0, max: 10, edit: "both" }),
          makeField({ id: "hostNote", type: "text", maxLength: 200, see: "hosts", edit: "host" }),
        ],
      },
    ],
    actions: [],
  };
  const base: Sheet = {
    id: "s-1",
    module: "dice-chat",
    kind: "character",
    owner: { id: "u-1", displayName: "Alice" },
    name: "Hero",
    values: { concept: "Scout", luck: 3, hostNote: "Secret" },
    editable: ["concept", "luck", "hostNote"],
    version: 2,
    access: { owner: true, host: true, viewer: true, secrets: true },
    tables: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  // Same version, new object from polling while dirty -> preserve editable draft, drop hidden hostNote.
  const polledSameVersion: Sheet = {
    ...base,
    access: { owner: true, host: false, viewer: true, secrets: false },
    editable: ["concept", "luck"],
    values: { concept: "Scout", luck: 3 },
    tables: [{ id: "t-1", title: "Session 1", status: "active", actions: ["roll"] }],
  };
  const sameDirty = reconcileIncomingSheet(
    base,
    polledSameVersion,
    kind,
    "Hero",
    { concept: "Ranger", luck: 3, hostNote: "Edited secret" },
    "en",
  );
  assert.equal(sameDirty.action, "preserve-draft");
  if (sameDirty.action === "preserve-draft") {
    assert.equal(sameDirty.base.tables.length, 1);
    assert.equal(Object.hasOwn(sameDirty.base.values, "hostNote"), false);
    assert.equal(Object.hasOwn(sameDirty.draftValues, "hostNote"), false);
    assert.equal(sameDirty.draftValues.concept, "Ranger");
  }

  // Newer version while dirty AND lost hostNote + lost editability on luck ->
  // conflict keeps ONLY still-editable `concept` draft, immediately drops `hostNote` and resets `luck` to server value.
  const newerNarrowed: Sheet = {
    ...base,
    version: 3,
    name: "Hero",
    access: { owner: true, host: false, viewer: true, secrets: false },
    editable: ["concept"],
    values: { concept: "Scout v3", luck: 5 },
  };
  const conflict = reconcileIncomingSheet(
    base,
    newerNarrowed,
    kind,
    "Hero",
    { concept: "Ranger", luck: 9, hostNote: "Edited secret" },
    "en",
  );
  assert.equal(conflict.action, "conflict");
  if (conflict.action === "conflict") {
    assert.equal(conflict.latest.version, 3);
    assert.equal(Object.hasOwn(conflict.base.values, "hostNote"), false);
    assert.equal(Object.hasOwn(conflict.draftValues, "hostNote"), false);
    assert.deepEqual(conflict.base.editable, ["concept"]);
    assert.equal(conflict.base.values.luck, 5);
    assert.equal(conflict.draftValues.luck, 5);
    assert.equal(conflict.draftValues.concept, "Ranger");
  }

  // Newer version where user ONLY edited a field they just lost permission for ->
  // no editable edits remain, so reset cleanly to latest server snapshot without stale conflict.
  const onlyHostEditLost = reconcileIncomingSheet(
    base,
    newerNarrowed,
    kind,
    "Hero",
    { concept: "Scout", luck: 3, hostNote: "Edited secret" },
    "en",
  );
  assert.equal(onlyHostEditLost.action, "reset");
  if (onlyHostEditLost.action === "reset") {
    assert.equal(onlyHostEditLost.base.version, 3);
    assert.equal(Object.hasOwn(onlyHostEditLost.base.values, "hostNote"), false);
  }

  // Newer version while clean -> reset cleanly.
  const cleanAdvance = reconcileIncomingSheet(
    base,
    newerNarrowed,
    kind,
    "Hero",
    { concept: "Scout", luck: 3, hostNote: "Secret" },
    "en",
  );
  assert.equal(cleanAdvance.action, "reset");
  if (cleanAdvance.action === "reset") {
    assert.equal(cleanAdvance.base.version, 3);
  }

  // Older stale response -> ignore.
  const olderStale: Sheet = { ...base, version: 1 };
  assert.deepEqual(
    reconcileIncomingSheet(base, olderStale, kind, "Hero", { concept: "Ranger" }, "en"),
    { action: "ignore" },
  );

  // Different sheet id -> always reset.
  const otherSheet: Sheet = { ...base, id: "s-2", version: 0 };
  const switched = reconcileIncomingSheet(
    base,
    otherSheet,
    kind,
    "Hero",
    { concept: "Ranger" },
    "en",
  );
  assert.equal(switched.action, "reset");
  if (switched.action === "reset") {
    assert.equal(switched.base.id, "s-2");
  }
});

test("resolveLateSaveResponse & isSheetActionAvailable: prevent late save privilege restoration, keep newly opened actions, and block cross-table action submit", () => {
  const savedWithHostRights: Sheet = {
    id: "s-1",
    module: "dice-chat",
    kind: "character",
    owner: { id: "u-owner", displayName: "Owner" },
    name: "Hero",
    values: { concept: "Updated", hostNote: "Secret host note" },
    editable: ["concept", "hostNote"],
    version: 2,
    access: { owner: false, host: true, secrets: true },
    tables: [{ id: "table-A", title: "Table A", status: "recruiting", actions: [] }],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:02.000Z",
  };
  const narrowedAndStartedAtSameVersion: Sheet = {
    ...savedWithHostRights,
    values: { concept: "Updated" },
    editable: [],
    access: { owner: false, host: false, secrets: false },
    tables: [{ id: "table-A", title: "Table A", status: "active", actions: ["roll"] }],
  };

  // Same-version late save (or stale conflict read) after a fresher refresh:
  // must NOT resurrect hostNote or host rights, AND must preserve newly opened table actions!
  const sameVer = resolveLateSaveResponse(
    savedWithHostRights,
    narrowedAndStartedAtSameVersion,
    true,
  );
  assert.equal(sameVer.needsRefetch, false);
  assert.equal(Object.hasOwn(sameVer.sheet.values, "hostNote"), false);
  assert.equal(sameVer.sheet.access.host, false);
  assert.equal(sameVer.sheet.access.secrets, false);
  assert.deepEqual(sameVer.sheet.editable, []);
  assert.deepEqual(sameVer.sheet.tables, [
    { id: "table-A", title: "Table A", status: "active", actions: ["roll"] },
  ]);

  // Narrowed v1 refresh (with newly started table actions) arrived while v2 save was in flight:
  // keep v2 visible values, keep hostNote hidden, preserve active table actions, and request refetch.
  const narrowedOlder: Sheet = {
    ...narrowedAndStartedAtSameVersion,
    version: 1,
    values: { concept: "Old" },
  };
  const afterNarrow = resolveLateSaveResponse(savedWithHostRights, narrowedOlder, true);
  assert.equal(afterNarrow.needsRefetch, true);
  assert.equal(afterNarrow.sheet.version, 2);
  assert.equal(afterNarrow.sheet.values.concept, "Updated");
  assert.equal(Object.hasOwn(afterNarrow.sheet.values, "hostNote"), false);
  assert.equal(afterNarrow.sheet.access.host, false);
  assert.deepEqual(afterNarrow.sheet.tables, [
    { id: "table-A", title: "Table A", status: "active", actions: ["roll"] },
  ]);

  // Newer v3 already present: do not downgrade to v2.
  const newerV3: Sheet = { ...narrowedAndStartedAtSameVersion, version: 3 };
  const olderSave = resolveLateSaveResponse(savedWithHostRights, newerV3, true);
  assert.equal(olderSave.sheet.version, 3);
  assert.equal(olderSave.needsRefetch, false);

  // Normal save with no intervening refresh: adopt saved as-is.
  const preSaveV1: Sheet = {
    ...savedWithHostRights,
    version: 1,
    values: { concept: "Old", hostNote: "Secret" },
  };
  const normalSave = resolveLateSaveResponse(savedWithHostRights, preSaveV1, false);
  assert.equal(normalSave.needsRefetch, false);
  assert.equal(normalSave.sheet.values.hostNote, "Secret host note");

  // Action bound to Table A becomes unavailable once Table A ends (even if Table B still allows `roll`).
  const rollAction: SheetAction = {
    id: "roll",
    label: { en: "Roll" },
    hint: null,
    group: "stats",
    list: null,
    who: "owner",
    params: [],
  };
  const useItemAction: SheetAction = {
    id: "use",
    label: { en: "Use" },
    hint: null,
    group: null,
    list: "items",
    who: "owner",
    params: [],
  };
  const withTwoTables: Sheet = {
    ...savedWithHostRights,
    values: { items: [{ id: "row-1", name: "Potion", count: 1 }] },
    tables: [
      { id: "table-A", title: "Table A", status: "active", actions: ["roll", "use"] },
      { id: "table-B", title: "Table B", status: "active", actions: ["roll", "use"] },
    ],
  };
  const afterTableAEnded: Sheet = {
    ...withTwoTables,
    tables: [{ id: "table-B", title: "Table B", status: "active", actions: ["roll", "use"] }],
  };
  assert.equal(isSheetActionAvailable(withTwoTables, "table-A", rollAction), true);
  assert.equal(isSheetActionAvailable(afterTableAEnded, "table-A", rollAction), false);
  assert.equal(isSheetActionAvailable(afterTableAEnded, "table-B", rollAction), true);
  assert.equal(isSheetActionAvailable(withTwoTables, "table-A", useItemAction, "row-1"), true);
  assert.equal(
    isSheetActionAvailable(withTwoTables, "table-A", useItemAction, "row-missing"),
    false,
  );
});

test("page-level SheetAuthorityState & reconcileSavedSheetWithDraft: simultaneous save/refresh, lower-version newer permissions, and post-submit edits", () => {
  const kind: SheetKind = {
    id: "character",
    label: { en: "Character" },
    seat: "optional",
    groups: [
      {
        id: "main",
        label: { en: "Main" },
        hint: null,
        fields: [
          makeField({ id: "concept", type: "text", maxLength: 60 }),
          makeField({ id: "luck", type: "integer", min: 0, max: 10 }),
          makeField({ id: "hostNote", type: "text", maxLength: 200, see: "hosts", edit: "host" }),
        ],
      },
    ],
    actions: [],
  };
  const v1Host: Sheet = {
    id: "s-1",
    module: "dice-chat",
    kind: "character",
    owner: { id: "u-owner", displayName: "Owner" },
    name: "Hero",
    values: { concept: "Scout", luck: 3, hostNote: "Secret" },
    editable: ["concept", "luck", "hostNote"],
    version: 1,
    access: { owner: true, host: true, viewer: true, secrets: true },
    tables: [{ id: "t-1", title: "T1", status: "recruiting", actions: [] }],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  // 1. Initial load -> authoritySeq = 1; save starts at seq 1.
  let authority = mergeAuthoritativeSheetRead({ sheet: null, authoritySeq: 0 }, v1Host).state;
  const saveStartSeq = authority.authoritySeq;

  // 2. Permission-narrowing read arrives at page level BEFORE editor effect runs.
  const v2Narrowed: Sheet = {
    ...v1Host,
    version: 2,
    values: { concept: "Ranger", luck: 3 },
    editable: ["concept"],
    access: { owner: true, host: false, viewer: true, secrets: false },
    tables: [{ id: "t-1", title: "T1", status: "active", actions: ["roll"] }],
  };
  authority = mergeAuthoritativeSheetRead(authority, v2Narrowed).state;
  assert.equal(authority.authoritySeq, saveStartSeq + 1);

  // 3. Almost-simultaneous old save response (v2, stale host perms) lands right after ->
  // page-level merge rejects stale host fields & editability immediately.
  const v2StaleHostSave: Sheet = {
    ...v1Host,
    version: 2,
    values: { concept: "Ranger", luck: 3, hostNote: "Secret" },
    editable: ["concept", "luck", "hostNote"],
  };
  const saveMerged = mergeSheetSaveResponse(authority, v2StaleHostSave, saveStartSeq);
  assert.equal(saveMerged.needsRefetch, false);
  assert.equal(Object.hasOwn(saveMerged.sheet.values, "hostNote"), false);
  assert.equal(saveMerged.sheet.access.host, false);
  assert.deepEqual(saveMerged.sheet.editable, ["concept"]);
  assert.deepEqual(saveMerged.sheet.tables[0].actions, ["roll"]);

  // 4. Lower content version read (v1) carrying newer permissions & table actions arrives AFTER
  // page already accepted a v2 save -> keep v2 content for visible fields, immediately drop hidden
  // hostNote and adopt narrowed permissions & active table actions.
  const afterHostSave = mergeSheetSaveResponse(
    mergeAuthoritativeSheetRead({ sheet: null, authoritySeq: 0 }, v1Host).state,
    v2StaleHostSave,
    1,
  ).state;
  const v1NewerPermissions: Sheet = {
    ...v1Host,
    version: 1,
    values: { concept: "Scout", luck: 3 },
    editable: ["concept"],
    access: { owner: true, host: false, viewer: true, secrets: false },
    tables: [{ id: "t-1", title: "T1", status: "active", actions: ["roll"] }],
  };
  const lowerVersionMerged = mergeAuthoritativeSheetRead(afterHostSave, v1NewerPermissions);
  assert.equal(lowerVersionMerged.sheet.version, 2);
  assert.equal(lowerVersionMerged.sheet.values.concept, "Ranger");
  assert.equal(Object.hasOwn(lowerVersionMerged.sheet.values, "hostNote"), false);
  assert.equal(lowerVersionMerged.sheet.access.host, false);
  assert.deepEqual(lowerVersionMerged.sheet.editable, ["concept"]);
  assert.deepEqual(lowerVersionMerged.sheet.tables[0].actions, ["roll"]);

  // 5. Explicit user edits recorded after submit/action are preserved on still-editable fields,
  // while hidden/non-editable fields are dropped and untouched fields adopt committed values.
  const postSave = reconcileSavedSheetWithDraft(
    v2Narrowed,
    kind,
    "Hero",
    { concept: "Ranger II", luck: 9, hostNote: "Edited secret 2" },
    "en",
    { nameEdited: false, editedFields: new Set(["concept", "luck", "hostNote"]) },
  );
  assert.equal(postSave.hasRemainingDraft, true);
  assert.equal(postSave.draftValues.concept, "Ranger II");
  assert.equal(postSave.draftValues.luck, 3); // luck became non-editable -> reset to server value
  assert.equal(Object.hasOwn(postSave.draftValues, "hostNote"), false);

  // Programmatic UI sync (e.g. trimmed name synced from first save) followed by confirmation
  // refetch carrying another client's renamed sheet: with no user edits recorded (`nameEdited: false`),
  // must adopt the newer server name cleanly without re-flagging the old trimmed name as a draft!
  const renamedElsewhere: Sheet = { ...v2Narrowed, version: 3, name: "Renamed Elsewhere" };
  const afterTrimSyncRefetch = reconcileSavedSheetWithDraft(
    renamedElsewhere,
    kind,
    "Hero",
    { concept: "Ranger", luck: 3 },
    "en",
    { nameEdited: false, editedFields: new Set() },
  );
  assert.equal(afterTrimSyncRefetch.hasRemainingDraft, false);
  assert.equal(afterTrimSyncRefetch.draftName, "Renamed Elsewhere");
  assert.equal(afterTrimSyncRefetch.draftValues.concept, "Ranger");
});

test("session-scoped sheet action lock persists across remounts and isolates sessions", () => {
  const events: (string | null)[] = [];
  const unsub = subscribeSheetActionLock("sheet-lock-1", () => {
    events.push(getInFlightSheetAction("sheet-lock-1", 10));
  });
  try {
    assert.equal(getInFlightSheetAction("sheet-lock-1", 10), null);
    assert.equal(tryBeginSheetAction("sheet-lock-1", "roll", 10), true);
    assert.equal(getInFlightSheetAction("sheet-lock-1", 10), "roll");
    // Second concurrent attempt (e.g. after remounting on tab switch) is rejected.
    assert.equal(tryBeginSheetAction("sheet-lock-1", "roll", 10), false);
    assert.equal(tryBeginSheetAction("sheet-lock-1", "use", 10), false);

    // Different session generation is NOT blocked by stale session 10, and session 10's cleanup
    // does not release session 11's lock.
    assert.equal(getInFlightSheetAction("sheet-lock-1", 11), null);
    assert.equal(tryBeginSheetAction("sheet-lock-1", "use", 11), true);
    endSheetAction("sheet-lock-1", 10);
    assert.equal(getInFlightSheetAction("sheet-lock-1", 11), "use");

    endSheetAction("sheet-lock-1", 11);
    assert.equal(getInFlightSheetAction("sheet-lock-1", 11), null);
    assert.deepEqual(events, ["roll", null, null]);

    // Persisted uncertain-action notice survives sheet unmount/remount, clears on next action,
    // and stays isolated per session generation.
    assert.equal(getSheetActionNotice("sheet-lock-1", 11), null);
    setSheetActionNotice("sheet-lock-1", { kind: "warn", text: "动作结果待核对" }, 11);
    assert.deepEqual(getSheetActionNotice("sheet-lock-1", 11), {
      kind: "warn",
      text: "动作结果待核对",
    });
    assert.equal(getSheetActionNotice("sheet-lock-1", 12), null);
    assert.equal(tryBeginSheetAction("sheet-lock-1", "roll", 11), true);
    assert.equal(getSheetActionNotice("sheet-lock-1", 11), null);
    endSheetAction("sheet-lock-1", 11);
  } finally {
    unsub();
    setSheetActionNotice("sheet-lock-1", null, 10);
    setSheetActionNotice("sheet-lock-1", null, 11);
    endSheetAction("sheet-lock-1", 10);
    endSheetAction("sheet-lock-1", 11);
  }

  // Post-action refresh warning & uncertain-outcome notice reflect actual refresh status and origin table.
  const successRefreshFailed = formatActionPostRefreshWarning("Table A", "Spend Supply", {
    status: "error",
    message: "503 Service Unavailable",
  });
  assert.ok(successRefreshFailed);
  assert.equal(successRefreshFailed.kind, "warn");
  assert.match(successRefreshFailed.text, /Table A/);
  assert.match(successRefreshFailed.text, /Spend Supply/);
  assert.match(successRefreshFailed.text, /503 Service Unavailable/);
  assert.match(successRefreshFailed.text, /切勿重复执行/);

  const uncertain503 = formatUncertainActionNotice(
    "Table A",
    "Spend Supply",
    "500 Internal Server Error",
    { status: "error", message: "503 Service Unavailable" },
  );
  assert.match(uncertain503.text, /Table A/);
  assert.match(uncertain503.text, /重新读取卡面失败/);
  assert.doesNotMatch(uncertain503.text, /已重新拉取卡面/);

  const uncertainSwitched = formatUncertainActionNotice(
    "Table A",
    "Spend Supply",
    "500 Internal Server Error",
    { status: "revoked" },
  );
  assert.match(uncertainSwitched.text, /Table A/);
  assert.match(uncertainSwitched.text, /未自动补读原桌卡面/);
  assert.doesNotMatch(uncertainSwitched.text, /已重新拉取卡面/);
});

test("NPC seats and kept sheets: hostSeat kinds, seatable own sheets, NPC marks and read-only copies", () => {
  const kind = (id: string, hostSeat?: boolean): SheetKind => ({
    id,
    label: { "zh-CN": id },
    hint: null,
    seat: id === "pc" ? "optional" : "none",
    ...(hostSeat === undefined ? {} : { hostSeat }),
    limit: 10,
    groups: [],
    actions: [],
  });
  const template: SheetTemplate = {
    format: 1,
    language: "zh-CN",
    kinds: [kind("pc", false), kind("npc", true), kind("old")],
  };
  // A server older than contract 1.15.0 sends no hostSeat: nothing to seat.
  assert.deepEqual(
    hostSeatKinds(template).map((k) => k.id),
    ["npc"],
  );
  assert.deepEqual(hostSeatKinds({ ...template, kinds: [kind("old")] }), []);
  assert.deepEqual(hostSeatKinds(null), []);
  const sheet = (id: string, kindId: string, owner = true): Sheet => ({
    id,
    module: "m",
    kind: kindId,
    name: id,
    owner: { id: owner ? "me" : "other", displayName: owner ? "我" : "别人" },
    version: 0,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    access: { owner, host: false, secrets: false },
    values: {},
    editable: [],
    tables: [],
  });
  const own = [sheet("a", "npc"), sheet("b", "npc"), sheet("c", "pc"), sheet("d", "npc", false)];
  const table = { npcs: [{ sheetId: "b", owner: { id: "me", displayName: "我" } }] };
  assert.deepEqual(
    npcSeatCandidates(own, template, table).map((s) => s.id),
    ["a"],
  );
  assert.deepEqual(
    npcSeatCandidates(own, template, {}).map((s) => s.id),
    ["a", "b"],
  );
  assert.equal(seatAtTable(table, "b"), "npc");
  assert.equal(seatAtTable(table, "a"), "player");
  assert.equal(seatAtTable({}, "b"), "player");
  // A kept copy is read-only and says when it was kept; a live sheet is not one.
  assert.equal(isSheetSnapshot(sheet("a", "npc")), false);
  assert.equal(isSheetSnapshot({ snapshot: null }), false);
  const kept = { snapshot: { tableId: "t", takenAt: "2026-12-02T10:00:00Z" } };
  assert.equal(isSheetSnapshot(kept), true);
  assert.equal(formatSnapshotNotice({ snapshot: null }), null);
  assert.match(
    formatSnapshotNotice(kept, () => "结束那天")!,
    /结束那天.*只读/,
  );
  const access = { host: true, member: false, played: false, secrets: true, viewer: true };
  assert.match(endedTableSheetsNotice({ access }), /开始保留/);
  assert.match(
    endedTableSheetsNotice({ access: { ...access, host: false } }),
    /只留给结束时的主持人/,
  );
});
