import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { contractAjv } from "../src/contract-validator.js";
import { buildContract, openapi } from "../src/openapi.js";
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
