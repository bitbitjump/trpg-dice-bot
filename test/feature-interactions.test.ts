import assert from "node:assert/strict";
import test from "node:test";
import { formatCharacterCandidateValues } from "../src/discord/feature-interactions.ts";

test("CoC 車卡候選值顯示完整乘法算式而非箭頭", () => {
  assert.deepEqual(formatCharacterCandidateValues([8, 11, 15]), [
    "1# 8\\*5 = 40",
    "2# 11\\*5 = 55",
    "3# 15\\*5 = 75",
  ]);
});
