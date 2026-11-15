import assert from "node:assert/strict";
import test from "node:test";
import { Dx3SessionInteractions } from "../src/dx3/session-interactions.ts";
import { Dx3SessionService, rollDx3Damage } from "../src/dx3/session.ts";
import type { FeatureInteraction } from "../src/discord/feature-interactions.ts";
import { SequenceRandomSource } from "../src/rng.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { TrpgService } from "../src/trpg/service.ts";

test("DX3 團務沿用 guild/scope 儲存並與 CoC 資源隔離", async () => {
  const store = new MemoryGuildDataStore();
  const trpg = new TrpgService(store);
  const dx3 = new Dx3SessionService(trpg);
  await trpg.startSession("100", "200", "300", ["400", "500"], "dx3");
  await dx3.updatePlayer("100", "200", "400", "400", { characterName: "Red", hpCurrent: 25, hpMax: 25, encroachment: 34 });
  assert.deepEqual(await dx3.getPlayer("100", "200", "400"), {
    userId: "400", characterName: "Red", hpCurrent: 25, hpMax: 25, encroachment: 34, combos: [], lois: [],
  });
  await assert.rejects(() => dx3.updatePlayer("100", "200", "500", "400", { encroachment: 40 }), /只能修改自己的狀態/u);
  await assert.rejects(() => trpg.formatStatus("100", "200"), /目前團務是 DX3/u);
  assert.equal(await trpg.recordCocCheck("100", "200", { userId: "400", targetValue: 60, roll: 20, level: "成功", source: "manual", growthEligible: false }), false);
  assert.equal((await store.read("100")).sessions[0]!.system, "dx3");
});

test("登場與 Combo 使用會顯示並累加侵蝕率", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const dx3 = new Dx3SessionService(trpg);
  await trpg.startSession("100", "200", "300", ["400"], "dx3");
  await dx3.updatePlayer("100", "200", "400", "400", { encroachment: 30 });
  assert.deepEqual(await dx3.enterScene("100", "200", "400", new SequenceRandomSource([7])), {
    value: 7, oldEncroachment: 30, newEncroachment: 37,
  });
  const combo = await dx3.saveCombo("100", "200", "400", {
    name: "黑之鐵鎚", dice: 2, critical: 8, modifier: 4, target: 12, encroachmentCost: 3, attackPower: 8,
  });
  const used = await dx3.useCombo("100", "200", "400", combo.id, new SequenceRandomSource([8, 3, 5]));
  assert.equal(used.result.achieved, 19);
  assert.equal(used.oldEncroachment, 37);
  assert.equal(used.newEncroachment, 40);
  assert.equal((await dx3.getPlayer("100", "200", "400")).sceneEntries, 1);
});

test("Lois/Titus/昇華與 Backtrack 保留規則狀態", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const dx3 = new Dx3SessionService(trpg);
  await trpg.startSession("100", "200", "300", ["400"], "dx3");
  await dx3.updatePlayer("100", "200", "400", "400", { encroachment: 120 });
  const a = await dx3.addLois("100", "200", "400", { name: "父親", relation: "初期" });
  await dx3.addLois("100", "200", "400", { name: "學姐", positive: "憧憬", dominant: "positive" });
  await dx3.changeLois("100", "200", "400", a.id, "titus");
  const first = await dx3.backtrack("100", "200", "400", "normal", new SequenceRandomSource([10]));
  assert.equal(first.dice, 1);
  assert.equal(first.newEncroachment, 110);
  assert.equal(first.returned, false);
  const additional = await dx3.backtrack("100", "200", "400", "additional", new SequenceRandomSource([10]));
  assert.equal(additional.newEncroachment, 100);
  await assert.rejects(() => dx3.backtrack("100", "200", "400", "additional", new SequenceRandomSource([10])), /不能進行追加振/u);
  await dx3.changeLois("100", "200", "400", a.id, "sublimate", "判定骰 +10");
  assert.equal((await dx3.getPlayer("100", "200", "400")).lois.find((item) => item.id === a.id)?.status, "sublimated");
});

test("DX3 傷害依達成值向下取整再加一顆，列出每顆骰", () => {
  assert.deepEqual(rollDx3Damage(29, 8, new SequenceRandomSource([4, 6, 10])), {
    dice: 3, values: [4, 6, 10], attackPower: 8, total: 28,
  });
});

test("DX3 備份與分流只帶入指定玩家的系統狀態", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const dx3 = new Dx3SessionService(trpg);
  await trpg.startSession("100", "200", "300", ["400", "500"], "dx3");
  await dx3.updatePlayer("100", "200", "400", "400", { characterName: "Red", encroachment: 45 });
  await dx3.updatePlayer("100", "200", "500", "500", { characterName: "Blue", encroachment: 60 });
  const backup = await trpg.createBackup("100", "200");
  assert.equal((backup.data as any).system_data.dx3.players.length, 2);
  await trpg.createThreadSnapshot("100", "200", "201", "300", ["400"]);
  const branch = await trpg.getSession("100", "201");
  assert.deepEqual(branch?.dx3?.players.map((player) => player.characterName), ["Red"]);
});

test("DX3 角色狀態 Modal 預填現值並以 type 6 編輯原面板", async () => {
  const calls: Array<{ url: string; method: string; body: any }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: String(input), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const trpg = new TrpgService(new MemoryGuildDataStore());
    await trpg.startSession("100", "200", "300", ["400"], "dx3");
    const service = new Dx3SessionService(trpg);
    await service.updatePlayer("100", "200", "400", "400", { characterName: "Red", hpCurrent: 25, hpMax: 25, encroachment: 34 });
    const controller = new Dx3SessionInteractions("token", "app", trpg);
    const base = { guild_id: "100", channel_id: "200", member: { user: { id: "400" } } };
    await controller.openPersonal(interaction("open", 2, base), "status");
    const opened = calls.at(-1)!.body;
    const editId = componentId(opened.components, "編輯狀態");
    await controller.handle(interaction("edit", 3, { ...base, data: { custom_id: editId } }));
    const modal = calls.at(-1)!.body;
    assert.equal(modal.type, 9);
    assert.deepEqual(modal.data.components.map((row: any) => row.components[0].value), ["Red", "25", "25", "", "34"]);
    await controller.handle(interaction("submit", 5, { ...base, data: { custom_id: modal.data.custom_id, components: modalValues({ name: "Red", hp: "20", hpmax: "25", encroachment: "40" }) } }));
    assert.equal(calls.at(-2)!.body.type, 6);
    assert.equal(calls.at(-1)!.method, "PATCH");
    assert.match(calls.at(-1)!.url, /\/webhooks\/app\/token-submit\/messages\/@original$/u);
    assert.match(calls.at(-1)!.body.content, /HP 20\/25｜行動值 —｜侵蝕率 40%/u);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function interaction(id: string, type: number, extra: Partial<FeatureInteraction>): FeatureInteraction { return { id, token: `token-${id}`, type, ...extra }; }
function componentId(rows: any[], label: string): string { for (const row of rows) for (const component of row.components ?? []) if (component.label === label) return component.custom_id; throw new Error(`找不到按鈕 ${label}`); }
function modalValues(values: Record<string, string>): any[] { return Object.entries(values).map(([custom_id, value]) => ({ type: 1, components: [{ type: 4, custom_id, value }] })); }
