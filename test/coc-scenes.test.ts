import assert from "node:assert/strict";
import test from "node:test";
import { CocScenes, percentile } from "../src/coc/scenes.ts";
import { TrpgService } from "../src/trpg/service.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { SequenceRandomSource } from "../src/rng.ts";
import { SceneInteractions } from "../src/discord/scene-interactions.ts";
import { CocHelpIndex } from "../src/coc/help.ts";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { CryptoRandomSource } from "../src/rng.ts";

const help = await CocHelpIndex.load();

async function setup(sequence: number[] = []) {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  await trpg.startSession("1", "2", "3", ["4", "5"]);
  await trpg.mutateSession("1", "2", (session) => { for (const player of session.players) Object.assign(player, { hpCurrent: 12, hpMax: 12, mpCurrent: 10, mpMax: 10 }); });
  return { trpg, scenes: new CocScenes(trpg, new SequenceRandomSource(sequence)) };
}
async function prepared(scenes: CocScenes, trpg: TrpgService, type: "melee" | "firearm" = "melee") {
  await scenes.open("1", "2", "3", "combat");
  await scenes.setCombatParticipation("1", "2", "4", true);
  await scenes.setCombatParticipation("1", "2", "5", true);
  await scenes.configureCombat("1", "2", "4", "4", 80, undefined, false, { current: 12, max: 12 });
  await scenes.configureCombat("1", "2", "5", "5", 60, undefined, false, { current: 12, max: 12 });
  await scenes.addWeapon("1", "2", "4", "4", { name: "武器", skillName: "格鬥", skillValue: 60, damage: "1d4", type, prepared: false });
  const id = (await trpg.getSession("1", "2"))!.combat!.actors![0]!.weapons[0]!.id;
  await scenes.setWeaponSlot("1", "2", "4", "4", 0, id);
  await scenes.ready("1", "2", "4", "4", true); await scenes.ready("1", "2", "5", "5", true);
  await scenes.startCombat("1", "2", "3");
}

test("戰鬥技能及急救只更新原卡片，讀操作者技能、不切回合、不消耗攻擊次數", async (context) => {
  const { scenes, trpg } = await setup(); await prepared(scenes, trpg);
  await trpg.damageHp("1", "2", "5", "5", 2);
  await trpg.mutateSession("1", "2", (s) => { s.combat!.panel = { channelId: "2", messageId: "battle" }; });
  const before = (await trpg.getSession("1", "2"))!, sceneId = before.combat!.id;
  const body: any[] = [];
  context.mock.method(CryptoRandomSource.prototype, "integer", () => 20);
  context.mock.method(globalThis, "fetch", async (input, init) => {
    if (init?.body) body.push({ url: String(input), method: init.method, ...JSON.parse(String(init.body)) });
    return Response.json({ id: "battle" });
  });
  const controller = new SceneInteractions("fake", "bot", trpg, help);
  const panel = (controller as any).publicPanel((controller as any).base("1", "2", before, "combat"), before);
  assert.ok(panel.components.flatMap((row: any) => row.components).some((b: any) => b.label === "技能／治療"));
  const binding = { spreadsheetId: "one", character: { name: "小雨", summary: {}, values: ["催眠", "急救"].map((name) => ({ name, kind: "skill", aliases: [], value: 60 })) } };
  const handlers = new DiscordHandlers("fake", "bot", {} as never, trpg, help, { handle: async () => false } as never,
    undefined, undefined, undefined, { get: async () => binding } as never);
  const base = { token: "fake", type: 3, guild_id: "1", channel_id: "2", member: { user: { id: "4" } }, message: { id: "battle" } };
  await handlers.dispatch("INTERACTION_CREATE", { ...base, id: "open", data: { custom_id: `cocutility:open:${sceneId}` } });
  assert.equal(body.at(-1).type, 9);
  assert.ok(body.at(-1).data.components.every((row: any) => row.type === 18));
  for (const skill of ["催眠", "急救"]) await handlers.dispatch("INTERACTION_CREATE", { ...base, id: skill, type: 5,
    data: { custom_id: `cocutility:submit:${sceneId}`, components: [
      { component: { custom_id: "skill", value: skill } }, { component: { custom_id: "value", value: "" } }, { component: { custom_id: "target", value: "5" } },
    ] } });
  const after = (await trpg.getSession("1", "2"))!;
  assert.equal(after.players[1]!.hpCurrent, 11);
  assert.equal(after.combat!.round, before.combat!.round);
  assert.deepEqual(after.combat!.actors, before.combat!.actors);
  assert.match(after.combat!.lastResult!, /急救使用 60/u);
  assert.equal(body.filter((b) => b.method === "POST" && /\/channels\/2\/messages$/u.test(b.url)).length, 0);
  assert.ok(body.filter((b) => b.method === "PATCH").every((b) => /\/channels\/2\/messages\/battle$/u.test(b.url)));
  const lastResult = after.combat!.lastResult;
  await handlers.dispatch("INTERACTION_CREATE", { ...base, id: "bad-patient", type: 5,
    data: { custom_id: `cocutility:submit:${sceneId}`, components: [
      { component: { custom_id: "skill", value: "急救" } }, { component: { custom_id: "target", value: "不存在的玩家" } },
    ] } });
  assert.equal(body.at(-1).flags, 64, "輸入錯誤僅操作者可見");
  assert.equal((await trpg.getSession("1", "2"))!.combat!.lastResult, lastResult);
  await assert.rejects(trpg.damageHp("1", "2", "4", "5", 1), /只能/u);
});

test("獎懲骰共用個位、00 為 100，公開全部候選", () => {
  const check = percentile(60, 2, new SequenceRandomSource([0, 0, 8, 2]));
  assert.equal(check.result.roll, 20); assert.match(check.text, /候選\[100,80,20\]/u);
  assert.equal(percentile(60, -1, new SequenceRandomSource([0, 0, 2])).result.roll, 100);
});

