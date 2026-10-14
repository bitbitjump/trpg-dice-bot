const DISCORD_PING = 1;
const DISCORD_APPLICATION_COMMAND = 2;
const RESPONSE_PONG = 1;
const RESPONSE_MESSAGE = 4;
const EPHEMERAL = 1 << 6;

export type WakeWorkerEnv = {
  DISCORD_PUBLIC_KEY: string;
  RENDER_WAKE_URL: string;
  WAKE_QUEUE: { send(message: { requestedAt: number }): Promise<unknown> };
};

export type WakeWorkerContext = {
  waitUntil(promise: Promise<unknown>): void;
};

export type WakeBatch = { messages: Array<{
  body: { requestedAt: number };
  ack(): void;
  retry(options: { delaySeconds: number }): void;
}> };

type DiscordInteraction = {
  type?: number;
  guild_id?: string;
  data?: { name?: string };
};

export default {
  async fetch(request: Request, env: WakeWorkerEnv, context: WakeWorkerContext): Promise<Response> {
    if (request.method !== "POST") {
      return new Response("Discord wake endpoint", {
        status: 405,
        headers: { Allow: "POST", "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    const body = await request.text();
    if (!await verifyDiscordRequest(request, body, env.DISCORD_PUBLIC_KEY)) {
      return new Response("invalid request signature", { status: 401 });
    }

    let interaction: DiscordInteraction;
    try {
      interaction = JSON.parse(body) as DiscordInteraction;
    } catch {
      return new Response("invalid json", { status: 400 });
    }

    if (interaction.type === DISCORD_PING) return discordResponse({ type: RESPONSE_PONG });

    if (interaction.type !== DISCORD_APPLICATION_COMMAND || interaction.data?.name !== "wake") {
      return discordMessage("這個小幫手只負責 `/wake`；骰塔醒來後，請回到原本的骰塔使用其他指令。");
    }

    try {
      await env.WAKE_QUEUE.send({ requestedAt: Date.now() });
      return discordMessage("🌤️ 已收到喚醒請求，通常需要約 30～60 秒。醒來後請再輸入原本想用的指令。");
    } catch {
      return discordMessage("暫時無法送出喚醒請求，請稍後再試，或使用骰塔首頁喚醒。");
    }
  },

  async queue(batch: WakeBatch, env: WakeWorkerEnv): Promise<void> {
    const active = batch.messages.filter((message) => {
      const age = Date.now() - message.body.requestedAt;
      if (!Number.isFinite(age) || age < 0 || age > 5 * 60_000) { message.ack(); return false; }
      return true;
    });
    if (!active.length) return;
    // 一批連點只敲門一次。Queue 不受 HTTP 回覆後 waitUntil 30 秒的限制。
    try {
      await wakeRender(env.RENDER_WAKE_URL);
      active.forEach((message) => message.ack());
    } catch {
      console.error("Render wake request failed");
      active.forEach((message) => message.retry({ delaySeconds: 60 }));
    }
  },
};

async function verifyDiscordRequest(request: Request, body: string, publicKeyHex: string): Promise<boolean> {
  const signatureHex = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");
  if (!signatureHex || !timestamp || !/^[0-9a-f]{64}$/iu.test(publicKeyHex) || !/^[0-9a-f]{128}$/iu.test(signatureHex)) {
    return false;
  }

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      hexBytes(publicKeyHex),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      hexBytes(signatureHex),
      new TextEncoder().encode(`${timestamp}${body}`),
    );
  } catch {
    return false;
  }
}

async function wakeRender(target: string): Promise<void> {
    const url = new URL(target);
    if (url.protocol !== "https:") throw new Error("RENDER_WAKE_URL 必須使用 HTTPS");
    const response = await fetch(url, {
      method: "POST",
      headers: { "User-Agent": "dice-tower-wake-worker/1.0" },
      redirect: "follow",
      signal: AbortSignal.timeout(90_000),
    });
    const result = await response.json() as { ok?: boolean };
    if (response.status !== 202 || result.ok !== true) throw new Error("Render 尚未接受 Gateway 喚醒請求");
}

function discordMessage(content: string): Response {
  return discordResponse({
    type: RESPONSE_MESSAGE,
    data: {
      content,
      flags: EPHEMERAL,
      allowed_mentions: { parse: [] },
    },
  });
}

function discordResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function hexBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < value.length; index += 2) {
    bytes[index / 2] = Number.parseInt(value.slice(index, index + 2), 16);
  }
  return bytes;
}
