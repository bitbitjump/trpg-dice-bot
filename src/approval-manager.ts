import { createHmac, timingSafeEqual } from "node:crypto";
import {
  createDm,
  deferComponentUpdate,
  discordRequest,
  getDiscordMessage,
  leaveGuild,
  listDiscordMessages,
  sendDiscordMessage,
  updateDeferredComponentMessage,
} from "./discord/rest.ts";

const MANAGE_GUILD = 0x20n;
const ADMINISTRATOR = 0x8n;
const BOT_PERMISSIONS = "360777354256";
const RECORD_PATTERN = /BOT_APPROVAL:v1:(pending|approved|denied):(\d+):(\d+)/u;

export type DiscordUser = { id: string; username: string; global_name?: string | null };
export type DiscordGuild = { id: string; name: string; owner?: boolean; permissions?: string };
export type OAuthMode = "install" | "manage";
export type ManagementSession = {
  userId: string;
  userName: string;
  guilds: Array<{ id: string; name: string }>;
};
type ApprovalStatus = "pending" | "approved" | "denied";
type ApprovalMessage = { id: string; channel_id?: string; content: string };
type ComponentInteraction = {
  id: string;
  token: string;
  type: number;
  user?: DiscordUser;
  member?: { user?: DiscordUser };
  data?: { custom_id?: string };
  message?: ApprovalMessage;
};

type SignedPayload = Record<string, unknown> & { exp: number; kind: string };

export class ApprovalManager {
  private dmChannelId?: string;
  private readonly approvedGuilds = new Set<string>();
  private readonly persistedGuilds = new Set<string>();
  private readonly token: string;
  private readonly applicationId: string;
  private readonly clientSecret: string;
  private readonly ownerUserId: string;
  private readonly publicUrl: string;

  constructor(
    token: string,
    applicationId: string,
    clientSecret: string,
    ownerUserId: string,
    publicUrl: string,
  ) {
    this.token = token;
    this.applicationId = applicationId;
    this.clientSecret = clientSecret;
    this.ownerUserId = ownerUserId;
    this.publicUrl = publicUrl;
  }

  async initialize(): Promise<void> {
    try {
      const channel = await createDm(this.token, this.ownerUserId);
      this.dmChannelId = channel.id;
      const messages = await listDiscordMessages<ApprovalMessage[]>(this.token, channel.id, 100);
      for (const message of messages) {
        const record = parseRecord(message.content);
        if (record?.status === "approved") {
          this.approvedGuilds.add(record.guildId);
          this.persistedGuilds.add(record.guildId);
        }
      }
    } catch (error) {
      console.warn("尚無法開啟擁有者私訊；首次安裝完成後會自動重試", error instanceof Error ? error.message : "UnknownError");
    }
  }

  oauthStartUrl(mode: OAuthMode = "install"): string {
    const state = this.sign({ kind: "oauth", mode, exp: Date.now() + 10 * 60_000 });
    const query = new URLSearchParams({
      response_type: "code",
      client_id: this.applicationId,
      scope: "identify guilds",
      redirect_uri: `${this.publicUrl}/oauth/callback`,
      prompt: "consent",
      state,
    });
    return `https://discord.com/oauth2/authorize?${query}`;
  }

