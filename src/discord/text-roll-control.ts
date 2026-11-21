import type { GuildDataStore } from "../trpg/guild-data-store.ts";

export interface TextRollControl {
  isEnabled(guildId: string, channelId: string): Promise<boolean>;
  setEnabled(guildId: string, channelId: string, enabled: boolean): Promise<void>;
}

// Exact one-line commands remain available while automatic dice recognition is off.
export function parseTextRollControl(content: string): boolean | undefined {
  const match = /^\.roll[ \t]+(open|close)$/iu.exec(content.trim());
  return match ? match[1]!.toLowerCase() === "open" : undefined;
}

export function textRollControlReply(enabled: boolean): string {
  return enabled
    ? "已開啟此頻道的文字骰辨識。"
    : "已關閉此頻道的文字骰辨識。輸入 `.roll open` 可重新開啟；`/r`、`/sr` 仍可使用。";
}

/** Used only when Render owns text dice. Production cloud dice stores the same preference in its Durable Object. */
export class LocalTextRollControl implements TextRollControl {
  private readonly store: GuildDataStore;
  private readonly disabled = new Map<string, Set<string>>();
  constructor(store: GuildDataStore) { this.store = store; }
  private async channels(guildId: string): Promise<Set<string>> {
    const cached = this.disabled.get(guildId);
    if (cached) return cached;
    const data = await this.store.read(guildId);
    const channels = new Set(data.textRollDisabledChannels ?? []);
    this.disabled.set(guildId, channels);
    return channels;
  }
  async isEnabled(guildId: string, channelId: string): Promise<boolean> {
    return !(await this.channels(guildId)).has(channelId);
  }
  async setEnabled(guildId: string, channelId: string, enabled: boolean): Promise<void> {
    await this.store.update(guildId, (data) => {
      const channels = new Set(data.textRollDisabledChannels ?? []);
      if (enabled) channels.delete(channelId); else channels.add(channelId);
      data.textRollDisabledChannels = [...channels];
    });
    // Reload after the serialized persistent update, including concurrent changes to other channels.
    this.disabled.delete(guildId);
  }
}