test("開團可自行報名，戰鬥只等待選擇參戰的玩家", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const session = await trpg.startSession("1", "2", "3", []);
  const controller = new SceneInteractions("fake", "bot", trpg, help);
  const [signup, withdraw] = (controller.sessionSignupPanel(session).components as any[])[0].components;
  assert.equal(withdraw.label, "退出團務");
  const original = globalThis.fetch;
  let response: any;
  globalThis.fetch = async (_url, options) => {
    response = JSON.parse(String(options?.body));
    return new Response("{}");
  };
  const click = (id: string, actor: string, custom_id: string) => controller.handle({
    id, token: id, type: 3, guild_id: "1", channel_id: "2", member: { user: { id: actor } },
    message: { id: "100", content: "" }, data: { custom_id },
  });
  try {
    await click("join1", "4", signup.custom_id);
    await click("repeat", "4", signup.custom_id);
    await click("join2", "5", signup.custom_id);
    assert.match(response.content, /玩家（2）/u);
    await trpg.initializeResources("1", "2", "5", "5", { hpCurrent: 9, hpMax: 12 });
    await click("withdraw", "5", withdraw.custom_id);
    assert.match(response.content, /玩家（1）/u);
    await click("rejoin", "5", signup.custom_id);
    assert.equal((await trpg.getSession("1", "2"))!.players.find((player) => player.userId === "5")?.hpCurrent, 9);
    const scenes = new CocScenes(trpg);
    await scenes.open("1", "2", "3", "combat");
    const live = (await trpg.getSession("1", "2"))!;
    assert.deepEqual(live.combat!.actors, []);
    const action = (controller as any).base("1", "2", live, "combat");
    const [join, leave] = (controller as any).publicPanel(action, live).components[0].components;
    await click("outside", "6", join.custom_id);
    assert.match(response.content, /先按「加入團務」/u);
    await click("fight4", "4", join.custom_id);
    await click("fight5", "5", join.custom_id);
    await assert.rejects(scenes.configureCombat("1", "2", "4", "4", 80), /目前／最大 HP/u);
    await assert.rejects(scenes.configureCombat("1", "2", "4", "4", 80, undefined, false, { current: 10, max: 0 }), /最大 HP/u);
    assert.equal((await trpg.getSession("1", "2"))!.players[0]!.hpCurrent, undefined);
    await scenes.configureCombat("1", "2", "4", "4", 80, undefined, false, { current: 15, max: 10 });
    await scenes.ready("1", "2", "4", "4", true);
    await assert.rejects(scenes.startCombat("1", "2", "3"), /所有已入列/u);
    await click("leave5", "5", leave.custom_id);
    await scenes.startCombat("1", "2", "3");
    assert.deepEqual((await trpg.getSession("1", "2"))!.players.map((player) => player.hpCurrent), [15, 9]);
    const started = (await trpg.getSession("1", "2"))!;
    assert.deepEqual(started.playerUserIds, ["4", "5"]);
    assert.deepEqual(started.combat!.order, ["4"]);

    await trpg.endSession("1", "2", "3");
    await trpg.startSession("1", "2", "3", []);
    await click("stale", "4", signup.custom_id);
    assert.equal(response.flags, 64);
    assert.match(response.content, /面板已失效/u);
  } finally { globalThis.fetch = original; }
});
test("戰鬥準備鎖定、所有權、DEX 排序、反擊同級攻擊方勝及 HP 串接", async () => {
  const { trpg, scenes } = await setup([40, 35, 4]);
  await scenes.open("1", "2", "3", "combat");
  await assert.rejects(scenes.startCombat("1", "2", "3"), /先讓/u);
  await assert.rejects(scenes.configureCombat("1", "2", "3", "4", 80), /只能操作/u);
  await prepared(scenes, trpg);
  await assert.rejects(scenes.configureCombat("1", "2", "4", "4", 60), /階段/u);
  await scenes.launchAttack("1", "2", "4", "5", 0);
  await assert.rejects(scenes.defend("1", "2", "4", "fight", 60), /只能操作/u);
  const result = await scenes.defend("1", "2", "5", "fight", 60);
  assert.match(result.text, /1D100 = 40/u); assert.match(result.text, /1D100 = 35/u); assert.match(result.text, /HP 12 → 8/u);
  assert.equal((await trpg.getSession("1", "2"))!.players[1]!.hpCurrent, 8);
  await assert.rejects(scenes.defend("1", "2", "5", "fight", 60), /沒有待處理/u);
});
test("閃避同級守方勝，延後只影響本輪，秘密效果只公開資源變更", async () => {
  const { trpg, scenes } = await setup([40, 35, 2, 1]); await prepared(scenes, trpg);
  await scenes.launchAttack("1", "2", "4", "5", 0);
  assert.match((await scenes.defend("1", "2", "5", "dodge", 60)).text, /閃避方勝/u);
  await trpg.addBuff("1", "2", "3", "4", { expression: "-1d4", resource: "HP", note: "不可公開的病因", everyRounds: 1, hidden: true });
  const result = await scenes.nextRound("1", "2", "3", "combat");
  assert.doesNotMatch(result.text, /不可公開|秘密|1d4/iu); assert.match(result.text, /HP 12 → 10/u); assert.match(result.privateText!, /不可公開的病因/u);
  await scenes.combatAction("1", "2", "4", "delay", "5");
  assert.deepEqual((await trpg.getSession("1", "2"))!.combat!.order, ["5", "4"]);
  await scenes.nextRound("1", "2", "3", "combat");
  assert.deepEqual((await trpg.getSession("1", "2"))!.combat!.order, ["4", "5"]);
});
test("Pulp 戰鬥保留選定的規則，快捷攻擊和手動 HP 沿用英雄傷勢", async () => {
  const { trpg, scenes } = await setup([40, 70, 4]);
  await assert.rejects(scenes.open("1", "2", "4", "combat", "pulp"), /KP/u);
  await scenes.open("1", "2", "3", "combat", "pulp");
  await prepared(scenes, trpg);
  await assert.rejects(scenes.open("1", "2", "3", "combat", "coc"), /規則已選定/u);
  await trpg.mutateSession("1", "2", (session) => {
    Object.assign(session.players[1]!, { hpCurrent: 7, hpMax: 8, luckCurrent: 32 });
  });
  await scenes.launchAttack("1", "2", "4", "5", 0);
  const result = await scenes.defend("1", "2", "5", "fight", 60);
  assert.match(result.text, /HP 7 → 3[\s\S]+CON 檢定維持清醒/u);
  const getHero = async () => (await trpg.getSession("1", "2"))!.players[1]!;
  assert.ok(!(await getHero()).hpMajorWound);
  assert.match(await trpg.damageHp("1", "2", "5", "5", 3), /昏迷/u);
  assert.ok(!(await getHero()).hpDying);
  assert.match(await trpg.damageHp("1", "2", "5", "5", 8), /死亡/u);
  await assert.rejects(trpg.avoidPulpDeath("1", "2", "5", "5"), /KP/u);
  assert.match(await trpg.avoidPulpDeath("1", "2", "3", "5", new SequenceRandomSource([3])), /HP 0 → 4/u);
  const hero = await getHero();
  assert.equal(hero.luckCurrent, 0);
  assert.equal(hero.hpDead, false);
  assert.equal(hero.hpUnconscious, false);
  await assert.rejects(trpg.avoidPulpDeath("1", "2", "3", "5"), /已判定死亡/u);
});
test("槍械故障停止後續射擊、不強制彈匣上限、Build 差 3 不骰", async () => {
  const { trpg, scenes } = await setup([97]); await prepared(scenes, trpg, "firearm");
  await assert.rejects(scenes.launchAttack("1", "2", "4", "5", 0), /故障值/u);
  await scenes.launchAttack("1", "2", "4", "5", 0, { fault: 96 });
  const result = await scenes.defend("1", "2", "5", "none", 0); assert.match(result.text, /故障/u);
  assert.equal((await trpg.getSession("1", "2"))!.combat!.actors![0]!.weapons[0]!.shots, 1);
  const other = await setup(); await prepared(other.scenes, other.trpg);
  await other.scenes.launchAttack("1", "2", "4", "5", 0, { maneuver: true, attackerBuild: 0 });
  const maneuver = await other.scenes.defend("1", "2", "5", "dodge", 60, 3);
  assert.match(maneuver.text, /守方 3 − 攻方 0 = 3[\s\S]*沒有擲/u);
});
test("弓箭快捷攻擊公開半 DB，只在本次攻防套用手選傷勢規則", async () => {
  const { trpg, scenes } = await setup([35, 3, 5]);
  await scenes.open("1", "2", "3", "combat");
  await scenes.setCombatParticipation("1", "2", "4", true);
  await scenes.setCombatParticipation("1", "2", "5", true);
  await scenes.configureCombat("1", "2", "4", "4", 80, undefined, false, { current: 12, max: 12 });
  await scenes.configureCombat("1", "2", "5", "5", 60, undefined, false, { current: 12, max: 12 });
  await scenes.addWeapon("1", "2", "4", "4", { name: "弓箭", skillName: "射擊（弓）", skillValue: 60, damage: "1d6+半DB", type: "missile", prepared: false, fault: 97 });
  const combat = (await trpg.getSession("1", "2"))!.combat!;
  await trpg.mutateSession("1", "2", (session) => {
    session.players[0]!.damageBonus = "1d4";
    Object.assign(session.players[1]!, { hpCurrent: 5, hpMax: 6, luckCurrent: 35 });
  });
  await scenes.setWeaponSlot("1", "2", "4", "4", 0, combat.actors![0]!.weapons[0]!.id);
  await scenes.ready("1", "2", "4", "4", true);
  await scenes.ready("1", "2", "5", "5", true);
  await scenes.startCombat("1", "2", "3");
  await scenes.launchAttack("1", "2", "4", "5", 0, { rules: "pulp" });
  await assert.rejects(scenes.defend("1", "2", "5", "fight", 60), /投射／投擲/u);
  const result = await scenes.defend("1", "2", "5", "none", 0);
  assert.match(result.text, /本次傷勢規則：Pulp Cthulhu/u);
  assert.match(result.text, /傷害來源：`1d6\+半DB`｜角色傷害加值（DB） `1d4`/u);
  assert.match(result.text, /半 DB：.*÷ 2 → 1/u);
  assert.match(result.text, /5\[5\]\+\(1\) = 6/u);
  assert.match(result.text, /HP 5 → 0.*死亡/u);
  const live = (await trpg.getSession("1", "2"))!;
  assert.equal(live.combat!.rules, "coc");
  assert.equal(live.players[1]!.hpMajorWound, undefined);
  assert.match(await trpg.avoidPulpDeath("1", "2", "3", "5", new SequenceRandomSource([2])), /HP 0 → 3/u);
});
test("追逐速度只骰一次，實際 AP、障礙失敗骰與下一輪", async () => {
  const { trpg, scenes } = await setup([30, 30, 80, 2, 3]);
  await scenes.open("1", "2", "3", "chase");
  await scenes.configureChase("1", "2", "4", "4", { role: "pursuer", mov: 8, dex: 80, checkValue: 60, vehicle: false });
  await scenes.configureChase("1", "2", "5", "5", { role: "escape", mov: 8, dex: 60, checkValue: 60, vehicle: false });
  await assert.rejects(scenes.configureChase("1", "2", "4", "4", { role: "pursuer", mov: 8, dex: 80, checkValue: 60, vehicle: false }), /不重骰/u);
  await scenes.setLocations("1", "2", "3", ["A", "B", "C", "D"]);
  await scenes.addObstacle("1", "2", "3", { from: 0, name: "籬笆", skill: "攀爬", difficulty: "regular", damage: "1d4" });
  await scenes.startChase("1", "2", "3");
  await assert.rejects(scenes.chaseAction("1", "2", "4", "4", "move"), /障礙/u);
  const result = await scenes.chaseAction("1", "2", "4", "4", "obstacle", { value: 60 });
  assert.match(result.text, /失敗/u); assert.match(result.text, /HP 12 → 10/u); assert.match(result.text, /1D3/u);
  assert.equal((await trpg.getSession("1", "2"))!.chase!.actors![0]!.ap, 0);
  await scenes.nextRound("1", "2", "3", "chase"); assert.equal((await trpg.getSession("1", "2"))!.chase!.actors![0]!.ap, 1);
});
test("場景面板 modal 依 Discord 5 欄格式；他人、過期團務不能改資料", async () => {
  const { trpg, scenes } = await setup(); await scenes.open("1", "2", "3", "combat");
  await scenes.setCombatParticipation("1", "2", "4", true);
  const controller = new SceneInteractions("fake", "bot", trpg, help);
  const session = (await trpg.getSession("1", "2"))!;
  const base = (controller as any).base("1", "2", session, "combat");
  const panel = (controller as any).personalPanel({ ...base, target: "4", owner: "4" }, session);
  assert.equal(panel.components.length, 5);
  for (const row of panel.components) assert.ok(row.components.length <= 5);
  const button = panel.components[0].components[0];
  const calls: any[] = [], original = globalThis.fetch;
  globalThis.fetch = async (_url, options) => { calls.push(JSON.parse(String(options?.body))); return new Response("{}", { status: 200 }); };
  try {
    await controller.handle({ id: "x", token: "x", type: 3, guild_id: "1", channel_id: "2", member: { user: { id: "5" } }, data: { custom_id: button.custom_id } });
    assert.equal(calls.at(-1).type, 4); assert.match(calls.at(-1).data.content, /不是你的/u);
    await controller.handle({ id: "y", token: "x", type: 3, guild_id: "1", channel_id: "2", member: { user: { id: "4" } }, data: { custom_id: button.custom_id } });
    const modal = calls.at(-1); assert.equal(modal.type, 9); assert.ok(modal.data.components.length <= 5); assert.ok(modal.data.components.every((label: any) => label.type === 18)); assert.equal(modal.data.components[0].component.type, 4);
    await trpg.endSession("1", "2", "3"); await trpg.startSession("1", "2", "3", ["4", "5"]);
    await controller.handle({ id: "z", token: "x", type: 5, guild_id: "1", channel_id: "2", member: { user: { id: "4" } }, data: { custom_id: modal.data.custom_id, components: [{ components: [{ custom_id: "dex", value: "80" }] }] } });
    assert.match(calls.at(-1).content, /團務已結束或變更/u);
    assert.equal((await trpg.getSession("1", "2"))!.players[0]!.dexValue, undefined);
  } finally { globalThis.fetch = original; }
});
test("NPC 可先不填數值，KP 首次補資料，已知 HP 不能靠初始化洗掉傷害", async () => {
  const { trpg, scenes } = await setup(); await scenes.open("1", "2", "3", "combat");
  const id = await scenes.addNpc("1", "2", "3", { name: "食屍鬼" });
  let npc = (await trpg.getSession("1", "2"))!.npcs![0]!;
  assert.equal(npc.hpCurrent, undefined); assert.equal(npc.dex, undefined);
  await assert.rejects(scenes.updateNpc("1", "2", "4", id, { hpCurrent: 10, hpMax: 10 }), /只有/u);
  await scenes.updateNpc("1", "2", "3", id, { hpCurrent: 15, hpMax: 10, build: 1, dex: 60 });
  npc = (await trpg.getSession("1", "2"))!.npcs![0]!; assert.equal(npc.hpCurrent, 15); assert.equal(npc.hpMax, 10); assert.equal(npc.buildValue, 1);
  await assert.rejects(scenes.updateNpc("1", "2", "3", id, { hpCurrent: 10, hpMax: 10 }), /不.*重設/u);
});
test("他人準備不使自己的武器欄失效，同一準備按鈕不能重複寫入", async () => {
  const { trpg, scenes } = await setup(); await scenes.open("1", "2", "3", "combat");
  await scenes.setCombatParticipation("1", "2", "4", true);
  await scenes.setCombatParticipation("1", "2", "5", true);
  const controller = new SceneInteractions("fake", "bot", trpg, help), session = (await trpg.getSession("1", "2"))!;
  const base = (controller as any).base("1", "2", session, "combat");
  const panel = (controller as any).personalPanel({ ...base, target: "4", owner: "4" }, session);
  const slot = panel.components[1].components[0].custom_id;
  await scenes.configureCombat("1", "2", "5", "5", 60, undefined, false, { current: 12, max: 12 });
  await scenes.ready("1", "2", "5", "5", true);
  const calls: any[] = [], original = globalThis.fetch;
  globalThis.fetch = async (_url, options) => { calls.push(JSON.parse(String(options?.body))); return new Response("{}", { status: 200 }); };
  const click = { id: "s", token: "t", type: 3, guild_id: "1", channel_id: "2", member: { user: { id: "4" } }, data: { custom_id: slot, values: ["none"] } };
  try {
    await controller.handle(click);
    assert.match(calls.at(-1).content, /個人準備/u);
    await controller.handle({ ...click, id: "s2" });
    assert.match(calls.at(-1).data.content, /過期|不是你的/u);
  } finally { globalThis.fetch = original; }
});