  async exchangeOAuth(
    code: string,
    state: string,
  ): Promise<{ user: DiscordUser; guilds: DiscordGuild[]; mode: OAuthMode }> {
    const statePayload = this.verify(state, "oauth") as SignedPayload & { mode?: OAuthMode };
    const body = new URLSearchParams({
      client_id: this.applicationId,
      client_secret: this.clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: `${this.publicUrl}/oauth/callback`,
    });
    const response = await fetch("https://discord.com/api/v10/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!response.ok) throw new Error("Discord 登入授權失敗，請返回首頁重試");
    const auth = await response.json() as { access_token: string };
    const headers = { Authorization: `Bearer ${auth.access_token}` };
    const [userResponse, guildsResponse] = await Promise.all([
      fetch("https://discord.com/api/v10/users/@me", { headers }),
      fetch("https://discord.com/api/v10/users/@me/guilds", { headers }),
    ]);
    if (!userResponse.ok || !guildsResponse.ok) throw new Error("無法讀取 Discord 使用者或伺服器清單");
    const user = await userResponse.json() as DiscordUser;
    const guilds = (await guildsResponse.json() as DiscordGuild[]).filter(canManageGuild);
    return { user, guilds, mode: statePayload.mode === "manage" ? "manage" : "install" };
  }

  createManagementSession(user: DiscordUser, guilds: DiscordGuild[]): string {
    return this.sign({
      kind: "management-session",
      exp: Date.now() + 60 * 60_000,
      userId: user.id,
      userName: user.global_name || user.username,
      guilds: guilds.slice(0, 100).map(({ id, name }) => ({ id, name: name.slice(0, 100) })),
    });
  }

  readManagementSession(token: string): ManagementSession {
    const payload = this.verify(token, "management-session") as SignedPayload & ManagementSession;
    if (!/^\d+$/u.test(payload.userId) || !Array.isArray(payload.guilds)) {
      throw new Error("管理登入資料無效，請重新登入");
    }
    const guilds = payload.guilds.filter(
      (guild): guild is { id: string; name: string } => Boolean(guild)
        && typeof guild.id === "string"
        && /^\d+$/u.test(guild.id)
        && typeof guild.name === "string",
    );
    return { userId: payload.userId, userName: String(payload.userName || "Discord 使用者"), guilds };
  }

  createTableActionToken(session: ManagementSession, guildId: string, tableName: string): string {
    if (!session.guilds.some((guild) => guild.id === guildId)) throw new Error("你沒有管理此伺服器的權限");
    return this.sign({
      kind: "table-delete",
      exp: Date.now() + 15 * 60_000,
      userId: session.userId,
      guildId,
      tableName,
    });
  }

  verifyTableAction(session: ManagementSession, token: string): { guildId: string; tableName: string } {
    const payload = this.verify(token, "table-delete") as SignedPayload & {
      userId: string;
      guildId: string;
      tableName: string;
    };
    if (payload.userId !== session.userId || !session.guilds.some((guild) => guild.id === payload.guildId)) {
      throw new Error("你沒有管理此伺服器的權限");
    }
    if (typeof payload.tableName !== "string" || payload.tableName.length === 0) {
      throw new Error("骰表名稱無效");
    }
    return { guildId: payload.guildId, tableName: payload.tableName };
  }

  requestToken(user: DiscordUser, guild: DiscordGuild): string {
    return this.sign({
      kind: "request",
      exp: Date.now() + 30 * 60_000,
      userId: user.id,
      userName: user.global_name || user.username,
      userHandle: user.username,
      guildId: guild.id,
      guildName: guild.name,
    });
  }

  async createRequest(token: string): Promise<string> {
    const request = this.verify(token, "request") as SignedPayload & {
      userId: string; userName: string; userHandle: string; guildId: string; guildName: string;
    };
    if (request.userId === this.ownerUserId) {
      this.approvedGuilds.add(request.guildId);
      return this.sign({
        kind: "status",
        exp: Date.now() + 48 * 60 * 60_000,
        autoApproved: true,
        userId: request.userId,
        guildId: request.guildId,
      });
    }
    const channelId = await this.ensureDmChannel();
    const content = [
      "🔐 **新的骰子機器人加入申請**",
      `申請人：${safe(request.userName)}（@${safe(request.userHandle)}）`,
      `申請人 Discord ID：\`${request.userId}\``,
      `伺服器：${safe(request.guildName)}`,
      `伺服器 ID：\`${request.guildId}\``,
      "狀態：等待你的決定",
      "",
      `||BOT_APPROVAL:v1:pending:${request.userId}:${request.guildId}||`,
    ].join("\n");
    const message = await sendDiscordMessage<ApprovalMessage>(this.token, channelId, {
      content,
      components: [{
        type: 1,
        components: [
          { type: 2, style: 3, label: "同意", custom_id: this.buttonId("approve", request.userId, request.guildId) },
          { type: 2, style: 4, label: "不同意", custom_id: this.buttonId("deny", request.userId, request.guildId) },
        ],
      }],
      allowed_mentions: { parse: [] },
    });
    return this.sign({
      kind: "status",
      exp: Date.now() + 48 * 60 * 60_000,
      channelId,
      messageId: message.id,
      userId: request.userId,
      guildId: request.guildId,
    });
  }

  async getStatus(token: string): Promise<{ status: ApprovalStatus; installUrl?: string }> {
    const request = this.verify(token, "status") as SignedPayload & {
      channelId?: string; messageId?: string; userId: string; guildId: string; autoApproved?: boolean;
    };
    if (request.autoApproved && request.userId === this.ownerUserId && this.approvedGuilds.has(request.guildId)) {
      return { status: "approved", installUrl: this.installUrl(request.guildId) };
    }
    if (!request.channelId || !request.messageId) throw new Error("申請狀態資料不完整");
    const message = await getDiscordMessage<ApprovalMessage>(this.token, request.channelId, request.messageId);
    const record = parseRecord(message.content);
    if (!record || record.userId !== request.userId || record.guildId !== request.guildId) {
      throw new Error("此申請資料無效或已被移除");
    }
    if (record.status !== "approved") return { status: record.status };
    return { status: "approved", installUrl: this.installUrl(request.guildId) };
  }

  async handleComponent(interaction: ComponentInteraction): Promise<boolean> {
    const customId = interaction.data?.custom_id;
    if (interaction.type !== 3 || !customId?.startsWith("approval:")) return false;
    const actorId = interaction.user?.id ?? interaction.member?.user?.id;
    if (actorId !== this.ownerUserId) {
      await discordRequest(`/interactions/${interaction.id}/${interaction.token}/callback`, {
        method: "POST",
        body: { type: 4, data: { content: "只有機器人擁有者能決定此申請。", flags: 64 } },
      });
      return true;
    }
    const parsed = this.parseButton(customId);
    const message = interaction.message;
    if (!parsed || !message) throw new Error("核准按鈕資料無效");
    const current = parseRecord(message.content);
    if (!current || current.status !== "pending" || current.userId !== parsed.userId || current.guildId !== parsed.guildId) {
      await discordRequest(`/interactions/${interaction.id}/${interaction.token}/callback`, {
        method: "POST",
        body: { type: 4, data: { content: "這份申請已處理或已失效。", flags: 64 } },
      });
      return true;
    }
    await deferComponentUpdate(interaction);
    const status: ApprovalStatus = parsed.action === "approve" ? "approved" : "denied";
    if (status === "approved") {
      this.approvedGuilds.add(parsed.guildId);
      this.persistedGuilds.add(parsed.guildId);
    }
    else this.approvedGuilds.delete(parsed.guildId);
    const updated = message.content
      .replace("狀態：等待你的決定", status === "approved" ? "狀態：✅ 已同意" : "狀態：❌ 已拒絕")
      .replace(RECORD_PATTERN, `BOT_APPROVAL:v1:${status}:${parsed.userId}:${parsed.guildId}`);
    await updateDeferredComponentMessage(this.applicationId, interaction, updated, [{
      type: 1,
      components: [
        {
          type: 2,
          style: 3,
          label: "同意",
          custom_id: this.buttonId("approve", parsed.userId, parsed.guildId),
          disabled: true,
        },
        {
          type: 2,
          style: 4,
          label: "不同意",
          custom_id: this.buttonId("deny", parsed.userId, parsed.guildId),
          disabled: true,
        },
      ],
    }]);
    return true;
  }

  async isGuildApproved(guildId: string): Promise<boolean> {
    return this.approvedGuilds.has(guildId);
  }

  async rejectUnauthorizedGuild(guildId: string): Promise<boolean> {
    if (await this.isGuildApproved(guildId)) {
      if (!this.persistedGuilds.has(guildId)) {
        try {
          const channelId = await this.ensureDmChannel();
          await sendDiscordMessage(this.token, channelId, {
            content: [
              "✅ **機器人擁有者已完成首次安裝**",
              `伺服器 ID：\`${guildId}\``,
              `||BOT_APPROVAL:v1:approved:${this.ownerUserId}:${guildId}||`,
            ].join("\n"),
            allowed_mentions: { parse: [] },
          });
          this.persistedGuilds.add(guildId);
        } catch (error) {
          console.error("無法保存首次安裝核准紀錄", error instanceof Error ? error.message : "UnknownError");
        }
      }
      return false;
    }
    await leaveGuild(this.token, guildId);
    return true;
  }

  private installUrl(guildId: string): string {
    const query = new URLSearchParams({
      client_id: this.applicationId,
      permissions: BOT_PERMISSIONS,
      integration_type: "0",
      scope: "bot applications.commands",
      guild_id: guildId,
      disable_guild_select: "true",
    });
    return `https://discord.com/oauth2/authorize?${query}`;
  }

  private async ensureDmChannel(): Promise<string> {
    if (this.dmChannelId) return this.dmChannelId;
    const channel = await createDm(this.token, this.ownerUserId);
    this.dmChannelId = channel.id;
    return channel.id;
  }

  private sign(payload: SignedPayload): string {
    const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signature = createHmac("sha256", this.clientSecret).update(encoded).digest("base64url");
    return `${encoded}.${signature}`;
  }

  private verify(token: string, kind: string): SignedPayload {
    const [encoded, signature] = token.split(".");
    if (!encoded || !signature) throw new Error("授權資料無效");
    const expected = createHmac("sha256", this.clientSecret).update(encoded).digest("base64url");
    const actualBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (actualBuffer.length !== expectedBuffer.length || !timingSafeEqual(actualBuffer, expectedBuffer)) {
      throw new Error("授權資料簽章無效");
    }
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SignedPayload;
    if (payload.kind !== kind || payload.exp < Date.now()) throw new Error("授權資料已過期，請重新申請");
    return payload;
  }

  private buttonId(action: "approve" | "deny", userId: string, guildId: string): string {
    const data = `${action}:${userId}:${guildId}`;
    const signature = createHmac("sha256", this.clientSecret).update(data).digest("base64url").slice(0, 12);
    return `approval:${data}:${signature}`;
  }

  private parseButton(value: string): { action: "approve" | "deny"; userId: string; guildId: string } | undefined {
    const [, action, userId, guildId, signature] = value.split(":");
    if ((action !== "approve" && action !== "deny") || !userId || !guildId || !signature) return undefined;
    const expected = createHmac("sha256", this.clientSecret)
      .update(`${action}:${userId}:${guildId}`)
      .digest("base64url")
      .slice(0, 12);
    if (signature !== expected) return undefined;
    return { action, userId, guildId };
  }
}

function canManageGuild(guild: DiscordGuild): boolean {
  const permissions = BigInt(guild.permissions ?? "0");
  return guild.owner === true || (permissions & MANAGE_GUILD) !== 0n || (permissions & ADMINISTRATOR) !== 0n;
}

function parseRecord(content: string): { status: ApprovalStatus; userId: string; guildId: string } | undefined {
  const match = content.match(RECORD_PATTERN);
  if (!match) return undefined;
  return { status: match[1] as ApprovalStatus, userId: match[2]!, guildId: match[3]! };
}

function safe(value: string): string {
  return value.replace(/[@`*_~|\\]/gu, (character) => `\\${character}`).slice(0, 200);
}
