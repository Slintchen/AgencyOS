import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { z } from "zod";
import { studioActionRequests, studioActionResponses } from "../src/coc7/studio-action-schema.js";
import { contractAjv } from "../src/contract-validator.js";
import { buildContract, openapi } from "../src/openapi.js";
import { protocolFor, protocolInfo } from "../src/protocol.js";
import { defineModule, sdkVersion, str } from "../src/sdk/index.js";

const uri = "https://example.org/api/v1/openapi.json";

function requestValidators(document: typeof openapi, keys: string[]) {
  const whole = contractAjv();
  const standalone = contractAjv();
  const bodies = keys.map((key) => {
    const [method, path] = key.split(" ");
    const verb = method.toLowerCase();
    const schema = document.paths[path][verb].requestBody.content["application/json"].schema;
    // Register embedded resources by their own URI: Ajv's JSON Schema walker doesn't
    // escape slashes in OpenAPI path and media-type keys when indexing nested $ids.
    if (schema.$id) whole.addSchema(schema);
    const token = encodeURIComponent(path.replaceAll("~", "~0").replaceAll("/", "~1"));
    const $ref = `${uri}#/paths/${token}/${verb}/requestBody/content/application~1json/schema`;
    return { key, schema, $ref };
  });
  whole.addSchema(document, uri);
  return bodies.map(({ key, schema, $ref }) => {
    const embedded = whole.compile({ $ref });
    assert.ok(URL.canParse(schema.$id), key);
    return { key, validators: [embedded, standalone.compile(schema)] };
  });
}

test("recursive steps and conditions resolve in the full and module-filtered OpenAPI and on their own", async () => {
  const wait = { id: "wait", kind: "wait", durationMs: 50 };
  const condition = { op: "players_in_scene", scene: "cell" };
  const branches = [{ id: "empty", condition: { op: "not", condition }, steps: [wait] }];
  const events = [
    {
      id: "door",
      title: "门",
      audience: { kind: "table" },
      triggers: [{ id: "start", type: "manual" }],
      steps: [{ id: "check", kind: "condition", branches }],
    },
  ];
  const scene = {
    id: "cell",
    name: "牢房",
    width: 1,
    height: 1,
    ground: [0],
    rugs: [0],
    props: [0],
    blocked: [0],
    objects: [0],
    pawns: [],
  };
  const setup = { scenes: [scene], slots: [], variables: [], events, utcOffsetMinutes: 0 };
  const chapter = {
    id: "fe1219ed-67a5-435a-9a46-7d15e54b5caf",
    title: "门",
    text: "",
    hostNotes: "",
  };
  const library = [{ id: "map", kind: "地图", name: "图", detail: "", setup }];
  const draft = { title: "预演", library, chapters: [chapter] };
  const bodies: Record<string, object> = {
    "PUT /tables/{id}/tactical-events": { revision: 0, events },
    "PUT /tables/{id}/tactical-setup": { version: 0, revision: 0, bindings: [], setup },
    "POST /scenario-studio": { ...draft, module: "dice-chat" },
    "POST /scenario-studio/check": { ...draft, module: "dice-chat" },
    "PUT /scenario-studio/{id}": { ...draft, revision: 1 },
  };
  for (const document of [openapi, await buildContract([])]) {
    for (const { key, validators } of requestValidators(document, Object.keys(bodies))) {
      for (const validate of validators) {
        assert.equal(validate(bodies[key]), true, key);
        wait.durationMs = 49;
        assert.equal(validate(bodies[key]), false, `${key}: nested step`);
        wait.durationMs = 50;
        condition.scene = "";
        assert.equal(validate(bodies[key]), false, `${key}: nested condition`);
        condition.scene = "cell";
      }
    }
  }
});

