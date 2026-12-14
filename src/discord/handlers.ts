import { rollExpression, splitDiscordMessage } from "../engine.ts";
import { DiceEvaluationError } from "../errors.ts";
import { formatTextRollReply, parseTextRoll, rollTextDice } from "./text-roll.ts";
import { textRollScope } from "./text-roll-scope.ts";
import { classifyCocCheck, runCocCheck, runSanCheck, validateSanLossPair } from "../coc/checks.ts";
import { growthSucceeds, parseCocModifier } from "../coc/check-rules.js";
import { isCommandOverview } from "./command-language.js";
import { sheetScope, sheetCardId } from "../characters/sheet-library.ts";
import { PcProfileStore } from "../characters/pc-store.ts";
import { PcInteractions, type PcSourceInfo } from "../characters/pc-interactions.ts";
import { PcProxy } from "../characters/pc-proxy.ts";
import { defaultPcAlias, matchPcMessage, pcAlias, parsePcMessage, type PcSource } from "../characters/pc-types.ts";
import type { SheetImage } from "../characters/sheet-images.ts";
import { parseCheckInput, parseCocShortcut, type CocShortcut } from "../coc/shortcuts.ts";
import { randomUUID } from "node:crypto";
import type { ShortcutMessage } from "../coc/shortcut-bridge.ts";
import { deferComponentUpdate, editDiscordMessage, showInteractionModal } from "./rest.ts";
import { CocHelpIndex, formatHelpEntry, isDelayedStatBlock } from "../coc/help.ts";
import { parseDiceTable } from "../tables/table-parser.ts";
import { ImportSessionStore } from "../tables/import-sessions.ts";
import type { StoredDiceTable, TableStore } from "../tables/table-store.ts";
import type { TrpgService } from "../trpg/service.ts";
import {
  addThreadMember,
  createPrivateThread,
  discordRequest,
  listCurrentBotGuilds,
  replyInteraction,
  replyInteractionData,
  replyToChannelMessage,
  sendChannelAttachment,
  sendChannelMessage,
} from "./rest.ts";
import type { ApprovalManager } from "../approval-manager.ts";
import type { UsageMonitor } from "../usage-monitor.ts";
import { FeatureInteractions, type FeatureInteraction } from "./feature-interactions.ts";
import { BOT_HELP_HOME, BOT_HELP_ROBOT, COC_HELP_ROBOT, DD_HELP_ROBOT, DX3_HELP_ROBOT } from "./help-pages.ts";
import type { CocSheetBinding, CocSheetClient } from "../coc/sheet-client.ts";
import { CocSheetError, resolveCocSheetValue } from "../coc/sheet-client.ts";
import type { CocSheetBindingStore } from "../coc/sheet-binding-store.ts";
import { CocSheetPanel } from "../coc/sheet-panel.ts";
import { ResourceInteractions } from "./resource-interactions.ts";
import { SceneInteractions } from "./scene-interactions.ts";
import { CheckInteractions } from "./check-interactions.ts";
import { BuffInteractions } from "./buff-interactions.ts";
import { OpposedInteractions } from "./opposed-interactions.ts";
import { sendInteractionFollowup, updateDeferredComponentMessage } from "./rest.ts";
import type { BoundedTaskQueue } from "../concurrency/bounded-task-queue.ts";
import { deferInteractionResponse, editDeferredInteraction } from "./rest.ts";
import { usesPulpCombat } from "../coc/resources.ts";
import { dx3Request, parseDx3Expression } from "../dx3/checks.ts";
import { Dx3Interactions } from "../dx3/interactions.ts";
import { Dx3SessionInteractions } from "../dx3/session-interactions.ts";
import { Dx3CombatInteractions } from "../dx3/combat-interactions.ts";
import { rollDx3Damage } from "../dx3/session.ts";
import { DndInteractions } from "../dnd/interactions.ts";
import { formatDndCategory, formatDndHelpSummary, resolveDndBroadCategory } from "../dnd/help-presentation.ts";
import { dndGrowthRequest, findDndCatalogEntry, formatBackgroundCatalog, formatClassCatalog, formatDndBuild, formatFeatCatalog, formatSpeciesCatalog, formatSpellCatalog } from "../dnd/catalog.ts";
import type { DndSheetBinding, DndSheetClient } from "../dnd/sheet-client.ts";
import { DndSheetError } from "../dnd/sheet-client.ts";
import type { DndSheetBindingStore } from "../dnd/sheet-binding-store.ts";
import { DndSheetPanel } from "../dnd/sheet-panel.ts";
import {
  dndCheckRequest,
  dndDamageRequest,
  dndDeathRequest,
  formatDndDamageResult,
  runDndDamage,
  type DndCheckKind,
  type DndMode,
  type DndVersion,
} from "../dnd/checks.ts";

type CommandOption = { name: string; type: number; value?: string | number | boolean; options?: CommandOption[] };
type Interaction = FeatureInteraction & {
  data?: { name?: string; options?: CommandOption[]; custom_id?: string; values?: string[]; components?: any[] };
  member?: { user?: { id: string }; permissions?: string };
  user?: { id: string };
};
type Message = {
  id: string;
  guild_id?: string;
  channel_id: string;
  content: string;
  type?: number;
  webhook_id?: string;
  author: { id: string; bot?: boolean };
};

import { canManageTextRollServer, parseTextRollControl, textRollControlReply, type TextRollControl } from "./text-roll-control.ts";

const MANAGE_GUILD = 0x20n;
type Publish = (content: string, components: unknown[]) => Promise<{ id: string }>;
type SanConfirmation = { owner: string; scope: string; san: number; loss: string; current?: number; cardId?: string; expires: number; publish?: Publish };

export class DiscordHandlers {
  private readonly sessions = new ImportSessionStore();
  private readonly textRollControl?: TextRollControl;
  private readonly textMessageQueues = new Map<string, Promise<void>>();
  private readonly initialGuildIds = new Set<string>();
  private readonly pendingGuildChecks = new Set<string>();
  private checkingGuildApprovals = false;
  private readonly token: string;
  private readonly applicationId: string;
  private readonly tables: TableStore;
  private readonly trpg: TrpgService;
  private readonly help: CocHelpIndex;
  private readonly features: FeatureInteractions;
  private readonly approvals?: ApprovalManager;
  private readonly usage?: UsageMonitor;
  private readonly sheetClient?: CocSheetClient;
  private readonly sheetBindings?: CocSheetBindingStore;
  private readonly sheetPanel?: CocSheetPanel;
  private readonly heavyTasks?: BoundedTaskQueue;
  private readonly cloudTextRollScopes: ReadonlySet<string>;
  private readonly cloudHandlesGuild: (guildId: string) => boolean;
  private readonly sheetMutationQueues = new Map<string, Promise<void>>();
  private readonly seenInteractionIds = new Map<string, number>();
  private readonly deferred = new WeakSet<object>();
  private readonly shortcutIds = new Map<string, number>();
  private readonly sanConfirmations = new Map<string, SanConfirmation>();
  private readonly pcProfiles: PcProfileStore;
  private readonly pcManager: PcInteractions;
  private readonly pcProxy: PcProxy;
  private readonly pcImages = new Map<string, { images: SheetImage[]; expires: number }>();
  private readonly resources: ResourceInteractions;
  private readonly scenes: SceneInteractions;
  private readonly checks: CheckInteractions;
  private readonly buffs: BuffInteractions;
  private readonly opposed: OpposedInteractions;
  private readonly dx3: Dx3Interactions;
  private readonly dx3Session: Dx3SessionInteractions;
  private readonly dx3Combat: Dx3CombatInteractions;
  private readonly dx3Help?: CocHelpIndex;
  private readonly dnd: DndInteractions;
  private readonly dndHelp?: CocHelpIndex;
  private readonly dndSheetClient?: DndSheetClient;
  private readonly dndSheetBindings?: DndSheetBindingStore;
  private readonly dndSheetPanel?: DndSheetPanel;

  constructor(
    token: string,
    applicationId: string,
    tables: TableStore,
    trpg: TrpgService,
    help: CocHelpIndex,
    features: FeatureInteractions,
    approvals?: ApprovalManager,
    usage?: UsageMonitor,
    sheetClient?: CocSheetClient,
    sheetBindings?: CocSheetBindingStore,
    heavyTasks?: BoundedTaskQueue,
    cloudTextRollScopes: ReadonlySet<string> = new Set(),
    cloudHandlesGuild: (guildId: string) => boolean = () => false,
    dx3Help?: CocHelpIndex,
    dndHelp?: CocHelpIndex,
    dndSheetClient?: DndSheetClient,
    dndSheetBindings?: DndSheetBindingStore,
    textRollControl?: TextRollControl,
  ) {
    this.token = token;
    this.textRollControl = textRollControl;
    this.applicationId = applicationId;
    this.pcProfiles = new PcProfileStore(token, applicationId);
    this.pcManager = new PcInteractions(applicationId, this.pcProfiles, (user, system, scope, id, fresh) => this.loadPcSource(user, system, scope, id, fresh));
    this.pcProxy = new PcProxy(token, applicationId);
    this.tables = tables;
    this.trpg = trpg;
    this.help = help;
    this.features = features;
    this.approvals = approvals;
    this.usage = usage;
    this.sheetClient = sheetClient;
    this.sheetBindings = sheetBindings;
    if (sheetBindings) this.sheetPanel = new CocSheetPanel(applicationId, sheetBindings, (binding, owner, interaction) => this.pcManager.cardButton(owner, interaction, this.pcCardInfo(binding, "coc")));
    this.heavyTasks = heavyTasks;
    this.cloudTextRollScopes = cloudTextRollScopes;
    this.cloudHandlesGuild = cloudHandlesGuild;
    this.dx3Help = dx3Help;
    this.dndHelp = dndHelp;
    this.resources = new ResourceInteractions(token, applicationId, trpg);
    this.scenes = new SceneInteractions(token, applicationId, trpg, help);
    this.checks = new CheckInteractions(token, applicationId, trpg);
    this.buffs = new BuffInteractions(applicationId, trpg);
    this.opposed = new OpposedInteractions(applicationId);
    this.dx3 = new Dx3Interactions(token, applicationId, dx3Help);
    this.dx3Session = new Dx3SessionInteractions(token, applicationId, trpg);
    this.dx3Combat = new Dx3CombatInteractions(token, applicationId, trpg);
    this.dnd = new DndInteractions(applicationId, dndHelp, undefined, (interaction, userId) =>
      this.trpg.canViewKpReference(interaction.guild_id, interaction.channel_id, userId));
    this.dndSheetClient = dndSheetClient;
    this.dndSheetBindings = dndSheetBindings;
    if (dndSheetBindings) this.dndSheetPanel = new DndSheetPanel(applicationId, dndSheetBindings, (binding, owner, interaction) => this.pcManager.cardButton(owner, interaction, this.pcCardInfo(binding, "dnd")));
  }

  async dispatch(eventName: string, data: unknown, onMessageActivity?: () => void): Promise<void> {
    if (eventName === "READY") {
      this.initialGuildIds.clear();
      this.pendingGuildChecks.clear();
      for (const guild of (data as { guilds?: Array<{ id?: string }> }).guilds ?? []) {
        if (!guild.id) continue;
        this.initialGuildIds.add(guild.id);
        this.pendingGuildChecks.add(guild.id);
      }
      return;
    }
    if (eventName === "GUILD_DELETE") {
      const guild = data as { id?: string; unavailable?: boolean };
      if (guild.id && !guild.unavailable) {
        this.initialGuildIds.delete(guild.id);
        this.pendingGuildChecks.delete(guild.id);
      }
      return;
    }
    if (eventName === "INTERACTION_CREATE") {
      const interaction = data as Interaction;
      await this.handleInteraction(interaction);
      if (interaction.data?.name === "cc" && ["hp", "mp", "luck", "sc", "heal", "time", "growth", "combat", "buff", "hbuff"].includes(interaction.data.options?.[0]?.name ?? "") && interaction.guild_id && interaction.channel_id) {
        try { await this.resources.refresh(interaction.guild_id, interaction.channel_id); await this.scenes.refresh(interaction.guild_id, interaction.channel_id); }
        catch (error) { console.warn("狀態面板刷新失敗", error instanceof Error ? error.name : "UnknownError"); }
      }
    }
    if (eventName === "MESSAGE_CREATE") await this.handleMessage(data as Message, onMessageActivity);
    if (eventName === "GUILD_CREATE" && this.approvals) {
      const guildId = (data as { id?: string }).id;
      // READY 會重送既有伺服器。這批由背景檢查共用一次核准清單。
      if (!guildId || this.initialGuildIds.delete(guildId)) return;
      this.pendingGuildChecks.add(guildId);
      await this.reconcileGuildApprovals();
    }
  }

