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
  assertDiscordApiAvailable,
  DiscordApiCircuitOpenError,
  DISCORD_USER_AGENT,
  recordDiscordCloudflareBlock,
} from "./discord/rest.ts";

const MANAGE_GUILD = 0x20n;
const ADMINISTRATOR = 0x8n;
const BOT_PERMISSIONS = "361314233360";
const RECORD_PATTERN = /BOT_APPROVAL:v1:(pending|approved|denied):(\d+):(\d+)/u;

export type DiscordUser = { id: string; username: string; global_name?: string | null };
export type DiscordGuild = { id: string; name: string; owner?: boolean; permissions?: string };
export type OAuthMode = "install" | "manage" | "profile";
export type ManagementSession = {
  userId: string;
  userName: string;
  guilds: Array<{ id: string; name: string }>;
};
type ApprovalStatus = "pending" | "approved" | "denied";
type ApprovalMessage = { id: string; channel_id?: string; content: string; author?: { id?: string } };
type ComponentInteraction = {
  id: string;
  token: string;
  type: number;
  user?: DiscordUser;
  member?: { user?: DiscordUser };
  data?: { custom_id?: string };
  message?: ApprovalMessage;
};

type InstallRequest = { userId: string; userName: string; userHandle: string; guildId: string; guildName: string };
type RequestMessage = { messageId: string; status: ApprovalStatus };

type SignedPayload = Record<string, unknown> & { exp: number; kind: string };

export class ApprovalManager {
  private dmChannelId?: string;
  private readonly approvedGuilds = new Set<string>();
  private readonly persistedGuilds = new Set<string>();
  private readonly decisionsThisProcess = new Set<string>();
  private readonly requestMessages = new Map<string, RequestMessage>();
  private readonly openingRequests = new Map<string, Promise<string>>();
  private readonly token: string;
  private readonly applicationId: string;
  private readonly clientSecret: string;
  private readonly ownerUserId: string;
  private readonly publicUrl: string;
  private readonly oauthRedirectUri: string;
  private approvalRecordsLoaded = false;
  private initialization?: Promise<void>;
  private lastInitializationAttemptAt = 0;
  onPersistedGuildsChanged?: () => void;

  constructor(
    token: string,
    applicationId: string,
    clientSecret: string,
    ownerUserId: string,
    publicUrl: string,
    oauthRedirectUri = `${publicUrl}/oauth/callback`,
  ) {
    this.token = token;
    this.applicationId = applicationId;
    this.clientSecret = clientSecret;
    this.ownerUserId = ownerUserId;
    this.publicUrl = publicUrl;
    this.oauthRedirectUri = oauthRedirectUri;
  }

  async initialize(): Promise<void> {
    if (this.initialization) return this.initialization;
    this.lastInitializationAttemptAt = Date.now();
    this.initialization = (async () => {
      try {
        const channel = await createDm(this.token, this.ownerUserId);
        this.dmChannelId = channel.id;
        const decisions = new Map<string, "approved" | "denied">();
        const requestMessages = new Map<string, RequestMessage>();
        let before: string | undefined;
        for (;;) {
          const messages = await listDiscordMessages<ApprovalMessage[]>(this.token, channel.id, 100, before);
          for (const message of messages) {
            if (message.author?.id !== this.applicationId) continue;
            const record = parseRecord(message.content);
            if (!record) continue;
            const key = `${record.userId}:${record.guildId}`;
            if (!requestMessages.has(key)) requestMessages.set(key, { messageId: message.id, status: record.status });
            if (record.status !== "pending" && !decisions.has(record.guildId)) {
              decisions.set(record.guildId, record.status);
            }
          }
          if (messages.length < 100) break;
          const oldest = messages.at(-1)?.id;
          if (!oldest || oldest === before) throw new Error("核准紀錄分頁未前進");
          before = oldest;
        }
        for (const [guildId, status] of decisions) {
          if (status !== "approved" || this.decisionsThisProcess.has(guildId)) continue;
          this.approvedGuilds.add(guildId);
          this.persistedGuilds.add(guildId);
        }
        for (const [key, ref] of requestMessages) {
          if (!this.requestMessages.has(key)) this.requestMessages.set(key, ref);
        }
        this.approvalRecordsLoaded = true;
      } catch (error) {
        console.warn("尚無法開啟擁有者私訊；稍後會自動重試", error instanceof Error ? error.message : "UnknownError");
      }
    })();
    try {
      await this.initialization;
    } finally {
      this.initialization = undefined;
    }
  }

  async persistedGuildSnapshot(): Promise<string[] | undefined> {
    if (!this.approvalRecordsLoaded && (this.initialization || Date.now() - this.lastInitializationAttemptAt >= 30_000)) {
      await this.initialize();
    }
    if (this.approvalRecordsLoaded) return [...this.persistedGuilds].sort();
  }

