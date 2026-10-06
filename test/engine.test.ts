import assert from "node:assert/strict";
import test from "node:test";
import { rollExpression } from "../src/engine.ts";
import { DiceSyntaxError } from "../src/errors.ts";
import { SequenceRandomSource } from "../src/rng.ts";

test("kh 顯示被捨棄的骰值並完成算術", () => {
  const result = rollExpression(
    { expression: "4d6kh3*5" },
    new SequenceRandomSource([6, 4, 2, 1]),
  );
  assert.equal(result.results[0]!.value, 60);
  assert.equal(result.text, "12[6+4+2+~~1~~]\\*5 = 60");
});

test("乘號在 Discord 輸出中不會觸發 Markdown 斜體", () => {
  const result = rollExpression(
    { expression: "4d6kh3*5", times: 2 },
    new SequenceRandomSource([6, 4, 2, 1, 5, 4, 3, 2]),
  );
  assert.equal(result.text, "1# 12[6+4+2+~~1~~]\\*5 = 60\n2# 12[5+4+3+~~2~~]\\*5 = 60");
});

test("骰池比較計算逐骰成功數", () => {
  const result = rollExpression(
    { expression: "10d6>=5" },
    new SequenceRandomSource([6, 5, 4, 2, 6, 1, 3, 5, 2, 4]),
  );
  assert.equal(result.results[0]!.value, 4);
  assert.match(result.text, /^4 successes\[/u);
});

test("括號後的比較判斷整體總值", () => {
  const result = rollExpression(
    { expression: "(4d6kh3+2)>=15" },
    new SequenceRandomSource([6, 5, 4, 1]),
  );
  assert.equal(result.results[0]!.value, true);
  assert.match(result.text, /= 成功$/u);
});

test("r 每顆只重骰一次", () => {
  const result = rollExpression(
    { expression: "2d6r<=1" },
    new SequenceRandomSource([1, 1, 1, 4]),
  );
  assert.equal(result.results[0]!.value, 5);
  assert.equal(result.results[0]!.stats.rerolls, 2);
  assert.match(result.text, /1\(1→1\)/u);
});

test("rr 保留完整歷史且包含最後一次重骰", () => {
  const result = rollExpression(
    { expression: "1d6rr<=1", display: "verbose" },
    new SequenceRandomSource([1, 1, 1, 4]),
  );
  assert.equal(result.results[0]!.value, 4);
  assert.equal(result.results[0]!.stats.rerolls, 3);
  assert.equal(result.results[0]!.stats.rngCalls, 4);
  assert.match(result.text, /1 → 1 → 1 → 4（重骰 3 次）/u);
});

test("爆骰保留完整鏈並統計額外骰", () => {
  const result = rollExpression(
    { expression: "1d6!" },
    new SequenceRandomSource([6, 6, 4]),
  );
  assert.equal(result.results[0]!.value, 16);
  assert.equal(result.results[0]!.stats.explosions, 2);
  assert.match(result.text, /16\[6→6→4\]/u);
  assert.match(result.text, /爆骰 2 次/u);
});

test("多次執行使用獨立 RNG 結果", () => {
  const result = rollExpression(
    { expression: "1d6", times: 3 },
    new SequenceRandomSource([1, 2, 3]),
  );
  assert.deepEqual(result.results.map((item) => item.value), [1, 2, 3]);
});

test("拒絕必然無限重骰", () => {
  assert.throws(() => rollExpression({ expression: "1d6rr>=1" }), DiceSyntaxError);
});

test("拒絕除以零", () => {
  assert.throws(() => rollExpression({ expression: "1d6/0" }, new SequenceRandomSource([3])), /不能除以零/u);
});

test("遵守四則運算優先順序與括號", () => {
  assert.equal(rollExpression({ expression: "2+3*4" }).results[0]!.value, 14);
  assert.equal(rollExpression({ expression: "(2+3)*4" }).results[0]!.value, 20);
});

test("kl 穩定保留最低骰", () => {
  const result = rollExpression(
    { expression: "4d6kl2" },
    new SequenceRandomSource([2, 5, 2, 6]),
  );
  assert.equal(result.results[0]!.value, 4);
  assert.equal(result.text, "4[2+~~5~~+2+~~6~~] = 4");
});

test("條件爆骰只在符合門檻時觸發", () => {
  const result = rollExpression(
    { expression: "2d10!>=9" },
    new SequenceRandomSource([9, 10, 4, 8]),
  );
  assert.equal(result.results[0]!.value, 31);
  assert.equal(result.results[0]!.stats.explosions, 2);
});

test("拒絕錯誤的修飾詞順序", () => {
  assert.throws(() => rollExpression({ expression: "4d6kh3rr<=1" }), /修飾詞順序/u);
});

test("大型骰池 777d6 可正常使用", () => {
  const result = rollExpression({ expression: "777d6" }, new SequenceRandomSource(Array(777).fill(6)));
  assert.equal(result.results[0]!.value, 4_662);
});

test("多次擲骰結果之間不插入空行", () => {
  const result = rollExpression({ expression: "1d6", times: 3, comment: "測試" }, new SequenceRandomSource([1, 2, 3]));
  assert.equal(result.text, "**測試**\n1# 1[1] = 1\n2# 2[2] = 2\n3# 3[3] = 3");
});

test("單次擲骰省略 1# 並顯示等號與總值", () => {
  const result = rollExpression({ expression: "2d6" }, new SequenceRandomSource([4, 4]));
  assert.equal(result.text, "8[4+4] = 8");
});
