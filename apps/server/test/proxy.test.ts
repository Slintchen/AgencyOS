import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { proxyTrust } from "../src/proxy.js";

test("only the designated peer may supply an address", async () => {
  for (const value of ["peer:*", "peer:10.0.0.0/8", "peer:localhost"])
    assert.equal(proxyTrust(value), false);
  const app = Fastify({ trustProxy: proxyTrust("peer:172.25.0.3") });
  app.get("/", async (req) => ({ ip: req.ip }));
  try {
    for (const remoteAddress of ["172.25.0.3", "172.25.0.4"]) {
      const r = await app.inject({
        url: "/",
        remoteAddress,
        headers: { "x-forwarded-for": "192.0.2.5, 203.0.113.1" },
      });
      assert.equal(r.json().ip, remoteAddress === "172.25.0.3" ? "203.0.113.1" : remoteAddress);
    }
  } finally {
    await app.close();
  }
});

test("反代客户端地址：默认忽略转发头，仅显式信任本机代理并拒绝外部伪造", async () => {
  for (const value of [undefined, "", "true", "*", "1"]) assert.equal(proxyTrust(value), false);
  assert.equal(proxyTrust("loopback"), "loopback");
  for (const config of [undefined, "loopback"]) {
    const app = Fastify({ trustProxy: proxyTrust(config) });
    app.get("/", async (request) => ({ ip: request.ip }));
    try {
      const check = async (remoteAddress: string, forwarded: string, expected: string) => {
        const response = await app.inject({
          url: "/",
          remoteAddress,
          headers: { "x-forwarded-for": forwarded },
        });
        assert.equal(response.statusCode, 200);
        assert.equal(response.json().ip, expected);
      };
      await check("127.0.0.1", "198.51.100.31", config ? "198.51.100.31" : "127.0.0.1");
      await check("::1", "198.51.100.32", config ? "198.51.100.32" : "::1");
      await check(
        "::ffff:127.0.0.1",
        "198.51.100.33",
        config ? "198.51.100.33" : "::ffff:127.0.0.1",
      );
      await check("203.0.113.41", "198.51.100.31", "203.0.113.41");
      // Even a local proxy cannot make an untrusted intermediate address trusted.
      await check("127.0.0.1", "192.0.2.1, 203.0.113.42", config ? "203.0.113.42" : "127.0.0.1");
    } finally {
      await app.close();
    }
  }
});
