type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class RenderActivityTouch {
  private readonly activityUrl: string;
  private readonly minimumIntervalMs: number;
  private readonly fetcher: FetchLike;
  private lastAttemptAt = -Infinity;
  private pendingAt?: number;
  private trailing?: ReturnType<typeof setTimeout>;
  private readonly background: (work: Promise<unknown>) => void;

  constructor(publicUrl: string, minimumIntervalMs = 30_000, fetcher: FetchLike = fetch, background: (work: Promise<unknown>) => void = () => {}) {
    this.activityUrl = `${publicUrl.replace(/\/$/u, "")}/healthz`;
    this.minimumIntervalMs = minimumIntervalMs;
    this.fetcher = fetcher;
    this.background = background;
  }

  touch(now = Date.now()): boolean {
    if (now - this.lastAttemptAt < this.minimumIntervalMs) {
      this.pendingAt = now;
      if (!this.trailing) this.trailing = setTimeout(() => {
        this.trailing = undefined;
        const latest = this.pendingAt; this.pendingAt = undefined;
        if (latest !== undefined) this.send(Date.now(), latest);
      }, this.minimumIntervalMs - (now - this.lastAttemptAt));
      return false;
    }
    if (this.trailing) clearTimeout(this.trailing);
    this.trailing = undefined; this.pendingAt = undefined;
    this.send(now, now);
    return true;
  }
  private send(now: number, activityAt: number): void {
    this.lastAttemptAt = now;
    const url = new URL(this.activityUrl);
    url.searchParams.set("discord_activity", String(activityAt));
    const operation = this.fetcher(url, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
      headers: { "User-Agent": "dice-tower-discord-activity/1.0" },
    }).then((response) => response.body?.cancel()).catch((error) => console.warn("無法更新 Render 活動時間；不影響本次 Discord 指令", error instanceof Error ? error.name : "UnknownError"));
    this.background(operation);
  }
}

export function isDiscordUserActivity(eventName: string, data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const event = data as {
    member?: { user?: { bot?: boolean } };
    user?: { bot?: boolean };
  };
  if (eventName === "INTERACTION_CREATE") return !(event.member?.user?.bot ?? event.user?.bot ?? false);
  // Message activity is reported separately by the handler after it accepts the message.
  return false;
}
