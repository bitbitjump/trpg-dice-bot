import assert from "node:assert/strict";
import test from "node:test";
import { emptyProfile } from "../src/profile/model.ts";
import { DiscordProfileStore } from "../src/profile/store.ts";

test("五癮檔案以 Discord JSON 附件保存、讀取與刪除", async () => {
  const originalFetch = globalThis.fetch;
  let stored = "";
  let deleted = false;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/users/@me/channels")) return Response.json({ id: "dm-1" });
    if (url.includes("/channels/dm-1/messages?") && !stored) return Response.json([]);
    if (url.includes("/channels/dm-1/messages?") && stored) {
      return Response.json([{
        id: "message-1",
        content: "TRPG_PROFILE:v1",
        attachments: [{ filename: "trpg-profile.json", url: "https://cdn.test/profile", size: stored.length }],
      }]);
    }
    if (url === "https://cdn.test/profile") return new Response(stored, { status: 200 });
    if (url.endsWith("/channels/dm-1/messages") && init?.method === "POST") {
      const form = init.body as FormData;
      assert.equal(JSON.parse(String(form.get("payload_json"))).content, "TRPG_PROFILE:v1");
      stored = await (form.get("files[0]") as Blob).text();
      return Response.json({ id: "message-new" });
    }
    if (url.endsWith("/channels/dm-1/messages/message-1") && init?.method === "DELETE") {
      deleted = true;
      stored = "";
      return new Response(null, { status: 204 });
    }
    throw new Error(`未預期的請求：${url}`);
  };

  try {
    const store = new DiscordProfileStore("token");
    const saved = await store.save("42", emptyProfile("測試者"));
    assert.equal(saved.nickname, "測試者");
    assert.ok(saved.updatedAt);
    const loaded = await store.load("42");
    assert.equal(loaded?.nickname, "測試者");
    assert.equal(await store.delete("42"), true);
    assert.equal(deleted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
