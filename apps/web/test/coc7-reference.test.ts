import assert from "node:assert/strict";
import test from "node:test";
import { blankWealth, wealthView } from "../../server/src/coc7/sheet";
import { bouts, creditAt, money, tiers } from "../src/coc7/quickReference";

test("1D10 同点对照，不把总结发作当成即时症状", () => {
  assert.deepEqual(
    bouts.map((b) => b.immediate[0]),
    "失忆 假性残疾 暴力倾向 偏执 人际依赖 昏厥 逃避行为 歇斯底里 恐惧 躁狂".split(" "),
  );
  assert.deepEqual(
    bouts.map((b) => b.summary[0]),
    "失忆 被窃 遍体鳞伤 暴力倾向 极端信念 重要之人 被收容 逃避行为 恐惧 狂躁".split(" "),
  );
  assert.match(bouts[1].summary[1], /幸运检定/);
  assert.match(bouts[2].summary[1], /一半.*不因此造成重伤/);
  for (const b of bouts.slice(-2))
    for (const [, text] of [b.immediate, b.summary]) assert.match(text, /1D100/);
});

test("两种年代的每个 CR 与角色卡的六档和三项金额一致", () => {
  assert.equal(tiers.length, 6);
  for (const era of ["1920s", "modern"] as const) {
    for (let cr = 0; cr <= 99; cr++) {
      const sheet = wealthView(cr, "", { ...blankWealth(), era });
      const row = creditAt(String(cr), era)!;
      assert.equal(row.tier, tiers[sheet.tier]);
      assert.equal(row.tier.label, sheet.label);
      assert.equal(row.tier.min, sheet.threshold);
      for (const key of ["cash", "assets", "spending"] as const)
        assert.equal(row[key], sheet[key], `${era} CR ${cr} ${key}`);
    }
  }
});

test("空白和非法评级不匹配；零、小数、富豪资产及档位公式清楚显示", () => {
  for (const value of ["", " ", "-1", "3.2", "100", "1e1", "10元"])
    assert.equal(creditAt(value, "modern"), null);
  assert.equal(money(creditAt("0", "1920s")!.cash), "$0.50");
  assert.equal(money(creditAt("99", "modern")!.assets), "$100,000,000+");
  assert.equal(money(tiers[4].modern[1]), "CR × 40,000");
});
