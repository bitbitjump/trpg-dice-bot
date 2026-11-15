import { randomUUID } from "node:crypto";
import type { FeatureInteraction } from "../discord/feature-interactions.ts";
import {
  deferComponentUpdate,
  deferInteractionResponse,
  discordRequest,
  editDiscordMessage,
  replyInteraction,
  showInteractionModal,
  updateDeferredComponentMessage,
} from "../discord/rest.ts";
import type { TrpgService } from "../trpg/service.ts";
import type { TrpgSession } from "../trpg/types.ts";
import { Dx3CombatService, currentActor } from "./combat.ts";
import type { Dx3CombatActor, Dx3CombatState, Dx3PlayerState } from "./session.ts";

type Action = {
  guild: string;
  scope: string;
  channel: string;
  combat: string;
  revision: number;
  kind: string;
  owner?: string;
  target?: string;
  expires: number;
};

export class Dx3CombatInteractions {
  private readonly service: Dx3CombatService;
  private readonly actions = new Map<string, Action>();
  private readonly published = new Map<string, string>();
  private readonly token: string;
  private readonly applicationId: string;

  constructor(
    token: string,
    applicationId: string,
    trpg: TrpgService,
  ) {
    this.token = token;
    this.applicationId = applicationId;
    this.service = new Dx3CombatService(trpg);
  }

