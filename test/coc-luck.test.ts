import assert from "node:assert/strict";
import test from "node:test";
import { TrpgService } from "../src/trpg/service.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { CryptoRandomSource } from "../src/rng.ts";

test("/cc check 公開獎懲骰候選，依採用值留下檢定紀錄", async (context) => {
  const digits = [6, 8, 2, 1, 2, 5, 0];
  context.mock.method(CryptoRandomSource.prototype, "integer", () => digits.shift());
  const replies: any[] = [];
  context.mock.method(globalThis, "fetch", async (_input, init) => {
    if (init?.method === "PATCH") replies.push(JSON.parse(String(init.body)));
    return Response.json({ id: "result-message" });
  });
  const trpg = new TrpgService(new MemoryGuildDataStore());
  await trpg.startSession("1", "2", "3", ["4"]);
  const handlers = new DiscordHandlers("fake", "bot", {} as never, trpg, {} as never, { handle: async () => false } as never);
  const check = (id: string, bonus: number) => handlers.dispatch("INTERACTION_CREATE", {
    id, token: id, type: 2, guild_id: "1", channel_id: "2", member: { user: { id: "4" } },
    data: { name: "cc", options: [{ name: "check", type: 1, options: [
      { name: "target", type: 3, value: "60" }, { name: "skill", type: 3, value: "偵查" }, { name: "bonus", type: 4, value: bonus },
    ] }] },
  });
  await check("bonus", 1);
  const bonusReply = replies.at(-1);
  assert.match(bonusReply.content, /個位\[6\]｜十位\[8,2\]｜獎勵骰 1 顆｜候選\[86,26\] = 26/u);
  assert.deepEqual(bonusReply.components, []);
  await check("penalty", -2);
  const penaltyReply = replies.at(-1);
  assert.match(penaltyReply.content, /個位\[1\]｜十位\[2,5,0\]｜懲罰骰 2 顆｜候選\[21,51,1\] = 51/u);
  assert.ok(penaltyReply.components[0].components.some((button: any) => button.label === "標記技能成長"));

  const events = (await trpg.getCocGrowthData("1", "2", "4")).events;
  assert.deepEqual(events.map(({ roll, bonus, growthEligible }) => [roll, bonus, growthEligible]), [[26, 1, false], [51, -2, true]]);
  await assert.rejects(trpg.markGrowthEvent("1", "2", "4", events[0]!.id), /不符合/u);
});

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
