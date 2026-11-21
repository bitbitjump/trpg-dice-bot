import assert from "node:assert/strict";
import test from "node:test";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { textRollScopes } from "../src/discord/text-roll-scope.ts";
import { TextRollGateway } from "../text-roll-worker/src/gateway.ts";
import { TextRollReceiver } from "../text-roll-worker/src/receiver.ts";
import { readGuildSnapshot, signedGuildRequest } from "../src/discord/text-roll-approvals.ts";
import { replyToChannelMessage } from "../src/discord/rest.ts";

const APP = "1556983102121844776";
const GUILD = "1444374687290495100";
const CHANNEL = "1444380239982497956";
const OTHER = "1444380239982497957";
const OTHER_GUILD = "1289168458164076604";
const ALLOW = textRollScopes(`${GUILD}/${CHANNEL}`);
function snowflake(ms: number): string { return ((BigInt(ms) - 1420070400000n) << 22n).toString(); }

test("常駐文字骰只處理指定頻道的新骰式，同一訊息只回一次", async () => {
  let now = Date.now();
  const replies: { channel: string; id: string; content: string }[] = [];
  const receiver = new TextRollReceiver("dummy", ALLOW, async (_token, channel, id, content) => {
    replies.push({ channel, id, content });
  }, () => now);
  const message = { type: 0, guild_id: GUILD, channel_id: CHANNEL, author: { id: APP }, id: snowflake(now), content: "2d6" };
  await receiver.handle({ ...message, id: snowflake(now - 31_000) });
  await receiver.handle({ ...message, channel_id: OTHER });
  await receiver.handle({ ...message, author: { id: APP, bot: true } });
  await receiver.handle({ ...message, content: "等等要擲 2d6" });
  await receiver.handle({ ...message, content: "/cc check" });
  await receiver.handle({ ...message, webhook_id: APP });
  assert.equal(replies.length, 0);
  await Promise.all([receiver.handle(message), receiver.handle(message)]);
  now += 1_000;
  await receiver.handle(message);
  assert.equal(replies.length, 1);
  assert.equal(replies[0]?.channel, CHANNEL);
  assert.match(replies[0]?.content ?? "", /^<@1556983102121844776>\n2d6：\n\d+\[\d\+\d\] = \d+$/u);
  assert.deepEqual(receiver.status(), { sent: 1, failed: 0, skipped: 0 });
});

test("核准的兩個伺服器可在多個頻道同時連骰，同頻道維持順序", async () => {
  const now = Date.now();
  const allowed = new Set([GUILD, OTHER_GUILD]);
  const channels = Array.from({ length: 12 }, (_, i) => (BigInt(CHANNEL) + BigInt(i)).toString());
  const seen = new Map<string, string[]>();
  const sending = new Set<string>();
  let peak = 0;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const receiver = new TextRollReceiver("dummy", (guild) => allowed.has(guild), async (_token, channel, id, content) => {
    assert.equal(sending.has(channel), false);
    sending.add(channel);
    peak = Math.max(peak, sending.size);
    await hold;
    assert.match(content, / = \d+/u);
    const ids = seen.get(channel) ?? [];
    ids.push(id);
    seen.set(channel, ids);
    sending.delete(channel);
  }, () => now);
  const jobs = channels.flatMap((channel, i) => Array.from({ length: 8 }, (_, index) => ({
    type: 0, guild_id: i % 2 ? OTHER_GUILD : GUILD, channel_id: channel,
    author: { id: APP }, id: (BigInt(snowflake(now)) + BigInt(i * 8 + index)).toString(),
    content: index === 0 ? "777d6" : "6 4d6kh3",
  })));
  const pending = jobs.map((job) => receiver.handle(job));
  await receiver.handle({ ...jobs[0], guild_id: APP, id: snowflake(now - 1) });
  assert.equal(peak, 6);
  release();
  await Promise.all(pending);
  assert.equal(seen.size, channels.length);
  for (const channel of channels) assert.deepEqual(seen.get(channel), jobs.filter((job) => job.channel_id === channel).map((job) => job.id));
  assert.deepEqual(receiver.status(), { sent: 96, failed: 0, skipped: 0 });
});

test("同步只接受可信簽章、短效時間戳與伺服器 ID", async () => {
  const timestamp = Date.now();
  const url = "https://worker.example/sync-guilds";
  const request = await signedGuildRequest(url, "dummy", { timestamp, guildIds: [GUILD, OTHER_GUILD, GUILD] });
  assert.equal(request.headers.has("Authorization"), false);
  assert.equal(await readGuildSnapshot(request.clone(), "wrong", timestamp), undefined);
  assert.equal(await readGuildSnapshot(request.clone(), "dummy", timestamp + 120_001), undefined);
  const modified = new Request(url, { method: "POST", body: JSON.stringify([APP]), headers: request.headers });
  assert.equal(await readGuildSnapshot(modified, "dummy", timestamp), undefined);
  assert.deepEqual(await readGuildSnapshot(request, "dummy", timestamp), { timestamp, guildIds: [GUILD, OTHER_GUILD] });
});

