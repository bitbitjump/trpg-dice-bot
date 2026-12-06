import { createHash } from "node:crypto";
import { SheetPicker } from "../characters/sheet-picker.ts";
import { sheetScope } from "../characters/sheet-library.ts";
import type { FeatureInteraction } from "../discord/feature-interactions.ts";
import { deferComponentUpdate, deferInteractionResponse, replyInteraction, updateDeferredComponentMessage } from "../discord/rest.ts";
import type { DndSheetBinding } from "./sheet-client.ts";
import type { DndSheetBindingStore } from "./sheet-binding-store.ts";

type Category = "ability" | "save" | "skill" | "feature" | "proficiency";
const LABELS: Record<Category, string> = { ability: "能力", save: "豁免", skill: "技能", feature: "特性", proficiency: "熟練" };
const PAGE_SIZE = 20;

export class DndSheetPanel {
  private readonly applicationId: string;
  private readonly store: DndSheetBindingStore;
  private readonly picker: SheetPicker<DndSheetBinding>;
  private readonly speechButton?: (binding: DndSheetBinding, owner: string, interaction: FeatureInteraction) => unknown;
  constructor(applicationId: string, store: DndSheetBindingStore, speechButton?: (binding: DndSheetBinding, owner: string, interaction: FeatureInteraction) => unknown) { this.applicationId = applicationId; this.store = store; this.speechButton = speechButton; this.picker = new SheetPicker(applicationId, "dd", store, (binding, owner, interaction) => this.render(binding, owner, interaction)); }
  async open(interaction: FeatureInteraction, userId: string): Promise<void> {
    await deferInteractionResponse(interaction, true);
    try { const binding = await this.store.get(userId, sheetScope(interaction)); const panel = binding ? this.render(binding, userId, interaction) : await this.picker.render(userId, interaction); await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components); }
    catch (error) { await updateDeferredComponentMessage(this.applicationId, interaction, message(error), []); }
  }
  async handle(interaction: FeatureInteraction): Promise<boolean> {
    if (await this.picker.handle(interaction)) return true;
    const custom = interaction.data?.custom_id;
    if (interaction.type !== 3 || !custom?.startsWith("ddsheet:")) return false;
    const [, owner, version, categoryText, pageText, action] = custom.split(":");
    const actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!owner || actor !== owner) { await replyInteraction(this.applicationId, interaction, ["只能查詢自己的 D&D 角卡。"], true); return true; }
    await deferComponentUpdate(interaction);
    try {
      const binding = await this.store.get(owner, sheetScope(interaction)); if (!binding) throw new Error("本頻道尚未選用角色；請先使用 /dd sheet。");
      if (version !== versionOf(binding)) throw new Error("角卡已更新，請重新使用 /dd sheet。");
      if (!(categoryText in LABELS)) throw new Error("角卡選單無效。");
      let category = categoryText as Category; let page = Number(pageText); let selected: number | undefined;
      if (action && action in LABELS) { category = action as Category; page = 0; }
      else if (action === "prev") page -= 1; else if (action === "next") page += 1;
      else if (action === "select") { const value = interaction.data?.values?.[0]; if (!value || !/^\d+$/u.test(value)) throw new Error("選擇的角卡欄位無效。"); selected = Number(value); }
      else throw new Error("角卡選單操作無效。");
      const panel = this.render(binding, owner, interaction, category, page, selected);
      await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components);
    } catch (error) { await updateDeferredComponentMessage(this.applicationId, interaction, message(error), []); }
    return true;
  }
  private render(binding: DndSheetBinding, owner: string, interaction: FeatureInteraction, category: Category = "ability", page = 0, selected?: number) {
    const panel = renderDndSheetPanel(binding, owner, category, page, selected);
    panel.components.push(this.picker.button(owner, interaction));
    if (this.speechButton) panel.components.push(this.speechButton(binding, owner, interaction));
    return panel;
  }
}

export function renderDndSheetPanel(binding: DndSheetBinding, userId: string, category: Category = "ability", page = 0, selected?: number) {
  const fields = binding.character.fields.filter((field) => field.kind === category);
  const pages = Math.max(1, Math.ceil(fields.length / PAGE_SIZE)); page = Math.min(Math.max(0, page), pages - 1);
  const prefix = `ddsheet:${userId}:${versionOf(binding)}:${category}:${page}`;
  const c = binding.character; const summary = c.summary;
  const lines = ["**【我的 D&D 角卡】**", `角色：${safe(c.name)}｜等級 ${c.level}`, `種族：${safe(c.species ?? "未填")}｜背景：${safe(c.background ?? "未填")}`, `職業：${c.classes.map((item) => `${safe(item.name)} ${item.level}${item.subclass ? `（${safe(item.subclass)}）` : ""}`).join("／")}`, `摘要：${[["HP", summary.hp], ["防禦", summary.defense], ["先攻", summary.initiative], ["熟練", summary.proficiency]].filter(([, value]) => value !== undefined).map(([label, value]) => `${label} ${value}`).join("｜") || "角卡未提供"}`, `最後同步：${binding.syncedAt}`];
  const choices = Object.values(binding.selections ?? {}).flat().filter(Boolean);
  if (choices.length) lines.push(`Discord 選擇：${choices.map(safe).join("、").slice(0, 700)}`);
  if (binding.accessRevokedAt) return { content: [...lines, "來源已無法匿名讀取；請重新公開後使用 /dd sheet-sync。"].join("\n"), components: [] };
  lines.push("", `${LABELS[category]}｜第 ${page + 1}/${pages} 頁｜${fields.length} 項`);
  const selectedField = selected === undefined ? undefined : fields[selected];
  lines.push(selectedField ? `**${safe(selectedField.name)}：${safe(selectedField.value)}**` : fields.length ? "請從下拉選單選擇欄位。" : "這張角卡沒有此類資料。");
  const categories = Object.entries(LABELS).map(([key, label]) => ({ type: 2, style: key === category ? 1 : 2, label, custom_id: `${prefix}:${key}` }));
  const components: unknown[] = [{ type: 1, components: categories }];
  if (fields.length) components.push({ type: 1, components: [{ type: 3, custom_id: `${prefix}:select`, placeholder: `選擇${LABELS[category]}`, options: fields.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((field, offset) => ({ label: field.name.slice(0, 100), description: field.value.slice(0, 100), value: String(page * PAGE_SIZE + offset), default: page * PAGE_SIZE + offset === selected })) }] });
  if (pages > 1) components.push({ type: 1, components: [{ type: 2, style: 2, label: "上一頁", custom_id: `${prefix}:prev`, disabled: page === 0 }, { type: 2, style: 2, label: "下一頁", custom_id: `${prefix}:next`, disabled: page === pages - 1 }] });
  return { content: lines.join("\n"), components };
}
function versionOf(binding: DndSheetBinding): string { return createHash("sha256").update(JSON.stringify(binding)).digest("hex").slice(0, 16); }
function safe(value: string): string { return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠").slice(0, 500); }
function message(error: unknown): string { return error instanceof Error ? error.message : "D&D 角卡查詢暫時失敗。"; }
