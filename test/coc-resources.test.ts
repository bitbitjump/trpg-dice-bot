import assert from "node:assert/strict";
import test from "node:test";
import { applyHpDamage, applyMpSpend } from "../src/coc/resources.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { TrpgService } from "../src/trpg/service.ts";
import { CryptoRandomSource, SequenceRandomSource } from "../src/rng.ts";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { FeatureInteractions } from "../src/discord/feature-interactions.ts";
import { ResourceInteractions } from "../src/discord/resource-interactions.ts";

test("治療表單只問缺少的數值", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const session = await trpg.startSession("1", "2", "3", ["4"]);
  const resources = new ResourceInteractions("fake", "bot", trpg);
  const slash = { id: "heal", token: "heal", type: 2, guild_id: "1", channel_id: "2", member: { user: { id: "4" } } };
  const requests: any[] = [], original = globalThis.fetch;
  globalThis.fetch = async (_input, options) => { requests.push(JSON.parse(String(options?.body))); return new Response("{}"); };
  try {
    const fields = async (form: Parameters<typeof resources.askHealing>[4]) => {
      await resources.askHealing(slash, "4", "firstaid", session, form);
      const custom_id = requests.at(-1).components[0].components[0].custom_id;
      await resources.handle({ ...slash, id: "button", type: 3, data: { custom_id } });
      return requests.at(-1).data.components.map((row: any) => row.components[0].custom_id);
    };
    assert.deepEqual(await fields({ needsSkill: true, needsHp: false, current: 8, max: 10 }), ["value"]);
    assert.deepEqual(await fields({ skill: 55, needsSkill: true, needsHp: true, current: 8 }), ["max"]);
  } finally { globalThis.fetch = original; }
});

test("共用傷害處理 HP 重傷、瀕死、直接死亡與 MP 超支", () => {
  const player = { userId: "4", hpCurrent: 12, hpMax: 12, mpCurrent: 2, mpMax: 10 };
  const damage = applyMpSpend(player, 10);
  assert.match(damage, /HP 12 → 4/u);
  assert.equal((player as any).hpMajorWound, true);
  assert.equal((player as any).hpConPending, true);
  applyHpDamage(player, 4);
  assert.equal((player as any).hpDying, true);
  const instant = { userId: "4", hpCurrent: 12, hpMax: 12 };
  applyHpDamage(instant, 13);
  assert.equal((instant as any).hpDead, true);
  assert.equal((instant as any).hpDying, false);
});

test("急救與醫學同次成功不重複回血，重新受傷才重開；瀕死先急救", async () => {
  const service = new TrpgService(new MemoryGuildDataStore());
  await service.startSession("1", "2", "3", ["4"]);
  await service.damageHp("1", "2", "4", "4", 3, { current: 10, max: 10 });
  assert.match(await service.treatHp("1", "2", "4", "4", "firstaid", 60, {}, new SequenceRandomSource([20])), /HP 7 → 8/u);
  await assert.rejects(service.treatHp("1", "2", "4", "4", "firstaid", 60), /不能重複回血/u);
  await service.treatHp("1", "2", "4", "4", "medicine", 60, {}, new SequenceRandomSource([20, 2]));
  await assert.rejects(service.treatHp("1", "2", "4", "4", "medicine", 60), /不能重複回血/u);
  await service.damageHp("1", "2", "4", "4", 10);
  await assert.rejects(service.treatHp("1", "2", "4", "4", "medicine", 60), /先成功急救/u);
  assert.match(await service.treatHp("1", "2", "4", "4", "firstaid", 60, {}, new SequenceRandomSource([20])), /瀕死已暫時穩定/u);
  await assert.rejects(service.treatHp("1", "2", "5", "4", "medicine", 60), /只能修改自己的/u);
});

test("遊戲時間 MP 級距、不扣額外 MP、自然 HP 確認後才改；重傷週檢實骰", async () => {
  const service = new TrpgService(new MemoryGuildDataStore());
  await service.startSession("1", "2", "3", ["4"]);
  await service.mutateSession("1", "2", (session) => Object.assign(session.players[0]!, { hpCurrent: 3, hpMax: 12, mpCurrent: 0, mpMax: 20, powValue: 150 }));
  await service.advanceTime("1", "2", "3", 1440);
  let player = (await service.getSession("1", "2"))!.players[0]!;
  assert.equal(player.hpCurrent, 3);
  assert.equal(player.mpCurrent, 20);
  assert.equal(player.pendingRecoveryDays, 1);
  await service.treatHp("1", "2", "4", "4", "recovery");
  await assert.rejects(service.treatHp("1", "2", "4", "4", "recovery"), /尚未經過/u);
  await service.mutateSession("1", "2", (session) => Object.assign(session.players[0]!, { mpCurrent: 25, hpMajorWound: true }));
  await service.advanceTime("1", "2", "3", 6 * 1440);
  player = (await service.getSession("1", "2"))!.players[0]!;
  assert.equal(player.mpCurrent, 25);
  assert.equal(player.pendingRecoveryWeeks, 1);
  assert.match(await service.treatHp("1", "2", "4", "4", "recovery", 60, {}, new SequenceRandomSource([5, 2, 3])), /2d3/u);
  player = (await service.getSession("1", "2"))!.players[0]!;
  assert.equal(player.hpMajorWound, false);
});

