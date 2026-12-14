const API_BASE = "https://discord.com/api/v10";
export const DISCORD_USER_AGENT = "DiscordBot (https://github.com/bitbitjump/trpg-dice-bot, 0.1.0)";
const CLOUDFLARE_COOLDOWN_MS = 30 * 60_000;
let discordApiBlockedUntil = 0;

export class DiscordApiCircuitOpenError extends Error {
  constructor() {
    super("Discord 暫時封鎖 Render 共用連線；為避免延長封鎖，骰塔已停止重試 30 分鐘");
    this.name = "DiscordApiCircuitOpenError";
  }
}

export function assertDiscordApiAvailable(): void {
  if (Date.now() < discordApiBlockedUntil) throw new DiscordApiCircuitOpenError();
}

export function recordDiscordCloudflareBlock(response: Response, body: string): boolean {
  if (response.status !== 403 && response.status !== 429) return false;
  const contentType = response.headers.get("Content-Type") ?? "";
  if (!contentType.toLocaleLowerCase().includes("text/html") && !/<(?:!doctype|html|title)\b/iu.test(body)) return false;
  if (!/cloudflare|access denied|restrict access/iu.test(body)) return false;
  discordApiBlockedUntil = Date.now() + CLOUDFLARE_COOLDOWN_MS;
  return true;
}

export async function discordRequest<T>(
  path: string,
  options: {
    token?: string;
    method?: string;
    body?: unknown;
    attempts?: number;
    retryDelayMs?: number;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 500);
  const timeoutMs = Math.max(1, options.timeoutMs ?? 10_000);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let response: Response;
    try {
      assertDiscordApiAvailable();
      response = await fetch(`${API_BASE}${path}`, {
        method: options.method ?? "GET",
        headers: {
          "User-Agent": DISCORD_USER_AGENT,
          ...(options.token ? { Authorization: `Bot ${options.token}` } : {}),
          ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof DiscordApiCircuitOpenError) throw error;
      if (attempt + 1 >= attempts) throw error;
      await waitBeforeRetry(retryDelayMs, attempt);
      continue;
    }

    if (response.status === 403 || response.status === 429) {
      const blockedBody = await response.clone().text();
      if (recordDiscordCloudflareBlock(response, blockedBody)) throw new DiscordApiCircuitOpenError();
    }
    if (response.status === 429 && attempt + 1 < attempts) {
      const rateLimit = safeJson(await response.text()) as { retry_after?: number } | undefined;
      const rawHeader = response.headers.get("Retry-After") ?? response.headers.get("X-RateLimit-Reset-After");
      const headerDelay = rawHeader === null ? Number.NaN : Number(rawHeader);
      const retryAfter = Number.isFinite(headerDelay) && headerDelay >= 0 ? headerDelay : rateLimit?.retry_after ?? 1;
      await new Promise((resolve) => setTimeout(resolve, Math.ceil(retryAfter * 1_000)));
      continue;
    }
    const details = response.status === 204 ? "" : await response.text();
    if (!response.ok) {
      if (response.status >= 500 && attempt + 1 < attempts) {
        await waitBeforeRetry(retryDelayMs, attempt);
        continue;
      }
      throw new Error(`Discord API ${response.status} ${response.statusText}: ${summarizeDiscordBody(details)}`);
    }
    if (response.status === 204) return undefined as T;
    const parsed = safeJson(details);
    if (parsed !== undefined) return parsed as T;
    if (attempt + 1 < attempts) {
      await waitBeforeRetry(retryDelayMs, attempt);
      continue;
    }
    throw new Error(`Discord API 回傳非 JSON 內容：${details.slice(0, 200)}`);
  }
  throw new Error("Discord API 請求重試次數已用完");
}

function safeJson(value: string): unknown | undefined {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function summarizeDiscordBody(value: string): string {
  const title = /<title>([^<]+)<\/title>/iu.exec(value)?.[1]?.trim();
  return title || value.replace(/\s+/gu, " ").trim().slice(0, 500) || "空白回應";
}

async function waitBeforeRetry(baseDelayMs: number, attempt: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
}

export async function registerCommands(
  token: string,
  applicationId: string,
  commands: unknown[],
  guildId?: string,
): Promise<unknown> {
  const path = guildId
    ? `/applications/${applicationId}/guilds/${guildId}/commands`
    : `/applications/${applicationId}/commands`;
  return discordRequest(path, { token, method: "PUT", body: commands });
}

export async function ensureCommandsRegistered(
  token: string,
  applicationId: string,
  commands: unknown[],
  guildId?: string,
): Promise<boolean> {
  const path = guildId
    ? `/applications/${applicationId}/guilds/${guildId}/commands`
    : `/applications/${applicationId}/commands`;
  const current = await discordRequest<unknown[]>(`${path}?with_localizations=true`, { token, attempts: 1 });
  if (registeredCommandsMatch(current, commands)) return false;
  await registerCommands(token, applicationId, commands, guildId);
  return true;
}

export function registeredCommandsMatch(current: unknown[], expected: unknown[]): boolean {
  if (current.length !== expected.length) return false;
  const currentByName = new Map(current.map((command) => [objectName(command), command]));
  return expected.every((command) => {
    const name = objectName(command);
    return Boolean(name) && matchesExpectedShape(currentByName.get(name), command);
  });
}

function objectName(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const name = (value as Record<string, unknown>).name;
  return typeof name === "string" ? name : undefined;
}

function matchesExpectedShape(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual)
      && actual.length === expected.length
      && expected.every((item, index) => matchesExpectedShape(actual[index], item));
  }
  if (expected && typeof expected === "object") {
    if (!actual || typeof actual !== "object" || Array.isArray(actual)) return false;
    const actualRecord = actual as Record<string, unknown>;
    return Object.entries(expected as Record<string, unknown>)
      .every(([key, value]) => matchesExpectedShape(actualRecord[key], value));
  }
  return Object.is(actual, expected);
}

