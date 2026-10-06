import assert from "node:assert/strict";
import test from "node:test";
import { DiscordChannelTableStore } from "../src/tables/discord-channel-table-store.ts";
import { parseDiceTable } from "../src/tables/table-parser.ts";

test("正式儲存將骰表留在各自 guild 的隱藏 Discord 頻道", async (context) => {
  const originalFetch = globalThis.fetch;
  const channels = new Map<string, Array<{ id: string; type: number; topic: string }>>();
  const messages = new Map<string, Array<Record<string, unknown>>>();
  const attachments = new Map<string, string>();
  let sequence = 0;

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith("https://cdn.test/")) {
      return new Response(attachments.get(url), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    const apiPath = new URL(url).pathname.replace("/api/v10", "");
    const guildMatch = /^\/guilds\/(\d+)\/channels$/u.exec(apiPath);
    if (guildMatch && (!init.method || init.method === "GET")) {
      return Response.json(channels.get(guildMatch[1]!) ?? []);
    }
    if (guildMatch && init.method === "POST") {
      const body = JSON.parse(String(init.body)) as { topic: string };
      const channel = { id: `channel-${guildMatch[1]}`, type: 0, topic: body.topic };
      channels.set(guildMatch[1]!, [channel]);
      return Response.json(channel);
    }
    const messageMatch = /^\/channels\/([^/]+)\/messages$/u.exec(apiPath);
    if (messageMatch && (!init.method || init.method === "GET")) {
      return Response.json(messages.get(messageMatch[1]!) ?? []);
    }
    if (messageMatch && init.method === "POST") {
      const form = init.body as FormData;
      const payload = JSON.parse(String(form.get("payload_json"))) as { content: string };
      const file = form.get("files[0]") as File;
      const attachmentUrl = `https://cdn.test/${++sequence}`;
      attachments.set(attachmentUrl, await file.text());
      const message = {
        id: String(sequence),
        content: payload.content,
        attachments: [{ filename: "dice-tables.json", size: file.size, url: attachmentUrl }],
      };
      messages.set(messageMatch[1]!, [message, ...(messages.get(messageMatch[1]!) ?? [])]);
      return Response.json(message);
    }
    throw new Error(`測試收到未預期的 request：${init.method ?? "GET"} ${url}`);
  };
  context.after(() => { globalThis.fetch = originalFetch; });

  const store = new DiscordChannelTableStore("bot-token", "999");
  const table = parseDiceTable("@dice 1d2\n#1 A\n#2 B", { commandName: "測試表" });
  await store.save("123", "user-1", table, false);

  assert.equal((await store.list("123")).length, 1);
  assert.equal((await store.list("456")).length, 0);
  assert.equal((await store.get("123", "測試表"))?.guildId, "123");
  assert.equal(channels.get("123")?.[0]?.topic, "trpg-dice-bot-storage:999:v1");
  assert.equal(channels.has("456"), false);
});
