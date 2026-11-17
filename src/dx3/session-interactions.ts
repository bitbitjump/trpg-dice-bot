import { randomUUID } from "node:crypto";
import type { FeatureInteraction } from "../discord/feature-interactions.ts";
import {
  deferComponentUpdate,
  deferInteractionResponse,
  discordRequest,
  editDiscordMessage,
  replyInteraction,
  sendChannelAttachment,
  sendInteractionFollowup,
  showInteractionModal,
  updateDeferredComponentMessage,
} from "../discord/rest.ts";
import type { TrpgService } from "../trpg/service.ts";
import type { TrpgSession } from "../trpg/types.ts";
import { formatDx3Expression, formatDx3Result, parseDx3Expression } from "./checks.ts";
import {
  Dx3SessionService,
  formatDx3Player,
  type Dx3Combo,
  type Dx3Lois,
  type Dx3PlayerState,
} from "./session.ts";

type View = "status" | "combo" | "lois" | "backtrack";
type Action = {
  guild: string;
  scope: string;
  channel: string;
  session?: string;
  owner?: string;
  kind: string;
  view?: View;
  comboId?: string;
  loisId?: string;
  expires: number;
};

const PAGE_SIZE = 4;

export class Dx3SessionInteractions {
  private readonly service: Dx3SessionService;
  private readonly actions = new Map<string, Action>();
  private readonly lastPublished = new Map<string, string>();
  private readonly token: string;
  private readonly applicationId: string;
  private readonly trpg: TrpgService;

  constructor(
    token: string,
    applicationId: string,
    trpg: TrpgService,
  ) {
    this.token = token;
    this.applicationId = applicationId;
    this.service = new Dx3SessionService(trpg);
    this.trpg = trpg;
  }

  async showStatus(interaction: FeatureInteraction): Promise<void> {
    const { guild, channel } = context(interaction);
    await deferInteractionResponse(interaction, false);
    try {
      const session = await this.requireSession(guild, channel);
      const content = this.publicStatus(session, 0);
      await updateDeferredComponentMessage(this.applicationId, interaction, content, this.publicComponents(guild, session, channel, 0));
      const message = await discordRequest<{ id: string }>(`/webhooks/${this.applicationId}/${interaction.token}/messages/@original`);
      await this.trpg.mutateSession(guild, session.scopeId, (current) => {
        if (current.sessionId !== session.sessionId) throw new Error("團務已變更");
        current.statusPanel = { channelId: channel, messageId: message.id };
      });
      this.lastPublished.set(`${guild}:${session.scopeId}`, `${message.id}:${content}`);
    } catch (error) {
      await updateDeferredComponentMessage(this.applicationId, interaction, message(error), []);
    }
  }

  async openPersonal(interaction: FeatureInteraction, view: View): Promise<void> {
    const { guild, channel, actor } = context(interaction);
    await deferInteractionResponse(interaction, true);
    try {
      const session = await this.requireSession(guild, channel);
      const player = await this.service.getPlayer(guild, session.scopeId, actor);
      const action: Action = { guild, scope: session.scopeId, channel, session: session.sessionId, owner: actor, kind: "tab", view, expires: Date.now() + 20 * 60_000 };
      await this.renderDeferred(interaction, action, player, view);
    } catch (error) {
      await updateDeferredComponentMessage(this.applicationId, interaction, message(error), []);
    }
  }

  async refresh(guild: string, scope: string): Promise<void> {
    const session = await this.trpg.getSession(guild, scope);
    if (!session?.statusPanel || session.system !== "dx3") return;
    const content = this.publicStatus(session, 0);
    const signature = `${session.statusPanel.messageId}:${content}`;
    if (this.lastPublished.get(`${guild}:${scope}`) === signature) return;
    await editDiscordMessage(this.token, session.statusPanel.channelId, session.statusPanel.messageId, {
      content,
      components: this.publicComponents(guild, session, session.statusPanel.channelId, 0),
      allowed_mentions: { parse: [] },
    });
    this.lastPublished.set(`${guild}:${scope}`, signature);
  }

