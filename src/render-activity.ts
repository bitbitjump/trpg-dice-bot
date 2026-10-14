type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class RenderActivityTouch {
  private readonly activityUrl: string;
  private readonly minimumIntervalMs: number;
  private readonly fetcher: FetchLike;
  private lastAttemptAt = 0;

  constructor(publicUrl: string, minimumIntervalMs = 30_000, fetcher: FetchLike = fetch) {
    this.activityUrl = `${publicUrl.replace(/\/$/u, "")}/healthz`;
    this.minimumIntervalMs = minimumIntervalMs;
    this.fetcher = fetcher;
  }

  touch(now = Date.now()): boolean {
    if (now - this.lastAttemptAt < this.minimumIntervalMs) return false;
    this.lastAttemptAt = now;
    const url = new URL(this.activityUrl);
    url.searchParams.set("discord_activity", String(now));
    void this.fetcher(url, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
      headers: { "User-Agent": "dice-tower-discord-activity/1.0" },
    }).catch((error) => console.warn("無法更新 Render 活動時間；不影響本次 Discord 指令", error));
    return true;
  }
}

export function isDiscordUserActivity(eventName: string, data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const event = data as {
    author?: { bot?: boolean };
    member?: { user?: { bot?: boolean } };
    user?: { bot?: boolean };
  };
  if (eventName === "INTERACTION_CREATE") return !(event.member?.user?.bot ?? event.user?.bot ?? false);
  if (eventName === "MESSAGE_CREATE") return !event.author?.bot;
  return false;
}