test("武器範本顯示可編輯預填值，保存使用者改寫的武器欄位", async () => {
  const { trpg, scenes } = await setup(); await scenes.open("1", "2", "3", "combat");
  await scenes.setCombatParticipation("1", "2", "4", true);
  const controller = new SceneInteractions("fake", "bot", trpg, help);
  const session = (await trpg.getSession("1", "2"))!;
  const base = (controller as any).base("1", "2", session, "combat");
  const panel = (controller as any).personalPanel({ ...base, target: "4", owner: "4" }, session);
  const calls: any[] = [], original = globalThis.fetch;
  globalThis.fetch = async (_url, options) => { calls.push(JSON.parse(String(options?.body))); return new Response("{}", { status: 200 }); };
  const interaction = { id: "weapon", token: "test", type: 3, guild_id: "1", channel_id: "2", member: { user: { id: "4" } }, message: { id: "personal", content: panel.content } };
  try {
    await controller.handle({ ...interaction, data: { custom_id: panel.components[0].components[1].custom_id } });
    const menu = calls.at(-1).components[0].components[0];
    assert.ok(menu.options.some((option: any) => option.value === "shotgun"));
    await controller.handle({ ...interaction, data: { custom_id: menu.custom_id, values: ["bow"] } });
    const modal = calls.at(-1).data;
    assert.equal(modal.components[1].component.value, "射擊（弓）:15");
    assert.equal(modal.components[2].component.value, "1D6+半DB");
    assert.ok(modal.components[3].component.options.find((option: any) => option.value === "missile").default);
    await controller.handle({ ...interaction, type: 5, data: { custom_id: modal.custom_id, components: [
      { component: { custom_id: "name", value: "我的弓" } },
      { component: { custom_id: "skill", value: "射擊（弓）:65" } },
      { component: { custom_id: "damage", value: "1d8+半DB" } },
      { component: { custom_id: "type", values: ["missile"] } },
      { component: { custom_id: "gun", value: "否/1/98" } },
    ] } });
    const weapon = (await trpg.getSession("1", "2"))!.combat!.actors![0]!.weapons[0]!;
    assert.equal(weapon.skillValue, 65);
    assert.equal(weapon.name, "我的弓");
    assert.equal(weapon.damage, "1d8+半DB");
    assert.equal(weapon.fault, 98);
    assert.deepEqual(calls.filter((body) => body.type && body.type !== 9).map((body) => body.type), [6, 6]);
    assert.match(calls.at(-1).content, /個人準備[\s\S]+已新增武器/u);
    await scenes.setWeaponSlot("1", "2", "4", "4", 0, weapon.id);
    await scenes.setWeaponSlot("1", "2", "4", "4", 2, weapon.id);
    const withWeapon = (await trpg.getSession("1", "2"))!;
    const refreshed = (controller as any).personalPanel({ ...base, target: "4", owner: "4" }, withWeapon);
    await controller.handle({ ...interaction, data: { custom_id: refreshed.components[0].components[1].custom_id } });
    const remove = calls.at(-1).components.find((row: any) => row.components[0].placeholder === "移除已登記的武器").components[0];
    const data = { custom_id: remove.custom_id, values: [weapon.id] };
    await controller.handle({ ...interaction, member: { user: { id: "5" } }, data });
    assert.equal((await trpg.getSession("1", "2"))!.combat!.actors![0]!.weapons.length, 1);
    await controller.handle({ ...interaction, data });
    const actor = (await trpg.getSession("1", "2"))!.combat!.actors![0]!;
    assert.deepEqual(actor.weapons, []);
    assert.deepEqual(actor.slots, [null, null, null]);
    assert.match(calls.at(-1).content, /已移除「我的弓」/u);
  } finally { globalThis.fetch = original; }
});

