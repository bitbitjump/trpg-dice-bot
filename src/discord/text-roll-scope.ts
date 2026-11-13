const SNOWFLAKE = /^\d{17,20}$/u;

export function textRollScopes(value: string | undefined): Set<string> {
  return new Set((value ?? "").split(/[\s,]+/u)
    .filter((item) => /^\d{17,20}\/\d{17,20}$/u.test(item)));
}

export function textRollScope(guildId: string, channelId: string): string {
  return `${guildId}/${channelId}`;
}

export function isSnowflake(value: unknown): value is string {
  return typeof value === "string" && SNOWFLAKE.test(value);
}
