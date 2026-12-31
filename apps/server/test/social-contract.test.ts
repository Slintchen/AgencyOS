import assert from "node:assert/strict";
import test from "node:test";
import { contractAjv } from "../src/contract-validator.js";
import { openapi } from "../src/openapi.js";
import { protocolInfo } from "../src/protocol.js";

const body = (path: string) =>
  openapi.paths[path].post.requestBody.content["application/json"].schema;

test("social operations require a session; notices carry no account or table data", () => {
  assert.equal(openapi.info.version, protocolInfo.contractVersion);
  assert.ok(protocolInfo.capabilities.includes("social.invitations-v1"));
  for (const path of [
    "/social",
    "/friends",
    "/tables/{id}/invitations",
    "/table-invitations/{id}/dismiss",
    "/tables/{id}/invite-code",
    "/table-admissions/preview",
  ]) {
    const op = openapi.paths[path][path === "/social" ? "get" : "post"];
    assert.deepEqual(op.security, [{ bearerAuth: [] }], path);
  }
  const ajv = contractAjv();
  const socket = openapi["x-socket-io"];
  const notice = ajv.compile(socket.serverEvents["social:changed"]);
  assert.ok(notice({}));
  assert.ok(!notice({ tableId: "hidden" }));
  assert.match(socket.audiences["social:changed"], /GET \/social/);
  const preview = ajv.compile(body("/table-admissions/preview"));
  const invitationId = "12345678-1234-4234-8234-123456789abc";
  const code = "R-1234-5678-ABCD";
  assert.ok(preview({ invitationId }));
  assert.ok(preview({ code }));
  assert.ok(!preview({}));
  assert.ok(!preview({ invitationId, code }));
  assert.ok(!preview({ code, message: "hello" }));
});

test("visibility and admission are optional on both table flows; selection tokens stay out of URLs", () => {
  const scope = openapi.paths["/tables"].get.parameters.find(
    (p: { name: string }) => p.name === "scope",
  );
  assert.deepEqual(scope.schema.enum, ["all", "mine"]);
  assert.equal(scope.schema.default, "all");
  assert.ok(!scope.required);
  const parameters = openapi.paths["/coc7/characters/page"].get.parameters;
  assert.equal(
    parameters.find((p: { name: string }) => p.name === "X-Table-Admission").in,
    "header",
  );
  for (const [path, name] of [
    ["/tables", "Table"],
    ["/coc7/scenarios", "Scenario"],
  ]) {
    for (const schema of [body(path), openapi.components.schemas[name]]) {
      assert.deepEqual(schema.properties.visibility.enum, ["public", "unlisted"]);
      assert.ok(!schema.required.includes("visibility"));
    }
    const join = body(`${path}/{id}/join`);
    for (const variant of join.anyOf ?? [join]) {
      assert.equal(variant.properties.admission.type, "string");
      assert.ok(!variant.required?.includes("admission"));
    }
  }
});