  async reconcileGuildApprovals(): Promise<void> {
    if (!this.approvals || this.checkingGuildApprovals || !this.pendingGuildChecks.size) return;
    this.checkingGuildApprovals = true;
    try {
      const persisted = await this.approvals.persistedGuildSnapshot();
      if (!persisted) return;
      for (const id of persisted) this.pendingGuildChecks.delete(id);
      for (const guildId of [...this.pendingGuildChecks].slice(0, 10)) {
        if (!this.pendingGuildChecks.delete(guildId)) continue;
        try {
          if (await this.approvals.rejectUnauthorizedGuild(guildId)) console.warn(`已退出未核准伺服器 ${guildId}`);
        } catch (error) {
          this.pendingGuildChecks.add(guildId);
          throw error;
        }
      }
    } catch (error) {
      console.warn("加入的伺服器核准檢查未完成；稍後再查", error instanceof Error ? error.name : "UnknownError");
    } finally {
      this.checkingGuildApprovals = false;
    }
  }

  private async handleInteraction(interaction: Interaction): Promise<void> {
    if (interaction.type === 2 && interaction.data?.name === "wake") {
      await this.reply(interaction, "骰塔已收到喚醒請求；請稍候確認上線後，再使用其他指令。", true);
      return;
    }
    const now = Date.now();
    for (const [id, expiresAt] of this.seenInteractionIds) if (expiresAt <= now) this.seenInteractionIds.delete(id);
    const route = interaction.data?.custom_id
      ?? `${interaction.data?.name ?? ""}:${interaction.data?.options?.[0]?.name ?? ""}`;
    const interactionKey = `${interaction.id}:${interaction.type}:${route}`;
    if (this.seenInteractionIds.has(interactionKey)) return;
    this.seenInteractionIds.set(interactionKey, now + 15 * 60_000);
    try {
      if (await this.confirmSan(interaction)) return;
      if (await this.combatUtility(interaction)) return;
      if (await this.pcManager.handle(interaction)) return;
      if (interaction.type === 2 && interaction.data?.name === "servers") {
        await this.handleServers(interaction);
        return;
      }
      if (await this.sheetPanel?.handle(interaction)) return;
      if (await this.dndSheetPanel?.handle(interaction)) return;
      if (await this.resources.handle(interaction)) { if (interaction.guild_id && interaction.channel_id) await this.scenes.refresh(interaction.guild_id, interaction.channel_id); return; }
      if (await this.opposed.handle(interaction)) return;
      if (await this.scenes.handle(interaction)) { if (interaction.guild_id && interaction.channel_id) { await this.resources.refresh(interaction.guild_id, interaction.channel_id); await this.dx3Session.refresh(interaction.guild_id, interaction.channel_id); } return; }
      if (await this.checks.handle(interaction)) { if (interaction.guild_id && interaction.channel_id) { await this.resources.refresh(interaction.guild_id, interaction.channel_id); await this.scenes.refresh(interaction.guild_id, interaction.channel_id); } return; }
      if (await this.buffs.handle(interaction)) { if (interaction.guild_id && interaction.channel_id) { await this.resources.refresh(interaction.guild_id, interaction.channel_id); await this.scenes.refresh(interaction.guild_id, interaction.channel_id); } return; }
      if (await this.dx3.handle(interaction)) return;
      if (await this.dx3Combat.handle(interaction)) { if (interaction.guild_id && interaction.channel_id) await this.dx3Session.refresh(interaction.guild_id, interaction.channel_id); return; }
      if (await this.dx3Session.handle(interaction)) { if (interaction.guild_id && interaction.channel_id) await this.dx3Combat.refresh(interaction.guild_id, interaction.channel_id); return; }
      if (await this.dnd.handle(interaction)) return;
      if (this.approvals && await this.approvals.handleComponent(interaction)) return;
      if (await this.features.handle(interaction)) { if (interaction.guild_id && interaction.channel_id) { await this.resources.refresh(interaction.guild_id, interaction.channel_id); await this.scenes.refresh(interaction.guild_id, interaction.channel_id); } return; }
      if (interaction.type !== 2 || !interaction.data?.name) return;
      const ccName = interaction.data.name === "cc" ? interaction.data.options?.[0]?.name : undefined;
      if (interaction.data.name === "pc") { await deferInteractionResponse(interaction, true); this.deferred.add(interaction); }
      if (ccName && ["check", "hp", "mp", "luck", "sc", "heal", "time", "buff", "hbuff", "combat", "chase"].includes(ccName)) {
        await deferInteractionResponse(interaction, ccName === "hbuff" || ccName === "buff" || ccName === "combat");
        this.deferred.add(interaction);
      }
      this.usage?.noteChannel(interaction.channel_id);
      if (interaction.guild_id && this.approvals && !await this.approvals.isGuildApproved(interaction.guild_id)) {
        await this.reply(interaction, "此伺服器尚未取得機器人擁有者許可。", true);
        return;
      }
      if (await this.usage?.check(interaction.channel_id)) return;
      switch (interaction.data.name) {
        case "r": await this.handleRoll(interaction, false); return;
        case "pc": await this.handlePc(interaction); return;
        case "sr": await this.handleRoll(interaction, true); return;
        case "table": await this.handleTable(interaction); return;
        case "cc": await this.handleCc(interaction); return;
        case "dx": await this.handleDx3(interaction); return;
        case "dd": await this.handleDd(interaction); return;
        case "help": await this.handleHelp(interaction); return;
        case "trpg": await this.handleTrpg(interaction); return;
        case "save": await this.handleSave(interaction); return;
        case "thread": await this.handleThread(interaction); return;
        case "privacy":
          await this.reply(interaction, [
            "**資料與隱私**",
            "- 不保存一般擲骰、暗骰、聊天內容、Help 查詢或操作紀錄。",
            "- 自訂骰表、團務狀態、玩家主動提交的 recap 與持有物，只保存在目前 Discord 伺服器自己的隱藏資料頻道。",
            "- 你主動以 `/cc login` 綁定的 Google 角卡網址與快取，只保存在你和 Bot 的 Discord 私訊附件；不放進 Bot 擁有者私訊。",
            "- `/dd login` 的 D&D 角卡網址、快取與 Discord 角色選擇也只保存在你和 Bot 的私訊附件；不會回寫 Google 試算表。",
            "- `/pc` 的角色呼叫詞、名字、選定頭像及角卡來源識別只保存在你和 Bot 的私訊附件。pc 後的文字只用來發言，不另外保存或建立發言紀錄。",
            "- 網站的 TRPG 五癮檔案會先存在瀏覽器本機；只有你按下「儲存至 Discord」後，才以 JSON 附件保存在你和 Bot 的私訊，並可自行刪除。",
            "- 不把伺服器資料集中傳回 Bot 擁有者、GitHub 或 Render 檔案系統。",
            "- 醒著時辨識整則訊息是否為文字骰式；不保存一般聊天、不掃描歷史，也不靠普通聊天延後休眠。",
            "- `/table import` 與 `/trpg note recap` 只在開啟的 5 分鐘視窗內擷取同一使用者、同一頻道的下一則訊息。",
            "- 團務結束會刪除 session 狀態，但 recap、持有物與玩家主動產生的備份會保留。",
          ].join("\n"), true);
          return;
        default: await this.reply(interaction, "不支援此指令。", true);
      }
    } catch (error) {
      console.error("指令執行失敗", error instanceof Error ? error.name : "UnknownError");
      try {
        await this.reply(interaction, `執行失敗：${userFacingError(error)}`, true);
      } catch {
        // Interaction 可能已被 defer；原始錯誤已以不含內容的型別記錄。
      }
    }
  }

  private async handleServers(interaction: Interaction): Promise<void> {
    if (!this.approvals?.isOwner(actorId(interaction))) {
      await this.reply(interaction, "只有骰塔擁有者可以查看伺服器清單。", true);
      return;
    }
    await this.runDeferred(interaction, true, true, async () => {
      const guilds = await listCurrentBotGuilds(this.token);
      if (guilds.length === 0) return "骰塔目前沒有加入任何伺服器。";
      guilds.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
      return [`**【骰塔已加入的伺服器｜${guilds.length} 個】**`, ...guilds.map(({ id, name }) =>
        `- ${escapeMarkdown(name.replace(/\s+/gu, " "))}（\`${id}\`）`)].join("\n");
    });
  }

  private async handleRoll(interaction: Interaction, secret: boolean): Promise<void> {
    const expression = option<string>(interaction, "expression");
    if (!expression) throw new Error("缺少 expression");
    const batch = rollExpression({
      expression,
      times: option<number>(interaction, "times") ?? 1,
      display: option<"compact" | "verbose">(interaction, "display") ?? "compact",
      comment: option<string>(interaction, "comment"),
    });
    await this.reply(interaction, `${secret ? "🔒 **暗骰**\n" : ""}${batch.text}`, secret);
  }

