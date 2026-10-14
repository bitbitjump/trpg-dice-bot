import assert from "node:assert/strict";
import test from "node:test";
import wakeWorker, { type WakeWorkerContext, type WakeWorkerEnv } from "../wake-worker/src/index.ts";

test("wake worker 驗證 Discord 簽章並回覆 PONG", async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKey = await crypto.subtle.exportKey("raw", keys.publicKey);
  const env = { DISCORD_PUBLIC_KEY: hex(publicKey), RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async () => undefined } };
  const response = await wakeWorker.fetch(await signedRequest('{"type":1}', keys.privateKey), env, context());

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { type: 1 });
});

test("wake worker 拒絕偽造請求", async () => {
  const env = { DISCORD_PUBLIC_KEY: "00".repeat(32), RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async () => undefined } };
  const request = new Request("https://wake.example/", {
    method: "POST",
    headers: { "X-Signature-Ed25519": "00".repeat(64), "X-Signature-Timestamp": "123" },
    body: '{"type":1}',
  });
  const response = await wakeWorker.fetch(request, env, context());
  assert.equal(response.status, 401);
});

test("/wake 私密回覆、排入一次性 Queue，consumer 才敲 Render", async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKey = await crypto.subtle.exportKey("raw", keys.publicKey);
  const queued: Array<{ requestedAt: number }> = [];
  const env: WakeWorkerEnv = {
    DISCORD_PUBLIC_KEY: hex(publicKey),
    RENDER_WAKE_URL: "https://example.com/api/wake",
    WAKE_QUEUE: { send: async (message) => { queued.push(message); } },
  };
  const pending: Promise<unknown>[] = [];
  const originalFetch = globalThis.fetch;
  let wakeRequest: Request | undefined;
  globalThis.fetch = async (input, init) => {
    wakeRequest = new Request(input, init);
    return new Response('{"ok":true}', { status: 202 });
  };

  try {
    const response = await wakeWorker.fetch(
      await signedRequest('{"type":2,"guild_id":"123","data":{"name":"wake"}}', keys.privateKey),
      env,
      { waitUntil: (promise) => pending.push(promise) },
    );
    const payload = await response.json() as { type: number; data: { flags: number; content: string } };
    assert.equal(payload.type, 4);
    assert.equal(payload.data.flags, 64);
    assert.match(payload.data.content, /30～60 秒/u);
    await Promise.all(pending);
    assert.equal(wakeRequest, undefined);
    assert.equal(queued.length, 1);
    let acknowledged = false;
    await wakeWorker.queue({ messages: [{ body: queued[0]!, ack: () => { acknowledged = true; }, retry: () => assert.fail("unexpected retry") }] }, env);
    assert.equal(acknowledged, true);
    assert.equal(wakeRequest?.url, env.RENDER_WAKE_URL);
    assert.equal(wakeRequest?.method, "POST");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("喚醒 Queue 對逾期請求不敲門，Render 失敗有限退避", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  let acknowledgements = 0;
  let retries = 0;
  globalThis.fetch = async () => { requests++; return new Response("Render loading", { status: 503 }); };
  const env: WakeWorkerEnv = { DISCORD_PUBLIC_KEY: "", RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async () => undefined } };
  const message = (requestedAt: number) => ({ body: { requestedAt }, ack: () => { acknowledgements++; }, retry: (options: { delaySeconds: number }) => { assert.equal(options.delaySeconds, 60); retries++; } });
  try {
    await wakeWorker.queue({ messages: [message(Date.now() - 6 * 60_000)] }, env);
    assert.equal(requests, 0);
    assert.equal(acknowledgements, 1);
    await wakeWorker.queue({ messages: [message(Date.now()), message(Date.now())] }, env);
    assert.equal(requests, 1);
    assert.equal(retries, 2);
  } finally { globalThis.fetch = originalFetch; }
});

function context(): WakeWorkerContext {
  return { waitUntil: () => undefined };
}

async function signedRequest(body: string, privateKey: CryptoKey): Promise<Request> {
  const timestamp = "1791979200";
  const signature = await crypto.subtle.sign(
    { name: "Ed25519" },
    privateKey,
    new TextEncoder().encode(`${timestamp}${body}`),
  );
  return new Request("https://wake.example/", {
    method: "POST",
    headers: {
      "X-Signature-Ed25519": hex(signature),
      "X-Signature-Timestamp": timestamp,
    },
    body,
  });
}

function hex(value: ArrayBuffer): string {
  return [...new Uint8Array(value)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
