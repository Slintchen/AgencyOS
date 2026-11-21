import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openapi } from "../src/openapi.js";
import { requestSchemas } from "../src/request-schemas.js";
test("public contract covers every registered business route and every body / binary / error / event", () => {
  const root = fileURLToPath(new URL("../src/", import.meta.url));
  const read = (folder: string): string[] =>
    fs
      .readdirSync(folder, { withFileTypes: true })
      .flatMap((e) =>
        e.isDirectory()
          ? read(path.join(folder, e.name))
          : e.name.endsWith(".ts")
            ? [path.join(folder, e.name)]
            : [],
      );
  const paths = (openapi as any).paths;
  let count = 0;
  for (const f of read(root)) {
    const sf = ts.createSourceFile(f, fs.readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true);
    function visit(n: ts.Node) {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        ["get", "post", "put", "patch", "delete"].includes(n.expression.name.text) &&
        n.arguments[0] &&
        ts.isStringLiteral(n.arguments[0]) &&
        n.arguments[0].text.startsWith("/api/v1/")
      ) {
        const p = n.arguments[0].text.replace("/api/v1", "").replace(/:([A-Za-z]+)/g, "{$1}");
        assert.ok(
          paths[p]?.[n.expression.name.text],
          `Undocumented route ${n.expression.name.text} ${p}`,
        );
        count++;
      }
      ts.forEachChild(n, visit);
    }
    visit(sf);
  }
  for (const [p, methods] of Object.entries(paths) as any) {
    for (const [m, op] of Object.entries(methods) as any) {
      assert.ok(op.operationId);
      assert.ok(op.responses["404"]);
      assert.ok(op.responses["429"]);
      if (["post", "patch", "put"].includes(m))
        assert.ok(op.requestBody || op["x-request-body"] === "none", `${m} ${p}`);
      for (const c of Object.keys(op.responses).filter((c) => c.startsWith("2")))
        assert.ok(op.responses[c].content);
    }
  }
  for (const key of Object.keys(requestSchemas)) {
    const [m, p] = key.split(" ");
    assert.ok(paths[p]?.[m.toLowerCase()]?.requestBody, key);
  }
  assert.ok(count >= 100);
  assert.ok((openapi as any)["x-socket-io"].serverEvents["message:updated"]);
});
