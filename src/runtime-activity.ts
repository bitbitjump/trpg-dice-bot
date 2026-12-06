export const RUNTIME_ACTIVITY_PATH = "/runtime-activity";
export const IDLE_WINDOW_MS = 15 * 60_000;
type Activity = { kind: "touch" | "status"; at: number };
const encoder = new TextEncoder();
async function key(token: string) { return crypto.subtle.importKey("raw", encoder.encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]); }
const frame = (body: string) => encoder.encode(`dice-tower/runtime-activity/v1\n${body}`);
export async function activityRequest(url: string, token: string, kind: Activity["kind"], at = Date.now()): Promise<Request> {
  const body = JSON.stringify({ kind, at });
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", await key(token), frame(body)));
  return new Request(url, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/json", "X-Dice-Activity-Signature": Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("") }, body, signal: AbortSignal.timeout(5_000) });
}
export async function readActivity(request: Request, token: string, now = Date.now()): Promise<Activity | undefined> {
  const signature = request.headers.get("X-Dice-Activity-Signature");
  if (request.method !== "POST" || !signature || !/^[a-f0-9]{64}$/u.test(signature)) return;
  const reader = request.body?.getReader(); if (!reader) return;
  try {
    const chunks: Uint8Array[] = []; let length = 0;
    for (;;) { const { value, done } = await reader.read(); if (done) break; length += value.length; if (length > 1_024) { await reader.cancel(); return; } chunks.push(value); }
    const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!await crypto.subtle.verify("HMAC", await key(token), Uint8Array.from(signature.match(/../gu)!, (part) => parseInt(part, 16)), frame(body))) return;
    const value = JSON.parse(body) as Activity;
    if (!["touch", "status"].includes(value?.kind) || !Number.isSafeInteger(value.at) || Math.abs(now - value.at) > 120_000) return;
    return value;
  } catch { return; } finally { reader.releaseLock(); }
}
/** Persists one current timestamp, never a user operation history. */
export class CloudRuntimeActivity {
  private readonly url: string; private readonly token: string; private readonly fetcher: typeof fetch;
  constructor(workerUrl: string, token: string, fetcher: typeof fetch = fetch) {
    const url = new URL(workerUrl);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("活動同步需要 HTTPS");
    this.url = new URL(RUNTIME_ACTIVITY_PATH, url.origin).href; this.token = token; this.fetcher = fetcher;
  }
  async touch(): Promise<void> {
    const response = await this.fetcher(await activityRequest(this.url, this.token, "touch"));
    await response.body?.cancel(); if (!response.ok) throw new Error("無法保存目前活動時間");
  }
  async shouldResume(now = Date.now()): Promise<boolean> {
    const response = await this.fetcher(await activityRequest(this.url, this.token, "status", now));
    if (!response.ok) { await response.body?.cancel(); return false; }
    const data = await response.json() as { lastActiveAt?: number };
    return Number.isSafeInteger(data.lastActiveAt) && data.lastActiveAt! <= now + 5_000 && now - data.lastActiveAt! < IDLE_WINDOW_MS;
  }
}
