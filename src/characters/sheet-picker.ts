import { createHash } from "node:crypto";
import { sheetScope, sheetCardId, type SheetBinding, type SheetLibraryStore } from "./sheet-library.ts";
import type { FeatureInteraction } from "../discord/feature-interactions.ts";
import { deferComponentUpdate, replyInteraction, updateDeferredComponentMessage } from "../discord/rest.ts";

type Panel = { content: string; components: unknown[] };
const PAGE = 20;
export class SheetPicker<T extends SheetBinding> {
  private readonly app: string;
  private readonly system: "cc" | "dd";
  private readonly store: SheetLibraryStore<T>;
  private readonly renderSelected: (binding: T, owner: string, interaction: FeatureInteraction) => Panel;
  constructor(app: string, system: "cc" | "dd", store: SheetLibraryStore<T>, renderSelected: (binding: T, owner: string, interaction: FeatureInteraction) => Panel) {
    this.app = app; this.system = system; this.store = store; this.renderSelected = renderSelected;
  }
  private prefix(owner: string, interaction: FeatureInteraction, page: number) {
    const scope = createHash("sha256").update(sheetScope(interaction)).digest("hex").slice(0, 16);
    return `sheetcards:${this.system}:${owner}:${scope}:${page}`;
  }
  button(owner: string, interaction: FeatureInteraction): unknown {
    return { type: 1, components: [{ type: 2, style: 2, label: "切換角色", custom_id: `${this.prefix(owner, interaction, 0)}:open` }] };
  }
  async render(owner: string, interaction: FeatureInteraction, page = 0): Promise<Panel> {
    const cards = await this.store.list(owner), selected = await this.store.get(owner, sheetScope(interaction));
    if (!cards.length) throw new Error(`尚未登記角卡；請先使用 /${this.system} login。`);
    const pages = Math.ceil(cards.length / PAGE);
    page = Math.min(Math.max(0, page), pages - 1);
    const prefix = this.prefix(owner, interaction, page);
    const options = cards.slice(page * PAGE, (page + 1) * PAGE).map(({ id, binding }, offset) => ({
      label: `${page * PAGE + offset + 1}｜${binding.character.name}`.replace(/@/gu, "＠").slice(0, 100), value: id,
      description: `${selected && sheetCardId(selected) === id ? "目前選用｜" : ""}最後同步 ${binding.syncedAt}`.slice(0, 100),
      default: Boolean(selected && sheetCardId(selected) === id),
    }));
    return { content: `**【選擇本頻道使用的角色】**\n${cards.length} 張角卡｜第 ${page + 1}/${pages} 頁\n只影響目前伺服器的這個頻道；其他團不會切換。\n選單僅自己可見。`, components: [
      { type: 1, components: [{ type: 3, custom_id: `${prefix}:select`, placeholder: "選擇這一團使用的角色", options }] },
      ...(pages > 1 ? [{ type: 1, components: [
        { type: 2, style: 2, label: "上一頁", custom_id: `${prefix}:prev`, disabled: page === 0 },
        { type: 2, style: 2, label: "下一頁", custom_id: `${prefix}:next`, disabled: page === pages - 1 },
      ] }] : []),
    ] };
  }
  async handle(interaction: FeatureInteraction): Promise<boolean> {
    const custom = interaction.data?.custom_id;
    if (interaction.type !== 3 || !custom?.startsWith(`sheetcards:${this.system}:`)) return false;
    const [, , owner, , pageText, action] = custom.split(":");
    const actor = interaction.member?.user?.id ?? interaction.user?.id;
    const page = Number(pageText);
    if (!owner || actor !== owner || !Number.isSafeInteger(page) || page < 0
      || custom.slice(0, custom.lastIndexOf(":")) !== this.prefix(owner, interaction, page)) {
      await replyInteraction(this.app, interaction, ["這不是你的角卡選單，或所在頻道已不同；請重新開啟自己的角卡選單。"], true);
      return true;
    }
    await deferComponentUpdate(interaction);
    try {
      let panel: Panel;
      if (action === "select") {
        const id = interaction.data?.values?.[0];
        const visible = (await this.store.list(owner)).slice(page * PAGE, (page + 1) * PAGE);
        if (!id || !visible.some((card) => card.id === id)) throw new Error("選擇的角色無效，請重新開啟角卡選單。");
        const card = await this.store.select(owner, sheetScope(interaction), id);
        panel = this.renderSelected(card, owner, interaction);
        panel.content = `已選用這個頻道的角色。\n${panel.content}`;
      } else if (["open", "prev", "next"].includes(action ?? "")) panel = await this.render(owner, interaction, page + (action === "prev" ? -1 : action === "next" ? 1 : 0));
      else throw new Error("角卡選單操作無效。");
      await updateDeferredComponentMessage(this.app, interaction, panel.content, panel.components);
    } catch (error) { await updateDeferredComponentMessage(this.app, interaction, error instanceof Error ? error.message : "角色切換失敗，請稍後重試。", []); }
    return true;
  }
}