test("module request schemas have distinct resources even for the same path and Zod type", async () => {
  const node = z.strictObject({
    get children() {
      return z.array(node);
    },
  });
  const schema = z.strictObject({ tree: node });
  const path = "/sample/tree";
  const sample = defineModule({
    id: "sample",
    name: "Sample",
    version: "1.0.0",
    sdk: sdkVersion,
    routePrefixes: ["/sample"],
    capabilities: [],
    tables: { openHosting: false },
    dice: { freeRolls: false },
    register: async () => ({}),
    contract: async () => ({
      routes: [
        { method: "post", path, summary: "Create", response: str, schema },
        { method: "put", path, summary: "Replace", response: str },
      ],
      requestSchemas: { [`PUT ${path}`]: schema },
    }),
  });
  const document = await buildContract([sample]);
  for (const { validators } of requestValidators(document, [`POST ${path}`, `PUT ${path}`])) {
    for (const validate of validators) {
      assert.equal(validate({ tree: { children: [{ children: [] }] } }), true);
      assert.equal(validate({ tree: { children: [{}] } }), false);
    }
  }
});

test("studio handbook requests and results are closed in both the server and OpenAPI", async () => {
  const root = "/coc7/scenarios/{id}/studio";
  const platform = await buildContract([]);
  assert.ok(protocolInfo.capabilities.includes("coc7.studio-handbook-v1"));
  assert.ok(!protocolFor([]).capabilities.includes("coc7.studio-handbook-v1"));
  assert.ok(protocolFor([]).capabilities.includes("tables.board-put-once-v1"));
  const ajv = contractAjv();
  const base = { version: 0, confirm: true, operationId: randomUUID() };
  const resourceId = "$source.local";
  const recipientIds = [randomUUID()];
  const table = { ...base, resourceId, audience: "table" };
  const direct = { ...table, audience: "private", recipientIds };
  const link = { ...base, resourceId, mode: "link", npcId: randomUUID() };
  const create = { ...base, resourceId, mode: "create", name: "管家" };
  for (const [action, good, bad] of [
    [
      "narrate",
      [base],
      [
        { ...base, text: "替换正文" },
        { ...base, scene: "hall" },
      ],
    ],
    [
      "clues",
      [table, direct],
      [
        { ...table, recipientIds },
        { ...direct, recipientIds: [] },
        { ...direct, recipientIds: [...recipientIds, ...recipientIds] },
        { ...direct, recipientIds: Array.from({ length: 31 }, () => randomUUID()) },
        { ...direct, resourceId: " key" },
        { ...table, resourceId: "key\n" },
      ],
    ],
    [
      "npcs",
      [link, create],
      [
        { ...link, name: "管家" },
        { ...create, npcId: link.npcId },
        { ...create, name: "名".repeat(81) },
        { ...create, description: "字".repeat(6001) },
      ],
    ],
  ] as const) {
    const path = `${root}/${action}` as const;
    assert.equal(platform.paths[path], undefined);
    const op = openapi.paths[path].post;
    assert.match(op["x-request-idempotency"], /operationId/);
    const request = ajv.compile(op.requestBody.content["application/json"].schema);
    const schema = studioActionRequests[`POST ${path}`];
    for (const input of good) {
      assert.ok(request(input) && schema.safeParse(input).success, action);
      for (const override of [{ confirm: false }, { version: -1 }, { notes: "私稿" }]) {
        const invalid = { ...input, ...override };
        assert.ok(!request(invalid) && !schema.safeParse(invalid).success, action);
      }
    }
    for (const input of bad) assert.ok(!request(input) && !schema.safeParse(input).success, action);
  }
  const path = `${root}/resources`;
  assert.equal(platform.paths[path], undefined);
  assert.equal(openapi.paths[path].get.requestBody, undefined);
  const validate = ajv.compile(openapi.components.schemas.CocStudioResources);
  const resources = studioActionResponses[`GET ${root}/resources`];
  const clue = {
    id: randomUUID(),
    name: "来信",
    detail: "",
    audience: "private",
    createdAt: new Date().toISOString(),
  };
  const keeper = { ...clue, resourceId, recipientIds };
  for (const data of [{ clues: [clue] }, { clues: [keeper], npcs: [] }])
    assert.ok(validate(data) && resources.safeParse({ data }).success);
  for (const data of [
    { clues: [{ ...clue, recipientIds }] },
    { clues: [clue, keeper], npcs: [] },
    { clues: [{ ...keeper, audience: "table" }], npcs: [] },
    { clues: [], npcs: [{ resourceId, npcId: link.npcId, detail: "私稿" }] },
  ])
    assert.ok(!validate(data) && !resources.safeParse({ data }).success);
});
