import test from "node:test";
import assert from "node:assert/strict";
import { supportsProtocol } from "../../web/src/client-protocol.js";
test("desktop negotiates the public API independently from installer version; rejects newer required contracts", () => {
  assert.equal(supportsProtocol({ apiVersion: "v1", minimumClientContract: "1.0.0" }), true);
  assert.equal(supportsProtocol({ apiVersion: "v1", minimumClientContract: "0.9.0" }), true);
  for (const minimumClientContract of ["1.0.1", "1.1.0", "2.0.0", "invalid"])
    assert.equal(supportsProtocol({ apiVersion: "v1", minimumClientContract }), false);
  assert.equal(supportsProtocol({ apiVersion: "v2" }), false);
});
