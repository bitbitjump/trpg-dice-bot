import assert from "node:assert/strict";
import test from "node:test";
import { Dx3CombatInteractions } from "../src/dx3/combat-interactions.ts";
import { Dx3CombatService, currentActor } from "../src/dx3/combat.ts";
import { Dx3SessionService } from "../src/dx3/session.ts";
import type { FeatureInteraction } from "../src/discord/feature-interactions.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { TrpgService } from "../src/trpg/service.ts";

test("DX3 戰鬥準備、行動值排序、待機與下一回合不套用 CoC 狀態", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const combat = new Dx3CombatService(trpg);
  await trpg.startSession("100", "201", "300", ["400"]);
  await assert.rejects(() => combat.open("100", "201", "300"), /不是 DX3/u);

  await trpg.startSession("100", "200", "300", ["400", "500"], "dx3");
  await combat.open("100", "200", "300");
  await combat.join("100", "200", "400", true);
  await combat.join("100", "200", "500", true);
  await combat.configurePlayer("100", "200", "400", "400", { hpCurrent: 25, hpMax: 25, actionValue: 10 });
  await combat.configurePlayer("100", "200", "500", "500", { hpCurrent: 20, hpMax: 20, actionValue: 5 });
  await combat.ready("100", "200", "400", true);
  await combat.ready("100", "200", "500", true);
  const enemy = await combat.addEnemy("100", "200", "300", { name: "False Heart", hpCurrent: 30, hpMax: 30, actionValue: 8 });
  await combat.start("100", "200", "300");

  let state = (await combat.getSession("100", "200"))!.dx3!.combat!;
  assert.deepEqual(state.order, ["400", enemy, "500"]);
  assert.equal(currentActor(state).id, "400");
  await combat.finishTurn("100", "200", "400");
  await combat.wait("100", "200", "300");
  state = (await combat.getSession("100", "200"))!.dx3!.combat!;
  assert.deepEqual(state.order, ["400", "500", enemy]);
  assert.equal(currentActor(state).id, "500");
  await combat.finishTurn("100", "200", "500");
  await combat.finishTurn("100", "200", "300");
  await new Dx3SessionService(trpg).updatePlayer("100", "200", "500", "500", { actionValue: 12 });
  assert.equal(await combat.nextRound("100", "200", "300"), 2);
  state = (await combat.getSession("100", "200"))!.dx3!.combat!;
  assert.deepEqual(state.order, ["500", "400", enemy]);
  assert.equal(state.actors.every((actor) => !actor.done && !actor.waiting), true);
});

test("DX3 戰鬥 HP 與團務角色共用，結束只移除戰鬥", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const combat = new Dx3CombatService(trpg);
  await trpg.startSession("100", "200", "300", ["400"], "dx3");
  await combat.open("100", "200", "300");
  await combat.join("100", "200", "400", true);
  await combat.configurePlayer("100", "200", "400", "400", { hpCurrent: 25, hpMax: 25, actionValue: 7 });
  await combat.adjustHp("100", "200", "400", "400", -8);
  assert.equal((await combat.getSession("100", "200"))!.dx3!.players[0]!.hpCurrent, 17);
  await combat.end("100", "200", "300");
  const session = (await combat.getSession("100", "200"))!;
  assert.equal(session.dx3!.combat, undefined);
  assert.deepEqual([session.dx3!.players[0]!.hpCurrent, session.dx3!.players[0]!.actionValue], [17, 7]);
});

