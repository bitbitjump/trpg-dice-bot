import assert from "node:assert/strict";
import test from "node:test";
import wakeWorker, { type WakeWorkerContext, type WakeWorkerEnv } from "../wake-worker/src/index.ts";

test("wake worker 驗證 Discord 簽章並回覆 PONG", async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKey = await crypto.subtle.exportKey("raw", keys.publicKey);
  const env = { DISCORD_APPLICATION_ID: "123", RENDER_INTERACTIONS_URL: "https://example.com/api/interactions", DISCORD_PUBLIC_KEY: hex(publicKey), RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async () => undefined } };
  const response = await wakeWorker.fetch(await signedRequest('{"type":1,"application_id":"123"}', keys.privateKey), env, context());

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { type: 1 });
});

test("wake worker 健康端點公布目前喚醒流程版本", async () => {
  const response = await wakeWorker.fetch(new Request("https://wake.example/healthz"), {} as WakeWorkerEnv, context());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, mode: "same-bot-interactions", version: "2.5.0" });
});

test("wake worker 拒絕偽造請求", async () => {
  const env = { DISCORD_APPLICATION_ID: "123", RENDER_INTERACTIONS_URL: "https://example.com/api/interactions", DISCORD_PUBLIC_KEY: "00".repeat(32), RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async () => undefined } };
  const request = new Request("https://wake.example/", {
    method: "POST",
    headers: { "X-Signature-Ed25519": "00".repeat(64), "X-Signature-Timestamp": "123" },
    body: '{"type":1}',
  });
  const response = await wakeWorker.fetch(request, env, context());
  assert.equal(response.status, 401);
});

test("已 READY 仍更新一次主服務啟用狀態，避免部署前舊程序吃掉喚醒意圖", async (context) => {
  let posts = 0, acked = false;
  context.mock.method(globalThis, "fetch", async (_input, init) => {
    if (init?.method === "POST") { posts++; return Response.json({ ok: true }, { status: 202 }); }
    return Response.json({ ok: true, gateway_ready: true, revision: "old", uptime_seconds: 50 });
  });
  await wakeWorker.queue({ messages: [{ body: { requestedAt: Date.now() }, attempts: 1, ack() { acked = true; }, retry() { assert.fail("already ready"); } }] },
    { RENDER_WAKE_URL: "https://example.com/api/wake" } as WakeWorkerEnv);
  assert.equal(posts, 1); assert.equal(acked, true);
});