  async open(interaction: FeatureInteraction, command: "start" | "next" | "end" = "start"): Promise<void> {
    const { guild, channel, actor } = context(interaction);
    const before = await this.service.getSession(guild, channel);
    if (command === "next") {
      await deferInteractionResponse(interaction, true);
      try {
        const round = await this.service.nextRound(guild, channel, actor);
        await this.refresh(guild, channel, true);
        await updateDeferredComponentMessage(this.applicationId, interaction, `DX3 戰鬥已推進到第 ${round} 輪。`, []);
      } catch (error) {
        await updateDeferredComponentMessage(this.applicationId, interaction, message(error), []);
      }
      return;
    }
    if (command === "end") {
      await deferInteractionResponse(interaction, true);
      try {
        const ended = await this.service.end(guild, channel, actor);
        await this.close(ended);
        await updateDeferredComponentMessage(this.applicationId, interaction, "DX3 戰鬥已結束；團務角色資料仍保留。", []);
      } catch (error) {
        await updateDeferredComponentMessage(this.applicationId, interaction, message(error), []);
      }
      return;
    }

    let combat = before.dx3?.combat;
    if (!combat) combat = await this.service.open(guild, channel, actor);
    const live = await this.service.getSession(guild, channel);
    combat = live.dx3!.combat!;
    if (combat.panel) {
      await deferInteractionResponse(interaction, true);
      await this.refresh(guild, channel, true);
      await updateDeferredComponentMessage(
        this.applicationId,
        interaction,
        `DX3 戰鬥面板已存在：[前往面板](https://discord.com/channels/${guild}/${combat.panel.channelId}/${combat.panel.messageId})`,
        [],
      );
      return;
    }
    await deferInteractionResponse(interaction, false);
    const panel = this.panel(live, guild, channel);
    await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components);
    const original = await discordRequest<{ id: string }>(`/webhooks/${this.applicationId}/${interaction.token}/messages/@original`);
    await this.service.bindPanel(guild, channel, combat.id, channel, original.id);
    this.published.set(`${guild}:${channel}`, signature(combat, panel.content));
  }

  async refresh(guild: string, scope: string, force = false): Promise<void> {
    let session: TrpgSession;
    try { session = await this.service.getSession(guild, scope); } catch { return; }
    const combat = session.dx3?.combat;
    if (!combat?.panel) return;
    const panel = this.panel(session, guild, combat.panel.channelId);
    const key = `${guild}:${scope}`;
    const next = signature(combat, panel.content);
    if (!force && this.published.get(key) === next) return;
    await editDiscordMessage(this.token, combat.panel.channelId, combat.panel.messageId, {
      ...panel,
      allowed_mentions: { parse: [] },
    });
    this.published.set(key, next);
  }

  async handle(interaction: FeatureInteraction): Promise<boolean> {
    const custom = interaction.data?.custom_id;
    if (![3, 5].includes(interaction.type) || !custom?.startsWith("dxcombat:")) return false;
    const action = this.actions.get(custom.slice("dxcombat:".length));
    const actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!action || action.expires < Date.now() || !actor || action.guild !== interaction.guild_id || action.channel !== interaction.channel_id
      || action.owner && action.owner !== actor) {
      await replyInteraction(this.applicationId, interaction, ["這個 DX3 戰鬥操作已過期或不是你的操作；請重新輸入 `/dx combat`。"], true);
      return true;
    }

    let deferred = false;
    try {
      const session = await this.service.getSession(action.guild, action.scope);
      const combat = session.dx3?.combat;
      if (!combat || combat.id !== action.combat) throw new Error("DX3 戰鬥已變更，請重新開啟面板");
      if (combat.revision !== action.revision) throw new Error("戰鬥面板已更新，請使用最新按鈕");

      if (interaction.type === 3 && ["config", "enemy", "hp", "hp-select"].includes(action.kind)) {
        await this.openModal(interaction, action, session, actor);
        return true;
      }

      await deferComponentUpdate(interaction);
      deferred = true;
      if (interaction.type === 5) await this.submitModal(interaction, action, actor);
      else if (action.kind === "join") await this.service.join(action.guild, action.scope, actor, true);
      else if (action.kind === "leave") await this.service.join(action.guild, action.scope, actor, false);
      else if (action.kind === "ready") await this.service.ready(action.guild, action.scope, actor, true);
      else if (action.kind === "unready") await this.service.ready(action.guild, action.scope, actor, false);
      else if (action.kind === "remove") await this.service.removeEnemy(action.guild, action.scope, actor, required(interaction.data?.values?.[0]));
      else if (action.kind === "start") await this.service.start(action.guild, action.scope, actor);
      else if (action.kind === "done") await this.service.finishTurn(action.guild, action.scope, actor);
      else if (action.kind === "wait") await this.service.wait(action.guild, action.scope, actor);
      else if (action.kind === "next") await this.service.nextRound(action.guild, action.scope, actor);
      else if (action.kind === "end") {
        const ended = await this.service.end(action.guild, action.scope, actor);
        this.published.delete(`${action.guild}:${action.scope}`);
        await updateDeferredComponentMessage(this.applicationId, interaction, endedPanel(ended), []);
        return true;
      } else throw new Error("不支援的 DX3 戰鬥操作");

      const live = await this.service.getSession(action.guild, action.scope);
      const panel = this.panel(live, action.guild, action.channel);
      await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components);
      this.published.set(`${action.guild}:${action.scope}`, signature(live.dx3!.combat!, panel.content));
    } catch (error) {
      if (!deferred) {
        await replyInteraction(this.applicationId, interaction, [message(error)], true);
      } else {
        try {
          const live = await this.service.getSession(action.guild, action.scope);
          const combat = live.dx3?.combat;
          if (!combat) throw error;
          const panel = this.panel(live, action.guild, action.channel);
          await updateDeferredComponentMessage(this.applicationId, interaction, `${panel.content}\n\n⚠️ ${message(error)}`, panel.components);
        } catch {
          await updateDeferredComponentMessage(this.applicationId, interaction, message(error), []);
        }
      }
    }
    return true;
  }

  private async openModal(interaction: FeatureInteraction, action: Action, session: TrpgSession, actor: string): Promise<void> {
    if (action.kind === "config") {
      const participant = session.dx3!.combat!.actors.find((item) => item.id === actor && !item.npc);
      if (!participant) throw new Error("請先加入戰鬥");
      const state = playerState(session, actor);
      await showInteractionModal(interaction, this.id({ ...action, kind: "config-submit", owner: actor, target: actor }), "DX3 戰鬥資料", [
        field("hp", "目前 HP", value(state.hpCurrent), true),
        field("hpmax", "最大 HP", value(state.hpMax), true),
        field("action", "行動值", value(state.actionValue ?? participant.actionValue), true),
      ]);
      return;
    }
    if (action.kind === "enemy") {
      await showInteractionModal(interaction, this.id({ ...action, kind: "enemy-submit", owner: actor }), "新增 DX3 敵人", [
        field("name", "名稱", "", true, 100),
        field("hp", "目前 HP", "1", true),
        field("hpmax", "最大 HP", "1", true),
        field("action", "行動值", "0", true),
      ]);
      return;
    }
    const targetId = action.kind === "hp-select" ? required(interaction.data?.values?.[0]) : action.target ?? actor;
    const target = session.dx3!.combat!.actors.find((item) => item.id === targetId);
    if (!target) throw new Error("角色不在目前戰鬥");
    const hp = actorHp(session, target);
    await showInteractionModal(interaction, this.id({ ...action, kind: "hp-submit", owner: actor, target: targetId }), `調整 HP｜${actorName(session, target)}`.slice(0, 45), [
      field("delta", `增減值（目前 ${hp.current}/${hp.max}）`, "0", true),
    ]);
  }

  private async submitModal(interaction: FeatureInteraction, action: Action, actor: string): Promise<void> {
    if (action.kind === "config-submit") {
      await this.service.configurePlayer(action.guild, action.scope, actor, required(action.target), {
        hpCurrent: integer(interaction, "hp", "目前 HP"),
        hpMax: integer(interaction, "hpmax", "最大 HP"),
        actionValue: integer(interaction, "action", "行動值"),
      });
      return;
    }
    if (action.kind === "enemy-submit") {
      await this.service.addEnemy(action.guild, action.scope, actor, {
        name: modalValue(interaction, "name") ?? "",
        hpCurrent: integer(interaction, "hp", "目前 HP"),
        hpMax: integer(interaction, "hpmax", "最大 HP"),
        actionValue: integer(interaction, "action", "行動值"),
      });
      return;
    }
    if (action.kind === "hp-submit") {
      await this.service.adjustHp(action.guild, action.scope, actor, required(action.target), signedInteger(interaction, "delta", "HP 變動"));
      return;
    }
    throw new Error("不支援的 DX3 戰鬥表單");
  }

  private panel(session: TrpgSession, guild: string, channel: string): { content: string; components: unknown[] } {
    const combat = session.dx3!.combat!;
    const base: Omit<Action, "kind" | "expires"> = {
      guild, scope: session.scopeId, channel, combat: combat.id, revision: combat.revision,
    };
    const actors = combat.phase === "running"
      ? combat.order.map((id) => combat.actors.find((item) => item.id === id)).filter(Boolean) as Dx3CombatActor[]
      : combat.actors;
    const current = combat.phase === "running" && combat.actors.some((item) => !item.done) ? currentActor(combat) : undefined;
    const lines = [`**【DX3 戰鬥｜${combat.phase === "preparing" ? "準備" : `第 ${combat.round} 輪`}】**`];
    if (!actors.length) lines.push("目前還沒有參戰者。玩家請按「加入戰鬥」，GM 可新增敵人。");
    for (const actor of actors) {
      const hp = actorHp(session, actor);
      const marker = current?.id === actor.id ? "▶️ " : actor.done ? "✅ " : actor.waiting ? "⏳ " : "";
      const state = combat.phase === "preparing" ? actor.ready ? "準備完成" : "尚未準備" : actor.done ? "已完成" : actor.waiting ? "待機" : "未行動";
      lines.push(`${marker}${actorLabel(session, actor)}｜行動 ${actor.actionValue ?? "—"}｜HP ${hp.current}/${hp.max}｜${state}`);
    }
    if (combat.lastResult) lines.push("", `最近狀態：${safe(combat.lastResult)}`);

    const action = (kind: string, extra: Partial<Action> = {}) => this.id({
      ...base,
      kind,
      expires: Date.now() + 20 * 60_000,
      ...extra,
    });
    const components: unknown[] = [];
    if (combat.phase === "preparing") {
      components.push(row(
        button("加入戰鬥", action("join"), 1),
        button("退出戰鬥", action("leave"), 2),
        button("設定我的資料", action("config"), 2),
        button("準備完成", action("ready"), 1),
        button("解除準備", action("unready"), 2),
      ));
      components.push(row(
        button("新增敵人", action("enemy"), 2),
        button("開始戰鬥", action("start"), 1),
        button("結束戰鬥", action("end"), 4),
      ));
      const enemies = combat.actors.filter((item) => item.npc);
      if (enemies.length) components.push(select(action("remove"), "移除敵人", enemies.slice(0, 25).map((item) => ({ label: item.npc!.name.slice(0, 100), value: item.id }))));
    } else {
      components.push(row(
        button("完成行動", action("done"), 1),
        button("待機", action("wait"), 2),
        button("調整我的 HP", action("hp"), 2),
        button("下一回合", action("next"), 1),
        button("結束戰鬥", action("end"), 4),
      ));
      if (actors.length) components.push(select(action("hp-select"), "GM：調整參戰者 HP", actors.slice(0, 25).map((item) => ({ label: actorName(session, item).slice(0, 100), value: item.id }))));
    }
    return { content: lines.join("\n"), components };
  }

  private id(action: Action): string {
    const now = Date.now();
    for (const [id, item] of this.actions) if (item.expires < now) this.actions.delete(id);
    const id = randomUUID();
    this.actions.set(id, action);
    return `dxcombat:${id}`;
  }

  private async close(combat: Dx3CombatState): Promise<void> {
    if (!combat.panel) return;
    this.published.clear();
    await editDiscordMessage(this.token, combat.panel.channelId, combat.panel.messageId, {
      content: endedPanel(combat), components: [], allowed_mentions: { parse: [] },
    });
  }
}

