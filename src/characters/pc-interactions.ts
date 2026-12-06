import { randomUUID } from "node:crypto";
import { sheetScope } from "./sheet-library.ts";
import type { SheetImage } from "./sheet-images.ts";
import { pcProfile, type PcProfile, type PcSource } from "./pc-types.ts";
import type { PcProfileStore } from "./pc-store.ts";
import type { FeatureInteraction } from "../discord/feature-interactions.ts";
import { deferComponentUpdate, deferInteractionResponse, discordRequest, replyInteraction, showInteractionModal } from "../discord/rest.ts";
export type PcSourceInfo = { source: PcSource; name: string; images: SheetImage[] };
export type PcSourceLoader = (user: string, system: PcSource["system"], scope: string, cardId?: string, fresh?: boolean) => Promise<PcSourceInfo | undefined>;
type Action = { owner: string; scope: string; verb: string; selected?: string; page: number; previous?: PcProfile; source?: PcSourceInfo; image?: SheetImage; imageIndex?: number; expires: number };
type Context = FeatureInteraction;
const PAGE = 20;
export class PcInteractions {
  private readonly app: string; private readonly store: PcProfileStore; private readonly source: PcSourceLoader;
  private readonly actions = new Map<string, Action>();
  constructor(app: string, store: PcProfileStore, source: PcSourceLoader) { this.app = app; this.store = store; this.source = source; }
  cardButton(owner: string, interaction: Context, source: PcSourceInfo): unknown {
    return row(this.button({ owner, scope: sheetScope(interaction), source, page: 0, verb: "card" }, "角色呼叫詞／頭像"));
  }
  async open(interaction: Context, deferred = false): Promise<void> {
    if (!deferred) await deferInteractionResponse(interaction, true);
    const owner = actor(interaction);
    try { await this.panel(interaction, { owner, scope: sheetScope(interaction), page: 0 }); }
    catch { await this.write(interaction, "暫時無法讀取你的角色發言設定；請確認可以接收骰塔私訊後重試。", []); }
  }
  async handle(interaction: Context): Promise<boolean> {
    const custom = interaction.data?.custom_id;
    if (![3, 5].includes(interaction.type) || !custom?.startsWith("pcprofile:")) return false;
    const key = custom.slice(10), action = this.actions.get(key);
    if (!action || action.expires < Date.now() || actor(interaction) !== action.owner || sheetScope(interaction) !== action.scope) {
      await replyInteraction(this.app, interaction, ["這不是你的角色設定面板，或已過期；請重新使用 /pc。"], true); return true;
    }
    const { owner } = action;
    try {
      if (interaction.type === 3 && ["new", "edit", "coc", "dnd"].includes(action.verb)) {
        // Prepared while the panel was deferred, so opening a modal needs no sheet/DM round trip.
        const previous = action.verb === "edit" ? action.previous : undefined;
        if (action.verb === "edit" && !previous) throw new Error("角色設定已移除。");
        const source = ["coc", "dnd"].includes(action.verb) ? action.source : undefined;
        if (["coc", "dnd"].includes(action.verb) && !source) throw new Error("本頻道尚未選用這個系統的角卡；請先用 /cc sheet 或 /dd sheet 選角色。");
        const field = (id: string, label: string, value = "", required = true, max = 80) => ({ type: 18, label, component: { type: 4, custom_id: id, style: 1, required, max_length: max, ...(value ? { value: value.slice(0, max) } : {}) } });
        await showInteractionModal(interaction, this.id({ ...action, verb: "save", previous, source }), "設定 pc 角色發言", [
          field("alias", "呼叫詞（預設角色名；可改成 rain 等簡稱）", previous?.alias, true, 80),
          ...(!previous?.source ? [field("name", "角色顯示名稱", previous?.name ?? source?.name), field("avatar", "頭像網址（可留空）", previous?.avatarUrl, false, 4000)] : []),
        ]); return true;
      }
      await deferComponentUpdate(interaction);
      if (interaction.type === 5 && action.verb === "save") {
        const values = fields(interaction);
        const profile = pcProfile({ alias: values.alias ?? "", name: values.name ?? action.previous?.name ?? action.source?.name ?? "", avatarUrl: values.avatar === undefined ? action.previous?.avatarUrl : values.avatar,
          source: action.source?.source ?? action.previous?.source });
        if (action.previous?.source?.imageId && profile.avatarUrl !== action.previous.avatarUrl) profile.source = { ...action.previous.source, imageId: undefined };
        await this.store.put(owner, profile, action.previous); this.actions.delete(key);
        await this.panel(interaction, { ...action, selected: profile.alias }, `已保存。輸入 pc ${profile.alias} 發言內容，即可以此角色發言。`); return true;
      }
      if (interaction.type !== 3) throw new Error("操作類型不符。");
      if (action.verb === "card") {
        const requested = action.source?.source;
        if (!requested) throw new Error("角卡來源已失效，請重新開啟角卡選單。");
        const source = await this.source(owner, requested.system, action.scope, requested.cardId);
        if (!source) throw new Error("這張角卡已移除，請重新開啟角卡選單。");
        const profile = await this.store.ensureCard(owner, source.name, source.source);
        await this.panel(interaction, { ...action, selected: profile.alias }, `可直接輸入 pc ${profile.alias} 發言，不用再新增角色。`);
      } else if (action.verb === "choose") {
        const selected = interaction.data?.values?.[0];
        const visible = (await this.store.list(owner)).slice(action.page * PAGE, (action.page + 1) * PAGE);
        if (!visible.some((p) => p.alias === selected)) throw new Error("角色選項已變更，請重新開啟。");
        await this.panel(interaction, { ...action, selected });
      } else if (action.verb === "delete") {
        const previous = await this.store.get(owner, action.selected!);
        if (!previous) throw new Error("角色設定已移除。");
        await this.write(interaction, `確定移除呼叫詞「${safe(previous.alias)}」？角卡本身仍保留。`, [row(this.button({ ...action, verb: "confirm-delete", previous }, "確定移除", 4), this.button({ ...action, verb: "back" }, "取消"))]);
      } else if (action.verb === "confirm-delete") {
        await this.store.remove(owner, action.previous!); this.actions.delete(key);
        await this.panel(interaction, { ...action, selected: undefined }, "已移除此角色的呼叫詞設定。");
      } else if (["images", "preview", "previous-image", "next-image"].includes(action.verb)) {
        const previous = await this.store.get(owner, action.selected!);
        if (!previous?.source) throw new Error("請先從角卡建立角色設定，再選角卡頭像。");
        const source = await this.source(owner, previous.source.system, action.scope, previous.source.cardId, action.verb === "images");
        if (!source?.images.length) throw new Error("尚未讀到角卡圖片。請先 /cc sheet-sync 或 /dd sheet-sync；若來源沒有開放圖片，可在修改角色時手填頭像網址。");
        const requested = action.verb === "preview" ? Number(interaction.data?.values?.[0]) : (action.imageIndex ?? 0) + (action.verb === "previous-image" ? -1 : action.verb === "next-image" ? 1 : 0);
        if (!Number.isInteger(requested) || requested < 0 || requested >= source.images.length) throw new Error("圖片選項已變更，請重新預覽。");
        const index = Math.max(0, Math.min(source.images.length - 1, requested)), image = source.images[index]!;
        const bound = { ...action, previous, source, image, imageIndex: index };
        const offset = Math.floor(index / PAGE) * PAGE;
        await this.write(interaction, `**角卡頭像預覽｜${index + 1}/${source.images.length}**\n位置：${image.cell}｜${image.kind === "cell" ? "儲存格圖片" : "浮動圖片"}\n確認是人物肖像後，再按「使用此頭像」。`, [
          { type: 1, components: [{ type: 3, custom_id: this.id({ ...bound, verb: "preview" }), options: source.images.slice(offset, offset + PAGE).map((img, i) => ({ label: `${offset + i + 1}｜${img.cell} ${img.kind === "cell" ? "儲存格" : "浮動"}`, value: String(offset + i), default: offset + i === index })) }] },
          row(this.button({ ...bound, verb: "previous-image" }, "上一張", 2, index === 0), this.button({ ...bound, verb: "next-image" }, "下一張", 2, index === source.images.length - 1), this.button({ ...bound, verb: "use-image" }, "使用此頭像", 3), this.button({ ...action, verb: "back" }, "返回")),
        ], image.url);
      } else if (action.verb === "use-image") {
        if (!action.previous || !action.image || !action.source) throw new Error("請重新預覽圖片。");
        const profile = { ...action.previous, avatarUrl: action.image.url, source: { ...action.source.source, imageId: action.image.id } };
        await this.store.put(owner, profile, action.previous); this.actions.delete(key);
        await this.panel(interaction, action, "已選用角卡頭像。之後會沿用該圖片位置。");
      } else await this.panel(interaction, { ...action, page: action.page + (action.verb === "prev" ? -1 : action.verb === "next" ? 1 : 0) });
    } catch (error) {
      // Before a modal response there is no defer; failures are private and never replace a public roleplay message.
      if (interaction.type === 3 && ["new", "edit", "coc", "dnd"].includes(action.verb)) await replyInteraction(this.app, interaction, [error instanceof Error ? error.message : "設定未完成，請稍後重試。"], true);
      else await this.write(interaction, error instanceof Error ? error.message : "設定未完成，請稍後重試。", [row(this.button({ ...action, verb: "back" }, "返回角色設定"))]);
    }
    return true;
  }
  private async panel(interaction: Context, state: { owner: string; scope: string; page: number; selected?: string }, notice = ""): Promise<void> {
    const profiles = await this.store.list(state.owner), page = Math.max(0, Math.min(state.page, Math.max(0, Math.ceil(profiles.length / PAGE) - 1)));
    const selected = profiles.find((p) => p.alias === state.selected) ?? profiles[page * PAGE];
    const bound = { ...state, page, selected: selected?.alias };
    const components: unknown[] = [];
    if (profiles.length) components.push({ type: 1, components: [{ type: 3, custom_id: this.id({ ...bound, verb: "choose" }), placeholder: "選擇要管理的呼叫詞", options: profiles.slice(page * PAGE, (page + 1) * PAGE).map((p) => ({ label: `${p.alias}｜${p.name}`.slice(0, 100), value: p.alias, default: p.alias === selected?.alias })) }] });
    components.push(row(this.button({ ...bound, verb: "edit", previous: selected }, "修改呼叫詞", 1, !selected), this.button({ ...bound, verb: "images" }, "角卡頭像", 2, !selected?.source), this.button({ ...bound, verb: "delete" }, "移除呼叫詞", 4, !selected)));
    components.push(row(this.button({ ...bound, verb: "new" }, "新增獨立 NPC")));
    if (profiles.length > PAGE) components.push(row(this.button({ ...bound, verb: "prev" }, "上一頁", 2, page === 0), this.button({ ...bound, verb: "next" }, "下一頁", 2, (page + 1) * PAGE >= profiles.length)));
    await this.write(interaction, [`**【pc 角色發言設定】**`, "設定綁你的 Discord 帳號，可跨伺服器使用；選單僅自己可見。", notice,
      selected ? `呼叫詞：${safe(selected.alias)}\n顯示名稱：${safe(selected.name)}\n用法：pc ${safe(selected.alias)} 發言內容` : "登記角卡後即可用角色名發言。呼叫詞與頭像可從角卡選單設定；/pc 角色名 呼叫詞 可改簡稱。",
      "只有 pc 呼叫詞 後面的文字會代言；不會自動轉換其他聊天。"].filter(Boolean).join("\n"), components, selected?.avatarUrl);
  }
  private button(action: Omit<Action, "expires">, label: string, style = 2, disabled = false) { return { type: 2, label, style, disabled, custom_id: this.id(action) }; }
  private id(action: Omit<Action, "expires">) { for (const [key, a] of this.actions) if (a.expires < Date.now()) this.actions.delete(key); const key = randomUUID(); this.actions.set(key, { ...action, expires: Date.now() + 15 * 60_000 }); return `pcprofile:${key}`; }
  private async write(interaction: Context, content: string, components: unknown[], avatar?: string) {
    await discordRequest(`/webhooks/${this.app}/${interaction.token}/messages/@original`, { method: "PATCH", body: { content, components, embeds: avatar ? [{ image: { url: avatar } }] : [], allowed_mentions: { parse: [] } } });
  }
}
function actor(i: Context) { const owner = i.member?.user?.id ?? i.user?.id; if (!owner) throw new Error("找不到使用者。"); return owner; }
function row(...components: unknown[]) { return { type: 1, components }; }
function fields(i: Context): Record<string, string> { const result: Record<string, string> = {}; for (const row of i.data?.components ?? []) for (const field of row.component ? [row.component] : row.components ?? []) result[field.custom_id] = field.value?.trim() ?? ""; return result; }
function safe(value: string) { return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replaceAll("@", "＠"); }
