import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { startWebServer } from "../src/web-server.ts";
import type { ApprovalManager } from "../src/approval-manager.ts";
import { emptyProfile, type TrpgProfile } from "../src/profile/model.ts";
import type { ProfileStore } from "../src/profile/store.ts";

test("首頁提供五癮入口，Discord 帳號登入後可讀寫自己的檔案", async (context) => {
  let stored: TrpgProfile | undefined;
  let storedFor = "";
  const profiles: ProfileStore = {
    async load(userId) { storedFor = userId; return stored; },
    async save(userId, profile) { storedFor = userId; stored = profile; return profile; },
    async delete(userId) { storedFor = userId; const existed = Boolean(stored); stored = undefined; return existed; },
  };
  const approvals = {
    oauthStartUrl: (mode: string) => `https://discord.test/oauth?state=signed-state&mode=${mode}`,
    exchangeOAuth: async () => ({
      mode: "profile" as const,
      user: { id: "42", username: "friend" },
      guilds: [],
    }),
    createManagementSession: () => "signed-session",
    readManagementSession: () => ({ userId: "42", userName: "朋朋", guilds: [] }),
  } as unknown as ApprovalManager;
  const server = startWebServer({
    port: 0,
    applicationId: "123456789",
    displayName: "骰塔",
    getGatewayStatus: () => ({ gatewayReady: true }),
    approvals,
    profiles,
  });
  context.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;

  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /href="\/profile">TRPG 五癮檢測/u);
  const login = await fetch(`${base}/profile`, { redirect: "manual" });
  assert.equal(login.status, 303);
  assert.equal(login.headers.get("location"), "/oauth/start?mode=profile");

  const callback = await fetch(`${base}/oauth/callback?code=code&state=signed-state`, {
    redirect: "manual",
    headers: { Cookie: "oauth_state=signed-state" },
  });
  assert.equal(callback.status, 303);
  const location = callback.headers.get("location") ?? "";
  assert.match(location, /^\/profile\?sid=[A-Za-z0-9_-]+$/u);

  const page = await fetch(`${base}${location}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /TRPG 五癮檢測/u);
  assert.equal(storedFor, "42");

  const sid = new URL(location, base).searchParams.get("sid")!;
  const saved = await fetch(`${base}/api/profile?sid=${sid}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify(emptyProfile()),
  });
  assert.equal(saved.status, 200);
  assert.equal(storedFor, "42");
  assert.ok(stored);

  const removed = await fetch(`${base}/api/profile?sid=${sid}`, {
    method: "DELETE",
    headers: { Origin: base },
  });
  assert.equal(removed.status, 200);
  assert.equal(stored, undefined);
});
