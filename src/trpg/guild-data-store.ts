import type { GuildTrpgData } from "./types.ts";

export interface GuildDataStore {
  read(guildId: string): Promise<GuildTrpgData>;
  update<T>(guildId: string, operation: (data: GuildTrpgData) => T | Promise<T>): Promise<T>;
}

export class MemoryGuildDataStore implements GuildDataStore {
  private readonly guilds = new Map<string, GuildTrpgData>();

  async read(guildId: string): Promise<GuildTrpgData> {
    return structuredClone(this.guilds.get(guildId) ?? {
      version: 1,
      guildId,
      sessions: [],
      notes: [],
      inventories: [],
      threads: [],
    });
  }

  async update<T>(guildId: string, operation: (data: GuildTrpgData) => T | Promise<T>): Promise<T> {
    const data = await this.read(guildId);
    const result = await operation(data);
    this.guilds.set(guildId, structuredClone(data));
    return result;
  }
}
