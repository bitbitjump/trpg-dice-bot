import { isSnowflake } from "./text-roll-scope.ts";

export const SYNC_PATH = "/sync-guilds";
export const SYNC_WINDOW = 120_000;
export const MAX_SYNC_BYTES = 64 * 1024;
const encoder = new TextEncoder();

export type GuildSnapshot = { timestamp: number; guildIds: string[] };

async function signingKey(token: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw", encoder.encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
}

function signedBody(timestamp: number, body: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`dice-tower/text-roll/sync-guilds/v1\n${timestamp}\n${body}`);
}

export async function signedGuildRequest(url: string, token: string, snapshot: GuildSnapshot): Promise<Request> {
  const { timestamp, guildIds } = snapshot;
  const body = JSON.stringify(guildIds);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(token), signedBody(timestamp, body)));
  return new Request(url, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      "X-Dice-Timestamp": String(timestamp),
      "X-Dice-Signature": Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""),
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });
}

export async function readGuildSnapshot(request: Request, token: string, now = Date.now()): Promise<GuildSnapshot | undefined> {
  const rawTimestamp = request.headers.get("X-Dice-Timestamp");
  const signature = request.headers.get("X-Dice-Signature");
  if (!rawTimestamp || !/^\d{13}$/u.test(rawTimestamp) || !signature || !/^[0-9a-f]{64}$/u.test(signature)) return;
  const timestamp = Number(rawTimestamp);
  if (Math.abs(now - timestamp) > SYNC_WINDOW) return;
  const reader = request.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_SYNC_BYTES) { await reader.cancel(); return; }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    const bytes = Uint8Array.from(signature.match(/../gu)!, (byte) => Number.parseInt(byte, 16));
    if (!await crypto.subtle.verify("HMAC", await signingKey(token), bytes, signedBody(timestamp, body))) return;
    const guildIds: unknown = JSON.parse(body);
    if (!Array.isArray(guildIds) || !guildIds.every(isSnowflake)) return;
    return { timestamp, guildIds: [...new Set(guildIds)] };
  } catch {
    return;
  } finally {
    reader.releaseLock();
  }
}

export class TextRollApprovalSync {
  private readonly url: string;
  private readonly token: string;
  private readonly getGuildIds: () => Promise<string[] | undefined>;
  private published = new Set<string>();
  private timestamp = 0;
  private pending = false;
  private running = false;

  constructor(workerUrl: string, token: string, getGuildIds: () => Promise<string[] | undefined>) {
    const url = new URL(workerUrl);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("文字骰同步網址需要 HTTPS");
    this.url = new URL(SYNC_PATH, url.origin).href;
    this.token = token;
    this.getGuildIds = getGuildIds;
  }

  handlesGuild(guildId: string): boolean {
    return this.published.has(guildId);
  }

  refresh(): void {
    this.pending = true;
    if (!this.running) void this.publish();
  }

  private async publish(): Promise<void> {
    this.running = true;
    try {
      while (this.pending) {
        this.pending = false;
        try {
          const guildIds = await this.getGuildIds();
          if (!guildIds) continue;
          this.timestamp = Math.max(Date.now(), this.timestamp + 1);
          const request = await signedGuildRequest(this.url, this.token, { timestamp: this.timestamp, guildIds });
          const response = await fetch(request);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const status = await response.json() as { ready?: boolean };
          this.published = new Set(status.ready === true ? guildIds : []);
        } catch {
          this.published.clear();
          console.warn("文字骰伺服器清單同步失敗，稍後會重試");
        }
      }
    } finally {
      this.running = false;
    }
  }
}
