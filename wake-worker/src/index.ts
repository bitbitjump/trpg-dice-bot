import { interactionCreatedAt, verifyDiscordSignature } from "../../src/discord/interaction-signature.ts";

type WakeJob = { requestedAt: number; replyToken?: string };
const wakePage = "https://dice-tower-bitbitjump-oregon.onrender.com/";
const wakeFailed = `骰塔還沒上線。可用網站繼續喚醒：${wakePage}`;
const wakeReady = "✅ 骰塔已上線，可以回到聊天室使用其他指令。";
const wakeJobLifetime = 4 * 60_000;
const wakeRetryDelay = 20;
const gatewayPollInterval = 1_000;

export type WakeWorkerEnv = {
  DISCORD_PUBLIC_KEY: string;
  DISCORD_APPLICATION_ID: string;
  RENDER_WAKE_URL: string;
  RENDER_INTERACTIONS_URL: string;
  WAKE_QUEUE: { send(message: WakeJob): Promise<unknown> };
};
export type WakeWorkerContext = { waitUntil(promise: Promise<unknown>): void };
export type WakeBatch = { messages: Array<{
  body: WakeJob; attempts: number; ack(): void; retry(options: { delaySeconds: number }): void;
}> };
type Interaction = { id?: string; application_id?: string; type?: number; token?: string; data?: { name?: string } };

export default {
  async fetch(request: Request, env: WakeWorkerEnv, context: WakeWorkerContext): Promise<Response> {
    if (request.method === "GET" && new URL(request.url).pathname === "/healthz") {
      return Response.json({ ok: true, mode: "same-bot-interactions", version: "2.2.0" });
    }
    if (request.method !== "POST") return new Response("Discord interaction endpoint", { status: 405, headers: { Allow: "POST" } });
    const receivedAt = Date.now();
    const body = await request.text();
    if (new TextEncoder().encode(body).length > 256 * 1_024) return new Response(null, { status: 413 });
    const signature = request.headers.get("X-Signature-Ed25519");
    const timestamp = request.headers.get("X-Signature-Timestamp");
    if (!await verifyDiscordSignature(body, env.DISCORD_PUBLIC_KEY, signature, timestamp)) return new Response(null, { status: 401 });
    let interaction: Interaction;
    try { interaction = JSON.parse(body); } catch { return new Response(null, { status: 400 }); }
    if (!interaction || interaction.application_id !== env.DISCORD_APPLICATION_ID) return new Response(null, { status: 403 });
    if (interaction.type === 1) return Response.json({ type: 1 });
    if (![2, 3, 4, 5].includes(interaction.type ?? 0) || !interaction.id || !interaction.token) return new Response(null, { status: 400 });
    const age = receivedAt - interactionCreatedAt(interaction.id);
    if (!Number.isFinite(age) || age < -1_000 || age > 2_000) return new Response(null, { status: 409 });

    if (interaction.type === 2 && interaction.data?.name === "wake") {
      const job = { requestedAt: receivedAt, replyToken: interaction.token };
      // An HTTP Worker must acknowledge Discord before waiting on Render or Queue I/O.
      context.waitUntil(Promise.resolve().then(() => env.WAKE_QUEUE.send(job)).catch(async () => {
        const ready = await wakeRender(env, 15_000).catch(() => false);
        await editWakeReply(env, job, ready ? wakeReady : wakeFailed).catch(() => console.error("Wake status update failed"));
      }));
      return discordMessage(`🌤️ 正在喚醒骰塔，通常需要約一分鐘。上線後會更新這則訊息。\n[用網站喚醒](${wakePage})`);
    }

    // Do not defer every interaction here: buttons that open modals require their original type-9 ACK.
    // Forward once, unchanged and signed. The backend responds 202 and retains its existing REST callbacks.
    const deliverBy = Math.min(receivedAt + 1_500, interactionCreatedAt(interaction.id) + 2_200);
    try {
      const response = await fetch(httpsUrl(env.RENDER_INTERACTIONS_URL), {
        // Workers only supports follow/manual. Manual also prevents signed payloads following redirects.
        method: "POST", redirect: "manual", body,
        headers: {
          "Content-Type": "application/json", "X-Signature-Ed25519": signature!, "X-Signature-Timestamp": timestamp!,
          "X-Dice-Deliver-By": String(deliverBy),
        },
        signal: AbortSignal.timeout(Math.max(1, receivedAt + 2_200 - Date.now())),
      });
      await response.body?.cancel();
      if (response.status === 202) return new Response(null, { status: 202 });
      // Cold/stale requests are never replayed, even after Render wakes.
    } catch { /* Network failure is ambiguous: never automatically repeat a mutation. */ }
    context.waitUntil(Promise.resolve().then(() => env.WAKE_QUEUE.send({ requestedAt: receivedAt })).catch(() => console.error("Wake enqueue failed")));
    if (interaction.type === 4) return Response.json({ type: 8, data: { choices: [] } });
    return discordMessage(`骰塔尚未就緒，或這次連線未能確認送達，正在嘗試喚醒。請稍候確認有無結果，再使用指令；修改資料的操作請勿連點。\n也可開啟：${wakePage}`);
  },

  async queue(batch: WakeBatch, env: WakeWorkerEnv): Promise<void> {
    const active = batch.messages.filter((message) => {
      if (wakeJobIsFresh(message.body)) return true;
      message.ack();
      return false;
    });
    if (!active.length) return;
    const remainingBatchTime = Math.max(...active.map(({ body }) => body.requestedAt + wakeJobLifetime - Date.now()));
    const ready = await wakeRender(env, Math.max(1, Math.min(85_000, remainingBatchTime - 5_000))).catch(() => false);
    // Edit the original replies sequentially. The initial ACK is only a receipt.
    for (const message of active) {
      const remaining = message.body.requestedAt + wakeJobLifetime - Date.now();
      const canRetry = message.attempts < 3 && remaining > (wakeRetryDelay + 5) * 1000;
      if (!ready && canRetry) {
        message.retry({ delaySeconds: wakeRetryDelay });
        continue;
      }
      try {
        await editWakeReply(env, message.body, ready ? wakeReady : wakeFailed);
        message.ack();
      } catch {
        if (canRetry) message.retry({ delaySeconds: wakeRetryDelay });
        else { console.error("Wake status update failed"); message.ack(); }
      }
    }
  },
};

