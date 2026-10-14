import assert from "node:assert/strict";
import test from "node:test";
import { CocSheetBindingStore } from "../src/coc/sheet-binding-store.ts";
import type { CocSheetBinding } from "../src/coc/sheet-client.ts";

test("角卡綁定依 Discord user ID 隔離且可在重新建立 store 後讀回", async () => {
  const originalFetch = globalThis.fetch;
  const messages = new Map<string, Array<{ id: string; content: string; attachments: any[] }>>();
  let nextId = 1;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const dm = /\/users\/@me\/channels$/u.test(url);
    if (dm) {
      const body = JSON.parse(String(init?.body)) as { recipient_id: string };
      return json({ id: `dm-${body.recipient_id}` });
    }
    const list = /\/channels\/(dm-[^/]+)\/messages\?limit=100$/u.exec(url);
    if (list) return json(messages.get(list[1]!) ?? []);
    const send = /\/channels\/(dm-[^/]+)\/messages$/u.exec(url);
    if (send && init?.body instanceof FormData) {
      const payload = JSON.parse(String(init.body.get("payload_json"))) as { content: string };
      const blob = init.body.get("files[0]") as Blob;
      const id = String(nextId++);
      const attachmentUrl = `https://cdn.example/${send[1]}/${id}`;
      const message = { id, content: payload.content, attachments: [{ filename: "coc-sheet-binding.json", size: blob.size, url: attachmentUrl }] };
      messages.set(send[1]!, [message, ...(messages.get(send[1]!) ?? [])]);
      messages.set(attachmentUrl, [{ id: "data", content: await blob.text(), attachments: [] }]);
      return json(message);
    }
    if (url.startsWith("https://cdn.example/")) {
      const record = messages.get(url)?.[0];
      return new Response(record?.content ?? "", { status: record ? 200 : 404 });
    }
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
  }) as typeof fetch;
  try {
    const a = binding("角色A", 60);
    const b = binding("角色B", 75);
    const first = new CocSheetBindingStore("token", "app");
    await first.save("100", a);
    await first.save("200", b);
    const restarted = new CocSheetBindingStore("token", "app");
    assert.equal((await restarted.get("100"))?.character.name, "角色A");
    assert.equal((await restarted.get("200"))?.character.values[0]?.value, 75);
    assert.equal((await restarted.get("100"))?.discordUserId, "100");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function binding(name: string, value: number): CocSheetBinding {
  return {
    spreadsheetId: "12345678901234567890",
    sourceUrl: "https://docs.google.com/spreadsheets/d/12345678901234567890/edit",
    syncedAt: "2026-10-14T00:00:00.000Z",
    character: {
      template: "coc7_auto_v3",
      name,
      values: [{ name: "力量", aliases: ["STR"], value, kind: "attribute" }],
      summary: {},
    },
  };
}

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
}
