import assert from "node:assert/strict";
import test from "node:test";
import { classifyCocCheck, runSanCheck } from "../src/coc/checks.ts";
import { SequenceRandomSource } from "../src/rng.ts";

test("CoC 一般、困難、極難、大成功與大失敗門檻", () => {
  assert.equal(classifyCocCheck(70, 1).level, "大成功");
  assert.equal(classifyCocCheck(70, 14).level, "極難成功");
  assert.equal(classifyCocCheck(70, 35).level, "困難成功");
  assert.equal(classifyCocCheck(70, 70).level, "一般成功");
  assert.equal(classifyCocCheck(70, 71).level, "失敗");
  assert.equal(classifyCocCheck(70, 100).level, "大失敗");
  assert.equal(classifyCocCheck(40, 96).level, "大失敗");
});

test("SAN 檢定顯示實際檢定與損失並計算新 SAN", () => {
  const result = runSanCheck(55, "0", "1d6", new SequenceRandomSource([72, 5]));
  assert.equal(result.check.roll, 72);
  assert.equal(result.loss, 5);
  assert.equal(result.remainingSan, 50);
  assert.equal(result.temporaryInsanityThreshold, true);
});

test("SAN 大失敗採用失敗損失式最大值且不偽造損失骰", () => {
  const result = runSanCheck(55, "0", "2d6+1", new SequenceRandomSource([100]));
  assert.equal(result.usedMaximum, true);
  assert.equal(result.loss, 13);
  assert.equal(result.lossRollText, undefined);
});
