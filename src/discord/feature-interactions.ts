import { randomUUID } from "node:crypto";
import { formatCocTarget } from "../coc/check-rules.js";
import { combatCard } from "./combat-card.ts";
import { rollExpression, splitDiscordMessage } from "../engine.ts";
import { CocHelpIndex, formatKpReference, formatPublicHelpEntry, type CocHelpEntry } from "../coc/help.ts";
import { canMarkGrowth, growthSucceeds } from "../coc/check-rules.js";
import { GaslightTraitIndex, type GaslightTrait } from "../coc/gaslight-traits.ts";
import { IMMEDIATE_SYMPTOMS, SUMMARY_SYMPTOMS, rollInsanity } from "../coc/insanity.ts";
import type { TrpgService } from "../trpg/service.ts";
import type { CocCheckEvent } from "../trpg/types.ts";
import {
  deferComponentUpdate,
  deferInteractionResponse,
  editDiscordMessage,
  replyInteraction,
  replyInteractionData,
  sendChannelMessage,
  sendDiscordMessage,
  sendInteractionFollowup,
  showInteractionModal,
  updateDeferredComponentMessage,
} from "./rest.ts";

type Component = { custom_id?: string; value?: string; values?: string[]; components?: Component[]; component?: Component };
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
  guildId?: string;
  scopeId?: string;
  sessionId?: string;
  flowId?: string;
};
type TraitListAction = { kind: "trait-list"; userId: string; page: number };
type TraitAdoptAction = {
  kind: "trait-adopt"; userId: string; sheetId: string; drawId: number; revision: number;
  channelId: string; messageId: string;
};
type TimedAction = (HelpAction | SessionEndAction | ItemAction | NoteAction | SanAction | TraitListAction | TraitAdoptAction) & { expiresAt: number };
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
  viewedRecordIndex?: number;
  markedRecordIndexes?: [number[], number[], number[]];
  done: boolean;
};

type TraitDraw = {
  id: number;
  d6: number;
  d20: number;
  trait: GaslightTrait;
};

type TraitSheet = {
  id: string;
  userId: string;
  revision: number;
  draws: TraitDraw[];
  viewedDrawId?: number;
  acceptedDrawIds: number[];
  done: boolean;
};

type GrowthFilter = "all" | "success" | "failure";
type GrowthItem = { skillName: string; skillValue: number; source: "manual" | "mark" };
export type GrowthSheet = {
  id: string;
  userId: string;
  guildId: string;
  scopeId: string;
  revision: number;
  filter: GrowthFilter;
  page: number;
  selectedEventId?: string;
  items: GrowthItem[];
  done: boolean;
};

export class FeatureInteractions {
  private readonly actions = new Map<string, TimedAction>();
  private readonly noteCaptures = new Map<string, NoteCapture>();
  private readonly characterSheets = new Map<string, CharacterSheet>();
  private readonly traitSheets = new Map<string, TraitSheet>();
  private readonly growthSheets = new Map<string, GrowthSheet>();
  private readonly token: string;
  private readonly applicationId: string;
  private readonly trpg: TrpgService;
  private readonly help: CocHelpIndex;
  private readonly traits?: GaslightTraitIndex;

