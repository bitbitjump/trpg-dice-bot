import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { startWebServer } from "../src/web-server.ts";

test("喚醒頁與 healthz 反映 Gateway 狀態", async (context) => {
  const server = startWebServer({
    port: 0,
    applicationId: "123456789",
    displayName: "測試機器人",
    getGatewayStatus: () => ({ gatewayReady: true, user: "Dice#0001" }),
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

  const health = await fetch(`${baseUrl}/healthz`);
  assert.equal(health.status, 200);
  const healthBody = await health.json() as { gateway_ready: boolean; user: string };
  assert.equal(healthBody.gateway_ready, true);
  assert.equal(healthBody.user, "Dice#0001");
});
