import { discordRequest } from "./rest.ts";
import type { GuildDataStore } from "../trpg/guild-data-store.ts";

export type TextRollControlScope = "channel" | "server";

export interface TextRollControl {
  isEnabled(guildId: string, channelId: string): Promise<boolean>;
  setEnabled(guildId: string, channelId: string, enabled: boolean, scope?: TextRollControlScope): Promise<void>;
}

// Exact one-line commands remain available while automatic dice recognition is off.
export function parseTextRollControl(content: string): { enabled: boolean; scope: TextRollControlScope } | undefined {
  const match = /^\.roll[ \t]+(open|close)(?:[ \t]+(server))?$/iu.exec(content.trim());
  return match ? { enabled: match[1]!.toLowerCase() === "open", scope: match[2] ? "server" : "channel" } : undefined;
}

export function textRollControlReply(enabled: boolean, scope: TextRollControlScope = "channel", effective = enabled): string {
  if (scope === "server") return enabled
    ? "已開啟此伺服器的文字骰辨識；個別關閉的頻道仍保留原設定。"
    : "已關閉此伺服器所有頻道的文字骰辨識。管理員可用 `.roll open server` 重新開啟；`/r`、`/sr` 仍可使用。";
  if (enabled && !effective) return "已開啟此頻道的設定，但伺服器總開關仍關閉。需有管理伺服器權限的人輸入 `.roll open server`。";
  return enabled ? "已開啟此頻道的文字骰辨識。"
    : "已關閉此頻道的文字骰辨識。輸入 `.roll open` 可重新開啟；`/r`、`/sr` 仍可使用。";
}

/** Message events do not contain authoritative guild permission bits. Fetch only for an explicit server switch. */
export async function canManageTextRollServer(token: string, guildId: string, userId: string): Promise<boolean> {
  const guild = await discordRequest<{ owner_id: string }>(`/guilds/${guildId}`, { token });
  if (guild.owner_id === userId) return true;
  const [member, roles] = await Promise.all([
    discordRequest<{ roles: string[] }>(`/guilds/${guildId}/members/${userId}`, { token }),
    discordRequest<Array<{ id: string; permissions: string }>>(`/guilds/${guildId}/roles`, { token }),
  ]);
  const ids = new Set([guildId, ...member.roles]);
  const permissions = roles.filter((role) => ids.has(role.id)).reduce((bits, role) => bits | BigInt(role.permissions), 0n);
  return (permissions & (0x8n | 0x20n)) !== 0n;
}

/** Used only when Render owns text dice. Production cloud dice stores the same preference in its Durable Object. */
export class LocalTextRollControl implements TextRollControl {
  private readonly store: GuildDataStore;
  private readonly disabled = new Map<string, Set<string>>();
  private readonly guildDisabled = new Map<string, boolean>();
  constructor(store: GuildDataStore) { this.store = store; }
  private async channels(guildId: string): Promise<Set<string>> {
    const cached = this.disabled.get(guildId);
    if (cached) return cached;
    const data = await this.store.read(guildId);
    const channels = new Set(data.textRollDisabledChannels ?? []);
    this.disabled.set(guildId, channels);
    this.guildDisabled.set(guildId, data.textRollGuildDisabled === true);
    return channels;
  }
  async isEnabled(guildId: string, channelId: string): Promise<boolean> {
    const channels = await this.channels(guildId);
    return !this.guildDisabled.get(guildId) && !channels.has(channelId);
  }
  async setEnabled(guildId: string, channelId: string, enabled: boolean, scope: TextRollControlScope = "channel"): Promise<void> {
    await this.store.update(guildId, (data) => {
      if (scope === "server") { data.textRollGuildDisabled = !enabled; return; }
      const channels = new Set(data.textRollDisabledChannels ?? []);
      if (enabled) channels.delete(channelId); else channels.add(channelId);
      data.textRollDisabledChannels = [...channels];
    });
    // Reload after the serialized persistent update, including concurrent changes to other channels.
    this.disabled.delete(guildId);
    this.guildDisabled.delete(guildId);
  }
}
