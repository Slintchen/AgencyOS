// Test fixture only. Business actions run in an independent PowerShell or C# process.
import { buildApp } from "../apps/server/dist/app.js";
import { hashPassword } from "../apps/server/dist/platform/accounts.js";
import { openapi } from "../apps/server/dist/openapi.js";
import { randomUUID, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import assert from "node:assert/strict";

const native = process.argv.includes("--csharp");
const platform = process.cwd();
const nativeProject = "tests/TriangleAgency.Client.Tests/TriangleAgency.Client.Tests.csproj";
let clientRoot = platform;
if (native) {
  assert.ok(
    process.env.AGENCY_WINUI_ROOT,
    "Set AGENCY_WINUI_ROOT to the independent WinUI checkout",
  );
  clientRoot = resolve(process.env.AGENCY_WINUI_ROOT);
  assert.ok(existsSync(resolve(clientRoot, nativeProject)), "WinUI test project not found");
}
const localDotnet = resolve(
  ".tools/dotnet",
  process.platform === "win32" ? "dotnet.exe" : "dotnet",
);
const cli = native
  ? (process.env.DOTNET_EXE ?? (existsSync(localDotnet) ? localDotnet : "dotnet"))
  : process.platform === "win32"
    ? "pwsh.exe"
    : "pwsh";
const dbName = "triangle_contract_" + randomUUID().replaceAll("-", "");
// The sample rules module on the generic table flow, installed as a deployer installs a module,
// so the independent client also plays a module it has no code for.
const genericModule = "dice-chat";
const ctx = await buildApp({
  mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
  dbName,
  logger: false,
  installed: ["./examples/modules/dice-chat/index.ts"],
});
let servedOpenapi = null;
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: true });
addFormats(ajv);
const validators = new Map(),
  failures = [],
  observed = new Set();
ctx.app.addHook("onSend", async (req, reply, payload) => {
  if (!servedOpenapi || !(typeof payload === "string" || Buffer.isBuffer(payload))) return payload;
  const path = req.routeOptions.url?.replace("/api/v1", "").replace(/:([A-Za-z0-9_]+)/g, "{$1}");
  const op = servedOpenapi.paths[path]?.[req.method.toLowerCase()];
  if (!op || !reply.getHeader("content-type")?.toString().includes("application/json"))
    return payload;
  const code = String(reply.statusCode),
    key = req.method + " " + path + " " + code;
  const response = op.responses[code];
  const resolved = response?.$ref?.startsWith("#/components/responses/")
    ? servedOpenapi.components.responses[response.$ref.split("/").at(-1)]
    : response;
  const schema = resolved?.content?.["application/json"]?.schema;
  if (!schema) {
    failures.push(key + " missing response schema");
    return payload;
  }
  let validate = validators.get(key);
  if (!validate) {
    validate = ajv.compile({ ...schema, components: servedOpenapi.components });
    validators.set(key, validate);
  }
  try {
    const value = JSON.parse(String(payload));
    if (!validate(value)) failures.push(key + " " + JSON.stringify(validate.errors).slice(0, 1800));
    observed.add(key);
  } catch (e) {
    failures.push(key + " " + e.message);
  }
  return payload;
});
servedOpenapi = (await ctx.app.inject({ method: "GET", url: "/api/v1/openapi.json" })).json();
ajv.addSchema(servedOpenapi, "contract");
const password = randomBytes(24).toString("base64url"),
  gmEmail = "keeper-" + randomUUID() + "@contract.test";
try {
  await ctx.db.collection("users").insertOne({
    _id: randomUUID(),
    email: gmEmail,
    displayName: "协议验证守密人",
    role: "gm",
    passwordHash: await hashPassword(password),
    createdAt: new Date(),
  });
  const address = await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  const argv = native
    ? ["run", "--project", nativeProject, "--no-launch-profile", "--", "--workflow"]
    : ["-NoProfile", "-File", "examples/powershell/workflow.ps1"];
  const child = spawn(cli, argv, {
    cwd: clientRoot,
    windowsHide: true,
    env: {
      ...process.env,
      AGENCY_API_BASE: address + "/api/v1",
      AGENCY_GM_EMAIL: gmEmail,
      AGENCY_GM_PASSWORD: password,
      AGENCY_PLAYER_EMAIL: "player-" + randomUUID() + "@contract.test",
      AGENCY_PLAYER_PASSWORD: password,
      AGENCY_GENERIC_MODULE: native ? "" : genericModule,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "",
    errors = "";
  child.stdout.on("data", (b) => {
    output += b.toString();
  });
  child.stderr.on("data", (b) => {
    errors += b.toString();
  });
  const timer = setTimeout(() => child.kill(), 120000);
  const code = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  }).finally(() => clearTimeout(timer));
  if (output) console.log(output.trim());
  if (errors) console.error(errors.trim());
  assert.equal(code, 0, "Independent client failed");
  assert.deepEqual(failures, [], "Actual responses differ from published contract");
  // A missing capability must not silently skip part of the bundled sample's workflow.
  if (!native)
    for (const operation of [
      "PUT /tables/{id}/tactical-setup 200",
      "POST /scenario-studio/check 200",
      "GET /scenario-studio 200",
      "PUT /scenario-studio/{id} 200",
      "GET /scenario-studio/releases 200",
      "POST /tables 200",
      "POST /tables 409",
      "GET /coc7/scenarios/{id}/studio/resources 200",
      "POST /coc7/scenarios/{id}/studio/narrate 200",
      "POST /coc7/scenarios/{id}/studio/clues 200",
      "POST /coc7/scenarios/{id}/studio/npcs 200",
      "GET /coc7/scenarios/{id}/npcs 200",
      "GET /tables/{id}/board 200",
      "POST /tables/{id}/board/ops 200",
    ])
      assert.ok(observed.has(operation), `PowerShell did not exercise ${operation}`);
  console.log(
    JSON.stringify({
      independentLanguage: native ? "C# .NET 10" : "PowerShell 7",
      validatedResponseOperations: observed.size,
      isolatedDatabase: dbName,
      contractVersion: openapi.info.version,
    }),
  );
} finally {
  try {
    await ctx.db.dropDatabase();
  } finally {
    await ctx.app.close();
  }
}
