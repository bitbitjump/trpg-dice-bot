import { randomUUID } from "node:crypto";
import { splitDiscordMessage } from "../engine.ts";
import type { CocHelpEntry, CocHelpIndex } from "../coc/help.ts";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";
import type { FeatureInteraction } from "../discord/feature-interactions.ts";
import {
  deferComponentUpdate,
  deferInteractionResponse,
  replyInteraction,
  replyInteractionData,
  sendInteractionFollowup,
  showInteractionModal,
  updateDeferredComponentMessage,
} from "../discord/rest.ts";
import {
  dndCheckRequest,
  dndDeathRequest,
  formatDndCheckResult,
  kindLabel,
  modeLabel,
  nextDndMode,
  runDndCheck,
  runDndDeath,
  versionLabel,
  type DndCheckRequest,
  type DndDeathRequest,
} from "./checks.ts";
import { dndGrowthSubclassOptions, formatDndGrowthView, type DndGrowthRequest, type DndGrowthView } from "./catalog.ts";
import {
  dndHelpDetails,
  formatDndHelpDetail,
  formatDndHelpSummary,
  formatDndPublicSummary,
} from "./help-presentation.ts";
import {
  dndMonsterHpLabel,
  dndMonsterHpProfiles,
  formatDndMonsterHp,
  isDndMonsterHpEntry,
  suggestDndMonsterHp,
  type DndMonsterHpProfile,
} from "./monster-hp.ts";

type CheckPanel = { type: "check"; id: string; owner: string; guild?: string; channel?: string; request: DndCheckRequest; note?: string; revision: number; expires: number; result?: string };
type DeathPanel = { type: "death"; id: string; owner: string; guild?: string; channel?: string; request: DndDeathRequest; revision: number; expires: number; last?: string; complete?: "stable" | "dead" | "revive" };
type CatalogPanel = { type: "catalog"; id: string; owner: string; guild?: string; channel?: string; pages: string[]; page: number; revision: number; expires: number };
type GrowthPanel = { type: "growth"; id: string; owner: string; guild?: string; channel?: string; request: DndGrowthRequest; view: DndGrowthView; page: number; revision: number; expires: number };
type MonsterHpPanel = { type: "monster-hp"; id: string; owner: string; guild?: string; channel?: string; entryKey: string; level: number; profile: DndMonsterHpProfile; adjustment: number; revision: number; expires: number };
type Panel = CheckPanel | DeathPanel | CatalogPanel | GrowthPanel | MonsterHpPanel;
type PublicHelpAction = { owner: string; entryKey: string; published: boolean; canViewDm: boolean; view: "summary" | "detail"; expires: number };
type HelpTopicAction = { owner: string; content: string; published: boolean; expires: number };
type CanViewDm = (interaction: FeatureInteraction, userId: string) => Promise<boolean>;

export class DndInteractions {
  private readonly panels = new Map<string, Panel>();
  private readonly helpActions = new Map<string, PublicHelpAction>();
  private readonly helpTopicActions = new Map<string, HelpTopicAction>();
  private readonly busy = new Set<string>();
  private readonly applicationId: string;
  private readonly help?: CocHelpIndex;
  private readonly random: RandomSource;
  private readonly canViewDm: CanViewDm;

  constructor(
    applicationId: string,
    help?: CocHelpIndex,
    random: RandomSource = new CryptoRandomSource(),
    canViewDm: CanViewDm = async () => true,
  ) {
    this.applicationId = applicationId;
    this.help = help;
    this.random = random;
    this.canViewDm = canViewDm;
  }

  async openCheck(interaction: FeatureInteraction, request: DndCheckRequest, note?: string): Promise<void> {
    const panel: CheckPanel = {
      type: "check", id: randomUUID(), owner: actorId(interaction), guild: interaction.guild_id, channel: interaction.channel_id,
      request: dndCheckRequest(request), note: cleanNote(note), revision: 0, expires: Date.now() + 20 * 60_000,
    };
    this.cleanup();
    this.panels.set(panel.id, panel);
    await replyInteractionData(interaction, renderCheck(panel));
  }

  async openDeath(interaction: FeatureInteraction, request: DndDeathRequest): Promise<void> {
    const panel: DeathPanel = {
      type: "death", id: randomUUID(), owner: actorId(interaction), guild: interaction.guild_id, channel: interaction.channel_id,
      request: dndDeathRequest(request), revision: 0, expires: Date.now() + 20 * 60_000,
    };
    this.cleanup();
    this.panels.set(panel.id, panel);
    await replyInteractionData(interaction, renderDeath(panel));
  }