test("KP 在開戰前搜尋怪物，以預填表單修改數值後原地加入", async () => {
  const { trpg, scenes } = await setup();
  await scenes.open("1", "2", "3", "combat");
  const controller = new SceneInteractions("fake", "bot", trpg, help);
  const current = (await trpg.getSession("1", "2"))!;
  const action = (controller as any).base("1", "2", current, "combat");
  const panel = (controller as any).publicPanel(action, current);
  assert.deepEqual(panel.components[0].components.map(({ label }: any) => label), ["加入戰鬥", "退出戰鬥"]);
  const prepare = panel.components.flatMap((row: any) => row.components).find((button: any) => button.label === "KP 準備怪物");
  const calls: any[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, options) => { calls.push(JSON.parse(String(options?.body))); return new Response("{}"); };
  const fields = (data: Record<string, string>) => Object.entries(data).map(([custom_id, value]) => ({ components: [{ custom_id, value }] }));
  const handle = (type: number, data: any) => controller.handle({
    id: "user-action", token: "fake", guild_id: "1", channel_id: "2", type, member: { user: { id: "3" } }, message: { id: "panel", content: "" }, data,
  });
  try {
    await handle(3, { custom_id: prepare.custom_id });
    const controls = () => calls.at(-1).components.flatMap((row: any) => row.components);
    const click = (label: string) => handle(3, { custom_id: controls().find((button: any) => button.label === label).custom_id });
    assert.equal(controls().find((control: any) => control.type === 3).options.length, 25);
    await click("下一頁");
    assert.ok(controls().find((control: any) => control.type === 3).options.some(({ value }: any) => value === "喬喬人"));
    await click("神祇與存在");
    assert.ok(controls().find((control: any) => control.type === 3).options.some(({ value }: any) => value === "克蘇魯"));
    const search = controls().find((button: any) => button.label === "搜尋怪物範本");
    await handle(3, { custom_id: search.custom_id });
    await handle(5, { custom_id: calls.at(-1).data.custom_id, components: fields({ query: "ghoul" }) });
    const select = calls.at(-1).components.flatMap((row: any) => row.components).find((control: any) => control.type === 3);
    assert.deepEqual(select.options.map(({ value }: any) => value), ["食屍鬼"]);
    await handle(3, { custom_id: select.custom_id, values: ["食屍鬼"] });
    const modal = calls.at(-1).data;
    assert.equal(modal.components[3].component.value, "1/3");
    await handle(5, { custom_id: modal.custom_id, components: fields({
      name: "墓穴守衛", hp: "15/13", dex: "65", build: "1/3", monster_attack: "爪擊:42:1D6+1D4",
    }) });
    const live = (await trpg.getSession("1", "2"))!;
    assert.equal(live.npcs?.[0]?.hpCurrent, 15);
    assert.equal(live.combat!.actors?.[0]?.attacks, 3);
    assert.equal(live.combat!.actors?.[0]?.weapons[0]?.name, "爪擊");
    assert.equal(live.combat!.actors?.[0]?.ready, true);
    assert.deepEqual(calls.filter((body) => body.type && body.type !== 9).map((body) => body.type), [5, 6, 6, 6, 6]);
    const remove = controls().find((item: any) => item.placeholder === "從本場移除怪物／NPC");
    await handle(3, { custom_id: remove.custom_id, values: [live.npcs![0]!.id] });
    assert.match(calls.at(-1).content, /已移除「墓穴守衛」/u);
    const updated = (await trpg.getSession("1", "2"))!;
    assert.deepEqual(updated.combat!.actors, []);
    assert.deepEqual(updated.npcs, []);
    const existing = await scenes.addNpc("1", "2", "3", { name: "團務 NPC" });
    const revision = (await trpg.getSession("1", "2"))!.combat!.revision!;
    await assert.rejects(scenes.removeCombatMonster("1", "2", "4", existing, false, revision), /只有目前團務 KP/u);
    await scenes.removeCombatMonster("1", "2", "3", existing, false, revision);
    const after = (await trpg.getSession("1", "2"))!;
    assert.deepEqual(after.combat!.actors, []);
    assert.equal(after.npcs![0]!.id, existing);
  } finally { globalThis.fetch = original; }
});

