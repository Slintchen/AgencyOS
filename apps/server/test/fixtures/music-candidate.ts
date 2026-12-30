import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type { LightMyRequestResponse as Result } from "fastify";
import { buildApp, type AppOptions } from "../../src/app.js";
import { coc7Module } from "../../src/coc7/module.js";
import type { MusicCandidate } from "../../src/platform/music/runtime.js";
import type { MusicSource } from "../../src/platform/music/source.js";
import { musicClient } from "./music-client.js";

// No real account, DNS lookup, audio, provider call, socket connection or listening port.
const origin = "https://audio.invalid";
export const fakeUrl = `${origin}/`.padEnd(200, "x");
type Answer = Awaited<ReturnType<MusicSource["resolve"]>>;
export function candidateFixture() {
  const connected = new Map<string, string>();
  const permitted = new Map<string, string>();
  const lookups: Parameters<MusicSource["resolve"]>[0][] = [];
  const mock = {
    connected,
    permitted,
    lookups,
    answer: async (): Promise<Answer> => ({
      kind: "allowed",
      url: fakeUrl,
      expiresAt: new Date(Date.now() + 60_000),
    }),
  };
  const candidate: MusicCandidate = {
    accounts: [
      {
        provider: "fixture",
        async inspect(owner) {
          const revision = connected.get(owner);
          return revision ? { status: "connected", revision } : { status: "available" };
        },
        async remove(owner) {
          connected.delete(owner);
        },
      },
    ],
    catalog: {
      parse: (input) => (/^signal-\d+$/.test(input) ? { provider: "fixture", ref: input } : null),
      describe: async ({ ref }) => ({ title: ref, duration: 12 }),
    },
    source: {
      origins: [origin],
      permission: async ({ listenerId }) => permitted.get(listenerId) ?? null,
      async resolve(listener) {
        lookups.push(listener);
        return mock.answer();
      },
    },
  };
  return { mock, candidate };
}

export async function startCandidate(
  t: TestContext,
  modules: AppOptions["modules"] = [coc7Module],
  libraryPath?: string,
  netease?: MusicCandidate | string,
) {
  const { candidate, mock } = candidateFixture();
  const settings = [
    "NODE_ENV",
    "AGENCY_VALIDATE_CONTRACT",
    "AGENCY_MUSIC_CATALOG",
    "AGENCY_MUSIC_NETEASE",
    "COC7_NETEASE_API_URL",
    "COC7_MUSIC_COOKIE_KEY",
  ];
  const previous = settings.map((key) => [key, process.env[key]] as const);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.NODE_ENV = "test";
  process.env.AGENCY_VALIDATE_CONTRACT = "1";
  if (typeof netease === "string") process.env.AGENCY_MUSIC_NETEASE = netease;
  else delete process.env.AGENCY_MUSIC_NETEASE;
  if (libraryPath) process.env.AGENCY_MUSIC_CATALOG = libraryPath;
  else delete process.env.AGENCY_MUSIC_CATALOG;
  delete process.env.COC7_NETEASE_API_URL;
  delete process.env.COC7_MUSIC_COOKIE_KEY;
  const dbName = "test_m2_music_" + randomUUID().replaceAll("-", "");
  const instance = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    modules,
    installed: [],
    themes: [],
    logger: false,
    openHosting: false,
    tableMusicCandidate:
      typeof netease === "object"
        ? netease
        : libraryPath || netease !== undefined
          ? undefined
          : candidate,
  });
  const { db, app } = instance;
  t.after(async () => {
    try {
      assert.match(db.databaseName, /^test_m2_music_[a-f0-9]{32}$/);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  async function actor(name: string) {
    const result = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: {
        email: `${name}@example.test`,
        displayName: `音乐-${name}`,
        password: "music-test-only-9485!",
      },
    });
    assert.equal(result.statusCode, 201);
    const { token, user } = result.json().data;
    const request = async (
      method: "GET" | "POST" | "PATCH" | "DELETE",
      path: string,
      payload?: object,
    ) =>
      app.inject({
        method,
        url: `/api/v1${path}`,
        headers: { authorization: `Bearer ${token}` },
        payload,
      });
    return { id: user.id as string, user, request, ...musicClient(request) };
  }
  async function investigation(keeperId: string, players: string[] = []) {
    const id = randomUUID();
    await db.collection<{ _id: string } & Record<string, unknown>>("coc7Scenarios").insertOne({
      _id: id,
      keeperId,
      participants: players.map((userId) => ({ userId })),
      status: "active",
      version: 1,
      createdAt: new Date(),
      playedBy: players,
    });
    return id;
  }
  return { ...instance, mock, actor, investigation, candidate };
}

export function data(result: Result) {
  assert.equal(result.statusCode, 200, result.json().error?.code);
  assert.equal(result.headers["cache-control"], "private, no-store");
  return result.json().data;
}
export function fails(result: Result, status: number, code: string) {
  assert.equal(result.statusCode, status, result.json().error?.code);
  assert.equal(result.json().error?.code, code);
  assert.doesNotMatch(result.body, /audio\.invalid|private-marker/);
}