  async handle(interaction: FeatureInteraction): Promise<boolean> {
    const customId = interaction.data?.custom_id;
    if (![3, 5].includes(interaction.type) || !customId?.startsWith("dx3session:")) return false;
    const action = this.actions.get(customId.slice("dx3session:".length));
    const actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!action || action.expires < Date.now() || !actor || action.guild !== interaction.guild_id || action.channel !== interaction.channel_id
      || action.owner && action.owner !== actor) {
      await replyInteraction(this.applicationId, interaction, ["這個 DX3 操作已過期、位置不符或不是你的面板。"], true);
      return true;
    }
    try {
      const session = await this.requireSession(action.guild, action.scope);
      if (session.sessionId !== action.session) throw new Error("團務已變更，請重新開啟面板");
      if (interaction.type === 3 && modalKind(action.kind)) {
        await this.openModal(interaction, action, actor);
        return true;
      }
      if (interaction.type === 5) {
        await deferComponentUpdate(interaction);
        await this.submitModal(interaction, action, actor);
        await this.refresh(action.guild, action.scope);
        return true;
      }
      if (action.kind === "self") {
        await deferInteractionResponse(interaction, true);
        const player = await this.service.getPlayer(action.guild, action.scope, actor);
        await this.renderDeferred(interaction, action, player, "status");
        return true;
      }
      await deferComponentUpdate(interaction);
      const player = await this.service.getPlayer(action.guild, action.scope, actor);
      let view = action.view ?? "status";
      let notice: string | undefined;
      let comboId = action.comboId;
      let loisId = action.loisId;
      if (action.kind === "tab") view = action.view ?? "status";
      else if (action.kind === "page") {
        const page = Number(interaction.data?.values?.[0] ?? "0");
        const content = this.publicStatus(session, page);
        await updateDeferredComponentMessage(this.applicationId, interaction, content, this.publicComponents(action.guild, session, action.channel, page));
        return true;
      } else if (action.kind === "scene") {
        const result = await this.service.enterScene(action.guild, action.scope, actor);
        notice = `登場侵蝕：1D10 → ${result.value}｜${result.oldEncroachment}% → ${result.newEncroachment}%`;
        await this.publish(interaction, action, `**【DX3 登場】**\n<@${actor}>：1D10 → ${result.value}\n侵蝕率：${result.oldEncroachment}% → ${result.newEncroachment}%`);
      } else if (action.kind === "combo-select") comboId = interaction.data?.values?.[0];
      else if (action.kind === "combo-use") {
        const used = await this.service.useCombo(action.guild, action.scope, actor, required(action.comboId));
        const result = `${formatDx3Result(used.result, used.combo.name)}\n侵蝕率：${used.oldEncroachment}% + ${used.combo.encroachmentCost} → ${used.newEncroachment}%`;
        notice = `已公開 Combo「${safe(used.combo.name)}」的判定。達成值 ${used.result.achieved}；侵蝕率 ${used.oldEncroachment}% → ${used.newEncroachment}%。`;
        await this.publish(interaction, action, `<@${actor}>\n${result}`, "dx3-combo-roll.txt");
        comboId = used.combo.id;
      } else if (action.kind === "combo-delete") {
        await this.service.removeCombo(action.guild, action.scope, actor, required(action.comboId));
        notice = "已刪除 Combo。";
        comboId = undefined;
      } else if (action.kind === "lois-select") loisId = interaction.data?.values?.[0];
      else if (action.kind === "lois-titus") {
        await this.service.changeLois(action.guild, action.scope, actor, required(action.loisId), "titus");
        notice = "已將 Lois 轉為 Titus。";
        loisId = action.loisId;
      } else if (action.kind === "lois-remove") {
        await this.service.changeLois(action.guild, action.scope, actor, required(action.loisId), "remove");
        notice = "已移除這筆 Lois／Titus。";
        loisId = undefined;
      } else if (action.kind.startsWith("backtrack-")) {
        const mode = action.kind.slice("backtrack-".length) as "normal" | "double" | "additional";
        const result = await this.service.backtrack(action.guild, action.scope, actor, mode);
        notice = `Backtrack ${result.dice}D10：${result.values.join("、")} → ${result.values.reduce((sum, value) => sum + value, 0)}\n侵蝕率：${result.oldEncroachment}% → ${result.newEncroachment}%｜**${result.returned ? "回歸成功" : "仍超過 99%"}**`;
        await this.publish(interaction, action, `<@${actor}>\n**【DX3 Backtrack】**\n${notice}`, "dx3-backtrack.txt");
        view = "backtrack";
      } else throw new Error("不支援的 DX3 面板操作");
      const live = await this.service.getPlayer(action.guild, action.scope, actor);
      await this.renderComponent(interaction, action, live, view, { notice, comboId, loisId });
      await this.refresh(action.guild, action.scope);
    } catch (error) {
      await updateDeferredComponentMessage(this.applicationId, interaction, message(error), []);
    }
    return true;
  }

  private async openModal(interaction: FeatureInteraction, action: Action, actor: string): Promise<void> {
    const player = await this.service.getPlayer(action.guild, action.scope, actor);
    if (action.kind === "edit") {
      await showInteractionModal(interaction, this.id({ ...action, kind: "edit-submit", owner: actor }), "DX3 角色狀態", [
        field("name", "角色名稱（可留空）", player.characterName ?? "", false, 100),
        field("hp", "目前 HP（可留空）", value(player.hpCurrent), false),
        field("hpmax", "最大 HP（可留空）", value(player.hpMax), false),
        field("action", "行動值（可留空）", value(player.actionValue), false),
        field("encroachment", "侵蝕率", value(player.encroachment), true),
      ]);
      return;
    }
    if (action.kind === "encroachment") {
      await showInteractionModal(interaction, this.id({ ...action, kind: "encroachment-submit", owner: actor }), "調整侵蝕率", [
        field("delta", "增減值（例如 4 或 -2）", "0", true),
      ]);
      return;
    }
    if (action.kind === "combo-add" || action.kind === "combo-edit") {
      const combo = action.kind === "combo-edit" ? player.combos.find((item) => item.id === action.comboId) : undefined;
      if (action.kind === "combo-edit" && !combo) throw new Error("找不到這個 Combo");
      await showInteractionModal(interaction, this.id({ ...action, kind: "combo-submit", owner: actor, comboId: combo?.id }), combo ? "編輯 DX3 Combo" : "新增 DX3 Combo", [
        field("name", "Combo 名稱", combo?.name ?? "", true, 100),
        field("expression", "骰式（例如 10DX+5@8>=20）", combo ? formatDx3Expression(combo) : "1DX@10", true, 100),
        field("cost", "侵蝕值", value(combo?.encroachmentCost) || "0", true),
        field("attack", "攻擊力（非攻擊可留空）", value(combo?.attackPower), false),
        field("note", "備註（可留空）", combo?.note ?? "", false, 100),
      ]);
      return;
    }
    if (action.kind === "lois-add") {
      await showInteractionModal(interaction, this.id({ ...action, kind: "lois-submit", owner: actor }), "新增 Lois", [
        field("name", "對象／名稱", "", true, 100),
        field("relation", "關係（可留空）", "", false, 50),
        field("positive", "正面感情（可留空）", "", false, 50),
        field("negative", "負面感情（可留空）", "", false, 50),
        field("dominant", "表意：正 或 負（可留空）", "", false, 1),
      ]);
      return;
    }
    if (action.kind === "lois-sublimate") {
      await showInteractionModal(interaction, this.id({ ...action, kind: "lois-sublimate-submit", owner: actor }), "昇華 Titus", [
        field("benefit", "本次昇華用途", "", true, 100),
      ]);
      return;
    }
    throw new Error("這個操作不能開啟表單");
  }

  private async submitModal(interaction: FeatureInteraction, action: Action, actor: string): Promise<void> {
    let view: View = action.view ?? "status";
    let comboId = action.comboId;
    let loisId = action.loisId;
    let notice: string;
    if (action.kind === "edit-submit") {
      const current = await this.service.getPlayer(action.guild, action.scope, actor);
      const hp = optionalInteger(interaction, "hp", "目前 HP");
      const hpMax = optionalInteger(interaction, "hpmax", "最大 HP");
      const actionValue = optionalInteger(interaction, "action", "行動值");
      const player = await this.service.updatePlayer(action.guild, action.scope, actor, actor, {
        characterName: modalValue(interaction, "name") ?? "",
        ...(hp === undefined ? { hpCurrent: current.hpCurrent } : { hpCurrent: hp }),
        ...(hpMax === undefined ? { hpMax: current.hpMax } : { hpMax }),
        ...(actionValue === undefined ? { actionValue: current.actionValue } : { actionValue }),
        encroachment: integer(interaction, "encroachment", "侵蝕率"),
      });
      notice = `已更新 ${player.characterName ?? "角色"} 的狀態。`;
    } else if (action.kind === "encroachment-submit") {
      const delta = signedInteger(interaction, "delta", "侵蝕率變動");
      const player = await this.service.adjustEncroachment(action.guild, action.scope, actor, actor, delta);
      notice = `侵蝕率已${delta >= 0 ? "增加" : "減少"} ${Math.abs(delta)}，目前 ${player.encroachment}%。`;
    } else if (action.kind === "combo-submit") {
      const request = parseDx3Expression(modalValue(interaction, "expression") ?? "");
      const attack = optionalSignedInteger(interaction, "attack", "攻擊力");
      const combo = await this.service.saveCombo(action.guild, action.scope, actor, {
        ...request,
        id: action.comboId,
        name: modalValue(interaction, "name") ?? "",
        encroachmentCost: integer(interaction, "cost", "侵蝕值"),
        ...(attack === undefined ? {} : { attackPower: attack }),
        note: modalValue(interaction, "note"),
      });
      view = "combo";
      comboId = combo.id;
      notice = `已保存 Combo「${safe(combo.name)}」。`;
    } else if (action.kind === "lois-submit") {
      const dominantText = modalValue(interaction, "dominant")?.trim();
      if (dominantText && !["正", "負"].includes(dominantText)) throw new Error("表意請填「正」或「負」");
      const lois = await this.service.addLois(action.guild, action.scope, actor, {
        name: modalValue(interaction, "name") ?? "",
        relation: modalValue(interaction, "relation"),
        positive: modalValue(interaction, "positive"),
        negative: modalValue(interaction, "negative"),
        ...(dominantText ? { dominant: dominantText === "正" ? "positive" : "negative" } : {}),
      });
      view = "lois";
      loisId = lois.id;
      notice = `已新增 Lois「${safe(lois.name)}」。`;
    } else if (action.kind === "lois-sublimate-submit") {
      await this.service.changeLois(action.guild, action.scope, actor, required(action.loisId), "sublimate", modalValue(interaction, "benefit"));
      view = "lois";
      loisId = action.loisId;
      notice = "已記錄 Titus 昇華；此格已釋出。";
    } else throw new Error("不支援的 DX3 表單");
    const player = await this.service.getPlayer(action.guild, action.scope, actor);
    await this.renderComponent(interaction, action, player, view, { notice, comboId, loisId });
  }

  private async renderDeferred(interaction: FeatureInteraction, action: Action, player: Dx3PlayerState, view: View): Promise<void> {
    const panel = this.personalPanel(action, player, view, {});
    await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components);
  }

  private async renderComponent(
    interaction: FeatureInteraction,
    action: Action,
    player: Dx3PlayerState,
    view: View,
    selected: { notice?: string; comboId?: string; loisId?: string },
  ): Promise<void> {
    const panel = this.personalPanel(action, player, view, selected);
    await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components);
  }

  private personalPanel(
    action: Action,
    player: Dx3PlayerState,
    view: View,
    selected: { notice?: string; comboId?: string; loisId?: string },
  ): { content: string; components: unknown[] } {
    const base = { ...action, owner: player.userId };
    const tabs = row(
      button("狀態", this.id({ ...base, kind: "tab", view: "status" }), view === "status" ? 1 : 2),
      button("Combo", this.id({ ...base, kind: "tab", view: "combo" }), view === "combo" ? 1 : 2),
      button("Lois", this.id({ ...base, kind: "tab", view: "lois" }), view === "lois" ? 1 : 2),
      button("Backtrack", this.id({ ...base, kind: "tab", view: "backtrack" }), view === "backtrack" ? 1 : 2),
    );
    const notice = selected.notice ? `\n\n${selected.notice}` : "";
    if (view === "status") return {
      content: `**【DX3 個人狀態】**\n${formatDx3Player(player)}\n登場次數：${player.sceneEntries ?? 0}${notice}`,
      components: [tabs, row(
        button("編輯狀態", this.id({ ...base, kind: "edit", view }), 2),
        button("登場 1D10", this.id({ ...base, kind: "scene", view }), 1),
        button("調整侵蝕", this.id({ ...base, kind: "encroachment", view }), 2),
      )],
    };
    if (view === "combo") return this.comboPanel(base, tabs, player, selected.comboId, notice);
    if (view === "lois") return this.loisPanel(base, tabs, player, selected.loisId, notice);
    const active = player.lois.filter((item) => item.status === "lois").length;
    const canAdditional = player.encroachment !== undefined && player.encroachment > 99 && player.backtrack?.firstRollDone && !player.backtrack.additionalUsed;
    return {
      content: `**【DX3 Backtrack】**\n目前侵蝕率：${player.encroachment ?? "—"}%｜有效 Lois：${active}\n通常振：${active}D10｜倍振：${active * 2}D10${notice}`,
      components: [tabs, row(
        button("通常振", this.id({ ...base, kind: "backtrack-normal", view }), 1, active < 1 || player.backtrack?.firstRollDone),
        button("倍振", this.id({ ...base, kind: "backtrack-double", view }), 2, active < 1 || player.backtrack?.firstRollDone),
        button("追加振", this.id({ ...base, kind: "backtrack-additional", view }), 3, !canAdditional),
      )],
    };
  }

  private comboPanel(base: Action, tabs: unknown, player: Dx3PlayerState, comboId?: string, notice = "") {
    const combo = player.combos.find((item) => item.id === comboId);
    const lines = ["**【DX3 Combo】**", `已保存 ${player.combos.length}/20 個。`];
    if (combo) lines.push("", formatCombo(combo));
    else lines.push("請從選單選擇 Combo，或新增一個。", ...player.combos.slice(0, 10).map((item) => `- ${safe(item.name)}｜${formatDx3Expression(item)}｜侵蝕 +${item.encroachmentCost}`));
    const components: unknown[] = [tabs];
    if (player.combos.length) components.push(row({
      type: 3, custom_id: this.id({ ...base, kind: "combo-select", view: "combo" }), placeholder: "選擇 Combo",
      options: player.combos.slice(0, 20).map((item) => ({ label: item.name.slice(0, 100), value: item.id, default: item.id === comboId, description: `${formatDx3Expression(item)}｜侵蝕 +${item.encroachmentCost}`.slice(0, 100) })),
    }));
    components.push(row(
      button("新增", this.id({ ...base, kind: "combo-add", view: "combo" }), 2),
      button("使用", this.id({ ...base, kind: "combo-use", view: "combo", comboId }), 1, !combo),
      button("編輯", this.id({ ...base, kind: "combo-edit", view: "combo", comboId }), 2, !combo),
      button("刪除", this.id({ ...base, kind: "combo-delete", view: "combo", comboId }), 4, !combo),
    ));
    return { content: `${lines.join("\n")}${notice}`, components };
  }

  private loisPanel(base: Action, tabs: unknown, player: Dx3PlayerState, loisId?: string, notice = "") {
    const lois = player.lois.find((item) => item.id === loisId);
    const visible = player.lois.filter((item) => item.status !== "sublimated");
    const sublimated = player.lois.filter((item) => item.status === "sublimated");
    const lines = ["**【DX3 Lois／Titus】**", `使用中 ${visible.length}/7｜有效 Lois ${visible.filter((item) => item.status === "lois").length}`];
    if (lois) lines.push("", formatLois(lois));
    else lines.push("請從選單選擇一筆，或新增 Lois。", ...visible.map((item) => `- [${item.status === "lois" ? "Lois" : "Titus"}] ${safe(item.name)}`));
    if (sublimated.length) lines.push("", `已昇華：${sublimated.map((item) => `${safe(item.name)}（${safe(item.sublimation ?? "未記錄用途")}）`).join("、")}`);
    const components: unknown[] = [tabs];
    if (visible.length) components.push(row({
      type: 3, custom_id: this.id({ ...base, kind: "lois-select", view: "lois" }), placeholder: "選擇 Lois／Titus",
      options: visible.map((item) => ({ label: item.name.slice(0, 100), value: item.id, default: item.id === loisId, description: item.status === "lois" ? "Lois" : "Titus" })),
    }));
    components.push(row(
      button("新增 Lois", this.id({ ...base, kind: "lois-add", view: "lois" }), 2, visible.length >= 7),
      button("轉為 Titus", this.id({ ...base, kind: "lois-titus", view: "lois", loisId }), 4, lois?.status !== "lois"),
      button("昇華", this.id({ ...base, kind: "lois-sublimate", view: "lois", loisId }), 3, lois?.status !== "titus"),
      button("移除", this.id({ ...base, kind: "lois-remove", view: "lois", loisId }), 4, !lois),
    ));
    return { content: `${lines.join("\n")}${notice}`, components };
  }

  private publicStatus(session: TrpgSession, requestedPage: number): string {
    if (!session.playerUserIds.length) return "目前 DX3 團務尚未登記玩家";
    const pages = Math.max(1, Math.ceil(session.playerUserIds.length / PAGE_SIZE));
    const page = Math.max(0, Math.min(requestedPage, pages - 1));
    const states = session.dx3?.players ?? [];
    const lines = [`**【DX3 團務狀態｜第 ${page + 1}/${pages} 頁】**`];
    for (const userId of session.playerUserIds.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) {
      lines.push("", formatDx3Player(states.find((item) => item.userId === userId) ?? { userId, combos: [], lois: [] }));
    }
    return lines.join("\n");
  }

  private publicComponents(guild: string, session: TrpgSession, channel: string, page: number): unknown[] {
    const base = { guild, scope: session.scopeId, channel, session: session.sessionId };
    const components: unknown[] = [row(button("我的 DX3 面板", this.id({ ...base, kind: "self" }), 1))];
    const pages = Math.ceil(session.playerUserIds.length / PAGE_SIZE);
    if (pages > 1) components.push(row({
      type: 3,
      custom_id: this.id({ ...base, kind: "page" }),
      placeholder: `第 ${page + 1}/${pages} 頁`,
      options: Array.from({ length: pages }, (_, index) => ({ label: `第 ${index + 1} 頁`, value: String(index), default: index === page })),
    }));
    return components;
  }

  private async requireSession(guild: string, scope: string): Promise<TrpgSession> {
    const session = await this.trpg.getSession(guild, scope);
    if (!session) throw new Error("目前此範圍沒有進行中的團務");
    if (session.system !== "dx3" || session.combatOnly) throw new Error("此功能使用 DX3 團務角色資料；請先正式開團");
    return session;
  }

  private async publish(interaction: FeatureInteraction, action: Action, content: string, filename = "dx3-result.txt"): Promise<void> {
    if (content.length <= 1_900) await sendInteractionFollowup(this.applicationId, interaction.token, content, false);
    else await sendChannelAttachment(this.token, action.channel, "DX3 完整結果請見附件。", filename, content);
  }

  private id(action: Omit<Action, "expires">): string {
    const now = Date.now();
    for (const [id, current] of this.actions) if (current.expires < now) this.actions.delete(id);
    const id = randomUUID();
    this.actions.set(id, { ...action, expires: now + 20 * 60_000 });
    return `dx3session:${id}`;
  }
}

