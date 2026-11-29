import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { calculateStandard, characterPatchSchema, makeCharacter } from "../src/ta/domain.js";
import { hashPassword, verifyPassword } from "../src/platform/accounts.js";
import { detectImage } from "../src/platform/media.js";

const source = JSON.parse(
  await readFile(
    new URL("../../../knowledge-base/data/resolution-examples.json", import.meta.url),
    "utf8",
  ),
);
for (const example of source.examples.filter(
  (e: any) => e.kind === "standard_roll" && e.qa_edits.length === 0,
)) {
  test(`规则知识库验收：${example.id}`, () => {
    const result = calculateStandard(example.raw, example.confirmed_burnout);
    for (const key of ["success", "effective_threes", "chaos", "triscendence"]) {
      const actualKey = key === "effective_threes" ? "effectiveThrees" : key;
      assert.equal((result as any)[actualKey], example.expected[key]);
    }
  });
}
test("直接冲突不产生混沌或三重升华", () => {
  const result = calculateStandard([3, 3, 3, 1, 2, 4], 6, "direct_conflict");
  assert.equal(result.chaos, 0);
  assert.equal(result.triscendence, false);
  assert.equal(result.effectiveThrees, 3);
});
test("异常能力额外3：基础成功、力竭、天然升华及用途边界", () => {
  assert.equal(calculateStandard([1, 2, 4, 1, 2, 4]).extraThrees, 0);
  assert.equal(calculateStandard([3, 2, 4, 1, 2, 4]).extraThrees, 0);
  assert.equal(calculateStandard([3, 3, 4, 1, 2, 4]).extraThrees, 1);
  assert.equal(calculateStandard([3, 3, 3, 3, 3, 3]).extraThrees, 5);
  assert.equal(calculateStandard([3, 3, 3, 3, 2, 4], 2).extraThrees, 1);
  assert.equal(calculateStandard([3, 3, 2, 1, 2, 4], 5).extraThrees, 0);
  assert.equal(calculateStandard([3, 3, 3, 1, 2, 4], 5).extraThrees, 2);
  for (const purpose of ["ask_the_agency", "direct_conflict"])
    assert.equal(calculateStandard([3, 3, 3, 3, 2, 4], 0, purpose).extraThrees, 0);
});
test("密码以随机盐哈希保存，并验证匹配", async () => {
  const first = await hashPassword("test-password-123");
  const second = await hashPassword("test-password-123");
  assert.notEqual(first, second);
  assert.equal(await verifyPassword("test-password-123", first), true);
  assert.equal(await verifyPassword("wrong-password", first), false);
});
test("拒绝伪装的 SVG 与错误图片格式", () => {
  assert.equal(
    detectImage(
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    ),
    null,
  );
  assert.equal(detectImage(Buffer.from("fake.jpg")), null);
  assert.equal(detectImage(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), "image/png");
});
test("角色资源范围和字段白名单验证", () => {
  const card = makeCharacter("owner", "Player");
  const qa = { ...card.qualities, empathy: { current: 4, max: 3 } };
  assert.equal(characterPatchSchema.safeParse({ version: 0, qualities: qa }).success, false);
  assert.equal(characterPatchSchema.safeParse({ version: 0, role: "gm" }).success, false);
});
