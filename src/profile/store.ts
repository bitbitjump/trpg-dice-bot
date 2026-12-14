import {
  createDm,
  deleteDiscordMessage,
  discordRequest,
  sendChannelAttachment,
} from "../discord/rest.ts";
import { normalizeProfile, type TrpgProfile } from "./model.ts";

export type ProfileStore = {
  load(userId: string): Promise<TrpgProfile | undefined>;
  save(userId: string, profile: TrpgProfile): Promise<TrpgProfile>;
  delete(userId: string): Promise<boolean>;
};

type DiscordAttachment = { filename?: string; url?: string; size?: number };
type DiscordMessage = { id: string; content?: string; attachments?: DiscordAttachment[] };

const MARKER = "TRPG_PROFILE:v1";
const PROFILE_FILENAME = "trpg-profile.json";
const MAX_PROFILE_BYTES = 100_000;

/**
 * Render has no durable disk. Each profile therefore lives as a JSON
 * attachment in that user's private DM with the bot.
 */
export class DiscordProfileStore implements ProfileStore {
  private readonly dmChannelIds = new Map<string, string>();
  private readonly token: string;

  constructor(token: string) {
    this.token = token;
  }

  async load(userId: string): Promise<TrpgProfile | undefined> {
    const message = await this.findLatest(userId);
    const attachment = message?.attachments?.find((candidate) => candidate.filename === PROFILE_FILENAME && candidate.url);
    if (!attachment?.url || (attachment.size ?? 0) > MAX_PROFILE_BYTES) return undefined;
    const response = await fetch(attachment.url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error("Discord 暫時無法讀取跑團偏好紀錄");
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > MAX_PROFILE_BYTES) throw new Error("跑團偏好紀錄大小異常");
    return normalizeProfile(JSON.parse(text));
  }

  async save(userId: string, profileValue: TrpgProfile): Promise<TrpgProfile> {
    assertUserId(userId);
    const current = await this.findLatest(userId);
    const profile = normalizeProfile({ ...profileValue, updatedAt: new Date().toISOString() });
    profile.updatedAt = new Date().toISOString();
    const serialized = JSON.stringify(profile);
    if (Buffer.byteLength(serialized, "utf8") > MAX_PROFILE_BYTES) throw new Error("跑團偏好資料過大，請縮短備註或地雷文字");
    const channelId = await this.channelId(userId);
    await sendChannelAttachment(
      this.token,
      channelId,
      MARKER,
      PROFILE_FILENAME,
      serialized,
    );
    if (current) {
      try {
        await deleteDiscordMessage(this.token, channelId, current.id);
      } catch (error) {
        console.warn("新版跑團偏好已保存，但舊版訊息暫時無法移除", error instanceof Error ? error.message : "UnknownError");
      }
    }
    return profile;
  }

  async delete(userId: string): Promise<boolean> {
    const message = await this.findLatest(userId);
    if (!message) return false;
    await deleteDiscordMessage(this.token, await this.channelId(userId), message.id);
    return true;
  }

  private async findLatest(userId: string): Promise<DiscordMessage | undefined> {
    assertUserId(userId);
    const channelId = await this.channelId(userId);
    let before = "";
    for (let page = 0; page < 20; page += 1) {
      const query = new URLSearchParams({ limit: "100" });
      if (before) query.set("before", before);
      const messages = await discordRequest<DiscordMessage[]>(`/channels/${channelId}/messages?${query}`, { token: this.token });
      const found = messages.find((message) => message.content === MARKER);
      if (found) return found;
      if (messages.length < 100) return undefined;
      before = messages.at(-1)?.id ?? "";
      if (!before) return undefined;
    }
    throw new Error("跑團偏好紀錄過多，暫時無法完成搜尋");
  }

  private async channelId(userId: string): Promise<string> {
    const cached = this.dmChannelIds.get(userId);
    if (cached) return cached;
    const channel = await createDm(this.token, userId);
    this.dmChannelIds.set(userId, channel.id);
    return channel.id;
  }
}

function assertUserId(userId: string): void {
  if (!/^\d+$/u.test(userId)) throw new Error("Discord 使用者 ID 無效");
}
