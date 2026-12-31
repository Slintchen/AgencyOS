import fs from "node:fs/promises";
import { openapi } from "../apps/server/dist/openapi.js";
import ts from "typescript";
const content = JSON.stringify(openapi, null, 2) + "\n",
  target = "contracts/openapi-v1.json";
if (process.argv.includes("--check")) {
  if ((await fs.readFile(target, "utf8")) !== content)
    throw new Error(
      "Contract snapshot differs. Review API compatibility, regenerate with npm run api:export and commit contract / change record together.",
    );
  console.log("Public contract matches the reviewed snapshot.");
} else {
  await fs.mkdir("contracts", { recursive: true });
  await fs.writeFile(target, content);
  console.log(target);
}
const errors = new Map(
  [
    "VALIDATION_ERROR",
    "DUPLICATE",
    "REQUEST_ERROR",
    "INTERNAL_ERROR",
    "UNAUTHENTICATED",
    "SESSION_EXPIRED",
  ].map((code) => [
    code,
    {
      code,
      status: null,
      message:
        "See error.message and validation details; do not infer success from an unknown code.",
    },
  ]),
);
// Shared codes have several messages. Preserve the published examples across file moves.
const sharedErrorExamples = new Map([
  ["COC_BACKPACK_CAP", "物品数量超过上限。"],
  ["COC_BACKPACK_OCCUPIED", "该槽位已有其他物品，请选择空槽位。"],
  ["COC_SANITY_CONFLICT", "游戏日切换尚未完成，请守密人续办后重试。"],
  ["COC_STALE", "报名期间角色卡已变化，请刷新后重试。"],
  ["COC_STUDIO_SIZE", "本桌主持记录已超过容量限制。"],
  ["GM_REQUIRED", "需要总经理权限。"],
  ["PLAYER_REQUIRED", "总经理可直接预览文档。"],
  ["SHELF_CHANGED", "书架内容已更新，请刷新后重试。"],
  ["SOCIAL_CONFLICT", "好友状态已变更，请刷新后重试。"],
  ["SOCIAL_INVALID", "请填写正确的好友码。"],
  ["SOCIAL_LIMIT", "暂时无法重复申请，请稍后再试。"],
  ["SOCIAL_NOT_FOUND", "未找到该好友或申请。"],
  ["VERSION_CONFLICT", "档案正在更新，请重试本次调阅。"],
]);
async function scan(folder) {
  for (const e of await fs.readdir(folder, { withFileTypes: true })) {
    const p = folder + "/" + e.name;
    if (e.isDirectory()) {
      await scan(p);
      continue;
    }
    if (!e.name.endsWith(".ts")) continue;
    const sf = ts.createSourceFile(p, await fs.readFile(p, "utf8"), ts.ScriptTarget.Latest, true);
    function visit(n) {
      const api = ts.isNewExpression(n) && n.expression.getText(sf) === "ApiError";
      const fail = ts.isCallExpression(n) && n.expression.getText(sf) === "fail";
      if (api || fail) {
        const args = n.arguments ?? [],
          code = args[api ? 1 : 0],
          message = args[api ? 2 : 1],
          status = args[api ? 0 : 2];
        if (code && ts.isStringLiteral(code))
          errors.set(code.text, {
            code: code.text,
            status: status && ts.isNumericLiteral(status) ? Number(status.text) : fail ? 409 : null,
            message:
              sharedErrorExamples.get(code.text) ??
              (message && ts.isStringLiteral(message)
                ? message.text
                : "Server-supplied contextual message."),
          });
      }
      ts.forEachChild(n, visit);
    }
    visit(sf);
  }
}
await scan("apps/server/src");
const errorContent =
  JSON.stringify(
    {
      contractVersion: openapi.info.version,
      errors: [...errors.values()].sort((a, b) => a.code.localeCompare(b.code, "en")),
    },
    null,
    2,
  ) + "\n";
if (process.argv.includes("--check")) {
  if ((await fs.readFile("contracts/errors-v1.json", "utf8")) !== errorContent)
    throw new Error("Error-code snapshot differs; review and export the contract.");
} else await fs.writeFile("contracts/errors-v1.json", errorContent);

// The theme manifest's JSON Schema, for theme authors' editors (theme.json "$schema").
const { themeManifest } = await import("../apps/server/dist/sdk/theme.js");
const { z } = await import("zod");
const themeContent =
  JSON.stringify(
    {
      title: "AgencyOS theme manifest (theme.json), format 1",
      description:
        "A platform theme: the home page (home), the module hall (hall) or both. See docs/themes.md. Generated from apps/server/src/sdk/theme.ts by npm run api:export.",
      ...z.toJSONSchema(themeManifest, { io: "input", unrepresentable: "any" }),
    },
    null,
    2,
  ) + "\n";
if (process.argv.includes("--check")) {
  if ((await fs.readFile("contracts/theme-v1.schema.json", "utf8")) !== themeContent)
    throw new Error("Theme schema snapshot differs; export the contract.");
} else await fs.writeFile("contracts/theme-v1.schema.json", themeContent);
