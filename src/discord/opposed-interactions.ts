import { randomUUID } from "node:crypto";
import { runCocCheck, type CocCheckResult } from "../coc/checks.ts";
import type { FeatureInteraction } from "./feature-interactions.ts";
import { deferInteractionResponse, replyInteraction, showInteractionModal, updateDeferredComponentMessage } from "./rest.ts";

export class OpposedInteractions {
  private readonly applicationId: string;
  private readonly actions = new Map<string, { owner: string; guild?: string; channel?: string; expires: number }>();
  constructor(applicationId: string) { this.applicationId = applicationId; }
  async open(interaction: FeatureInteraction): Promise<void> {
    const owner = interaction.member?.user?.id ?? interaction.user?.id;
    if (!owner) throw new Error("無法辨識使用者");
    for (const [id, action] of this.actions) if (action.expires < Date.now()) this.actions.delete(id);
    const id = randomUUID(); this.actions.set(id, { owner, guild: interaction.guild_id, channel: interaction.channel_id, expires: Date.now() + 10 * 60_000 });
    await showInteractionModal(interaction, `cocopposed:${id}`, "一般對抗（非近戰特殊平手規則）", [field("a", "A 名稱｜技能／屬性名稱"), field("a_value", "A 數值"), field("b", "B 名稱｜技能／屬性名稱"), field("b_value", "B 數值")]);
  }
  async handle(interaction: FeatureInteraction): Promise<boolean> {
    const custom = interaction.data?.custom_id; if (interaction.type !== 5 || !custom?.startsWith("cocopposed:")) return false;
    const id = custom.slice(11), action = this.actions.get(id), owner = interaction.member?.user?.id ?? interaction.user?.id;
    if (!action || action.expires < Date.now() || action.owner !== owner || action.guild !== interaction.guild_id || action.channel !== interaction.channel_id) { await replyInteraction(this.applicationId, interaction, ["這個對抗表單已過期或不是你的表單。"], true); return true; }
    await deferInteractionResponse(interaction, false);
    this.actions.delete(id);
    try {
      const aValue = numeric(interaction, "a_value"), bValue = numeric(interaction, "b_value");
      const a = runCocCheck(aValue), b = runCocCheck(bValue);
      const winner = compareOpposed(a, b);
      await updateDeferredComponentMessage(this.applicationId, interaction, [`**【一般對抗】**`, `${safe(value(interaction, "a"))}｜${aValue}｜1D100 = ${a.roll} → ${a.level}`, `${safe(value(interaction, "b"))}｜${bValue}｜1D100 = ${b.roll} → ${b.level}`, winner === 0 ? "結果：平手，交由 KP 裁定；不套用反擊／閃避特殊規則。" : `結果：${winner === 1 ? "A" : "B"} 勝`].join("\n"), []);
    } catch (error) { await updateDeferredComponentMessage(this.applicationId, interaction, error instanceof Error ? error.message : "對抗失敗", []); }
    return true;
  }
}
export function compareOpposed(a: CocCheckResult, b: CocCheckResult): 0 | 1 | 2 {
  const levels = ["大失敗", "失敗", "一般成功", "困難成功", "極難成功", "大成功"];
  const rankA = levels.indexOf(a.level), rankB = levels.indexOf(b.level);
  if (rankA !== rankB) return rankA > rankB ? 1 : 2;
  if (a.value !== b.value) return a.value > b.value ? 1 : 2;
  return 0;
}
function field(custom_id: string, label: string) { return { type: 1, components: [{ type: 4, custom_id, label, style: 1, required: true, max_length: 150 }] }; }
function value(interaction: FeatureInteraction, id: string): string { for (const row of interaction.data?.components ?? []) for (const field of row.components ?? []) if (field.custom_id === id) return field.value?.trim() ?? ""; return ""; }
function numeric(interaction: FeatureInteraction, id: string): number { const raw = value(interaction, id); if (!/^\d+$/u.test(raw) || Number(raw) > 999) throw new Error("檢定值需為 0–999 整數"); return Number(raw); }
function safe(text: string): string { return text.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