function context(interaction: FeatureInteraction): { guild: string; channel: string; actor: string } {
  const guild = interaction.guild_id;
  const channel = interaction.channel_id;
  const actor = interaction.member?.user?.id ?? interaction.user?.id;
  if (!guild || !channel || !actor) throw new Error("DX3 戰鬥只能在 Discord 伺服器頻道使用");
  return { guild, channel, actor };
}

function playerState(session: TrpgSession, userId: string): Dx3PlayerState {
  return session.dx3?.players.find((item) => item.userId === userId) ?? { userId, combos: [], lois: [] };
}

function actorHp(session: TrpgSession, actor: Dx3CombatActor): { current: number | string; max: number | string } {
  if (actor.npc) return { current: actor.npc.hpCurrent, max: actor.npc.hpMax };
  const state = playerState(session, actor.id);
  return { current: state.hpCurrent ?? "—", max: state.hpMax ?? "—" };
}

function actorName(session: TrpgSession, actor: Dx3CombatActor): string {
  return actor.npc?.name ?? playerState(session, actor.id).characterName ?? actor.id;
}

function actorLabel(session: TrpgSession, actor: Dx3CombatActor): string {
  if (actor.npc) return `**${safe(actor.npc.name)}**`;
  const name = playerState(session, actor.id).characterName;
  return `**<@${actor.id}>${name ? `｜${safe(name)}` : ""}**`;
}