  async openCatalog(interaction: FeatureInteraction, content: string): Promise<void> {
    const panel: CatalogPanel = {
      type: "catalog", id: randomUUID(), owner: actorId(interaction), guild: interaction.guild_id, channel: interaction.channel_id,
      pages: splitDiscordMessage(content, 1_700), page: 0, revision: 0, expires: Date.now() + 20 * 60_000,
    };
    this.cleanup();
    this.panels.set(panel.id, panel);
    await replyInteractionData(interaction, { ...renderCatalog(panel), flags: 64 });
  }

  async openGrowth(interaction: FeatureInteraction, request: DndGrowthRequest, deferred = false): Promise<void> {
    if (!this.help) throw new Error("D&D 升級資料尚未載入");
    const panel: GrowthPanel = {
      type: "growth", id: randomUUID(), owner: actorId(interaction), guild: interaction.guild_id, channel: interaction.channel_id,
      request, view: "summary", page: 0, revision: 0, expires: Date.now() + 20 * 60_000,
    };
    this.cleanup();
    this.panels.set(panel.id, panel);
    const rendered = this.renderGrowth(panel);
    if (deferred) await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
    else await replyInteractionData(interaction, { ...rendered, flags: 64 });
  }

  helpComponents(entry: CocHelpEntry, owner: string, canViewDm = false): unknown[] {
    this.cleanup();
    const id = randomUUID();
    this.helpActions.set(id, { owner, entryKey: entry.key, published: false, canViewDm, view: "summary", expires: Date.now() + 20 * 60_000 });
    return this.renderHelpComponents(id, entry, canViewDm);
  }

  helpTopicComponents(content: string, owner: string): unknown[] {
    this.cleanup();
    const id = randomUUID();
    const action: HelpTopicAction = { owner, content, published: false, expires: Date.now() + 20 * 60_000 };
    this.helpTopicActions.set(id, action);
    return this.renderHelpTopicComponents(id, action);
  }

  async handle(interaction: FeatureInteraction): Promise<boolean> {
    const custom = interaction.data?.custom_id;
    if (![3, 5].includes(interaction.type) || !custom) return false;
    if (custom.startsWith("ddtopic:")) return this.handleHelpTopic(interaction, custom.slice(8));
    if (custom.startsWith("ddhelp:")) return this.handleHelp(interaction, custom.slice(7));
    if (!custom.startsWith("ddc:") && !custom.startsWith("ddd:") && !custom.startsWith("ddq:") && !custom.startsWith("ddg:") && !custom.startsWith("ddh:")) return false;
    const [, id, action, revisionText] = custom.split(":");
    const panel = this.panels.get(id ?? "");
    if (!panel || panel.expires < Date.now() || actorId(interaction, false) !== panel.owner || panel.guild !== interaction.guild_id || panel.channel !== interaction.channel_id) {
      await replyInteraction(this.applicationId, interaction, ["這個 D&D 面板已過期或不是你的面板。"], true);
      return true;
    }
    if (Number(revisionText) !== panel.revision) {
      await replyInteraction(this.applicationId, interaction, ["面板已經更新；請使用最新的按鈕。"], true);
      return true;
    }
    panel.expires = Date.now() + 20 * 60_000;
    if (panel.type === "check") return this.handleCheck(interaction, panel, action ?? "");
    if (panel.type === "death") return this.handleDeath(interaction, panel, action ?? "");
    if (panel.type === "catalog") return this.handleCatalog(interaction, panel, action ?? "");
    if (panel.type === "growth") return this.handleGrowth(interaction, panel, action ?? "");
    return this.handleMonsterHp(interaction, panel, action ?? "");
  }

