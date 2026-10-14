import assert from "node:assert/strict";
import test from "node:test";
import { rollInsanity } from "../src/coc/insanity.ts";
import { runSanCheck } from "../src/coc/checks.ts";
import { SequenceRandomSource } from "../src/rng.ts";
import { TrpgService } from "../src/trpg/service.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
test("自選主症狀仍實骰時間與恐懼／躁狂表；100 號存在且無偽造主骰", () => {
  const selected = rollInsanity("immediate", 8, new SequenceRandomSource([3, 100, 4]));
  assert.match(selected.text, /自選/u); assert.match(selected.text, /1D100 = 100/u); assert.match(selected.text, /Zoophobia/u);
  assert.equal(selected.rounds, 3); assert.equal(selected.minutes, 240);
  const mania = rollInsanity("summary", undefined, new SequenceRandomSource([10, 6, 100]));
  assert.match(mania.text, /1D10 = 10/u); assert.match(mania.text, /Zoomania/u); assert.equal(mania.minutes, 360);
  const zero = runSanCheck(0, "0", "1", new SequenceRandomSource([1])); assert.equal(zero.success, false); assert.equal(zero.loss, 1);
});
test("症狀時間依遊戲時間扣除；遍體鱗傷不自動新增重傷；舊 session 拒絕", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore()); const session = await trpg.startSession("1", "2", "3", ["4"]);
  await trpg.mutateSession("1", "2", (current) => Object.assign(current.players[0]!, { hpCurrent: 10, hpMax: 12 }));
  assert.match((await trpg.applyInsanity("1", "2", "4", session.sessionId, 0, 180, true))!, /HP 10 → 5/u);
  await trpg.advanceTime("1", "2", "3", 60);
  const player = (await trpg.getSession("1", "2"))!.players[0]!; assert.equal(player.insanityMinutesRemaining, 120); assert.equal(player.hpMajorWound, undefined);
  await trpg.endSession("1", "2", "3"); await trpg.startSession("1", "2", "3", ["4"]);
  await assert.rejects(trpg.applyInsanity("1", "2", "4", session.sessionId, 3, 60, false), /團務已變更/u);
});
test("秘密效果僅 KP 能增改刪；公開後仍維持同一效果 ID", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore()); await trpg.startSession("1", "2", "3", ["4", "5"]);
  const input = { expression: "-1d4", resource: "HP" as const, note: "秘密", everyRounds: 2, hidden: true };
  await assert.rejects(trpg.addBuff("1", "2", "4", "4", input), /只有 KP/u);
  const buff = await trpg.addBuff("1", "2", "3", "4", input);
  await assert.rejects(trpg.changeBuff("1", "2", "4", "4", buff.id, "remove"), /只有 KP/u);
  await trpg.changeBuff("1", "2", "3", "4", buff.id, "edit", { ...input, note: "修改", everyRounds: 3 });
  await trpg.changeBuff("1", "2", "3", "4", buff.id, "reveal");
  assert.equal((await trpg.getSession("1", "2"))!.players[0]!.buffs![0]!.hidden, false);
  await trpg.changeBuff("1", "2", "4", "4", buff.id, "remove");
  assert.equal((await trpg.getSession("1", "2"))!.players[0]!.buffs!.length, 0);
});
