import assert from "node:assert/strict";
import test from "node:test";
import { discordRequest } from "../src/discord/rest.ts";

test("Discord API 暫時回傳 HTML 時會重試而非直接解析崩潰", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) return new Response("<!doctype html><title>暫時無法使用</title>", { status: 200 });
    return Response.json({ ok: true });
  };

  try {
    assert.deepEqual(await discordRequest("/test", { attempts: 2, retryDelayMs: 0 }), { ok: true });
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Discord API 持續回傳 HTML 時提供可讀錯誤", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("<!doctype html><title>暫時無法使用</title>", { status: 200 });

  try {
    await assert.rejects(
      discordRequest("/test", { attempts: 1, retryDelayMs: 0 }),
      /Discord API 回傳非 JSON 內容/u,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
