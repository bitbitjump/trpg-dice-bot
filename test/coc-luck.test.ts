import assert from "node:assert/strict";
import test from "node:test";
import { TrpgService } from "../src/trpg/service.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";

test("Luck 原玩家確認、精確門檻扣款、保留原骰、不重複扣款及禁止成長", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore()); await trpg.startSession("1", "2", "3", ["4", "5"]);
  await trpg.mutateSession("1", "2", (session) => { session.players[0]!.luckCurrent = 50; });
  await trpg.recordCocCheck("1", "2", { userId: "4", targetValue: 60, roll: 64, level: "失敗", source: "manual", growthEligible: false }, "e");
  await assert.rejects(trpg.spendCheckLuck("1", "2", "5", "e", "regular"), /不能/u);
  await assert.rejects(trpg.spendCheckLuck("1", "2", "4", "e", "extreme"), /不足/u);
  assert.match(await trpg.spendCheckLuck("1", "2", "4", "e", "hard"), /Luck 50 → 16/u);
  await assert.rejects(trpg.spendCheckLuck("1", "2", "4", "e", "regular"), /不能/u);
  await assert.rejects(trpg.markGrowthEvent("1", "2", "4", "e", "偵查", 60), /不符合/u);
  const session = (await trpg.getSession("1", "2"))!;
  assert.equal(session.checkEvents!.length, 1); assert.equal(session.checkEvents![0]!.roll, 64); assert.equal(session.checkEvents![0]!.adjustedRoll, 30);
});
test("大失敗與 Luck 本身禁用花費；已知屬性不能取得技能成長", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore()); await trpg.startSession("1", "2", "3", ["4"]);
  for (const [id, extra] of [["f", { roll: 100, level: "大失敗" }], ["l", { attributeName: "幸運" }], ["a", { attributeName: "力量", roll: 20, level: "困難成功" }]] as const) await trpg.recordCocCheck("1", "2", { userId: "4", targetValue: 60, roll: 64, level: "失敗", source: "sheet", growthEligible: false, ...extra }, id);
  await assert.rejects(trpg.spendCheckLuck("1", "2", "4", "f", "regular"), /不能/u);
  await assert.rejects(trpg.spendCheckLuck("1", "2", "4", "l", "regular"), /不能/u);
  await assert.rejects(trpg.markGrowthEvent("1", "2", "4", "a", "力量", 60), /不符合/u);
});
