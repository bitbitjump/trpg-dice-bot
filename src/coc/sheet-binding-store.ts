import { createDm, discordRequest, listDiscordMessages, sendChannelAttachment } from "../discord/rest.ts";
import type { CocSheetBinding } from "./sheet-client.ts";

type DiscordMessage = {
  id: string;
  content: string;
  attachments: Array<{ filename: string; size: number; url: string }>;
};

const FILENAME = "coc-sheet-binding.json";

export class CocSheetBindingStore {
  private readonly cache = new Map<string, CocSheetBinding | null>();
  private readonly queues = new Map<string, Promise<void>>();
  private readonly token: string;
  private readonly applicationId: string;

  constructor(token: string, applicationId: string) {
    this.token = token;
    this.applicationId = applicationId;
  }

  async get(userId: string): Promise<CocSheetBinding | undefined> {
    if (this.cache.has(userId)) return this.cache.get(userId) ?? undefined;
    const channel = await createDm(this.token, userId);
    const messages = await listDiscordMessages<DiscordMessage[]>(this.token, channel.id);
    const marker = this.marker(userId);
    const message = messages.find((item) => item.content === marker && item.attachments.some((file) => file.filename === FILENAME));
    if (!message) { this.cache.set(userId, null); return undefined; }
    const attachment = message.attachments.find((file) => file.filename === FILENAME)!;
    if (attachment.size > 1_000_000) throw new Error("角卡綁定資料超過安全上限");
    const response = await fetch(attachment.url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error("暫時無法讀取角卡綁定資料");
    const binding = await response.json() as CocSheetBinding;
    validateBinding(binding, userId);
    this.cache.set(userId, binding);
    return binding;
  }

  async save(userId: string, binding: CocSheetBinding): Promise<void> {
    await this.enqueue(userId, async () => {
      const channel = await createDm(this.token, userId);
      const persisted = { ...binding, discordUserId: userId };
      await sendChannelAttachment(this.token, channel.id, this.marker(userId), FILENAME, `${JSON.stringify(persisted, null, 2)}\n`);
      await this.removeOld(channel.id, userId, true);
      this.cache.set(userId, persisted);
    });
  }

  async delete(userId: string): Promise<boolean> {
    let found = false;
    await this.enqueue(userId, async () => {
      const channel = await createDm(this.token, userId);
      found = await this.removeOld(channel.id, userId, false);
      this.cache.set(userId, null);
    });
    return found;
  }

  async markAccessRevoked(userId: string): Promise<void> {
    const binding = await this.get(userId);
    if (!binding) return;
    await this.save(userId, { ...binding, accessRevokedAt: new Date().toISOString() });
  }

  private marker(userId: string): string {
    return `trpg-dice-bot:${this.applicationId}:coc-sheet:${userId}:v1`;
  }

  private async removeOld(channelId: string, userId: string, keepNewest: boolean): Promise<boolean> {
    const messages = await listDiscordMessages<DiscordMessage[]>(this.token, channelId);
    const matches = messages.filter((item) => item.content === this.marker(userId));
    const remove = keepNewest ? matches.slice(1) : matches;
    for (const message of remove) {
      await discordRequest(`/channels/${channelId}/messages/${message.id}`, { token: this.token, method: "DELETE" });
    }
    return matches.length > 0;
  }

  private async enqueue(userId: string, operation: () => Promise<void>): Promise<void> {
    const previous = this.queues.get(userId) ?? Promise.resolve();
    const next = previous.then(operation, operation);
    const settled = next.catch(() => undefined);
    this.queues.set(userId, settled);
    try { await next; } finally { if (this.queues.get(userId) === settled) this.queues.delete(userId); }
  }
}

function validateBinding(binding: CocSheetBinding, userId: string): void {
  if (!binding || typeof binding.spreadsheetId !== "string" || typeof binding.sourceUrl !== "string"
    || binding.discordUserId !== userId || typeof binding.syncedAt !== "string"
    || !binding.character || !Array.isArray(binding.character.values)) {
    throw new Error("角卡綁定資料格式不相容");
  }
}
