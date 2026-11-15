import { randomUUID } from "node:crypto";
import type { CocHelpEntry, CocHelpIndex } from "../coc/help.ts";
import { formatPublicHelpEntry } from "../coc/help.ts";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";
import type { FeatureInteraction } from "../discord/feature-interactions.ts";
import {
  deferComponentUpdate,
  deferInteractionResponse,
  replyInteraction,
  replyInteractionData,
  sendChannelAttachment,
  sendInteractionFollowup,
  showInteractionModal,
  updateDeferredComponentMessage,
} from "../discord/rest.ts";
import { dx3Request, formatDx3Expression, formatDx3Result, runDx3Check, type Dx3CheckRequest } from "./checks.ts";

type Panel = {
  id: string;
  owner: string;
  guild?: string;
  channel?: string;
  request: Dx3CheckRequest;
  note?: string;
  revision: number;
  expires: number;
  result?: string;
};

type PublicHelpAction = { owner: string; entryKey: string; published: boolean; expires: number };

export class Dx3Interactions {
  private readonly panels = new Map<string, Panel>();
  private readonly helpActions = new Map<string, PublicHelpAction>();
  private readonly busy = new Set<string>();
  private readonly token: string;
  private readonly applicationId: string;
  private readonly help?: CocHelpIndex;
  private readonly random: RandomSource;

  constructor(
    token: string,
    applicationId: string,
    help?: CocHelpIndex,
    random: RandomSource = new CryptoRandomSource(),
  ) {
    this.token = token;
    this.applicationId = applicationId;
    this.help = help;
    this.random = random;
  }

  async open(interaction: FeatureInteraction, request: Dx3CheckRequest, note?: string): Promise<void> {
    const owner = actorId(interaction);
    const panel: Panel = {
      id: randomUUID(), owner, guild: interaction.guild_id, channel: interaction.channel_id,
      request: dx3Request(request), note: cleanNote(note), revision: 0, expires: Date.now() + 20 * 60_000,
    };
    this.cleanup();
    this.panels.set(panel.id, panel);
    await replyInteractionData(interaction, renderPanel(panel));
  }

  helpComponents(entry: CocHelpEntry, owner: string): unknown[] {
    this.cleanup();
    const id = randomUUID();
    this.helpActions.set(id, { owner, entryKey: entry.key, published: false, expires: Date.now() + 20 * 60_000 });
    return [row(button("公開這條規則", `dx3help:${id}`, 1))];
  }

  async handle(interaction: FeatureInteraction): Promise<boolean> {
    const custom = interaction.data?.custom_id;
    if (![3, 5].includes(interaction.type) || !custom) return false;
    if (custom.startsWith("dx3help:")) return this.handleHelp(interaction, custom.slice(8));
    if (!custom.startsWith("dx3:")) return false;
    const [, id, kind, revisionText] = custom.split(":");
    const panel = this.panels.get(id ?? "");
    const actor = actorId(interaction, false);
    const revision = Number(revisionText);
    if (!panel || panel.expires < Date.now() || actor !== panel.owner || panel.guild !== interaction.guild_id || panel.channel !== interaction.channel_id) {
      await replyInteraction(this.applicationId, interaction, ["這個 DX3 面板已過期或不是你的面板。"], true);
      return true;
    }
    if (revision !== panel.revision) {
      await replyInteraction(this.applicationId, interaction, ["這個按鈕已經更新；請使用面板上最新的按鈕。"], true);
      return true;
    }
    panel.expires = Date.now() + 20 * 60_000;
    if (kind === "edit" && interaction.type === 3) {
      await showInteractionModal(interaction, customId(panel, "submit"), "調整 DX3 判定", modalFields(panel));
      return true;
    }
    if (kind === "submit" && interaction.type === 5) {
      panel.request = dx3Request({
        dice: modalInteger(interaction, "dice", "骰數"),
        critical: modalInteger(interaction, "critical", "Critical 值"),
        modifier: modalInteger(interaction, "modifier", "修正值", true),
        ...optionalModalInteger(interaction, "target", "目標值"),
      });
      panel.note = cleanNote(modalValue(interaction, "note"));
      panel.result = undefined;
      panel.revision += 1;
      await deferInteractionResponse(interaction, false);
      const rendered = renderPanel(panel);
      await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
      return true;
    }
    if (kind !== "roll" || interaction.type !== 3) return false;
    await deferComponentUpdate(interaction);
    if (this.busy.has(panel.id)) {
      await updateDeferredComponentMessage(this.applicationId, interaction, "這個 DX3 面板正在擲骰，請稍候。", panelComponents(panel));
      return true;
    }
    this.busy.add(panel.id);
    try {
      panel.result = formatDx3Result(runDx3Check(panel.request, this.random), panel.note);
      panel.revision += 1;
      const rendered = renderPanel(panel);
      if (rendered.content.length <= 1_900) {
        await updateDeferredComponentMessage(this.applicationId, interaction, rendered.content, rendered.components);
      } else if (panel.channel) {
        await updateDeferredComponentMessage(this.applicationId, interaction, `${panelSummary(panel)}\n\n骰值過長，完整結果已附在一則文字檔訊息中。`, rendered.components);
        await sendChannelAttachment(this.token, panel.channel, "DX3 完整擲骰結果", "dx3-roll.txt", panel.result);
      } else {
        await updateDeferredComponentMessage(this.applicationId, interaction, "DX3 骰值過長，請減少骰數後重試。", rendered.components);
      }
    } finally {
      this.busy.delete(panel.id);
    }
    return true;
  }