  private async handleCc(interaction: Interaction): Promise<void> {
    const sub = interaction.data?.options?.[0];
    if (!sub) throw new Error("缺少 cc 子指令");
    if (sub.name === "sc") { await this.handleSc(interaction, sub); return; }
    const context = guildContext(interaction);
    if (["status", "hp", "mp", "luck", "hbuff", "time", "heal", "combat", "chase", "npc"].includes(sub.name)) {
      const session = await this.trpg.getSession(context.guildId, context.channelId);
      if (session?.system === "dx3") throw new Error("目前團務是 DX3；請使用 /dx 指令");
    }
    switch (sub.name) {
      case "check": {
        const parsed = parseCheckInput(requiredNested<string>(sub, "target"), nestedOption<string>(sub, "modifier"));
        const note = nestedOption<string>(sub, "note")?.trim();
        const skill = nestedOption<string>(sub, "skill")?.trim() ?? parsed.skill;
        const bonus = nestedOption<number>(sub, "bonus") ?? 0;
        await this.performCheck(interaction, { ...parsed, skill, note }, bonus);
        return;
      }
      case "help": {
        await this.handleCocHelp(interaction, requiredNested<string>(sub, "term"));
        return;
      }
      case "status": {
        await this.resources.showStatus(interaction, nestedOption<string>(sub, "player"));
        return;
      }
      case "hp": {
        const action = requiredNested<"damage" | "heal">(sub, "action");
        const amount = requiredNested<number>(sub, "amount");
        const target = nestedOption<string>(sub, "player") ?? context.userId;
        const current = nestedOption<number>(sub, "current");
        const maximum = nestedOption<number>(sub, "max");
        const baseline = current === undefined || maximum === undefined ? undefined : { current, max: maximum };
        const text = action === "damage"
          ? await this.trpg.damageHp(context.guildId, context.channelId, context.userId, target, amount, baseline)
          : await this.trpg.healHp(context.guildId, context.channelId, context.userId, target, amount, baseline);
        const session = await this.trpg.getSession(context.guildId, context.channelId);
        const components = session ? this.resources.conComponents(context.guildId, context.channelId, session, target) : [];
        if (components.length) await this.replyWithComponents(interaction, text, components);
        else await this.reply(interaction, text, false);
        return;
      }
      case "mp": {
        const action = requiredNested<"spend" | "restore">(sub, "action");
        const amount = requiredNested<number>(sub, "amount");
        const target = nestedOption<string>(sub, "player") ?? context.userId;
        const current = nestedOption<number>(sub, "current");
        const maximum = nestedOption<number>(sub, "max");
        const hpCurrent = nestedOption<number>(sub, "hp_current");
        const hpMax = nestedOption<number>(sub, "hp_max");
        const baseline = current === undefined || maximum === undefined ? undefined : { current, max: maximum, hpCurrent, hpMax };
        const text = action === "spend"
          ? await this.trpg.spendMp(context.guildId, context.channelId, context.userId, target, amount, baseline)
          : await this.trpg.restoreMp(context.guildId, context.channelId, context.userId, target, amount, baseline);
        await this.reply(interaction, text, false);
        return;
      }
      case "luck": {
        const action = requiredNested<"spend" | "recover" | "avoid-death">(sub, "action");
        const target = nestedOption<string>(sub, "player") ?? context.userId;
        const current = nestedOption<number>(sub, "current");
        if (action === "avoid-death") {
          await this.reply(interaction, await this.trpg.avoidPulpDeath(context.guildId, context.channelId, context.userId, target), false);
        } else if (action === "spend") {
          const amount = nestedOption<number>(sub, "amount");
          if (amount === undefined) throw new Error("花費 Luck 時必須提供 amount");
          await this.reply(interaction, await this.trpg.spendLuck(context.guildId, context.channelId, context.userId, target, amount, current), false);
        } else {
          const session = await this.trpg.getSession(context.guildId, context.channelId);
          const savedLuck = session?.players.find((player) => player.userId === target)?.luckCurrent;
          const referenceLuck = savedLuck ?? current;
          if (referenceLuck === undefined) throw new Error("Luck 尚未建立；請在 current 提供目前 Luck");
          const check = rollNumber("1d100");
          const recovery = check > referenceLuck ? rollNumber("1d10") : undefined;
          await this.reply(interaction, await this.trpg.recoverLuck(context.guildId, context.channelId, context.userId, target, check, recovery, current), false);
        }
        return;
      }
      case "item": {
        await this.features.showItemModal(interaction, context.guildId, context.channelId, context.userId, requiredNested<string>(sub, "name"));
        return;
      }
      case "growth": {
        const mode = nestedOption<string>(sub, "mode");
        const value = nestedOption<number>(sub, "value");
        const name = nestedOption<string>(sub, "name");
        if (mode === "marked") {
          if (value !== undefined || name !== undefined) throw new Error("marked 模式不能同時提供 value 或 name");
          await this.features.processMarkedGrowth(interaction, context.guildId, context.channelId, context.userId);
          return;
        }
        if (value === undefined && name === undefined) {
          await this.features.startGrowthSheet(interaction, context.guildId, context.channelId, context.userId);
          return;
        }
        if (value === undefined || name === undefined) throw new Error("單項成長模式必須同時提供 value 與 name");
        if (["克蘇魯神話", "信用評級"].includes(name.normalize("NFKC").trim())) throw new Error(`${name} 不取得一般技能成長標記`);
        const check = rollNumber("1d100");
        const success = growthSucceeds(value, check);
        const lines = [`**${escapeMarkdown(name)} ${value}**`, `成長檢定：1D100 = ${padPercentile(check)}`];
        if (!success) lines.push(`${check} <= ${value} → 未成長`, `技能值維持 ${value}`);
        else {
          const increase = rollNumber("1d10");
          const next = value + increase;
          lines.push("成長成功", `成長值：1D10 = ${increase}`, `技能：${value} → ${next}`);
          if (value < 90 && next >= 90) {
            const sanDice = [rollNumber("1d6"), rollNumber("1d6")];
            const sanReward = sanDice[0]! + sanDice[1]!;
            lines.push("技能達到 90% 以上", `SAN 獎勵：2D6 = [${sanDice.join(", ")}] = ${sanReward}`);
            const applied = await this.trpg.addSanReward(context.guildId, context.channelId, context.userId, sanReward);
            lines.push(applied ? `SAN：${applied.oldValue} → ${applied.newValue}` : `目前 SAN 未知，狀態面板未自動建立；請記錄 SAN +${sanReward}。`);
          }
        }
        await this.reply(interaction, lines.join("\n"), false);
        return;
      }
      case "time": {
        const timeCommand = sub.options?.find((item) => item.type === 1);
        const unit = timeCommand?.name ?? requiredNested<"day" | "hour" | "minute">(sub, "unit");
        if (!["day", "hour", "minute"].includes(unit)) throw new Error("不支援此時間單位");
        const amount = timeCommand ? requiredNested<number>(timeCommand, "n") : requiredNested<number>(sub, "amount");
        const multiplier = unit === "day" ? 1_440 : unit === "hour" ? 60 : 1;
        const content = await this.trpg.advanceTime(context.guildId, context.channelId, context.userId, amount * multiplier);
        const session = await this.trpg.getSession(context.guildId, context.channelId);
        const components = session ? this.resources.recoveryComponents(context.guildId, context.channelId, context.channelId, session) : [];
        await this.replyWithComponents(interaction, content, components);
        return;
      }
      case "heal": {
        const healing = sub.options?.find((item) => item.type === 1);
        if (!healing || !["firstaid", "medicine", "recovery"].includes(healing.name)) throw new Error("缺少治療類型");
        let value = nestedOption<number>(healing, "value");
        if (value === undefined && healing.name !== "recovery") {
          const binding = await this.sheetBindings?.get(context.userId, sheetScope(interaction));
          if (binding) { try { value = resolveCocSheetValue(binding.character, healing.name === "firstaid" ? "急救" : "醫學").value; } catch { /* Ask only when absent from the card. */ } }
        }
        const current = nestedOption<number>(healing, "current");
        const max = nestedOption<number>(healing, "max");
        const target = nestedOption<string>(healing, "player") ?? context.userId;
        const session = await this.trpg.getSession(context.guildId, context.channelId);
        const player = session?.players.find((item) => item.userId === target);
        const pulp = player?.hpInjuryRules === undefined ? session && usesPulpCombat(session, target) : player.hpInjuryRules === "pulp";
        const hpCurrent = player?.hpCurrent ?? current, hpMax = player?.hpMax ?? max;
        const needsHp = hpCurrent === undefined || hpMax === undefined;
        const needsSkill = healing.name !== "recovery" || Boolean(!pulp && player?.hpMajorWound);
        const skill = value ?? (healing.name === "recovery" ? player?.conValue : undefined);
        if (needsHp || needsSkill && skill === undefined) {
          await this.resources.askHealing(interaction, target, healing.name as "firstaid" | "medicine" | "recovery", session,
            { skill, needsSkill, needsHp, current: hpCurrent, max: hpMax, late: nestedOption<boolean>(healing, "late") }); return;
        }
        await this.runDeferred(interaction, false, false, () => this.trpg.treatHp(
          context.guildId, context.channelId, context.userId, nestedOption<string>(healing, "player") ?? context.userId,
          healing.name as "firstaid" | "medicine" | "recovery", value,
          { late: nestedOption<boolean>(healing, "late"), baseline: hpCurrent === undefined || hpMax === undefined ? undefined : { current: hpCurrent, max: hpMax } },
        ));
        return;
      }
      case "buff":
      case "hbuff": {
        await this.buffs.open(interaction, sub.name === "hbuff");
        return;
      }
      case "opposed": {
        if (!sub.options?.length) { await this.opposed.open(interaction); return; }
        const aName = requiredNested<string>(sub, "a_name");
        const aValue = requiredNested<number>(sub, "a_value");
        const bName = requiredNested<string>(sub, "b_name");
        const bValue = requiredNested<number>(sub, "b_value");
        const a = runCocCheck(aValue);
        const b = runCocCheck(bValue);
        const winner = opposedWinner(a.level, aValue, b.level, bValue);
        await this.reply(interaction, [
          "**【一般對抗檢定】**",
          `${escapeMarkdown(aName)} ${aValue}｜1D100 = ${padPercentile(a.roll)}｜${a.level}`,
          `${escapeMarkdown(bName)} ${bValue}｜1D100 = ${padPercentile(b.roll)}｜${b.level}`,
          winner === 0 ? "結果：平手，交由具體規則／KP 裁定" : `結果：${winner === 1 ? escapeMarkdown(aName) : escapeMarkdown(bName)} 勝`,
        ].join("\n"), false);
        return;
      }
      case "create": await this.features.startCharacterSheet(
        interaction,
        context.userId,
        nestedOption<"compact" | "verbose">(sub, "display") ?? "verbose",
      ); return;
      case "trait": {
        const action = nestedOption<string>(sub, "action") ?? "panel";
        if (action === "panel" || action === "roll") await this.features.startTraitSheet(interaction, context.userId, action === "roll");
        else if (action === "list") await this.features.startTraitList(interaction, context.userId);
        else if (action === "search") await this.reply(interaction, this.features.formatTraitSearch(requiredNested<string>(sub, "name")), true);
        else throw new Error("不支援此特徵操作");
        return;
      }
      case "trait-roll": await this.features.startTraitSheet(interaction, context.userId, true); return;
      case "trait-list": await this.features.startTraitList(interaction, context.userId); return;
      case "trait-search": await this.reply(interaction, this.features.formatTraitSearch(requiredNested<string>(sub, "name")), true); return;
      case "login": {
        const url = requiredNested<string>(sub, "url");
        await this.runDeferred(interaction, true, true, () => this.withSheetMutation(context.userId, async () => {
          const binding = await this.requireSheetClient().load(url);
          await this.requireSheetStore().save(context.userId, binding, sheetScope(interaction));
          return this.registeredPcResult(context.userId, binding, "coc", interaction, this.formatSheetSummary(binding, "已登記並選用本頻道角卡") + "\n其他角卡仍保留，其他頻道不會切換；可用 /cc sheet 的「切換角色」選用。");
        }));
        return;
      }
      case "sheet": {
        if (!this.sheetPanel) throw new Error("角卡查詢服務尚未啟用");
        await this.sheetPanel.open(interaction, context.userId);
        return;
      }
      case "sheet-sync": {
        await this.runDeferred(interaction, true, true, () => this.withSheetMutation(context.userId, async () => {
          const previous = await this.requireSheetStore().get(context.userId, sheetScope(interaction));
          if (!previous) throw new Error("本頻道尚未選用角卡；請用 /cc sheet 選擇角色，尚未登記則先用 /cc login。");
          try {
            const binding = await this.requireSheetClient().load(previous.sourceUrl);
            await this.requireSheetStore().save(context.userId, binding);
            return this.registeredPcResult(context.userId, binding, "coc", interaction, this.formatSheetSummary(binding, "角卡同步完成"));
          } catch (error) {
            if (error instanceof CocSheetError && error.code === "permission") {
              await this.requireSheetStore().markAccessRevoked(context.userId, sheetScope(interaction), sheetCardId(previous));
            }
            throw error;
          }
        }));
        return;
      }
      case "logout": {
        await this.runDeferred(interaction, true, false, () => this.withSheetMutation(context.userId, async () => {
          const removed = await this.requireSheetStore().delete(context.userId, sheetScope(interaction));
          return removed ? "已移除此角色的綁定與快取，其他角色仍保留。使用此角色的頻道須重新選卡；Google 試算表沒有被修改。" : "本頻道尚未選用角色，請先用 /cc sheet 選擇要移除的角卡。";
        }));
        return;
      }
      case "combat": {
        const action = nestedOption<"start" | "next" | "end">(sub, "action") ?? "start";
        const rules = nestedOption<"coc" | "pulp">(sub, "rules");
        await this.scenes.open(interaction, "combat", action, rules);
        return;
      }
      case "chase": await this.scenes.open(interaction, "chase"); return;
      case "npc": await this.scenes.npc(interaction, requiredNested<string>(sub, "name")); return;
      default: throw new Error(`不支援 /cc ${sub.name}`);
    }
  }

