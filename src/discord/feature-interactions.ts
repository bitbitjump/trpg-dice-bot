import { randomUUID } from "node:crypto";
import { rollExpression, splitDiscordMessage } from "../engine.ts";
import { CocHelpIndex, formatPublicHelpEntry, type CocHelpEntry } from "../coc/help.ts";
import type { TrpgService } from "../trpg/service.ts";
import {
  deferComponentUpdate,
  editDiscordMessage,
  replyInteraction,
  replyInteractionData,
  sendChannelMessage,
  sendDiscordMessage,
  sendInteractionFollowup,
  showInteractionModal,
  updateDeferredComponentMessage,
} from "./rest.ts";

type Component = { custom_id?: string; value?: string; components?: Component[] };
export type FeatureInteraction = {
  id: string;
  token: string;
  type: number;
  guild_id?: string;
  channel_id?: string;
  member?: { user?: { id: string } };
  user?: { id: string };
  data?: { custom_id?: string; values?: string[]; components?: Component[] };
  message?: { id: string; content: string };
};

type HelpAction = {
  kind: "help-public" | "help-stats";
  userId: string;
  channelId: string;
  entryKey: string;
  published?: boolean;
};
type SessionEndAction = { kind: "session-end"; userId: string; guildId: string; scopeId: string };
type ItemAction = { kind: "item"; userId: string; guildId: string; scopeId: string; name: string };
type NoteAction = {
  kind: "note";
  userId: string;
  guildId: string;
  scopeId: string;
  channelId: string;
  body: string;
  messageId: string;
};
type SanAction = {
  kind: "san-int" | "san-mode" | "san-roll" | "san-select";
  userId: string;
  channelId: string;
  mode?: "immediate" | "summary";
};
type TimedAction = (HelpAction | SessionEndAction | ItemAction | NoteAction | SanAction) & { expiresAt: number };
type NoteCapture = { userId: string; guildId: string; channelId: string; expiresAt: number };

export type CharacterCandidate = {
  value: number;
  breakdown: string;
};

export const CHARACTER_STEP_LABELS = [
  "第一步｜五圍｜7 × 3D6",
  "第二步｜三圍｜4 × (2D6+6)",
  "第三步｜幸運｜2 × 3D6",
] as const;

export type CharacterSheet = {
  id: string;
  userId: string;
  display: "compact" | "verbose";
  mode?: "once" | "sequential";
  step: 1 | 2 | 3;
  revision: number;
  records: [CharacterCandidate[][], CharacterCandidate[][], CharacterCandidate[][]];
  chosen: [CharacterCandidate[] | undefined, CharacterCandidate[] | undefined, CharacterCandidate[] | undefined];
  choosing: boolean;
  pendingRecordIndex?: number;
  done: boolean;
};

export class FeatureInteractions {
  private readonly actions = new Map<string, TimedAction>();
  private readonly noteCaptures = new Map<string, NoteCapture>();
  private readonly characterSheets = new Map<string, CharacterSheet>();
  private readonly token: string;
  private readonly applicationId: string;
  private readonly trpg: TrpgService;
  private readonly help: CocHelpIndex;

  constructor(
    token: string,
    applicationId: string,
    trpg: TrpgService,
    help: CocHelpIndex,
  ) {
    this.token = token;
    this.applicationId = applicationId;
    this.trpg = trpg;
    this.help = help;
  }

  helpComponents(entry: CocHelpEntry, userId: string, channelId: string, canSeeKp: boolean): unknown[] {
    const buttons: unknown[] = [{
      type: 2,
      style: 1,
      label: "公開這條規則",
      custom_id: this.actionId({ kind: "help-public", userId, channelId, entryKey: entry.key }),
    }];
    if (canSeeKp && entry.kpQuickReference && /克蘇魯神話\//u.test(entry.category)) {
      buttons.push({
        type: 2,
        style: 2,
        label: "顯示完整數值",
        custom_id: this.actionId({ kind: "help-stats", userId, channelId, entryKey: entry.key }),
      });
    }
    return [{ type: 1, components: buttons }];
  }

  sessionEndComponents(guildId: string, scopeId: string, userId: string): unknown[] {
    return [{
      type: 1,
      components: [{
        type: 2,
        style: 4,
        label: "確認結束",
        custom_id: this.actionId({ kind: "session-end", userId, guildId, scopeId }),
      }],
    }];
  }