  private async handleCheck(interaction: FeatureInteraction, panel: CheckPanel, action: string): Promise<boolean> {
    if (action === "edit" && interaction.type === 3) {
      await showInteractionModal(interaction, customId(panel, "submit"), "調整 D&D 判定", checkFields(panel));
      return true;
    }
    if (action === "submit" && interaction.type === 5) {
      const dc = modalValue(interaction, "dc");
      panel.request = dndCheckRequest({ ...panel.request,
        ability: modalInteger(interaction, "ability", "屬性修正"),
        proficiency: modalInteger(interaction, "proficiency", "熟練加值"),
        other: modalInteger(interaction, "other", "其他修正"),
        ...(dc ? { dc: modalInteger(interaction, "dc", panel.request.kind === "attack" ? "AC" : "DC") } : { dc: undefined }),
      });
      panel.note = cleanNote(modalValue(interaction, "note"));
      panel.result = undefined;
      panel.revision += 1;
      await deferComponentUpdate(interaction);
      const rendered = renderCheck(panel);
      await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
      return true;
    }
    if (action === "mode" && interaction.type === 3) {
      panel.request = dndCheckRequest({ ...panel.request, mode: nextDndMode(panel.request.mode) });
      panel.result = undefined;
      panel.revision += 1;
      await deferComponentUpdate(interaction);
      const rendered = renderCheck(panel);
      await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
      return true;
    }
    if (action !== "roll" || interaction.type !== 3) return false;
    await deferComponentUpdate(interaction);
    if (this.busy.has(panel.id)) return true;
    this.busy.add(panel.id);
    try {
      panel.result = formatDndCheckResult(runDndCheck(panel.request, this.random), panel.note);
      panel.revision += 1;
      const rendered = renderCheck(panel);
      await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
    } finally { this.busy.delete(panel.id); }
    return true;
  }

  private async handleDeath(interaction: FeatureInteraction, panel: DeathPanel, action: string): Promise<boolean> {
    if (interaction.type !== 3 || !["roll", "reset", "mode"].includes(action)) return false;
    await deferComponentUpdate(interaction);
    if (action === "reset") {
      panel.request = dndDeathRequest({ ...panel.request, successes: 0, failures: 0 });
      panel.last = undefined;
      panel.complete = undefined;
    } else if (action === "mode") {
      panel.request = dndDeathRequest({ ...panel.request, mode: nextDndMode(panel.request.mode) });
      panel.last = undefined;
    } else {
      if (panel.complete) return true;
      const result = runDndDeath(panel.request, this.random);
      panel.request = dndDeathRequest({ ...panel.request, successes: result.successes, failures: result.failures });
      const outcome = ({ revive: "自然 20：恢復 1 HP 並恢復意識", dead: "累積三次失敗：角色死亡", stable: "累積三次成功：狀態穩定", success: "成功一次", failure: "失敗一次", "double-failure": "自然 1：失敗兩次" } as const)[result.outcome as keyof typeof outcomeLabels];
      panel.last = `D20：${result.values.join("、")} → **${result.selected}**｜${outcome}`;
      if (["stable", "dead", "revive"].includes(result.outcome)) panel.complete = result.outcome as DeathPanel["complete"];
    }
    panel.revision += 1;
    const rendered = renderDeath(panel);
    await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
    return true;
  }

  private async handleCatalog(interaction: FeatureInteraction, panel: CatalogPanel, action: string): Promise<boolean> {
    if (interaction.type !== 3 || !["previous", "next"].includes(action)) return false;
    panel.page = Math.max(0, Math.min(panel.pages.length - 1, panel.page + (action === "next" ? 1 : -1)));
    panel.revision += 1;
    await deferComponentUpdate(interaction);
    const rendered = renderCatalog(panel);
    await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
    return true;
  }

  private async handleGrowth(interaction: FeatureInteraction, panel: GrowthPanel, action: string): Promise<boolean> {
    if (action === "edit" && interaction.type === 3) {
      await showInteractionModal(interaction, customId(panel, "submit"), "調整 D&D 升級角色", growthFields(panel));
      return true;
    }
    if (action === "submit" && interaction.type === 5) {
      const level = modalInteger(interaction, "level", "目標等級");
      if (level < 1 || level > 20) throw new Error("目標等級必須是 1–20。");
      panel.request = {
        ...panel.request,
        className: requiredModalValue(interaction, "class", "職業"),
        level,
        subclass: modalValue(interaction, "subclass") || undefined,
        species: requiredModalValue(interaction, "species", "種族"),
        background: modalValue(interaction, "background") || undefined,
      };
      formatDndGrowthView(this.help!, panel.request, "summary");
      panel.view = "summary";
      panel.page = 0;
      panel.revision += 1;
      await deferComponentUpdate(interaction);
      const rendered = this.renderGrowth(panel);
      await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
      return true;
    }
    if (interaction.type !== 3) return false;
    if (action === "version") panel.request = { ...panel.request, version: panel.request.version === "2024" ? "2014" : "2024" };
    else if (action === "subclass-select") {
      const selected = interaction.data?.values?.[0];
      if (!selected) throw new Error("請選擇職業分支");
      panel.request = { ...panel.request, subclass: selected };
      panel.view = "summary";
    }
    else if (["summary", "spells", "feats", "subclasses"].includes(action)) panel.view = action as DndGrowthView;
    else if (action === "previous") panel.page -= 1;
    else if (action === "next") panel.page += 1;
    else return false;
    panel.revision += 1;
    if (!["previous", "next"].includes(action)) panel.page = 0;
    await deferComponentUpdate(interaction);
    const rendered = this.renderGrowth(panel);
    await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
    return true;
  }