  private async handleDx3(interaction: Interaction): Promise<void> {
    const sub = interaction.data?.options?.[0];
    if (!sub) throw new Error("缺少 dx 子指令");
    if (sub.name === "help") {
      await this.handleDx3Help(interaction, nestedOption<string>(sub, "term"));
      return;
    }
    if (sub.name === "status") { await this.dx3Session.showStatus(interaction); return; }
    if (sub.name === "combo" || sub.name === "lois" || sub.name === "backtrack") {
      await this.dx3Session.openPersonal(interaction, sub.name);
      return;
    }
    if (sub.name === "combat") {
      await this.dx3Combat.open(interaction, nestedOption<"start" | "next" | "end">(sub, "action") ?? "start");
      return;
    }
    if (sub.name === "damage") {
      const achieved = nestedOption<number>(sub, "achieved");
      if (achieved === undefined) throw new Error("缺少命中達成值");
      const attack = nestedOption<number>(sub, "attack") ?? 0;
      const result = rollDx3Damage(achieved, attack);
      const note = nestedOption<string>(sub, "note")?.trim();
      await this.reply(interaction, [
        `**【DX3 傷害${note ? `｜${escapeMarkdown(note).slice(0, 100)}` : ""}】**`,
        `傷害骰：floor(${achieved} ÷ 10) + 1 = ${result.dice}D10`,
        `骰值：${result.values.join("、")} → ${result.values.reduce((sum, value) => sum + value, 0)}`,
        `攻擊力：${attack >= 0 ? "+" : ""}${attack}`,
        `總傷害：${result.values.reduce((sum, value) => sum + value, 0)} ${attack >= 0 ? "+" : "−"} ${Math.abs(attack)} = **${result.total}**`,
      ].join("\n"), false);
      return;
    }
    if (sub.name !== "check") throw new Error(`不支援 /dx ${sub.name}`);
    const expression = nestedOption<string>(sub, "expression")?.trim();
    const baseline = expression ? parseDx3Expression(expression) : dx3Request();
    const target = nestedOption<number>(sub, "target");
    const request = dx3Request({
      dice: nestedOption<number>(sub, "dice") ?? baseline.dice,
      critical: nestedOption<number>(sub, "critical") ?? baseline.critical,
      modifier: nestedOption<number>(sub, "modifier") ?? baseline.modifier,
      ...(target !== undefined ? { target } : baseline.target === undefined ? {} : { target: baseline.target }),
    });
    await this.dx3.open(interaction, request, nestedOption<string>(sub, "note"));
  }

  private async handleDd(interaction: Interaction): Promise<void> {
    const sub = interaction.data?.options?.[0];
    if (!sub) throw new Error("缺少 dd 子指令");
    if (sub.name === "help") {
      await this.handleDdHelp(interaction, nestedOption<string>(sub, "term"));
      return;
    }
    const userId = actorId(interaction);
    if (sub.name === "login") {
      const url = requiredNested<string>(sub, "url");
      await this.runDeferred(interaction, true, true, () => this.withSheetMutation(`dnd:${userId}`, async () => {
        const binding = await this.requireDndSheetClient().load(url);
        await this.requireDndSheetStore().save(userId, binding, sheetScope(interaction));
        return this.registeredPcResult(userId, binding, "dnd", interaction, this.formatDndSheetSummary(binding, "已登記並選用本頻道 D&D 角卡") + "\n其他角卡仍保留；可用 /dd sheet 的「切換角色」選用。");
      }));
      return;
    }
    if (sub.name === "sheet") {
      if (!this.dndSheetPanel) throw new Error("D&D 角卡查詢服務尚未啟用");
      await this.dndSheetPanel.open(interaction, userId);
      return;
    }
    if (sub.name === "sheet-sync") {
      await this.runDeferred(interaction, true, true, () => this.withSheetMutation(`dnd:${userId}`, async () => {
        const previous = await this.requireDndSheetStore().get(userId, sheetScope(interaction));
        if (!previous) throw new Error("本頻道尚未選用 D&D 角卡；請用 /dd sheet 選擇角色，尚未登記則先用 /dd login。");
        try {
          const binding = await this.requireDndSheetClient().load(previous.sourceUrl);
          binding.selections = previous.selections;
          await this.requireDndSheetStore().save(userId, binding);
          return this.registeredPcResult(userId, binding, "dnd", interaction, this.formatDndSheetSummary(binding, "D&D 角卡同步完成"));
        } catch (error) {
          if (error instanceof DndSheetError && error.code === "permission") await this.requireDndSheetStore().markAccessRevoked(userId, sheetScope(interaction), sheetCardId(previous));
          throw error;
        }
      }));
      return;
    }
    if (sub.name === "logout") {
      await this.runDeferred(interaction, true, false, () => this.withSheetMutation(`dnd:${userId}`, async () => {
        const removed = await this.requireDndSheetStore().delete(userId, sheetScope(interaction));
        return removed ? "已移除此 D&D 角色的綁定、選擇與快取，其他角色仍保留；使用此角色的頻道須重新選卡。Google 試算表沒有被修改。" : "本頻道尚未選用 D&D 角色；請先用 /dd sheet 選擇角卡。";
      }));
      return;
    }
    if (sub.name === "growth") {
      if (!this.dndHelp) throw new Error("D&D 升級資料尚未載入");
      await deferInteractionResponse(interaction, true);
      const binding = await this.dndSheetBindings?.get(userId, sheetScope(interaction));
      await this.dnd.openGrowth(interaction, dndGrowthRequest({
        className: nestedOption<string>(sub, "class"), level: nestedOption<number>(sub, "level"),
        subclass: nestedOption<string>(sub, "subclass"), species: nestedOption<string>(sub, "species"), background: nestedOption<string>(sub, "background"),
        version: (nestedOption<string>(sub, "version") ?? "2014") as DndVersion,
      }, binding?.character), true);
      return;
    }
    if (sub.name === "build") {
      if (!this.dndHelp) throw new Error("D&D 角色資料尚未載入");
      const binding = await this.dndSheetBindings?.get(userId, sheetScope(interaction));
      await this.dnd.openCatalog(interaction, formatDndBuild(this.dndHelp, {
        className: nestedOption<string>(sub, "class"), level: nestedOption<number>(sub, "level"),
        subclass: nestedOption<string>(sub, "subclass"), species: nestedOption<string>(sub, "species"), background: nestedOption<string>(sub, "background"),
        version: (nestedOption<string>(sub, "version") ?? "2014") as DndVersion,
      }, binding?.character));
      return;
    }
    if (sub.name === "spell") {
      if (!this.dndHelp) throw new Error("D&D 法術資料尚未載入");
      await this.dnd.openCatalog(interaction, formatSpellCatalog(this.dndHelp, { term: nestedOption<string>(sub, "term"), className: nestedOption<string>(sub, "class"), level: nestedOption<number>(sub, "level"), category: nestedOption<string>(sub, "school"), version: (nestedOption<string>(sub, "version") ?? "2014") as DndVersion }));
      return;
    }
    if (sub.name === "feat") {
      if (!this.dndHelp) throw new Error("D&D 專長資料尚未載入");
      await this.dnd.openCatalog(interaction, formatFeatCatalog(this.dndHelp, { term: nestedOption<string>(sub, "term"), category: nestedOption<string>(sub, "category"), version: (nestedOption<string>(sub, "version") ?? "2014") as DndVersion }));
      return;
    }
    if (["class", "species", "background"].includes(sub.name)) {
      if (!this.dndHelp) throw new Error("D&D 角色選項資料尚未載入");
      const filter = { term: nestedOption<string>(sub, "term"), version: (nestedOption<string>(sub, "version") ?? "2014") as DndVersion };
      const root = sub.name === "class" ? "職業" : sub.name === "species" ? "生物/玩家種族" : "背景";
      const exact = findDndCatalogEntry(this.dndHelp, root, filter);
      if (exact) {
        const userId = actorId(interaction);
        const canViewDm = await this.trpg.canViewKpReference(interaction.guild_id, interaction.channel_id, userId);
        await replyInteractionData(interaction, {
          content: formatDndHelpSummary(exact), flags: 64,
          components: interaction.channel_id ? this.dnd.helpComponents(exact, userId, canViewDm) : [],
        });
        return;
      }
      const output = sub.name === "class" ? formatClassCatalog(this.dndHelp, filter)
        : sub.name === "species" ? formatSpeciesCatalog(this.dndHelp, filter)
        : formatBackgroundCatalog(this.dndHelp, filter);
      await this.dnd.openCatalog(interaction, output);
      return;
    }
    if (sub.name === "choose") {
      if (!this.dndHelp) throw new Error("D&D 選項資料尚未載入");
      const kind = requiredNested<"spell" | "feat" | "skill" | "feature" | "subclass">(sub, "kind");
      let name = requiredNested<string>(sub, "name").normalize("NFKC").trim();
      const action = nestedOption<"add" | "remove">(sub, "action") ?? "add";
      if (!name) throw new Error("選擇名稱不可空白");
      if (kind === "spell" || kind === "feat") {
        const result = this.dndHelp.search(name);
        if (result.type !== "entry" || result.entry.kind !== kind) throw new Error(`找不到完全相同的${kind === "spell" ? "法術" : "專長"}；請先用 /dd ${kind} 查詢正式名稱。`);
        name = result.entry.key;
      }
      await this.runDeferred(interaction, true, false, () => this.withSheetMutation(`dnd:${userId}`, async () => {
        const store = this.requireDndSheetStore();
        const binding = await store.get(userId);
        if (!binding) throw new Error("請先使用 /dd login 綁定 D&D 角卡，才能保存角色選擇。");
        const bucket = ({ spell: "spells", feat: "feats", skill: "skills", feature: "features", subclass: "subclasses" } as const)[kind];
        const current = new Set(binding.selections?.[bucket] ?? []);
        if (action === "add") current.add(name); else current.delete(name);
        binding.selections = { ...binding.selections, [bucket]: [...current].sort((a, b) => a.localeCompare(b, "zh-Hant")) };
        await store.save(userId, binding);
        const labels = { spells: "法術", feats: "專長", skills: "技能", features: "特性／Buff", subclasses: "職業分支" } as const;
        const lines = [`已${action === "add" ? "加入" : "移除"}${labels[bucket]}：${escapeMarkdown(name)}`, "", "**目前 Discord 角色選擇**"];
        for (const [key, label] of Object.entries(labels) as Array<[keyof typeof labels, string]>) {
          const values = binding.selections[key] ?? [];
          if (values.length) lines.push(`${label}：${values.map(escapeMarkdown).join("、")}`);
        }
        lines.push("這些選擇保存在你與 Bot 的私訊附件，不會回寫 Google Sheet。");
        return lines.join("\n").slice(0, 1_950);
      }));
      return;
    }
    const version = (nestedOption<string>(sub, "version") ?? "2014") as DndVersion;
    const mode = (nestedOption<string>(sub, "mode") ?? "normal") as DndMode;
    if (sub.name === "check") {
      const kind = (nestedOption<string>(sub, "kind") ?? "check") as DndCheckKind;
      await this.dnd.openCheck(interaction, dndCheckRequest({
        kind,
        mode,
        version,
        ability: nestedOption<number>(sub, "ability") ?? 0,
        proficiency: nestedOption<number>(sub, "proficiency") ?? 0,
        other: nestedOption<number>(sub, "other") ?? 0,
        dc: nestedOption<number>(sub, "dc"),
      }), nestedOption<string>(sub, "note"));
      return;
    }
    if (sub.name === "damage") {
      const request = dndDamageRequest({
        dice: requiredNested<string>(sub, "dice"),
        ability: nestedOption<number>(sub, "ability") ?? 0,
        magic: nestedOption<number>(sub, "magic") ?? 0,
        other: nestedOption<number>(sub, "other") ?? 0,
        critical: nestedOption<boolean>(sub, "critical") ?? false,
        version,
      });
      await this.reply(interaction, formatDndDamageResult(runDndDamage(request), nestedOption<string>(sub, "note")), false);
      return;
    }
    if (sub.name === "death") {
      await this.dnd.openDeath(interaction, dndDeathRequest({
        successes: nestedOption<number>(sub, "successes") ?? 0,
        failures: nestedOption<number>(sub, "failures") ?? 0,
        mode,
        version,
      }));
      return;
    }
    throw new Error(`不支援 /dd ${sub.name}`);
  }