function modalKind(kind: string): boolean { return ["edit", "encroachment", "combo-add", "combo-edit", "lois-add", "lois-sublimate"].includes(kind); }
function context(interaction: FeatureInteraction): { guild: string; channel: string; actor: string } {
  const guild = interaction.guild_id, channel = interaction.channel_id, actor = interaction.member?.user?.id ?? interaction.user?.id;
  if (!guild || !channel || !actor) throw new Error("請在 Discord 伺服器的 DX3 團務頻道使用");
  return { guild, channel, actor };
}
function formatCombo(combo: Dx3Combo): string {
  return [`**${safe(combo.name)}**`, `${formatDx3Expression(combo)}｜侵蝕 +${combo.encroachmentCost}${combo.attackPower === undefined ? "" : `｜攻擊力 ${signed(combo.attackPower)}`}`, ...(combo.note ? [`備註：${safe(combo.note)}`] : [])].join("\n");
}
function formatLois(lois: Dx3Lois): string {
  const feelings = [lois.positive ? `正：${safe(lois.positive)}${lois.dominant === "positive" ? "（表）" : ""}` : "", lois.negative ? `負：${safe(lois.negative)}${lois.dominant === "negative" ? "（表）" : ""}` : ""].filter(Boolean).join("｜");
  return [`**[${lois.status === "lois" ? "Lois" : lois.status === "titus" ? "Titus" : "已昇華"}] ${safe(lois.name)}**`, ...(lois.relation ? [`關係：${safe(lois.relation)}`] : []), ...(feelings ? [feelings] : []), ...(lois.sublimation ? [`昇華：${safe(lois.sublimation)}`] : [])].join("\n");
}
function field(custom_id: string, label: string, preset: string, required: boolean, max_length = 20): unknown { return { type: 1, components: [{ type: 4, custom_id, label, value: preset, style: 1, required, max_length }] }; }
function row(...components: unknown[]): unknown { return { type: 1, components }; }
function button(label: string, custom_id: string, style: number, disabled = false): Record<string, unknown> { return { type: 2, label, custom_id, style, disabled }; }
function modalValue(interaction: FeatureInteraction, id: string): string | undefined { for (const row of interaction.data?.components ?? []) for (const item of row.components ?? []) if (item.custom_id === id) return item.value?.trim(); }
function integer(interaction: FeatureInteraction, id: string, label: string): number { const raw = modalValue(interaction, id) ?? ""; if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error(`${label}必須是非負整數`); return Number(raw); }
function signedInteger(interaction: FeatureInteraction, id: string, label: string): number { const raw = modalValue(interaction, id) ?? ""; if (!/^[+-]?\d+$/u.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error(`${label}必須是整數`); return Number(raw); }
function optionalInteger(interaction: FeatureInteraction, id: string, label: string): number | undefined { return modalValue(interaction, id) ? integer(interaction, id, label) : undefined; }
function optionalSignedInteger(interaction: FeatureInteraction, id: string, label: string): number | undefined { return modalValue(interaction, id) ? signedInteger(interaction, id, label) : undefined; }
function required(value?: string): string { if (!value) throw new Error("請先從選單選擇一筆資料"); return value; }
function value(input?: number): string { return input === undefined ? "" : String(input); }
function signed(input: number): string { return input > 0 ? `+${input}` : String(input); }
function safe(input: string): string { return input.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
function message(error: unknown): string { return error instanceof Error ? error.message : "DX3 面板操作失敗，請重新開啟。"; }
