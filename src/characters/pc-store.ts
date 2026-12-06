import { createDm, discordRequest, listDiscordMessages, sendChannelAttachment } from "../discord/rest.ts";
import { defaultPcAlias, pcAlias, pcProfile, type PcProfile, type PcSource } from "./pc-types.ts";
type Library = { version: 1; userId: string; profiles: PcProfile[] };
type Message = { id: string; content: string; attachments: Array<{ filename: string; size: number; url: string }> };
export class PcProfileStore {
  private readonly cache = new Map<string, Library>();
  private readonly queues = new Map<string, Promise<void>>();
  private readonly token: string; private readonly applicationId: string;
  constructor(token: string, applicationId: string) { this.token = token; this.applicationId = applicationId; }
  private marker(user: string) { return `trpg-dice-bot:${this.applicationId}:pc-profiles:${user}:v1`; }
  async list(user: string): Promise<PcProfile[]> { return structuredClone((await this.load(user)).profiles); }
  async get(user: string, alias: string) { return (await this.list(user)).find((p) => p.alias === pcAlias(alias)); }
  async ensureCard(user: string, name: string, source: PcSource): Promise<PcProfile> {
    const existing = (await this.list(user)).find((p) => p.source?.system === source.system && p.source.cardId === source.cardId);
    if (existing) return existing;
    let selected!: PcProfile;
    await this.mutate(user, (data) => {
      const old = data.profiles.find((p) => p.source?.system === source.system && p.source.cardId === source.cardId);
      if (old) { selected = old; return; }
      if (data.profiles.length >= 200) throw new Error("角色發言設定已滿；角卡本身仍保留。");
      const base = defaultPcAlias(name, source.cardId); let alias = base, suffix = 2;
      while (data.profiles.some((p) => p.alias === alias)) alias = `${base.slice(0, 70)}-${suffix++}`;
      selected = pcProfile({ alias, name, source }); data.profiles.push(selected);
    });
    return structuredClone(selected);
  }
  async put(user: string, input: PcProfile, previous?: PcProfile): Promise<void> {
    const profile = pcProfile(input);
    await this.mutate(user, (data) => {
      const old = previous && data.profiles.find((p) => p.alias === previous.alias);
      if (previous && JSON.stringify(old) !== JSON.stringify(previous)) throw new Error("角色設定已更新，請重新開啟面板。");
      if (data.profiles.some((p) => p.alias === profile.alias && p !== old)) throw new Error("你已使用這個呼叫詞，請改另一個或修改既有角色。");
      if (!old && data.profiles.length >= 200) throw new Error("角色設定已達 200 筆，請先移除不用的角色。");
      if (old) data.profiles.splice(data.profiles.indexOf(old), 1, profile); else data.profiles.push(profile);
    });
  }
  async remove(user: string, previous: PcProfile): Promise<void> { await this.mutate(user, (data) => {
    const index = data.profiles.findIndex((p) => p.alias === previous.alias);
    if (JSON.stringify(data.profiles[index]) !== JSON.stringify(previous)) throw new Error("角色設定已更新，請重新開啟面板。");
    data.profiles.splice(index, 1);
  }); }
  private async load(user: string): Promise<Library> {
    const cached = this.cache.get(user); if (cached) return cached;
    const dm = await createDm(this.token, user);
    const messages = await listDiscordMessages<Message[]>(this.token, dm.id);
    const file = messages.find((m) => m.content === this.marker(user))?.attachments.find((a) => a.filename === "pc-profiles.json");
    let data: Library = { version: 1, userId: user, profiles: [] };
    if (file) {
      if (file.size > 1_000_000) throw new Error("角色發言設定超過安全上限。");
      const response = await fetch(file.url, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error("暫時無法讀取你的角色設定。");
      const text = await response.text(); if (text.length > 1_000_000) throw new Error("角色設定過大。");
      data = JSON.parse(text);
      if (data.version !== 1 || data.userId !== user || !Array.isArray(data.profiles) || data.profiles.length > 200) throw new Error("角色設定格式無效。");
      data.profiles = data.profiles.map(pcProfile);
      if (new Set(data.profiles.map((p) => p.alias)).size !== data.profiles.length) throw new Error("角色呼叫詞重複。");
    }
    this.cache.set(user, data); return data;
  }
  private async mutate(user: string, change: (data: Library) => void): Promise<void> {
    const prior = this.queues.get(user) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(async () => {
      const data = structuredClone(await this.load(user)); change(data);
      const dm = await createDm(this.token, user), old = (await listDiscordMessages<Message[]>(this.token, dm.id)).filter((m) => m.content === this.marker(user));
      await sendChannelAttachment(this.token, dm.id, this.marker(user), "pc-profiles.json", JSON.stringify(data));
      this.cache.set(user, data);
      for (const message of old) await discordRequest(`/channels/${dm.id}/messages/${message.id}`, { token: this.token, method: "DELETE" });
    });
    this.queues.set(user, next);
    try { await next; } finally { if (this.queues.get(user) === next) this.queues.delete(user); }
  }
}