test("文字骰遇 Discord 429 會等待並用同一個骰值及 nonce 重送", async () => {
  const originalFetch = globalThis.fetch;
  const payloads: unknown[] = [];
  globalThis.fetch = async (_input, init) => {
    payloads.push(JSON.parse(String(init?.body)));
    if (payloads.length === 1) {
      return Response.json({ retry_after: 0.001 }, { status: 429 });
    }
    return Response.json({ id: APP });
  };
  try {
    await replyToChannelMessage("dummy", OTHER, APP, "7[3+4] = 7");
    assert.equal(payloads.length, 2);
    assert.deepEqual(payloads[0], payloads[1]);
    assert.equal((payloads[0] as { nonce: string }).nonce, APP);
  } finally { globalThis.fetch = originalFetch; }
});

test("Gateway 探測不重複連線、認對同一隻 Bot，重連只去 Discord", () => {
  let now = Date.now();
  const sockets: MockSocket[] = [];
  const urls: string[] = [];
  const messages: unknown[] = [];
  const gateway = new TextRollGateway("dummy", APP, (message) => messages.push(message), (url) => {
    urls.push(url);
    const socket = new MockSocket();
    sockets.push(socket);
    return socket as unknown as WebSocket;
  }, () => now, () => 0.99);
  try {
    gateway.tick();
    gateway.tick();
    assert.equal(sockets.length, 1);
    sockets[0]!.receive({ op: 10, d: { heartbeat_interval: 41_250 } });
    assert.equal(sockets[0]!.frames[0]?.op, 2);
    assert.equal(sockets[0]!.frames[0]?.d.intents, (1 << 0) | (1 << 9) | (1 << 15));
    sockets[0]!.receive({ op: 0, t: "MESSAGE_CREATE", s: 1, d: "not-ready" });
    sockets[0]!.receive({ op: 0, t: "READY", s: 2, d: { user: { id: APP }, session_id: "session", resume_gateway_url: "wss://not-discord.example" } });
    sockets[0]!.receive({ op: 0, t: "MESSAGE_CREATE", s: 3, d: "text-roll" });
    sockets[0]!.receive({ op: 0, t: "INTERACTION_CREATE", s: 4, d: "ignore-slash" });
    assert.deepEqual(messages, ["text-roll"]);
    assert.equal(gateway.status().ready, true);
    sockets[0]!.receive({ op: 7 });
    gateway.tick();
    assert.equal(sockets.length, 1);
    now += 6_000;
    gateway.tick();
    assert.equal(urls[1], "wss://gateway.discord.gg/?v=10&encoding=json");
    sockets[1]!.receive({ op: 10, d: { heartbeat_interval: 41_250 } });
    assert.equal(sockets[1]!.frames[0]?.op, 6);
    sockets[1]!.closed(4014);
    now += 600_000;
    gateway.tick();
    assert.equal(sockets.length, 2);
    assert.deepEqual(gateway.status(), { ready: false, fatalCode: 4014 });
  } finally { gateway.stop(); }
});

test("指定頻道的完整骰式只走 Cloudflare，Render 仍接收明確提交的筆記", async () => {
  let pending = false;
  let captured = 0;
  let activity = 0;
  const handlers = new DiscordHandlers(
    "dummy", APP, {} as never, {} as never, {} as never,
    {
      hasNoteCapture: () => pending,
      captureNoteMessage: async () => { captured++; return true; },
    } as never,
    { isGuildApproved: async () => true } as never, undefined, undefined, undefined, undefined, ALLOW,
  );
  const event = { id: snowflake(Date.now()), type: 0, guild_id: GUILD, channel_id: CHANNEL, author: { id: APP }, content: "2d6" };
  await handlers.dispatch("MESSAGE_CREATE", event, () => { activity++; });
  assert.equal(activity, 0);
  pending = true;
  await handlers.dispatch("MESSAGE_CREATE", event, () => { activity++; });
  assert.equal(captured, 0);
  assert.equal(activity, 0);
  await handlers.dispatch("MESSAGE_CREATE", { ...event, content: "團務筆記\n這場使用 2d6。" }, () => { activity++; });
  assert.equal(captured, 1);
  assert.equal(activity, 1);
});

class MockSocket extends EventTarget {
  frames: any[] = [];
  send(data: string) { this.frames.push(JSON.parse(data)); }
  close(_code: number, _reason: string) {}
  receive(data: unknown) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) })); }
  closed(code: number) { this.dispatchEvent(Object.assign(new Event("close"), { code })); }
}
