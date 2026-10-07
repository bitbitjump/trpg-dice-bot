import { randomUUID } from "node:crypto";
import { DISCORD_USER_AGENT, discordRequest as requestDiscord } from "../discord/rest.ts";
import { normalizeTableName, type ParsedDiceTable } from "./table-parser.ts";
import type { StoredDiceTable, TableStore } from "./table-store.ts";

type DiscordChannel = { id: string; topic?: string | null; type: number };
type DiscordMessage = {
  id: string;
  content: string;
  attachments: Array<{ filename: string; size: number; url: string }>;
};
type GuildFile = { version: 1; guildId: string; tables: StoredDiceTable[] };

const API_BASE = "https://discord.com/api/v10";
const STORAGE_NAME = "dice-bot-data";
const DATA_FILENAME = "dice-tables.json";
const VIEW_CHANNEL = 1n << 10n;
const SEND_MESSAGES = 1n << 11n;
const ATTACH_FILES = 1n << 15n;
const READ_MESSAGE_HISTORY = 1n << 16n;

export class DiscordChannelTableStore implements TableStore {
  private readonly token: string;
  private readonly botUserId: string;
  private readonly topic: string;
  private readonly channelCache = new Map<string, DiscordChannel>();
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(token: string, applicationId: string) {
    this.token = token;
    this.botUserId = applicationId;
    this.topic = `trpg-dice-bot-storage:${applicationId}:v1`;
  }

  async list(guildId: string): Promise<StoredDiceTable[]> {
    const data = await this.readGuild(guildId);
    return data.tables.sort((left, right) => left.displayName.localeCompare(right.displayName, "zh-Hant"));
  }

  async get(guildId: string, name: string): Promise<StoredDiceTable | undefined> {
    const normalizedName = normalizeTableName(name);
    return (await this.readGuild(guildId)).tables.find((table) => table.normalizedName === normalizedName);
  }

  async save(
    guildId: string,
    userId: string,
    parsed: ParsedDiceTable,
    replace: boolean,
  ): Promise<{ table: StoredDiceTable; replaced: boolean }> {
    let result: { table: StoredDiceTable; replaced: boolean } | undefined;
    await this.enqueue(async () => {
      const data = await this.readGuild(guildId);
      const index = data.tables.findIndex((table) => table.normalizedName === parsed.normalizedName);
      if (index >= 0 && !replace) throw new Error(`骰表「${parsed.displayName}」已存在；請使用 replace:true 明確覆寫`);
      const existing = index >= 0 ? data.tables[index]! : undefined;
      const table: StoredDiceTable = {
        displayName: parsed.displayName,
        normalizedName: parsed.normalizedName,
        diceExpression: parsed.diceExpression,
        minResult: parsed.minResult,
        maxResult: parsed.maxResult,
        entries: parsed.entries.map(({ start, end, content }) => ({ start, end, content })),
        id: existing?.id ?? randomUUID(),
        guildId,
      };
      if (index >= 0) data.tables[index] = table;
      else data.tables.push(table);
      await this.writeGuild(guildId, data);
      result = { table, replaced: index >= 0 };
    });
    return result!;
  }

  async delete(guildId: string, name: string): Promise<boolean> {
    let deleted = false;
    await this.enqueue(async () => {
      const data = await this.readGuild(guildId);
      const normalizedName = normalizeTableName(name);
      const next = data.tables.filter((table) => table.normalizedName !== normalizedName);
      deleted = next.length !== data.tables.length;
      if (deleted) await this.writeGuild(guildId, { ...data, tables: next });
    });
    return deleted;
  }

  private async readGuild(guildId: string): Promise<GuildFile> {
    this.validateGuildId(guildId);
    const channel = await this.findStorageChannel(guildId);
    if (!channel) return { version: 1, guildId, tables: [] };
    const messages = await this.discordRequest<DiscordMessage[]>(`/channels/${channel.id}/messages?limit=50`);
    const message = messages.find(
      (candidate) => candidate.content === `${this.topic}:data`
        && candidate.attachments.some((attachment) => attachment.filename === DATA_FILENAME),
    );
    if (!message) return { version: 1, guildId, tables: [] };
    const attachment = message.attachments.find((item) => item.filename === DATA_FILENAME)!;
    if (attachment.size > 2_000_000) throw new Error("伺服器骰表資料超過 2 MB 安全上限");
    const response = await fetch(attachment.url);
    if (!response.ok) throw new Error(`無法讀取 Discord 骰表附件：HTTP ${response.status}`);
    const parsed = await response.json() as GuildFile;
    if (parsed.version !== 1 || parsed.guildId !== guildId || !Array.isArray(parsed.tables)) {
      throw new Error("Discord 骰表附件格式不相容");
    }
    return parsed;
  }