  private async handleHelp(interaction: FeatureInteraction, id: string): Promise<boolean> {
    const action = this.helpActions.get(id);
    if (!action || action.expires < Date.now() || actorId(interaction, false) !== action.owner) {
      await replyInteraction(this.applicationId, interaction, ["這個 DX3 詞條操作已過期或不是你的操作。"], true);
      return true;
    }
    if (action.published) {
      await replyInteraction(this.applicationId, interaction, ["這條規則已經公開過了。"], true);
      return true;
    }
    const entry = this.help?.get(action.entryKey);
    if (!entry) throw new Error("DX3 規則詞條已不存在");
    await deferComponentUpdate(interaction);
    await sendInteractionFollowup(this.applicationId, interaction.token, formatPublicHelpEntry(entry));
    action.published = true;
    await updateDeferredComponentMessage(this.applicationId, interaction, interaction.message?.content ?? formatPublicHelpEntry(entry), [
      row({ ...button("已公開", `dx3help:${id}`, 1), disabled: true }),
    ]);
    return true;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [id, panel] of this.panels) if (panel.expires < now) this.panels.delete(id);
    for (const [id, action] of this.helpActions) if (action.expires < now) this.helpActions.delete(id);
  }
}

function renderPanel(panel: Panel): { content: string; components: unknown[] } {
  return { content: panel.result ? `${panelSummary(panel)}\n\n${panel.result}` : `${panelSummary(panel)}\n\n按「擲骰」執行；按「調整數值」會帶入目前數值供修改。`, components: panelComponents(panel) };
}

function panelSummary(panel: Panel): string {
  return [
    "**【DX3 判定面板】**",
    `骰式：${formatDx3Expression(panel.request)}`,
    `骰池：${panel.request.dice}D10｜Critical：${panel.request.critical}｜修正：${signed(panel.request.modifier)}｜目標：${panel.request.target ?? "未設定"}`,
    ...(panel.note ? [`備註：${safe(panel.note)}`] : []),
  ].join("\n");
}

function panelComponents(panel: Panel): unknown[] {
  return [row(button("擲骰", customId(panel, "roll"), 1), button("調整數值", customId(panel, "edit"), 2))];
}

function customId(panel: Panel, kind: "roll" | "edit" | "submit"): string {
  return `dx3:${panel.id}:${kind}:${panel.revision}`;
}

function modalFields(panel: Panel): unknown[] {
  return [
    field("dice", "骰數", String(panel.request.dice), true),
    field("critical", "Critical 值（2–10）", String(panel.request.critical), true),
    field("modifier", "修正值", String(panel.request.modifier), true),
    field("target", "目標值（可留空）", panel.request.target === undefined ? "" : String(panel.request.target), false),
    field("note", "備註（可留空）", panel.note ?? "", false, 100),
  ];
}

function field(custom_id: string, label: string, value: string, required: boolean, max_length = 20): unknown {
  return { type: 1, components: [{ type: 4, custom_id, label, value, style: 1, required, max_length }] };
}

function row(...components: unknown[]): unknown { return { type: 1, components }; }
function button(label: string, custom_id: string, style: number): Record<string, unknown> { return { type: 2, label, custom_id, style }; }

function actorId(interaction: FeatureInteraction, required = true): string {
  const id = interaction.member?.user?.id ?? interaction.user?.id;
  if (!id && required) throw new Error("無法辨識 Discord 使用者");
  return id ?? "";
}

function modalValue(interaction: FeatureInteraction, id: string): string | undefined {
  for (const row of interaction.data?.components ?? []) for (const item of row.components ?? []) if (item.custom_id === id) return item.value?.trim();
  return undefined;
}

function modalInteger(interaction: FeatureInteraction, id: string, label: string, signed = false): number {
  const value = modalValue(interaction, id) ?? "";
  if (!(signed ? /^[+-]?\d+$/u : /^\d+$/u).test(value) || !Number.isSafeInteger(Number(value))) throw new Error(`${label}必須是整數`);
  return Number(value);
}

function optionalModalInteger(interaction: FeatureInteraction, id: string, label: string): { target?: number } {
  const value = modalValue(interaction, id);
  return value ? { target: modalInteger(interaction, id, label, true) } : {};
}

function cleanNote(note?: string): string | undefined { return note?.normalize("NFKC").trim().slice(0, 100) || undefined; }
function signed(value: number): string { return value > 0 ? `+${value}` : String(value); }
function safe(value: string): string { return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