export async function replyInteraction(
  applicationId: string,
  interaction: { id: string; token: string },
  chunks: string[],
  ephemeral: boolean,
): Promise<void> {
  const first = chunks[0] ?? "完成";
  await discordRequest(`/interactions/${interaction.id}/${interaction.token}/callback`, {
    method: "POST",
    body: {
      type: 4,
      data: messageData(first, ephemeral),
    },
  });
  for (const chunk of chunks.slice(1)) {
    await discordRequest(`/webhooks/${applicationId}/${interaction.token}`, {
      method: "POST",
      body: messageData(chunk, ephemeral),
    });
  }
}

export async function replyInteractionData(
  interaction: { id: string; token: string },
  data: Record<string, unknown>,
): Promise<void> {
  await discordRequest(`/interactions/${interaction.id}/${interaction.token}/callback`, {
    method: "POST",
    body: { type: 4, data: { ...data, allowed_mentions: { parse: [] } } },
  });
}

export async function sendInteractionFollowup(
  applicationId: string,
  interactionToken: string,
  content: string,
  ephemeral = false,
): Promise<void> {
  await discordRequest(`/webhooks/${applicationId}/${interactionToken}`, {
    method: "POST",
    body: messageData(content, ephemeral),
  });
}

export async function showInteractionModal(
  interaction: { id: string; token: string },
  customId: string,
  title: string,
  components: unknown[],
): Promise<void> {
  await discordRequest(`/interactions/${interaction.id}/${interaction.token}/callback`, {
    method: "POST",
    body: { type: 9, data: { custom_id: customId, title, components } },
  });
}

export async function sendChannelMessage(token: string, channelId: string, content: string): Promise<void> {
  await discordRequest(`/channels/${channelId}/messages`, {
    token,
    method: "POST",
    body: messageData(content, false),
  });
}

export async function replyToChannelMessage(token: string, channelId: string, messageId: string, content: string): Promise<void> {
  const reference = { message_id: messageId, fail_if_not_exists: false };
  if (content.length > 1_900) {
    await sendChannelAttachment(token, channelId, "骰值太長，完整擲骰結果請見附件。", "dice-roll.txt", content, messageId);
    return;
  }
  await postChannelMessage(token, channelId, JSON.stringify({
    content, message_reference: reference, nonce: messageId, enforce_nonce: true,
    allowed_mentions: { parse: [], replied_user: false },
  }), true);
}

