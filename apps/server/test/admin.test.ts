import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { readFile } from "node:fs/promises";
import { buildApp, type AppOptions } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import diceChat from "../../../examples/modules/dice-chat/index.js";

const password = "only-for-settings-test";
const adminEmail = "host@settings.test";
async function serve(t: test.TestContext, extra: AppOptions = {}) {
  const dbName = "triangle_admin_" + randomUUID().replaceAll("-", "");
  const options = {
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
    taOpenHeadquarters: true,
    installed: [diceChat],
    ...extra,
  };
  let ctx = await buildApp(options);
  t.after(async () => {
    try {
      assert.match(ctx.db.databaseName, /^triangle_admin_[a-f0-9]{32}$/);
      await ctx.db.dropDatabase();
    } finally {
      await ctx.app.close();
    }
  });
  const req = async (
    method: string,
    path: string,
    token?: string,
    payload?: unknown,
    expected = 200,
  ) => {
    const r = await ctx.app.inject({
      method: method as "GET",
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
    assert.equal(r.statusCode, expected, `${method} ${path} ${r.body.slice(0, 250)}`);
    return expected < 400 ? r.json().data : r.json().error;
  };
  const upload = async (file: Buffer, filename: string, token: string, expected = 201) => {
    const boundary = "agency-module-test";
    const r = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/modules",
      headers: {
        authorization: "Bearer " + token,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        file,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
    assert.equal(r.statusCode, expected, r.body);
    return r.json();
  };
  await ctx.db.collection<any>("users").insertOne({
    _id: randomUUID(),
    email: adminEmail,
    role: "gm",
    displayName: "平台管理",
    passwordHash: await hashPassword(password),
    createdAt: new Date(),
  });
  const gm = await req("POST", "/auth/login", undefined, { email: adminEmail, password });
  const player = await req(
    "POST",
    "/auth/register",
    undefined,
    { email: "member@settings.test", password, displayName: "普通玩家" },
    201,
  );
  return {
    req,
    staticFile: (path: string) => ctx.app.inject({ method: "GET", url: `/api/module-web/${path}` }),
    gm,
    player,
    upload,
    db: ctx.db,
    currentDb: () => ctx.db,
    restart: async () => {
      await ctx.app.close();
      ctx = await buildApp(options);
    },
  };
}
test("admin: only platform GMs, independent launch policies, existing seats and default grants", async (t) => {
  const { req, gm, player, restart } = await serve(t);
  await req("GET", "/admin/settings", undefined, undefined, 401);
  const path = "/admin/hosting/dice-chat";
  const table = await req(
    "POST",
    "/tables",
    player.token,
    { module: "dice-chat", title: "已有桌" },
    201,
  );
  for (const [method, url] of [
    ["GET", "/admin/settings"],
    ["GET", "/admin/registration-stats"],
    ["PUT", "/admin/registration-policy"],
    ["GET", "/admin/users"],
    ["POST", "/admin/gms"],
    ["POST", `/admin/users/${gm.user.id}/password`],
    ["PUT", path],
    ["PUT", "/admin/smtp"],
    ["POST", "/admin/smtp/test"],
    ["POST", "/admin/modules"],
    ["POST", "/admin/modules/confirm"],
    ["DELETE", "/admin/modules/previews/" + randomUUID()],
    ["DELETE", "/admin/modules/failed/demo"],
  ])
    assert.equal(
      (await req(method, url, player.token, method === "GET" ? undefined : {}, 403)).code,
      "GM_REQUIRED",
    );
  const settings = await req("GET", "/admin/settings", gm.token);
  assert.equal(settings.hosting.find((m: any) => m.id === "dice-chat").enabled, true);
  assert.equal(settings.hosting.find((m: any) => m.id === "ta").enabled, false);
  const grant = { userId: player.user.id, module: "ta" };
  await req("POST", "/grants", gm.token, grant, 201);
  await req("PUT", path, gm.token, { policy: "gm" });
  await req("PUT", "/admin/hosting/ta", gm.token, { policy: "gm" });
  await req("POST", "/grants", gm.token, grant, 409);
  const launch = {
    code: "DEMO",
    name: "测试新桌",
    type: "retrieval",
    scheduledAt: new Date().toISOString(),
    summary: "测试任务",
    capacity: 2,
  };
  await req("POST", "/ta/missions", player.token, launch, 403);
  await req("POST", "/tables", player.token, { module: "dice-chat", title: "受限新桌" }, 403);
  assert.ok((await req("GET", "/tables/" + table.id, player.token)).access.host);
  await req("PUT", "/admin/hosting/coc7", gm.token, { policy: "peers" });
  const scenario = await req(
    "POST",
    "/coc7/scenarios",
    player.token,
    { title: "玩家开桌", capacity: 2 },
    201,
  );
  assert.equal(scenario.keeperId, player.user.id);
  assert.deepEqual((await req("GET", "/auth/me", player.token)).canLaunch, ["coc7"]);
  await restart();
  assert.deepEqual((await req("GET", "/auth/me", player.token)).canLaunch, ["coc7"]);
  await req("PUT", "/admin/hosting/ta", gm.token, { policy: "peers" });
  const mission = await req("POST", "/ta/missions", player.token, launch, 201);
  assert.ok(mission.hostIds.includes(player.user.id));
  await req("PUT", path, gm.token, { policy: "default" });
  assert.equal(
    (await req("GET", "/modules", player.token)).modules.find((m: any) => m.id === "dice-chat")
      .tables.openHosting.enabled,
    true,
  );
});
test("admin: account directory, protected GM creation, one-use temporary passwords and mail failure", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "agency-mail-"));
  const original = process.env.AGENCY_SMTP_KEY_FILE;
  process.env.AGENCY_SMTP_KEY_FILE = join(folder, "mail.key");
  t.after(async () => {
    if (original === undefined) delete process.env.AGENCY_SMTP_KEY_FILE;
    else process.env.AGENCY_SMTP_KEY_FILE = original;
    await rm(join(folder, "mail.key"), { force: true });
    const { rmdir } = await import("node:fs/promises");
    await rmdir(folder);
  });
  const sent: { to: string; text: string }[] = [];
  let fail = false;
  const { req, gm, player, db } = await serve(t, {
    mailDelivery: async (config, msg) => {
      assert.equal(config.password, "mail-test-secret");
      if (fail) throw new Error("mail-test-secret");
      sent.push(msg);
    },
  });
  const create = {
    email: "second@settings.test",
    displayName: "另一位",
    password,
    currentPassword: password,
  };
  await req("POST", "/admin/gms", gm.token, { ...create, currentPassword: "wrong" }, 403);
  const other = await req("POST", "/admin/gms", gm.token, create, 201);
  assert.equal(other.role, "gm");
  assert.equal(
    (await req("POST", "/auth/login", undefined, { email: create.email, password, role: "gm" }))
      .user.role,
    "gm",
  );
  const list = await req("GET", "/admin/users?role=gm&limit=1", gm.token);
  assert.equal(list.total, 2);
  assert.equal(list.items.length, 1);
  assert.equal((await req("GET", "/admin/users?q=member", gm.token)).total, 1);
  assert.doesNotMatch(JSON.stringify(list), /passwordHash|revision|scrypt/);
  const reset = `/admin/users/${player.user.id}/password`;
  const temporaryPassword = "manual-initial-test";
  await req("POST", reset, gm.token, { currentPassword: password, temporaryPassword });
  await req("GET", "/auth/me", player.token, undefined, 401);
  const login = { email: player.user.email, password: temporaryPassword };
  assert.equal(
    (await req("POST", "/auth/login", undefined, login, 409)).code,
    "TEMPORARY_PASSWORD",
  );
  const changed = await req("POST", "/auth/login", undefined, {
    ...login,
    newPassword: "new-private-user-password",
  });
  await req("POST", "/auth/login", undefined, login, 401);
  const smtp = {
    currentPassword: password,
    host: "smtp.example.org",
    port: 465,
    secure: true,
    from: "agency@example.org",
    username: "agency",
    password: "mail-test-secret",
    enabled: true,
  };
  const saved = await req("PUT", "/admin/smtp", gm.token, smtp);
  assert.equal(saved.hasPassword, true);
  assert.ok(!JSON.stringify(saved).includes(smtp.password));
  assert.ok(
    !JSON.stringify(await db.collection("platformSettings").findOne({})).includes(smtp.password),
  );
  await req(
    "PUT",
    "/admin/smtp",
    gm.token,
    { ...smtp, host: "elsewhere.example.org", password: undefined },
    400,
  );
  await req("POST", "/admin/smtp/test", gm.token, {});
  assert.equal(sent[0].to, adminEmail);
  fail = true;
  const refused = await req("POST", reset, gm.token, { currentPassword: password }, 503);
  assert.equal(refused.code, "SMTP_FAILED");
  await req("GET", "/auth/me", changed.token);
  fail = false;
  const result = await req("POST", reset, gm.token, { currentPassword: password });
  assert.equal(result.delivery, "email");
  assert.equal(sent[1].to, player.user.email);
  const temp = sent[1].text.match(/临时密码：(\S+)/)![1];
  assert.ok(!JSON.stringify(result).includes(temp));
  await req("GET", "/auth/me", changed.token, undefined, 401);
  await db
    .collection<any>("users")
    .updateOne({ _id: player.user.id }, { $set: { temporaryPasswordUntil: new Date(0) } });
  assert.equal(
    (
      await req(
        "POST",
        "/auth/login",
        undefined,
        { ...login, password: temp, newPassword: "password-new" },
        409,
      )
    ).code,
    "TEMPORARY_EXPIRED",
  );
});
test("admin: JSON/ZIP activation, playable tables and sheets, restart, conflicts, no scripts", async (t) => {
  const { upload, req, gm, player, restart } = await serve(t);
  const json = await readFile(new URL("../../web/public/module.json", import.meta.url));
  const pack = JSON.parse(json.toString());
  const zip = new JSZip();
  zip.file("module.json", json);
  const archive = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  await upload(archive, "module.zip", player.token, 403);
  await upload(archive, "module.zip", gm.token);
  const installed = async () =>
    (await req("GET", "/modules", player.token)).modules.find((m: any) => m.id === pack.id);
  assert.equal((await installed()).state, "running");
  const table = await req("POST", "/tables", player.token, { module: pack.id, title: "时钟" }, 201);
  await req(
    "POST",
    "/sheets",
    player.token,
    { module: pack.id, kind: "visitor", name: "时钟", values: {} },
    201,
  );
  await upload(json, "module.json", gm.token, 409);
  await upload(
    Buffer.from(JSON.stringify({ ...pack, id: "clock-two", sheets: undefined })),
    "module.json",
    gm.token,
  );
  zip.file("index.js", "not executable");
  await upload(await zip.generateAsync({ type: "nodebuffer" }), "module.zip", gm.token, 400);
  await upload(
    Buffer.from(JSON.stringify({ ...pack, id: "clock-three", register: "no" })),
    "module.json",
    gm.token,
    400,
  );
  await upload(
    Buffer.from(JSON.stringify({ ...pack, id: "clock-new", sdk: "9.0.0" })),
    "module.json",
    gm.token,
    409,
  );
  await restart();
  const overLimit = new JSZip();
  overLimit.file("module.json", " ".repeat(262145));
  await upload(
    await overLimit.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }),
    "module.zip",
    gm.token,
    413,
  );
  assert.equal((await installed()).state, "running");
  assert.equal((await req("GET", "/tables/" + table.id, player.token)).module, pack.id);
});