  private async handleMonsterHp(interaction: FeatureInteraction, panel: MonsterHpPanel, action: string): Promise<boolean> {
    const entry = this.help?.get(panel.entryKey);
    if (!entry || !isDndMonsterHpEntry(entry)) throw new Error("找不到可調整的 D&D 生物詞條");
    if (action === "edit" && interaction.type === 3) {
      const hp = Math.max(1, suggestDndMonsterHp(panel.level, panel.profile).hp + panel.adjustment);
      await showInteractionModal(interaction, customId(panel, "submit"), `調整${dndMonsterHpLabel(entry)}`, [
        field("level", "戰鬥等級（1–20）", String(panel.level), true, 2),
        field("hp", "本場採用最大 HP", String(hp), true, 4),
      ]);
      return true;
    }
    if (action === "submit" && interaction.type === 5) {
      const level = modalInteger(interaction, "level", "戰鬥等級");
      if (level < 1 || level > 20) throw new Error("怪物戰鬥等級必須是 1–20。");
      const hp = modalInteger(interaction, "hp", "最大 HP");
      if (hp < 1 || hp > 9_999) throw new Error("最大 HP 必須是 1–9999。");
      panel.level = level;
      panel.adjustment = hp - suggestDndMonsterHp(level, panel.profile).hp;
    } else if (interaction.type === 3 && action === "level") {
      const level = Number(interaction.data?.values?.[0]);
      if (!Number.isInteger(level) || level < 1 || level > 20) throw new Error("請選擇 1–20 的戰鬥等級。");
      panel.level = level;
    } else if (interaction.type === 3 && action === "profile") {
      const profile = interaction.data?.values?.[0] as DndMonsterHpProfile | undefined;
      if (!profile || !dndMonsterHpProfiles().some((item) => item.value === profile)) throw new Error("請選擇有效的體魄基準。");
      panel.profile = profile;
    } else if (interaction.type === 3 && action === "reset") {
      panel.adjustment = 0;
    } else if (interaction.type === 3 && /^adjust-[+-]?\d+$/u.test(action)) {
      panel.adjustment += Number(action.slice(7));
    } else return false;
    panel.revision += 1;
    await deferComponentUpdate(interaction);
    const rendered = this.renderMonsterHp(panel, entry);
    await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
    return true;
  }

  private renderMonsterHp(panel: MonsterHpPanel, entry: CocHelpEntry): { content: string; components: unknown[] } {
    const profiles = dndMonsterHpProfiles();
    return {
      content: formatDndMonsterHp(entry, panel.level, panel.profile, panel.adjustment),
      components: [
        row({
          type: 3, custom_id: customId(panel, "level"), placeholder: "選擇戰鬥等級", min_values: 1, max_values: 1,
          options: Array.from({ length: 20 }, (_, index) => ({ label: `${index + 1} 級`, value: String(index + 1), default: panel.level === index + 1 })),
        }),
        row({
          type: 3, custom_id: customId(panel, "profile"), placeholder: "選擇體魄基準", min_values: 1, max_values: 1,
          options: profiles.map((item) => ({ label: item.label, value: item.value, description: item.description, default: panel.profile === item.value })),
        }),
        row(
          button("HP −10", customId(panel, "adjust--10"), 2),
          button("HP −1", customId(panel, "adjust--1"), 2),
          button("HP +1", customId(panel, "adjust-1"), 2),
          button("HP +10", customId(panel, "adjust-10"), 2),
          button("手動輸入", customId(panel, "edit"), 1),
        ),
        row(button("重設本場調整", customId(panel, "reset"), 4)),
      ],
    };
  }

