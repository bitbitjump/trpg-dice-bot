import assert from "node:assert/strict";
import test from "node:test";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { textRollScopes } from "../src/discord/text-roll-scope.ts";
import { TextRollGateway } from "../text-roll-worker/src/gateway.ts";
import { TextRollReceiver } from "../text-roll-worker/src/receiver.ts";

const APP = "1556983102121844776";
const GUILD = "1444374687290495100";
const CHANNEL = "1444380239982497956";
const OTHER = "1444380239982497957";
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
  assert.match(replies[0]?.content ?? "", /^\d+\[\d\+\d\] = \d+$/u);
  assert.deepEqual(receiver.status(), { sent: 1, failed: 0, skipped: 0 });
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
