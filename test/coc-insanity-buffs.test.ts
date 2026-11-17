import assert from "node:assert/strict";
import test from "node:test";
import { rollInsanity } from "../src/coc/insanity.ts";
import { runSanCheck } from "../src/coc/checks.ts";
import { CocScenes } from "../src/coc/scenes.ts";
import { BuffInteractions } from "../src/discord/buff-interactions.ts";
import { CryptoRandomSource, SequenceRandomSource } from "../src/rng.ts";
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

test("手動效果以原資源規則回寫，頻率 0 不隨戰鬥輪次結算", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const session = await trpg.startSession("1", "2", "3", ["4", "5"]);
  await trpg.initializeResources("1", "2", "4", "4", { hpCurrent: 10, hpMax: 12 });
  const buff = await trpg.addBuff("1", "2", "4", "4", { expression: "-1d4", resource: "HP", note: "毒發", everyRounds: 0, hidden: false });
  await assert.rejects(trpg.applyBuff("1", "2", "5", "4", buff.id, session.sessionId), /自己的狀態/u);
  await assert.rejects(trpg.applyBuff("1", "2", "4", "4", buff.id, "old"), /團務已變更/u);
  const rolled = await trpg.applyBuff("1", "2", "4", "4", buff.id, session.sessionId, new SequenceRandomSource([3]));
  assert.match(rolled.change, /HP 10 → 7/u);
  assert.equal((await trpg.getSession("1", "2"))?.combat, undefined);
  const scenes = new CocScenes(trpg, new SequenceRandomSource([]));
  await scenes.open("1", "2", "3", "combat");
  await scenes.setCombatParticipation("1", "2", "4", true);
  await scenes.configureCombat("1", "2", "4", "4", 65, undefined, false, { current: 7, max: 12 });
  await scenes.ready("1", "2", "4", "4", true);
  await scenes.startCombat("1", "2", "3");
  const round = await scenes.nextRound("1", "2", "3", "combat");
  assert.doesNotMatch(round.text, /毒發|未套用/u);
  assert.equal((await trpg.getSession("1", "2"))?.players[0]?.hpCurrent, 7);
});

test("未開團的 /cc buff 可手填 HP 試算，已建角色手動套用會原地更新", async (context) => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const buffs = new BuffInteractions("bot", trpg);
  const requests: any[] = [];
  context.mock.method(CryptoRandomSource.prototype, "integer", () => 3);
  context.mock.method(globalThis, "fetch", async (_input, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return Response.json({ id: "message" });
  });
  const slash = { id: "open", token: "open", type: 2, guild_id: "1", channel_id: "2", member: { user: { id: "4" } } };
  const click = async (custom_id: string, values?: string[]) => buffs.handle({
    ...slash, id: "click", token: "click", type: 3, data: { custom_id, values }, message: { id: "message", content: "" },
  });
  const applyButton = () => requests.at(-1).components[0].components.find((item: any) => item.label === "套用一次").custom_id;
  await buffs.open(slash, false);
  assert.match(requests.at(-1).content, /效果試算/u);
  await click(applyButton());
  const modal = requests.at(-1).data;
  await buffs.handle({
    ...slash, id: "submit", token: "submit", type: 5, message: { id: "message", content: "" },
    data: { custom_id: modal.custom_id, components: [
      { components: [{ custom_id: "expression", value: "-1d4" }] },
      { component: { custom_id: "resource", values: ["HP"] } },
      { components: [{ custom_id: "baseline", value: "10/12" }] },
    ] },
  });
  assert.match(requests.at(-1).content, /HP 10 → 7/u);
  assert.equal(await trpg.getSession("1", "2"), undefined);
  await click(applyButton());
  assert.equal(requests.at(-1).data.components.find((row: any) => row.components?.[0].custom_id === "baseline").components[0].value, "7/12");

  const session = await trpg.startSession("1", "2", "3", ["4"]);
  await trpg.initializeResources("1", "2", "4", "4", { hpCurrent: 10, hpMax: 12 });
  const poison = await trpg.addBuff("1", "2", "4", "4", { expression: "-1d4", resource: "HP", note: "中毒", everyRounds: 0, hidden: false });
  await buffs.open(slash, false);
  const select = requests.at(-1).components[0].components[0].custom_id;
  await click(select, [poison.id]);
  const apply = applyButton();
  await click(apply);
  assert.match(requests.at(-1).content, /HP 10 → 7/u);
  await click(apply);
  const current = await trpg.getSession("1", "2");
  assert.equal(current?.sessionId, session.sessionId);
  assert.equal(current?.players[0]?.hpCurrent, 7);
  assert.equal(current?.combat, undefined);
});
