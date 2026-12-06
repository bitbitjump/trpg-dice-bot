import test from "node:test";
import assert from "node:assert/strict";
import { parseCheckInput, parseCocShortcut } from "../src/coc/shortcuts.ts";
import { forwardShortcut, readShortcut, shortcutSignatureHeader } from "../src/coc/shortcut-bridge.ts";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { TrpgService } from "../src/trpg/service.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { CryptoRandomSource } from "../src/rng.ts";
import { sheetCardId } from "../src/characters/sheet-library.ts";
import { TextRollReceiver } from "../text-roll-worker/src/receiver.ts";

const guild = "1444374687290495100", channel = "1444380239982497956", user = "1556983102121844776";
const snowflake = (at = Date.now()) => ((BigInt(at) - 1420070400000n) << 22n).toString();
const message = (content: string, id = snowflake()) => ({ id, guild_id: guild, channel_id: channel, author: { id: user }, type: 0 as const, content });

test("技能簡寫與裸 sc，保留明確數值、加減值及備註", () => {
  assert.deepEqual(parseCocShortcut("cc 偵查 -50"), { kind: "check", target: "偵查", skill: undefined, modifier: -50, note: undefined });
  assert.equal(parseCheckInput("偵查-50").modifier, -50);
  assert.equal(parseCheckInput("偵查 20").modifier, 20);
  assert.deepEqual(parseCocShortcut("sc 70 0/1d6"), { kind: "sc", san: 70, loss: "0/1d6", note: undefined });
  assert.deepEqual(parseCocShortcut("sc 0/1d6"), { kind: "sc", san: undefined, loss: "0/1d6", note: undefined });
  assert.deepEqual(parseCheckInput("70 圖書館使用 -20"), { target: "70", skill: "圖書館使用", modifier: -20 });
  assert.throws(() => parseCheckInput("偵查 -20", "+20"));
  for (const text of ["想要 cc 偵查", "scary 70 0/1d6", "```sc 70 0/1d6```", "sc 70 0/1d6\n等等", "cc 偵查 --20\n"]) assert.equal(parseCocShortcut(text), undefined);
});

test("簡寫先讀健康端點等待冷啟動，實際操作只送一次且須有效 HMAC", async () => {
  const now = Date.now(), m = message("sc 70 0/1d6", snowflake(now));
  let reads = 0, writes = 0;
  await forwardShortcut("https://render.test", "secret", m, async (input, init) => {
    if (init?.method !== "POST") return ++reads < 3 ? new Response("loading", { status: 503 }) : Response.json({ ok: true });
    writes++;
    const body = String(init.body), signature = (init.headers as Record<string, string>)[shortcutSignatureHeader]!;
    assert.deepEqual(await readShortcut(body, signature, "secret", now), m);
    assert.equal(await readShortcut(body, signature, "wrong", now), undefined);
    assert.equal(await readShortcut(body.replace("70", "80"), signature, "secret", now), undefined);
    assert.equal(await readShortcut(body, signature, "secret", now + 121_000), undefined);
    return new Response(null, { status: 202 });
  }, async () => {}, () => now);
  assert.equal(reads, 3); assert.equal(writes, 1);
  writes = 0;
  await assert.rejects(forwardShortcut("https://render.test", "secret", m, async (_input, init) => {
    if (init?.method === "POST") { writes++; throw new TypeError("ambiguous network result"); }
    return Response.json({ ok: true });
  }, async () => {}, () => now));
  assert.equal(writes, 1);
});

test("常駐簡寫尊重文字骰開關，不處理普通聊天或重複訊息，活動同步失敗仍擲骰", async () => {
  let enabled = false, forwarded = 0, touched = 0, replied = 0;
  const receiver = new TextRollReceiver("fake", () => true, async () => { replied++; }, Date.now,
    { isEnabled: async () => enabled, setEnabled: async () => {} }, () => { touched++; throw new Error("unavailable"); }, async () => { forwarded++; });
  await receiver.handle(message("sc 70 0/1d6", "1556983102121844776")); // Old message ignored.
  await receiver.handle(message("hello"));
  await receiver.handle(message("sc 70 0/1d6"));
  assert.equal(touched, 0);
  enabled = true;
  const m = message("cc 偵查 -50", String(BigInt(snowflake()) + 1n));
  await Promise.all([receiver.handle(m), receiver.handle(m)]);
  await receiver.handle(message("1d6", String(BigInt(snowflake()) + 2n)));
  assert.equal(forwarded, 1); assert.equal(touched, 2); assert.equal(replied, 1);
});