  private async handleDdHelp(interaction: Interaction, term?: string): Promise<void> {
    if (isCommandOverview(term)) {
      await this.reply(interaction, DD_HELP_ROBOT, true);
      return;
    }
    if (!this.dndHelp) throw new Error("D&D 規則詞條尚未載入");
    const result = this.dndHelp.search(term);
    const broadCategory = resolveDndBroadCategory(this.dndHelp, term);
    if (broadCategory) {
      const userId = actorId(interaction);
      const content = formatDndCategory(this.dndHelp, broadCategory);
      await replyInteractionData(interaction, {
        content, flags: 64,
        components: interaction.channel_id ? this.dnd.helpTopicComponents(content, userId) : [],
      });
      return;
    }
    if (result.type === "home") {
      await this.reply(interaction, `**D&D 5e 規則查詢｜預設 2014，2024 並存**\n主要分類：${result.categories.join("、")}\n請使用 \`/dd help term:<詞條或分類>\` 繼續縮小範圍。`, true);
      return;
    }
    if (result.type === "category") {
      const userId = actorId(interaction);
      const content = formatDndCategory(this.dndHelp, result);
      await replyInteractionData(interaction, {
        content, flags: 64,
        components: interaction.channel_id ? this.dnd.helpTopicComponents(content, userId) : [],
      });
      return;
    }
    if (result.type === "candidates") {
      await this.reply(interaction, `沒有完全相同的詞條。你是不是想查：${result.candidates.join("、")}`, true);
      return;
    }
    if (result.type === "missing") {
      await this.reply(interaction, "找不到這個 D&D 詞條；骰塔不會自行生成不存在的規則。", true);
      return;
    }
    const userId = actorId(interaction);
    const canViewDm = await this.trpg.canViewKpReference(interaction.guild_id, interaction.channel_id, userId);
    await replyInteractionData(interaction, {
      content: formatDndHelpSummary(result.entry),
      flags: 64,
      components: interaction.channel_id ? this.dnd.helpComponents(result.entry, userId, canViewDm) : [],
    });
  }

  private async handleDx3Help(interaction: Interaction, term?: string): Promise<void> {
    if (isCommandOverview(term)) {
      await this.reply(interaction, DX3_HELP_ROBOT, true);
      return;
    }
    if (!this.dx3Help) throw new Error("DX3 規則詞條尚未載入");
    const result = this.dx3Help.search(term);
    if (result.type === "home") {
      await this.reply(interaction, `**DX3 規則查詢**\n主要分類：${result.categories.join("、")}\n請使用 \`/dx help term:<詞條或分類>\` 繼續縮小範圍。`, true);
      return;
    }
    if (result.type === "category") {
      const lines = [`**DX3｜${escapeMarkdown(result.label)}**`];
      if (result.categories.length) lines.push(`子分類：${result.categories.join("、")}`);
      if (result.entries.length) lines.push(`可查詞條：${result.entries.join("、")}`);
      lines.push("請直接搜尋更具體的詞條；一次只展開一條規則，避免刷頻。");
      await this.reply(interaction, lines.join("\n"), true);
      return;
    }
    if (result.type === "candidates") {
      await this.reply(interaction, `沒有完全相同的詞條。你是不是想查：${result.candidates.join("、")}`, true);
      return;
    }
    if (result.type === "missing") {
      await this.reply(interaction, "找不到這個 DX3 詞條；骰塔不會自行生成不存在的規則。", true);
      return;
    }
    const userId = actorId(interaction);
    await replyInteractionData(interaction, {
      content: formatHelpEntry(result.entry, false).slice(0, 1_950),
      flags: 64,
      components: interaction.channel_id ? this.dx3.helpComponents(result.entry, userId) : [],
    });
  }

  private async performCheck(interaction: Interaction, input: { target: string; skill?: string; modifier: number; note?: string }, bonus = 0, publish?: Publish, followups = true): Promise<void> {
    const user = actorId(interaction), scope = sheetScope(interaction);
    if (!/^\d+$/u.test(input.target)) {
      if (input.skill) throw new Error("依角卡名稱檢定時，只需輸入技能名稱和加減值。");
      const binding = await this.requireSheetBinding(user, scope);
      const resolved = resolveCocSheetValue(binding.character, input.target);
      await this.checks.check(interaction, resolved.value, bonus, input.note, resolved.name, resolved.kind, undefined, input.modifier, { id: sheetCardId(binding), name: binding.character.name }, publish, followups);
    } else {
      const value = Number(input.target);
      if (!Number.isSafeInteger(value) || value < 0 || value > 999) throw new Error("檢定數值必須是 0 到 999 的整數");
      const binding = await this.sheetBindings?.get(user, scope);
      await this.checks.check(interaction, value, bonus, input.note, undefined, undefined, input.skill, input.modifier, binding ? { id: sheetCardId(binding), name: binding.character.name } : undefined, publish, followups);
    }
  }

  async handleTextShortcut(message: ShortcutMessage): Promise<void> {
    const shortcut = parseCocShortcut(message.content);
    const pc = parsePcMessage(message.content);
    if (!shortcut && !pc) return;
    const now = Date.now();
    for (const [id, expires] of this.shortcutIds) if (expires <= now) this.shortcutIds.delete(id);
    if (this.shortcutIds.has(message.id)) return;
    this.shortcutIds.set(message.id, now + 15 * 60_000);
    if (this.shortcutIds.size > 4096) this.shortcutIds.delete(this.shortcutIds.keys().next().value!);
    if (this.approvals && !await this.approvals.isGuildApproved(message.guild_id)) return;
    if (!pc && !this.cloudHandlesGuild(message.guild_id) && this.textRollControl && !await this.textRollControl.isEnabled(message.guild_id, message.channel_id)) return;
    const interaction: Interaction = { id: message.id, token: "", type: 0, guild_id: message.guild_id, channel_id: message.channel_id, member: { user: message.author } };
    let replyId: string | undefined;
    const publish: Publish = async (content, components) => {
      const body = { content, components, allowed_mentions: { parse: [], replied_user: false } };
      if (!replyId) {
        const posted = await discordRequest<{ id: string }>(`/channels/${message.channel_id}/messages`, { token: this.token, method: "POST", body: { ...body,
          message_reference: { message_id: message.id, fail_if_not_exists: false }, nonce: message.id, enforce_nonce: true } });
        replyId = posted.id;
      }
      await editDiscordMessage(this.token, message.channel_id, replyId, body);
      return { id: replyId };
    };
    try {
      this.usage?.noteChannel(message.channel_id);
      if (pc) {
        const [profiles, cards] = await Promise.all([this.pcProfiles.list(message.author.id), this.ownedPcCards(message.author.id)]);
        const unregistered = cards.filter((card) => !profiles.some((p) => p.source?.system === card.source.system && p.source.cardId === card.source.cardId));
        const matched = matchPcMessage(message.content, [...profiles.map((p) => p.alias), ...unregistered.map((card) => defaultPcAlias(card.name, card.source.cardId))]);
        if (!matched) throw new Error("找不到你的角色名或呼叫詞；登記角卡後預設用角色名發言，/pc 可修改簡稱。");
        let profile = profiles.find((p) => p.alias === matched.alias);
        if (!profile) {
          const matchingCards = unregistered.filter((card) => defaultPcAlias(card.name, card.source.cardId) === matched.alias);
          if (matchingCards.length !== 1) throw new Error("有多張同名角卡，請從角卡選單的「角色呼叫詞／頭像」設定不同簡稱。");
          profile = await this.pcProfiles.ensureCard(message.author.id, matchingCards[0]!.name, matchingCards[0]!.source);
        }
        if (profile.source?.imageId) {
          const source = await this.loadPcSource(message.author.id, profile.source.system, sheetScope(interaction), profile.source.cardId, true);
          const image = source?.images.find((image) => image.id === profile.source?.imageId);
          if (!image) throw new Error("目前無法讀取選定的角卡頭像；原訊息保留。請 /cc sheet-sync 後，從 /pc 重新選頭像。");
          profile.avatarUrl = image.url;
        }
        await this.pcProxy.send(message, profile, matched.speech);
      } else if (shortcut!.kind === "check") await this.performCheck(interaction, shortcut! as Extract<CocShortcut, { kind: "check" }>, 0, publish);
      else { const sc = shortcut! as Extract<CocShortcut, { kind: "sc" }>; await this.withSheetMutation(message.author.id, () => this.performSc(interaction, sc.san, sc.loss, publish)); }
    } catch (error) { await publish(userFacingError(error), []); }
  }

  private async handleSc(interaction: Interaction, subcommand: CommandOption): Promise<void> {
    await this.withSheetMutation(actorId(interaction), () => this.performSc(interaction, nestedOption<number>(subcommand, "san"), requiredNested<string>(subcommand, "loss")));
  }

  private pcCardInfo(binding: { spreadsheetId: string; character: { name: string; images?: SheetImage[] } }, system: PcSource["system"]): PcSourceInfo {
    return { name: binding.character.name, images: binding.character.images ?? [], source: { system, cardId: sheetCardId(binding) } };
  }
  private async ownedPcCards(user: string): Promise<PcSourceInfo[]> {
    const [coc, dnd] = await Promise.all([this.sheetBindings?.list(user) ?? [], this.dndSheetBindings?.list(user) ?? []]);
    return [...coc.map(({ binding }) => this.pcCardInfo(binding, "coc")), ...dnd.map(({ binding }) => this.pcCardInfo(binding, "dnd"))];
  }
  private async registeredPcResult(user: string, binding: { spreadsheetId: string; character: { name: string; images?: SheetImage[] } }, system: PcSource["system"], interaction: Interaction, content: string) {
    const source = this.pcCardInfo(binding, system);
    try {
      const profile = await this.pcProfiles.ensureCard(user, source.name, source.source);
      content += `\n角色發言：pc ${profile.alias} 發言內容\n預設呼叫詞是角色名；可用 /pc 修改，無須再次新增角色。`;
    } catch { content += "\n角卡已保存；發言設定暫未完成，可從下方角卡設定入口繼續。"; }
    return { content, components: [this.pcManager.cardButton(user, interaction, source)] };
  }
  private async handlePc(interaction: Interaction): Promise<void> {
    const name = option<string>(interaction, "character"), alias = option<string>(interaction, "alias");
    if (name === undefined && alias === undefined) { await this.pcManager.open(interaction, true); return; }
    if (!name?.trim() || !alias?.trim()) throw new Error("請同時填角色名與新呼叫詞，例如 /pc 角色名:小雨 呼叫詞:rain。");
    const user = actorId(interaction);
    await this.runDeferred(interaction, true, false, () => this.withSheetMutation(`pc:${user}`, async () => {
      const normalized = (text: string) => text.normalize("NFKC").trim().toLowerCase();
      const [cards, profiles] = await Promise.all([this.ownedPcCards(user), this.pcProfiles.list(user)]);
      const matches = cards.filter((card) => normalized(card.name) === normalized(name));
      if (matches.length > 1) throw new Error("有多張同名角卡，請從該張角卡選單的「角色呼叫詞／頭像」修改，避免改錯角色。");
      let profile = matches.length === 1 ? await this.pcProfiles.ensureCard(user, matches[0]!.name, matches[0]!.source) : undefined;
      if (!profile) {
        const standalone = profiles.filter((p) => normalized(p.name) === normalized(name));
        if (standalone.length !== 1) throw new Error("找不到唯一的已登記角色；請確認角色名，或從角卡選單設定。");
        profile = standalone[0]!;
      }
      const next = { ...profile, alias: pcAlias(alias) };
      await this.pcProfiles.put(user, next, profile);
      return `已將「${escapeMarkdown(profile.name)}」的呼叫詞改為「${escapeMarkdown(next.alias)}」。\n發言：pc ${next.alias} 發言內容\n角卡、頭像與其他角色保持原設定。`;
    }));
  }

