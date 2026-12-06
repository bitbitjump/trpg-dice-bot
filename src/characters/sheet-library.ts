import { createHash } from "node:crypto";
import { createDm, discordRequest, listDiscordMessages, sendChannelAttachment } from "../discord/rest.ts";

export type SheetBinding = { discordUserId?: string; spreadsheetId: string; sourceUrl: string; syncedAt: string; character: { name: string }; accessRevokedAt?: string; selections?: unknown };
type Library<T> = { version: 2; discordUserId: string; cards: T[]; activeByScope: Record<string, string | null>; sanByScope?: Record<string, number> };
type Message = { id: string; content: string; attachments: Array<{ filename: string; size: number; url: string }> };
export function sheetScope(context: { guild_id?: string; channel_id?: string }): string { return context.guild_id && context.channel_id ? `${context.guild_id}:${context.channel_id}` : "dm"; }
export function sheetCardId(binding: Pick<SheetBinding, "spreadsheetId">): string { return createHash("sha256").update(binding.spreadsheetId).digest("hex").slice(0, 24); }

/** Private user-owned library; active roles are independent in each guild/channel. */
export class SheetLibraryStore<T extends SheetBinding> {
  private readonly cache = new Map<string, Library<T>>();
  private readonly queues = new Map<string, Promise<void>>();
  private readonly token: string;
  private readonly applicationId: string;
  private readonly system: string;
  private readonly valid: (binding: T, userId: string) => boolean;
  constructor(token: string, applicationId: string, system: string, valid: (binding: T, userId: string) => boolean) {
    this.token = token; this.applicationId = applicationId; this.system = system; this.valid = valid;
  }
  private filename() { return `${this.system}-sheet-binding.json`; }
  private marker(userId: string) { return `trpg-dice-bot:${this.applicationId}:${this.system}-sheet:${userId}:v1`; }
  private selected(library: Library<T>, scope?: string): T | undefined {
    if (scope !== undefined && Object.hasOwn(library.activeByScope, scope)) return library.cards.find((card) => sheetCardId(card) === library.activeByScope[scope]);
    return library.cards.length === 1 ? library.cards[0] : undefined;
  }
  async get(userId: string, scope?: string): Promise<T | undefined> { const card = this.selected(await this.load(userId), scope); return card && structuredClone(card); }
  async list(userId: string): Promise<Array<{ id: string; binding: T }>> { return (await this.load(userId)).cards.map((binding) => ({ id: sheetCardId(binding), binding: structuredClone(binding) })); }
  async save(userId: string, binding: T, scope?: string): Promise<void> {
    await this.mutate(userId, (library) => {
      const card = { ...structuredClone(binding), discordUserId: userId };
      if (!this.valid(card, userId)) throw new Error("角卡資料格式不相容");
      const id = sheetCardId(card), index = library.cards.findIndex((item) => sheetCardId(item) === id);
      if (index >= 0) {
        const previous = library.cards[index]!;
        library.cards[index] = previous.selections !== undefined && card.selections === undefined
          ? { ...card, selections: structuredClone(previous.selections) } : card;
      } else library.cards.push(card);
      if (scope !== undefined) library.activeByScope[scope] = id;
    });
  }
  async select(userId: string, scope: string, id: string): Promise<T> {
    let selected!: T;
    await this.mutate(userId, (library) => { const card = library.cards.find((item) => sheetCardId(item) === id); if (!card) throw new Error("角卡已移除，請重新開啟選單。"); library.activeByScope[scope] = id; selected = structuredClone(card); });
    return selected;
  }
  async getSan(userId: string, scope: string, id: string): Promise<number | undefined> { return (await this.load(userId)).sanByScope?.[`${scope}/${id}`]; }
  async setSan(userId: string, scope: string, id: string, expected: number | undefined, current: number): Promise<void> {
    await this.mutate(userId, (library) => {
      if (!Number.isSafeInteger(current) || current < 0 || current > 999) throw new Error("理智值必須介於 0 到 999");
      if (!library.cards.some((card) => sheetCardId(card) === id)) throw new Error("角卡已移除，未保存理智變更。");
      const key = `${scope}/${id}`;
      if (library.sanByScope?.[key] !== expected) throw new Error("理智值已被其他操作更新，本次未重複扣除。");
      library.sanByScope ??= {}; library.sanByScope[key] = current;
    });
  }
  async delete(userId: string, scope?: string): Promise<boolean> {
    if (!await this.get(userId, scope)) return false;
    let removed = false;
    await this.mutate(userId, (library) => {
      const card = this.selected(library, scope);
      if (!card) return;
      const id = sheetCardId(card); removed = true;
      library.cards = library.cards.filter((item) => sheetCardId(item) !== id);
      for (const key of Object.keys(library.sanByScope ?? {})) if (key.endsWith(`/${id}`)) delete library.sanByScope![key];
      for (const key of Object.keys(library.activeByScope)) if (library.activeByScope[key] === id) library.activeByScope[key] = null;
      if (scope !== undefined) library.activeByScope[scope] = null;
    });
    return removed;
  }
  async markAccessRevoked(userId: string, scope?: string, id?: string): Promise<void> { await this.mutate(userId, (library) => { const card = id ? library.cards.find((item) => sheetCardId(item) === id) : this.selected(library, scope); if (card) card.accessRevokedAt = new Date().toISOString(); }); }
  private async load(userId: string): Promise<Library<T>> {
    const cached = this.cache.get(userId); if (cached) return cached;
    const dm = await createDm(this.token, userId);
    const messages = await listDiscordMessages<Message[]>(this.token, dm.id);
    const attachment = messages.find((item) => item.content === this.marker(userId) && item.attachments.some((file) => file.filename === this.filename()))?.attachments.find((file) => file.filename === this.filename());
    let library: Library<T> = { version: 2, discordUserId: userId, cards: [], activeByScope: {} };
    if (attachment) {
      if (attachment.size > 1_000_000) throw new Error("角卡資料超過安全上限");
      const response = await fetch(attachment.url, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error("暫時無法讀取角卡資料");
      const data = await response.json() as Library<T> | T;
      if (data && "version" in data && data.version === 2) library = data as Library<T>;
      else if (this.valid(data as T, userId)) library.cards = [data as T];
      else throw new Error("角卡資料格式不相容");
      if (library.discordUserId !== userId || !Array.isArray(library.cards) || !library.activeByScope || typeof library.activeByScope !== "object" || Array.isArray(library.activeByScope)
        || library.cards.some((card) => !this.valid(card, userId)) || new Set(library.cards.map(sheetCardId)).size !== library.cards.length
        || Object.values(library.activeByScope).some((id) => id !== null && (typeof id !== "string" || !library.cards.some((card) => sheetCardId(card) === id)))
        || library.sanByScope !== undefined && (!library.sanByScope || typeof library.sanByScope !== "object" || Array.isArray(library.sanByScope) || Object.values(library.sanByScope).some((value) => !Number.isSafeInteger(value) || value < 0 || value > 999))) throw new Error("角卡資料格式不相容");
    }
    this.cache.set(userId, library); return library;
  }
  private async mutate(userId: string, change: (library: Library<T>) => void): Promise<void> {
    const previous = this.queues.get(userId) ?? Promise.resolve();
    const operation = previous.then(async () => {
      const library = structuredClone(await this.load(userId)); change(library);
      const text = `${JSON.stringify(library, null, 2)}\n`;
      if (new TextEncoder().encode(text).length > 1_000_000) throw new Error("角卡資料超過安全上限，請先移除不使用的角卡。");
      const dm = await createDm(this.token, userId);
      const old = (await listDiscordMessages<Message[]>(this.token, dm.id)).filter((item) => item.content === this.marker(userId));
      await sendChannelAttachment(this.token, dm.id, this.marker(userId), this.filename(), text);
      this.cache.set(userId, library);
      for (const message of old) await discordRequest(`/channels/${dm.id}/messages/${message.id}`, { token: this.token, method: "DELETE" });
    });
    const settled = operation.catch(() => undefined); this.queues.set(userId, settled);
    try { await operation; } finally { if (this.queues.get(userId) === settled) this.queues.delete(userId); }
  }
}
