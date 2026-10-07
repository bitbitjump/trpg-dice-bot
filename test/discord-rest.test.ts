import assert from "node:assert/strict";
import test from "node:test";
import { discordRequest } from "../src/discord/rest.ts";

test("Discord API 暫時回傳 HTML 時會重試而非直接解析崩潰", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let userAgent = "";
  globalThis.fetch = async (_input, init) => {
    calls += 1;
    userAgent = new Headers(init?.headers).get("User-Agent") ?? "";
    if (calls === 1) return new Response("<!doctype html><title>暫時無法使用</title>", { status: 200 });
    return Response.json({ ok: true });
  };

  try {
    assert.deepEqual(await discordRequest("/test", { attempts: 2, retryDelayMs: 0 }), { ok: true });
    assert.equal(calls, 2);
    assert.match(userAgent, /^DiscordBot /u);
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

test("Cloudflare 封鎖頁會開啟熔斷且不再持續重試", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response("<!doctype html><title>Access denied | Cloudflare</title>", {
      status: 429,
      headers: { "Content-Type": "text/html; charset=UTF-8" },
    });
  };

  try {
    await assert.rejects(discordRequest("/blocked", { attempts: 3 }), /停止重試 30 分鐘/u);
    assert.equal(calls, 1);
    await assert.rejects(discordRequest("/still-blocked", { attempts: 3 }), /停止重試 30 分鐘/u);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