  private renderGrowth(panel: GrowthPanel): { content: string; components: unknown[] } {
    const pages = splitDiscordMessage(formatDndGrowthView(this.help!, panel.request, panel.view), 1_550);
    panel.page = Math.max(0, Math.min(pages.length - 1, panel.page));
    const footer = pages.length > 1 ? `\n\n— 第 ${panel.page + 1}／${pages.length} 頁 —` : "";
    const components = [
      row(button("調整角色", customId(panel, "edit"), 2), button(`切換為 ${panel.request.version === "2024" ? "2014 舊版" : "2024 新版"}`, customId(panel, "version"), 2)),
      row(
        { ...button("本級摘要", customId(panel, "summary"), panel.view === "summary" ? 1 : 2), disabled: panel.view === "summary" },
        { ...button("可用法術", customId(panel, "spells"), panel.view === "spells" ? 1 : 2), disabled: panel.view === "spells" },
        { ...button("專長", customId(panel, "feats"), panel.view === "feats" ? 1 : 2), disabled: panel.view === "feats" },
        { ...button("職業分支", customId(panel, "subclasses"), panel.view === "subclasses" ? 1 : 2), disabled: panel.view === "subclasses" },
      ),
    ];
    const subclassOptions = panel.view === "subclasses" ? dndGrowthSubclassOptions(this.help!, panel.request) : [];
    if (subclassOptions.length) components.push(row({
      type: 3, custom_id: customId(panel, "subclass-select"), placeholder: "選擇後套用到升級面板", min_values: 1, max_values: 1, options: subclassOptions,
    }));
    if (pages.length > 1) components.push(row(
      { ...button("上一頁", customId(panel, "previous"), 2), disabled: panel.page === 0 },
      { ...button("下一頁", customId(panel, "next"), 1), disabled: panel.page === pages.length - 1 },
    ));
    return { content: pages[panel.page]! + footer, components };
  }

  private async handleHelp(interaction: FeatureInteraction, value: string): Promise<boolean> {
    const [id, command = "public"] = value.split(":");
    const action = this.helpActions.get(id);
    if (!action || action.expires < Date.now() || actorId(interaction, false) !== action.owner) {
      await replyInteraction(this.applicationId, interaction, ["這個 D&D 詞條操作已過期或不是你的操作。"], true);
      return true;
    }
    const entry = this.help?.get(action.entryKey);
    if (!entry) throw new Error("D&D 規則詞條已不存在");
    action.expires = Date.now() + 20 * 60_000;
    if (command === "detail") {
      const selected = Number(interaction.data?.values?.[0]);
      const detail = dndHelpDetails(entry)[selected];
      if (!detail) throw new Error("找不到這項 D&D 特性");
      action.view = "detail";
      await deferComponentUpdate(interaction);
      await updateDeferredComponentMessage(this.applicationId, interaction, formatDndHelpDetail(entry, detail), this.renderHelpComponents(id, entry, action.canViewDm));
      return true;
    }
    if (command === "summary") {
      action.view = "summary";
      await deferComponentUpdate(interaction);
      await updateDeferredComponentMessage(this.applicationId, interaction, formatDndHelpSummary(entry), this.renderHelpComponents(id, entry, action.canViewDm));
      return true;
    }
    if (command === "dm") {
      if (!action.canViewDm || !isDndMonsterHpEntry(entry) || !await this.canViewDm(interaction, action.owner)) {
        await replyInteraction(this.applicationId, interaction, ["你目前不能使用這筆生物的 DM 怪物血量面板。"], true);
        return true;
      }
      const panel: MonsterHpPanel = {
        type: "monster-hp", id: randomUUID(), owner: action.owner, guild: interaction.guild_id, channel: interaction.channel_id,
        entryKey: entry.key, level: 1, profile: "standard", adjustment: 0, revision: 0, expires: Date.now() + 20 * 60_000,
      };
      this.panels.set(panel.id, panel);
      await deferInteractionResponse(interaction, true);
      const rendered = this.renderMonsterHp(panel, entry);
      await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
      return true;
    }
    if (action.published) {
      await replyInteraction(this.applicationId, interaction, ["這條規則已經公開過了。"], true);
      return true;
    }
    await deferComponentUpdate(interaction);
    await sendInteractionFollowup(this.applicationId, interaction.token, formatDndPublicSummary(entry));
    action.published = true;
    await updateDeferredComponentMessage(this.applicationId, interaction, interaction.message?.content ?? formatDndHelpSummary(entry), this.renderHelpComponents(id, entry, action.canViewDm));
    return true;
  }