function endedPanel(combat: Dx3CombatState): string {
  return `**【DX3 戰鬥已結束】**${combat.lastResult ? `\n最近狀態：${safe(combat.lastResult)}` : ""}`;
}

function signature(combat: Dx3CombatState, content: string): string { return JSON.stringify([combat.id, combat.revision, content]); }
function row(...components: unknown[]): unknown { return { type: 1, components }; }
function button(label: string, custom_id: string, style: number): unknown { return { type: 2, label, custom_id, style }; }
function select(custom_id: string, placeholder: string, options: unknown[]): unknown { return { type: 1, components: [{ type: 3, custom_id, placeholder, options }] }; }
function field(custom_id: string, label: string, preset: string, requiredField: boolean, max_length = 20): unknown { return { type: 1, components: [{ type: 4, custom_id, label, value: preset, style: 1, required: requiredField, max_length }] }; }
function modalValue(interaction: FeatureInteraction, id: string): string | undefined { for (const row of interaction.data?.components ?? []) for (const item of row.components ?? []) if (item.custom_id === id) return item.value?.trim(); }
function integer(interaction: FeatureInteraction, id: string, label: string): number { const raw = modalValue(interaction, id) ?? ""; if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error(`${label}必須是非負整數`); return Number(raw); }
function signedInteger(interaction: FeatureInteraction, id: string, label: string): number { const raw = modalValue(interaction, id) ?? ""; if (!/^[+-]?\d+$/u.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error(`${label}必須是整數`); return Number(raw); }
function value(input?: number): string { return input === undefined ? "" : String(input); }
function required<T>(value?: T): T { if (value === undefined || value === null || value === "") throw new Error("缺少必要資料"); return value; }
function safe(input: string): string { return input.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
function message(error: unknown): string { return error instanceof Error ? error.message : "DX3 戰鬥操作失敗，請重新開啟面板。"; }