test("/wake 私密回覆、排入一次性 Queue，consumer 才敲 Render", async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKey = await crypto.subtle.exportKey("raw", keys.publicKey);
  const queued: Array<{ requestedAt: number; replyToken?: string }> = [];
  const env: WakeWorkerEnv = {
    DISCORD_APPLICATION_ID: "123", RENDER_INTERACTIONS_URL: "https://example.com/api/interactions",
    DISCORD_PUBLIC_KEY: hex(publicKey),
    RENDER_WAKE_URL: "https://example.com/api/wake",
    WAKE_QUEUE: { send: async (message) => { queued.push(message); } },
  };
  const pending: Promise<unknown>[] = [];
  const originalFetch = globalThis.fetch;
  const requests: Request[] = [];
  globalThis.fetch = async (input, init) => {
    assert.equal(init?.redirect, "manual", "Cloudflare Workers rejects redirect:error before any request is sent");
    const request = new Request(input, init);
    requests.push(request);
    if (request.method === "GET") {
      const healthChecks = requests.filter((item) => item.method === "GET").length;
      return Response.json({ ok: true, gateway_ready: healthChecks === 3 });
    }
    if (request.method === "POST") return Response.json({ ok: true }, { status: 202 });
    assert.match((await request.json()).content, /骰塔已上線/u);
    return Response.json({ id: "1" });
  };

  try {
    const response = await wakeWorker.fetch(
      await signedRequest(JSON.stringify({ type: 2, application_id: "123", id: snowflake(), token: "test-token", data: { name: "wake" } }), keys.privateKey),
      env,
      { waitUntil: (promise) => pending.push(promise) },
    );
    const payload = await response.json() as { type: number; data: { flags: number; content: string } };
    assert.equal(payload.type, 4);
    assert.equal(payload.data.flags, 64);
    assert.match(payload.data.content, /約一分鐘/u);
    assert.match(payload.data.content, /dice-tower-bitbitjump-oregon\.onrender\.com/u);
    assert.doesNotMatch(payload.data.content, /dice-tower-bitbitjump\.onrender\.com/u);
    await Promise.all(pending);
    assert.equal(requests.length, 0);
    assert.equal(queued.length, 1);
    let acknowledged = false;
    await wakeWorker.queue({ messages: [{ body: queued[0]!, attempts: 1, ack: () => { acknowledged = true; }, retry: () => assert.fail("unexpected retry") }] }, env);
    assert.equal(acknowledged, true);
    assert.deepEqual(requests.map((request) => [request.method, request.url]), [
      ["GET", "https://example.com/healthz"], ["POST", env.RENDER_WAKE_URL],
      ["GET", "https://example.com/healthz"], ["GET", "https://example.com/healthz"],
      ["PATCH", "https://discord.com/api/v10/webhooks/123/test-token/messages/@original"],
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("喚醒 Queue 對逾期請求不敲門，Render 失敗有限退避", async (context) => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  let acknowledgements = 0;
  let retries = 0;
  let now = Date.now();
  context.mock.method(Date, "now", () => now);
  context.mock.method(globalThis, "setTimeout", (callback: () => void, delay: number) => { now += delay; queueMicrotask(callback); });
  globalThis.fetch = async () => { requests++; return new Response("Render loading", { status: 503 }); };
  const env: WakeWorkerEnv = { DISCORD_APPLICATION_ID: "123", RENDER_INTERACTIONS_URL: "https://example.com/api/interactions", DISCORD_PUBLIC_KEY: "", RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async () => undefined } };
  const message = (requestedAt: number) => ({ body: { requestedAt }, attempts: 1, ack: () => { acknowledgements++; }, retry: (options: { delaySeconds: number }) => { assert.equal(options.delaySeconds, 20); retries++; } });
  try {
    await wakeWorker.queue({ messages: [message(Date.now() - 6 * 60_000)] }, env);
    assert.equal(requests, 0);
    assert.equal(acknowledgements, 1);
    await wakeWorker.queue({ messages: [message(Date.now()), message(Date.now())] }, env);
    assert.ok(requests > 2 && requests <= 16, "載入中應有限退避等待，不是立刻放棄或密集輪詢");
    assert.equal(retries, 2);
  } finally { globalThis.fetch = originalFetch; }
});

function context(): WakeWorkerContext {
  return { waitUntil: () => undefined };
}

test("冷啟動先回 503、載入頁、網路錯誤及非 JSON，仍等到應用啟動再喚醒", async (context) => {
  let now = Date.now();
  context.mock.method(Date, "now", () => now);
  context.mock.method(globalThis, "setTimeout", (callback: () => void, delay: number) => { now += delay; queueMicrotask(callback); });
  let healthChecks = 0, wakePosts = 0, patches = 0, acked = false;
  const replies: string[] = [];
  context.mock.method(globalThis, "fetch", async (_input, init) => {
    if (init?.method === "PATCH") {
      patches++;
      replies.push(JSON.parse(String(init.body)).content);
      return Response.json({ id: "original" });
    }
    if (init?.method === "POST") { wakePosts++; assert.equal(healthChecks, 5); return Response.json({ ok: true }, { status: 202 }); }
    healthChecks++;
    if (healthChecks === 1) return new Response("Starting", { status: 503 });
    if (healthChecks === 2) return new Response("<html>Application loading</html>", { headers: { "Content-Type": "text/html" } });
    if (healthChecks === 3) throw new TypeError("Connection reset during deploy");
    if (healthChecks === 4) return new Response("Not JSON", { headers: { "Content-Type": "application/json" } });
    return Response.json({ ok: true, gateway_ready: healthChecks >= 7, revision: "new", uptime_seconds: healthChecks - 5 });
  });
  await wakeWorker.queue({ messages: [{ body: { requestedAt: now, replyToken: "test" }, attempts: 1,
    ack: () => { acked = true; }, retry: () => assert.fail("同一次有剩餘時限，不應提早放棄") }] },
    { DISCORD_APPLICATION_ID: "123", RENDER_WAKE_URL: "https://example.com/api/wake" } as WakeWorkerEnv);
  assert.equal(wakePosts, 1);
  assert.equal(patches, 1);
  assert.equal(acked, true);
  assert.match(replies[0], /已上線/u);
});

test("喚醒中部署換版或同版重啟，會喚醒新進程；同進程只送一次 POST", async (context) => {
  let now = Date.now();
  context.mock.method(Date, "now", () => now);
  context.mock.method(globalThis, "setTimeout", (callback: () => void, delay: number) => { now += delay; queueMicrotask(callback); });
  for (const revisions of [["old", "new"], ["same", "same"]]) {
    const states = [
      { revision: revisions[0], uptime_seconds: 40 }, { revision: revisions[0], uptime_seconds: 41 },
      { revision: revisions[1], uptime_seconds: 1 }, { revision: revisions[1], uptime_seconds: 2 },
    ];
    let polls = 0, posts = 0, patches = 0;
    context.mock.method(globalThis, "fetch", async (_input, init) => {
      if (init?.method === "POST") { posts++; return Response.json({ ok: true }, { status: 202 }); }
      if (init?.method === "PATCH") { patches++; assert.match(JSON.parse(String(init.body)).content, /已上線/u); return Response.json({}); }
      const state = states[polls++] ?? states.at(-1);
      return Response.json({ ok: true, gateway_ready: polls > states.length, ...state });
    });
    await wakeWorker.queue({ messages: [{ body: { requestedAt: now, replyToken: "test" }, attempts: 1,
      ack() {}, retry: () => assert.fail("新進程應重新接受喚醒") }] },
      { DISCORD_APPLICATION_ID: "123", RENDER_WAKE_URL: "https://example.com/api/wake" } as WakeWorkerEnv);
    assert.equal(posts, 2);
    assert.equal(patches, 1);
  }
});

async function signedRequest(body: string, privateKey: CryptoKey): Promise<Request> {
  const timestamp = String(Math.floor(Date.now() / 1_000));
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

function snowflake(now = Date.now()): string { return ((BigInt(now) - 1_420_070_400_000n) << 22n).toString(); }

test("同一隻的所有一般指令、按鈕和 modal 原樣轉送，回空 202 不搶 ACK", async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKey = await crypto.subtle.exportKey("raw", keys.publicKey);
  const env: WakeWorkerEnv = { DISCORD_APPLICATION_ID: "123", DISCORD_PUBLIC_KEY: hex(publicKey), RENDER_INTERACTIONS_URL: "https://example.com/api/interactions", RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async () => assert.fail("warm requests must not enqueue") } };
  const originalFetch = globalThis.fetch;
  try {
    for (const type of [2, 3, 5]) {
      const body = JSON.stringify({ type, application_id: "123", id: snowflake(), token: "secret", data: { name: "cc", custom_id: "modal" } });
      globalThis.fetch = async (input, init) => {
        assert.equal(String(input), env.RENDER_INTERACTIONS_URL);
        assert.equal(init?.body, body);
        assert.equal(new Headers(init?.headers).get("X-Signature-Ed25519")?.length, 128);
        assert.ok(Number(new Headers(init?.headers).get("X-Dice-Deliver-By")) > Date.now());
        assert.equal(init?.redirect, "manual");
        return new Response(null, { status: 202 });
      };
      const response = await wakeWorker.fetch(await signedRequest(body, keys.privateKey), env, context());
      assert.equal(response.status, 202);
      assert.equal(await response.text(), "");
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("冷啟動不重送原操作；Queue 只有時間戳，偽造、過期或別隻 app 不轉送", async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKey = await crypto.subtle.exportKey("raw", keys.publicKey);
  const queued: unknown[] = [];
  const pending: Promise<unknown>[] = [];
  const env: WakeWorkerEnv = { DISCORD_APPLICATION_ID: "123", DISCORD_PUBLIC_KEY: hex(publicKey), RENDER_INTERACTIONS_URL: "https://example.com/api/interactions", RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async (message) => { queued.push(message); } } };
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(null, { status: 409 }); };
  try {
    const body = { type: 2, application_id: "123", id: snowflake(), token: "private", data: { name: "cc" } };
    const response = await wakeWorker.fetch(await signedRequest(JSON.stringify(body), keys.privateKey), env, { waitUntil: (promise) => pending.push(promise) });
    const payload = await response.json() as any;
    assert.equal(payload.data.flags, 64);
    assert.match(payload.data.content, /請勿連點/u);
    await Promise.all(pending);
    assert.equal(calls, 1);
    assert.deepEqual(Object.keys(queued[0] as object), ["requestedAt"]);
    assert.equal((await wakeWorker.fetch(await signedRequest(JSON.stringify({ ...body, id: snowflake(Date.now() - 10_000) }), keys.privateKey), env, context())).status, 409);
    assert.equal((await wakeWorker.fetch(await signedRequest(JSON.stringify({ ...body, application_id: "other" }), keys.privateKey), env, context())).status, 403);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test("Queue 無法接受時仍即時 ACK，不謊稱已送出，也不洩漏失敗內容", async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const env = { DISCORD_APPLICATION_ID: "123", DISCORD_PUBLIC_KEY: hex(await crypto.subtle.exportKey("raw", keys.publicKey)), RENDER_INTERACTIONS_URL: "https://example.com/api/interactions", RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async () => { throw new Error("quota"); } } };
  const pending: Promise<unknown>[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith("https://example.com/")) throw new Error("cold boot");
    const content = JSON.parse(String(init?.body)).content;
    assert.match(content, /骰塔還沒上線/u);
    assert.doesNotMatch(content, /quota|private|cold boot/u);
    return new Response(null, { status: 204 });
  };
  try {
    const response = await wakeWorker.fetch(await signedRequest(JSON.stringify({ type: 2, application_id: "123", id: snowflake(), token: "private", data: { name: "wake" } }), keys.privateKey), env, { waitUntil: (promise) => pending.push(promise) });
    const payload = await response.json() as any;
    assert.match(payload.data.content, /正在喚醒/u);
    assert.doesNotMatch(payload.data.content, /quota|private/u);
    await Promise.all(pending);
  } finally { globalThis.fetch = original; }
});

test("/wake ACK 完全不等待慢速 Queue；只排喚醒時間和編輯本則訊息的短效權杖", async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const queued: unknown[] = [];
  const pending: Promise<unknown>[] = [];
  const env: WakeWorkerEnv = { DISCORD_APPLICATION_ID: "123", DISCORD_PUBLIC_KEY: hex(await crypto.subtle.exportKey("raw", keys.publicKey)), RENDER_INTERACTIONS_URL: "https://example.com/api/interactions", RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async (message) => { await blocked; queued.push(message); } } };
  const request = await signedRequest(JSON.stringify({ type: 2, application_id: "123", id: snowflake(), token: "never-store", data: { name: "wake" } }), keys.privateKey);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = await Promise.race([
      wakeWorker.fetch(request, env, { waitUntil: (promise) => pending.push(promise) }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("ACK waited for Queue")), 200); }),
    ]);
    assert.equal(response.status, 200);
    const payload = await response.json() as any;
    assert.equal(payload.type, 4);
    assert.equal(payload.data.flags, 64);
    assert.deepEqual(queued, []);
    assert.equal(pending.length, 1);
    release();
    await Promise.all(pending);
    assert.equal(queued.length, 1);
    assert.deepEqual(Object.keys(queued[0] as object), ["requestedAt", "replyToken"]);
  } finally { clearTimeout(timer); release(); }
});

