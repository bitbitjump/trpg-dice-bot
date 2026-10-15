import { interactionCreatedAt, verifyDiscordSignature } from "../../src/discord/interaction-signature.ts";

export type WakeWorkerEnv = {
  DISCORD_PUBLIC_KEY: string;
  DISCORD_APPLICATION_ID: string;
  RENDER_WAKE_URL: string;
  RENDER_INTERACTIONS_URL: string;
  WAKE_QUEUE: { send(message: { requestedAt: number }): Promise<unknown> };
};
export type WakeWorkerContext = { waitUntil(promise: Promise<unknown>): void };
export type WakeBatch = { messages: Array<{
  body: { requestedAt: number }; ack(): void; retry(options: { delaySeconds: number }): void;
}> };
type Interaction = { id?: string; application_id?: string; type?: number; token?: string; data?: { name?: string } };

export default {
  async fetch(request: Request, env: WakeWorkerEnv, context: WakeWorkerContext): Promise<Response> {
    if (request.method === "GET" && new URL(request.url).pathname === "/healthz") {
      return Response.json({ ok: true, mode: "same-bot-interactions", version: "2.0.1" });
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
      // Never enqueue tokens, IDs, guild data or command content. No permanent Bot credential at the edge.
      const pending = enqueueWake(env);
      context.waitUntil(pending.catch(() => console.error("Wake enqueue failed")));
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([pending, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Queue timeout")), 1_200);
        })]);
        return discordMessage("🌤️ 已送出骰塔喚醒請求，通常需要約一分鐘，偶爾更久。這不代表已上線；請稍候再用其他指令。\n網址喚醒也保留：https://dice-tower-bitbitjump.onrender.com/");
      } catch {
        return discordMessage("暫時無法確認喚醒請求，請使用網址喚醒：https://dice-tower-bitbitjump.onrender.com/");
      } finally { clearTimeout(timer); }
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
    context.waitUntil(enqueueWake(env).catch(() => console.error("Wake enqueue failed")));
    if (interaction.type === 4) return Response.json({ type: 8, data: { choices: [] } });
    return discordMessage("骰塔尚未就緒，或這次連線未能確認送達，正在嘗試喚醒。請稍候確認有無結果，再使用指令；修改資料的操作請勿連點。\n也可開啟：https://dice-tower-bitbitjump.onrender.com/");
  },

  async queue(batch: WakeBatch, env: WakeWorkerEnv): Promise<void> {
    const active = batch.messages.filter((message) => {
      const age = Date.now() - message.body.requestedAt;
      if (!Number.isFinite(age) || age < 0 || age > 5 * 60_000) { message.ack(); return false; }
      return true;
    });
    if (!active.length) return;
    try {
      const response = await fetch(httpsUrl(env.RENDER_WAKE_URL), {
        method: "POST", headers: { "User-Agent": "dice-tower-wake-worker/2.0" },
        redirect: "manual", signal: AbortSignal.timeout(90_000),
      });
      const result = await response.json() as { ok?: boolean };
      if (response.status !== 202 || result.ok !== true) throw new Error("Wake not accepted");
      active.forEach((message) => message.ack());
    } catch {
      console.error("Render wake request failed");
      active.forEach((message) => message.retry({ delaySeconds: 60 }));
    }
  },
};

function enqueueWake(env: WakeWorkerEnv): Promise<unknown> { return env.WAKE_QUEUE.send({ requestedAt: Date.now() }); }
function httpsUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("HTTPS required");
  return url.href;
}
function discordMessage(content: string): Response {
  return Response.json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });
}