  private async loadPcSource(user: string, system: PcSource["system"], scope: string, id?: string, fresh = false): Promise<PcSourceInfo | undefined> {
    const store = system === "coc" ? this.sheetBindings : this.dndSheetBindings;
    if (!store) return;
    const binding = id ? (await store.list(user)).find((item) => item.id === id)?.binding : await store.get(user, scope);
    if (!binding) return;
    const cardId = sheetCardId(binding);
    let images = (binding.character as { images?: SheetImage[] }).images ?? [];
    if (fresh) {
      const reader = system === "coc" ? this.sheetClient : this.dndSheetClient;
      const key = `${user}:${system}:${cardId}:${binding.syncedAt}`, cached = this.pcImages.get(key);
      if (cached && cached.expires > Date.now()) images = cached.images;
      else if (binding.worksheetId && reader) {
        images = await reader.readImages(binding.spreadsheetId, binding.worksheetId);
        this.pcImages.set(key, { images, expires: Date.now() + 10 * 60_000 });
        if (this.pcImages.size > 300) this.pcImages.delete(this.pcImages.keys().next().value!);
      }
    }
    return { source: { system, cardId }, name: binding.character.name, images };
  }

  private async combatUtility(interaction: Interaction): Promise<boolean> {
    const custom = interaction.data?.custom_id;
    if (![3, 5].includes(interaction.type) || !custom?.startsWith("cocutility:")) return false;
    const { guildId, channelId, userId } = guildContext(interaction);
    const sceneId = custom.split(":")[2];
    const session = await this.trpg.getSession(guildId, channelId);
    if (!session?.combat?.active || session.combat.phase !== "running" || session.combat.id !== sceneId) throw new Error("戰鬥已變更，請使用最新面板。");
    if (session.kpUserId !== userId && !session.combat.actors?.some((item) => item.id === userId)) throw new Error("請先加入這場戰鬥。");
    if (interaction.type === 3) {
      const field = (id: string, label: string, placeholder: string, required = false) => ({ type: 18, label, component: { type: 4, custom_id: id, style: 1, required, placeholder, max_length: 100 } });
      await showInteractionModal(interaction, `cocutility:submit:${sceneId}`, "技能／治療（不會自動切回合）", [
        field("skill", "技能名稱（急救／醫學會處理治療）", "例如：催眠、急救、醫學", true),
        field("value", "技能值或加減值（留空讀目前角卡）", "例如：60、-20、+20"),
        field("target", "治療對象（留空為自己）", "填玩家的 @提及 或 ID；其他技能由 KP 裁定效果"),
      ]); return true;
    }
    await deferComponentUpdate(interaction); this.deferred.add(interaction);
    const values = new Map<string, string>();
    for (const row of interaction.data?.components ?? []) for (const field of row.component ? [row.component] : row.components ?? []) values.set(field.custom_id, field.value?.trim() ?? "");
    const skill = values.get("skill")?.normalize("NFKC").trim();
    if (!skill) { await sendInteractionFollowup(this.applicationId, interaction.token, "請填技能名稱。", true); return true; }
    const input = values.get("value") ?? "";
    let result = "";
    try {
      if (["急救", "醫學"].includes(skill)) {
        let value: number;
        if (/^\d+$/u.test(input)) value = Number(input);
        else {
          const binding = await this.requireSheetBinding(userId, sheetScope(interaction));
          value = resolveCocSheetValue(binding.character, skill).value + parseCocModifier(input);
        }
        if (!Number.isSafeInteger(value) || value < 0 || value > 999) throw new Error("技能值須為 0 到 999 的整數。");
        const text = values.get("target") ?? "";
        const target = !text || text === "自己" ? userId : /^<@!?(\d+)>$/u.exec(text)?.[1] ?? (/^\d+$/u.test(text) ? text : undefined);
        if (!target) throw new Error("治療對象請填 @提及 或玩家 ID。");
        result = await this.trpg.treatHp(guildId, channelId, userId, target, skill === "急救" ? "firstaid" : "medicine", value);
        result = `${skill}使用 ${value}｜對象 <@${target}>\n${result}`;
      } else {
        const parsed = /^\d+$/u.test(input) ? { target: input, skill, modifier: 0 } : parseCheckInput(`${skill}${input ? ` ${input}` : ""}`);
        await this.performCheck(interaction, parsed, 0, async (content) => { result = content; return { id: interaction.message?.id ?? "" }; }, false);
        result += "\n效果由 KP 裁定；不自動消耗攻擊次數或切回合。場次內技能可從 /cc growth 檢視。";
      }
    } catch (error) { await sendInteractionFollowup(this.applicationId, interaction.token, userFacingError(error), true); return true; }
    await this.trpg.mutateSession(guildId, channelId, (live) => {
      if (live.combat?.id !== sceneId || !live.combat.active) throw new Error("戰鬥已結束或變更。");
      live.combat.lastResult = result;
    });
    await this.scenes.refresh(guildId, channelId);
    return true;
  }

  private async sanState(interaction: Interaction) {
    const userId = actorId(interaction), scope = sheetScope(interaction);
    const binding = await this.sheetBindings?.get(userId, scope);
    const cardId = binding ? sheetCardId(binding) : undefined;
    const session = interaction.guild_id && interaction.channel_id ? await this.trpg.getSession(interaction.guild_id, interaction.channel_id) : undefined;
    const coc = session?.system === "coc" && session.playerUserIds.includes(userId) ? session : undefined;
    const player = coc?.players.find((item) => item.userId === userId);
    const matches = !player?.sanCharacterId || player.sanCharacterId === cardId;
    const tracked = matches ? player?.sanCurrent : undefined;
    const memo = cardId ? await this.sheetBindings!.getSan(userId, scope, cardId) : undefined;
    return { userId, scope, binding, cardId, coc: matches ? coc : undefined, tracked, memo, current: tracked ?? memo ?? binding?.character.summary?.san };
  }

  private async performSc(interaction: Interaction, manual: number | undefined, pair: string, publish?: Publish, confirmed?: SanConfirmation): Promise<void> {
    const [successLoss, failureLoss] = validateSanLossPair(pair);
    const { userId, scope, binding, cardId, coc, tracked, memo, current } = await this.sanState(interaction);
    const { guild_id: guild, channel_id: channel } = interaction;
    const output: Publish = publish ?? (async (content, components) => { await this.replyWithComponents(interaction, content, components); return { id: interaction.message?.id ?? "" }; });
    const san = manual ?? current;
    if (san === undefined) throw new Error("尚未取得目前理智。請先選用角卡，或輸入 sc 70 0/1d6；/cc sc 也可選填目前理智。");
    if (!Number.isSafeInteger(san) || san < 0 || san > 999) throw new Error("目前理智必須是 0 到 999 的整數。");
    if (confirmed && (confirmed.cardId !== cardId || confirmed.current !== current)) throw new Error("角色或目前理智已變更，請重新輸入；尚未擲骰。");
    if (manual !== undefined && current !== undefined && manual !== current && !confirmed) {
      for (const [id, item] of this.sanConfirmations) if (item.expires < Date.now()) this.sanConfirmations.delete(id);
      const id = randomUUID();
      this.sanConfirmations.set(id, { owner: userId, scope, san, loss: pair, current, cardId, publish, expires: Date.now() + 10 * 60_000 });
      await output(`目前紀錄的理智是 ${current}，你輸入 ${san}。是否以 ${san} 作為本次起始理智？確認前不擲骰。`, [{ type: 1, components: [
        { type: 2, style: 1, label: `確定使用 ${san}`, custom_id: `cocscconfirm:${id}` },
        { type: 2, style: 2, label: "取消", custom_id: `cocsccancel:${id}` },
      ] }]); return;
    }
    const result = runSanCheck(san, successLoss, failureLoss);
    const lines = [
      `**${escapeMarkdown(binding?.character.name ?? "理智檢定")}｜SAN ${san}**`,
      `SAN 檢定：1D100 = ${padPercentile(result.check.roll)} / 目前 SAN ${san} → ${result.check.level}`,
      result.usedMaximum
        ? `SAN 損失：大失敗 → 最大值 ${result.loss}`
        : `SAN 損失：${result.lossExpression}${result.lossRollText ? ` = ${result.lossRollText}` : ""} → ${result.loss}`,
      `SAN：${san} − ${result.loss} = ${result.remainingSan}`,
    ];
    if (confirmed) lines.push(`已確認以手填 ${san} 取代先前紀錄 ${current} 作為本次起始值。`);
    if (result.temporaryInsanityThreshold) lines.push("單次損失 5 點以上，已達臨時性瘋狂判定門檻；仍需進行 INT 檢定。");
    if (result.permanentInsanity) lines.push("SAN 已歸零：永久性瘋狂。");
    try {
      if (guild && channel && coc) {
        const notice = await this.trpg.applySanResult(guild, channel, userId, tracked ?? san, result.remainingSan, result.loss, coc.sessionId, binding ? { id: cardId!, name: binding.character.name } : undefined, true);
        if (notice) lines.push(notice);
      }
      if (cardId) {
        await this.sheetBindings!.setSan(userId, scope, cardId, memo, result.remainingSan);
        lines.push("已記住本頻道此角色的剩餘理智；Google 角卡保持唯讀。");
      }
    } catch { lines.push("本次擲骰已完成，但理智紀錄同時變更，未保證寫入。請核對目前狀態，勿重擲本次結果。"); }
    await output(lines.join("\n"), result.temporaryInsanityThreshold && channel
      ? this.features.sanSymptomComponents(userId, channel, coc ? guild : undefined, coc?.sessionId, coc?.scopeId) : []);
    if (guild && channel && coc) await this.resources.refresh(guild, channel).catch(() => console.warn("理智已結算，狀態面板暫未刷新"));
  }

  private async confirmSan(interaction: Interaction): Promise<boolean> {
    const custom = interaction.data?.custom_id;
    if (interaction.type !== 3 || !custom || !/^(?:cocscconfirm|cocsccancel):/u.test(custom)) return false;
    const id = custom.split(":")[1]!, saved = this.sanConfirmations.get(id);
    if (!saved || saved.expires < Date.now() || saved.owner !== actorId(interaction) || saved.scope !== sheetScope(interaction)) {
      await this.reply(interaction, "這不是你的理智確認，或已過期；請重新輸入。", true); return true;
    }
    this.sanConfirmations.delete(id);
    await deferComponentUpdate(interaction); this.deferred.add(interaction);
    if (custom.startsWith("cocsccancel:")) {
      if (saved.publish) await saved.publish("已取消，尚未擲骰。", []);
      else await this.replyWithComponents(interaction, "已取消，尚未擲骰。", []);
      return true;
    }
    await this.withSheetMutation(saved.owner, () => this.performSc(interaction, saved.san, saved.loss, saved.publish, saved));
    return true;
  }

  private async handleHelp(interaction: Interaction): Promise<void> {
    const topic = option<string>(interaction, "topic")?.trim().toLocaleLowerCase();
    if (!topic) {
      await this.reply(interaction, BOT_HELP_HOME, true);
      return;
    }
    if (topic === "robot") {
      await this.reply(interaction, BOT_HELP_ROBOT, true);
      return;
    }
    throw new Error("不支援這個 Help 主題");
  }