  private async handleHelpTopic(interaction: FeatureInteraction, value: string): Promise<boolean> {
    const [id, command] = value.split(":");
    const action = this.helpTopicActions.get(id ?? "");
    if (!action || action.expires < Date.now() || actorId(interaction, false) !== action.owner) {
      await replyInteraction(this.applicationId, interaction, ["這個 D&D 主條目已過期或不是你的操作。"], true);
      return true;
    }
    if (command !== "public") return false;
    if (action.published) {
      await replyInteraction(this.applicationId, interaction, ["這條主題導覽已經公開過了。"], true);
      return true;
    }
    await deferComponentUpdate(interaction);
    await sendInteractionFollowup(this.applicationId, interaction.token, action.content);
    action.published = true;
    action.expires = Date.now() + 20 * 60_000;
    await updateDeferredComponentMessage(this.applicationId, interaction, interaction.message?.content ?? action.content, this.renderHelpTopicComponents(id!, action));
    return true;
  }

  private renderHelpTopicComponents(id: string, action: HelpTopicAction): unknown[] {
    return [row({ ...button(action.published ? "已公開" : "公開這條規則", `ddtopic:${id}:public`, 1), disabled: action.published })];
  }

  private renderHelpComponents(id: string, entry: CocHelpEntry, canViewDm: boolean): unknown[] {
    const action = this.helpActions.get(id);
    const details = dndHelpDetails(entry);
    const components: unknown[] = [];
    if (details.length) components.push(row({
      type: 3,
      custom_id: `ddhelp:${id}:detail`,
      placeholder: "選一項特性查看詳細",
      min_values: 1,
      max_values: 1,
      options: details.map((detail, index) => ({ label: detail.label.slice(0, 100), value: String(index) })),
    }));
    const buttons: unknown[] = [
      { ...button(action?.published ? "已公開" : "公開這條規則", `ddhelp:${id}:public`, 1), disabled: Boolean(action?.published) },
    ];
    if (action?.view === "detail") buttons.push(button("回到摘要", `ddhelp:${id}:summary`, 2));
    if (canViewDm && isDndMonsterHpEntry(entry)) buttons.push(button(`DM：${dndMonsterHpLabel(entry)}`, `ddhelp:${id}:dm`, 2));
    components.push(row(...buttons));
    return components;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [id, panel] of this.panels) if (panel.expires < now) this.panels.delete(id);
    for (const [id, action] of this.helpActions) if (action.expires < now) this.helpActions.delete(id);
    for (const [id, action] of this.helpTopicActions) if (action.expires < now) this.helpTopicActions.delete(id);
  }
}

const outcomeLabels = { revive: "", dead: "", stable: "", success: "", failure: "", "double-failure": "" } as const;

function renderCheck(panel: CheckPanel): { content: string; components: unknown[] } {
  const summary = [
    `**【D&D ${versionLabel(panel.request.version)}｜${kindLabel(panel.request.kind)}面板】**`,
    `模式：${modeLabel(panel.request.mode)}｜屬性：${signed(panel.request.ability)}｜熟練：${signed(panel.request.proficiency)}｜其他：${signed(panel.request.other)}`,
    `目標：${panel.request.kind === "initiative" ? "無" : panel.request.dc === undefined ? "未設定" : `${panel.request.kind === "attack" ? "AC" : "DC"} ${panel.request.dc}`}`,
    ...(panel.note ? [`備註：${safe(panel.note)}`] : []),
  ].join("\n");
  return { content: panel.result ? `${summary}\n\n${panel.result}` : `${summary}\n\n按「擲骰」執行；調整時會預填目前數值。`, components: checkComponents(panel) };
}

