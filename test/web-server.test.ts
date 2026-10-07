import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { startWebServer } from "../src/web-server.ts";
import type { ApprovalManager } from "../src/approval-manager.ts";
import type { TableStore } from "../src/tables/table-store.ts";

test("喚醒頁與 healthz 反映 Gateway 狀態", async (context) => {
  let wakeRequests = 0;
  const server = startWebServer({
    port: 0,
    applicationId: "123456789",
    displayName: "測試機器人",
    getGatewayStatus: () => ({ gatewayReady: true, user: "Dice#0001" }),
    wakeGateway: () => { wakeRequests += 1; },
  });
  context.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /測試機器人喚醒器/u);
  assert.match(html, /client_id=123456789/u);

  const wake = await fetch(`${baseUrl}/api/wake`, { method: "POST" });
  assert.equal(wake.status, 202);
  assert.equal(wakeRequests, 1);

  const health = await fetch(`${baseUrl}/healthz`);
  assert.equal(health.status, 200);
  const healthBody = await health.json() as { gateway_ready: boolean; user: string };
  assert.equal(healthBody.gateway_ready, true);
  assert.equal(healthBody.user, "Dice#0001");
});

test("管理 OAuth 回呼使用 Lax Cookie 與短效代碼，手機不收 Cookie 仍可進入管理頁", async (context) => {
  const approvals = {
    oauthStartUrl: () => "https://discord.test/oauth?state=signed-state",
    exchangeOAuth: async () => ({
      mode: "manage" as const,
      user: { id: "42", username: "friend" },
      guilds: [],
    }),
    createManagementSession: () => "signed-session",
    readManagementSession: () => ({ userId: "42", userName: "friend", guilds: [] }),
  } as unknown as ApprovalManager;
  const server = startWebServer({
    port: 0,
    applicationId: "123456789",
    displayName: "測試機器人",
    getGatewayStatus: () => ({ gatewayReady: true }),
    approvals,
    tables: {} as TableStore,
  });
  context.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const response = await fetch(
    `http://127.0.0.1:${address.port}/oauth/callback?code=code&state=signed-state`,
    {
      redirect: "manual",
      headers: { Cookie: "oauth_state=signed-state" },
    },
  );
  assert.equal(response.status, 303);
  const location = response.headers.get("location") ?? "";
  assert.match(location, /^\/manage\?sid=[A-Za-z0-9_-]+$/u);
  const cookies = response.headers.get("set-cookie") ?? "";
  assert.match(cookies, /manage_session=signed-session/u);
  assert.match(cookies, /SameSite=Lax/u);
  assert.doesNotMatch(cookies, /SameSite=Strict/u);

  const management = await fetch(`http://127.0.0.1:${address.port}${location}`);
  assert.equal(management.status, 200);
  assert.match(await management.text(), /管理伺服器骰表/u);
});