test("固定戰鬥面板重用訊息，攻防同頁結算，關閉時移除按鈕", async () => {
  const { trpg, scenes } = await setup([40, 90, 2]);
  await prepared(scenes, trpg);
  const controller = new SceneInteractions("fake", "bot", trpg, help);
  (controller as any).engine = scenes;
  const requests: { url: string; method: string; body: any }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), method: options?.method ?? "GET", body: options?.body ? JSON.parse(String(options.body)) : undefined });
    return new Response('{"id":"42"}');
  };
  const interaction = (id: string, actor: string, data?: any, type = 2) => ({
    id, token: id, type, guild_id: "1", channel_id: "2", member: { user: { id: actor } }, data,
    ...(type === 2 ? {} : { message: { id: "42", content: "" } }),
  });
  const getPanel = () => requests.filter(({ url, method }) => url.endsWith("/channels/2/messages/42") && method === "PATCH").at(-1)!.body;
  const controls = () => getPanel().components.flatMap((row: any) => row.components);
  try {
    await controller.open(interaction("open", "3"), "combat");
    await controller.open(interaction("view", "5"), "combat");
    assert.equal(requests.filter(({ url, method }) => url.endsWith("/channels/2/messages") && method === "POST").length, 1);
    assert.ok(requests.some(({ body }) => body?.content?.includes("https://discord.com/channels/1/2/42")));

    const target = controls().find((button: any) => button.placeholder?.startsWith("選擇攻擊目標"));
    await controller.handle(interaction("wrong", "5", { custom_id: target.custom_id, values: ["5"] }, 3));
    assert.equal(requests.at(-1)!.body.data.flags, 64);
    await controller.handle(interaction("select", "4", { custom_id: target.custom_id, values: ["5"] }, 3));
    assert.match(getPanel().embeds[0].description, /目標：\*\* <@5>/u);
    const weapon = controls().find((button: any) => button.label === "1｜武器");
    await controller.handle(interaction("attack", "4", { custom_id: weapon.custom_id }, 3));
    assert.equal(requests.find(({ url }) => url.includes("/interactions/attack/"))!.body.type, 6);
    assert.match(getPanel().embeds[0].description, /待回應/u);
    const dodge = controls().find((button: any) => button.label === "閃避");
    await controller.handle(interaction("dodge", "5", { custom_id: dodge.custom_id }, 3));
    const defenseModal = requests.at(-1)!.body.data;
    assert.deepEqual(defenseModal.components.map((label: any) => label.component.custom_id), ["skill"]);
    assert.equal(defenseModal.components[0].component.value, "30");
    assert.match(defenseModal.components[0].description, /÷ 2/u);
    const defense = defenseModal.custom_id;
    await controller.handle(interaction("resolve", "5", { custom_id: defense, components: [{ components: [{ custom_id: "skill", value: "50" }] }] }, 5));
    assert.equal(getPanel().embeds[0].fields[0].name, "最近結果");
    assert.match(getPanel().embeds[0].fields[0].value, /HP 12 → 10/u);
    assert.match(getPanel().embeds[0].description, /目前行動：<@5>/u);
    assert.equal(requests.filter(({ url, method, body }) => url.includes("/webhooks/") && method === "POST" && !body.flags).length, 0);

    const next = controls().find((button: any) => button.label === "下一回合");
    await controller.handle(interaction("options", "3", { custom_id: next.custom_id }, 3));
    assert.match(requests.at(-1)!.body.content, /下一輪要新增怪物/u);
    const option = (label: string) => requests.at(-1)!.body.components[0].components.find((button: any) => button.label === label).custom_id;
    const addMonster = async (label: string, name: string, dex: string) => {
      await controller.handle(interaction("monster", "3", { custom_id: option(label) }, 3));
      const fields = { name, hp: "8/8", dex, monster_attack: "爪擊:55:1D6" };
      await controller.handle(interaction("monster-form", "3", {
        custom_id: requests.at(-1)!.body.data.custom_id,
        components: Object.entries(fields).map(([custom_id, value]) => ({ components: [{ custom_id, value }] })),
      }, 5));
    };
    await addMonster("新增怪物", "食屍鬼", "90");
    await addMonster("再新增怪物", "守衛", "30");
    await addMonster("再新增怪物", "誤加的增援", "80");
    const remove = requests.at(-1)!.body.components.flatMap((row: any) => row.components)
      .find((item: any) => item.placeholder === "移除待加入的怪物");
    const wrong = remove.options.find((item: any) => item.label.includes("誤加的增援"));
    await controller.handle(interaction("remove-reinforcement", "3", { custom_id: remove.custom_id, values: [wrong.value] }, 3));
    assert.match(requests.at(-1)!.body.content, /已移除「誤加的增援」/u);
    const queued = (await trpg.getSession("1", "2"))!.combat!;
    assert.equal(queued.actors!.length, 2);
    assert.deepEqual(queued.reinforcements!.map((item) => item.name), ["食屍鬼", "守衛"]);
    await assert.rejects(scenes.removeCombatMonster("1", "2", "3", "1", true, queued.revision! - 1), /名單已更新/u);
    await controller.handle(interaction("next", "3", { custom_id: option("帶入怪物並開始下一輪") }, 3));
    assert.match(getPanel().embeds[0].title, /第 2 輪/u);
    assert.match(getPanel().embeds[0].description, /目前行動：食屍鬼/u);
    const live = (await trpg.getSession("1", "2"))!;
    assert.equal(live.combat!.actors!.length, 4);
    assert.equal(live.combat!.actors!.find((item) => item.id === live.combat!.order![0])!.weapons[0]!.name, "爪擊");
    await controller.open(interaction("slash-next", "3"), "combat", "next");
    assert.match(requests.at(-1)!.body.content, /下一輪要新增怪物/u);
    await addMonster("新增怪物", "不帶入的怪物", "85");
    await controller.handle(interaction("skip", "3", { custom_id: option("不帶入，開始下一輪") }, 3));
    assert.match(getPanel().embeds[0].title, /第 3 輪/u);
    assert.equal((await trpg.getSession("1", "2"))!.combat!.actors!.length, 4);

    await controller.open(interaction("end", "3"), "combat", "end");
    assert.match(getPanel().embeds[0].title, /戰鬥已結束/u);
    assert.deepEqual(getPanel().components, []);
  } finally { globalThis.fetch = original; }
});