const channelCooldowns = new Map<string, number>();
let globalChannelCooldown = 0;

async function postChannelMessage(token: string, channelId: string, body: string | FormData, retryLimited: boolean): Promise<void> {
  const deadline = Date.now() + 25_000;
  for (let attempt = 0; ; attempt++) {
    const now = Date.now();
    for (const [id, until] of channelCooldowns) if (until <= now) channelCooldowns.delete(id);
    const until = Math.max(globalChannelCooldown, channelCooldowns.get(channelId) ?? 0);
    if (until > now) {
      if (until > deadline) throw new Error("Discord 訊息限流等待超時");
      await new Promise((resolve) => setTimeout(resolve, until - now));
      continue;
    }
    assertDiscordApiAvailable();
    const response = await fetch(`${API_BASE}/channels/${channelId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${token}`,
        "User-Agent": DISCORD_USER_AGENT,
        ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}),
      },
      body,
      signal: AbortSignal.timeout(Math.max(1, Math.min(10_000, deadline - Date.now()))),
    });
    if (response.ok) {
      void response.body?.cancel().catch(() => {});
      const resetAfter = Number(response.headers.get("X-RateLimit-Reset-After"));
      if (response.headers.get("X-RateLimit-Remaining") === "0" && Number.isFinite(resetAfter) && resetAfter > 0) {
        channelCooldowns.set(channelId, Date.now() + Math.ceil(resetAfter * 1_000));
      }
      return;
    }
    const details = await response.text();
    if (recordDiscordCloudflareBlock(response, details)) throw new DiscordApiCircuitOpenError();
    if (response.status === 429) {
      const limited = safeJson(details) as { retry_after?: number; global?: boolean } | undefined;
      const delay = Number(response.headers.get("Retry-After") ?? limited?.retry_after ?? Number.NaN);
      if (Number.isFinite(delay) && delay >= 0) {
        const reset = Date.now() + Math.ceil(delay * 1_000) + 25;
        if (limited?.global || response.headers.get("X-RateLimit-Global") === "true") {
          globalChannelCooldown = Math.max(globalChannelCooldown, reset);
        } else {
          channelCooldowns.set(channelId, Math.max(channelCooldowns.get(channelId) ?? 0, reset));
        }
        if (retryLimited && attempt < 2 && reset <= deadline) continue;
      }
    }
    throw new Error(`Discord 訊息傳送失敗 ${response.status}：${summarizeDiscordBody(details)}`);
  }
}

export async function createDm(token: string, recipientId: string): Promise<{ id: string }> {
  return discordRequest("/users/@me/channels", {
    token,
    method: "POST",
    body: { recipient_id: recipientId },
  });
}

export async function sendDiscordMessage<T = { id: string }>(
  token: string,
  channelId: string,
  body: Record<string, unknown>,
): Promise<T> {
  return discordRequest(`/channels/${channelId}/messages`, { token, method: "POST", body });
}

export async function getDiscordMessage<T>(token: string, channelId: string, messageId: string): Promise<T> {
  return discordRequest(`/channels/${channelId}/messages/${messageId}`, { token });
}

export async function listDiscordMessages<T>(token: string, channelId: string, limit = 100, before?: string): Promise<T> {
  const params = new URLSearchParams({ limit: String(Math.min(100, Math.max(1, limit))) });
  if (before) params.set("before", before);
  return discordRequest(`/channels/${channelId}/messages?${params}`, { token });
}

export async function listCurrentBotGuilds(token: string): Promise<Array<{ id: string; name: string }>> {
  const guilds: Array<{ id: string; name: string }> = [];
  const pageSize = 200;
  const query = new URLSearchParams({ limit: String(pageSize) });
  for (;;) {
    const page = await discordRequest<typeof guilds>(`/users/@me/guilds?${query}`, { token });
    guilds.push(...page);
    if (page.length < pageSize) return guilds;
    const next = page.reduce((latest, { id }) => BigInt(id) > latest ? BigInt(id) : latest, 0n);
    const previous = query.get("after");
    if (next === 0n || previous && next <= BigInt(previous)) throw new Error("Discord 伺服器清單分頁未前進");
    query.set("after", next.toString());
  }
}

