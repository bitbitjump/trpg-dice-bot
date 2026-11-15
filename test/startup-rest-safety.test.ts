import assert from "node:assert/strict";
import test from "node:test";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { UsageMonitor } from "../src/usage-monitor.ts";

test("Gateway 就緒後用完整核准紀錄補查休眠期間加入的 guild", async () => {
  let snapshot: string[] | undefined;
  let approvalLoads = 0;
  const checked: string[] = [];
  const approvals = {
    persistedGuildSnapshot: async () => { approvalLoads += 1; return snapshot; },
    rejectUnauthorizedGuild: async (id: string) => { checked.push(id); return true; },
  };
  const handlers = new DiscordHandlers(
    "token",
    "app",
    {} as never,
    {} as never,
    {} as never,
    { handle: async () => false } as never,
    approvals as never,
  );

  await handlers.dispatch("READY", { guilds: [{ id: "approved" }, { id: "added-while-asleep" }] });
  await handlers.dispatch("GUILD_CREATE", { id: "approved" });
  await handlers.dispatch("GUILD_CREATE", { id: "added-while-asleep" });
  assert.equal(approvalLoads, 0);

  await handlers.reconcileGuildApprovals();
  assert.deepEqual(checked, []);
  snapshot = ["approved"];
  await handlers.reconcileGuildApprovals();
  assert.deepEqual(checked, ["added-while-asleep"]);

  await handlers.dispatch("GUILD_CREATE", { id: "new" });
  assert.deepEqual(checked, ["added-while-asleep", "new"]);
});

test("額度低於 80% 的冷啟動只查 Render，不呼叫 Discord REST", async () => {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.startsWith("https://api.render.com/")) {
      return Response.json([{ values: [{ timestamp: new Date().toISOString(), value: 1 }] }]);
    }
    throw new Error(`冷啟動不應呼叫：${url}`);
  };

  const usage = new UsageMonitor("token", "owner", "render-key", "service-id");
  try {
    await usage.initialize();
    assert.equal(urls.length, 1);
    assert.match(urls[0]!, /^https:\/\/api\.render\.com\//u);
  } finally {
    usage.stop();
    globalThis.fetch = originalFetch;
  }
});