test("攻擊快捷按鈕只問必要欄位，單次調整保留已登記武器資料", async () => {
  const { trpg, scenes } = await setup();
  await prepared(scenes, trpg);
  await trpg.mutateSession("1", "2", (session) => {
    const actor = session.combat!.actors![0]!;
    actor.weapons[0]!.damage = "1D3+DB";
    actor.weapons.push({ id: "shotgun", name: "霰彈槍", skillName: "射擊", skillValue: 55,
      type: "firearm", damage: "4D6/2D6/1D6", fault: 100, prepared: false, shots: 0 });
    actor.slots[1] = "shotgun";
  });
  await scenes.selectCombatTarget("1", "2", "4", "5");
  const session = (await trpg.getSession("1", "2"))!;
  const controller = new SceneInteractions("fake", "bot", trpg, help);
  const panel = (controller as any).publicPanel((controller as any).base("1", "2", session, "combat"), session);
  assert.equal(panel.components.length, 5);
  const controls = panel.components.flatMap((row: any) => row.components);
  const calls: any[] = [], original = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    calls.push(JSON.parse(String(options?.body)));
    return new Response("{}");
  };
  const handle = (type: number, data: any) => controller.handle({
    id: "test", token: "test", guild_id: "1", channel_id: "2", type,
    member: { user: { id: "4" } }, message: { id: "panel", content: "" }, data,
  });
  const modalFor = async (control: any, values?: string[]) => {
    await handle(3, { custom_id: control.custom_id, values });
    assert.equal(calls.at(-1).type, 9);
    return calls.at(-1).data;
  };
  const fieldsOf = (modal: any) => modal.components.map((row: any) => row.component.custom_id);
  try {
    const melee = await modalFor(controls.find((button: any) => button.label === "1｜武器"));
    assert.deepEqual(fieldsOf(melee), ["db"]);
    assert.equal(melee.components[0].component.value, "0");
    assert.match(melee.components[0].description, /STR.*SIZ/u);
    const maneuver = await modalFor(controls.find((button: any) => button.label === "戰技（欄 1）"));
    assert.deepEqual(fieldsOf(maneuver), ["build"]);
    assert.equal(maneuver.components[0].component.value, "0");
    assert.match(maneuver.components[0].description, /STR.*SIZ/u);
    const ranged = await modalFor(controls.find((button: any) => button.label === "2｜霰彈槍"));
    assert.deepEqual(fieldsOf(ranged), ["range"]);
    assert.equal(ranged.components[0].component.options[0].default, true);
    assert.deepEqual(ranged.components[0].component.options.map((option: any) => option.label), ["第 1 段｜4D6", "第 2 段｜2D6", "第 3 段｜1D6"]);
    const adjust = controls.find((item: any) => item.placeholder?.startsWith("調整本次攻擊"));
    const selected = adjust.options.find((option: any) => option.label === "2｜霰彈槍").value;
    const advanced = await modalFor(adjust, [selected]);
    assert.deepEqual(fieldsOf(advanced), ["rules", "bonus", "shots", "damage", "db"]);
    assert.deepEqual(advanced.components.slice(1).map((field: any) => field.component.value), ["0", "1/100", "4D6", "0"]);
    await handle(5, { custom_id: advanced.custom_id, components: [
      { component: { custom_id: "rules", values: ["pulp"] } },
      { component: { custom_id: "bonus", value: "-1" } },
      { component: { custom_id: "shots", value: "2/98" } },
      { component: { custom_id: "damage", value: "2D6" } },
    ] });
    const combat = (await trpg.getSession("1", "2"))!.combat!;
    assert.deepEqual([combat.pending?.bonus, combat.pending?.shots, combat.pending?.fault, combat.pending?.damage, combat.pending?.rules], [-1, 2, 98, "2D6", "pulp"]);
    assert.equal(combat.actors![0]!.weapons[1]!.damage, "4D6/2D6/1D6");
    assert.equal(combat.actors![0]!.weapons[1]!.fault, 100);
  } finally { globalThis.fetch = original; }

  const other = await setup();
  await prepared(other.scenes, other.trpg);
  await other.trpg.mutateSession("1", "2", (current) => { current.combat!.actors![0]!.weapons[0]!.damage = "1D3+DB"; });
  await other.scenes.launchAttack("1", "2", "4", "5", 0, { attackerDamageBonus: "+1D4" });
  assert.equal((await other.trpg.getSession("1", "2"))!.players[0]!.damageBonus, "+1D4");
});

