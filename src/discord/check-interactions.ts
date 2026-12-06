import { randomUUID } from "node:crypto";
import { runCocPercentileCheck } from "../coc/checks.ts";
import { adjustedCocTarget, formatCocTarget, canMarkGrowth } from "../coc/check-rules.js";
import type { TrpgService } from "../trpg/service.ts";
import type { FeatureInteraction } from "./feature-interactions.ts";
import { deferInteractionResponse, discordRequest, editDiscordMessage, replyInteraction, showInteractionModal, updateDeferredComponentMessage } from "./rest.ts";

type Action = { kind: "luck" | "choose" | "confirm" | "growth" | "growth-submit"; guild: string; scope: string; channel: string; owner: string; session?: string; event: string; content: string; message: string; difficulty?: "regular" | "hard" | "extreme"; expires: number };
export class CheckInteractions {
  private readonly token: string; private readonly applicationId: string; private readonly trpg: TrpgService;
  private readonly actions = new Map<string, Action>();
  private readonly busy = new Set<string>();
  constructor(token: string, applicationId: string, trpg: TrpgService) { this.token = token; this.applicationId = applicationId; this.trpg = trpg; }

  // Caller has deferred before reading a sheet or the guild data attachment.
  async check(interaction: FeatureInteraction, target: number, bonus: number, note?: string, sourceName?: string, sourceKind?: "attribute" | "skill", manualSkill?: string, modifier = 0, character?: { id: string; name: string }, publish?: (content: string, components: unknown[]) => Promise<{ id: string }>, followups = true): Promise<void> {
    const actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!actor || !interaction.guild_id || !interaction.channel_id) throw new Error("請在伺服器使用");
    const baseValue = target;
    target = adjustedCocTarget(baseValue, modifier);
    const { result, text } = runCocPercentileCheck(target, bonus);
    const event = randomUUID();
    const skill = sourceKind === "skill" ? sourceName : manualSkill?.normalize("NFKC").trim() || undefined;
    const attributeName = sourceKind === "attribute" ? sourceName : undefined;
    const eligible = canMarkGrowth({ level: result.level, attributeName, skillName: skill, bonus });
    const recorded = await this.trpg.recordCocCheck(interaction.guild_id, interaction.channel_id, { userId: actor, targetValue: target, baseValue, modifier, roll: result.roll, level: result.level, ...(bonus ? { bonus } : {}), ...(character ? { characterId: character.id, characterName: character.name } : {}), source: sourceName ? "sheet" : "manual", skillName: skill, attributeName, note, growthEligible: Boolean(skill) && eligible }, event);
    const label = sourceName ?? skill;
    const dice = bonus ? text : `1D100 = ${String(result.roll).padStart(2, "0")}`;
    const content = [`**${character ? safe(character.name).slice(0, 160) : "手動檢定"}｜${safe(label ?? note ?? "檢定")} ${formatCocTarget(baseValue, modifier)}**`, ...(label && note ? [`備註：${safe(note)}`] : []), dice, `**${result.level}**`, `一般：${result.regular}｜困難（÷2）：${result.hard}｜極難（÷5）：${result.extreme}`, ...(!recorded ? ["本次未寫入 CoC 場次紀錄。"] : [])].join("\n");
    const published = publish ? await publish(content, []) : undefined;
    if (!publish) await updateDeferredComponentMessage(this.applicationId, interaction, content, []);
    if (!recorded || !followups) return;
    const session = await this.trpg.getSession(interaction.guild_id, interaction.channel_id);
    const message = published ?? await discordRequest<{ id: string }>(`/webhooks/${this.applicationId}/${interaction.token}/messages/@original`);
    const action = { guild: interaction.guild_id, scope: session!.scopeId, channel: interaction.channel_id, owner: actor, session: session!.sessionId, event, content, message: message.id };
    const buttons = [];
    if (result.level === "失敗" && target > 0 && !/^(?:Luck|幸運)$/iu.test(sourceName ?? note ?? "")) buttons.push({ type: 2, style: 2, label: "花費 Luck", custom_id: this.id({ ...action, kind: "luck" }) });
    if (eligible) buttons.push({ type: 2, style: 3, label: skill ? "標記技能成長" : "補上技能名稱", custom_id: this.id({ ...action, kind: skill ? "growth-submit" : "growth" }) });
    if (buttons.length) {
      const components = [{ type: 1, components: buttons }];
      if (publish) await publish(content, components);
      else await updateDeferredComponentMessage(this.applicationId, interaction, content, components);
    }
  }

  async handle(interaction: FeatureInteraction): Promise<boolean> {
    const custom = interaction.data?.custom_id;
    if (![3, 5].includes(interaction.type) || !custom?.startsWith("coccheck:")) return false;
    const action = this.actions.get(custom.slice(9)), actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!action || action.expires < Date.now() || actor !== action.owner || action.guild !== interaction.guild_id || action.channel !== interaction.channel_id) {
      await replyInteraction(this.applicationId, interaction, ["此檢定操作已過期或不是你的檢定。"], true); return true;
    }
    if (action.kind === "growth" && interaction.type === 3) {
      await showInteractionModal(interaction, this.id({ ...action, kind: "growth-submit" }), "補上本次技能名稱（屬性不能成長）", [field("name", "本次實際成功的技能名稱")]); return true;
    }
    await deferInteractionResponse(interaction, true);
    const key = `${action.guild}:${action.event}`;
    if (this.busy.has(key)) { await updateDeferredComponentMessage(this.applicationId, interaction, "這筆檢定正在處理，請稍候。", []); return true; }
    this.busy.add(key);
    try {
      const session = await this.trpg.getSession(action.guild, action.scope);
      if (!session || session.sessionId !== action.session) throw new Error("團務已結束或變更");
      const event = session.checkEvents?.find((item) => item.id === action.event && item.userId === actor);
      if (!event) throw new Error("找不到這筆檢定");
      if (action.kind === "luck") {
        if (event.level !== "失敗" || event.luckSpent) throw new Error("此檢定不能使用 Luck");
        const options = (["regular", "hard", "extreme"] as const).map((difficulty, index) => {
          const threshold = index === 0 ? event.targetValue : Math.floor(event.targetValue / (index === 1 ? 2 : 5));
          return { label: `${["一般", "困難", "極難"][index]}成功：${event.roll - threshold} Luck`, value: difficulty, threshold };
        }).filter((option) => option.threshold > 0 && event.roll > option.threshold);
        await updateDeferredComponentMessage(this.applicationId, interaction, `原骰 ${event.roll}；目前 Luck ${session.players.find((player) => player.userId === actor)?.luckCurrent ?? "未知"}。\n選擇門檻後仍需按確定，現在不扣除。`, [{ type: 1, components: [{ type: 3, custom_id: this.id({ ...action, kind: "choose" }), placeholder: "選擇 Luck 花費方案", options: options.map(({ threshold, ...option }) => option) }] }]);
      } else if (action.kind === "choose") {
        const difficulty = interaction.data?.values?.[0]; if (!["regular", "hard", "extreme"].includes(difficulty ?? "")) throw new Error("成功門檻不合法");
        const threshold = difficulty === "regular" ? event.targetValue : Math.floor(event.targetValue / (difficulty === "hard" ? 2 : 5));
        await updateDeferredComponentMessage(this.applicationId, interaction, `花費 Luck：原骰 ${event.roll} − 成功門檻 ${threshold} = ${event.roll - threshold}。確定套用？`, [{ type: 1, components: [{ type: 2, style: 3, label: "確定花費 Luck", custom_id: this.id({ ...action, kind: "confirm", difficulty: difficulty as Action["difficulty"] }) }] }]);
      } else {
        const text = action.kind === "confirm" ? await this.trpg.spendCheckLuck(action.guild, action.scope, actor!, action.event, action.difficulty!, action.session)
          : await this.markGrowth(interaction, action, event.skillName, event.baseValue ?? event.targetValue);
        this.actions.delete(custom.slice(9));
        await updateDeferredComponentMessage(this.applicationId, interaction, text, []);
        if (action.kind === "confirm") {
          await editDiscordMessage(this.token, action.channel, action.message, { content: `${action.content}\n\n${text}`, components: [], allowed_mentions: { parse: [] } });
        }
      }
    } catch (error) { await updateDeferredComponentMessage(this.applicationId, interaction, error instanceof Error ? error.message : "操作失敗", []); }
    finally { this.busy.delete(key); }
    return true;
  }
  private async markGrowth(interaction: FeatureInteraction, action: Action, name: string | undefined, target: number): Promise<string> {
    const providedName = modalValue(interaction, "name") ?? name;
    if (!providedName) throw new Error("請提供技能名稱");
    const result = await this.trpg.markGrowthEvent(action.guild, action.scope, action.owner, action.event, providedName, target);
    return result.added ? `已標記「${safe(result.skillName)}」的本次成長。` : "此技能已標記，不會重複計算。";
  }
  private id(action: Omit<Action, "expires">): string { for (const [id, item] of this.actions) if (item.expires < Date.now()) this.actions.delete(id); const id = randomUUID(); this.actions.set(id, { ...action, expires: Date.now() + 20 * 60_000 }); return `coccheck:${id}`; }
}
function field(custom_id: string, label: string): unknown { return { type: 1, components: [{ type: 4, custom_id, label, style: 1, required: true, max_length: 100 }] }; }
function modalValue(interaction: FeatureInteraction, id: string): string | undefined { for (const row of interaction.data?.components ?? []) for (const field of row.components ?? []) if (field.custom_id === id) return field.value?.trim(); }
function safe(text: string): string { return text.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
