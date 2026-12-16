// SPDX-License-Identifier: MIT
import { randomBytes } from "node:crypto";
import { access, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createConnection } from "../dice-bridge-connector.mjs";

const directory = join(dirname(fileURLToPath(import.meta.url)), "..");
const { connection, config } = await createConnection(
  process.argv[2] ?? "http://127.0.0.1:3001",
  process.argv[3] ?? "我的 Dice!",
);
const files = ["runtime-config.json", "connector-config.json", "connection.json"];
for (const name of files) {
  try {
    await access(join(directory, name));
    throw new Error(`${name} already exists. Use a new directory for new credentials.`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
await access(join(directory, "dice-host.exe"));
await access(join(directory, "w4123.Dice.windows.amd64.dll"));
const password = randomBytes(32).toString("base64url");
const values = [
  {
    hostExecutable: join(directory, "dice-host.exe"),
    coreLibrary: join(directory, "w4123.Dice.windows.amd64.dll"),
    dataRoot: join(directory, "data"),
    coreEncoding: "ansi",
    port: 3210,
    password,
  },
  { ...config, diceWebUiPassword: password },
  connection,
];
for (const [index, name] of files.entries()) {
  await writeFile(join(directory, name), JSON.stringify(values[index], null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
}
console.log("Created runtime-config.json, connector-config.json and connection.json.");
console.log(
  "Import connection.json in your table, select the bot, then start the runtime and connector.",
);