  sanSymptomComponents(userId: string, channelId: string): unknown[] {
    return [{ type: 1, components: [{
      type: 2,
      style: 4,
      label: "症狀",
      custom_id: this.actionId({ kind: "san-int", userId, channelId }),
    }] }];
  }

  async showItemModal(interaction: FeatureInteraction, guildId: string, scopeId: string, userId: string, name: string): Promise<void> {
    const customId = this.actionId({ kind: "item", userId, guildId, scopeId, name });
    await showInteractionModal(interaction, customId, "持有物備註", [textInput("note", "備註（可留空）", false, 2, 1_000)]);
  }

  startNoteCapture(guildId: string, channelId: string, userId: string): boolean {
    this.prune();
    const key = captureKey(guildId, channelId, userId);
    const replaced = this.noteCaptures.has(key);
    this.noteCaptures.set(key, { guildId, channelId, userId, expiresAt: Date.now() + 5 * 60_000 });
    return replaced;
  }

  async captureNoteMessage(message: { guild_id?: string; channel_id: string; content: string; author: { id: string } }): Promise<boolean> {
    if (!message.guild_id) return false;
    this.prune();
    const key = captureKey(message.guild_id, message.channel_id, message.author.id);
    const capture = this.noteCaptures.get(key);
    if (!capture) return false;
    if (message.content.trim().toLocaleLowerCase() === "cancel") {
      this.noteCaptures.delete(key);
      await sendChannelMessage(this.token, message.channel_id, "已取消團務筆記擷取。");
      return true;
    }
    this.noteCaptures.delete(key);
    const sent = await sendDiscordMessage<{ id: string }>(this.token, message.channel_id, {
      content: "已收到筆記內文。請由原作者按下按鈕，補上標題與上次團務時間。",
      components: [{ type: 1, components: [{
        type: 2,
        style: 1,
        label: "補上標題與時間",
        custom_id: "pending",
      }] }],
      allowed_mentions: { parse: [] },
    });
    const customId = this.actionId({
      kind: "note",
      userId: capture.userId,
      guildId: capture.guildId,
      scopeId: capture.channelId,
      channelId: capture.channelId,
      body: message.content,
      messageId: sent.id,
    });
    await editDiscordMessage(this.token, message.channel_id, sent.id, {
      content: "已收到筆記內文。請由原作者按下按鈕，補上標題與上次團務時間。",
      components: [{ type: 1, components: [{ type: 2, style: 1, label: "補上標題與時間", custom_id: customId }] }],
      allowed_mentions: { parse: [] },
    });
    return true;
  }

  async startCharacterSheet(
    interaction: FeatureInteraction,
    userId: string,
    display: "compact" | "verbose" = "verbose",
  ): Promise<void> {
    const id = randomUUID().replaceAll("-", "").slice(0, 16);
    const sheet: CharacterSheet = {
      id,
      userId,
      display,
      step: 1,
      revision: 0,
      records: [[], [], []],
      chosen: [undefined, undefined, undefined],
      choosing: false,
      done: false,
    };
    this.characterSheets.set(id, sheet);
    await replyInteractionData(interaction, {
      content: renderCharacterSheet(sheet),
      components: characterComponents(sheet),
    });
  }

  async handle(interaction: FeatureInteraction): Promise<boolean> {
    if (interaction.type === 5) return this.handleModal(interaction);
    if (interaction.type !== 3 || !interaction.data?.custom_id) return false;
    if (interaction.data.custom_id.startsWith("feat:")) return this.handleAction(interaction);
    if (interaction.data.custom_id.startsWith("cocchar:")) return this.handleCharacter(interaction);
    return false;
  }

