import assert from "node:assert/strict";
import test from "node:test";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { TrpgService } from "../src/trpg/service.ts";
import { CryptoRandomSource } from "../src/rng.ts";

test("兩團的檢定採各自角卡並顯示 PC 名，舊紀錄不因切卡或改名改變", async (context) => {
  context.mock.method(CryptoRandomSource.prototype, "integer", () => 67);
  const replies: string[] = [];
  context.mock.method(globalThis, "fetch", async (_url, init) => {
    if (init?.method === "PATCH") replies.push(JSON.parse(String(init.body)).content);
    return Response.json({ id: "original" });
  });
  const trpg = new TrpgService(new MemoryGuildDataStore());
  await trpg.startSession("1", "2", "3", ["4"]);
  await trpg.startSession("1", "5", "3", ["4"]);
  const a = { spreadsheetId: "a", character: { name: "小雨", values: [{ name: "圖書館使用", aliases: [], kind: "skill", value: 70 }] } };
  const b = { spreadsheetId: "b", character: { name: "阿青", values: [{ name: "圖書館使用", aliases: [], kind: "skill", value: 85 }] } };
  const reads: string[] = [];
  const bindings = { get: async (user: string, scope: string) => { assert.equal(user, "4"); reads.push(scope); return scope === "1:2" ? structuredClone(a) : structuredClone(b); } };
  const handlers = new DiscordHandlers("fake", "app", {} as never, trpg, {} as never, { handle: async () => false } as never, undefined, undefined, undefined, bindings as never);
  for (const [id, channel, target] of [["a", "2", "70"], ["b", "5", "圖書館使用"]]) await handlers.dispatch("INTERACTION_CREATE", {
    id, token: id, type: 2, guild_id: "1", channel_id: channel, member: { user: { id: "4" } },
    data: { name: "cc", options: [{ name: "check", type: 1, options: [
      { name: "target", type: 3, value: target }, { name: "modifier", type: 3, value: "-20" },
      ...(target === "70" ? [{ name: "skill", type: 3, value: "圖書館使用" }] : []),
    ] }] },
  });
  assert.ok(replies.some((reply) => reply.startsWith("**小雨｜圖書館使用 70 − 20 = 50**")));
  assert.ok(replies.some((reply) => reply.startsWith("**阿青｜圖書館使用 85 − 20 = 65**")));
  assert.deepEqual(reads, ["1:2", "1:5"]);
  a.character.name = "改過的名字";
  const first = (await trpg.getCocGrowthData("1", "2", "4")).events[0];
  const second = (await trpg.getCocGrowthData("1", "5", "4")).events[0];
  assert.equal(first.characterName, "小雨");
  assert.equal(second.characterName, "阿青");
  assert.notEqual(first.characterId, second.characterId);
  assert.equal(first.targetValue, 50);
  assert.equal(second.targetValue, 65);
});
