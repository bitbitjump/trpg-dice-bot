import { createDm, discordRequest, listDiscordMessages, sendChannelAttachment } from "../discord/rest.ts";
import type { DndSheetBinding } from "./sheet-client.ts";

type DiscordMessage = { id: string; content: string; attachments: Array<{ filename: string; size: number; url: string }> };
const FILENAME = "dnd-sheet-binding.json";

export class DndSheetBindingStore {
  private readonly cache = new Map<string, DndSheetBinding | null>();
  private readonly queues = new Map<string, Promise<void>>();
  private readonly token: string;
  private readonly applicationId: string;
  constructor(token: string, applicationId: string) { this.token = token; this.applicationId = applicationId; }

  async get(userId: string): Promise<DndSheetBinding | undefined> {
    if (this.cache.has(userId)) return this.cache.get(userId) ?? undefined;
    const channel = await createDm(this.token, userId);
    const messages = await listDiscordMessages<DiscordMessage[]>(this.token, channel.id);
    const message = messages.find((item) => item.content === this.marker(userId) && item.attachments.some((file) => file.filename === FILENAME));
    if (!message) { this.cache.set(userId, null); return undefined; }
    const attachment = message.attachments.find((file) => file.filename === FILENAME)!;
    if (attachment.size > 1_000_000) throw new Error("D&D 角卡綁定資料超過安全上限");
    const response = await fetch(attachment.url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error("暫時無法讀取 D&D 角卡綁定資料");
    const binding = await response.json() as DndSheetBinding;
    validate(binding, userId);
    this.cache.set(userId, binding);
    return binding;
  }

  async save(userId: string, binding: DndSheetBinding): Promise<void> {
    await this.enqueue(userId, async () => {
      const channel = await createDm(this.token, userId);
      const persisted = { ...binding, discordUserId: userId };
      await sendChannelAttachment(this.token, channel.id, this.marker(userId), FILENAME, `${JSON.stringify(persisted, null, 2)}\n`);
      await this.removeOld(channel.id, userId, true);
      this.cache.set(userId, persisted);
    });
  }
  async delete(userId: string): Promise<boolean> { let found = false; await this.enqueue(userId, async () => { const channel = await createDm(this.token, userId); found = await this.removeOld(channel.id, userId, false); this.cache.set(userId, null); }); return found; }
  async markAccessRevoked(userId: string): Promise<void> { const binding = await this.get(userId); if (binding) await this.save(userId, { ...binding, accessRevokedAt: new Date().toISOString() }); }
  private marker(userId: string): string { return `trpg-dice-bot:${this.applicationId}:dnd-sheet:${userId}:v1`; }
  private async removeOld(channelId: string, userId: string, keepNewest: boolean): Promise<boolean> { const messages = await listDiscordMessages<DiscordMessage[]>(this.token, channelId); const matches = messages.filter((item) => item.content === this.marker(userId)); for (const message of keepNewest ? matches.slice(1) : matches) await discordRequest(`/channels/${channelId}/messages/${message.id}`, { token: this.token, method: "DELETE" }); return matches.length > 0; }
  private async enqueue(userId: string, operation: () => Promise<void>): Promise<void> { const previous = this.queues.get(userId) ?? Promise.resolve(); const next = previous.then(operation, operation); const settled = next.catch(() => undefined); this.queues.set(userId, settled); try { await next; } finally { if (this.queues.get(userId) === settled) this.queues.delete(userId); } }
}
function validate(binding: DndSheetBinding, userId: string): void { if (!binding || binding.discordUserId !== userId || typeof binding.spreadsheetId !== "string" || typeof binding.syncedAt !== "string" || !binding.character || !Array.isArray(binding.character.fields)) throw new Error("D&D 角卡綁定資料格式不相容"); }