  private async handleAction(interaction: FeatureInteraction): Promise<boolean> {
    this.prune();
    const id = interaction.data!.custom_id!.slice("feat:".length);
    const action = this.actions.get(id);
    if (!action) {
      await replyInteraction(this.applicationId, interaction, ["這個操作已逾時，請重新執行指令。"], true);
      return true;
    }
    const actorId = interaction.member?.user?.id ?? interaction.user?.id;
    if (actorId !== action.userId) {
      await replyInteraction(this.applicationId, interaction, ["只有原本執行指令的使用者能操作。"], true);
      return true;
    }
    if (action.kind === "help-public") {
      if (action.published) {
        await replyInteraction(this.applicationId, interaction, ["這條規則已經公開過了。"], true);
        return true;
      }
      const entry = this.help.get(action.entryKey);
      if (!entry) throw new Error("規則詞條已不存在");
      await deferComponentUpdate(interaction);
      for (const chunk of splitDiscordMessage(formatPublicHelpEntry(entry))) {
        await sendInteractionFollowup(this.applicationId, interaction.token, chunk);
      }
      action.published = true;
      await updateDeferredComponentMessage(this.applicationId, interaction, interaction.message?.content ?? formatPublicHelpEntry(entry), [{
        type: 1,
        components: [{ type: 2, style: 1, label: "已公開", custom_id: `feat:${id}`, disabled: true }],
      }]);
      return true;
    }
    if (action.kind === "help-stats") {
      const entry = this.help.get(action.entryKey);
      if (!entry?.kpQuickReference) throw new Error("此詞條沒有完整數值");
      await replyInteraction(this.applicationId, interaction, [`**${entry.key}｜完整數值**\n${entry.kpQuickReference}`], true);
      return true;
    }
    if (action.kind === "session-end") {
      await deferComponentUpdate(interaction);
      await this.trpg.endSession(action.guildId, action.scopeId, actorId);
      this.actions.delete(id);
      await updateDeferredComponentMessage(this.applicationId, interaction, "團務已結束。狀態、戰鬥／追逐、近期資源紀錄與成長標記已清除；團務筆記、持有物及既有備份仍保留。", []);
      return true;
    }
    if (action.kind === "note") {
      await showInteractionModal(interaction, `feat:${id}`, "完成團務筆記", [
        textInput("title", "標題", true, 1, 100),
        textInput("last_session_time", "上次團務時間", true, 1, 100),
      ]);
      return true;
    }
    if (action.kind === "san-int") {
      await showInteractionModal(interaction, `feat:${id}`, "臨時性瘋狂｜INT 檢定", [textInput("int", "INT", true, 1, 3)]);
      return true;
    }
    if (action.kind === "san-mode") {
      const mode = action.mode!;
      await deferComponentUpdate(interaction);
      const rollId = this.actionId({ kind: "san-roll", userId: action.userId, channelId: action.channelId, mode });
      const selectId = this.actionId({ kind: "san-select", userId: action.userId, channelId: action.channelId, mode });
      const table = mode === "immediate" ? IMMEDIATE_SYMPTOMS : SUMMARY_SYMPTOMS;
      await updateDeferredComponentMessage(this.applicationId, interaction, `${interaction.message?.content ?? ""}\n請擲骰決定或從規則表自選一項症狀。`, [
        { type: 1, components: [{ type: 2, style: 1, label: "擲骰決定", custom_id: rollId }] },
        { type: 1, components: [{
          type: 3,
          custom_id: selectId,
          placeholder: "自選症狀",
          options: table.map((label, index) => ({ label: `${index + 1}. ${label}`.slice(0, 100), value: String(index) })),
        }] },
      ]);
      return true;
    }
    if (action.kind === "san-roll" || action.kind === "san-select") {
      const mode = action.mode!;
      const table = mode === "immediate" ? IMMEDIATE_SYMPTOMS : SUMMARY_SYMPTOMS;
      const rolled = action.kind === "san-roll";
      const index = rolled ? rollExpression({ expression: "1d10" }).results[0]!.value as number - 1 : Number(interaction.data?.values?.[0]);
      if (!Number.isSafeInteger(index) || !table[index]) throw new Error("症狀選擇無效");
      const duration = rollExpression({ expression: "1d10" }).results[0]!.value as number;
      await deferComponentUpdate(interaction);
      await updateDeferredComponentMessage(this.applicationId, interaction, [
        interaction.message?.content ?? "**臨時性瘋狂**",
        "",
        `${mode === "immediate" ? "即時" : "總結"}症狀：${rolled ? `1D10 = ${index + 1} → ` : "自選 → "}${table[index]}`,
        `持續時間：1D10 = ${duration} ${mode === "immediate" ? "輪" : "小時"}`,
      ].join("\n"), []);
      return true;
    }
    return false;
  }

