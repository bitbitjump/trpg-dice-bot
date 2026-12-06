import { parseCocShortcut } from "./shortcuts.ts";
import { parsePcMessage } from "../characters/pc-types.ts";
import { isSnowflake } from "../discord/text-roll-scope.ts";

export const SHORTCUT_PATH = "/api/coc-shortcut";
export type ShortcutMessage = { id: string; guild_id: string; channel_id: string; content: string; author: { id: string }; type: 0 };
const HEADER = "X-Dice-Shortcut-Signature";
async function signature(body: string, token: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`dice-tower/coc-shortcut/v1\n${body}`))), (v) => v.toString(16).padStart(2, "0")).join("");
}
export async function readShortcut(body: string, signed: string, token: string, now = Date.now()): Promise<ShortcutMessage | undefined> {
  if (body.length > 4_000 || !/^[a-f0-9]{64}$/u.test(signed)) return;
  const expected = await signature(body, token);
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ signed.charCodeAt(i);
  if (difference) return;
  try {
    const m = JSON.parse(body) as ShortcutMessage;
    if (!isSnowflake(m.id) || !isSnowflake(m.guild_id) || !isSnowflake(m.channel_id) || !isSnowflake(m.author?.id)
      || m.type !== 0 || typeof m.content !== "string" || !(parseCocShortcut(m.content) || parsePcMessage(m.content))) return;
    const created = Number((BigInt(m.id) >> 22n) + 1420070400000n);
    if (now - created > 120_000 || created - now > 5_000) return;
    return m;
  } catch { return; }
}

/** Warm with read-only requests; submit the actual roll once, never replay an ambiguous mutation. */
export async function forwardShortcut(baseUrl: string, token: string, message: ShortcutMessage, fetcher = fetch,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now): Promise<void> {
  const url = new URL(baseUrl);
  if (url.protocol !== "https:") throw new Error("簡寫入口須使用 HTTPS");
  const deadline = now() + 85_000;
  let ready = false;
  for (let attempt = 0; attempt < 16 && now() < deadline; attempt++) {
    try {
      const response = await fetcher(new URL("/healthz", url), { redirect: "manual", signal: AbortSignal.timeout(5_000) });
      const data = response.ok && response.headers.get("content-type")?.includes("application/json") ? await response.json() as { ok?: boolean } : undefined;
      if (!data) await response.body?.cancel();
      if (data?.ok) { ready = true; break; }
    } catch { /* A sleeping Render may return HTML or reset the connection. */ }
    await pause(Math.min(6_000, 2_000 + attempt * 500));
  }
  if (!ready) throw new Error("骰塔尚未完成啟動，請稍候再輸入一次。");
  const body = JSON.stringify(message);
  const response = await fetcher(new URL(SHORTCUT_PATH, url), { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/json", [HEADER]: await signature(body, token) }, body });
  await response.body?.cancel();
  if (response.status !== 202) throw new Error("簡寫尚未送達骰塔，請稍候再試。");
}

export const shortcutSignatureHeader = HEADER;
