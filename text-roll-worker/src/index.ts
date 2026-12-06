import { DurableObject } from "cloudflare:workers";
import { isSnowflake, textRollScope, textRollScopes } from "../../src/discord/text-roll-scope.ts";
import { readGuildSnapshot, SYNC_PATH, type GuildSnapshot } from "../../src/discord/text-roll-approvals.ts";
import { TextRollGateway } from "./gateway.ts";
import { TextRollReceiver } from "./receiver.ts";
import { forwardShortcut } from "../../src/coc/shortcut-bridge.ts";
import { RUNTIME_ACTIVITY_PATH, readActivity } from "../../src/runtime-activity.ts";
import { RenderActivityTouch } from "../../src/render-activity.ts";

type Env = {
  DICE_GATEWAY: { getByName(name: string): { fetch(request: Request): Promise<Response> } };
  DICE_GATEWAY_MODE?: string;
  DISCORD_APPLICATION_ID?: string;
  DISCORD_TOKEN?: string;
  TEXT_ROLL_CHANNELS?: string;
  RENDER_PUBLIC_URL?: string;
};

const OBJECT_NAME = "discord-text-roll-singleton";
const INTERNAL_URL = "https://text-roll.internal";

export class DiceGateway extends DurableObject {
  private readonly settings: Env;
  private gateway?: TextRollGateway;
  private receiver?: TextRollReceiver;
  private readonly mode: "probe" | "live" | "off";
  private readonly scopes: Set<string>;
  private snapshot?: GuildSnapshot;
  private approvedGuilds = new Set<string>();
  private disabledScopes = new Set<string>();
  private disabledGuilds = new Set<string>();
  private lastActiveAt = 0;
  private renderActiveAt = 0;
  private readonly renderActivity?: RenderActivityTouch;

