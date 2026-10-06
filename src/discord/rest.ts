const API_BASE = "https://discord.com/api/v10";

export async function discordRequest<T>(
  path: string,
  options: { token?: string; method?: string; body?: unknown; attempts?: number } = {},
): Promise<T> {
  const attempts = options.attempts ?? 2;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const response = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? "GET",
      headers: {
        ...(options.token ? { Authorization: `Bot ${options.token}` } : {}),
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });

    if (response.status === 429 && attempt + 1 < attempts) {
      const rateLimit = await response.json() as { retry_after?: number };
      await new Promise((resolve) => setTimeout(resolve, Math.ceil((rateLimit.retry_after ?? 1) * 1_000)));
      continue;
    }
    if (!response.ok) {
      const details = await response.text();
      throw new Error(`Discord API ${response.status} ${response.statusText}: ${details.slice(0, 1_000)}`);
    }
    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  }
  throw new Error("Discord API 請求重試次數已用完");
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

export async function sendChannelMessage(token: string, channelId: string, content: string): Promise<void> {
  await discordRequest(`/channels/${channelId}/messages`, {
    token,
    method: "POST",
    body: messageData(content, false),
  });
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

export async function listDiscordMessages<T>(token: string, channelId: string, limit = 100): Promise<T> {
  return discordRequest(`/channels/${channelId}/messages?limit=${Math.min(100, Math.max(1, limit))}`, { token });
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

export async function updateDeferredComponentMessage(
  applicationId: string,
  interaction: { token: string },
  content: string,
  components: unknown[],
): Promise<void> {
  await discordRequest(`/webhooks/${applicationId}/${interaction.token}/messages/@original`, {
    method: "PATCH",
    body: {
      content,
      components,
      allowed_mentions: { parse: [] },
    },
  });
}

function messageData(content: string, ephemeral: boolean): Record<string, unknown> {
  return {
    content,
    ...(ephemeral ? { flags: 64 } : {}),
    allowed_mentions: { parse: [] },
  };
}