test("Workers runtime redirect contract: wake/interaction never follow 3xx to another host", async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const queued: unknown[] = [];
  const env: WakeWorkerEnv = { DISCORD_APPLICATION_ID: "123", DISCORD_PUBLIC_KEY: hex(await crypto.subtle.exportKey("raw", keys.publicKey)), RENDER_INTERACTIONS_URL: "https://example.com/api/interactions", RENDER_WAKE_URL: "https://example.com/api/wake", WAKE_QUEUE: { send: async (message) => { queued.push(message); } } };
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let retries = 0;
  globalThis.fetch = async (_input, init) => {
    calls++;
    // The actual Workers runtime rejects 'error'; Node fetch alone does not expose this regression.
    if (init?.redirect === "error") throw new TypeError("Invalid redirect value");
    assert.equal(init?.redirect, "manual");
    return new Response(null, { status: 302, headers: { Location: "https://untrusted.example/" } });
  };
  try {
    await wakeWorker.queue({ messages: [{ body: { requestedAt: Date.now() }, attempts: 1, ack: () => assert.fail("redirect must not count as accepted"), retry: () => { retries++; } }] }, env);
    assert.equal(calls, 1);
    assert.equal(retries, 1);
    const response = await wakeWorker.fetch(await signedRequest(JSON.stringify({ type: 2, application_id: "123", id: snowflake(), token: "private", data: { name: "r" } }), keys.privateKey), env, context());
    assert.equal(response.status, 200);
    assert.match((await response.json() as any).data.content, /未能確認送達/u);
    assert.equal(calls, 2, "must not follow the redirect or repeat the interaction");
    assert.equal(queued.length, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test("原回覆尚未建立的404會重試編輯，不會當作成功後放棄", async () => {
  const original=globalThis.fetch;let patches=0,acked=false;
  globalThis.fetch=async(input,init)=>{
    if(init?.method!=="PATCH") return Response.json({ok:true,gateway_ready:true});
    patches++;assert.match(String(input),/\/messages\/@original$/u);
    return patches===1?Response.json({code:10008,message:"Unknown Message"},{status:404}):Response.json({id:"reply"});
  };
  const env={DISCORD_APPLICATION_ID:"123",RENDER_WAKE_URL:"https://example.com/api/wake"} as WakeWorkerEnv;
  try {
    await wakeWorker.queue({messages:[{body:{requestedAt:Date.now(),replyToken:"test"},attempts:1,ack:()=>{acked=true},retry:()=>assert.fail("短暫404應在本次編輯重試內恢復")}]},env);
    assert.equal(patches,2);assert.equal(acked,true);
  } finally {globalThis.fetch=original}
});

test("Discord限流依retry_after延後更新原訊息，不連發新訊息", async () => {
 const original=globalThis.fetch;let patches=0,delay=0;
 globalThis.fetch=async(_input,init)=>{
  if(init?.method!=="PATCH")return Response.json({ok:true,gateway_ready:true});
  patches++;return Response.json({retry_after:31.2},{status:429});
 };
 try {
  await wakeWorker.queue({messages:[{body:{requestedAt:Date.now(),replyToken:"test"},attempts:1,ack:()=>assert.fail("限流不能當更新成功"),retry:({delaySeconds})=>{delay=delaySeconds}}]}, {DISCORD_APPLICATION_ID:"123",RENDER_WAKE_URL:"https://example.com/api/wake"} as WakeWorkerEnv);
  assert.equal(patches,1);assert.equal(delay,32);
 } finally {globalThis.fetch=original}
});

test("超過喚醒期限仍完成原回覆，過期短效權杖不再碰Discord", async () => {
 const original=globalThis.fetch;const methods:string[]=[];let acknowledgements=0;
 globalThis.fetch=async(_input,init)=>{methods.push(init?.method??"GET");assert.match(JSON.parse(String(init?.body)).content,/確認已逾時/u);return Response.json({id:"reply"})};
 const message=(age:number)=>({body:{requestedAt:Date.now()-age,replyToken:"test"},attempts:1,ack:()=>{acknowledgements++},retry:()=>assert.fail("unexpected retry")});
 try {
  await wakeWorker.queue({messages:[message(6*60_000),message(15*60_000)]},{DISCORD_APPLICATION_ID:"123"} as WakeWorkerEnv);
  assert.deepEqual(methods,["PATCH"]);assert.equal(acknowledgements,2);
 } finally {globalThis.fetch=original}
});

test("同批較新的工作不會讓較舊的原回覆跨過四分鐘後被略過", async () => {
 const original=globalThis.fetch,originalNow=Date.now;let now=originalNow(),patches=0,acked=0;
 Date.now=()=>now;
 const message=(requestedAt:number)=>({body:{requestedAt,replyToken:"test"},attempts:1,ack:()=>{acked++},retry:()=>assert.fail("unexpected retry")});
 const older=message(now-230_000),newer=message(now);
 globalThis.fetch=async(_input,init)=>{
  if(init?.method!=="PATCH"){now+=20_000;return Response.json({ok:true,gateway_ready:true})}
  patches++;assert.match(JSON.parse(String(init?.body)).content,/骰塔已上線/u);return Response.json({id:"reply"});
 };
 try {
  await wakeWorker.queue({messages:[older,newer]},{DISCORD_APPLICATION_ID:"123",RENDER_WAKE_URL:"https://example.com/api/wake"} as WakeWorkerEnv);
  assert.equal(patches,2);assert.equal(acked,2);
 } finally {globalThis.fetch=original;Date.now=originalNow}
});
