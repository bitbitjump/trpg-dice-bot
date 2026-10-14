import { randomUUID } from "node:crypto";
import type { CocBuff, TrpgSession } from "../trpg/types.ts";
import type { TrpgService } from "../trpg/service.ts";
import type { FeatureInteraction } from "./feature-interactions.ts";
import { deferInteractionResponse, replyInteraction, sendInteractionFollowup, showInteractionModal, updateDeferredComponentMessage } from "./rest.ts";

type Action = { guild: string; scope: string; channel: string; session?: string; owner: string; kind: "create" | "create-submit" | "list" | "select" | "edit" | "edit-submit" | "remove" | "reveal"; hidden: boolean; expression?: string; target?: string; buff?: string; preset?: CocBuff; page?: number; expires: number };
export class BuffInteractions {
  private readonly applicationId: string; private readonly trpg: TrpgService; private readonly actions = new Map<string, Action>();
  private readonly busy = new Set<string>();
  constructor(applicationId: string, trpg: TrpgService) { this.applicationId = applicationId; this.trpg = trpg; }

  async open(interaction: FeatureInteraction, hidden: boolean, expression?: string): Promise<void> {
    const actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!actor || !interaction.guild_id || !interaction.channel_id) throw new Error("請在團務頻道使用");
    const session = await this.trpg.getSession(interaction.guild_id, interaction.channel_id);
    if (!session || (hidden ? session.kpUserId !== actor : !session.playerUserIds.includes(actor) && session.kpUserId !== actor)) throw new Error("請先加入團務；秘密效果只限本團 KP");
    const action = { guild: interaction.guild_id, scope: session.scopeId, channel: interaction.channel_id, session: session.sessionId, owner: actor, hidden, expression };
    if (expression) await updateDeferredComponentMessage(this.applicationId, interaction, "確認對象、作用資源與頻率後才建立效果；備註不會被解析為規則。", [row(button("設定效果", this.id({ ...action, kind: "create" }))) ]);
    else { const panel = this.list({ ...action, kind: "list", expires: 0 }, session); await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components); }
  }
  async handle(interaction: FeatureInteraction): Promise<boolean> {
    const custom = interaction.data?.custom_id;
    if (![3, 5].includes(interaction.type) || !custom?.startsWith("cocbuff:")) return false;
    const id = custom.slice(8), action = this.actions.get(id), actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!action || action.expires < Date.now() || actor !== action.owner || action.guild !== interaction.guild_id || action.channel !== interaction.channel_id) { await replyInteraction(this.applicationId, interaction, ["此效果面板已過期或不是你的面板。"], true); return true; }
    if (interaction.type === 3 && ["create", "edit"].includes(action.kind)) {
      await showInteractionModal(interaction, this.id({ ...action, kind: action.kind === "create" ? "create-submit" : "edit-submit" }), "設定持續效果", [
        field("target", "玩家 Discord ID（省略為自己）", false, action.target), field("expression", "效果骰式", true, action.expression), field("resource", "作用資源 HP／MP／SAN／Luck／none", true, action.preset?.resource ?? "none"), field("note", "效果名稱／備註", false, action.preset?.note), field("every", "每幾輪觸發", true, String(action.preset?.everyRounds ?? 1)),
      ]); return true;
    }
    await deferInteractionResponse(interaction, true);
    if (!this.actions.has(id) || this.busy.has(id)) { await updateDeferredComponentMessage(this.applicationId, interaction, "這個操作正在處理或已完成。", []); return true; }
    this.busy.add(id);
    try {
      const session = await this.trpg.getSession(action.guild, action.scope);
      if (!session || session.sessionId !== action.session || action.hidden && session.kpUserId !== actor) throw new Error("團務或權限已變更");
      if (action.kind === "list") { const panel = this.list(action, session); await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components); }
      else if (action.kind === "select") {
        const chosen = this.entries(action, session).find((item) => item.buff.id === interaction.data?.values?.[0]); if (!chosen) throw new Error("效果不在你可管理的清單");
        const bound = { ...action, target: chosen.target, buff: chosen.buff.id, expression: chosen.buff.expression, hidden: chosen.buff.hidden, preset: chosen.buff };
        await updateDeferredComponentMessage(this.applicationId, interaction, `效果：${safe(chosen.buff.note || "未命名")}\n${safe(chosen.buff.expression)}｜${chosen.buff.resource ?? "無"}｜每 ${chosen.buff.everyRounds} 輪`, [row(button("修改", this.id({ ...bound, kind: "edit" })), button("刪除", this.id({ ...bound, kind: "remove" }), 4), ...(chosen.buff.hidden ? [button("轉為公開", this.id({ ...bound, kind: "reveal" }), 3)] : []))]);
      } else {
        let publicText: string | undefined;
        if (action.kind === "create-submit" || action.kind === "edit-submit") {
          const resource = value(interaction, "resource"); if (!["HP", "MP", "SAN", "Luck", "none"].includes(resource)) throw new Error("資源不合法");
          const raw = value(interaction, "every"); if (!/^\d+$/u.test(raw)) throw new Error("頻率需為正整數");
          const target = value(interaction, "target") || actor!;
          if (action.kind === "edit-submit" && target !== action.target) throw new Error("修改不可換對象；請刪除後重新建立");
          const input = { expression: value(interaction, "expression"), resource: resource === "none" ? undefined : resource as CocBuff["resource"], note: value(interaction, "note"), everyRounds: Number(raw), hidden: action.hidden };
          if (action.kind === "create-submit") await this.trpg.addBuff(action.guild, action.scope, actor!, target, input);
          else await this.trpg.changeBuff(action.guild, action.scope, actor!, target, action.buff!, "edit", input);
          if (!action.hidden) publicText = `<@${target}> 效果已${action.kind === "create-submit" ? "建立" : "修改"}：${safe(input.note || "未命名")}｜${safe(input.expression)}｜每 ${input.everyRounds} 輪`;
        } else {
          await this.trpg.changeBuff(action.guild, action.scope, actor!, action.target!, action.buff!, action.kind === "remove" ? "remove" : "reveal");
          if (action.kind === "reveal") { const live = await this.trpg.getSession(action.guild, action.scope); const buff = live!.players.find((item) => item.userId === action.target)!.buffs!.find((item) => item.id === action.buff)!; publicText = `<@${action.target}> 效果已轉為公開：${safe(buff.note || "未命名")}｜${safe(buff.expression)}`; }
          else if (!action.hidden) publicText = `<@${action.target}> 的選定公開效果已刪除。`;
        }
        this.actions.delete(id);
        await updateDeferredComponentMessage(this.applicationId, interaction, "效果已更新。秘密效果的細節不會公開。", []);
        if (publicText) await sendInteractionFollowup(this.applicationId, interaction.token, publicText, false);
      }
    } catch (error) { await updateDeferredComponentMessage(this.applicationId, interaction, error instanceof Error ? error.message : "操作失敗", []); }
    finally { this.busy.delete(id); }
    return true;
  }
  private entries(action: Action, session: TrpgSession) { return session.players.filter((player) => session.kpUserId === action.owner || player.userId === action.owner).flatMap((player) => (player.buffs ?? []).filter((buff) => buff.hidden === action.hidden && (!buff.hidden || session.kpUserId === action.owner)).map((buff) => ({ target: player.userId, buff }))); }
  private list(action: Action, session: TrpgSession) {
    const entries = this.entries(action, session), pages = Math.max(1, Math.ceil(entries.length / 20)), page = Math.max(0, Math.min(action.page ?? 0, pages - 1));
    const rows: unknown[] = [];
    if (entries.length) rows.push(row({ type: 3, custom_id: this.id({ ...action, kind: "select" }), placeholder: "選擇要修改／刪除的效果", options: entries.slice(page * 20, page * 20 + 20).map((entry) => ({ label: `${entry.target}｜${entry.buff.note || "未命名"}`.slice(0, 100), value: entry.buff.id })) }));
    rows.push(row(button("新增效果", this.id({ ...action, kind: "create" })), ...(page > 0 ? [button("上一頁", this.id({ ...action, kind: "list", page: page - 1 }))] : []), ...(page + 1 < pages ? [button("下一頁", this.id({ ...action, kind: "list", page: page + 1 }))] : [])));
    return { content: `**【${action.hidden ? "KP 秘密" : "公開"}效果管理】**｜${entries.length} 項｜第 ${page + 1}/${pages} 頁`, components: rows };
  }
  private id(action: Omit<Action, "expires">): string { for (const [id, item] of this.actions) if (item.expires < Date.now()) this.actions.delete(id); const id = randomUUID(); this.actions.set(id, { ...action, expires: Date.now() + 20 * 60_000 }); return `cocbuff:${id}`; }
}
function row(...components: unknown[]) { return { type: 1, components }; }
function button(label: string, custom_id: string, style = 2) { return { type: 2, label, custom_id, style }; }
function field(custom_id: string, label: string, required = true, preset?: string) { return row({ type: 4, custom_id, label, style: 1, required, max_length: 200, ...(preset ? { value: preset } : {}) }); }
function value(interaction: FeatureInteraction, id: string): string { for (const row of interaction.data?.components ?? []) for (const field of row.components ?? []) if (field.custom_id === id) return field.value?.trim() ?? ""; return ""; }
function safe(text: string): string { return text.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