function wakeJobIsFresh(job: WakeJob): boolean {
  const age = Date.now() - job?.requestedAt;
  return Number.isFinite(age) && age >= 0 && age < wakeJobLifetime;
}

async function wakeRender(env: WakeWorkerEnv, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  const wakeUrl = httpsUrl(env.RENDER_WAKE_URL);
  const healthUrl = new URL("/healthz", wakeUrl).href;
  const options = () => ({
    headers: { Accept: "application/json" },
    redirect: "manual" as const,
    signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
  });
  // Start with a GET, as the wake website does. Dispatch the POST once Render serves the app.
  const before = await fetch(healthUrl, options());
  if (await gatewayHealth(before) === true) return true;
  if (before.status >= 300 && before.status < 400) return false;
  const response = await fetch(wakeUrl, { ...options(), method: "POST" });
  const accepted = response.status === 202 && response.headers.get("content-type")?.includes("application/json");
  await response.body?.cancel();
  if (!accepted) return false;
  // Gateway READY trails the accepted POST by a few seconds. Keep this Queue
  // attempt alive inside its existing deadline instead of reporting failure and
  // making Discord wait for the next 20-second Queue retry.
  while (Date.now() < deadline) {
    if (await gatewayHealth(await fetch(healthUrl, options())) === true) return true;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(gatewayPollInterval, remaining)));
  }
  return false;
}

async function gatewayHealth(response: Response): Promise<boolean> {
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    await response.body?.cancel();
    return false;
  }
  const result = await response.json() as { ok?: boolean; gateway_ready?: boolean };
  return result?.ok === true && result.gateway_ready === true;
}

async function editWakeReply(env: WakeWorkerEnv, job: WakeJob, content: string): Promise<void> {
  if (!job.replyToken || !wakeJobIsFresh(job)) return;
  const resource = `https://discord.com/api/v10/webhooks/${encodeURIComponent(env.DISCORD_APPLICATION_ID)}/${encodeURIComponent(job.replyToken)}/messages/@original`;
  const response = await fetch(resource, {
    method: "PATCH", redirect: "manual", signal: AbortSignal.timeout(4_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
  });
  await response.body?.cancel();
  if (!response.ok && response.status !== 401 && response.status !== 404) throw new Error("Wake response edit failed");
}
function httpsUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("HTTPS required");
  return url.href;
}
function discordMessage(content: string): Response {
  return Response.json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });
}
