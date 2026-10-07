import assert from "node:assert/strict";
import test from "node:test";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { UsageMonitor } from "../src/usage-monitor.ts";

test("READY 後既有 guild 的 GUILD_CREATE 不會觸發核准 REST", async () => {
  let approvalChecks = 0;
  const approvals = {
    rejectUnauthorizedGuild: async () => {
      approvalChecks += 1;
      return false;
    },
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

  await handlers.dispatch("READY", { guilds: [{ id: "existing" }] });
  await handlers.dispatch("GUILD_CREATE", { id: "existing" });
  assert.equal(approvalChecks, 0);

  await handlers.dispatch("GUILD_CREATE", { id: "new" });
  assert.equal(approvalChecks, 1);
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