  private async handleCocHelp(interaction: Interaction, term: string): Promise<void> {
    if (isCommandOverview(term)) {
      await this.reply(interaction, COC_HELP_ROBOT, true);
      return;
    }
    const result = this.help.search(term);
    if (result.type === "home") {
      await this.reply(interaction, `**CoC 7版規則查詢**\n主要分類：${result.categories.join("、")}\n請使用 \`/cc help term:<詞條或分類>\` 繼續縮小範圍。`, true);
      return;
    }
    if (result.type === "category") {
      const lines = [`**CoC｜${escapeMarkdown(result.label)}**`];
      if (result.categories.length) lines.push(`子分類：${result.categories.join("、")}`);
      if (result.entries.length) lines.push(`可查詞條：${result.entries.join("、")}`);
      lines.push("請直接搜尋更具體的詞條；一次只展開一條規則，避免刷頻。");
      await this.reply(interaction, lines.join("\n"), true);
      return;
    }
    if (result.type === "candidates") {
      await this.reply(interaction, `沒有完全相同的詞條。你是不是想查：${result.candidates.join("、")}`, true);
      return;
    }
    if (result.type === "missing") {
      await this.reply(interaction, "找不到這個 CoC 詞條；骰塔不會自行生成不存在的規則。", true);
      return;
    }
    const userId = actorId(interaction);
    const canSeeKp = await this.trpg.canViewKpReference(interaction.guild_id, interaction.channel_id, userId);
    const includeKp = canSeeKp && !isDelayedStatBlock(result.entry);
    await replyInteractionData(interaction, {
      content: formatHelpEntry(result.entry, includeKp).slice(0, 1_950),
      flags: 64,
      components: interaction.channel_id ? this.features.helpComponents(result.entry, userId, interaction.channel_id, canSeeKp) : [],
    });
  }

  private async handleTrpg(interaction: Interaction): Promise<void> {
    const context = guildContext(interaction);
    const group = interaction.data?.options?.[0];
    const sub = group?.options?.[0];
    if (!group || !sub) throw new Error("缺少 trpg 子指令");
    if (group.name === "session" && sub.name === "start") {
      const players = parseUserIds(nestedOption<string>(sub, "players") ?? "");
      await deferInteractionResponse(interaction, false);
      this.deferred.add(interaction);
      const system = nestedOption<string>(sub, "system") === "dx3" ? "dx3" : "coc";
      const session = await this.trpg.startSession(context.guildId, context.channelId, context.userId, players, system);
      const panel = this.scenes.sessionSignupPanel(session);
      await this.replyWithComponents(interaction, panel.content, panel.components);
      const message = await discordRequest<{ id: string }>(`/webhooks/${this.applicationId}/${interaction.token}/messages/@original`);
      await this.trpg.mutateSession(context.guildId, context.channelId, (current) => {
        if (current.sessionId === session.sessionId) current.signupPanel = { channelId: context.channelId, messageId: message.id };
      });
      if (session.combat) await this.scenes.refresh(context.guildId, context.channelId);
      if (session.dx3?.combat) await this.dx3Combat.refresh(context.guildId, context.channelId, true);
      return;
    }
    if (group.name === "session" && sub.name === "end") {
      const session = await this.trpg.getSession(context.guildId, context.channelId);
      if (!session) throw new Error("目前此範圍沒有進行中的團務");
      if (session.combatOnly) throw new Error(`目前只有獨立戰鬥，請從 /${session.system === "dx3" ? "dx" : "cc"} combat 面板結束`);
      if (session.kpUserId !== context.userId) throw new Error("只有目前團務 KP 可以結束團務");
      const pending = await this.trpg.sessionPendingSummary(context.guildId, context.channelId);
      const deleting = session.system === "dx3"
        ? "會刪除：DX3 角色狀態、侵蝕率、Combo、Lois／Titus、Backtrack 狀態與 active 分流資料。"
        : "會刪除：session status、Combat／Chase、buff／hbuff、近期資源紀錄、本次成長標記與 active 分流狀態。";
      await replyInteractionData(interaction, {
        content: [
          "**【結束團務確認】**",
          ...(session.system === "coc" ? [`本場檢定紀錄：${pending.checks} 筆｜尚未處理的成長標記：${pending.marks} 筆`] : []),
          deleting,
          "會保留：recap 白板、玩家持有物、已由 /save 產生的備份附件。",
          "若要保留目前狀態快照，請先取消並使用 /save。",
        ].join("\n"),
        flags: 64,
        components: this.features.sessionEndComponents(context.guildId, context.channelId, context.userId),
      });
      return;
    }
    if (group.name === "note" && sub.name === "recap") {
      const replaced = this.features.startNoteCapture(context.guildId, context.channelId, context.userId);
      await this.reply(interaction, `${replaced ? "已取代你先前尚未完成的筆記擷取。\n" : ""}請在 5 分鐘內於此頻道貼上下一則多行筆記；輸入 cancel 可取消。收到內文後，骰塔會提供按鈕讓你補上標題與上次團務時間。`, true);
      return;
    }
    if (group.name === "note" && sub.name === "last") {
      await this.reply(interaction, await this.trpg.formatNotes(context.guildId, context.channelId), false);
      return;
    }
    throw new Error(`不支援 /trpg ${group.name} ${sub.name}`);
  }

  private async handleSave(interaction: Interaction): Promise<void> {
    const context = guildContext(interaction);
    this.requireManageGuild(interaction);
    const sourceChannelId = option<string>(interaction, "channel");
    if (!sourceChannelId) throw new Error("缺少來源頻道");
    const backup = await this.trpg.createBackup(context.guildId, sourceChannelId, sourceChannelId);
    await sendChannelAttachment(
      this.token,
      context.channelId,
      `已建立 <#${sourceChannelId}> 的 Bot 資料備份。\n來源：<#${sourceChannelId}>`,
      `trpg-bot-backup-${sourceChannelId}.json`,
      `${JSON.stringify(backup, null, 2)}\n`,
    );
    await this.reply(interaction, "備份已貼到目前頻道；來源資料沒有被修改或刪除。", true);
  }

  private async handleThread(interaction: Interaction): Promise<void> {
    const context = guildContext(interaction);
    const action = option<"create" | "here">(interaction, "action");
    const session = await this.trpg.getSession(context.guildId, context.channelId);
    if (!session || session.kpUserId !== context.userId) throw new Error("只有目前團務 KP 可以操作分流");
    if (action === "create") {
      const players = parseUserIds(option<string>(interaction, "players") ?? "");
      if (players.length === 0) throw new Error("建立分流時必須提供至少一名玩家");
      if (players.some((id) => !session.playerUserIds.includes(id))) throw new Error("分流玩家必須是目前團務已登記玩家");
      const title = (option<string>(interaction, "title") ?? "團務分流").slice(0, 100);
      const thread = await createPrivateThread(this.token, context.channelId, title);
      await this.trpg.createThreadSnapshot(context.guildId, context.channelId, thread.id, context.userId, players);
      for (const userId of players) await addThreadMember(this.token, thread.id, userId);
      await this.reply(interaction, `已建立分流 <#${thread.id}>，並複製指定玩家目前的 Bot 狀態與持有物；一般聊天與擲骰歷史沒有被複製。`, false);
      return;
    }
    const merged = await this.trpg.mergeSingleThread(context.guildId, context.channelId, context.userId);
    await this.reply(interaction, `分流資料已合併到目前 scope。\n更新：${merged.updated.map((id) => `<@${id}>`).join("、") || "—"}\n新增：${merged.added.map((id) => `<@${id}>`).join("、") || "—"}`, false);
  }

  private async handleTable(interaction: Interaction): Promise<void> {
    const { guildId, channelId, userId } = guildContext(interaction);
    const subcommand = interaction.data?.options?.[0];
    if (!subcommand) throw new Error("缺少 table 子指令");
    switch (subcommand.name) {
      case "import": {
        const name = requiredNested<string>(subcommand, "name");
        const replace = nestedOption<boolean>(subcommand, "replace") ?? false;
        this.sessions.create({ guildId, channelId, userId, name, replace });
        await this.reply(interaction, [`已開始匯入「${escapeMarkdown(name)}」。`, "請在 5 分鐘內於此頻道貼上一則多行訊息；輸入 cancel 可取消。", "```text", "@dice 1d100", "#1 效果 A", "#2-5 效果 B", "#6-100 效果 C", "```"].join("\n"), true);
        return;
      }
      case "roll": {
        const name = requiredNested<string>(subcommand, "name");
        const table = await this.tables.get(guildId, name);
        if (!table) throw new Error(`找不到骰表「${name}」`);
        const times = nestedOption<number>(subcommand, "times") ?? 1;
        const lines = [`**${escapeMarkdown(table.displayName)}**`];
        for (let index = 0; index < times; index += 1) {
          const value = rollExpression({ expression: table.diceExpression }).results[0]!.value;
          if (typeof value !== "number" || !Number.isInteger(value)) throw new Error("骰表骰式未產生整數");
          const entry = table.entries.find((candidate) => value >= candidate.start && value <= candidate.end);
          if (!entry) throw new Error(`骰表沒有涵蓋結果 ${value}`);
          const range = entry.start === entry.end ? `#${value}` : `#${value}（範圍 ${entry.start}-${entry.end}）`;
          lines.push(`${index + 1}# ${table.diceExpression} = ${value}`, range, sanitizeTableContent(entry.content));
        }
        await this.reply(interaction, lines.join("\n"), false);
        return;
      }
      case "list": {
        const tables = await this.tables.list(guildId);
        await this.reply(interaction, tables.length === 0 ? "此伺服器尚未建立骰表。" : ["此伺服器的骰表：", ...tables.map((table) => `- ${escapeMarkdown(table.displayName)}（${table.diceExpression}，${table.entries.length} 條）`)].join("\n"), true);
        return;
      }
      case "show": {
        const name = requiredNested<string>(subcommand, "name");
        const table = await this.tables.get(guildId, name);
        if (!table) throw new Error(`找不到骰表「${name}」`);
        await this.reply(interaction, renderTable(table), true);
        return;
      }
      case "delete": {
        const name = requiredNested<string>(subcommand, "name");
        if (!nestedOption<boolean>(subcommand, "confirm")) throw new Error("你尚未確認刪除；請將 confirm 設為 true");
        if (!await this.tables.delete(guildId, name)) throw new Error(`找不到骰表「${name}」`);
        await this.reply(interaction, `已刪除骰表「${escapeMarkdown(name)}」。`, true);
        return;
      }
      default: throw new Error(`不支援 /table ${subcommand.name}`);
    }
  }

  private async handleMessage(message: Message, onMessageActivity?: () => void): Promise<void> {
    if (!message?.guild_id || !message.channel_id) return;
    const key = textRollScope(message.guild_id, message.channel_id);
    const previous = this.textMessageQueues.get(key) ?? Promise.resolve();
    const operation = previous.catch(() => undefined).then(() => this.processMessage(message, onMessageActivity));
    this.textMessageQueues.set(key, operation);
    try { await operation; }
    finally { if (this.textMessageQueues.get(key) === operation) this.textMessageQueues.delete(key); }
  }

