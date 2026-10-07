import assert from "node:assert/strict";
import test from "node:test";
import { DiscordHandlers } from "../src/discord/handlers.ts";

test("一般伺服器成員可匯入及刪除骰表", async () => {
  const originalFetch = globalThis.fetch;
  const replies: string[] = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { data?: { content?: string } };
    replies.push(body.data?.content ?? "");
    return new Response(null, { status: 204 });
  };
  const tables = {
    delete: async () => true,
  };
  const features = { handle: async () => false };
  const handlers = new DiscordHandlers(
    "token",
    "app",
    tables as never,
    {} as never,
    {} as never,
    features as never,
  );
  const base = {
    id: "interaction",
    token: "interaction-token",
    type: 2,
    guild_id: "100",
    channel_id: "200",
    member: { user: { id: "300" }, permissions: "0" },
  };

  try {
    await handlers.dispatch("INTERACTION_CREATE", {
      ...base,
      data: {
        name: "table",
        options: [{ name: "import", type: 1, options: [{ name: "name", type: 3, value: "成員骰表" }] }],
      },
    });
    await handlers.dispatch("INTERACTION_CREATE", {
      ...base,
      data: {
        name: "table",
        options: [{
          name: "delete",
          type: 1,
          options: [
            { name: "name", type: 3, value: "成員骰表" },
            { name: "confirm", type: 5, value: true },
          ],
        }],
      },
    });
    assert.match(replies[0]!, /已開始匯入/u);
    assert.match(replies[1]!, /已刪除骰表/u);
    assert.equal(replies.some((reply) => reply.includes("管理伺服器")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
