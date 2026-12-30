import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { hashPassword } from "../apps/server/src/platform/accounts.ts";

const moduleId = "dnd5e";
export async function install({ app, db }, file, previous) {
  const email = `${randomUUID()}@example.test`;
  const password = randomUUID();
  await db.collection("users").insertOne({
    _id: randomUUID(),
    role: "gm",
    displayName: "验收管理员",
    email,
    passwordHash: await hashPassword(password),
    createdAt: new Date(),
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, password },
  });
  assert.equal(login.statusCode, 200);
  const authorization = `Bearer ${login.json().data.token}`;
  const boundary = randomUUID();
  const url = "/api/v1/admin/modules";
  const stage = await app.inject({
    method: "POST",
    url,
    headers: { authorization, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="dnd5e.zip"\r\nContent-Type: application/zip\r\n\r\n`,
      ),
      await readFile(file),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
  assert.equal(stage.statusCode, 202, stage.json().error?.code);
  const { id, version, previewId, sha256, upgradeFrom } = stage.json().data;
  assert.equal(id, moduleId);
  assert.equal(upgradeFrom, previous);
  const result = await app.inject({
    method: "POST",
    url: `${url}/confirm`,
    headers: { authorization },
    payload: {
      currentPassword: password,
      previewId,
      sha256,
      trustServerCode: true,
      trustWeb: true,
      upgradeFrom,
    },
  });
  assert.equal(result.statusCode, 202, result.json().error?.code);
  console.log({ id, version, upgradeFrom, sha256 });
  return version;
}