test("追逐重用公開面板，移動在同一則訊息顯示 AP 計算", async () => {
  const { trpg, scenes } = await setup([30, 30]);
  await scenes.open("1", "2", "3", "chase");
  await scenes.configureChase("1", "2", "4", "4", { role: "pursuer", mov: 8, dex: 80, checkValue: 60, vehicle: false });
  await scenes.configureChase("1", "2", "5", "5", { role: "escape", mov: 8, dex: 60, checkValue: 60, vehicle: false });
  await scenes.setLocations("1", "2", "3", ["門口", "走廊", "樓梯", "屋頂"]);
  await scenes.startChase("1", "2", "3");
  const controller = new SceneInteractions("fake", "bot", trpg, help);
  const requests: { url: string; method?: string; body: any }[] = [], original = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    requests.push({ url: String(input), method: options?.method, body: JSON.parse(String(options?.body)) });
    return new Response('{"id":"42"}');
  };
  const slash = { id: "open", token: "open", type: 2, guild_id: "1", channel_id: "2", member: { user: { id: "3" } } };
  const panel = () => requests.findLast(({ url, method }) => method === "PATCH" && url.endsWith("/channels/2/messages/42"))!.body;
  const button = (label: string) => panel().components.flatMap((row: any) => row.components).find((item: any) => item.label === label);
  try {
    await controller.open(slash, "chase");
    await controller.open({ ...slash, id: "again" }, "chase");
    assert.equal(requests.filter(({ url, method }) => method === "POST" && url.endsWith("/channels/2/messages")).length, 1);

    await controller.handle({
      ...slash, id: "move", type: 3, member: { user: { id: "4" } },
      message: { id: "42", content: "" }, data: { custom_id: button("移動").custom_id },
    });
    assert.match(panel().content, /本次行動花費 AP：1[\s\S]*走廊｜AP 0\/1/u);
    assert.equal(requests.filter(({ url, method }) => method === "POST" && url.includes("/webhooks/")).length, 0);

    await controller.open({ ...slash, id: "end" }, "chase", "end");
    assert.match(panel().content, /追逐已結束/u);
    assert.deepEqual(panel().components, []);
  } finally { globalThis.fetch = original; }
});

