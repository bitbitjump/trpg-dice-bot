import { DISCORD_USER_AGENT, discordRequest } from "../discord/rest.ts";
import type { GuildDataStore } from "./guild-data-store.ts";
import { emptyGuildTrpgData, type GuildTrpgData } from "./types.ts";

type DiscordChannel = { id: string; topic?: string | null; type: number };
type DiscordMessage = {
  id: string;
  content: string;
  attachments: Array<{ filename: string; size: number; url: string }>;
};

const STORAGE_NAME = "dice-bot-data";
const DATA_FILENAME = "trpg-data.json";
const VIEW_CHANNEL = 1n << 10n;
const SEND_MESSAGES = 1n << 11n;
const ATTACH_FILES = 1n << 15n;
const READ_MESSAGE_HISTORY = 1n << 16n;

export class DiscordGuildDataStore implements GuildDataStore {
  private readonly channelCache = new Map<string, DiscordChannel>();
  private readonly topic: string;
  private readonly recordMarker: string;
  private readonly writeQueues = new Map<string, Promise<void>>();
  private readonly token: string;
  private readonly applicationId: string;

  constructor(token: string, applicationId: string) {
    this.token = token;
    this.applicationId = applicationId;
    this.topic = `trpg-dice-bot-storage:${applicationId}:v1`;
    this.recordMarker = `${this.topic}:trpg-state`;
  }

  async read(guildId: string): Promise<GuildTrpgData> {
    validateGuildId(guildId);
    const channel = await this.findStorageChannel(guildId);
    if (!channel) return emptyGuildTrpgData(guildId);
    const messages = await discordRequest<DiscordMessage[]>(`/channels/${channel.id}/messages?limit=100`, {
      token: this.token,
    });
    const message = messages.find((candidate) => candidate.content === this.recordMarker
      && candidate.attachments.some((attachment) => attachment.filename === DATA_FILENAME));
    if (!message) return emptyGuildTrpgData(guildId);
    const attachment = message.attachments.find((item) => item.filename === DATA_FILENAME)!;
    if (attachment.size > 4_000_000) throw new Error("伺服器團務資料超過 4 MB 安全上限");
    const response = await fetch(attachment.url);
    if (!response.ok) throw new Error(`無法讀取 Discord 團務資料附件：HTTP ${response.status}`);
    const parsed = await response.json() as GuildTrpgData;
    if (parsed.version !== 1 || parsed.guildId !== guildId
      || !Array.isArray(parsed.sessions) || !Array.isArray(parsed.notes)
      || !Array.isArray(parsed.inventories) || !Array.isArray(parsed.threads)) {
      throw new Error("Discord 團務資料附件格式不相容");
    }
    return parsed;
  }

  async update<T>(guildId: string, operation: (data: GuildTrpgData) => T | Promise<T>): Promise<T> {
    let result: T | undefined;
    await this.enqueue(guildId, async () => {
      const data = await this.read(guildId);
      result = await operation(data);
      await this.write(guildId, data);
    });
    return result as T;
  }

  private async write(guildId: string, data: GuildTrpgData): Promise<void> {
    const channel = await this.findStorageChannel(guildId) ?? await this.createStorageChannel(guildId);
    const form = new FormData();
    form.set("payload_json", JSON.stringify({
      content: this.recordMarker,
      allowed_mentions: { parse: [] },
    }));
    form.set("files[0]", new Blob([`${JSON.stringify(data, null, 2)}\n`], {
      type: "application/json",
    }), DATA_FILENAME);
    const response = await fetch(`https://discord.com/api/v10/channels/${channel.id}/messages`, {
      method: "POST",
      headers: { Authorization: `Bot ${this.token}`, "User-Agent": DISCORD_USER_AGENT },
      body: form,
    });
    if (!response.ok) {
      const details = await response.text();
      throw new Error(`Discord 團務資料儲存失敗 ${response.status}：${details.slice(0, 500)}`);
    }
    const created = await response.json() as DiscordMessage;
    await this.removeOldVersions(channel.id, created.id);
  }

  private async findStorageChannel(guildId: string): Promise<DiscordChannel | undefined> {
    const cached = this.channelCache.get(guildId);
    if (cached) return cached;
    const channels = await discordRequest<DiscordChannel[]>(`/guilds/${guildId}/channels`, { token: this.token });
    const found = channels.find((channel) => channel.type === 0 && channel.topic === this.topic);
    if (found) this.channelCache.set(guildId, found);
    return found;
  }

  private async createStorageChannel(guildId: string): Promise<DiscordChannel> {
    const allowed = VIEW_CHANNEL | SEND_MESSAGES | ATTACH_FILES | READ_MESSAGE_HISTORY;
    const channel = await discordRequest<DiscordChannel>(`/guilds/${guildId}/channels`, {
      token: this.token,
      method: "POST",
      body: {
        name: STORAGE_NAME,
        type: 0,
        topic: this.topic,
        reason: "骰塔：儲存此伺服器自己的骰表與團務資料",
        permission_overwrites: [
          { id: guildId, type: 0, deny: String(VIEW_CHANNEL), allow: "0" },
          { id: this.applicationId, type: 1, allow: String(allowed), deny: "0" },
        ],
      },
    });
    this.channelCache.set(guildId, channel);
    return channel;
  }

  private async removeOldVersions(channelId: string, currentMessageId: string): Promise<void> {
    try {
      const messages = await discordRequest<DiscordMessage[]>(`/channels/${channelId}/messages?limit=100`, {
        token: this.token,
      });
      for (const message of messages.filter((item) => item.id !== currentMessageId && item.content === this.recordMarker)) {
        await discordRequest(`/channels/${channelId}/messages/${message.id}`, {
          token: this.token,
          method: "DELETE",
        });
      }
    } catch (error) {
      console.warn("舊版團務資料清理失敗", error instanceof Error ? error.name : "UnknownError");
    }
  }

  private async enqueue(guildId: string, operation: () => Promise<void>): Promise<void> {
    const previous = this.writeQueues.get(guildId) ?? Promise.resolve();
    const next = previous.then(operation, operation);
    const settled = next.catch(() => undefined);
    this.writeQueues.set(guildId, settled);
    try {
      await next;
    } finally {
      if (this.writeQueues.get(guildId) === settled) this.writeQueues.delete(guildId);
    }
  }
}

function validateGuildId(guildId: string): void {
  if (!/^\d+$/u.test(guildId)) throw new Error("Discord guildId 格式不合法");
}