  constructor(
    token: string,
    applicationId: string,
    trpg: TrpgService,
    help: CocHelpIndex,
    traits?: GaslightTraitIndex,
  ) {
    this.token = token;
    this.applicationId = applicationId;
    this.trpg = trpg;
    this.help = help;
    this.traits = traits;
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

  sanSymptomComponents(userId: string, channelId: string, guildId?: string, sessionId?: string, scopeId = channelId): unknown[] {
    return [{ type: 1, components: [{
      type: 2,
      style: 4,
      label: "症狀",
      custom_id: this.actionId({ kind: "san-int", userId, channelId, guildId, sessionId, scopeId, flowId: randomUUID() }),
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

  hasNoteCapture(guildId: string, channelId: string, userId: string): boolean {
    const capture = this.noteCaptures.get(captureKey(guildId, channelId, userId));
    return Boolean(capture && capture.expiresAt > Date.now());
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
      markedRecordIndexes: [[], [], []],
      choosing: false,
      done: false,
    };
    this.characterSheets.set(id, sheet);
    await replyInteractionData(interaction, {
      content: renderCharacterSheet(sheet),
      components: characterComponents(sheet),
    });
  }

  async startTraitSheet(interaction: FeatureInteraction, userId: string, drawImmediately = false): Promise<void> {
    if (!this.traits) throw new Error("煤氣燈特徵資料尚未載入");
    const id = randomUUID().replaceAll("-", "").slice(0, 16);
    const sheet: TraitSheet = { id, userId, revision: 0, draws: [], acceptedDrawIds: [], done: false };
    if (drawImmediately) drawTrait(sheet, this.traits);
    this.traitSheets.set(id, sheet);
    await replyInteractionData(interaction, { content: renderTraitSheet(sheet), components: traitComponents(sheet) });
  }

  formatTraitList(page = 1): string {
    if (!this.traits) throw new Error("煤氣燈特徵資料尚未載入");
    const result = this.traits.list(page);
    return [
      `**【煤氣燈特徵一覽｜第 ${result.page}/${result.pages} 頁】**`,
      ...result.items.map((trait) => `**${trait.d6},${trait.d20}｜${sanitizeTraitText(trait.name)}**\n${sanitizeTraitText(trait.description)}`),
    ].join("\n\n");
  }

  async startTraitList(interaction: FeatureInteraction, userId: string, page = 1): Promise<void> {
    await replyInteractionData(interaction, {
      content: this.formatTraitList(page),
      components: this.traitListComponents(userId, page),
      flags: 64,
    });
  }

  formatTraitSearch(name: string): string {
    if (!this.traits) throw new Error("煤氣燈特徵資料尚未載入");
    const matches = this.traits.search(name);
    if (matches.length === 0) return `找不到名稱包含「${sanitizeTraitText(name.trim())}」的煤氣燈特徵。`;
    return [
      `**【煤氣燈特徵搜尋｜${sanitizeTraitText(name.trim())}】**`,
      ...matches.slice(0, 20).map((trait) => `**${trait.d6},${trait.d20}｜${sanitizeTraitText(trait.name)}**\n${sanitizeTraitText(trait.description)}`),
      ...(matches.length > 20 ? [`尚有 ${matches.length - 20} 筆未顯示，請輸入更完整的名稱。`] : []),
    ].join("\n\n");
  }

  async startGrowthSheet(
    interaction: FeatureInteraction,
    guildId: string,
    scopeId: string,
    userId: string,
  ): Promise<void> {
    const growth = await this.trpg.getCocGrowthData(guildId, scopeId, userId);
    const id = randomUUID().replaceAll("-", "").slice(0, 16);
    const sheet: GrowthSheet = {
      id,
      userId,
      guildId,
      scopeId,
      revision: 0,
      filter: "success",
      page: 1,
      items: [],
      done: false,
    };
    this.growthSheets.set(id, sheet);
    await replyInteractionData(interaction, {
      content: renderGrowthSheet(sheet, growth.events, growth.marks, growth.active),
      components: growthComponents(sheet, growth.events, growth.marks),
    });
  }

  async processMarkedGrowth(
    interaction: FeatureInteraction,
    guildId: string,
    scopeId: string,
    userId: string,
  ): Promise<void> {
    const marks = await this.trpg.getGrowthMarks(guildId, scopeId, userId);
    if (marks.length === 0) {
      await replyInteraction(this.applicationId, interaction, ["目前沒有待處理的成長標記。"], true);
      return;
    }
    const output = await this.processGrowthItems(guildId, scopeId, userId, marks.map((mark) => ({ ...mark, source: "mark" as const })));
    await replyInteraction(this.applicationId, interaction, splitDiscordMessage(output), false);
  }

  async handle(interaction: FeatureInteraction): Promise<boolean> {
    if (interaction.type === 5) {
      if (interaction.data?.custom_id?.startsWith("coctrait:")) return this.handleTraitSearchModal(interaction);
      if (interaction.data?.custom_id?.startsWith("cocgrowth:")) return this.handleGrowthModal(interaction);
      return this.handleModal(interaction);
    }
    if (interaction.type !== 3 || !interaction.data?.custom_id) return false;
    if (interaction.data.custom_id.startsWith("feat:")) return this.handleAction(interaction);
    if (interaction.data.custom_id.startsWith("cocchar:")) return this.handleCharacter(interaction);
    if (interaction.data.custom_id.startsWith("coctrait:")) return this.handleTrait(interaction);
    if (interaction.data.custom_id.startsWith("cocgrowth:")) return this.handleGrowth(interaction);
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
    // Anyone may privately browse a list without editing or consuming the source panel.
    if (action.kind === "trait-list" && actorId) {
      await this.startTraitList(interaction, actorId, action.page);
      return true;
    }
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
      await deferInteractionResponse(interaction, true);
      if (!await this.trpg.canViewKpReference(interaction.guild_id, interaction.channel_id, actorId)) {
        await updateDeferredComponentMessage(this.applicationId, interaction, "你目前是本團玩家，不能查看 KP 完整数值。", []); return true;
      }
      const entry = this.help.get(action.entryKey);
      if (!entry?.kpQuickReference) throw new Error("此詞條沒有完整數值");
      const chunks = splitDiscordMessage(`**${entry.key}｜完整數值**\n\n${formatKpReference(entry.kpQuickReference)}`);
      await updateDeferredComponentMessage(this.applicationId, interaction, chunks[0]!, []);
      for (const chunk of chunks.slice(1)) await sendInteractionFollowup(this.applicationId, interaction.token, chunk, true);
      return true;
    }
    if (action.kind === "trait-adopt") {
      const sheet = this.traitSheets.get(action.sheetId);
      if (!sheet || sheet.done || sheet.userId !== actorId || sheet.revision !== action.revision) {
        await replyInteraction(this.applicationId, interaction, ["此採用操作已失效，請從目前的面板重新查看。"], true);
        return true;
      }
      const draw = sheet.draws.find((item) => item.id === action.drawId);
      if (!draw) throw new Error("選擇的抽取紀錄無效");
      // Reserve before awaiting ACK so duplicate clicks cannot toggle the result twice.
      sheet.revision += 1;
      this.actions.delete(id);
      await deferInteractionResponse(interaction, true);
      const at = sheet.acceptedDrawIds.indexOf(draw.id);
      if (at >= 0) sheet.acceptedDrawIds.splice(at, 1);
      else sheet.acceptedDrawIds.push(draw.id);
      sheet.acceptedDrawIds.sort((a, b) => a - b);
      sheet.viewedDrawId = draw.id;
      await editDiscordMessage(this.token, action.channelId, action.messageId, {
        content: renderTraitSheet(sheet), components: traitComponents(sheet), allowed_mentions: { parse: [] },
      });
      await updateDeferredComponentMessage(this.applicationId, interaction, `${at >= 0 ? "已取消採用" : "已採用"}第 ${draw.id} 次的特徵：${sanitizeTraitText(draw.trait.name)}。`, []);
      return true;
    }
    if (action.kind === "session-end") {
      await deferComponentUpdate(interaction);
      const ended = await this.trpg.endSession(action.guildId, action.scopeId, actorId);
      this.actions.delete(id);
      await updateDeferredComponentMessage(this.applicationId, interaction, "團務已結束。狀態、戰鬥／追逐、近期資源紀錄與成長標記已清除；團務筆記、持有物及既有備份仍保留。", []);
      const battle = ended.system === "dx3" ? ended.dx3?.combat : ended.combat;
      if (battle?.panel) {
        const card = combatCard(`${ended.system === "dx3" ? "DX3" : "CoC"}｜戰鬥已結束`, "", battle.lastResult);
        await editDiscordMessage(this.token, battle.panel.channelId, battle.panel.messageId, { ...card, components: [], allowed_mentions: { parse: [] } })
          .catch(() => console.warn("團務戰鬥面板未能關閉"));
      }
      if (ended.signupPanel) {
        await editDiscordMessage(this.token, ended.signupPanel.channelId, ended.signupPanel.messageId, { content: `**【${ended.system === "dx3" ? "DX3" : "CoC"} 團務已結束】**`, components: [], allowed_mentions: { parse: [] } })
          .catch(() => console.warn("團務報名面板未能關閉"));
      }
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
      this.clearSanFlow(action.flowId);
      await deferComponentUpdate(interaction);
      const rollId = this.actionId({ ...action, kind: "san-roll", mode });
      const selectId = this.actionId({ ...action, kind: "san-select", mode });
      this.actions.delete(id);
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
      const rolled = action.kind === "san-roll";
      this.clearSanFlow(action.flowId);
      await deferComponentUpdate(interaction);
      if (action.guildId) { const session = await this.trpg.getSession(action.guildId, action.scopeId!); if (session?.sessionId !== action.sessionId) { await sendInteractionFollowup(this.applicationId, interaction.token, "團務已變更，症狀面板已失效。", true); return true; } }
      const outcome = rollInsanity(mode, rolled ? undefined : Number(interaction.data?.values?.[0]));
      const notice = action.guildId ? await this.trpg.applyInsanity(action.guildId, action.scopeId!, action.userId, action.sessionId, outcome.rounds, outcome.minutes, outcome.bruised) : undefined;
      await updateDeferredComponentMessage(this.applicationId, interaction, [
        interaction.message?.content ?? "**臨時性瘋狂**",
        "",
        outcome.text,
        ...(notice ? [notice] : []),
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
      this.actions.delete(id);
      await deferInteractionResponse(interaction, false);
      if (action.guildId && (await this.trpg.getSession(action.guildId, action.scopeId!))?.sessionId !== action.sessionId) {
        await updateDeferredComponentMessage(this.applicationId, interaction, "團務已變更，此症狀面板已失效。", []); return true;
      }
      const roll = rollExpression({ expression: "1d100" }).results[0]!.value as number;
      const success = roll <= intValue;
      this.actions.delete(id);
      if (!success) {
        await updateDeferredComponentMessage(this.applicationId, interaction, `INT 檢定：1D100 = ${String(roll).padStart(2, "0")} / INT ${intValue} → 失敗\n角色壓抑了記憶，不進入臨時性瘋狂。`, []);
        return true;
      }
      const immediateId = this.actionId({ ...action, kind: "san-mode", mode: "immediate" });
      const summaryId = this.actionId({ ...action, kind: "san-mode", mode: "summary" });
      await updateDeferredComponentMessage(this.applicationId, interaction,
        `INT 檢定：1D100 = ${String(roll).padStart(2, "0")} / INT ${intValue} → 成功\n→ 臨時性瘋狂\n請選擇症狀發作類型。`,
        [{ type: 1, components: [
          { type: 2, style: 1, label: "即時症狀", custom_id: immediateId },
          { type: 2, style: 2, label: "總結症狀", custom_id: summaryId },
        ] }],
      );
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
    if (action === "confirm") {
      const records = sheet.records[sheet.step - 1];
      const marked = characterMarks(sheet);
      if (records.length > 10 && marked.length === 0) {
        await replyInteraction(this.applicationId, interaction, ["已擲超過 10 次，請先標記至少一組骰組，再按「確定」。"], true);
        return true;
      }
    }
    if (action === "toggle-mark") {
      const records = sheet.records[sheet.step - 1];
      const viewed = sheet.viewedRecordIndex ?? records.length - 1;
      const marked = characterMarks(sheet);
      if (!marked.includes(viewed) && marked.length >= 10) {
        await replyInteraction(this.applicationId, interaction, ["最多只能標記 10 組骰組。請至「歷史骰組」取消至少一組標記後再試。"], true);
        return true;
      }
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
      sheet.viewedRecordIndex = sheet.records[sheet.step - 1].length - 1;
      sheet.choosing = false;
      sheet.pendingRecordIndex = undefined;
    } else if (action === "view-history") {
      const records = sheet.records[sheet.step - 1];
      const selected = Number(interaction.data?.values?.[0]);
      if (!Number.isSafeInteger(selected) || !records[selected] || !characterHistoryIndexes(sheet).includes(selected)) {
        throw new Error("選擇的歷史骰組無效");
      }
      sheet.viewedRecordIndex = selected;
    } else if (action === "toggle-mark") {
      const records = sheet.records[sheet.step - 1];
      const selected = sheet.viewedRecordIndex ?? records.length - 1;
      if (!Number.isSafeInteger(selected) || !records[selected]) throw new Error("目前沒有可標記的骰組");
      const marked = characterMarks(sheet);
      const at = marked.indexOf(selected);
      if (at >= 0) marked.splice(at, 1);
      else marked.push(selected);
      marked.sort((a, b) => a - b);
    } else if (action === "confirm") {
      const records = sheet.records[sheet.step - 1];
      if (records.length === 0) throw new Error("本步尚未擲骰");
      sheet.choosing = true;
      const eligible = characterSelectionIndexes(sheet);
      sheet.pendingRecordIndex = eligible.at(-1);
    } else if (action === "select") {
      const records = sheet.records[sheet.step - 1];
      const selected = Number(interaction.data?.values?.[0]);
      if (!Number.isSafeInteger(selected) || !records[selected] || !characterSelectionIndexes(sheet).includes(selected)) {
        throw new Error("選擇的擲骰紀錄無效");
      }
      sheet.pendingRecordIndex = selected;
    } else if (action === "accept-selection") {
      const records = sheet.records[sheet.step - 1];
      const selected = sheet.pendingRecordIndex ?? records.length - 1;
      if (!Number.isSafeInteger(selected) || !records[selected] || !characterSelectionIndexes(sheet).includes(selected)) {
        throw new Error("選擇的擲骰紀錄無效");
      }
      sheet.chosen[sheet.step - 1] = records[selected];
      sheet.choosing = false;
      sheet.pendingRecordIndex = undefined;
      sheet.viewedRecordIndex = undefined;
      if (sheet.step === 3) sheet.done = true;
      else sheet.step = (sheet.step + 1) as 2 | 3;
    } else if (action === "back") {
      if (sheet.step === 2) {
        sheet.step = 1;
        sheet.records = [[], [], []];
        sheet.chosen = [undefined, undefined, undefined];
        sheet.markedRecordIndexes = [[], [], []];
      } else if (sheet.step === 3) {
        sheet.step = 2;
        sheet.records[1] = [];
        sheet.records[2] = [];
        sheet.chosen[1] = undefined;
        sheet.chosen[2] = undefined;
        sheet.markedRecordIndexes ??= [[], [], []];
        sheet.markedRecordIndexes[1] = [];
        sheet.markedRecordIndexes[2] = [];
      }
      sheet.choosing = false;
      sheet.pendingRecordIndex = undefined;
      sheet.viewedRecordIndex = undefined;
    }
    sheet.revision += 1;
    await updateDeferredComponentMessage(this.applicationId, interaction, renderCharacterSheet(sheet), characterComponents(sheet));
    return true;
  }

  private async handleGrowth(interaction: FeatureInteraction): Promise<boolean> {
    const [, id, action, revisionText] = interaction.data!.custom_id!.split(":");
    const sheet = id ? this.growthSheets.get(id) : undefined;
    if (!sheet || sheet.done) {
      await replyInteraction(this.applicationId, interaction, ["此成長面板已完成或失效，請重新開啟。"], true);
      return true;
    }
    const actorId = interaction.member?.user?.id ?? interaction.user?.id;
    if (actorId !== sheet.userId) {
      await replyInteraction(this.applicationId, interaction, ["只有啟動這份面板的玩家可以操作。"], true);
      return true;
    }
    if (Number(revisionText) !== sheet.revision) {
      await replyInteraction(this.applicationId, interaction, ["你點到舊版面板了，請使用目前顯示的按鈕。"], true);
      return true;
    }
    const growth = await this.trpg.getCocGrowthData(sheet.guildId, sheet.scopeId, sheet.userId);
    if (action === "add") {
      await showInteractionModal(interaction, `cocgrowth:${sheet.id}:add-submit:${sheet.revision}`, "新增成長技能", [
        textInput("name", "技能名稱", true, 1, 100),
        textInput("value", "目前技能值", true, 1, 3),
      ]);
      return true;
    }
    if (action === "mark") {
      const event = growth.events.find((item) => item.id === sheet.selectedEventId);
      if (!event) {
        await replyInteraction(this.applicationId, interaction, ["請先從選單選擇一筆檢定紀錄。"], true);
        return true;
      }
      if (!canMarkGrowth(event) || event.growthMarked) {
        await replyInteraction(this.applicationId, interaction, ["這筆檢定已標記或不符合成長條件。"], true);
        return true;
      }
      if (event.skillName) {
        await deferComponentUpdate(interaction);
        await this.trpg.markGrowthEvent(sheet.guildId, sheet.scopeId, sheet.userId, event.id);
        const updated = await this.trpg.getCocGrowthData(sheet.guildId, sheet.scopeId, sheet.userId);
        sheet.revision += 1;
        await updateDeferredComponentMessage(
          this.applicationId, interaction,
          renderGrowthSheet(sheet, updated.events, updated.marks, updated.active),
          growthComponents(sheet, updated.events, updated.marks),
        );
        return true;
      }
      await showInteractionModal(interaction, `cocgrowth:${sheet.id}:mark-submit:${sheet.revision}`, "確認成長標記", [
        textInput("name", "這筆檢定的技能名稱（沿用原技能值）", true, 1, 100),
      ]);
      return true;
    }
    if (action === "start") {
      const items = mergeGrowthItems(sheet.items, growth.marks);
      if (items.length === 0) {
        await replyInteraction(this.applicationId, interaction, ["目前沒有要處理的技能；請先新增技能或標記一筆成功檢定。"], true);
        return true;
      }
      await deferComponentUpdate(interaction);
      const output = await this.processGrowthItems(sheet.guildId, sheet.scopeId, sheet.userId, items);
      sheet.done = true;
      const chunks = splitDiscordMessage(output);
      await updateDeferredComponentMessage(this.applicationId, interaction, chunks[0] ?? "成長處理完成。", []);
      for (const chunk of chunks.slice(1)) await sendInteractionFollowup(this.applicationId, interaction.token, chunk);
      return true;
    }
    if (action === "cancel") {
      await deferComponentUpdate(interaction);
      sheet.done = true;
      await updateDeferredComponentMessage(this.applicationId, interaction, "已取消技能成長面板；既有成長標記仍然保留。", []);
      return true;
    }

    await deferComponentUpdate(interaction);
    if (action === "select") {
      const eventId = interaction.data?.values?.[0];
      if (!eventId || !growth.events.some((event) => event.id === eventId)) throw new Error("選擇的檢定紀錄無效");
      sheet.selectedEventId = eventId;
    } else if (action === "all" || action === "success" || action === "failure") {
      sheet.filter = action;
      sheet.page = 1;
      sheet.selectedEventId = undefined;
    } else if (action === "prev") {
      sheet.page = Math.max(1, sheet.page - 1);
    } else if (action === "next") {
      sheet.page += 1;
    } else {
      throw new Error("不支援這個成長面板操作");
    }
    sheet.revision += 1;
    normalizeGrowthPage(sheet, growth.events);
    await updateDeferredComponentMessage(
      this.applicationId,
      interaction,
      renderGrowthSheet(sheet, growth.events, growth.marks, growth.active),
      growthComponents(sheet, growth.events, growth.marks),
    );
    return true;
  }

  private async handleGrowthModal(interaction: FeatureInteraction): Promise<boolean> {
    const [, id, action, revisionText] = interaction.data!.custom_id!.split(":");
    if (action !== "add-submit" && action !== "mark-submit") return false;
    const sheet = id ? this.growthSheets.get(id) : undefined;
    const actorId = interaction.member?.user?.id ?? interaction.user?.id;
    if (!sheet || sheet.done || actorId !== sheet.userId || Number(revisionText) !== sheet.revision) {
      await replyInteraction(this.applicationId, interaction, ["這不是你目前可操作的成長面板。"], true);
      return true;
    }
    if (action === "add-submit") {
      const skillName = validateGrowthInput(modalValue(interaction, "name") ?? "", modalValue(interaction, "value") ?? "");
      const skillValue = Number(modalValue(interaction, "value"));
      if (sheet.items.length >= 25 && !sheet.items.some((item) => growthNameKey(item.skillName) === growthNameKey(skillName))) {
        throw new Error("單一面板最多手動加入 25 項技能");
      }
      upsertGrowthItem(sheet.items, { skillName, skillValue, source: "manual" });
    } else {
      if (!sheet.selectedEventId) throw new Error("請先選擇一筆檢定紀錄");
      const skillName = modalValue(interaction, "name")?.trim();
      if (!skillName) throw new Error("請填技能名稱");
      await this.trpg.markGrowthEvent(sheet.guildId, sheet.scopeId, sheet.userId, sheet.selectedEventId, skillName);
    }
    await deferComponentUpdate(interaction);
    const growth = await this.trpg.getCocGrowthData(sheet.guildId, sheet.scopeId, sheet.userId);
    sheet.revision += 1;
    await updateDeferredComponentMessage(
      this.applicationId,
      interaction,
      renderGrowthSheet(sheet, growth.events, growth.marks, growth.active),
      growthComponents(sheet, growth.events, growth.marks),
    );
    return true;
  }

  private async processGrowthItems(
    guildId: string,
    scopeId: string,
    userId: string,
    items: GrowthItem[],
  ): Promise<string> {
    const lines = ["**【CoC 7版｜技能成長】**"];
    for (const item of uniqueGrowthItems(items)) {
      const check = rollExpression({ expression: "1d100" }).results[0]!.value as number;
      const success = growthSucceeds(item.skillValue, check);
      lines.push("", `**${sanitizeGrowthText(item.skillName)} ${item.skillValue}**`, `成長檢定：1D100 = ${String(check).padStart(2, "0")}`);
      if (!success) {
        lines.push(`${check} <= ${item.skillValue} → 未成長`, `技能值維持 ${item.skillValue}`);
        continue;
      }
      const increase = rollExpression({ expression: "1d10" }).results[0]!.value as number;
      const next = item.skillValue + increase;
      lines.push("成長成功", `成長值：1D10 = ${increase}`, `技能：${item.skillValue} → ${next}`);
      if (item.skillValue < 90 && next >= 90) {
        const values = [
          rollExpression({ expression: "1d6" }).results[0]!.value as number,
          rollExpression({ expression: "1d6" }).results[0]!.value as number,
        ];
        const reward = values[0]! + values[1]!;
        lines.push("技能達到 90% 以上", `SAN 獎勵：2D6 = [${values.join(", ")}] = ${reward}`);
        const applied = await this.trpg.addSanReward(guildId, scopeId, userId, reward);
        lines.push(applied ? `SAN：${applied.oldValue} → ${applied.newValue}` : `目前 SAN 未知，狀態面板未自動建立；請記錄 SAN +${reward}。`);
      }
    }
    const markedNames = uniqueGrowthItems(items).filter((item) => item.source === "mark").map((item) => item.skillName);
    if (markedNames.length > 0) await this.trpg.clearGrowthMarks(guildId, scopeId, userId, markedNames);
    return lines.join("\n");
  }

  private async handleTrait(interaction: FeatureInteraction): Promise<boolean> {
    const [, id, action, revisionText] = interaction.data!.custom_id!.split(":");
    const sheet = id ? this.traitSheets.get(id) : undefined;
    if (!sheet) {
      await replyInteraction(this.applicationId, interaction, ["此特徵面板已完成或失效，請重新開啟。"], true);
      return true;
    }
    const actorId = interaction.member?.user?.id ?? interaction.user?.id;
    if (!actorId) throw new Error("無法辨識操作使用者");
    if (action === "browse") {
      await this.startTraitList(interaction, actorId, 1);
      return true;
    }
    if (action === "search") {
      await showInteractionModal(interaction, `coctrait:${sheet.id}:search-submit:${sheet.revision}`, "搜尋煤氣燈特徵", [
        textInput("name", "特徵名稱", true, 1, 100),
      ]);
      return true;
    }
    if (action === "view") {
      const drawId = Number(interaction.data?.values?.[0]);
      const draw = sheet.draws.find((item) => item.id === drawId);
      if (!Number.isSafeInteger(drawId) || !draw) {
        await replyInteraction(this.applicationId, interaction, ["選擇的抽取紀錄無效。"], true);
        return true;
      }
      const components: unknown[] = [];
      // A private preview must not move the shared selection or change the revision.
      if (actorId === sheet.userId && !sheet.done && interaction.channel_id && interaction.message?.id) {
        components.push({ type: 1, components: [{
          type: 2, style: 3, label: sheet.acceptedDrawIds.includes(draw.id) ? "取消採用此特徵" : "採用此特徵",
          custom_id: this.actionId({ kind: "trait-adopt", userId: actorId, sheetId: sheet.id, drawId: draw.id,
            revision: sheet.revision, channelId: interaction.channel_id, messageId: interaction.message.id }),
        }] });
      }
      await replyInteractionData(interaction, {
        content: renderTraitSheet({ ...sheet, viewedDrawId: draw.id }), components, flags: 64,
      });
      return true;
    }
    if (sheet.done) {
      await replyInteraction(this.applicationId, interaction, ["此特徵面板已完成，不能修改。"], true);
      return true;
    }
    if (actorId !== sheet.userId) {
      await replyInteraction(this.applicationId, interaction, ["只有啟動這份面板的玩家可以操作。"], true);
      return true;
    }
    if (Number(revisionText) !== sheet.revision) {
      await replyInteraction(this.applicationId, interaction, ["你點到舊版面板了，請使用目前顯示的按鈕。"], true);
      return true;
    }
    if (action === "draw" && sheet.draws.length >= 20) {
      await replyInteraction(this.applicationId, interaction, ["這份面板已達 20 次抽取上限。"], true);
      return true;
    }
    await deferComponentUpdate(interaction);
    if (action === "draw") {
      if (!this.traits) throw new Error("煤氣燈特徵資料尚未載入");
      drawTrait(sheet, this.traits);
    } else if (action === "toggle") {
      const draw = viewedTraitDraw(sheet);
      if (!draw) throw new Error("目前沒有可採用的特徵");
      const at = sheet.acceptedDrawIds.indexOf(draw.id);
      if (at >= 0) sheet.acceptedDrawIds.splice(at, 1);
      else sheet.acceptedDrawIds.push(draw.id);
      sheet.acceptedDrawIds.sort((a, b) => a - b);
    } else if (action === "finish") {
      sheet.done = true;
      sheet.revision += 1;
      const chunks = splitDiscordMessage(renderTraitFinal(sheet));
      await updateDeferredComponentMessage(this.applicationId, interaction, chunks[0] ?? "未採用任何特徵。", []);
      for (const chunk of chunks.slice(1)) await sendInteractionFollowup(this.applicationId, interaction.token, chunk);
      return true;
    } else {
      throw new Error("不支援這個特徵面板操作");
    }
    sheet.revision += 1;
    await updateDeferredComponentMessage(this.applicationId, interaction, renderTraitSheet(sheet), traitComponents(sheet));
    return true;
  }

  private async handleTraitSearchModal(interaction: FeatureInteraction): Promise<boolean> {
    const [, id, action] = interaction.data!.custom_id!.split(":");
    if (action !== "search-submit") return false;
    const sheet = id ? this.traitSheets.get(id) : undefined;
    if (!sheet) {
      await replyInteraction(this.applicationId, interaction, ["此特徵面板已完成或失效，請重新開啟。"], true);
      return true;
    }
    await replyInteraction(this.applicationId, interaction, [this.formatTraitSearch(modalValue(interaction, "name") ?? "")], true);
    return true;
  }

  private traitListComponents(userId: string, page: number): unknown[] {
    if (!this.traits) return [];
    const pages = this.traits.list(1).pages;
    return [{ type: 1, components: [
      {
        type: 2,
        style: 2,
        label: "上一頁",
        custom_id: this.actionId({ kind: "trait-list", userId, page: Math.max(1, page - 1) }),
        disabled: page <= 1,
      },
      {
        type: 2,
        style: 2,
        label: "下一頁",
        custom_id: this.actionId({ kind: "trait-list", userId, page: Math.min(pages, page + 1) }),
        disabled: page >= pages,
      },
    ] }];
  }

  private clearSanFlow(flowId?: string): void { if (flowId) for (const [id, action] of this.actions) if ("flowId" in action && action.flowId === flowId) this.actions.delete(id); }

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

function captureKey(guildId: string, channelId: string, userId: string): string {
  return `${guildId}:${channelId}:${userId}`;
}

function textInput(customId: string, label: string, required: boolean, style: 1 | 2, maxLength: number, value?: string): unknown {
  return { type: 1, components: [{
    type: 4,
    custom_id: customId,
    label,
    style,
    required,
    max_length: maxLength,
    ...(value ? { value } : {}),
  }] };
}

function modalValue(interaction: FeatureInteraction, customId: string): string | undefined {
  for (const row of interaction.data?.components ?? []) {
    const input = row.components?.find((component) => component.custom_id === customId);
    if (input?.value !== undefined) return input.value;
  }
  return undefined;
}

const GROWTH_PAGE_SIZE = 10;

function growthCustomId(sheet: GrowthSheet, action: string): string {
  return `cocgrowth:${sheet.id}:${action}:${sheet.revision}`;
}

function filteredGrowthEvents(sheet: GrowthSheet, events: CocCheckEvent[]): CocCheckEvent[] {
  const ordered = [...events].sort((left, right) => right.occurredAt.localeCompare(left.occurredAt));
  if (sheet.filter === "success") return ordered.filter(canMarkGrowth);
  if (sheet.filter === "failure") return ordered.filter(isFailedCheck);
  return ordered;
}

function normalizeGrowthPage(sheet: GrowthSheet, events: CocCheckEvent[]): void {
  const pages = Math.max(1, Math.ceil(filteredGrowthEvents(sheet, events).length / GROWTH_PAGE_SIZE));
  sheet.page = Math.min(Math.max(1, sheet.page), pages);
}

function visibleGrowthEvents(sheet: GrowthSheet, events: CocCheckEvent[]): CocCheckEvent[] {
  normalizeGrowthPage(sheet, events);
  const start = (sheet.page - 1) * GROWTH_PAGE_SIZE;
  return filteredGrowthEvents(sheet, events).slice(start, start + GROWTH_PAGE_SIZE);
}

export function renderGrowthSheet(
  sheet: GrowthSheet,
  events: CocCheckEvent[],
  marks: Array<{ skillName: string; skillValue: number }>,
  active: boolean,
): string {
  const filtered = filteredGrowthEvents(sheet, events);
  normalizeGrowthPage(sheet, events);
  const pages = Math.max(1, Math.ceil(filtered.length / GROWTH_PAGE_SIZE));
  const visible = visibleGrowthEvents(sheet, events);
  const items = mergeGrowthItems(sheet.items, marks);
  const filterLabel = sheet.filter === "all" ? "全部" : sheet.filter === "success" ? "成功" : "失敗";
  const lines = ["**【CoC 7版｜技能成長面板】**"];
  lines.push("", "**待處理技能**");
  if (items.length === 0) lines.push("— 尚無；可從場次紀錄標記，或手動新增。");
  else {
    items.slice(0, 10).forEach((item, index) => lines.push(`${index + 1}. ${sanitizeGrowthText(item.skillName)} ${item.skillValue}${item.source === "mark" ? "（場次標記）" : "（手動）"}`));
    if (items.length > 10) lines.push(`…另有 ${items.length - 10} 項待處理技能`);
  }
  if (!active) lines.push("", "目前沒有進行中的跑團紀錄；仍可使用「手動新增」進行技能成長。");
  lines.push("", `**${sheet.filter === "success" ? "本場成功技能紀錄" : "本場檢定"}｜${filterLabel}｜第 ${sheet.page}/${pages} 頁**`);
  if (visible.length === 0) lines.push("— 沒有符合條件的紀錄。");
  else {
    for (const event of visible) {
      const selected = event.id === sheet.selectedEventId ? "▶ " : "";
      const name = sanitizeGrowthText(event.skillName ?? event.attributeName ?? "未命名檢定");
      lines.push(`${selected}${event.characterName ? sanitizeGrowthText(event.characterName) + "｜" : ""}${name} ${formatCocTarget(event.baseValue ?? event.targetValue, event.modifier ?? 0)}｜1D100=${String(event.roll).padStart(2, "0")}｜${sanitizeGrowthText(event.level)}${event.growthMarked ? "｜已標記" : ""}`);
    }
  }
  lines.push("", "從本場成功紀錄選一筆，再按「標記選定紀錄」。骰塔會沿用原技能值；只有未命名的紀錄需要補上名稱。");
  return lines.join("\n");
}

export function growthComponents(
  sheet: GrowthSheet,
  events: CocCheckEvent[],
  marks: Array<{ skillName: string; skillValue: number }>,
): unknown[] {
  const filtered = filteredGrowthEvents(sheet, events);
  normalizeGrowthPage(sheet, events);
  const visible = visibleGrowthEvents(sheet, events);
  const pages = Math.max(1, Math.ceil(filtered.length / GROWTH_PAGE_SIZE));
  const rows: unknown[] = [];
  if (visible.length > 0) {
    rows.push({ type: 1, components: [{
      type: 3,
      custom_id: growthCustomId(sheet, "select"),
      placeholder: "選擇一筆檢定紀錄",
      options: visible.map((event) => ({
        label: `${event.characterName ? event.characterName + "｜" : ""}${event.skillName ?? event.attributeName ?? "未命名檢定"} ${formatCocTarget(event.baseValue ?? event.targetValue, event.modifier ?? 0)}｜${event.level}`.slice(0, 100),
        description: `1D100=${String(event.roll).padStart(2, "0")}${event.growthMarked ? "｜已標記" : ""}`.slice(0, 100),
        value: event.id,
        default: event.id === sheet.selectedEventId,
      })),
    }] });
  }
  rows.push({ type: 1, components: ([
    ["全部", "all"], ["成功", "success"], ["失敗", "failure"],
  ] as const).map(([label, action]) => ({
    type: 2,
    style: sheet.filter === action ? 1 : 2,
    label,
    custom_id: growthCustomId(sheet, action),
  })) });
  rows.push({ type: 1, components: [
    { type: 2, style: 2, label: "上一頁", custom_id: growthCustomId(sheet, "prev"), disabled: sheet.page <= 1 },
    { type: 2, style: 2, label: "下一頁", custom_id: growthCustomId(sheet, "next"), disabled: sheet.page >= pages },
  ] });
  rows.push({ type: 1, components: [
    { type: 2, style: 2, label: "手動新增", custom_id: growthCustomId(sheet, "add") },
    { type: 2, style: 1, label: "標記選定紀錄", custom_id: growthCustomId(sheet, "mark"), disabled: !visible.some((event) => event.id === sheet.selectedEventId && canMarkGrowth(event) && !event.growthMarked) },
    { type: 2, style: 3, label: "開始成長", custom_id: growthCustomId(sheet, "start"), disabled: mergeGrowthItems(sheet.items, marks).length === 0 },
    { type: 2, style: 4, label: "取消", custom_id: growthCustomId(sheet, "cancel") },
  ] });
  return rows;
}

function isFailedCheck(event: CocCheckEvent): boolean {
  return event.level === "失敗" || event.level === "大失敗";
}

function growthNameKey(value: string): string {
  return value.normalize("NFKC").trim().toLocaleLowerCase("zh-Hant");
}

function validateGrowthInput(skillName: string, skillValueText: string): string {
  const cleanName = skillName.normalize("NFKC").trim().slice(0, 100);
  const skillValue = Number(skillValueText.trim());
  if (!cleanName) throw new Error("技能名稱不可為空");
  if (!Number.isSafeInteger(skillValue) || skillValue < 0 || skillValue > 999) throw new Error("技能值必須是 0 到 999 的整數");
  if (["克蘇魯神話", "信用評級"].some((name) => growthNameKey(name) === growthNameKey(cleanName))) {
    throw new Error(`${cleanName} 不取得一般技能成長標記`);
  }
  return cleanName;
}

function upsertGrowthItem(items: GrowthItem[], item: GrowthItem): void {
  const index = items.findIndex((existing) => growthNameKey(existing.skillName) === growthNameKey(item.skillName));
  if (index >= 0) items[index] = item;
  else items.push(item);
}

function uniqueGrowthItems(items: GrowthItem[]): GrowthItem[] {
  const unique: GrowthItem[] = [];
  for (const item of items) upsertGrowthItem(unique, item);
  return unique;
}

function mergeGrowthItems(
  manual: GrowthItem[],
  marks: Array<{ skillName: string; skillValue: number }>,
): GrowthItem[] {
  const merged = uniqueGrowthItems(marks.map((mark) => ({ ...mark, source: "mark" as const })));
  for (const item of manual) {
    const existing = merged.find((candidate) => growthNameKey(candidate.skillName) === growthNameKey(item.skillName));
    upsertGrowthItem(merged, existing?.source === "mark" ? { ...item, source: "mark" } : item);
  }
  return merged;
}

function sanitizeGrowthText(value: string): string {
  return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠");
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
  const marked = characterMarks(sheet);
  lines.push(`本步共擲 ${records.length} 次｜已標記 ${marked.length}/10 組`, "", `**【${CHARACTER_STEP_LABELS[sheet.step - 1]}】**`);
  if (records.length === 0) lines.push("尚未擲骰。");
  else {
    const viewed = sheet.viewedRecordIndex ?? records.length - 1;
    lines.push(`第 ${viewed + 1} 次${marked.includes(viewed) ? "｜★ 已標記" : ""}：`, ...formatCharacterCandidateValues(records[viewed]!, sheet.display));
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
  if (display === "compact") return [values.map((candidate) => candidate.value).join("｜")];
  return values.map((candidate, index) => `${index + 1}# ${candidate.breakdown}\\*5 = ${candidate.value * 5}`);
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
    const eligible = characterSelectionIndexes(sheet);
    const selected = sheet.pendingRecordIndex ?? records.length - 1;
    return [
      { type: 1, components: [{
        type: 3,
        custom_id: id("select"),
        placeholder: `選擇第 n/${records.length} 次擲骰`,
        options: eligible.map((recordIndex) => ({
          label: `第 ${recordIndex + 1}/${records.length} 次`,
          description: records[recordIndex]!.map((candidate) => candidate.value).join("｜").slice(0, 100),
          value: String(recordIndex),
          default: recordIndex === selected,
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
  const records = sheet.records[sheet.step - 1];
  const viewed = sheet.viewedRecordIndex ?? records.length - 1;
  const marked = characterMarks(sheet);
  const buttons: unknown[] = hasRoll
    ? [
      { type: 2, style: 1, label: "重骰", custom_id: id("roll") },
      { type: 2, style: marked.includes(viewed) ? 3 : 2, label: marked.includes(viewed) ? "★ 已標記" : "☆ 標記", custom_id: id("toggle-mark") },
      { type: 2, style: 3, label: "確定", custom_id: id("confirm") },
    ]
    : [{ type: 2, style: 1, label: sheet.step === 1 ? "7 3D6" : sheet.step === 2 ? "4 2D6+6" : "2 3D6", custom_id: id("roll") }];
  if (sheet.step > 1) buttons.push({ type: 2, style: 2, label: "回上一步", custom_id: id("back") });
  const rows: unknown[] = [{ type: 1, components: buttons }];
  const history = characterHistoryIndexes(sheet);
  if (history.length > 0) rows.push({ type: 1, components: [{
    type: 3,
    custom_id: id("view-history"),
    placeholder: "歷史骰組",
    options: history.map((recordIndex) => ({
      label: `${marked.includes(recordIndex) ? "★ " : ""}#${recordIndex + 1}`,
      description: records[recordIndex]!.map((candidate) => candidate.value).join("｜").slice(0, 100),
      value: String(recordIndex),
      default: recordIndex === viewed,
    })),
  }] });
  return rows;
}

function characterMarks(sheet: CharacterSheet): number[] {
  sheet.markedRecordIndexes ??= [[], [], []];
  return sheet.markedRecordIndexes[sheet.step - 1];
}

function characterSelectionIndexes(sheet: CharacterSheet): number[] {
  const records = sheet.records[sheet.step - 1];
  if (records.length <= 10) return records.map((_, index) => index);
  return [...characterMarks(sheet)].sort((a, b) => a - b);
}

function characterHistoryIndexes(sheet: CharacterSheet): number[] {
  const records = sheet.records[sheet.step - 1];
  if (records.length < 2) return [];
  const recentStart = Math.max(0, records.length - 6);
  const recent = records.slice(recentStart, -1).map((_, index) => recentStart + index);
  const recentSet = new Set(recent);
  const olderMarked = characterMarks(sheet).filter((index) => !recentSet.has(index)).sort((a, b) => a - b);
  return [...recent, ...olderMarked].slice(0, 15);
}

function drawTrait(sheet: TraitSheet, traits: GaslightTraitIndex): void {
  const d6 = rollExpression({ expression: "1d6" }).results[0]!.value as number;
  const d20 = rollExpression({ expression: "1d20" }).results[0]!.value as number;
  const draw: TraitDraw = { id: sheet.draws.length + 1, d6, d20, trait: structuredClone(traits.get(d6, d20)) };
  sheet.draws.push(draw);
  sheet.viewedDrawId = draw.id;
}

function viewedTraitDraw(sheet: TraitSheet): TraitDraw | undefined {
  return sheet.draws.find((draw) => draw.id === sheet.viewedDrawId) ?? sheet.draws.at(-1);
}

export function renderTraitSheet(sheet: TraitSheet): string {
  const draw = viewedTraitDraw(sheet);
  const lines = [
    "**【煤氣燈特徵｜Gaslight Traits】**",
    `已抽取：${sheet.draws.length}/20｜已採用：${sheet.acceptedDrawIds.length}`,
  ];
  if (!draw) lines.push("尚未抽取特徵；也可以直接按「確定」，採用 0 項。");
  else {
    lines.push(
      `目前查看：第 ${draw.id} 次｜1D6=${draw.d6}｜1D20=${draw.d20}${sheet.acceptedDrawIds.includes(draw.id) ? "｜★ 已採用" : ""}`,
      `**${sanitizeTraitText(draw.trait.name)}**`,
      sanitizeTraitText(draw.trait.description),
    );
    if (draw.trait.disadvantage) lines.push("是否補償及如何分配由 KP 決定；骰塔不會自動發放技能點。");
    if (draw.trait.special) lines.push("此項包含額外選擇／擲骰程序，請由玩家與 KP 依原文處理。");
  }
  return lines.join("\n");
}

export function renderTraitFinal(sheet: TraitSheet): string {
  const accepted = sheet.acceptedDrawIds
    .map((id) => sheet.draws.find((draw) => draw.id === id))
    .filter((draw): draw is TraitDraw => Boolean(draw));
  if (accepted.length === 0) return "**【煤氣燈特徵｜最終結果】**\n未採用任何特徵。";
  const lines = ["**【煤氣燈特徵｜最終結果】**", `共採用 ${accepted.length} 項：`];
  for (const draw of accepted) {
    lines.push("", `**第 ${draw.id} 次｜${sanitizeTraitText(draw.trait.name)}**`, `1D6=${draw.d6}｜1D20=${draw.d20}`, sanitizeTraitText(draw.trait.description));
    if (draw.trait.special) lines.push("待玩家／KP 依原文完成額外程序。");
  }
  return lines.join("\n");
}

export function traitComponents(sheet: TraitSheet): unknown[] {
  if (sheet.done) return [];
  const id = (action: string) => `coctrait:${sheet.id}:${action}:${sheet.revision}`;
  const draw = viewedTraitDraw(sheet);
  const accepted = draw ? sheet.acceptedDrawIds.includes(draw.id) : false;
  const rows: unknown[] = [];
  if (sheet.draws.length > 0) rows.push({ type: 1, components: [{
    type: 3,
    custom_id: id("view"),
    placeholder: "抽取紀錄",
    options: sheet.draws.map((item) => ({
      label: `#${item.id} ${item.trait.name}`.slice(0, 100),
      description: `1D6=${item.d6}｜1D20=${item.d20}`,
      value: String(item.id),
      default: item.id === draw?.id,
    })),
  }] });
  rows.push({ type: 1, components: [
    { type: 2, style: 1, label: "抽取特徵", custom_id: id("draw"), disabled: sheet.draws.length >= 20 },
    { type: 2, style: accepted ? 2 : 3, label: accepted ? "取消採用" : "採用此特徵", custom_id: id("toggle"), disabled: !draw },
    { type: 2, style: 3, label: "確定", custom_id: id("finish") },
  ] });
  rows.push({ type: 1, components: [
    { type: 2, style: 2, label: "瀏覽特徵表", custom_id: id("browse") },
    { type: 2, style: 2, label: "搜尋特徵", custom_id: id("search") },
  ] });
  return rows;
}

function sanitizeTraitText(value: string): string {
  return value.replace(/@(everyone|here)/giu, "＠$1");
}