test("DX3 獨立戰鬥可由主持人升級為同系統團務，其他頻道互不影響", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const combat = new Dx3CombatService(trpg);
  const first = await combat.open("100", "200", "300");
  await combat.open("100", "250", "350");
  await combat.join("100", "200", "400", true);
  await combat.configurePlayer("100", "200", "400", "400", { hpCurrent: 20, hpMax: 25, actionValue: 8 });
  await assert.rejects(() => trpg.startSession("100", "200", "300", [], "coc"), /相同的系統/u);
  await assert.rejects(() => trpg.startSession("100", "200", "999", [], "dx3"), /主持|KP/u);
  const promoted = await trpg.startSession("100", "200", "300", ["401"], "dx3");
  assert.equal(promoted.combatOnly, undefined);
  assert.deepEqual(promoted.playerUserIds, ["400", "401"]);
  assert.equal(promoted.dx3?.combat?.id, first.id);
  assert.equal(promoted.dx3?.players[0]?.hpCurrent, 20);
  assert.equal((await trpg.getSession("100", "250"))?.combatOnly, true);
});

test("DX3 戰鬥 Modal 預填後以 type 6 更新同一面板，重複指令重用面板", async () => {
  const calls: Array<{ url: string; method: string; body: any }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ url, method: init.method ?? "GET", body });
    if (url.endsWith("/channels/200/messages") && init.method === "POST") {
      return new Response(JSON.stringify({ id: "panel-1" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const trpg = new TrpgService(new MemoryGuildDataStore());
    const controller = new Dx3CombatInteractions("token", "app", trpg);
    await controller.open(interaction("open", 2, "300"));
    let panel = calls.find((call) => call.method === "POST" && call.url.endsWith("/channels/200/messages"))!.body;
    assert.match(panel.embeds[0].description, /獨立戰鬥/u);
    const joinId = componentId(panel.components, "加入戰鬥");
    await controller.handle(interaction("join", 3, "400", { custom_id: joinId }));
    assert.equal(calls.at(-2)!.body.type, 6);
    panel = calls.at(-1)!.body;
    const configId = componentId(panel.components, "設定我的資料");
    await controller.handle(interaction("config", 3, "400", { custom_id: configId }));
    const modal = calls.at(-1)!.body;
    assert.equal(modal.type, 9);
    assert.deepEqual(modal.data.components.map((row: any) => row.components[0].value), ["", "", ""]);
    await controller.handle(interaction("submit", 5, "400", {
      custom_id: modal.data.custom_id,
      components: modalValues({ hp: "20", hpmax: "25", action: "9" }),
    }));
    assert.equal(calls.at(-2)!.body.type, 6);
    assert.equal(calls.at(-1)!.method, "PATCH");
    assert.match(calls.at(-1)!.body.embeds[0].description, /行動 9｜HP 20\/25/u);

    const publicPatchesBefore = calls.filter((call) => call.url.includes("/channels/200/messages/panel-1") && call.method === "PATCH").length;
    await controller.open(interaction("view", 2, "400"));
    assert.equal(calls.filter((call) => call.url.includes("/channels/200/messages/panel-1") && call.method === "PATCH").length, publicPatchesBefore + 1);
    assert.match(calls.at(-1)!.body.content, /前往面板/u);
    assert.equal(calls.filter((call) => call.method === "POST" && call.url.endsWith("/channels/200/messages")).length, 1);
    assert.equal((await trpg.getSession("100", "200"))?.combatOnly, true);
    await controller.open(interaction("end", 2, "300"), "end");
    assert.equal(await trpg.getSession("100", "200"), undefined);
    const closed = calls.findLast((call) => call.url.endsWith("/channels/200/messages/panel-1"))!.body;
    assert.match(closed.embeds[0].title, /戰鬥已結束/u);
    assert.deepEqual(closed.components, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function interaction(id: string, type: number, actor: string, data: FeatureInteraction["data"] = {}): FeatureInteraction {
  return { id, token: `token-${id}`, type, guild_id: "100", channel_id: "200", member: { user: { id: actor } }, data };
}

function componentId(rows: any[], label: string): string {
  for (const row of rows) for (const component of row.components ?? []) if (component.label === label) return component.custom_id;
  throw new Error(`找不到按鈕 ${label}`);
}

function modalValues(values: Record<string, string>): any[] {
  return Object.entries(values).map(([custom_id, value]) => ({ type: 1, components: [{ type: 4, custom_id, value }] }));
}