  oauthStartUrl(mode: OAuthMode = "install"): string {
    const state = this.sign({ kind: "oauth", mode, exp: Date.now() + 10 * 60_000 });
    const query = new URLSearchParams({
      response_type: "code",
      client_id: this.applicationId,
      scope: mode === "profile" ? "identify" : "identify guilds",
      redirect_uri: this.oauthRedirectUri,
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
      redirect_uri: this.oauthRedirectUri,
    });
    const auth = await discordOAuthJson<{ access_token?: string }>("/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!auth.access_token) throw new Error("Discord 登入沒有回傳存取權杖，請返回首頁重試");
    const headers = { Authorization: `Bearer ${auth.access_token}` };
    const mode: OAuthMode = statePayload.mode === "manage" || statePayload.mode === "profile"
      ? statePayload.mode
      : "install";
    const userResponse = await discordOAuthJson<DiscordUser>("/users/@me", { headers });
    const guildsResponse = mode === "profile"
      ? []
      : await discordOAuthJson<DiscordGuild[]>("/users/@me/guilds", { headers });
    const guilds = mode === "install" ? guildsResponse.filter(canManageGuild) : guildsResponse;
    return { user: userResponse, guilds, mode };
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
    if (!session.guilds.some((guild) => guild.id === guildId)) {
      throw new Error("你不是此伺服器成員，或登入資料已失效");
    }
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
      throw new Error("你不是此伺服器成員，或登入資料已失效");
    }
    if (typeof payload.tableName !== "string" || payload.tableName.length === 0) {
      throw new Error("骰表名稱無效");
    }
    return { guildId: payload.guildId, tableName: payload.tableName };
  }

  createTableSaveToken(session: ManagementSession, guildId: string, originalName?: string): string {
    if (!session.guilds.some((guild) => guild.id === guildId)) {
      throw new Error("你不是此伺服器成員，或登入資料已失效");
    }
    return this.sign({
      kind: "table-save",
      exp: Date.now() + 30 * 60_000,
      userId: session.userId,
      guildId,
      originalName: originalName ?? null,
    });
  }

  verifyTableSave(
    session: ManagementSession,
    token: string,
  ): { guildId: string; originalName?: string } {
    const payload = this.verify(token, "table-save") as SignedPayload & {
      userId: string;
      guildId: string;
      originalName?: string | null;
    };
    if (payload.userId !== session.userId || !session.guilds.some((guild) => guild.id === payload.guildId)) {
      throw new Error("你不是此伺服器成員，或登入資料已失效");
    }
    if (payload.originalName !== null && payload.originalName !== undefined
      && (typeof payload.originalName !== "string" || payload.originalName.length === 0)) {
      throw new Error("原始骰表名稱無效");
    }
    return { guildId: payload.guildId, originalName: payload.originalName ?? undefined };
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
    const request = this.verify(token, "request") as SignedPayload & InstallRequest;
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
    const key = `${request.userId}:${request.guildId}`;
    const opening = this.openingRequests.get(key);
    if (opening) return opening;
    const operation = this.openInstallRequest(request, key);
    this.openingRequests.set(key, operation);
    try { return await operation; }
    finally { this.openingRequests.delete(key); }
  }

  private async openInstallRequest(request: InstallRequest, key: string): Promise<string> {
    const approved = await this.persistedGuildSnapshot();
    if (!approved) throw new Error("暫時無法讀取安裝申請，請稍候再登入查看");
    const status = { kind: "status", exp: Date.now() + 48 * 60 * 60_000, userId: request.userId, guildId: request.guildId };
    if (this.persistedGuilds.has(request.guildId)) return this.sign({ ...status, guildApproved: true });

    const channelId = await this.ensureDmChannel();
    const existing = this.requestMessages.get(key);
    if (existing?.status === "pending") return this.sign({ ...status, channelId, messageId: existing.messageId });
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
    this.requestMessages.set(key, { messageId: message.id, status: "pending" });
    return this.sign({ ...status, channelId, messageId: message.id });
  }