  private async processMessage(message: Message, onMessageActivity?: () => void): Promise<void> {
    if (!message?.author?.id || message.author.bot || message.webhook_id || !message.guild_id
      || !message.channel_id || !message.id || typeof message.content !== "string"
      || (message.type !== undefined && message.type !== 0 && message.type !== 19)) return;
    const session = this.sessions.get(message.guild_id, message.channel_id, message.author.id);
    const notePending = this.features.hasNoteCapture(message.guild_id, message.channel_id, message.author.id);
    // Unrelated chat never reaches approval REST checks, usage tracking, or the dice evaluator.
    const cloudOwnsRoll = this.cloudHandlesGuild(message.guild_id)
      || this.cloudTextRollScopes.has(textRollScope(message.guild_id, message.channel_id));
    const toggle = parseTextRollControl(message.content);
    const shortcut = parseCocShortcut(message.content);
    const pc = parsePcMessage(message.content);
    // Keep dice and text switches exclusively on the cloud route, even during an open capture.
    if (cloudOwnsRoll && (pc || shortcut || toggle !== undefined || !notePending && !session || parseTextRoll(message.content))) return;
    if (shortcut || pc) {
      if (!pc && this.textRollControl && !await this.textRollControl.isEnabled(message.guild_id, message.channel_id)) return;
      onMessageActivity?.();
      await this.handleTextShortcut({ id: message.id, guild_id: message.guild_id, channel_id: message.channel_id, content: message.content, author: { id: message.author.id }, type: 0 });
      return;
    }
    if (toggle !== undefined && this.textRollControl) {
      if (this.approvals && !await this.approvals.isGuildApproved(message.guild_id)) return;
      if (toggle.scope === "server" && !await canManageTextRollServer(this.token, message.guild_id, message.author.id)) {
        await replyToChannelMessage(this.token, message.channel_id, message.id, "只有伺服器擁有者或具備管理伺服器權限的人能切換伺服器文字骰開關。");
        return;
      }
      await this.textRollControl.setEnabled(message.guild_id, message.channel_id, toggle.enabled, toggle.scope);
      const effective = toggle.scope === "channel" && toggle.enabled ? await this.textRollControl.isEnabled(message.guild_id, message.channel_id) : toggle.enabled;
      await replyToChannelMessage(this.token, message.channel_id, message.id, textRollControlReply(toggle.enabled, toggle.scope, effective));
      return;
    }
    const roll = notePending || session ? undefined : parseTextRoll(message.content);
    if (!notePending && !session && !roll) return;
    if (this.approvals && !await this.approvals.isGuildApproved(message.guild_id)) return;
    if (notePending && await this.features.captureNoteMessage(message)) {
      this.usage?.noteChannel(message.channel_id);
      onMessageActivity?.();
      return;
    }
    if (roll) {
      if (this.textRollControl && !await this.textRollControl.isEnabled(message.guild_id, message.channel_id)) return;
      try {
        const result = formatTextRollReply(message.author.id, message.content, rollTextDice({ ...roll, comment: undefined }));
        this.usage?.noteChannel(message.channel_id);
        onMessageActivity?.();
        await replyToChannelMessage(this.token, message.channel_id, message.id, result);
      } catch (error) {
        if (error instanceof DiceEvaluationError) {
          await replyToChannelMessage(this.token, message.channel_id, message.id, `擲骰失敗：${error.message}`)
            .catch(() => console.warn("無法傳送文字擲骰錯誤回覆"));
        } else {
          console.warn("文字擲骰處理失敗", error instanceof Error ? error.name : "UnknownError");
        }
      }
      return;
    }
    if (!session) return;
    if (this.sessions.get(session.guildId, session.channelId, session.userId) !== session) return;
    this.usage?.noteChannel(message.channel_id);
    onMessageActivity?.();
    if (message.content.trim().toLocaleLowerCase() === "cancel") {
      this.sessions.cancel(session.guildId, session.channelId, session.userId);
      await sendChannelMessage(this.token, message.channel_id, `已取消匯入「${escapeMarkdown(session.name)}」。`);
      return;
    }
    try {
      const parsed = parseDiceTable(message.content, { commandName: session.name });
      const saved = await this.tables.save(session.guildId, session.userId, parsed, session.replace);
      this.sessions.cancel(session.guildId, session.channelId, session.userId);
      await sendChannelMessage(this.token, message.channel_id, [
        `${saved.replaced ? "已覆寫" : "已匯入"}「${escapeMarkdown(saved.table.displayName)}」`,
        `骰式：${saved.table.diceExpression}`,
        `範圍：${saved.table.minResult}-${saved.table.maxResult}`,
        `條目：${saved.table.entries.length}`,
        `覆蓋值：${saved.table.maxResult - saved.table.minResult + 1}/${saved.table.maxResult - saved.table.minResult + 1}`,
      ].join("\n"));
    } catch (error) {
      await sendChannelMessage(this.token, message.channel_id, `匯入失敗：${userFacingError(error)}\n資料尚未儲存；請修正後在 session 到期前重新貼上。`);
    }
  }

  private requireManageGuild(interaction: Interaction): void {
    const permissions = BigInt(interaction.member?.permissions ?? "0");
    if ((permissions & MANAGE_GUILD) === 0n) throw new Error("需要「管理伺服器」權限");
  }


  private requireSheetClient(): CocSheetClient {
    if (!this.sheetClient) throw new Error("角卡讀取服務尚未啟用");
    return this.sheetClient;
  }

  private requireDndSheetClient(): DndSheetClient {
    if (!this.dndSheetClient) throw new Error("D&D 角卡讀取服務尚未啟用");
    return this.dndSheetClient;
  }

  private requireDndSheetStore(): DndSheetBindingStore {
    if (!this.dndSheetBindings) throw new Error("D&D 角卡綁定服務尚未啟用");
    return this.dndSheetBindings;
  }

  private formatDndSheetSummary(binding: DndSheetBinding, heading: string): string {
    const c = binding.character;
    return [
      `**${heading}**`, `角色：${escapeMarkdown(c.name)}｜等級 ${c.level}`,
      `種族：${escapeMarkdown(c.species ?? "未填")}｜背景：${escapeMarkdown(c.background ?? "未填")}`,
      `職業：${c.classes.map((item) => `${escapeMarkdown(item.name)} ${item.level}`).join("／")}`,
      `可查詢欄位：${c.fields.length}`, `最後同步：${binding.syncedAt}`,
      "Google 試算表保持唯讀；Discord 角色選擇不會回寫來源角卡。",
    ].join("\n");
  }

  private requireSheetStore(): CocSheetBindingStore {
    if (!this.sheetBindings) throw new Error("角卡綁定服務尚未啟用");
    return this.sheetBindings;
  }

  private async requireSheetBinding(userId: string, scope?: string): Promise<CocSheetBinding> {
    const binding = await this.requireSheetStore().get(userId, scope);
    if (!binding) throw new Error("本頻道尚未選用角卡；請用 /cc sheet 選擇角色，尚未登記則先用 /cc login。");
    if (binding.accessRevokedAt) throw new Error("角卡來源已無法匿名讀取；請重新公開角卡後執行 /cc sheet-sync，或重新 /cc login");
    return binding;
  }

  private formatSheetSummary(binding: CocSheetBinding, heading: string): string {
    const resources = binding.character.summary;
    const resourceText = [
      resources.hp === undefined ? undefined : `HP ${resources.hp}`,
      resources.mp === undefined ? undefined : `MP ${resources.mp}`,
      resources.san === undefined ? undefined : `SAN ${resources.san}`,
      resources.luck === undefined ? undefined : `Luck ${resources.luck}`,
    ].filter(Boolean).join("｜");
    return [
      `**${heading}**`,
      `角色：${escapeMarkdown(binding.character.name)}`,
      `格式：${binding.character.template === "coc7_auto_v3" ? "COC7 自動角色卡 V3" : "冰涼小手版 CoC7 角卡"}`,
      `可查詢欄位：${binding.character.values.length}`,
      ...(resourceText ? [`摘要：${resourceText}`] : []),
      `最後同步：${binding.syncedAt}`,
      ...(binding.accessRevokedAt ? ["狀態：來源已無法匿名讀取；名稱檢定已停用，重新公開後請執行 /cc sheet-sync。"] : []),
    ].join("\n");
  }

  private async runDeferred(
    interaction: Interaction,
    ephemeral: boolean,
    heavy: boolean,
    operation: () => Promise<string | { content: string; components: unknown[] }>,
  ): Promise<void> {
    if (!this.deferred.has(interaction)) {
      await deferInteractionResponse(interaction, ephemeral);
      this.deferred.add(interaction);
    }
    try {
      const execute = () => operation();
      const content = heavy && this.heavyTasks ? await this.heavyTasks.run(execute) : await execute();
      if (typeof content === "string") await this.reply(interaction, content, ephemeral);
      else await this.replyWithComponents(interaction, content.content, content.components);
    } catch (error) {
      await editDeferredInteraction(this.applicationId, interaction.token, `執行失敗：${userFacingError(error)}`);
    }
  }

  private async withSheetMutation<T>(userId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.sheetMutationQueues.get(userId) ?? Promise.resolve();
    let result!: T;
    const next = previous.then(async () => { result = await operation(); }, async () => { result = await operation(); });
    const settled = next.catch(() => undefined);
    this.sheetMutationQueues.set(userId, settled);
    try {
      await next;
      return result;
    } finally {
      if (this.sheetMutationQueues.get(userId) === settled) this.sheetMutationQueues.delete(userId);
    }
  }

  private async reply(interaction: Interaction, content: string, ephemeral: boolean): Promise<void> {
    const chunks = splitDiscordMessage(content);
    if (this.deferred.has(interaction)) {
      await editDeferredInteraction(this.applicationId, interaction.token, chunks[0] ?? "");
      for (const chunk of chunks.slice(1)) await sendInteractionFollowup(this.applicationId, interaction.token, chunk, ephemeral);
    } else await replyInteraction(this.applicationId, interaction, chunks, ephemeral);
  }

  private async replyWithComponents(interaction: Interaction, content: string, components: unknown[]): Promise<void> {
    if (this.deferred.has(interaction)) await updateDeferredComponentMessage(this.applicationId, interaction, content, components);
    else await replyInteractionData(interaction, { content, components });
  }
}

function guildContext(interaction: Interaction): { guildId: string; channelId: string; userId: string } {
  const guildId = interaction.guild_id;
  const channelId = interaction.channel_id;
  const userId = actorId(interaction);
  if (!guildId || !channelId || !userId) throw new Error("此功能只能在 Discord 伺服器頻道中使用");
  return { guildId, channelId, userId };
}

function actorId(interaction: Interaction): string {
  const id = interaction.member?.user?.id ?? interaction.user?.id;
  if (!id) throw new Error("找不到 Discord 使用者");
  return id;
}

function option<T>(interaction: Interaction, name: string): T | undefined {
  return interaction.data?.options?.find((item) => item.name === name)?.value as T | undefined;
}

function nestedOption<T>(subcommand: CommandOption, name: string): T | undefined {
  return subcommand.options?.find((item) => item.name === name)?.value as T | undefined;
}

function requiredNested<T>(subcommand: CommandOption, name: string): T {
  const value = nestedOption<T>(subcommand, name);
  if (value === undefined || value === "") throw new Error(`缺少 ${name}`);
  return value;
}

function parseUserIds(value: string): string[] {
  return [...new Set([...value.matchAll(/(?:<@!?(\d+)>|\b(\d{15,22})\b)/gu)].map((match) => match[1] ?? match[2]!).filter(Boolean))];
}

function renderTable(table: StoredDiceTable): string {
  const previewLimit = 50;
  const lines = [`**${escapeMarkdown(table.displayName)}**`, `骰式：${table.diceExpression}`, `範圍：${table.minResult}-${table.maxResult}`, `條目：${table.entries.length}`];
  for (const entry of table.entries.slice(0, previewLimit)) {
    const label = entry.start === entry.end ? `#${entry.start}` : `#${entry.start}-${entry.end}`;
    lines.push(`${label} ${sanitizeTableContent(entry.content)}`);
  }
  if (table.entries.length > previewLimit) lines.push(`尚有 ${table.entries.length - previewLimit} 條未顯示，避免大量訊息洗版。`);
  return lines.join("\n");
}

function sanitizeTableContent(content: string): string {
  return content.replace(/@(everyone|here)/giu, "＠$1");
}

function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1");
}

function userFacingError(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 1_500) : "未知錯誤";
}

function rollNumber(expression: string): number {
  const value = rollExpression({ expression }).results[0]?.value;
  if (typeof value !== "number") throw new Error(`${expression} 未產生數字`);
  return value;
}

function padPercentile(value: number): string {
  return String(value).padStart(2, "0");
}

function opposedWinner(aLevel: string, aValue: number, bLevel: string, bValue: number): 0 | 1 | 2 {
  const rank = new Map([["大失敗", 0], ["失敗", 1], ["一般成功", 2], ["困難成功", 3], ["極難成功", 4], ["大成功", 5]]);
  const a = rank.get(aLevel) ?? 0;
  const b = rank.get(bLevel) ?? 0;
  if (a !== b) return a > b ? 1 : 2;
  if (aValue !== bValue) return aValue > bValue ? 1 : 2;
  return 0;
}
