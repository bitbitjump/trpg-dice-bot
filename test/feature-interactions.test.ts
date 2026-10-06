import assert from "node:assert/strict";
import test from "node:test";
import { formatCharacterCandidateValues } from "../src/discord/feature-interactions.ts";

test("CoC 車卡候選值顯示完整乘法算式而非箭頭", () => {
  assert.deepEqual(formatCharacterCandidateValues([
    { value: 8, breakdown: "8[3+3+2]" },
    { value: 9, breakdown: "(3[1+2]+6)" },
  ]), [
    "1# 8[3+3+2]\\*5 = 40",
    "2# (3[1+2]+6)\\*5 = 45",
  ]);
});
