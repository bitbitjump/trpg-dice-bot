import { createHash } from "node:crypto";
import { SheetPicker } from "../characters/sheet-picker.ts";
import { sheetScope } from "../characters/sheet-library.ts";
import type { CocSheetBinding } from "./sheet-client.ts";
import type { CocSheetBindingStore } from "./sheet-binding-store.ts";
import type { FeatureInteraction } from "../discord/feature-interactions.ts";
import { deferComponentUpdate, deferInteractionResponse, replyInteraction, updateDeferredComponentMessage } from "../discord/rest.ts";

const PAGE_SIZE = 20;
type Category = "attribute" | "skill";

export class CocSheetPanel {
  private readonly applicationId: string;
  private readonly store: CocSheetBindingStore;
  private readonly picker: SheetPicker<CocSheetBinding>;
  private readonly speechButton?: (binding: CocSheetBinding, owner: string, interaction: FeatureInteraction) => unknown;

  constructor(applicationId: string, store: CocSheetBindingStore, speechButton?: (binding: CocSheetBinding, owner: string, interaction: FeatureInteraction) => unknown) {
    this.applicationId = applicationId;
    this.store = store;
    this.speechButton = speechButton;
    this.picker = new SheetPicker(applicationId, "cc", store, (binding, owner, interaction) => this.render(binding, owner, interaction));
  }

  async open(interaction: FeatureInteraction, userId: string): Promise<void> {
    await deferInteractionResponse(interaction, true);
    try {
      const binding = await this.store.get(userId, sheetScope(interaction));
      const panel = binding ? this.render(binding, userId, interaction) : await this.picker.render(userId, interaction);
      await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components);
    } catch (error) {
      await updateDeferredComponentMessage(this.applicationId, interaction, sheetPanelError(error), []);
    }
  }

  async handle(interaction: FeatureInteraction): Promise<boolean> {
    if (await this.picker.handle(interaction)) return true;
    const customId = interaction.data?.custom_id;
    if (interaction.type !== 3 || !customId?.startsWith("cocsheet:")) return false;
    const owner = customId.split(":")[1];
    const actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!owner || actor !== owner) {
      await replyInteraction(this.applicationId, interaction, ["只能查詢自己的角卡，請使用 /cc sheet 開啟自己的選單。"], true);
      return true;
    }
    await deferComponentUpdate(interaction);
    try {
      const [, , version, category, pageText, action] = customId.split(":");
      const binding = await this.store.get(actor, sheetScope(interaction));
      if (!binding) throw new Error("角卡已登出，請先使用 /cc login。");
      if (version !== sheetVersion(binding)) throw new Error("角卡已更新，請重新使用 /cc sheet 開啟最新選單。");
      if (category !== "attribute" && category !== "skill") throw new Error("角卡選單無效。");
      let page = Number(pageText);
      if (!Number.isSafeInteger(page) || page < 0) throw new Error("角卡頁碼無效。");
      let nextCategory: Category = category;
      let selected: number | undefined;
      if (action === "attribute" || action === "skill") { nextCategory = action; page = 0; }
      else if (action === "prev") page -= 1;
      else if (action === "next") page += 1;
      else if (action === "select") {
        const choice = interaction.data?.values?.[0];
        if (!choice || !/^\d+$/u.test(choice)) throw new Error("選擇的角卡欄位無效。");
        selected = Number(choice);
        const fields = binding.character.values.filter((field) => field.kind === category);
        if (!fields[selected] || selected < page * PAGE_SIZE || selected >= (page + 1) * PAGE_SIZE) {
          throw new Error("選擇的角卡欄位無效。");
        }
      } else throw new Error("角卡選單操作無效。");
      const panel = this.render(binding, owner, interaction, nextCategory, page, selected);
      await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components);
    } catch (error) {
      await updateDeferredComponentMessage(this.applicationId, interaction, sheetPanelError(error), []);
    }
    return true;
  }
  private render(binding: CocSheetBinding, owner: string, interaction: FeatureInteraction, category: Category = "attribute", page = 0, selected?: number) {
    const panel = renderSheetPanel(binding, owner, category, page, selected);
    panel.components.push(this.picker.button(owner, interaction));
    if (this.speechButton) panel.components.push(this.speechButton(binding, owner, interaction));
    return panel;
  }
}

export function renderSheetPanel(binding: CocSheetBinding, userId: string, category: Category = "attribute", page = 0, selected?: number) {
  const fields = binding.character.values.filter((field) => field.kind === category);
  const pages = Math.max(1, Math.ceil(fields.length / PAGE_SIZE));
  page = Math.min(Math.max(0, page), pages - 1);
  const prefix = `cocsheet:${userId}:${sheetVersion(binding)}:${category}:${page}`;
  const safe = (value: string) => value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠");
  const lines = [
    "**【我的 CoC 角卡】**",
    `角色：${safe(binding.character.name).slice(0, 300)}`,
    `格式：${binding.character.template === "coc7_auto_v3" ? "CoC7 自動角色卡 V3" : "冰涼小手版 CoC7 角卡"}`,
    `最後同步：${binding.syncedAt}`,
  ];
  if (binding.accessRevokedAt) {
    lines.push("來源已無法匿名讀取；請重新公開後使用 /cc sheet-sync。", "數值查詢暫停。");
    return { content: lines.join("\n"), components: [] };
  }
  lines.push("", `${category === "attribute" ? "屬性" : "技能"}｜第 ${page + 1}/${pages} 頁｜${fields.length} 項`);
  const field = selected === undefined ? undefined : fields[selected];
  if (field) lines.push("", `**${safe(field.name).slice(0, 300)} ${field.value}**`, `一般：${field.value}｜困難：${Math.floor(field.value / 2)}｜極難：${Math.floor(field.value / 5)}`, "選單只查詢數值；要擲骰請使用 /cc check。");
  else lines.push(fields.length ? "請從下拉選單選擇要查詢的欄位。" : "這張角卡沒有可查詢的此類欄位。");
  const components: unknown[] = [{ type: 1, components: [
    { type: 2, style: category === "attribute" ? 1 : 2, label: "屬性", custom_id: `${prefix}:attribute` },
    { type: 2, style: category === "skill" ? 1 : 2, label: "技能", custom_id: `${prefix}:skill` },
  ] }];
  if (fields.length) components.push({ type: 1, components: [{
    type: 3, custom_id: `${prefix}:select`, placeholder: "選擇角卡欄位",
    options: fields.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((item, offset) => ({
      label: item.name.replace(/@/gu, "＠").slice(0, 100), description: `數值 ${item.value}`,
      value: String(page * PAGE_SIZE + offset), default: page * PAGE_SIZE + offset === selected,
    })),
  }] });
  if (pages > 1) components.push({ type: 1, components: [
    { type: 2, style: 2, label: "上一頁", custom_id: `${prefix}:prev`, disabled: page === 0 },
    { type: 2, style: 2, label: "下一頁", custom_id: `${prefix}:next`, disabled: page === pages - 1 },
  ] });
  return { content: lines.join("\n"), components };
}

function sheetVersion(binding: CocSheetBinding): string {
  return createHash("sha256").update(JSON.stringify(binding)).digest("hex").slice(0, 16);
}

function sheetPanelError(error: unknown): string {
  return error instanceof Error ? error.message : "角卡查詢暫時失敗，請稍後重試。";
}