test("HP 可超出最大值，回血不會扣掉超出的 HP", async () => {
  const service = new TrpgService(new MemoryGuildDataStore());
  await service.startSession("1", "2", "3", ["4"]);
  await service.initializeResources("1", "2", "4", "4", { hpCurrent: 15, hpMax: 10 });
  assert.match(await service.healHp("1", "2", "4", "4", 3), /HP 15 → 15｜恢復 0/u);
  assert.match(await service.damageHp("1", "2", "4", "4", 11), /HP 15 → 4｜受到 11 點傷害｜重傷/u);
  const player = (await service.getSession("1", "2"))!.players[0]!;
  assert.equal(player.hpDead, undefined);
  assert.match(await service.healHp("1", "2", "4", "4", 20), /HP 4 → 10｜恢復 6/u);
  await assert.rejects(service.initializeResources("1", "2", "4", "4", { mpCurrent: 15, mpMax: 10 }), /目前 MP/u);
});

test("/cc sc 無團務和 DX3 頻道都能擲，已登記的 CoC SAN 才會回寫", async (context) => {
  context.mock.method(CryptoRandomSource.prototype, "integer", () => 90);
  const replies: any[] = [];
  context.mock.method(globalThis, "fetch", async (_input, init) => {
    if (init?.method === "PATCH") replies.push(JSON.parse(String(init.body)));
    return Response.json({ id: "result-message" });
  });
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const features = new FeatureInteractions("fake", "bot", trpg, {} as never);
  const handlers = new DiscordHandlers("fake", "bot", {} as never, trpg, {} as never, features);
  const check = (channel: string) => handlers.dispatch("INTERACTION_CREATE", {
    id: channel, token: channel, type: 2, guild_id: "1", channel_id: channel, member: { user: { id: "4" } },
    data: { name: "cc", options: [{ name: "sc", type: 1, options: [
      { name: "san", type: 4, value: 55 }, { name: "loss", type: 3, value: "0/5" },
    ] }] },
  });
  await trpg.startSession("1", "20", "3", ["4"], "dx3");
  await trpg.startSession("1", "30", "3", ["4"], "coc");
  await trpg.initializeResources("1", "30", "4", "4", { sanCurrent: 55 });
  for (const channel of ["10", "20", "30"]) {
    await check(channel);
    assert.match(replies.at(-1).content, /SAN：55 − 5 = 50/u);
    assert.equal(replies.at(-1).components[0].components[0].label, "症狀");
  }
  assert.equal(await trpg.getSession("1", "10"), undefined);
  assert.equal((await trpg.getSession("1", "20"))?.players[0]?.sanCurrent, undefined);
  assert.equal((await trpg.getSession("1", "30"))?.players[0]?.sanCurrent, 50);
});

test("SAN 一次性檢定不暗中建立資料；有日基準才判斷 1/5 且只提示一次", async () => {
  const service = new TrpgService(new MemoryGuildDataStore());
  await service.startSession("1", "2", "3", ["4"]);
  assert.equal(await service.applySanResult("1", "2", "4", 50, 44, 6), undefined);
  assert.equal((await service.getSession("1", "2"))!.players[0]!.sanCurrent, undefined);
  await service.mutateSession("1", "2", (session) => Object.assign(session.players[0]!, { sanCurrent: 50, dayStartSan: 50, daySanLoss: 0 }));
  assert.equal(await service.applySanResult("1", "2", "4", 50, 44, 6), undefined);
  assert.match((await service.applySanResult("1", "2", "4", 44, 40, 4))!, /本日不定性瘋狂/u);
  assert.equal(await service.applySanResult("1", "2", "4", 40, 38, 2), undefined);
  await assert.rejects(service.applySanResult("1", "2", "4", 50, 40, 10), /不一致/u);
});
test("資源只從玩家明確初始化、不可覆寫已知值；額外 MP 不被恢復扣掉", async () => {
  const service = new TrpgService(new MemoryGuildDataStore()); await service.startSession("1", "2", "3", ["4"]);
  await service.initializeResources("1", "2", "4", "4", { hpCurrent: 10, hpMax: 12, mpCurrent: 8, mpMax: 10, sanCurrent: 60, luckCurrent: 40 });
  await assert.rejects(service.initializeResources("1", "2", "4", "4", { hpCurrent: 12, hpMax: 12 }), /不能|不重設/u);
  assert.equal((await service.getSession("1", "2"))!.players[0]!.dayStartSan, undefined);
  await service.initializeResources("1", "2", "4", "4", { dayStartSan: 60 });
  await service.mutateSession("1", "2", (session) => { session.players[0]!.mpCurrent = 15; });
  await service.restoreMp("1", "2", "4", "4", 2);
  assert.equal((await service.getSession("1", "2"))!.players[0]!.mpCurrent, 15);
});
