import "./config.js";
import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { hashPassword, registerSchema, type UserDoc } from "./platform/accounts.js";

const { values } = parseArgs({ options: { email: { type: "string" }, name: { type: "string" } } });
const password = process.env.GM_PASSWORD;
if (!values.email || !password) {
  console.error(
    "用法：通过 GM_PASSWORD 环境变量提供至少 10 位密码，再执行 npm run create-gm -- --email gm@example.com --name 总经理。密码不会写入文件或输出。",
  );
  process.exit(1);
}
const input = registerSchema.parse({
  email: values.email,
  displayName: values.name ?? "总经理",
  password,
});
const client = new MongoClient(
  process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/triangle_agency",
);
try {
  await client.connect();
  const users = client.db().collection<UserDoc>("users");
  await users.createIndex({ email: 1 }, { unique: true });
  const existing = await users.findOne({ email: input.email });
  if (existing) {
    console.error("该邮箱已有账号；不会自动提升普通玩家权限或重置密码。");
    process.exitCode = 1;
  } else {
    await users.insertOne({
      _id: randomUUID(),
      email: input.email,
      displayName: input.displayName,
      role: "gm",
      passwordHash: await hashPassword(input.password),
      createdAt: new Date(),
    });
    console.log(`总经理账号已创建：${input.email}`);
  }
} finally {
  await client.close();
}
