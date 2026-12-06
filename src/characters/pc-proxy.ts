import { discordRequest } from "../discord/rest.ts";
import type { PcProfile } from "./pc-types.ts";
type Channel = { id: string; guild_id: string; type: number; parent_id?: string; permission_overwrites?: Array<{ id: string; type: number; allow: string; deny: string }> };
type Hook = { id: string; token?: string; type: number; user?: { id: string }; application_id?: string };
type CachedHook = { hook: Hook; permissions: bigint; expires: number };
const VIEW = 1n << 10n, SEND = 1n << 11n, MANAGE_MESSAGES = 1n << 13n, MANAGE_WEBHOOKS = 1n << 29n, THREAD_SEND = 1n << 38n;
export function channelPermissions(guild: string, member: { roles: string[] }, roles: Array<{ id: string; permissions: string }>, channel: Channel, bot: string): bigint {
  const ids = new Set([guild, ...member.roles]);
  let bits = roles.filter((role) => ids.has(role.id)).reduce((value, role) => value | BigInt(role.permissions), 0n);
  if (bits & 8n) return (1n << 53n) - 1n;
  const all = channel.permission_overwrites ?? [], everyone = all.find((o) => o.id === guild && o.type === 0);
  if (everyone) bits = (bits & ~BigInt(everyone.deny)) | BigInt(everyone.allow);
  const combined = all.filter((o) => o.type === 0 && o.id !== guild && ids.has(o.id));
  const deny = combined.reduce((value, o) => value | BigInt(o.deny), 0n), allow = combined.reduce((value, o) => value | BigInt(o.allow), 0n);
  bits = (bits & ~deny) | allow;
  const own = all.find((o) => o.type === 1 && o.id === bot);
  return own ? (bits & ~BigInt(own.deny)) | BigInt(own.allow) : bits;
}

export class PcProxy {
  private readonly token: string; private readonly app: string;
  private readonly hooks = new Map<string, CachedHook>();
  private readonly preparing = new Map<string, Promise<CachedHook>>();
  constructor(token: string, app: string) { this.token = token; this.app = app; }
  async send(message: { id: string; guild_id: string; channel_id: string; content: string; author: { id: string } }, profile: PcProfile, speech: string): Promise<void> {
    const original = await discordRequest<{ content: string; author: { id: string }; attachments?: unknown[] }>(`/channels/${message.channel_id}/messages/${message.id}`, { token: this.token });
    if (original.author.id !== message.author.id || original.content !== message.content) throw new Error("原訊息已變更，請重新送出 pc 指令。");
    if (original.attachments?.length) throw new Error("目前 pc 只處理純文字；有附件的原訊息會保留。");
    const current = await discordRequest<Channel>(`/channels/${message.channel_id}`, { token: this.token });
    if (current.guild_id !== message.guild_id) throw new Error("角色發言的伺服器不符。");
    const thread = [10, 11, 12].includes(current.type);
    const parent = thread && current.parent_id ? await discordRequest<Channel>(`/channels/${current.parent_id}`, { token: this.token }) : current;
    if (parent.guild_id !== message.guild_id || ![0, 5, 15, 16].includes(parent.type)) throw new Error("此頻道尚不支援角色發言。");
    const key = `${message.guild_id}:${parent.id}`;
    const required = VIEW | MANAGE_MESSAGES | MANAGE_WEBHOOKS | (thread ? THREAD_SEND : SEND);
    const missing = "請伺服器管理員在此頻道授予骰塔「管理 Webhook」「管理訊息」與發言權限，再使用 pc。原訊息已保留。";
    let cached = this.hooks.get(key);
    if (!cached || cached.expires < Date.now()) {
      let pending = this.preparing.get(key);
      if (!pending) { pending = (async () => {
      const [member, roles] = await Promise.all([
        discordRequest<{ roles: string[] }>(`/guilds/${message.guild_id}/members/${this.app}`, { token: this.token }),
        discordRequest<Array<{ id: string; permissions: string }>>(`/guilds/${message.guild_id}/roles`, { token: this.token }),
      ]);
      const permissions = channelPermissions(message.guild_id, member, roles, parent, this.app);
      if ((permissions & required) !== required) throw new Error(missing);
      const hooks = await discordRequest<Hook[]>(`/channels/${parent.id}/webhooks`, { token: this.token });
      const hook = hooks.find((h) => h.type === 1 && h.token && (h.user?.id === this.app || h.application_id === this.app))
        ?? await discordRequest<Hook>(`/channels/${parent.id}/webhooks`, { token: this.token, method: "POST", attempts: 1, body: { name: "骰塔角色發言" } });
      if (!hook.token) throw new Error("無法建立角色發言入口，原訊息已保留。");
      const ready = { hook, permissions, expires: Date.now() + 30_000 }; this.hooks.set(key, ready);
      if (this.hooks.size > 256) this.hooks.delete(this.hooks.keys().next().value!);
      return ready;
      })(); this.preparing.set(key, pending); }
      try { cached = await pending; } finally { if (this.preparing.get(key) === pending) this.preparing.delete(key); }
    }
    if ((cached.permissions & required) !== required) throw new Error(missing);
    const { hook } = cached;
    const query = new URLSearchParams({ wait: "true", ...(thread ? { thread_id: message.channel_id } : {}) });
    // Webhook sends have no reliable idempotency key: never retry an ambiguous send.
    let posted: { id: string };
    try { posted = await discordRequest<{ id: string }>(`/webhooks/${hook.id}/${hook.token}?${query}`, { method: "POST", attempts: 1,
      body: { content: speech, username: profile.name, ...(profile.avatarUrl ? { avatar_url: profile.avatarUrl } : {}), allowed_mentions: { parse: [] } } }); }
    catch { this.hooks.delete(key); throw new Error("角色發言未確認送達，原訊息尚未移除；若已看到角色發言，請勿重送。"); }
    try { await discordRequest(`/channels/${message.channel_id}/messages/${message.id}`, { token: this.token, method: "DELETE" }); }
    catch {
      let exists: boolean | undefined;
      try { await discordRequest(`/channels/${message.channel_id}/messages/${message.id}`, { token: this.token, attempts: 1 }); exists = true; }
      catch (error) { if (error instanceof Error && /^Discord API 404\b/u.test(error.message)) exists = false; }
      if (exists === false) return;
      if (exists) {
        try { await discordRequest(`/webhooks/${hook.id}/${hook.token}/messages/${posted.id}${thread ? `?thread_id=${message.channel_id}` : ""}`, { method: "DELETE" }); }
        catch { throw new Error("角色發言已送出，但無法移除原文；請手動核對這兩則訊息，勿重送。"); }
        throw new Error("無法移除原文，已撤回角色副本；原訊息保留，請確認管理訊息權限。");
      }
      throw new Error("角色發言已送出，原文移除狀態無法確認；請核對畫面，勿重送。");
    }
  }
}