  private async handleModal(interaction: FeatureInteraction): Promise<boolean> {
    const customId = interaction.data?.custom_id;
    if (!customId?.startsWith("feat:")) return false;
    this.prune();
    const id = customId.slice("feat:".length);
    const action = this.actions.get(id);
    if (!action) {
      await replyInteraction(this.applicationId, interaction, ["這個表單已逾時，請重新執行指令。"], true);
      return true;
    }
    const actorId = interaction.member?.user?.id ?? interaction.user?.id;
    if (actorId !== action.userId) {
      await replyInteraction(this.applicationId, interaction, ["只有原本執行指令的使用者能送出。"], true);
      return true;
    }
    if (action.kind === "item") {
      const note = modalValue(interaction, "note") ?? "";
      await this.trpg.saveItem(action.guildId, action.scopeId, actorId, action.name, note);
      this.actions.delete(id);
      await replyInteraction(this.applicationId, interaction, [`已保存持有物「${action.name}」。`], true);
      return true;
    }
    if (action.kind === "note") {
      const title = modalValue(interaction, "title") ?? "";
      const lastSessionTime = modalValue(interaction, "last_session_time") ?? "";
      await this.trpg.saveNote(action.guildId, {
        scopeId: action.scopeId,
        authorUserId: actorId,
        title,
        lastSessionTime,
        body: action.body,
      });
      await editDiscordMessage(this.token, action.channelId, action.messageId, {
        content: `✅ <@${actorId}> 的團務筆記已保存。`,
        components: [],
        allowed_mentions: { parse: [] },
      });
      this.actions.delete(id);
      await replyInteraction(this.applicationId, interaction, ["團務筆記已保存；同一頻道再次提交會覆寫你的上一份筆記。"], true);
      return true;
    }
    if (action.kind === "san-int") {
      const intValue = Number(modalValue(interaction, "int"));
      if (!Number.isSafeInteger(intValue) || intValue < 0 || intValue > 999) throw new Error("INT 必須是 0 到 999 的整數");
      const roll = rollExpression({ expression: "1d100" }).results[0]!.value as number;
      const success = roll <= intValue;
      this.actions.delete(id);
      if (!success) {
        await replyInteractionData(interaction, {
          content: `INT 檢定：1D100 = ${String(roll).padStart(2, "0")} / INT ${intValue} → 失敗\n角色壓抑了記憶，不進入臨時性瘋狂。`,
        });
        return true;
      }
      const immediateId = this.actionId({ kind: "san-mode", userId: actorId, channelId: action.channelId, mode: "immediate" });
      const summaryId = this.actionId({ kind: "san-mode", userId: actorId, channelId: action.channelId, mode: "summary" });
      await replyInteractionData(interaction, {
        content: `INT 檢定：1D100 = ${String(roll).padStart(2, "0")} / INT ${intValue} → 成功\n→ 臨時性瘋狂\n請選擇症狀發作類型。`,
        components: [{ type: 1, components: [
          { type: 2, style: 1, label: "即時症狀", custom_id: immediateId },
          { type: 2, style: 2, label: "總結症狀", custom_id: summaryId },
        ] }],
      });
      return true;
    }
    return false;
  }