export async function leaveGuild(token: string, guildId: string): Promise<void> {
  await discordRequest(`/users/@me/guilds/${guildId}`, { token, method: "DELETE" });
}

export async function deferComponentUpdate(
  interaction: { id: string; token: string },
): Promise<void> {
  await discordRequest(`/interactions/${interaction.id}/${interaction.token}/callback`, {
    method: "POST",
    body: { type: 6 },
  });
}

export async function deferInteractionResponse(
  interaction: { id: string; token: string },
  ephemeral: boolean,
): Promise<void> {
  await discordRequest(`/interactions/${interaction.id}/${interaction.token}/callback`, {
    method: "POST",
    body: { type: 5, data: ephemeral ? { flags: 64 } : {} },
  });
}

export async function editDeferredInteraction(
  applicationId: string,
  interactionToken: string,
  content: string,
): Promise<void> {
  await discordRequest(`/webhooks/${applicationId}/${interactionToken}/messages/@original`, {
    method: "PATCH",
    body: messageData(content, false),
  });
}

export async function editDiscordMessage<T = { id: string }>(
  token: string,
  channelId: string,
  messageId: string,
  body: Record<string, unknown>,
): Promise<T> {
  return discordRequest(`/channels/${channelId}/messages/${messageId}`, { token, method: "PATCH", body });
}

export async function deleteDiscordMessage(token: string, channelId: string, messageId: string): Promise<void> {
  await discordRequest(`/channels/${channelId}/messages/${messageId}`, { token, method: "DELETE" });
}

export async function createPrivateThread(
  token: string,
  channelId: string,
  name: string,
): Promise<{ id: string }> {
  return discordRequest(`/channels/${channelId}/threads`, {
    token,
    method: "POST",
    body: { name, type: 12, invitable: false, auto_archive_duration: 1_440 },
  });
}

export async function addThreadMember(token: string, threadId: string, userId: string): Promise<void> {
  await discordRequest(`/channels/${threadId}/thread-members/${userId}`, { token, method: "PUT" });
}

export async function sendChannelAttachment(
  token: string,
  channelId: string,
  content: string,
  filename: string,
  data: string,
  replyToMessageId?: string,
): Promise<void> {
  const form = new FormData();
  form.set("payload_json", JSON.stringify({
    content,
    allowed_mentions: { parse: [], replied_user: false },
    ...(replyToMessageId ? {
      message_reference: { message_id: replyToMessageId, fail_if_not_exists: false },
      nonce: replyToMessageId, enforce_nonce: true,
    } : {}),
  }));
  form.set("files[0]", new Blob([data], { type: filename.endsWith(".txt") ? "text/plain;charset=utf-8" : "application/json" }), filename);
  await postChannelMessage(token, channelId, form, Boolean(replyToMessageId));
}

export async function updateDeferredComponentMessage(
  applicationId: string,
  interaction: { token: string },
  content: string,
  components: unknown[],
  embeds?: unknown[],
): Promise<void> {
  await discordRequest(`/webhooks/${applicationId}/${interaction.token}/messages/@original`, {
    method: "PATCH",
    body: {
      content,
      components,
      ...(embeds ? { embeds } : {}),
      allowed_mentions: { parse: [] },
    },
  });
}

export async function showComponentWarning(
  applicationId: string,
  interaction: { token: string; message?: { content?: string } },
  message: string,
): Promise<void> {
  const content = interaction.message?.content?.split("\n\n⚠️ ")[0] ?? "";
  await discordRequest(`/webhooks/${applicationId}/${interaction.token}/messages/@original`, {
    method: "PATCH",
    body: { content: `${content.slice(0, 1600)}\n\n⚠️ ${message.slice(0, 350)}`.trim(), allowed_mentions: { parse: [] } },
  });
}

function messageData(content: string, ephemeral: boolean): Record<string, unknown> {
  return {
    content,
    ...(ephemeral ? { flags: 64 } : {}),
    allowed_mentions: { parse: [] },
  };
}
