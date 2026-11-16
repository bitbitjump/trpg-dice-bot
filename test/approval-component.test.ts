import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalManager } from "../src/approval-manager.ts";

test("申請人三天後重新登入可恢復原申請並完成已核准的安裝", async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = originalFetch; });
  let now = Date.now();
  context.mock.method(Date, "now", () => now);
  let message: { id: string; content: string; author: { id: string }; components: any[] } | undefined;
  let dmCount = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/users/@me/channels")) return Response.json({ id: "400" });
    if (url.pathname.endsWith("/channels/400/messages") && init.method === "POST") {
      dmCount++;
      message = { ...JSON.parse(String(init.body)), id: "500", author: { id: "123" } };
      return Response.json(message);
    }
    if (url.pathname.endsWith("/channels/400/messages")) return Response.json(message ? [message] : []);
    if (url.pathname.endsWith("/channels/400/messages/500")) return Response.json(message);
    if (url.pathname.endsWith("/callback")) return new Response(null, { status: 204 });
    if (url.pathname.endsWith("/messages/@original") && init.method === "PATCH" && message) {
      message = { ...message, ...JSON.parse(String(init.body)) };
      return Response.json(message);
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  };

  const manager = () => new ApprovalManager("bot-token", "123", "secret", "100", "https://example.test");
  const resume = (approvals: ApprovalManager) => approvals.createRequest(approvals.requestToken(
    { id: "200", username: "requester" }, { id: "300", name: "Test Guild", permissions: "32" },
  ));
  const first = manager();
  const originalStatus = await resume(first);
  assert.deepEqual(await first.getStatus(originalStatus), { status: "pending" });

  now += 3 * 24 * 60 * 60_000;
  const restarted = manager();
  assert.deepEqual(await restarted.getStatus(originalStatus), { status: "unavailable" });
  const resumed = await resume(restarted);
  assert.deepEqual(await restarted.getStatus(resumed), { status: "pending" });
  assert.equal(dmCount, 1);
  assert.ok(message);
  await restarted.handleComponent({
    id: "600", token: "interaction-token", type: 3,
    user: { id: "100", username: "owner" },
    data: { custom_id: message.components[0].components[0].custom_id },
    message,
  });
  assert.equal((await restarted.getStatus(resumed)).status, "approved");

  const afterApproval = manager();
  const recovered = await afterApproval.getStatus(await resume(afterApproval));
  assert.equal(recovered.status, "approved");
  const install = new URL(recovered.installUrl!);
  assert.equal(install.searchParams.get("guild_id"), "300");
  assert.equal(install.searchParams.get("disable_guild_select"), "true");
  assert.equal(dmCount, 1);
});


test("approval button is acknowledged immediately and keeps unique disabled component ids", async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; method: string; body?: any }> = [];

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ url, method, body });

    if (url.endsWith("/users/@me/channels")) {
      return Response.json({ id: "400" });
    }
    if (url.endsWith("/channels/400/messages?limit=100")) return Response.json([]);
    if (url.endsWith("/channels/400/messages") && method === "POST") {
      return Response.json({ id: "500" });
    }
    if (url.includes("/interactions/") && url.endsWith("/callback")) {
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/webhooks/123/interaction-token/messages/@original") && method === "PATCH") {
      return Response.json({ id: "500" });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  try {
    const approvals = new ApprovalManager("bot-token", "123", "secret", "100", "https://example.test");
    const requestToken = approvals.requestToken(
      { id: "200", username: "requester" },
      { id: "300", name: "Test Guild", permissions: "32" },
    );
    await approvals.createRequest(requestToken);

    const sentMessage = requests.find((request) => request.url.endsWith("/channels/400/messages"))?.body;
    assert.ok(sentMessage);
    const approveId = sentMessage.components[0].components[0].custom_id;

    const handled = await approvals.handleComponent({
      id: "600",
      token: "interaction-token",
      type: 3,
      user: { id: "100", username: "owner" },
      data: { custom_id: approveId },
      message: { id: "500", content: sentMessage.content },
    });

    assert.equal(handled, true);
    assert.equal(await approvals.isGuildApproved("300"), true);

    const deferred = requests.find((request) => request.url.endsWith("/interactions/600/interaction-token/callback"));
    assert.deepEqual(deferred?.body, { type: 6 });

    const update = requests.find((request) => request.url.endsWith("/webhooks/123/interaction-token/messages/@original"));
    assert.equal(update?.method, "PATCH");
    assert.match(update?.body.content, /狀態：✅ 已同意/u);
    const buttons = update?.body.components[0].components;
    assert.equal(buttons[0].disabled, true);
    assert.equal(buttons[1].disabled, true);
    assert.notEqual(buttons[0].custom_id, buttons[1].custom_id);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