  constructor(ctx: ConstructorParameters<typeof DurableObject>[0], env: Env) {
    super(ctx, env);
    this.settings = env;
    if (env.RENDER_PUBLIC_URL) this.renderActivity = new RenderActivityTouch(env.RENDER_PUBLIC_URL, 30_000, fetch, (work) => ctx.waitUntil(work));
    this.mode = env.DICE_GATEWAY_MODE === "probe" || env.DICE_GATEWAY_MODE === "live" ? env.DICE_GATEWAY_MODE : "off";
    this.scopes = textRollScopes(env.TEXT_ROLL_CHANNELS);
    ctx.blockConcurrencyWhile(async () => {
      this.snapshot = await ctx.storage.get<GuildSnapshot>("approved-guilds");
      this.approvedGuilds = new Set(this.snapshot?.guildIds);
      this.disabledScopes = new Set(await ctx.storage.get<string[]>("disabled-text-roll-scopes") ?? []);
      this.disabledGuilds = new Set(await ctx.storage.get<string[]>("disabled-text-roll-guilds") ?? []);
      this.lastActiveAt = await ctx.storage.get<number>("last-user-activity-at") ?? 0;
      this.renderActiveAt = await ctx.storage.get<number>("last-render-activity-at") ?? 0;
    });
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/tick" && request.method === "POST") {
      this.tick();
      return new Response(null, { status: 204 });
    }
    if (path === "/status" && request.method === "GET") {
      return Response.json({
        version: "2.0.0",
        mode: this.mode,
        ...(this.gateway?.status() ?? { ready: false, fatalCode: null }),
        guildSync: this.snapshot !== undefined,
        approvedGuilds: this.approvedGuilds.size,
        ...this.receiver?.status(),
      }, { headers: { "Cache-Control": "no-store" } });
    }
    if (path === SYNC_PATH && request.method === "POST") return this.syncGuilds(request);
    if (path === RUNTIME_ACTIVITY_PATH && request.method === "POST") {
      const token = this.settings.DISCORD_TOKEN?.trim();
      if (!token || this.mode !== "live") return new Response(null, { status: 404 });
      const activity = await readActivity(request, token);
      if (!activity) return new Response(null, { status: 401 });
      if (activity.kind === "touch") await this.recordActivity(false);
      return Response.json({ lastActiveAt: this.lastActiveAt }, { headers: { "Cache-Control": "no-store" } });
    }
    return new Response(null, { status: 404 });
  }

  private async syncGuilds(request: Request): Promise<Response> {
    const token = this.settings.DISCORD_TOKEN?.trim();
    if (this.mode !== "live" || !token) return new Response(null, { status: 404 });
    const snapshot = await readGuildSnapshot(request, token);
    if (!snapshot) return new Response(null, { status: 401 });
    return this.ctx.blockConcurrencyWhile(async () => {
      if (snapshot.timestamp <= (this.snapshot?.timestamp ?? 0)) return new Response(null, { status: 409 });
      const changed = !this.snapshot || snapshot.guildIds.length !== this.approvedGuilds.size
        || snapshot.guildIds.some((guildId) => !this.approvedGuilds.has(guildId));
      if (changed) {
        await this.ctx.storage.put("approved-guilds", snapshot);
        this.approvedGuilds = new Set(snapshot.guildIds);
      }
      this.snapshot = snapshot;
      this.tick();
      return Response.json({ ready: this.gateway?.status().ready === true }, { headers: { "Cache-Control": "no-store" } });
    });
  }

  private tick(): void {
    const token = this.settings.DISCORD_TOKEN?.trim();
    const applicationId = this.settings.DISCORD_APPLICATION_ID;
    if (this.mode === "off" || !token || !isSnowflake(applicationId)) return;
    if (!this.snapshot && this.scopes.size === 0) return;
    if (!this.gateway) {
      if (this.mode === "live") {
        this.receiver = new TextRollReceiver(token, (guildId, channelId) => this.snapshot
          ? this.approvedGuilds.has(guildId)
          : this.scopes.has(textRollScope(guildId, channelId)), undefined, Date.now, {
            isEnabled: async (guildId, channelId) => !this.disabledGuilds.has(guildId) && !this.disabledScopes.has(textRollScope(guildId, channelId)),
            setEnabled: async (guildId, channelId, enabled, scope = "channel") => {
              await this.ctx.blockConcurrencyWhile(async () => {
                if (scope === "server") {
                  const updated = new Set(this.disabledGuilds);
                  if (enabled) updated.delete(guildId); else updated.add(guildId);
                  await this.ctx.storage.put("disabled-text-roll-guilds", [...updated]);
                  this.disabledGuilds = updated;
                  return;
                }
                const updated = new Set(this.disabledScopes), key = textRollScope(guildId, channelId);
                if (enabled) updated.delete(key); else updated.add(key);
                await this.ctx.storage.put("disabled-text-roll-scopes", [...updated]);
                this.disabledScopes = updated;
              });
            },
          }, () => this.recordActivity(true), this.settings.RENDER_PUBLIC_URL ? (message) => forwardShortcut(this.settings.RENDER_PUBLIC_URL!, token, message) : undefined);
      }
      this.gateway = new TextRollGateway(token, applicationId, (message) => {
        if (this.receiver) this.ctx.waitUntil(this.receiver.handle(message).catch(() => undefined));
      });
    }
    this.gateway.tick();
  }
  private async recordActivity(notifyRender: boolean): Promise<void> {
    let send = false;
    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      send = notifyRender && now - this.renderActiveAt < 15 * 60_000;
      if (!notifyRender || send) { this.renderActiveAt = now; await this.ctx.storage.put("last-render-activity-at", now); }
      this.lastActiveAt = Math.max(this.lastActiveAt, now);
      await this.ctx.storage.put("last-user-activity-at", this.lastActiveAt);
    });
    if (send) this.renderActivity?.touch();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/healthz") {
      return env.DICE_GATEWAY.getByName(OBJECT_NAME).fetch(new Request(`${INTERNAL_URL}/status`));
    }
    if (request.method === "POST" && path === SYNC_PATH && request.headers.has("X-Dice-Signature")) {
      return env.DICE_GATEWAY.getByName(OBJECT_NAME).fetch(new Request(`${INTERNAL_URL}${SYNC_PATH}`, request));
    }
    if (request.method === "POST" && path === RUNTIME_ACTIVITY_PATH && request.headers.has("X-Dice-Activity-Signature")) {
      return env.DICE_GATEWAY.getByName(OBJECT_NAME).fetch(new Request(`${INTERNAL_URL}${RUNTIME_ACTIVITY_PATH}`, request));
    }
    return new Response(null, { status: 404 });
  },
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    if (env.DICE_GATEWAY_MODE !== "probe" && env.DICE_GATEWAY_MODE !== "live") return;
    if (!env.DISCORD_TOKEN?.trim()) return;
    await env.DICE_GATEWAY.getByName(OBJECT_NAME).fetch(new Request(`${INTERNAL_URL}/tick`, { method: "POST" }));
  },
};
