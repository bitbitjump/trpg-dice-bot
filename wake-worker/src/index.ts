const DISCORD_PING = 1;
const DISCORD_APPLICATION_COMMAND = 2;
const RESPONSE_PONG = 1;
const RESPONSE_MESSAGE = 4;
const EPHEMERAL = 1 << 6;

export type WakeWorkerEnv = {
  DISCORD_PUBLIC_KEY: string;
  RENDER_WAKE_URL: string;
};

export type WakeWorkerContext = {
  waitUntil(promise: Promise<unknown>): void;
};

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

    context.waitUntil(wakeRender(env.RENDER_WAKE_URL));
    return discordMessage("🌤️ 正在叫醒骰塔，通常需要約 30～60 秒。醒來後請再輸入原本想用的指令。");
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
  try {
    const url = new URL(target);
    if (url.protocol !== "https:") throw new Error("RENDER_WAKE_URL 必須使用 HTTPS");
    await fetch(url, {
      method: "POST",
      headers: { "User-Agent": "dice-tower-wake-worker/1.0" },
      redirect: "follow",
    });
  } catch (error) {
    console.error("Render wake request failed", error instanceof Error ? error.message : String(error));
  }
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