  private async handleCharacter(interaction: FeatureInteraction): Promise<boolean> {
    const [, id, action, revisionText] = interaction.data!.custom_id!.split(":");
    const sheet = id ? this.characterSheets.get(id) : undefined;
    if (!sheet || sheet.done && action !== "noop") {
      await replyInteraction(this.applicationId, interaction, ["這份車卡面板已完成或失效，請重新開啟。"], true);
      return true;
    }
    const actorId = interaction.member?.user?.id ?? interaction.user?.id;
    if (actorId !== sheet.userId) {
      await replyInteraction(this.applicationId, interaction, ["只有啟動這份車卡的玩家可以操作。"], true);
      return true;
    }
    if (Number(revisionText) !== sheet.revision) {
      await replyInteraction(this.applicationId, interaction, ["你點到舊版面板了，請使用目前顯示的按鈕。"], true);
      return true;
    }
    await deferComponentUpdate(interaction);
    if (action === "once") {
      sheet.mode = "once";
      sheet.chosen = [rollCharacterStep(1), rollCharacterStep(2), rollCharacterStep(3)];
      sheet.done = true;
    } else if (action === "sequential") {
      sheet.mode = "sequential";
      sheet.step = 1;
    } else if (action === "roll") {
      sheet.records[sheet.step - 1].push(rollCharacterStep(sheet.step));
      sheet.choosing = false;
      sheet.pendingRecordIndex = undefined;
    } else if (action === "confirm") {
      if (sheet.records[sheet.step - 1].length === 0) throw new Error("本步尚未擲骰");
      sheet.choosing = true;
      sheet.pendingRecordIndex = sheet.records[sheet.step - 1].length - 1;
    } else if (action === "select") {
      const records = sheet.records[sheet.step - 1];
      const selected = Number(interaction.data?.values?.[0]);
      if (!Number.isSafeInteger(selected) || !records[selected]) throw new Error("選擇的擲骰紀錄無效");
      sheet.pendingRecordIndex = selected;
    } else if (action === "accept-selection") {
      const records = sheet.records[sheet.step - 1];
      const selected = sheet.pendingRecordIndex ?? records.length - 1;
      if (!Number.isSafeInteger(selected) || !records[selected]) throw new Error("選擇的擲骰紀錄無效");
      sheet.chosen[sheet.step - 1] = records[selected];
      sheet.choosing = false;
      sheet.pendingRecordIndex = undefined;
      if (sheet.step === 3) sheet.done = true;
      else sheet.step = (sheet.step + 1) as 2 | 3;
    } else if (action === "back") {
      if (sheet.step === 2) {
        sheet.step = 1;
        sheet.records = [[], [], []];
        sheet.chosen = [undefined, undefined, undefined];
      } else if (sheet.step === 3) {
        sheet.step = 2;
        sheet.records[1] = [];
        sheet.records[2] = [];
        sheet.chosen[1] = undefined;
        sheet.chosen[2] = undefined;
      }
      sheet.choosing = false;
      sheet.pendingRecordIndex = undefined;
    }
    sheet.revision += 1;
    await updateDeferredComponentMessage(this.applicationId, interaction, renderCharacterSheet(sheet), characterComponents(sheet));
    return true;
  }

  private actionId(action: Omit<TimedAction, "expiresAt">): string {
    this.prune();
    const id = randomUUID().replaceAll("-", "").slice(0, 20);
    this.actions.set(id, { ...action, expiresAt: Date.now() + 30 * 60_000 } as TimedAction);
    return `feat:${id}`;
  }

  private prune(): void {
    const now = Date.now();
    for (const [key, action] of this.actions) if (action.expiresAt <= now) this.actions.delete(key);
    for (const [key, capture] of this.noteCaptures) if (capture.expiresAt <= now) this.noteCaptures.delete(key);
  }
}

const IMMEDIATE_SYMPTOMS = [
  "失憶", "身心症／感官障礙", "暴力傾向", "偏執", "重要之人", "昏厥", "逃避行為", "歇斯底里", "恐懼症", "躁狂症",
];
const SUMMARY_SYMPTOMS = [
  "失憶", "遭竊", "遍體鱗傷", "暴力行為", "思想／信念改變", "重要之人", "被收容", "逃避行為", "恐懼症", "躁狂症",
];

function captureKey(guildId: string, channelId: string, userId: string): string {
  return `${guildId}:${channelId}:${userId}`;
}

function textInput(customId: string, label: string, required: boolean, style: 1 | 2, maxLength: number): unknown {
  return { type: 1, components: [{ type: 4, custom_id: customId, label, style, required, max_length: maxLength }] };
}

function modalValue(interaction: FeatureInteraction, customId: string): string | undefined {
  for (const row of interaction.data?.components ?? []) {
    const input = row.components?.find((component) => component.custom_id === customId);
    if (input?.value !== undefined) return input.value;
  }
  return undefined;
}

function rollCharacterStep(step: 1 | 2 | 3): CharacterCandidate[] {
  const expression = step === 2 ? "2d6+6" : "3d6";
  const times = step === 1 ? 7 : step === 2 ? 4 : 2;
  return rollExpression({ expression, times }).results.map((result) => {
    if (typeof result.value !== "number") throw new Error("車卡骰式未產生數字");
    const equalsAt = result.compact.lastIndexOf(" = ");
    const rolled = equalsAt >= 0 ? result.compact.slice(0, equalsAt) : result.compact;
    const diceBody = /^-?\d+\[(.*)\](?:\+6)?$/u.exec(rolled)?.[1];
    return {
      value: result.value,
      breakdown: diceBody === undefined
        ? rolled
        : `${result.value}[${diceBody}${step === 2 ? "+6" : ""}]`,
    };
  });
}