function fixture(context: any) {
  const writes: any[] = [];
  context.mock.method(globalThis, "fetch", async (_input: unknown, init: RequestInit = {}) => {
    if (init.body && typeof init.body === "string") writes.push({ method: init.method, ...JSON.parse(init.body) });
    return Response.json({ id: "reply" });
  });
  let rolls = 0;
  context.mock.method(CryptoRandomSource.prototype, "integer", () => { rolls++; return 90; });
  const trpg = new TrpgService(new MemoryGuildDataStore());
  let card: any = { spreadsheetId: "one", character: { name: "小雨", summary: { san: 70 }, values: [{ name: "偵查", kind: "skill", aliases: [], value: 80 }] } };
  const memos = new Map<string, number>();
  const store = { get: async () => structuredClone(card), getSan: async (_u: string, scope: string, id: string) => memos.get(scope + id), setSan: async (_u: string, scope: string, id: string, old: number | undefined, value: number) => { assert.equal(memos.get(scope + id), old); memos.set(scope + id, value); } };
  const handlers = new DiscordHandlers("fake", "bot", {} as never, trpg, {} as never, { handle: async () => false, sanSymptomComponents: () => [] } as never,
    undefined, undefined, undefined, store as never);
  const sc = async (id: string, loss: string, san?: number) => handlers.dispatch("INTERACTION_CREATE", { id, token: id, type: 2, guild_id: guild, channel_id: channel,
    member: { user: { id: user } }, data: { name: "cc", options: [{ name: "sc", type: 1, options: [{ name: "loss", type: 3, value: loss }, ...(san === undefined ? [] : [{ name: "san", type: 4, value: san }])] }] } });
  return { writes, trpg, handlers, memos, sc, rolls: () => rolls, switchCard: () => { card = { ...card, spreadsheetId: "two", character: { ...card.character, name: "阿杰", summary: { san: 60 } } }; }, id: sheetCardId(card) };
}

test("自動 SC 連續扣除、每張卡獨立；手填不一致先確認，取消與換卡都不擲骰", async (context) => {
  const f = fixture(context);
  await f.sc("1", "0/1"); await f.sc("2", "0/1");
  assert.equal(f.memos.get(`${guild}:${channel}` + f.id), 68);
  assert.match(f.writes.at(-1).content, /SAN：69 − 1 = 68/u);
  assert.equal(await f.trpg.getSession(guild, channel), undefined);
  await f.sc("3", "0/1", 70);
  assert.equal(f.rolls(), 2);
  const custom = f.writes.at(-1).components[0].components[0].custom_id;
  await f.handlers.dispatch("INTERACTION_CREATE", { id: "confirm", token: "confirm", type: 3, guild_id: guild, channel_id: channel,
    member: { user: { id: user } }, message: { id: "reply" }, data: { custom_id: custom } });
  assert.equal(f.rolls(), 3);
  assert.match(f.writes.at(-1).content, /SAN：70 − 1 = 69/u);
  await f.sc("4", "0/1", 70);
  const stale = f.writes.at(-1).components[0].components[0].custom_id;
  f.switchCard();
  await f.handlers.dispatch("INTERACTION_CREATE", { id: "stale", token: "stale", type: 3, guild_id: guild, channel_id: channel,
    member: { user: { id: user } }, message: { id: "reply" }, data: { custom_id: stale } });
  assert.equal(f.rolls(), 3);
  await f.sc("5", "0/1");
  assert.match(f.writes.at(-1).content, /SAN：60 − 1 = 59/u);
});

test("場次 SAN 優先，自動初始化與 PC 歸屬；文字簡寫只建立一則回覆", async (context) => {
  const f = fixture(context);
  await f.trpg.startSession(guild, channel, "kp", [user]);
  await f.trpg.initializeResources(guild, channel, user, user, { sanCurrent: 55 });
  await f.sc("1", "0/1");
  assert.match(f.writes.at(-1).content, /SAN：55 − 1 = 54/u);
  assert.equal((await f.trpg.getSession(guild, channel))!.players[0]!.sanCharacterId, f.id);
  const m = message("cc 偵查 -50");
  await Promise.all([f.handlers.handleTextShortcut(m), f.handlers.handleTextShortcut(m)]);
  const posts = f.writes.filter((w) => w.method === "POST" && w.nonce === m.id);
  assert.equal(posts.length, 1); assert.equal(posts[0].enforce_nonce, true);
  assert.match(f.writes.at(-1).content, /小雨｜偵查 80 − 50 = 30/u);
  assert.ok((await f.trpg.getCocGrowthData(guild, channel, user)).events.some((e) => e.characterId === f.id && e.modifier === -50));
});
