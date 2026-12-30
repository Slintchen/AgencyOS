import assert from "node:assert/strict";
import test from "node:test";
import { contractAjv, contractCloser } from "../src/contract-validator.js";
import { openapi } from "../src/openapi.js";
import { protocolInfo } from "../src/protocol.js";
import { requestSchemas } from "../src/request-schemas.js";

test("registration policy and code are public; policy changes and statistics require a session", () => {
  assert.equal(openapi.info.version, "1.61.0");
  assert.ok(protocolInfo.capabilities.includes("auth.registration-email-v1"));
  const ajv = contractAjv();
  const closer = contractCloser(openapi.components);
  function response(path: string, method: string, isPublic: boolean) {
    const op = openapi.paths[path][method];
    assert.deepEqual(op.security, isPublic ? [] : [{ bearerAuth: [] }]);
    const schema = op.responses[200].content["application/json"].schema;
    return ajv.compile(closer.root(schema));
  }
  const policy = {
    emailVerification: true,
    codeTtlSeconds: 600,
    resendSeconds: 60,
    humanVerification: "off",
  };
  for (const validate of [
    response("/auth/registration-policy", "get", true),
    response("/admin/registration-policy", "put", false),
  ]) {
    assert.ok(validate({ data: policy }));
    assert.ok(!validate({ data: { ...policy, humanVerification: "on" } }));
    assert.ok(!validate({ data: { ...policy, dailyLimit: 20 } }));
  }
  const sent = response("/auth/register/code", "post", true);
  assert.ok(sent({ data: { sent: true, retryAfterSeconds: 60 } }));
  assert.ok(!sent({ data: { sent: false, retryAfterSeconds: 60 } }));
  const stats = response("/admin/registration-stats", "get", false);
  const data = {
    policy,
    sentToday: 0,
    registeredToday: 0,
    limitedToday: 0,
    failedToday: 0,
    dailyLimit: 20,
    lastDelivery: null,
    lastDeliveryAt: null,
  };
  assert.ok(stats({ data }));
  assert.ok(
    stats({ data: { ...data, lastDelivery: "sent", lastDeliveryAt: new Date().toISOString() } }),
  );
  assert.ok(!stats({ data: { ...data, lastDelivery: "pending" } }));
});

test("registration bodies match strict OpenAPI input and do not extend GM creation", () => {
  const ajv = contractAjv();
  function check(key: string, valid: object[], invalid: object[]) {
    const [method, path] = key.split(" ");
    const op = openapi.paths[path][method.toLowerCase()];
    const validate = ajv.compile(op.requestBody.content["application/json"].schema);
    for (const [expected, values] of [
      [true, valid],
      [false, invalid],
    ] as const) {
      for (const value of values) {
        assert.equal(requestSchemas[key].safeParse(value).success, expected, key);
        assert.equal(validate(value), expected, key);
      }
    }
  }
  const email = "USER@example.org";
  const currentPassword = "confirmation";
  const account = { email, displayName: "tester", password: "example-password" };
  const gm = { ...account, currentPassword };
  const code = "012345";
  const humanToken = "x".repeat(4096);
  assert.deepEqual(requestSchemas["POST /auth/register/code"].parse({ email }), {
    email: "user@example.org",
  });
  check(
    "POST /auth/register/code",
    [{ email }, { email, humanToken }],
    [{ email, humanToken: "" }, { email, humanToken: humanToken + "x" }, { email, code }, {}],
  );
  check(
    "POST /auth/register",
    [account, { ...account, code, humanToken }],
    [
      { ...account, code: 123456 },
      { ...account, code: "12345" },
      { ...account, code: "12345a" },
    ],
  );
  check(
    "POST /admin/gms",
    [gm],
    [
      { ...gm, code },
      { ...gm, humanToken },
    ],
  );
  check(
    "PUT /admin/registration-policy",
    [{ emailVerification: true, currentPassword }],
    [
      { emailVerification: false },
      { emailVerification: true, currentPassword: "" },
      { emailVerification: true, currentPassword, dailyLimit: 30 },
    ],
  );
});
