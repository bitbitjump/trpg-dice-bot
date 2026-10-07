import { createDm, listDiscordMessages, sendChannelMessage, sendDiscordMessage } from "./discord/rest.ts";

type MetricSeries = { values?: Array<{ timestamp: string; value: number }> };
type DiscordMessage = { content: string };

export class UsageMonitor {
  private timer?: NodeJS.Timeout;
  private checking?: Promise<boolean>;
  private lastChannelId?: string;
  private readonly sentMarkers = new Set<string>();
  private markersLoaded = false;
  private markerLoading?: Promise<boolean>;
  private lastMarkerLoadAttemptAt = 0;
  private readonly discordToken: string;
  private readonly ownerUserId: string;
  private readonly renderApiKey?: string;
  private readonly renderServiceId?: string;

  constructor(
    discordToken: string,
    ownerUserId: string,
    renderApiKey?: string,
    renderServiceId?: string,
  ) {
    this.discordToken = discordToken;
    this.ownerUserId = ownerUserId;
    this.renderApiKey = renderApiKey;
    this.renderServiceId = renderServiceId;
  }

  get enabled(): boolean {
    return Boolean(this.renderApiKey && this.renderServiceId);
  }

  async initialize(): Promise<void> {
    if (!this.enabled) {
      console.warn("未設定 RENDER_API_KEY / RENDER_SERVICE_ID；80% / 95% 額度保護尚未啟用");
      return;
    }
    this.timer = setInterval(() => void this.check().catch((error) => {
      console.error("Render 額度檢查失敗", error instanceof Error ? error.message : "UnknownError");
    }), 5 * 60_000);
    await this.check();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  noteChannel(channelId?: string): void {
    if (channelId) this.lastChannelId = channelId;
  }

  async check(channelId?: string): Promise<boolean> {
    this.noteChannel(channelId);
    if (!this.enabled) return false;
    if (this.checking) return this.checking;
    this.checking = this.performCheck().finally(() => { this.checking = undefined; });
    return this.checking;
  }

  private async performCheck(): Promise<boolean> {
    const usageHours = await this.fetchUsageHours();
    const percentage = usageHours / 750 * 100;
    const month = currentMonth();
    const markersReady = percentage < 80 || await this.ensureSentMarkersLoaded();
    if (percentage >= 80 && markersReady && !this.sentMarkers.has(`${month}:80`)) {
      await this.notifyOwner(
        `⚠️ Render 免費執行時數已使用約 **${percentage.toFixed(1)}%**（${usageHours.toFixed(1)} / 750 小時）。\n||BOT_USAGE:v1:${month}:80||`,
      );
      this.sentMarkers.add(`${month}:80`);
    }
    if (percentage < 95) return false;
    if (markersReady && !this.sentMarkers.has(`${month}:95`)) {
      if (this.lastChannelId) {
        await sendChannelMessage(this.discordToken, this.lastChannelId, "抱歉，額度滿了，我們下個月再繼續");
      }
      await this.notifyOwner(
        `🛑 Render 免費執行時數已使用約 **${percentage.toFixed(1)}%**。骰子機器人即將暫停，避免任何付費風險。\n||BOT_USAGE:v1:${month}:95||`,
      );
      this.sentMarkers.add(`${month}:95`);
    }
    await this.suspendService();
    return true;
  }

  private async ensureSentMarkersLoaded(): Promise<boolean> {
    if (this.markersLoaded) return true;
    if (this.markerLoading) return this.markerLoading;
    // Cloudflare 封鎖時不要每五分鐘拿 Bot Token 重試。六小時後才允許一次新嘗試。
    if (Date.now() - this.lastMarkerLoadAttemptAt < 6 * 60 * 60_000) return false;
    this.lastMarkerLoadAttemptAt = Date.now();
    this.markerLoading = (async () => {
      try {
        const dm = await createDm(this.discordToken, this.ownerUserId);
        const messages = await listDiscordMessages<DiscordMessage[]>(this.discordToken, dm.id, 100);
        for (const message of messages) {
          const match = message.content.match(/BOT_USAGE:v1:(\d{4}-\d{2}):(80|95)/u);
          if (match) this.sentMarkers.add(`${match[1]}:${match[2]}`);
        }
        this.markersLoaded = true;
        return true;
      } catch (error) {
        console.warn("暫時無法讀取額度通知紀錄；六小時內不再重試 Discord", error instanceof Error ? error.message : "UnknownError");
        return false;
      }
    })().finally(() => { this.markerLoading = undefined; });
    return this.markerLoading;
  }

  private async fetchUsageHours(): Promise<number> {
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const resolutionSeconds = 3_600;
    const query = new URLSearchParams({
      startTime: start.toISOString(),
      endTime: now.toISOString(),
      resolutionSeconds: String(resolutionSeconds),
      resource: this.renderServiceId!,
    });
    const response = await fetch(`https://api.render.com/v1/metrics/instance-count?${query}`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${this.renderApiKey}` },
    });
    if (!response.ok) throw new Error(`Render Metrics API ${response.status}`);
    const series = await response.json() as MetricSeries[];
    return series.reduce((total, item) => total + (item.values ?? []).reduce((sum, point) => {
      return sum + Math.max(0, point.value) * resolutionSeconds / 3_600;
    }, 0), 0);
  }

  private async notifyOwner(content: string): Promise<void> {
    const dm = await createDm(this.discordToken, this.ownerUserId);
    await sendDiscordMessage(this.discordToken, dm.id, { content, allowed_mentions: { parse: [] } });
  }

  private async suspendService(): Promise<void> {
    const response = await fetch(`https://api.render.com/v1/services/${this.renderServiceId}/suspend`, {
      method: "POST",
      headers: { Accept: "application/json", Authorization: `Bearer ${this.renderApiKey}` },
    });
    if (!response.ok && response.status !== 409) throw new Error(`Render Suspend API ${response.status}`);
  }
}

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}
