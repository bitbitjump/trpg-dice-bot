import { DurableObject } from "cloudflare:workers";
import { isSnowflake, textRollScopes } from "../../src/discord/text-roll-scope.ts";
import { TextRollGateway } from "./gateway.ts";
import { TextRollReceiver } from "./receiver.ts";

type Env = {
  DICE_GATEWAY: { getByName(name: string): { fetch(request: Request): Promise<Response> } };
  DICE_GATEWAY_MODE?: string;
  DISCORD_APPLICATION_ID?: string;
  DISCORD_TOKEN?: string;
  TEXT_ROLL_CHANNELS?: string;
};

const OBJECT_NAME = "discord-text-roll-singleton";
const INTERNAL_URL = "https://text-roll.internal";

export class DiceGateway extends DurableObject {
  private readonly settings: Env;
  private gateway?: TextRollGateway;
  private receiver?: TextRollReceiver;
  private readonly mode: "probe" | "live" | "off";

  constructor(ctx: ConstructorParameters<typeof DurableObject>[0], env: Env) {
    super(ctx, env);
    this.settings = env;
    this.mode = env.DICE_GATEWAY_MODE === "probe" || env.DICE_GATEWAY_MODE === "live" ? env.DICE_GATEWAY_MODE : "off";
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/tick" && request.method === "POST") {
      this.tick();
      return new Response(null, { status: 204 });
    }
    if (path === "/status" && request.method === "GET") {
      return Response.json({
        mode: this.mode,
        ...(this.gateway?.status() ?? { ready: false, fatalCode: null }),
        ...this.receiver?.status(),
      }, { headers: { "Cache-Control": "no-store" } });
    }
    return new Response(null, { status: 404 });
  }

  private tick(): void {
    const token = this.settings.DISCORD_TOKEN?.trim();
    const applicationId = this.settings.DISCORD_APPLICATION_ID;
    const scopes = textRollScopes(this.settings.TEXT_ROLL_CHANNELS);
    if (this.mode === "off" || !token || !isSnowflake(applicationId) || scopes.size === 0) return;
    if (!this.gateway) {
      if (this.mode === "live") this.receiver = new TextRollReceiver(token, scopes);
      this.gateway = new TextRollGateway(token, applicationId, (message) => {
        if (this.receiver) this.ctx.waitUntil(this.receiver.handle(message).catch(() => undefined));
      });
    }
    this.gateway.tick();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/healthz") return new Response(null, { status: 404 });
    // This route only reads aggregate status, never connects the bot or returns IDs or credentials.
    return env.DICE_GATEWAY.getByName(OBJECT_NAME).fetch(new Request(`${INTERNAL_URL}/status`));
  },
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    if (env.DICE_GATEWAY_MODE !== "probe" && env.DICE_GATEWAY_MODE !== "live") return;
    if (!env.DISCORD_TOKEN?.trim()) return;
    await env.DICE_GATEWAY.getByName(OBJECT_NAME).fetch(new Request(`${INTERNAL_URL}/tick`, { method: "POST" }));
  },
};
