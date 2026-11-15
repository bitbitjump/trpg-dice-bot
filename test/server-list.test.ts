import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalManager } from "../src/approval-manager.ts";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { listCurrentBotGuilds } from "../src/discord/rest.ts";

test("Discord 伺服器名單超過一頁時會繼續讀取", async (context) => {
  const original = globalThis.fetch;
  context.after(() => { globalThis.fetch = original; });
  const first = Array.from({ length: 200 }, (_, index) => ({ id: String(1_000 + index), name: `Guild ${index}` }));
  const last = { id: "1200", name: "Last" };
  const cursors: Array<string | null> = [];
  globalThis.fetch = async (input) => {
    const cursor = new URL(String(input)).searchParams.get("after");
    cursors.push(cursor);
    return Response.json(cursor === null ? first : [last]);
  };
  const result = await listCurrentBotGuilds("fake-bot");
  assert.deepEqual(cursors, [null, "1199"]);
  assert.equal(result.length, 201);
  assert.deepEqual(result.at(-1), last);
});

test("/servers 只讓擁有者私密查看 Discord 上的實際伺服器名單", async (context) => {
  const approvals = new ApprovalManager("fake-bot", "app", "fake-secret", "owner", "https://example.test");
  const handler = new DiscordHandlers("fake-bot", "app", {} as never, {} as never, {} as never, {} as never, approvals);
  const calls: Array<{ path: string; method?: string; body: any }> = [];
  const original = globalThis.fetch;
  context.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    calls.push({ path: url.pathname + url.search, method: options?.method, body: options?.body && JSON.parse(String(options.body)) });
    if (url.pathname.endsWith("/users/@me/guilds")) {
      assert.equal(new Headers(options?.headers).get("Authorization"), "Bot fake-bot");
      return Response.json([{ id: "654321", name: "月光與骰" }, { id: "654322", name: "正在等待核准的伺服器" }]);
    }
    assert.ok(url.pathname.includes("/interactions/") || url.pathname.includes("/webhooks/"));
    return Response.json({});
  };
  const interaction = (id: string, user: string) => ({
    id, token: id, type: 2, guild_id: "guild", channel_id: "channel",
    member: { user: { id: user }, permissions: "8" }, data: { name: "servers" },
  });

  await handler.dispatch("INTERACTION_CREATE", interaction("friend", "friend"));
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.body.data.flags, 64);
  assert.match(calls[0]?.body.data.content, /只有骰塔擁有者/u);
  assert.doesNotMatch(calls[0]?.body.data.content, /月光與骰|654321/u);

  await handler.dispatch("INTERACTION_CREATE", interaction("owner", "owner"));
  const result = calls.slice(1);
  assert.deepEqual(result[0]?.body, { type: 5, data: { flags: 64 } });
  assert.match(result[1]?.path ?? "", /\/users\/@me\/guilds\?limit=200$/u);
  assert.equal(result[2]?.method, "PATCH");
  assert.match(result[2]?.path ?? "", /\/webhooks\/app\/owner\/messages\/@original$/u);
  assert.match(result[2]?.body.content, /2 個/u);
  assert.match(result[2]?.body.content, /月光與骰.*654321/u);
  assert.match(result[2]?.body.content, /正在等待核准的伺服器.*654322/u);
});
