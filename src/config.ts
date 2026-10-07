try {
  process.loadEnvFile?.();
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

export type BotConfig = {
  token: string;
  applicationId: string;
  clientSecret: string;
  ownerUserId: string;
  publicUrl: string;
  oauthRedirectUri: string;
  guildId?: string;
  port: number;
  botDisplayName: string;
  renderApiKey?: string;
  renderServiceId?: string;
};

export function loadConfig(): BotConfig {
  const token = process.env.DISCORD_TOKEN?.trim();
  const applicationId = process.env.DISCORD_APPLICATION_ID?.trim();
  const clientSecret = process.env.DISCORD_CLIENT_SECRET?.trim();
  const ownerUserId = process.env.DISCORD_OWNER_USER_ID?.trim();
  const publicUrl = process.env.PUBLIC_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim();
  if (!token) throw new Error("缺少 DISCORD_TOKEN；請參考 .env.example");
  if (!applicationId) throw new Error("缺少 DISCORD_APPLICATION_ID；請參考 .env.example");
  if (!clientSecret) throw new Error("缺少 DISCORD_CLIENT_SECRET；核准安裝流程需要 OAuth2 Client Secret");
  if (!ownerUserId) throw new Error("缺少 DISCORD_OWNER_USER_ID；請填入接收核准私訊的 Discord 使用者 ID");
  if (!publicUrl) throw new Error("缺少 PUBLIC_URL；請填入 Render 的 https://….onrender.com 網址");
  const normalizedPublicUrl = publicUrl.replace(/\/$/u, "");
  const oauthRedirectUri = process.env.DISCORD_OAUTH_REDIRECT_URI?.trim()
    || `${normalizedPublicUrl}/oauth/callback`;
  const parsedRedirectUri = new URL(oauthRedirectUri);
  if (parsedRedirectUri.protocol !== "https:") {
    throw new Error("DISCORD_OAUTH_REDIRECT_URI 必須是 https 網址");
  }
  return {
    token,
    applicationId,
    clientSecret,
    ownerUserId,
    publicUrl: normalizedPublicUrl,
    oauthRedirectUri,
    guildId: process.env.DISCORD_GUILD_ID?.trim() || undefined,
    port: parsePort(process.env.PORT),
    botDisplayName: process.env.BOT_DISPLAY_NAME?.trim() || "骰塔",
    renderApiKey: process.env.RENDER_API_KEY?.trim() || undefined,
    renderServiceId: process.env.RENDER_SERVICE_ID?.trim() || undefined,
  };
}

function parsePort(value: string | undefined): number {
  const port = Number(value || 10_000);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new Error("PORT 必須是有效連接埠");
  return port;
}
