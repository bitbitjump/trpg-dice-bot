import { randomUUID } from "node:crypto";
import { splitDiscordMessage } from "../engine.ts";
import { buffScheduleLabel } from "../coc/resources.ts";
import type { TrpgService } from "../trpg/service.ts";
import type { CocPlayerState, TrpgSession } from "../trpg/types.ts";
import type { FeatureInteraction } from "./feature-interactions.ts";
import { deferComponentUpdate, deferInteractionResponse, discordRequest, editDiscordMessage, replyInteraction, sendInteractionFollowup, showComponentWarning, showInteractionModal, updateDeferredComponentMessage } from "./rest.ts";

const PAGE_SIZE = 4;

type HealingForm = { skill?: number; needsSkill: boolean; needsHp: boolean; current?: number; max?: number; late?: boolean };

type ResourceAction = {
  guildId: string; scopeId: string; channelId: string; sessionId?: string;
  kind: "self" | "light" | "init" | "con" | "recovery" | "treatment" | "page";
  healKind?: "firstaid" | "medicine" | "recovery";
  healing?: HealingForm;
  con?: number;
  kpId?: string;
  targetId?: string; ownerId?: string; page?: number; expiresAt: number;
};

export class ResourceInteractions {
  private readonly token: string;
  private readonly applicationId: string;
  private readonly trpg: TrpgService;
  private readonly actions = new Map<string, ResourceAction>();
  private readonly lastPublished = new Map<string, string>();
  private readonly busy = new Set<string>();

  constructor(token: string, applicationId: string, trpg: TrpgService) {
    this.token = token; this.applicationId = applicationId; this.trpg = trpg;
  }

