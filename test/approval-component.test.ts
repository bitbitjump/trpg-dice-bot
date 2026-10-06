import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalManager } from "../src/approval-manager.ts";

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