function renderDeath(panel: DeathPanel): { content: string; components: unknown[] } {
  const marks = (filled: number) => `${"●".repeat(filled)}${"○".repeat(3 - filled)}`;
  return {
    content: [
      `**【D&D ${versionLabel(panel.request.version)}｜死亡豁免面板】**`,
      `模式：${modeLabel(panel.request.mode)}`,
      `成功：${marks(panel.request.successes)} ${panel.request.successes}/3`,
      `失敗：${marks(panel.request.failures)} ${panel.request.failures}/3`,
      ...(panel.last ? ["", panel.last] : []),
    ].join("\n"),
    components: [row(
      { ...button(panel.complete ? "本次已結束" : "擲死亡豁免", customId(panel, "roll"), 1), disabled: Boolean(panel.complete) },
      button("切換優劣勢", customId(panel, "mode"), 2),
      button("重設", customId(panel, "reset"), 4),
    )],
  };
}

function renderCatalog(panel: CatalogPanel): { content: string; components: unknown[] } {
  const footer = panel.pages.length > 1 ? `\n\n— 第 ${panel.page + 1}／${panel.pages.length} 頁 —` : "";
  return {
    content: panel.pages[panel.page]! + footer,
    components: panel.pages.length > 1 ? [row(
      { ...button("上一頁", customId(panel, "previous"), 2), disabled: panel.page === 0 },
      { ...button("下一頁", customId(panel, "next"), 1), disabled: panel.page === panel.pages.length - 1 },
    )] : [],
  };
}

function checkComponents(panel: CheckPanel): unknown[] {
  return [row(button("擲骰", customId(panel, "roll"), 1), button("調整數值", customId(panel, "edit"), 2), button("切換優劣勢", customId(panel, "mode"), 2))];
}
function customId(panel: Panel, action: string): string { return `${panel.type === "check" ? "ddc" : panel.type === "death" ? "ddd" : panel.type === "growth" ? "ddg" : panel.type === "monster-hp" ? "ddh" : "ddq"}:${panel.id}:${action}:${panel.revision}`; }
function checkFields(panel: CheckPanel): unknown[] { return [
  field("ability", "屬性修正", String(panel.request.ability), true),
  field("proficiency", "熟練加值（未熟練填 0）", String(panel.request.proficiency), true),
  field("other", "其他修正", String(panel.request.other), true),
  field("dc", `${panel.request.kind === "attack" ? "AC" : "DC"}（可留空）`, panel.request.dc === undefined ? "" : String(panel.request.dc), false),
  field("note", "技能／武器／備註（可留空）", panel.note ?? "", false, 100),
]; }
function growthFields(panel: GrowthPanel): unknown[] { return [
  field("class", "職業", panel.request.className ?? "", true, 100),
  field("level", "升到的職業等級（1–20）", panel.request.level === undefined ? "" : String(panel.request.level), true, 2),
  field("subclass", "職業分支（可留空）", panel.request.subclass ?? "", false, 100),
  field("species", "種族", panel.request.species ?? "", true, 100),
  field("background", "背景（可留空）", panel.request.background ?? "", false, 100),
]; }
function field(custom_id: string, label: string, value: string, required: boolean, max_length = 20): unknown { return { type: 1, components: [{ type: 4, custom_id, label, value, style: 1, required, max_length }] }; }
function row(...components: unknown[]): unknown { return { type: 1, components }; }
function button(label: string, custom_id: string, style: number): Record<string, unknown> { return { type: 2, label, custom_id, style }; }
function actorId(interaction: FeatureInteraction, required = true): string { const id = interaction.member?.user?.id ?? interaction.user?.id; if (!id && required) throw new Error("無法辨識 Discord 使用者"); return id ?? ""; }
function modalValue(interaction: FeatureInteraction, id: string): string | undefined { for (const row of interaction.data?.components ?? []) for (const item of row.components ?? []) if (item.custom_id === id) return item.value?.trim(); return undefined; }
function requiredModalValue(interaction: FeatureInteraction, id: string, label: string): string { const value = modalValue(interaction, id); if (!value) throw new Error(`${label}不可空白`); return value.normalize("NFKC").slice(0, 100); }
function modalInteger(interaction: FeatureInteraction, id: string, label: string): number { const value = modalValue(interaction, id) ?? ""; if (!/^[+-]?\d+$/u.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(`${label}必須是整數`); return Number(value); }
function cleanNote(note?: string): string | undefined { return note?.normalize("NFKC").trim().slice(0, 100) || undefined; }
function signed(value: number): string { return value > 0 ? `+${value}` : String(value); }
function safe(value: string): string { return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
