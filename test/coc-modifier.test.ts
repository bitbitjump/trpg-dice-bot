import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as checkRules from "../src/coc/check-rules.js";
import { adjustedCocTarget, formatCocTarget, parseCocModifier } from "../src/coc/check-rules.js";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { TrpgService } from "../src/trpg/service.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { CryptoRandomSource } from "../src/rng.ts";

test("數值修正接受正負號與純數字，拒絕算式及非整數", () => {
  for (const [input, expected] of [[undefined, 0], ["", 0], ["+20", 20], ["20", 20], ["-20", -20], [" ＋２０ ", 20], ["−20", -20], ["0", 0]] as const) {
    assert.equal(parseCocModifier(input), expected);
  }
  for (const input of ["20+10", "--20", "+-20", "20.5", "1e2", "NaN", "9007199254740992"]) assert.throws(() => parseCocModifier(input));
  assert.equal(adjustedCocTarget(60, -20), 40);
  assert.equal(adjustedCocTarget(0, 0), 0);
  assert.equal(adjustedCocTarget(979, 20), 999);
  assert.throws(() => adjustedCocTarget(10, -20));
  assert.throws(() => adjustedCocTarget(999, 1));
  assert.equal(formatCocTarget(60, -20), "60 − 20 = 40");
  assert.equal(formatCocTarget(60, 20), "60 + 20 = 80");
});

test("/cc check 手填及角卡共用修正，獎懲骰獨立，成長保留原值", async (context) => {
  const digits = [70, 70, 30, 6, 8, 2];
  context.mock.method(CryptoRandomSource.prototype, "integer", () => digits.shift());
  const replies: any[] = [];
  context.mock.method(globalThis, "fetch", async (_input, init) => {
    if (init?.method === "PATCH") replies.push(JSON.parse(String(init.body)));
    return Response.json({ id: "result-message" });
  });
  const trpg = new TrpgService(new MemoryGuildDataStore());
  await trpg.startSession("1", "2", "3", ["4"]);
  const binding = { spreadsheetId: "example", character: { name: "小雨", values: [{ name: "偵查", aliases: [], kind: "skill", value: 60 }] } };
  const snapshot = structuredClone(binding);
  const users: string[] = [];
  const handlers = new DiscordHandlers("fake", "bot", {} as never, trpg, {} as never, { handle: async () => false } as never,
    undefined, undefined, undefined, { get: async (user: string) => { users.push(user); return binding; } } as never);
  const check = (id: string, target: string, modifier: string, bonus = 0) => handlers.dispatch("INTERACTION_CREATE", {
    id, token: id, type: 2, guild_id: "1", channel_id: "2", member: { user: { id: "4" } },
    data: { name: "cc", options: [{ name: "check", type: 1, options: [
      { name: "target", type: 3, value: target }, { name: "modifier", type: 3, value: modifier },
      ...(target === "60" ? [{ name: "skill", type: 3, value: "偵查" }] : []), { name: "bonus", type: 4, value: bonus },
    ] }] },
  });
  await check("signed", "60", "+20");
  assert.match(replies.at(-1).content, /偵查 60 \+ 20 = 80/u);
  assert.match(replies.at(-1).content, /一般：80｜困難（÷2）：40｜極難（÷5）：16/u);
  await check("unsigned", "60", "20");
  await check("sheet", "偵查", "-20");
  assert.match(replies.at(-1).content, /偵查 60 − 20 = 40/u);
  await check("combined", "60", "-20", 1);
  assert.match(replies.at(-1).content, /候選\[86,26\] = 26/u);
  assert.match(replies.at(-1).content, /一般：40｜困難（÷2）：20｜極難（÷5）：8/u);
  const events = (await trpg.getCocGrowthData("1", "2", "4")).events;
  assert.deepEqual(events.map((e) => [e.baseValue, e.modifier, e.targetValue, e.roll, e.growthEligible]), [
    [60, 20, 80, 70, true], [60, 20, 80, 70, true], [60, -20, 40, 30, true], [60, -20, 40, 26, false],
  ]);
  for (const event of events.slice(0, 3)) {
    assert.equal((await trpg.markGrowthEvent("1", "2", "4", event.id)).skillValue, 60);
  }
  assert.deepEqual(users, ["4", "4", "4", "4"]);
  assert.deepEqual(binding, snapshot);
});

test("修正不依賴團務；錯誤輸入不擲骰，Luck 使用本次門檻", async (context) => {
  let rolls = 0;
  context.mock.method(CryptoRandomSource.prototype, "integer", () => { rolls++; return 45; });
  const replies: any[] = [];
  context.mock.method(globalThis, "fetch", async (_input, init) => {
    if (init?.method === "PATCH") replies.push(JSON.parse(String(init.body)));
    return Response.json({ id: "result-message" });
  });
  const trpg = new TrpgService(new MemoryGuildDataStore());
  const handlers = new DiscordHandlers("fake", "bot", {} as never, trpg, {} as never, { handle: async () => false } as never);
  for (const modifier of ["-20", "-99", "--20"]) await handlers.dispatch("INTERACTION_CREATE", {
    id: modifier, token: modifier, type: 2, guild_id: "1", channel_id: "2", member: { user: { id: "4" } },
    data: { name: "cc", options: [{ name: "check", type: 1, options: [
      { name: "target", type: 3, value: "60" }, { name: "modifier", type: 3, value: modifier },
    ] }] },
  });
  assert.equal(rolls, 1);
  assert.match(replies[0].content, /60 − 20 = 40/u);
  assert.match(replies[0].content, /未寫入/u);
  assert.equal(await trpg.getSession("1", "2"), undefined);
  await trpg.startSession("1", "2", "3", ["4"]);
  await trpg.mutateSession("1", "2", (s) => { s.players[0]!.luckCurrent = 50; });
  await trpg.recordCocCheck("1", "2", { userId: "4", baseValue: 60, modifier: -20, targetValue: 40, roll: 45, level: "失敗", source: "manual", growthEligible: false }, "modified");
  assert.match(await trpg.spendCheckLuck("1", "2", "4", "modified", "regular"), /Luck 50 → 45/u);
});

test("網頁逐個指令練習以相同修正計算實際結果", () => {
  const script = readFileSync(new URL("../src/web-command-practice.js", import.meta.url), "utf8").replace(/^import .*;\r?\n/gmu, "");
  const run = (modifier: string) => runInNewContext(script + '\nsimulate("cocCheck", {target:"60", skill:"偵查", modifier: input}, "/cc check")', {
    ...checkRules, document: { querySelectorAll: () => [] }, input: modifier,
  });
  assert.match(run("-20"), /60 − 20 = 40[\s\S]*一般 40｜困難 20｜極難 8/u);
  assert.match(run("+20"), /60 \+ 20 = 80[\s\S]*一般 80｜困難 40｜極難 16/u);
  assert.match(run("20"), /60 \+ 20 = 80/u);
  assert.throws(() => run("20+20"), /數值修正/u);
});