test("未開團也可建立面板、加入與結束獨立戰鬥", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const scenes = new CocScenes(trpg);
  const controller = new SceneInteractions("fake", "bot", trpg, help);
  const calls: any[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    calls.push(JSON.parse(String(options?.body)));
    return new Response('{"id":"42"}');
  };
  const slash = { id: "open", token: "open", type: 2, guild_id: "1", channel_id: "2", member: { user: { id: "3" } } };
  try {
    await assert.rejects(controller.open(slash, "combat", "next"), /沒有進行中的戰鬥/u);
    await controller.open(slash, "combat");
    const panel = calls.find((body) => body.embeds?.[0].description?.includes("獨立戰鬥"));
    const join = panel.components[0].components.find((button: any) => button.label === "加入戰鬥");
    await controller.handle({
      ...slash, id: "join", token: "join", type: 3, member: { user: { id: "4" } },
      data: { custom_id: join.custom_id }, message: { id: "42", content: "" },
    });
    const active = (await trpg.getSession("1", "2"))!;
    assert.equal(active.combatOnly, true);
    assert.deepEqual(active.playerUserIds, ["4"]);
    const buttonIn = (view: any, label: string) => view.components.flatMap((row: any) => row.components).find((button: any) => button.label === label);
    const click = (id: string, owner: string, custom_id: string) => controller.handle({
      ...slash, id, token: id, type: 3, member: { user: { id: owner } }, data: { custom_id }, message: { id: "42", content: "" },
    });
    const publicPanel = () => calls.findLast((body) => body.embeds?.[0].description?.includes("獨立戰鬥"));
    assert.equal(buttonIn(panel, "開始戰鬥").disabled, true);
    assert.equal(buttonIn(publicPanel(), "開始戰鬥").disabled, true);
    await click("self", "4", buttonIn(panel, "設定自己的準備").custom_id);
    const self = calls.findLast((body) => body.content?.includes("個人準備"));
    assert.match(self.content, /HP.*未填/u);
    await click("config", "4", buttonIn(self, "填寫 HP／DEX").custom_id);
    const modal = calls.findLast((body) => body.type === 9).data;
    assert.equal(modal.components[0].component.custom_id, "hp");
    assert.equal(modal.components[0].component.required, true);
    await controller.handle({
      ...slash, id: "set-hp", token: "set-hp", type: 5, member: { user: { id: "4" } }, message: { id: "42", content: "" },
      data: { custom_id: modal.custom_id, components: [
        { components: [{ custom_id: "hp", value: "10／12" }] }, { components: [{ custom_id: "dex", value: "80" }] },
      ] },
    });
    assert.equal((await trpg.getSession("1", "2"))!.players[0]!.hpCurrent, 10);
    assert.equal(buttonIn(publicPanel(), "開始戰鬥").disabled, true);
    const updatedSelf = calls.findLast((body) => body.content?.includes("個人準備"));
    await click("ready", "4", buttonIn(updatedSelf, "準備完成").custom_id);
    assert.match(publicPanel().embeds[0].description, /準備完成 1\/1/u);
    assert.equal(buttonIn(publicPanel(), "開始戰鬥").disabled, undefined);
    await click("start", "3", buttonIn(publicPanel(), "開始戰鬥").custom_id);
    assert.equal((await trpg.getSession("1", "2"))!.combat!.phase, "running");
    const npc = await scenes.nextRound("1", "2", "3", "combat");
    assert.match(npc.text, /第 2 輪/u);
    await controller.open({ ...slash, id: "end" }, "combat", "end");
    assert.equal(await trpg.getSession("1", "2"), undefined);

    await scenes.open("1", "2", "3", "combat");
    await scenes.setCombatParticipation("1", "2", "4", true);
    await assert.rejects(trpg.startSession("1", "2", "9", []), /目前獨立戰鬥的 KP/u);
    const promoted = await trpg.startSession("1", "2", "3", ["5"]);
    assert.equal(promoted.combatOnly, undefined);
    assert.deepEqual(promoted.playerUserIds, ["4", "5"]);
    assert.deepEqual(promoted.combat?.actors?.map((actor) => actor.id), ["4"]);
    await scenes.end("1", "2", "3", "combat");
    assert.deepEqual((await trpg.getSession("1", "2"))?.playerUserIds, ["4", "5"]);
  } finally { globalThis.fetch = original; }
});
