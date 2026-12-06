import { DiceEvaluationError } from "../../src/errors.ts";
import { replyToChannelMessage } from "../../src/discord/rest.ts";
import { formatTextRollReply, parseTextRoll, rollTextDice } from "../../src/discord/text-roll.ts";
import { isSnowflake, textRollScope } from "../../src/discord/text-roll-scope.ts";
import { parseCocShortcut } from "../../src/coc/shortcuts.ts";
import { parsePcMessage } from "../../src/characters/pc-types.ts";
import type { ShortcutMessage } from "../../src/coc/shortcut-bridge.ts";

import { canManageTextRollServer, parseTextRollControl, textRollControlReply, type TextRollControl, type TextRollControlScope } from "../../src/discord/text-roll-control.ts";

const MAX_MESSAGE_AGE = 30_000;
const MAX_ACTIVE_CHANNELS = 6;
const MAX_OUTSTANDING = 192;
const MAX_PER_CHANNEL = 32;
const MAX_QUEUE_AGE = 90_000;
const MAX_RECENT_IDS = 4_096;
type IncomingMessage = {
  id?: unknown; guild_id?: unknown; channel_id?: unknown; content?: unknown; type?: unknown; webhook_id?: unknown;
  author?: { id?: unknown; bot?: boolean };
};

type RollJob = {
  guildId: string;
  messageId: string;
  roll?: NonNullable<ReturnType<typeof parseTextRoll>>;
  shortcut?: boolean;
  pc?: boolean;
  enabled?: boolean;
  scope?: TextRollControlScope;
  userId: string;
  original: string;
  queuedAt: number;
  finish: () => void;
};

export class TextRollReceiver {
  private outstanding = 0;
  private readonly queues = new Map<string, RollJob[]>();
  private readonly active = new Set<string>();
  private readonly recent = new Map<string, number>();
  private counters = { sent: 0, failed: 0, skipped: 0 };
  private readonly token: string;
  private readonly allows: (guildId: string, channelId: string) => boolean;
  private readonly reply: typeof replyToChannelMessage;
  private readonly now: () => number;
  private readonly control?: TextRollControl;
  private readonly activity?: () => Promise<void> | void;
  private readonly shortcut?: (message: ShortcutMessage) => Promise<void>;

  constructor(
    token: string,
    scopes: ReadonlySet<string> | ((guildId: string, channelId: string) => boolean),
    reply = replyToChannelMessage,
    now = Date.now,
    control?: TextRollControl,
    activity?: () => Promise<void> | void,
    shortcut?: (message: ShortcutMessage) => Promise<void>,
  ) {
    this.token = token;
    this.control = control;
    this.activity = activity;
    this.shortcut = shortcut;
    this.allows = typeof scopes === "function" ? scopes : (guildId, channelId) => scopes.has(textRollScope(guildId, channelId));
    this.reply = reply;
    this.now = now;
  }

  status() { return { ...this.counters }; }

