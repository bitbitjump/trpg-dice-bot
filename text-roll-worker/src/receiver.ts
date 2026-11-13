import { DiceEvaluationError } from "../../src/errors.ts";
import { replyToChannelMessage } from "../../src/discord/rest.ts";
import { parseTextRoll, rollTextDice } from "../../src/discord/text-roll.ts";
import { isSnowflake, textRollScope } from "../../src/discord/text-roll-scope.ts";

const MAX_MESSAGE_AGE = 30_000;
const MAX_PENDING = 4;
const PER_CHANNEL_INTERVAL = 800;
type IncomingMessage = {
  id?: unknown; guild_id?: unknown; channel_id?: unknown; content?: unknown; type?: unknown; webhook_id?: unknown;
  author?: { id?: unknown; bot?: boolean };
};

export class TextRollReceiver {
  private pending = 0;
  private readonly lastRoll = new Map<string, number>();
  private readonly recent = new Map<string, number>();
  private counters = { sent: 0, failed: 0, skipped: 0 };
  private readonly token: string;
  private readonly scopes: ReadonlySet<string>;
  private readonly reply: typeof replyToChannelMessage;
  private readonly now: () => number;

  constructor(
    token: string,
    scopes: ReadonlySet<string>,
    reply = replyToChannelMessage,
    now = Date.now,
  ) {
    this.token = token;
    this.scopes = scopes;
    this.reply = reply;
    this.now = now;
  }

  status() { return { ...this.counters }; }

  async handle(payload: unknown): Promise<void> {
    if (!payload || typeof payload !== "object") return;
    const m = payload as IncomingMessage;
    if (!isSnowflake(m.id) || !isSnowflake(m.guild_id) || !isSnowflake(m.channel_id)
      || !isSnowflake(m.author?.id) || m.author?.bot || m.webhook_id || (m.type !== 0 && m.type !== 19)
      || !this.scopes.has(textRollScope(m.guild_id, m.channel_id))
      || typeof m.content !== "string" || m.content.length > 2_000) return;
    const now = this.now();
    const createdAt = Number((BigInt(m.id) >> 22n) + 1420070400000n);
    if (now - createdAt > MAX_MESSAGE_AGE || createdAt - now > 5_000 || this.recent.has(m.id)) return;
    const roll = parseTextRoll(m.content);
    if (!roll) return;
    if (this.pending >= MAX_PENDING || now - (this.lastRoll.get(m.channel_id) ?? -Infinity) < PER_CHANNEL_INTERVAL) {
      this.counters.skipped++; return;
    }
    this.lastRoll.set(m.channel_id, now);
    for (const [id, seenAt] of this.recent) if (now - seenAt > MAX_MESSAGE_AGE) this.recent.delete(id);
    this.recent.set(m.id, now);
    this.pending++;
    try {
      let text: string;
      try { text = rollTextDice(roll); }
      catch (error) {
        if (!(error instanceof DiceEvaluationError)) throw error;
        text = `擲骰失敗：${error.message}`;
      }
      await this.reply(this.token, m.channel_id, m.id, text);
      this.counters.sent++;
    } catch { this.counters.failed++; }
    finally { this.pending--; }
  }
}