async function sdkZip(id: string, entry = "src/main.mjs", code?: string) {
  const zip = new JSZip();
  const descriptor = { format: 1, id, name: "测试工坊", version: "1.0.0", sdk: "0.3.1", entry };
  zip.file("module.json", JSON.stringify(descriptor));
  zip.file("src/message.mjs", `export const greeting = "hello";`);
  zip.file(
    entry,
    code ??
      `import {defineModule,str} from "@agencyos/module-sdk";
    import {greeting} from "./message.mjs";
    export default defineModule({id:"${id}",name:"测试工坊",version:"1.0.0",sdk:"0.3.1",routePrefixes:["/${id}"],capabilities:["${id}.hello"],tables:{openHosting:false,generic:{}},dice:{freeRolls:false},
    contract:async()=>({routes:[{path:"/${id}/hello",method:"get",summary:"Greeting",response:str}]}),
    async register(ctx){ctx.app.get("/api/v1/${id}/hello",async()=>({data:greeting}));return {};}});`,
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

test("SDK: preview cannot activate code, confirmation is session-bound, activation composes the real API", async (t) => {
  let reloads = 0;
  const { upload, gm, req, db, restart } = await serve(t, {
    reloadApi: () => {
      reloads++;
    },
  });
  const archive = await sdkZip("workshop");
  const preview = (await upload(archive, "workshop.zip", gm.token, 202)).data;
  assert.equal(preview.requiresTrust, true);
  assert.equal(preview.fileCount, 3);
  assert.equal(await db.collection("modulePackages").countDocuments(), 0);
  const confirm = "/admin/modules/confirm";
  const body = {
    sha256: preview.sha256,
    previewId: preview.previewId,
    currentPassword: password,
    trustServerCode: true,
  };
  await req("POST", confirm, gm.token, { ...body, trustServerCode: false }, 400);
  await req("POST", confirm, gm.token, { ...body, currentPassword: "wrong" }, 403);
  await req("POST", confirm, gm.token, { ...body, sha256: "a".repeat(64) }, 409);
  const second = await req("POST", "/auth/login", undefined, { email: adminEmail, password });
  await req("POST", confirm, second.token, body, 409);
  assert.equal(reloads, 0);
  const result = await req("POST", confirm, gm.token, body, 202);
  assert.equal(result.reloading, true);
  assert.equal(reloads, 1);
  await req("POST", confirm, gm.token, body, 409);
  const pending = await req("GET", "/admin/settings", gm.token);
  assert.equal(pending.sdkModules[0].state, "pending");
  assert.ok(!JSON.stringify(pending).includes("archive"));
  await restart();
  const active = await req("GET", "/admin/settings", gm.token);
  assert.equal(active.sdkModules[0].state, "running");
  assert.equal(await req("GET", "/workshop/hello", gm.token), "hello");
  assert.ok((await req("GET", "/protocol")).capabilities.includes("workshop.hello"));
  await req("POST", "/tables", gm.token, { module: "workshop", title: "自定义模块桌" }, 201);
  await upload(archive, "same.zip", gm.token, 409);
  await req("DELETE", "/admin/modules/failed/workshop", gm.token, undefined, 409);
  await restart();
  assert.equal(await req("GET", "/workshop/hello", gm.token), "hello");
});

test("SDK web: opt-in, trusted same-version addition and restart without replacing rules", async (t) => {
  const { upload, gm, req, restart, staticFile } = await serve(t);
  const confirm = (p: any, trustWeb = false, status = 202) =>
    req(
      "POST",
      "/admin/modules/confirm",
      gm.token,
      {
        previewId: p.previewId,
        sha256: p.sha256,
        trustServerCode: true,
        currentPassword: password,
        ...(trustWeb && { trustWeb: true }),
      },
      status,
    );
  const old = await sdkZip("atlas");
  await confirm((await upload(old, "old.zip", gm.token, 202)).data);
  await restart();
  const zip = await JSZip.loadAsync(old);
  const manifest = JSON.parse(await zip.file("module.json")!.async("string"));
  zip.file("module.json", JSON.stringify({ ...manifest, web: true }));
  const stage = async (status = 202) =>
    (await upload(await zip.generateAsync({ type: "nodebuffer" }), "atlas.zip", gm.token, status))
      .data;
  await stage(400);
  zip.file("web/index.html", "<main>Atlas</main>");
  zip.file("web/assets/地图.js", "export default 1");
  zip.file("src/message.mjs", "changed");
  await stage(409);
  zip.file("src/message.mjs", `export const greeting = "hello";`);
  const preview = await stage();
  assert.ok(preview.addWeb && preview.web);
  assert.equal(preview.upgradeFrom, undefined);
  assert.equal((await staticFile("atlas/")).statusCode, 404);
  await confirm(preview, false, 409);
  await confirm(await stage(), true);
  await restart();
  assert.ok((await req("GET", "/protocol")).capabilities.includes("atlas.sdk-web-v1"));
  assert.equal((await staticFile("atlas/")).body, "<main>Atlas</main>");
  const script = await staticFile("atlas/assets/" + encodeURIComponent("地图.js"));
  assert.match(String(script.headers["content-type"]), /javascript/);
  assert.equal(script.headers["x-content-type-options"], "nosniff");
  for (const path of [
    "atlas/module.json",
    "atlas/src/main.mjs",
    "atlas/..%2Fsrc%2Fmessage.mjs",
    "other/index.html",
  ]) {
    assert.equal((await staticFile(path)).statusCode, 404);
  }
  await stage(409);
  await restart();
  assert.equal((await staticFile("atlas/")).statusCode, 200);
  assert.equal(await req("GET", "/atlas/hello", gm.token), "hello");
});

async function upgrades(t: test.TestContext, web: boolean) {
  const server = await serve(t);
  const { gm, req, upload, restart } = server;
  const src = await sdkZip("atlas");
  const stage = async (
    version: string,
    status = 202,
    changes: Record<string, unknown> = {},
    broken = false,
    token = gm.token,
  ) => {
    const zip = await JSZip.loadAsync(src);
    const descriptor = JSON.parse(await zip.file("module.json")!.async("string"));
    const manifest = { ...descriptor, version, web: true, ...changes };
    zip.file("module.json", JSON.stringify(manifest));
    zip.file(
      manifest.entry,
      broken
        ? "export default {}"
        : (await zip.file(descriptor.entry)!.async("string"))
            .replace("1.0.0", version)
            .replace(descriptor.sdk, manifest.sdk),
    );
    zip.file("src/message.mjs", `export const greeting = "${version}";`);
    if (manifest.web) zip.file("web/index.html", `<main>${version}</main>`);
    return (
      await upload(await zip.generateAsync({ type: "nodebuffer" }), "atlas.zip", token, status)
    ).data;
  };
  const confirm = (
    preview: any,
    expected = 202,
    changes: Record<string, unknown> = {},
    token = gm.token,
  ) =>
    req(
      "POST",
      "/admin/modules/confirm",
      token,
      {
        previewId: preview.previewId,
        sha256: preview.sha256,
        currentPassword: password,
        trustServerCode: true,
        ...(preview.web && { trustWeb: true }),
        upgradeFrom: preview.upgradeFrom,
        ...changes,
      },
      expected,
    );
  const original = await stage("1.0.0", 202, { web: web || undefined });
  await confirm(original);
  await restart();
  const settings = async () => (await req("GET", "/admin/settings", gm.token)).sdkModules[0];
  return { ...server, stage, confirm, original, settings };
}

test("SDK upgrade: explicit version and web trust, stale confirmation, existing tables and new app", async (t) => {
  const { stage, confirm, req, gm, restart, staticFile, settings, currentDb, original } =
    await upgrades(t, false);
  assert.ok((await req("GET", "/protocol")).capabilities.includes("admin.sdk-upgrade-v1"));
  const table = await req("POST", "/tables", gm.token, { module: "atlas", title: "升级前" }, 201);
  const preview = await stage("1.1.0");
  assert.equal(preview.upgradeFrom, "1.0.0");
  assert.equal(preview.addWeb, undefined);
  await confirm(preview, 409, { upgradeFrom: undefined });
  await confirm(await stage("1.1.0"), 409, { upgradeFrom: "0.9.0" });
  await confirm(await stage("1.1.0"), 409, { trustWeb: undefined });
  assert.equal((await settings()).sha256, original.sha256);
  assert.equal(await currentDb().collection("modulePackageBackups").countDocuments(), 0);
  const second = await req("POST", "/auth/login", undefined, { email: adminEmail, password });
  const stale = await stage("1.2.0", 202, {}, false, second.token);
  const upgrade = await stage("1.1.0");
  await confirm(upgrade);
  await confirm(stale, 409, {}, second.token);
  assert.equal(await currentDb().collection("modulePackageBackups").countDocuments(), 1);
  assert.equal((await settings()).previousVersion, "1.0.0");
  assert.equal(await req("GET", "/atlas/hello", gm.token), "1.0.0");
  await restart();
  assert.equal((await settings()).sha256, upgrade.sha256);
  assert.equal((await settings()).previousVersion, undefined);
  assert.equal(await req("GET", "/atlas/hello", gm.token), "1.1.0");
  assert.equal((await staticFile("atlas/")).body, "<main>1.1.0</main>");
  assert.equal((await req("GET", "/tables/" + table.id, gm.token)).module, "atlas");
  await stage("1.0.9", 409);
  await stage("1.01.0", 409);
  await stage("1.2.0", 409, { web: undefined });
  await stage("1.2.0", 409, { name: "改名" });
  await stage("1.2.0", 409, { entry: "src/other.mjs" });
});

test("SDK upgrade: allow only supported additive SDK patches on a newer package", async (t) => {
  const { stage, confirm, restart, settings } = await upgrades(t, true);
  for (const sdk of ["0.3.0", "0.3.999", "0.4.0"]) await stage("1.1.0", 409, { sdk });
  await stage("1.0.0", 409, { sdk: "0.3.17" });
  const raised = await stage("1.1.0", 202, { sdk: "0.3.17" });
  assert.equal(raised.upgradeFrom, "1.0.0");
  await confirm(raised);
  await restart();
  assert.equal((await settings()).state, "running");
  assert.equal((await settings()).sha256, raised.sha256);
  await stage("1.2.0", 409, { sdk: "0.3.7" });
});

test("SDK upgrade: failed activation retains previous web package for explicit, digest-bound recovery", async (t) => {
  const { stage, confirm, original, req, gm, restart, settings, staticFile, currentDb } =
    await upgrades(t, true);
  const broken = await stage("1.1.0", 202, {}, true);
  await confirm(broken);
  const path = "/admin/modules/failed/atlas";
  const restore = path + "?restoreFor=" + broken.sha256;
  await req("DELETE", restore, gm.token, undefined, 409);
  await restart();
  const failed = await settings();
  assert.equal(failed.state, "failed");
  assert.equal(failed.previousVersion, "1.0.0");
  await req("DELETE", path, gm.token, undefined, 409);
  await req("DELETE", path + "?restoreFor=" + original.sha256, gm.token, undefined, 409);
  const backups = currentDb().collection<{ _id: string; archive: string }>("modulePackageBackups");
  const backup = await backups.findOneAndUpdate(
    { _id: original.sha256 },
    { $set: { archive: "bad" } },
  );
  await req("DELETE", restore, gm.token, undefined, 409);
  assert.equal((await settings()).sha256, broken.sha256);
  await backups.updateOne({ _id: original.sha256 }, { $set: { archive: backup!.archive } });
  assert.equal((await req("DELETE", restore, gm.token)).restoredVersion, "1.0.0");
  await restart();
  assert.equal((await settings()).sha256, original.sha256);
  assert.equal((await staticFile("atlas/")).body, "<main>1.0.0</main>");
  assert.equal(await req("GET", "/atlas/hello", gm.token), "1.0.0");
  await confirm(await stage("1.1.0"));
  await restart();
  assert.equal((await staticFile("atlas/")).body, "<main>1.1.0</main>");
});

test("SDK upgrade: interrupted load permits restoration only after the grace period", async (t) => {
  const { stage, confirm, original, req, gm, restart, settings, currentDb } = await upgrades(
    t,
    false,
  );
  const next = await stage("1.1.0");
  await confirm(next);
  const path = "/admin/modules/failed/atlas?restoreFor=" + next.sha256;
  const loading = (startedAt: Date) =>
    currentDb()
      .collection("modulePackages")
      .updateOne(
        { "sdkPackage.sha256": next.sha256 },
        { $set: { "sdkPackage.state": "loading", "sdkPackage.startedAt": startedAt } },
      );
  await loading(new Date());
  await restart();
  assert.equal((await settings()).state, "loading");
  await req("DELETE", path, gm.token, undefined, 409);
  await loading(new Date(Date.now() - 301_000));
  assert.equal((await settings()).state, "failed");
  await req("DELETE", path, gm.token);
  await restart();
  assert.equal((await settings()).sha256, original.sha256);
  assert.equal(await req("GET", "/atlas/hello", gm.token), "1.0.0");
});

test("SDK: cancellation, wrong export, recovery, and a TypeScript module", async (t) => {
  const { upload, gm, req, restart } = await serve(t);
  const confirm = (preview: any, status = 202) =>
    req(
      "POST",
      "/admin/modules/confirm",
      gm.token,
      {
        sha256: preview.sha256,
        previewId: preview.previewId,
        trustServerCode: true,
        currentPassword: password,
      },
      status,
    );
  const cancelled = (await upload(await sdkZip("cancelled"), "cancel.zip", gm.token, 202)).data;
  await req("DELETE", "/admin/modules/previews/" + cancelled.previewId, gm.token);
  await confirm(cancelled, 409);
  const wrong = await sdkZip("broken", "src/main.mjs", 'export default {id:"not-this-module"}');
  await confirm((await upload(wrong, "bad.zip", gm.token, 202)).data);
  await confirm((await upload(await sdkZip("typed", "src/main.ts"), "ts.zip", gm.token, 202)).data);
  await restart();
  const settings = await req("GET", "/admin/settings", gm.token);
  assert.equal(settings.sdkModules.find((m: any) => m.id === "broken").state, "failed");
  assert.equal(settings.sdkModules.find((m: any) => m.id === "typed").state, "running");
  assert.equal(await req("GET", "/typed/hello", gm.token), "hello");
  await req("DELETE", "/admin/modules/failed/broken", gm.token);
  await restart();
  assert.ok(!(await req("GET", "/modules", gm.token)).modules.some((m: any) => m.id === "broken"));
});