  async showStatus(interaction: FeatureInteraction, requestedUserId?: string): Promise<void> {
    const actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!actor || !interaction.guild_id || !interaction.channel_id) throw new Error("請在伺服器團務頻道使用");
    await deferInteractionResponse(interaction, Boolean(requestedUserId));
    try {
      const session = await this.trpg.getSession(interaction.guild_id, interaction.channel_id);
      if (!session) throw new Error("目前此範圍沒有進行中的團務");
      if (session.system !== "coc") throw new Error("目前團務是 DX3；請使用 /dx status");
      const context = { guildId: interaction.guild_id, scopeId: session.scopeId, channelId: interaction.channel_id, sessionId: session.sessionId };
      const content = requestedUserId
        ? await this.trpg.formatStatus(context.guildId, context.scopeId, requestedUserId, actor)
        : await this.statusPage(context.guildId, session, 0);
      const components = requestedUserId
        ? requestedUserId === actor ? this.personalComponents(context, actor, session) : []
        : this.publicComponents(context, session, 0);
      await this.respond(interaction, content, components, Boolean(requestedUserId));
      if (!requestedUserId) {
        const message = await discordRequest<{ id: string }>(`/webhooks/${this.applicationId}/${interaction.token}/messages/@original`);
        await this.trpg.mutateSession(context.guildId, context.scopeId, (current) => {
          if (current.sessionId !== session.sessionId) throw new Error("團務已變更");
          current.statusPanel = { channelId: context.channelId, messageId: message.id };
        });
        this.lastPublished.set(`${context.guildId}:${context.scopeId}`, `${message.id}:${content}`);
      }
    } catch (error) { await updateDeferredComponentMessage(this.applicationId, interaction, errorMessage(error), []); }
  }

  async refresh(guildId: string, scopeId: string): Promise<void> {
    const session = await this.trpg.getSession(guildId, scopeId);
    if (!session?.statusPanel || session.system !== "coc") return;
    const context = { guildId, scopeId, channelId: session.statusPanel.channelId, sessionId: session.sessionId };
    const content = await this.statusPage(guildId, session, 0);
    const signature = `${session.statusPanel.messageId}:${content}`;
    if (this.lastPublished.get(`${guildId}:${scopeId}`) === signature) return;
    await editDiscordMessage(this.token, context.channelId, session.statusPanel.messageId, {
      content, components: this.publicComponents(context, session, 0), allowed_mentions: { parse: [] },
    });
    this.lastPublished.set(`${guildId}:${scopeId}`, signature);
  }

  conComponents(guildId: string, channelId: string, session: TrpgSession, targetId: string): unknown[] {
    const player = session.players.find((item) => item.userId === targetId);
    if (!player || player.hpDead || !player.hpConPending && !player.hpDying) return [];
    const context = { guildId, scopeId: session.scopeId, channelId, sessionId: session.sessionId, kpId: session.kpUserId, con: player.conValue };
    return [{ type: 1, components: [{ type: 2, style: 4, label: player.hpDying ? "瀕死 CON 檢定" : "CON 檢定", custom_id: this.id({ ...context, kind: "con", targetId }) }] }];
  }

  async askHealing(interaction: FeatureInteraction, target: string, kind: "firstaid" | "medicine" | "recovery", session: TrpgSession | undefined, healing: HealingForm): Promise<void> {
    const actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!session || !actor || !interaction.guild_id || !interaction.channel_id || !session.playerUserIds.includes(target) || actor !== target && actor !== session.kpUserId) throw new Error("請在自己的團務操作，或由 KP 指定玩家");
    const id = this.id({ guildId: interaction.guild_id, scopeId: session.scopeId, channelId: interaction.channel_id, sessionId: session.sessionId,
      kind: "treatment", healKind: kind, targetId: target, ownerId: actor, healing });
    await updateDeferredComponentMessage(this.applicationId, interaction, "請補齊本次治療所需的數值。已登記的 HP 會直接沿用。", [{ type: 1, components: [{ type: 2, style: 2, label: "補齊治療資料", custom_id: id }] }]);
  }

  recoveryComponents(guildId: string, scopeId: string, channelId: string, session: TrpgSession): unknown[] {
    if (!session.players.some((player) => (player.pendingRecoveryDays ?? 0) > 0 || (player.pendingRecoveryWeeks ?? 0) > 0)) return [];
    return [{ type: 1, components: [{ type: 2, style: 3, label: "套用自己的自然恢復／週檢", custom_id: this.id({ guildId, scopeId, channelId, sessionId: session.sessionId, kind: "recovery" }) }] }];
  }

  async handle(interaction: FeatureInteraction): Promise<boolean> {
    const customId = interaction.data?.custom_id;
    if ((interaction.type !== 3 && interaction.type !== 5) || !customId?.startsWith("cocresource:")) return false;
    const id = customId.slice("cocresource:".length);
    const action = this.actions.get(id);
    const actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!action || action.expiresAt < Date.now() || !actor || action.guildId !== interaction.guild_id
      || action.channelId !== interaction.channel_id || action.ownerId && action.ownerId !== actor
      || action.kind === "con" && actor !== action.targetId && actor !== action.kpId) {
      await replyInteraction(this.applicationId, interaction, ["這個操作已失效或不是你的面板，請重新執行指令。"], true);
      return true;
    }
    if (interaction.type === 3 && (action.kind === "light" || action.kind === "init" || action.kind === "con" || action.kind === "treatment")) {
      const healing = action.healing;
      // Modal 必須直接回覆此 interaction，不能先 defer 再開。
      await showInteractionModal(interaction, customId, action.kind === "light" ? "補充團務輕量資料" : action.kind === "init" ? "初始化未知資源（已知項目留空）" : action.kind === "treatment" ? "確認治療數值" : "CON 檢定", action.kind === "treatment" ? [
        ...(healing?.needsSkill && healing.skill === undefined ? [field("value", action.healKind === "recovery" ? "角色體質（CON）" : "施治者的急救／醫學技能值", true)] : []),
        ...(healing?.needsHp && healing.current === undefined ? [field("current", "目前 HP", true)] : []),
        ...(healing?.needsHp && healing.max === undefined ? [field("max", "最大 HP（角卡）", true)] : []),
      ] : action.kind === "init" ? [
        field("hp", "HP 目前/最大（例如 10/12）"), field("mp", "MP 目前/最大（例如 8/10）"), field("san", "目前 SAN"), field("luck", "目前 Luck"), field("day", "今日開始時 SAN（知道才填）"),
      ] : action.kind === "light" ? [
        field("dex", "DEX（可留空）"), field("mov", "MOV（可留空）"), field("build", "體格（STR＋SIZ 查表）"), field("db", "傷害加值（STR＋SIZ 查表）"), field("pow", "POW（可留空）"),
      ] : [field("con", "角色體質（CON）", true, action.con)]);
      return true;
    }
    const privateReply = action.kind !== "page";
    const editsPersonal = Boolean(interaction.message) && ["light", "init"].includes(action.kind);
    if (editsPersonal || interaction.type === 3 && action.kind === "page") await deferComponentUpdate(interaction);
    else await deferInteractionResponse(interaction, privateReply);
    if (!this.actions.has(id) || this.busy.has(id)) { await sendInteractionFollowup(this.applicationId, interaction.token, "此操作正在處理或已完成，請使用最新面板。", true); return true; }
    this.busy.add(id);
    try {
      const session = await this.trpg.getSession(action.guildId, action.scopeId);
      if (!session || session.sessionId !== action.sessionId) throw new Error("團務已結束或變更，請重新開啟面板");
      const target = action.targetId ?? actor;
      if (action.kind !== "page" && !session.playerUserIds.includes(target)) throw new Error("指定玩家不在目前團務中");
      if (action.kind !== "page" && target !== actor && actor !== session.kpUserId) throw new Error("只能操作自己，或由 KP 操作目前團務玩家");
      let content: string;
      let components: unknown[] = [];
      if (action.kind === "page") {
        content = await this.statusPage(action.guildId, session, action.page ?? 0);
        components = this.publicComponents(action, session, action.page ?? 0);
      } else if (action.kind === "self") {
        content = await this.trpg.formatStatus(action.guildId, action.scopeId, actor, actor);
        components = this.personalComponents(action, actor, session);
      } else if (action.kind === "light") {
        const values: Partial<CocPlayerState> = {};
        for (const [input, key] of [["dex", "dexValue"], ["mov", "movValue"], ["build", "buildValue"], ["pow", "powValue"]] as const) {
          const raw = modalValue(interaction, input)?.trim();
          if (raw) { if (!/^-?\d+$/u.test(raw)) throw new Error("數值欄位只能輸入整數"); values[key] = Number(raw); }
        }
        const db = modalValue(interaction, "db")?.trim();
        if (db) values.damageBonus = db;
        await this.trpg.setLightValues(action.guildId, action.scopeId, actor, target, values);
        this.actions.delete(id);
        content = "已保存你明確提供的團務數值。Google 角卡與車卡骰組不會被修改。";
        await this.refresh(action.guildId, action.scopeId);
      } else if (action.kind === "init") {
        const values: Partial<CocPlayerState> = {};
        for (const [input, current, maximum] of [["hp", "hpCurrent", "hpMax"], ["mp", "mpCurrent", "mpMax"]] as const) {
          const raw = modalValue(interaction, input)?.trim(); if (!raw) continue;
          if (!/^\d+\s*\/\s*\d+$/u.test(raw)) throw new Error("HP／MP 格式是目前/最大");
          const pair = raw.split("/").map(Number); values[current] = pair[0]; values[maximum] = pair[1];
        }
        for (const [input, key] of [["san", "sanCurrent"], ["luck", "luckCurrent"], ["day", "dayStartSan"]] as const) {
          const raw = modalValue(interaction, input)?.trim(); if (!raw) continue;
          if (!/^\d+$/u.test(raw)) throw new Error("資源需為非負整數"); values[key] = Number(raw);
        }
        await this.trpg.initializeResources(action.guildId, action.scopeId, actor, target, values);
        this.actions.delete(id); content = "已初始化你明確填寫的未知資源；角卡來源不會被修改。"; await this.refresh(action.guildId, action.scopeId);
      } else if (action.kind === "treatment") {
        const input = (name: string, required = false) => {
          const raw = modalValue(interaction, name)?.trim(); if (!raw && !required) return undefined;
          if (!raw || !/^\d+$/u.test(raw)) throw new Error("數值欄位需填非負整數"); return Number(raw);
        };
        const healing = action.healing!;
        const current = healing.current ?? input("current"), max = healing.max ?? input("max");
        if (healing.needsHp && (current === undefined || max === undefined)) throw new Error("HP 初始化需同時填目前與最大值");
        const skill = healing.skill ?? (healing.needsSkill ? input("value", true) : undefined);
        content = await this.trpg.treatHp(action.guildId, action.scopeId, actor, target, action.healKind!, skill,
          { late: healing.late, baseline: current === undefined || max === undefined ? undefined : { current, max } });
        this.actions.delete(id); await this.refresh(action.guildId, action.scopeId);
      } else if (action.kind === "con") {
        const raw = modalValue(interaction, "con")?.trim();
        if (!raw || !/^\d+$/u.test(raw)) throw new Error("CON 必須是非負整數");
        content = await this.trpg.hpConCheck(action.guildId, action.scopeId, actor, target, Number(raw));
        this.actions.delete(id);
        await this.refresh(action.guildId, action.scopeId);
      } else {
        const player = session.players.find((item) => item.userId === target)!;
        content = await this.trpg.treatHp(action.guildId, action.scopeId, actor, target, "recovery", player.conValue);
        this.actions.delete(id);
        await this.refresh(action.guildId, action.scopeId);
      }
      if (editsPersonal) {
        const live = await this.trpg.getSession(action.guildId, action.scopeId);
        if (!live || live.sessionId !== action.sessionId) throw new Error("團務已變更");
        const status = await this.trpg.formatStatus(action.guildId, action.scopeId, target, actor);
        const firstPage = splitDiscordMessage(status, 1850)[0] ?? status;
        await updateDeferredComponentMessage(this.applicationId, interaction, `${firstPage}\n\n${content}`, this.personalComponents(action, target, live));
      } else await this.respond(interaction, content, components, privateReply);
      if (action.kind === "con" || action.kind === "recovery" || action.kind === "treatment") {
        await discordRequest(`/webhooks/${this.applicationId}/${interaction.token}`, { method: "POST", body: { content: `<@${target}>\n${content}`, allowed_mentions: { parse: [] } } });
      }
    } catch (error) {
      if (editsPersonal) await showComponentWarning(this.applicationId, interaction, errorMessage(error));
      else await updateDeferredComponentMessage(this.applicationId, interaction, errorMessage(error), []);
    }
    finally { this.busy.delete(id); }
    return true;
  }

  private personalComponents(context: Omit<ResourceAction, "kind" | "expiresAt">, userId: string, session: TrpgSession): unknown[] {
    return [{ type: 1, components: [{ type: 2, style: 2, label: "初始化未知資源", custom_id: this.id({ ...context, kind: "init", ownerId: userId, targetId: userId }) }, { type: 2, style: 2, label: "補充 DEX／MOV／Build／DB／POW", custom_id: this.id({ ...context, kind: "light", ownerId: userId, targetId: userId }) }] },
      ...this.conComponents(context.guildId, context.channelId, session, userId),
      ...this.recoveryComponents(context.guildId, context.scopeId, context.channelId, session),
    ];
  }

  private publicComponents(context: Omit<ResourceAction, "kind" | "expiresAt">, session: TrpgSession, page: number): unknown[] {
    const buttons = [{ type: 2, style: 2, label: "查看自己的詳細狀態", custom_id: this.id({ ...context, kind: "self" }) }];
    if (page > 0) buttons.push({ type: 2, style: 2, label: "上一頁", custom_id: this.id({ ...context, kind: "page", page: page - 1 }) });
    if ((page + 1) * PAGE_SIZE < session.playerUserIds.length) buttons.push({ type: 2, style: 2, label: "下一頁", custom_id: this.id({ ...context, kind: "page", page: page + 1 }) });
    return [{ type: 1, components: buttons }];
  }

  private async statusPage(guildId: string, session: TrpgSession, page: number): Promise<string> {
    if (!session.playerUserIds.length) return "目前團務尚未登記玩家";
    const pages = Math.ceil(session.playerUserIds.length / PAGE_SIZE);
    page = Math.max(0, Math.min(page, pages - 1));
    const ids = session.playerUserIds.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    const lines = [`**【調查員狀態｜第 ${page + 1}/${pages} 頁】**`];
    for (const userId of ids) {
      const player = session.players.find((item) => item.userId === userId)!;
      lines.push("", `<@${userId}>`, `HP ${player.hpCurrent ?? "—"}/${player.hpMax ?? "—"}${player.hpDead ? "【死亡】" : player.hpDying ? "【瀕死、昏迷】" : player.hpMajorWound ? "【重傷】" : player.hpUnconscious ? "【昏迷】" : ""}｜MP ${player.mpCurrent ?? "—"}/${player.mpMax ?? "—"}｜SAN ${player.sanCurrent ?? "—"}｜Luck ${player.luckCurrent ?? "—"}`);
      if ((player.insanityRoundsRemaining ?? 0) > 0 || (player.insanityMinutesRemaining ?? 0) > 0) lines.push(`瘋狂發作剩 ${player.insanityRoundsRemaining ?? 0} 輪｜臨時性瘋狂剩 ${player.insanityMinutesRemaining ?? 0} 遊戲分鐘`);
      for (const buff of (player.buffs ?? []).filter((item) => !item.hidden).slice(0, 2)) lines.push(`效果：${safe(buff.note || "未命名").slice(0, 70)}｜${safe(buff.expression).slice(0, 40)}｜${buffScheduleLabel(buff.everyRounds)}`);
      const extraBuffs = (player.buffs ?? []).filter((item) => !item.hidden).length - 2;
      if (extraBuffs > 0) lines.push(`另有 ${extraBuffs} 項效果，可指定玩家查看詳細狀態。`);
    }
    return lines.join("\n");
  }

  private async respond(interaction: FeatureInteraction, content: string, components: unknown[], ephemeral: boolean): Promise<void> {
    const chunks = splitDiscordMessage(content);
    await updateDeferredComponentMessage(this.applicationId, interaction, chunks[0] ?? "", components);
    for (const chunk of chunks.slice(1)) await sendInteractionFollowup(this.applicationId, interaction.token, chunk, ephemeral);
  }

  private id(action: Omit<ResourceAction, "expiresAt">): string {
    for (const [id, current] of this.actions) if (current.expiresAt < Date.now()) this.actions.delete(id);
    const id = randomUUID(); this.actions.set(id, { ...action, expiresAt: Date.now() + 20 * 60_000 });
    return `cocresource:${id}`;
  }
}

function field(custom_id: string, label: string, required = false, preset?: number) { return { type: 1, components: [{ type: 4, custom_id, label, style: 1, required, max_length: 100, ...(preset === undefined ? {} : { value: String(preset) }) }] }; }
function safe(text: string): string { return text.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
function modalValue(interaction: FeatureInteraction, id: string): string | undefined {
  for (const row of interaction.data?.components ?? []) for (const item of row.components ?? []) if (item.custom_id === id) return item.value;
}
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : "操作失敗，請重新開啟面板。"; }