  async handle(payload: unknown): Promise<void> {
    if (!payload || typeof payload !== "object") return;
    const m = payload as IncomingMessage;
    if (!isSnowflake(m.id) || !isSnowflake(m.guild_id) || !isSnowflake(m.channel_id)
      || !isSnowflake(m.author?.id) || m.author?.bot || m.webhook_id || (m.type !== 0 && m.type !== 19)
      || !this.allows(m.guild_id, m.channel_id)
      || typeof m.content !== "string" || m.content.length > 2_000) return;
    const now = this.now();
    const createdAt = Number((BigInt(m.id) >> 22n) + 1420070400000n);
    if (now - createdAt > MAX_MESSAGE_AGE || createdAt - now > 5_000 || this.recent.has(m.id)) return;
    const action = parseTextRollControl(m.content);
    const enabled = action?.enabled;
    if (enabled !== undefined && !this.control) return;
    const roll = enabled === undefined ? parseTextRoll(m.content) : undefined;
    const pc = Boolean(parsePcMessage(m.content));
    const shortcut = enabled === undefined && Boolean(this.shortcut && (pc || parseCocShortcut(m.content)));
    if (!roll && !shortcut && enabled === undefined) return;
    const channelId = m.channel_id;
    const guildId = m.guild_id;
    const messageId = m.id;
    const queue = this.queues.get(channelId) ?? [];
    if (this.outstanding >= MAX_OUTSTANDING || queue.length + Number(this.active.has(channelId)) >= MAX_PER_CHANNEL) {
      this.counters.skipped++; return;
    }
    for (const [id, seenAt] of this.recent) {
      if (now - seenAt <= MAX_MESSAGE_AGE && this.recent.size < MAX_RECENT_IDS) break;
      this.recent.delete(id);
    }
    this.recent.set(messageId, now);
    this.outstanding++;
    await new Promise<void>((finish) => {
      queue.push({ guildId, messageId, roll, shortcut, pc, enabled, scope: action?.scope, userId: m.author!.id as string, original: m.content as string, queuedAt: now, finish });
      this.queues.set(channelId, queue);
      this.drain();
    });
  }

  private drain(): void {
    for (const [channelId, queue] of this.queues) {
      if (this.active.size >= MAX_ACTIVE_CHANNELS) break;
      if (this.active.has(channelId)) continue;
      const job = queue.shift()!;
      this.active.add(channelId);
      this.queues.delete(channelId);
      if (queue.length) this.queues.set(channelId, queue);
      void this.send(channelId, job).finally(() => {
        this.active.delete(channelId);
        this.outstanding--;
        job.finish();
        this.drain();
      });
    }
  }

  private async send(channelId: string, job: RollJob): Promise<void> {
    if (!this.allows(job.guildId, channelId) || this.now() - job.queuedAt > MAX_QUEUE_AGE) {
      this.counters.skipped++;
      return;
    }
    try {
      let text: string;
      if (job.enabled !== undefined) {
        if (job.scope === "server" && !await canManageTextRollServer(this.token, job.guildId, job.userId)) {
          await this.reply(this.token, channelId, job.messageId, "只有伺服器擁有者或具備管理伺服器權限的人能切換伺服器文字骰開關。");
          this.counters.sent++;
          return;
        }
        await this.control!.setEnabled(job.guildId, channelId, job.enabled, job.scope);
        if (this.activity) await this.noteActivity();
        const effective = job.scope === "channel" && job.enabled ? await this.control!.isEnabled(job.guildId, channelId) : job.enabled;
        await this.reply(this.token, channelId, job.messageId, textRollControlReply(job.enabled, job.scope, effective));
        this.counters.sent++;
        return;
      }
      if (!job.pc && this.control && !await this.control.isEnabled(job.guildId, channelId)) { this.counters.skipped++; return; }
      if (this.activity) await this.noteActivity();
      if (job.shortcut) {
        try { await this.shortcut!({ id: job.messageId, guild_id: job.guildId, channel_id: channelId, content: job.original, author: { id: job.userId }, type: 0 }); }
        catch { await this.reply(this.token, channelId, job.messageId, "骰塔尚未完成啟動或簡寫未送達；請先確認是否已出現結果或角色發言，勿連續重送。"); this.counters.failed++; return; }
        this.counters.sent++; return;
      }
      try { text = formatTextRollReply(job.userId, job.original, rollTextDice({ ...job.roll!, comment: undefined })); }
      catch (error) {
        if (!(error instanceof DiceEvaluationError)) throw error;
        text = `擲骰失敗：${error.message}`;
      }
      await this.reply(this.token, channelId, job.messageId, text);
      this.counters.sent++;
    } catch { this.counters.failed++; }
  }
  private async noteActivity(): Promise<void> { try { await this.activity?.(); } catch { /* Activity telemetry must not suppress a roll. */ } }
}