  private async writeGuild(guildId: string, data: GuildFile): Promise<void> {
    const channel = await this.findStorageChannel(guildId) ?? await this.createStorageChannel(guildId);
    const form = new FormData();
    form.set("payload_json", JSON.stringify({
      content: `${this.topic}:data`,
      allowed_mentions: { parse: [] },
    }));
    form.set(
      "files[0]",
      new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: "application/json" }),
      DATA_FILENAME,
    );
    const response = await fetch(`${API_BASE}/channels/${channel.id}/messages`, {
      method: "POST",
      headers: { Authorization: `Bot ${this.token}`, "User-Agent": DISCORD_USER_AGENT },
      body: form,
    });
    if (!response.ok) {
      const details = await response.text();
      throw new Error(`Discord 骰表儲存失敗 ${response.status}：${details.slice(0, 500)}`);
    }
    const created = await response.json() as DiscordMessage;
    await this.removeOldVersions(channel.id, created.id);
  }

  private async findStorageChannel(guildId: string): Promise<DiscordChannel | undefined> {
    const cached = this.channelCache.get(guildId);
    if (cached) return cached;
    const channels = await this.discordRequest<DiscordChannel[]>(`/guilds/${guildId}/channels`);
    const found = channels.find((channel) => channel.type === 0 && channel.topic === this.topic);
    if (found) this.channelCache.set(guildId, found);
    return found;
  }

  private async createStorageChannel(guildId: string): Promise<DiscordChannel> {
    const allowed = VIEW_CHANNEL | SEND_MESSAGES | ATTACH_FILES | READ_MESSAGE_HISTORY;
    const channel = await this.discordRequest<DiscordChannel>(`/guilds/${guildId}/channels`, {
      method: "POST",
      body: {
        name: STORAGE_NAME,
        type: 0,
        topic: this.topic,
        reason: "TRPG 骰子機器人：儲存此伺服器自己的自訂骰表",
        permission_overwrites: [
          { id: guildId, type: 0, deny: String(VIEW_CHANNEL), allow: "0" },
          { id: this.botUserId, type: 1, allow: String(allowed), deny: "0" },
        ],
      },
    });
    this.channelCache.set(guildId, channel);
    return channel;
  }

  private async removeOldVersions(channelId: string, currentMessageId: string): Promise<void> {
    try {
      const messages = await this.discordRequest<DiscordMessage[]>(`/channels/${channelId}/messages?limit=50`);
      const oldVersions = messages.filter(
        (message) => message.id !== currentMessageId && message.content === `${this.topic}:data`,
      );
      for (const message of oldVersions) {
        await this.discordRequest(`/channels/${channelId}/messages/${message.id}`, { method: "DELETE" });
      }
    } catch (error) {
      console.warn("舊版骰表資料清理失敗", error instanceof Error ? error.name : "UnknownError");
    }
  }

  private async discordRequest<T>(
    path: string,
    options: { method?: string; body?: unknown } = {},
  ): Promise<T> {
    return requestDiscord<T>(path, { token: this.token, ...options });
  }

  async update(
    guildId: string,
    _userId: string,
    originalName: string,
    parsed: ParsedDiceTable,
  ): Promise<StoredDiceTable> {
    let result: StoredDiceTable | undefined;
    await this.enqueue(async () => {
      const data = await this.readGuild(guildId);
      const originalNormalizedName = normalizeTableName(originalName);
      const index = data.tables.findIndex((table) => table.normalizedName === originalNormalizedName);
      if (index < 0) throw new Error(`找不到骰表「${originalName}」`);
      const collision = data.tables.findIndex((table) => table.normalizedName === parsed.normalizedName);
      if (collision >= 0 && collision !== index) throw new Error(`骰表「${parsed.displayName}」已存在`);
      const existing = data.tables[index]!;
      result = {
        displayName: parsed.displayName,
        normalizedName: parsed.normalizedName,
        diceExpression: parsed.diceExpression,
        minResult: parsed.minResult,
        maxResult: parsed.maxResult,
        entries: parsed.entries.map(({ start, end, content }) => ({ start, end, content })),
        id: existing.id,
        guildId,
      };
      data.tables[index] = result;
      await this.writeGuild(guildId, data);
    });
    return result!;
  }

  private validateGuildId(guildId: string): void {
    if (!/^\d+$/u.test(guildId)) throw new Error("Discord guildId 格式不合法");
  }

  private async enqueue(operation: () => Promise<void>): Promise<void> {
    const next = this.writeQueue.then(operation, operation);
    this.writeQueue = next.catch(() => undefined);
    await next;
  }
}
