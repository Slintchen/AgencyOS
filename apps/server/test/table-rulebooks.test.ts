import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { buildApp, type AppOptions } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import { coc7Module } from "../src/coc7/module.js";
import { defineModule, sdkVersion, type ModuleContext } from "../src/sdk/index.js";
import diceChat from "../../../examples/modules/dice-chat/index.js";

// Rulebooks of generic tables: hosts upload PDFs and write Markdown documents, everyone at the
// table reads them; content addressed by its SHA-256 is immutable and cacheable.
const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const password = "rulebooks-password";

type Account = { token: string; user: { id: string; displayName: string } };
const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const pdf = (text: string) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);

async function serve(t: test.TestContext, options: AppOptions) {
  const dbName = "triangle_rulebooks_" + randomUUID().replaceAll("-", "");
  const built = await buildApp({ mongoUri, dbName, logger: false, ...options });
  const { app, db } = built;
  const sockets: Socket[] = [];
  t.after(async () => {
    for (const s of sockets) {
      s.removeAllListeners();
      s.disconnect();
    }
    try {
      assert.match(db.databaseName, /^triangle_rulebooks_[a-f0-9]{32}$/);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const req = (
    method: string,
    path: string,
    token?: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: method as "GET",
      url: "/api/v1" + path,
      headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...headers },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const upload = (
    method: "POST" | "PUT",
    path: string,
    token: string,
    file: Buffer,
    name = "rules.pdf",
  ) => {
    const boundary = "----RulebookBoundary";
    return app.inject({
      method,
      url: "/api/v1" + path,
      headers: {
        authorization: "Bearer " + token,
        "content-type": "multipart/form-data; boundary=" + boundary,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/pdf\r\n\r\n`,
        ),
        file,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  };
  const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  const fails = (r: Awaited<ReturnType<typeof req>>, status: number, code: string) => {
    assert.equal(r.statusCode, status, r.body);
    assert.equal(r.json().error.code, code, r.body);
  };
  const account = async (name: string, role: "gm" | "player" = "player"): Promise<Account> => {
    const email = name + "@rulebooks.test";
    if (role === "gm")
      await db.collection("users").insertOne({
        _id: randomUUID() as any,
        email,
        displayName: name,
        role,
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
    else
      data(
        await req("POST", "/auth/register", undefined, { email, displayName: name, password }),
        201,
      );
    return data(await req("POST", "/auth/login", undefined, { email, password }));
  };
  let address: string | undefined;
  const connect = async (who: Account) => {
    address ??= await app.listen({ host: "127.0.0.1", port: 0 });
    const socket = io(address, {
      auth: { token: who.token },
      autoConnect: false,
      reconnection: false,
      transports: ["websocket"],
    });
    sockets.push(socket);
    const notices: any[] = [];
    socket.on("table:rulebooks", (n: any) => notices.push(n));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", () => resolve());
      socket.once("connect_error", reject);
      socket.connect();
    });
    const join = (tableId: string) =>
      new Promise<{ ok: boolean; error?: string }>((resolve, reject) =>
        socket
          .timeout(5000)
          .emit("table:join", { tableId }, (e: Error | null, ack: any) =>
            e ? reject(e) : resolve(ack),
          ),
      );
    return { socket, notices, join };
  };
  return { ...built, req, upload, data, fails, account, connect };
}

const waitUntil = async (ok: () => boolean, what: string) => {
  const until = Date.now() + 5000;
  while (!ok()) {
    if (Date.now() > until) throw new Error("timed out waiting for " + what);
    await new Promise((r) => setTimeout(r, 20));
  }
};

test(
  "规则书：主持人上传 PDF、写 Markdown，桌上的人按哈希读取和缓存",
  { timeout: 120000 },
  async (t) => {
    const { req, upload, data, fails, account, connect, db } = await serve(t, {
      modules: [coc7Module],
      installed: [diceChat],
      // This deployment keeps rulebooks after the end; the default removes them (tested below).
      keepRulebooksAfterEnd: true,
    });
    const gm = await account("rb-gm", "gm");
    const player = await account("rb-player");
    const outsider = await account("rb-outsider");

    const modules = data(await req("GET", "/modules", player.token)).modules;
    assert.equal(modules.find((m: any) => m.id === "dice-chat").tables.rulebooks, true);
    assert.equal(modules.find((m: any) => m.id === "dice-chat").tables.rulebooksKept, true);
    assert.equal(modules.find((m: any) => m.id === "coc7").tables.rulebooks, false);
    const protocol = data(await req("GET", "/protocol"));
    assert.ok(protocol.capabilities.includes("tables.rulebooks-v1"));

    const table = data(
      await req("POST", "/tables", gm.token, { module: "dice-chat", title: "有规则书的桌" }),
      201,
    );
    const at = "/tables/" + table.id + "/rulebooks";
    data(await req("POST", "/tables/" + table.id + "/join", player.token, {}));
    assert.deepEqual(data(await req("GET", at, player.token)), []);

    const live = await connect(player);
    assert.deepEqual(await live.join(table.id), { ok: true });

    // Only hosts add rulebooks; only PDFs are accepted as files.
    fails(
      await upload("POST", at + "/pdf", player.token, pdf("player")),
      403,
      "TABLE_HOST_REQUIRED",
    );
    fails(
      await upload("POST", at + "/pdf", gm.token, Buffer.from("PK\u0003\u0004 not a pdf")),
      415,
      "RULEBOOK_TYPE",
    );
    fails(await upload("POST", at + "/pdf", gm.token, Buffer.alloc(0)), 415, "RULEBOOK_TYPE");
    const core = pdf("core rules");
    const book = data(
      await upload("POST", at + "/pdf?title=" + encodeURIComponent("核心规则"), gm.token, core),
      201,
    );
    assert.equal(book.kind, "pdf");
    assert.equal(book.title, "核心规则");
    assert.equal(book.size, core.length);
    assert.equal(book.sha256, sha(core));
    assert.equal(book.version, 1);
    assert.equal(book.contentUrl, `/api/v1${at}/${book.id}/content?v=${book.sha256}`);
    await waitUntil(() => live.notices.length === 1, "the upload notice");
    assert.deepEqual(live.notices[0], { tableId: table.id, module: "dice-chat" });
    // A file's name stands in for a missing title; a few bytes before the header are allowed.
    const named = data(
      await upload(
        "POST",
        at + "/pdf",
        gm.token,
        Buffer.concat([Buffer.from("\n\n"), core]),
        "怪物图鉴.PDF",
      ),
      201,
    );
    assert.equal(named.title, "怪物图鉴");

    fails(
      await req("POST", at + "/markdown", player.token, { title: "玩家", markdown: "# x" }),
      403,
      "TABLE_HOST_REQUIRED",
    );
    fails(
      await req("POST", at + "/markdown", gm.token, {
        title: "太长",
        markdown: "字".repeat(70 * 1024),
      }),
      413,
      "RULEBOOK_MARKDOWN_TOO_LARGE",
    );
    const notes = data(
      await req("POST", at + "/markdown", gm.token, {
        title: "房规",
        markdown: "# 房规\r\n\r\n- 成功扣理智\r\n<script>alert(1)</script>\r\n",
      }),
      201,
    );
    const stored = "# 房规\n\n- 成功扣理智\n<script>alert(1)</script>\n";
    assert.equal(notes.kind, "markdown");
    assert.equal(notes.sha256, sha(stored));
    assert.equal(notes.size, Buffer.byteLength(stored));

    // Everyone at the table reads the list, in the order the rulebooks were added; others do not.
    const list = data(await req("GET", at, player.token));
    assert.deepEqual(
      list.map((b: any) => b.id),
      [book.id, named.id, notes.id],
    );
    assert.equal(list[2].markdown, undefined);
    fails(await req("GET", at, outsider.token), 403, "TABLE_READ_FORBIDDEN");
    fails(await req("GET", book.contentUrl.slice(7), outsider.token), 403, "TABLE_READ_FORBIDDEN");
    // A platform GM who neither hosts nor plays observes.
    const observer = await account("rb-observer", "gm");
    assert.equal(data(await req("GET", at, observer.token)).length, 3);

    // Content at a hash never changes: cacheable for good, and 304 for a copy the client has.
    const pdfRes = await req("GET", book.contentUrl.slice(7), player.token);
    assert.equal(pdfRes.statusCode, 200);
    assert.equal(pdfRes.headers["content-type"], "application/pdf");
    assert.equal(pdfRes.headers["cache-control"], "private, max-age=31536000, immutable");
    assert.equal(pdfRes.headers.etag, `"${book.sha256}"`);
    assert.equal(pdfRes.headers["x-content-type-options"], "nosniff");
    assert.match(String(pdfRes.headers["content-disposition"]), /filename\*=UTF-8''/);
    assert.deepEqual(pdfRes.rawPayload, core);
    const cached = await req("GET", book.contentUrl.slice(7), player.token, undefined, {
      "if-none-match": `"${book.sha256}"`,
    });
    assert.equal(cached.statusCode, 304);
    const current = await req("GET", `${at}/${book.id}/content`, player.token);
    assert.equal(current.headers["cache-control"], "private, no-cache");
    const mdRes = await req("GET", notes.contentUrl.slice(7), player.token);
    assert.equal(mdRes.headers["content-type"], "text/markdown; charset=utf-8");
    assert.equal(mdRes.body, stored);

    // Editing a document changes its hash; the old address is stale from then on.
    fails(
      await req("PATCH", `${at}/${notes.id}`, player.token, { title: "改" }),
      403,
      "TABLE_HOST_REQUIRED",
    );
    fails(
      await req("PATCH", `${at}/${book.id}`, gm.token, { markdown: "# 不行" }),
      400,
      "RULEBOOK_KIND",
    );
    fails(await req("PATCH", `${at}/${notes.id}`, gm.token, {}), 400, "VALIDATION_ERROR");
    const edited = data(
      await req("PATCH", `${at}/${notes.id}`, gm.token, {
        markdown: "# 房规 v2",
        title: "房规（新）",
        version: 1,
      }),
    );
    assert.equal(edited.version, 2);
    assert.equal(edited.title, "房规（新）");
    assert.equal(edited.sha256, sha("# 房规 v2"));
    fails(
      await req("PATCH", `${at}/${notes.id}`, gm.token, { title: "旧版本", version: 1 }),
      409,
      "RULEBOOK_VERSION",
    );
    fails(await req("GET", notes.contentUrl.slice(7), player.token), 409, "RULEBOOK_STALE");
    assert.equal((await req("GET", edited.contentUrl.slice(7), player.token)).body, "# 房规 v2");

    // Replacing a PDF: new hash, the old file is gone.
    const second = pdf("second printing");
    fails(await upload("PUT", `${at}/${notes.id}/file`, gm.token, second), 400, "RULEBOOK_KIND");
    const replaced = data(await upload("PUT", `${at}/${book.id}/file`, gm.token, second));
    assert.equal(replaced.version, 2);
    assert.equal(replaced.sha256, sha(second));
    assert.equal(replaced.title, "核心规则");
    fails(await req("GET", book.contentUrl.slice(7), player.token), 409, "RULEBOOK_STALE");
    assert.deepEqual(
      (await req("GET", replaced.contentUrl.slice(7), player.token)).rawPayload,
      second,
    );
    assert.equal(await db.collection("tableRulebookFiles.files").countDocuments(), 2);

    // Removing one removes its file.
    fails(await req("DELETE", `${at}/${named.id}`, player.token), 403, "TABLE_HOST_REQUIRED");
    assert.deepEqual(data(await req("DELETE", `${at}/${named.id}`, gm.token)), { deleted: true });
    fails(await req("DELETE", `${at}/${named.id}`, gm.token), 404, "RULEBOOK_NOT_FOUND");
    assert.equal(await db.collection("tableRulebookFiles.files").countDocuments(), 1);
    fails(
      await req("GET", `${at}/${randomUUID()}/content`, player.token),
      404,
      "RULEBOOK_NOT_FOUND",
    );
    fails(
      await req("GET", `/tables/${randomUUID()}/rulebooks`, player.token),
      404,
      "TABLE_NOT_FOUND",
    );
    await waitUntil(() => live.notices.length === 6, "a notice for each of the six changes");

    // After the end: read-only, though hosts may still remove rulebooks.
    data(await req("POST", "/tables/" + table.id + "/end", gm.token));
    fails(await upload("POST", at + "/pdf", gm.token, pdf("late")), 409, "TABLE_STATUS");
    fails(
      await req("POST", at + "/markdown", gm.token, { title: "晚了", markdown: "x" }),
      409,
      "TABLE_STATUS",
    );
    fails(
      await req("PATCH", `${at}/${notes.id}`, gm.token, { title: "晚了" }),
      409,
      "TABLE_STATUS",
    );
    assert.equal(data(await req("GET", at, player.token)).length, 2);
    assert.equal((await req("GET", edited.contentUrl.slice(7), player.token)).statusCode, 200);
    data(await req("DELETE", `${at}/${notes.id}`, gm.token));
    assert.equal(data(await req("GET", at, player.token)).length, 1);
  },
);

test("规则书：每桌内容总量有上限，桌结束时服务器清除规则书", { timeout: 120000 }, async (t) => {
  const { req, upload, data, fails, account, connect, db } = await serve(t, {
    installed: [diceChat],
    rulebookTableBytes: 2048,
  });
  const gm = await account("rb-quota-gm", "gm");
  const player = await account("rb-quota-player");
  const modules = data(await req("GET", "/modules", gm.token)).modules;
  assert.equal(modules.find((m: any) => m.id === "dice-chat").tables.rulebooksKept, false);
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "总量" }),
    201,
  );
  const at = "/tables/" + table.id + "/rulebooks";
  data(await req("POST", "/tables/" + table.id + "/join", player.token, {}));
  const sized = (bytes: number, text: string) => {
    const head = pdf(text);
    return Buffer.concat([head, Buffer.alloc(bytes - head.length, 0x20)]);
  };

  const big = data(await upload("POST", at + "/pdf", gm.token, sized(1500, "big")), 201);
  // What would pass the table's total is refused, PDFs as soon as they pass it.
  fails(
    await upload("POST", at + "/pdf", gm.token, sized(1000, "over")),
    409,
    "RULEBOOK_STORAGE_FULL",
  );
  fails(
    await req("POST", at + "/markdown", gm.token, { title: "长", markdown: "x".repeat(600) }),
    409,
    "RULEBOOK_STORAGE_FULL",
  );
  const notes = data(
    await req("POST", at + "/markdown", gm.token, { title: "短", markdown: "x".repeat(400) }),
    201,
  );
  // A replacement counts instead of the file it replaces.
  const replaced = data(await upload("PUT", `${at}/${big.id}/file`, gm.token, sized(1600, "v2")));
  assert.equal(replaced.size, 1600);
  assert.equal(replaced.version, 2);
  fails(
    await upload("PUT", `${at}/${big.id}/file`, gm.token, sized(1700, "v3")),
    409,
    "RULEBOOK_STORAGE_FULL",
  );
  fails(
    await req("PATCH", `${at}/${notes.id}`, gm.token, { markdown: "y".repeat(500) }),
    409,
    "RULEBOOK_STORAGE_FULL",
  );
  const list = data(await req("GET", at, player.token));
  assert.deepEqual(
    list.map((b: any) => [b.size, b.version]),
    [
      [1600, 2],
      [400, 1],
    ],
  );
  assert.equal(await db.collection("tableRulebookFiles.files").countDocuments(), 1);

  // The end removes the table's rulebooks and their files, and tells the table.
  const live = await connect(player);
  assert.deepEqual(await live.join(table.id), { ok: true });
  data(await req("POST", "/tables/" + table.id + "/end", gm.token));
  await waitUntil(() => live.notices.length === 1, "the removal notice");
  assert.deepEqual(data(await req("GET", at, player.token)), []);
  assert.equal(await db.collection("tableRulebooks").countDocuments(), 0);
  assert.equal(await db.collection("tableRulebookFiles.files").countDocuments(), 0);
  fails(await req("GET", replaced.contentUrl.slice(7), player.token), 404, "RULEBOOK_NOT_FOUND");
});

test("规则书：每桌最多 10 本，同时添加也不会超出", { timeout: 120000 }, async (t) => {
  const { req, upload, data, fails, account } = await serve(t, { installed: [diceChat] });
  const gm = await account("rb-limit-gm", "gm");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "满了" }),
    201,
  );
  const at = "/tables/" + table.id + "/rulebooks";
  for (let i = 0; i < 8; i++)
    data(
      await req("POST", at + "/markdown", gm.token, { title: "第" + i, markdown: "#" + i }),
      201,
    );
  const results = await Promise.all([
    upload("POST", at + "/pdf", gm.token, pdf("a")),
    upload("POST", at + "/pdf", gm.token, pdf("b")),
    req("POST", at + "/markdown", gm.token, { title: "c", markdown: "c" }),
    req("POST", at + "/markdown", gm.token, { title: "d", markdown: "d" }),
  ]);
  const created = results.filter((r) => r.statusCode === 201);
  const refused = results.filter((r) => r.statusCode === 409);
  assert.equal(created.length + refused.length, 4);
  for (const r of refused) assert.equal(r.json().error.code, "RULEBOOK_LIMIT");
  assert.equal(data(await req("GET", at, gm.token)).length, 10);
  fails(
    await req("POST", at + "/markdown", gm.token, { title: "多", markdown: "x" }),
    409,
    "RULEBOOK_LIMIT",
  );
});

test("规则书：未声明组件的自管桌默认关闭", { timeout: 120000 }, async (t) => {
  type Own = { hostId: string; status: "active" | "ended" };
  const own = new Map<string, Own>();
  const ownTables = defineModule({
    id: "own-tables",
    name: "自带桌的模块",
    version: "0.1.0",
    sdk: sdkVersion,
    routePrefixes: ["/own-tables"],
    capabilities: [],
    tables: { openHosting: false },
    dice: { freeRolls: false },
    async register(ctx: ModuleContext) {
      ctx.tables.registerModule({
        async load(id) {
          const table = own.get(id);
          return table
            ? {
                id,
                module: "own-tables",
                kind: "board",
                title: "自带的桌",
                status: table.status,
                hostIds: [table.hostId],
                participantIds: [],
                createdBy: table.hostId,
                createdAt: new Date(0),
              }
            : null;
        },
        transferHost: async () => "missing",
      });
      return {};
    },
  });
  const { req, upload, fails, account } = await serve(t, { installed: [ownTables] });
  const gm = await account("rb-own-gm", "gm");
  const id = randomUUID();
  own.set(id, { hostId: gm.user.id, status: "active" });
  fails(await req("GET", `/tables/${id}/rulebooks`, gm.token), 404, "TABLE_RULEBOOKS_UNSUPPORTED");
  fails(
    await upload("POST", `/tables/${id}/rulebooks/pdf`, gm.token, pdf("x")),
    404,
    "TABLE_RULEBOOKS_UNSUPPORTED",
  );
});