  async getStatus(token: string): Promise<{ status: ApprovalStatus | "unavailable"; installUrl?: string }> {
    let request: SignedPayload & {
      channelId?: string; messageId?: string; userId: string; guildId: string; autoApproved?: boolean; guildApproved?: boolean;
    };
    try { request = this.verify(token, "status") as typeof request; }
    catch { return { status: "unavailable" }; }
    if (request.guildApproved) {
      if (!await this.persistedGuildSnapshot()) throw new Error("暫時無法讀取安裝申請");
      if (this.persistedGuilds.has(request.guildId)) {
        return { status: "approved", installUrl: this.installUrl(request.guildId) };
      }
      return { status: "unavailable" };
    }
    if (request.autoApproved && request.userId === this.ownerUserId && this.approvedGuilds.has(request.guildId)) {
      return { status: "approved", installUrl: this.installUrl(request.guildId) };
    }
    if (!request.channelId || !request.messageId) throw new Error("申請狀態資料不完整");
    const message = await getDiscordMessage<ApprovalMessage>(this.token, request.channelId, request.messageId);
    const record = parseRecord(message.content);
    if (!record || message.author?.id !== this.applicationId || record.userId !== request.userId || record.guildId !== request.guildId) {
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
    const key = `${parsed.userId}:${parsed.guildId}`;
    const existing = this.requestMessages.get(key);
    if (!existing || existing.messageId === message.id) {
      this.requestMessages.set(key, { messageId: message.id, status });
    }
    this.decisionsThisProcess.add(parsed.guildId);
    if (status === "approved") {
      this.approvedGuilds.add(parsed.guildId);
      this.persistedGuilds.add(parsed.guildId);
    } else {
      this.approvedGuilds.delete(parsed.guildId);
      this.persistedGuilds.delete(parsed.guildId);
    }
    this.onPersistedGuildsChanged?.();
    return true;
  }

  isOwner(userId: string): boolean {
    return userId === this.ownerUserId;
  }

  async isGuildApproved(guildId: string): Promise<boolean> {
    if (!this.approvalRecordsLoaded && Date.now() - this.lastInitializationAttemptAt >= 30_000) {
      await this.initialize();
    }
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
          this.decisionsThisProcess.add(guildId);
          this.onPersistedGuildsChanged?.();
        } catch (error) {
          console.error("無法保存首次安裝核准紀錄", error instanceof Error ? error.message : "UnknownError");
        }
      }
      return false;
    }
    if (!this.approvalRecordsLoaded) {
      console.warn(`核准紀錄尚未載入；為避免誤退，暫不處理伺服器 ${guildId}`);
      return false;
    }
    try {
      await leaveGuild(this.token, guildId);
      return true;
    } catch (error) {
      if (error instanceof Error && /^Discord API 404\b/u.test(error.message)) return false;
      throw error;
    }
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

async function discordOAuthJson<T>(path: string, init: RequestInit): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response: Response;
    try {
      assertDiscordApiAvailable();
      const headers = new Headers(init.headers);
      headers.set("User-Agent", DISCORD_USER_AGENT);
      response = await fetch(`https://discord.com/api/v10${path}`, {
        ...init,
        headers,
        signal: init.signal ?? AbortSignal.timeout(10_000),
      });
    } catch (error) {
      if (error instanceof DiscordApiCircuitOpenError) throw error;
      if (attempt === 2) throw new Error("暫時無法連線 Discord，請稍候 1–2 分鐘後從首頁重新登入", { cause: error });
      await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 1_000));
      continue;
    }
    const text = await response.text();
    if (recordDiscordCloudflareBlock(response, text)) throw new DiscordApiCircuitOpenError();
    if (response.status === 429 || response.status >= 500) {
      if (attempt < 2) {
        const retryAfter = oauthRetryAfterMs(response, text, attempt);
        if (retryAfter <= 5_000) {
          await new Promise((resolve) => setTimeout(resolve, retryAfter));
          continue;
        }
      }
      throw new Error("Discord 暫時限制登入請求，請稍候 1–2 分鐘後從首頁重新登入");
    }
    if (!response.ok) {
      throw new Error(response.status === 400
        ? "Discord 授權碼已失效，請返回首頁重新登入"
        : "Discord 登入授權失敗，請返回首頁重試");
    }
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      if (attempt === 2) throw new Error("Discord 登入服務回傳異常，請稍候 1–2 分鐘後重試", { cause: error });
      await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 1_000));
    }
  }
  throw new Error("Discord 登入服務暫時無法使用");
}

function oauthRetryAfterMs(response: Response, body: string, attempt: number): number {
  const rawHeader = response.headers.get("Retry-After") ?? response.headers.get("X-RateLimit-Reset-After");
  const header = rawHeader === null ? Number.NaN : Number(rawHeader);
  if (Number.isFinite(header) && header >= 0) return Math.ceil(header * 1_000);
  try {
    const parsed = JSON.parse(body) as { retry_after?: number };
    if (typeof parsed.retry_after === "number" && parsed.retry_after >= 0) return Math.ceil(parsed.retry_after * 1_000);
  } catch {
    // Cloudflare 的 HTML 限流頁沒有 JSON retry_after。
  }
  return (attempt + 1) * 1_000;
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