export function renderCharacterSheet(sheet: CharacterSheet): string {
  if (!sheet.mode) return "**【CoC 7版｜調查員基本屬性】**\n請選擇擲骰模式。";
  if (sheet.done) {
    const lines = ["**【CoC 7版｜最終候選骰組】**"];
    sheet.chosen.forEach((chosen, index) => {
      lines.push("", `**【${CHARACTER_STEP_LABELS[index]}】**`);
      if (!chosen) lines.push("結果：—");
      else if (sheet.display === "compact") {
        lines.push(`結果：${chosen.map((candidate) => `${candidate.value}→${candidate.value * 5}`).join("｜")}`);
      } else {
        lines.push(...formatCharacterCandidateValues(chosen, "verbose"));
      }
    });
    lines.push("", "請自行從三步候選值中依規格取 5／3／1 個填入角色卡；骰塔不替你分配屬性。");
    return lines.join("\n");
  }
  const lines: string[] = [];
  sheet.chosen.forEach((chosen, index) => {
    if (chosen) lines.push(`第 ${index + 1} 步已採用：`, chosen.map((candidate) => candidate.value).join("|"));
  });
  const records = sheet.records[sheet.step - 1];
  lines.push(`本步共擲 ${records.length} 次`, "", `**【${CHARACTER_STEP_LABELS[sheet.step - 1]}】**`);
  if (records.length === 0) lines.push("尚未擲骰。");
  else {
    const visibleOffset = Math.max(0, records.length - 3);
    records.slice(visibleOffset).forEach((record, index) => {
      if (index > 0) lines.push("");
      lines.push(`第 ${visibleOffset + index + 1} 次：`, ...formatCharacterCandidateValues(record, sheet.display));
    });
    if (visibleOffset > 0) lines.push("", `前 ${visibleOffset} 次仍保留，可從下拉選單選取；面板只展開最近 3 次。`);
  }
  if (sheet.choosing) {
    const selected = sheet.pendingRecordIndex ?? Math.max(0, records.length - 1);
    lines.push("", `目前選擇：第 ${selected + 1}/${records.length} 次。請使用下拉選單選擇紀錄，再按下方的「確定」；未改選時預設最後一次。`);
  }
  return lines.join("\n");
}

export function formatCharacterCandidateValues(
  values: CharacterCandidate[],
  display: "compact" | "verbose" = "verbose",
): string[] {
  const formatted = values.map((candidate, index) => (
    `${index + 1}# ${candidate.breakdown}\\*5 = ${candidate.value * 5}`
  ));
  return display === "compact" ? [formatted.join("｜")] : formatted;
}

export function characterComponents(sheet: CharacterSheet): unknown[] {
  if (sheet.done) return [];
  const id = (action: string) => `cocchar:${sheet.id}:${action}:${sheet.revision}`;
  if (!sheet.mode) return [{ type: 1, components: [
    { type: 2, style: 1, label: "一次擲骰", custom_id: id("once") },
    { type: 2, style: 2, label: "依序擲骰", custom_id: id("sequential") },
  ] }];
  if (sheet.choosing) {
    const records = sheet.records[sheet.step - 1];
    const offset = Math.max(0, records.length - 25);
    const selected = sheet.pendingRecordIndex ?? records.length - 1;
    return [
      { type: 1, components: [{
        type: 3,
        custom_id: id("select"),
        placeholder: `選擇第 n/${records.length} 次擲骰`,
        options: records.slice(offset).map((record, index) => ({
          label: `第 ${offset + index + 1}/${records.length} 次`,
          description: record.map((candidate) => candidate.value).join("｜").slice(0, 100),
          value: String(offset + index),
          default: offset + index === selected,
        })),
      }] },
      { type: 1, components: [{
        type: 2,
        style: 3,
        label: "確定",
        custom_id: id("accept-selection"),
      }] },
    ];
  }
  const hasRoll = sheet.records[sheet.step - 1].length > 0;
  const buttons: unknown[] = hasRoll
    ? [{ type: 2, style: 1, label: "重骰", custom_id: id("roll") }, { type: 2, style: 3, label: "確定", custom_id: id("confirm") }]
    : [{ type: 2, style: 1, label: sheet.step === 1 ? "7 3D6" : sheet.step === 2 ? "4 2D6+6" : "2 3D6", custom_id: id("roll") }];
  if (sheet.step > 1) buttons.push({ type: 2, style: 2, label: "回上一步", custom_id: id("back") });
  return [{ type: 1, components: buttons }];
}
