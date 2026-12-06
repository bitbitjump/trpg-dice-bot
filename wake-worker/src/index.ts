import { interactionCreatedAt, verifyDiscordSignature } from "../../src/discord/interaction-signature.ts";

type WakeJob = { requestedAt: number; replyToken?: string };
const wakePage = "https://dice-tower-bitbitjump-oregon.onrender.com/";
const wakeFailed = `暫時無法確認骰塔是否已上線。可用網站查看或繼續喚醒：${wakePage}`;
const wakeReady = "✅ 骰塔已上線，可以回到聊天室使用其他指令。";
const wakeJobLifetime = 4 * 60_000;
const wakeRetryDelay = 20;
const wakeReplyLifetime = 14 * 60_000;
const wakeStatusExpired = `喚醒狀態確認已逾時，請用網站查看骰塔狀態：${wakePage}`;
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
      return Response.json({ ok: true, mode: "same-bot-interactions", version: "2.5.0" });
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
    const active: WakeBatch["messages"] = [];
    const expired: WakeBatch["messages"] = [];
    for (const message of batch.messages) {
      if (wakeJobIsFresh(message.body)) active.push(message);
      else if (wakeReplyIsFresh(message.body)) expired.push(message);
      else message.ack();
    }
    // Stop waking after four minutes, but finish an editable original reply instead of abandoning it.
    for (const message of expired) {
      try { await editWakeReply(env, message.body, wakeStatusExpired); message.ack(); }
      catch (error) { retryWakeReply(message, error); }
    }
    if (!active.length) return;
    const remainingBatchTime = Math.min(...active.map(({ body }) => body.requestedAt + wakeJobLifetime - Date.now()));
    const ready = await wakeRender(env, Math.max(1, Math.min(85_000, remainingBatchTime - 5_000))).catch(() => false);
    for (const message of active) {
      const remaining = message.body.requestedAt + wakeJobLifetime - Date.now();
      if (!ready && message.attempts < 3 && remaining > (wakeRetryDelay + 5) * 1000) {
        message.retry({ delaySeconds: wakeRetryDelay });
        continue;
      }
      try {
        await editWakeReply(env, message.body, ready ? wakeReady : wakeFailed);
        message.ack();
      } catch (error) { retryWakeReply(message, error); }
    }
  },
};

function wakeJobIsFresh(job: WakeJob): boolean {
  const age = Date.now() - job?.requestedAt;
  return Number.isFinite(age) && age >= 0 && age < wakeJobLifetime;
}

function wakeReplyIsFresh(job: WakeJob): boolean {
  const age = Date.now() - job?.requestedAt;
  return Boolean(job?.replyToken) && Number.isFinite(age) && age >= 0 && age < wakeReplyLifetime;
}

class WakeReplyError extends Error {
  readonly delaySeconds: number;
  constructor(delaySeconds = wakeRetryDelay) {
    super("Wake response edit failed");
    this.delaySeconds = delaySeconds;
  }
}

function retryWakeReply(message: WakeBatch["messages"][number], error: unknown): void {
  const delaySeconds = error instanceof WakeReplyError ? error.delaySeconds : wakeRetryDelay;
  if (message.attempts < 3 && wakeReplyIsFresh(message.body)
    && message.body.requestedAt + wakeReplyLifetime - Date.now() > (delaySeconds + 5) * 1000) {
    message.retry({ delaySeconds });
  } else { console.error("Wake status update failed"); message.ack(); }
}

async function wakeRender(env: WakeWorkerEnv, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  const wakeUrl = httpsUrl(env.RENDER_WAKE_URL);
  const healthUrl = new URL("/healthz", wakeUrl).href;
  const options = () => ({
    headers: { Accept: "application/json" },
    redirect: "manual" as const,
    signal: AbortSignal.timeout(Math.max(1, Math.min(10_000, deadline - Date.now()))),
  });
  let accepted = false;
  let previous: GatewayHealth | undefined;
  let backoff = 1_000;
  // Loading pages, 503s and timeouts are startup progress, not a completed attempt.
  // Only POST after the application's own health JSON is available.
  while (Date.now() < deadline) {
    let healthy = false;
    try {
      const response = await fetch(healthUrl, options());
      if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); return false; }
      const health = await gatewayHealth(response);
      if (health) {
        healthy = true;
        // A deploy can replace the process after it accepted our first POST.
        if (previous && (health.revision !== previous.revision
          || typeof health.uptime_seconds === "number" && typeof previous.uptime_seconds === "number" && health.uptime_seconds < previous.uptime_seconds)) accepted = false;
        previous = health;
        if (!accepted && Date.now() < deadline) {
          const wake = await fetch(wakeUrl, { ...options(), method: "POST" });
          accepted = wake.status === 202 && Boolean(wake.headers.get("content-type")?.includes("application/json"));
          if (!accepted) healthy = false;
          const redirected = wake.status >= 300 && wake.status < 400;
          await wake.body?.cancel();
          if (redirected) return false;
        }
        // Even an already-ready process must renew the user activity lease.
        // Otherwise a deploy immediately after this check forgets the wake request.
        if (health.gateway_ready) return true;
      }
    } catch { /* Retry only the idempotent wake handshake, never the user's original operation. */ }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const delay = healthy ? gatewayPollInterval : (backoff = Math.min(8_000, backoff * 2));
    await new Promise((resolve) => setTimeout(resolve, Math.min(delay, remaining)));
  }
  return false;
}

type GatewayHealth = { ok: true; gateway_ready: boolean; revision?: string; uptime_seconds?: number };
async function gatewayHealth(response: Response): Promise<GatewayHealth | undefined> {
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    await response.body?.cancel();
    return undefined;
  }
  const result = await response.json() as GatewayHealth;
  return result?.ok === true && typeof result.gateway_ready === "boolean" ? result : undefined;
}

async function editWakeReply(env: WakeWorkerEnv, job: WakeJob, content: string): Promise<void> {
  if (!wakeReplyIsFresh(job)) return;
  const resource = `https://discord.com/api/v10/webhooks/${encodeURIComponent(env.DISCORD_APPLICATION_ID)}/${encodeURIComponent(job.replyToken!)}/messages/@original`;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!wakeReplyIsFresh(job)) return;
    const response = await fetch(resource, {
      method: "PATCH", redirect: "manual", signal: AbortSignal.timeout(4_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
    });
    if (response.ok) { await response.body?.cancel(); return; }
    const details = await response.json().catch(() => ({})) as { code?: number; retry_after?: number };
    // A revoked/expired webhook cannot be edited. Unknown Message can be an ACK-creation race.
    if (response.status === 401 || response.status === 404 && [10015, 10062].includes(details.code ?? 0)) return;
    if (response.status === 404 && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      continue;
    }
    const retryAfter = Number(details.retry_after);
    throw new WakeReplyError(response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.max(1, Math.ceil(retryAfter)) : wakeRetryDelay);
  }
}

function httpsUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("HTTPS required");
  return url.href;
}
function discordMessage(content: string): Response {
  return Response.json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });
}
