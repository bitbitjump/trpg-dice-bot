import { randomUUID } from "node:crypto";
import { CocScenes, actorLabel, isCombatActorReady, isRangedWeapon, resourcePlayer, type ChaseActor, type CombatActor, type CombatRules, type QuickWeapon, type SceneResult } from "../coc/scenes.ts";
import type { CocHelpIndex } from "../coc/help.ts";
import { MonsterPresetIndex } from "../coc/monster-presets.ts";
import { WEAPON_PRESETS, WEAPON_TYPES, findWeaponPreset, presetSkill } from "../coc/weapon-presets.js";
import { splitDiscordMessage } from "../engine.ts";
import type { TrpgService } from "../trpg/service.ts";
import type { TrpgSession } from "../trpg/types.ts";
import type { FeatureInteraction } from "./feature-interactions.ts";
import { deferComponentUpdate, deferInteractionResponse, discordRequest, editDiscordMessage, replyInteraction, sendInteractionFollowup, showComponentWarning, showInteractionModal, updateDeferredComponentMessage } from "./rest.ts";

type Kind = "combat" | "chase";
type ScenePanel = { content: string; components: unknown[] };
class MissingCombatPanel extends Error {
  readonly messageId: string;
  constructor(messageId: string) {
    super("戰鬥面板已刪除，請用 /cc combat 重開。");
    this.messageId = messageId;
  }
}
type AttackChoice = { slot: number; weapon: QuickWeapon; label: string; maneuver?: boolean; missingBuild: boolean; missingDb: boolean };
type Action = { guild: string; scope: string; channel: string; session: string | undefined; revision: number; scene: Kind;
  kind: string; owner?: string; target?: string; attack?: AttackChoice; attackChoices?: AttackChoice[]; actorFingerprint?: string; hpForForm?: string; combatId?: string; victim?: string; slot?: number; page?: number; verb?: string; name?: string; preset?: string; entities?: boolean; text?: string; expires: number };

/** All player actions are re-authorized against live guild/session state, not the visible button. */
export class SceneInteractions {
  private readonly token: string;
  private readonly applicationId: string;
  private readonly trpg: TrpgService;
  private readonly engine: CocScenes;
  private readonly help: CocHelpIndex;
  private monsterIndex?: MonsterPresetIndex;
  private readonly actions = new Map<string, Action>();
  private readonly queues = new Map<string, Promise<void>>();
  private readonly published = new Map<string, string>();
  private readonly refreshes = new Map<string, Promise<void>>();

  constructor(token: string, applicationId: string, trpg: TrpgService, help: CocHelpIndex) {
    this.token = token; this.applicationId = applicationId; this.trpg = trpg; this.engine = new CocScenes(trpg);
    this.help = help;
  }

  private get monsters(): MonsterPresetIndex {
    return this.monsterIndex ??= new MonsterPresetIndex(this.help);
  }

  sessionSignupPanel(session: TrpgSession): ScenePanel {
    const visible = session.playerUserIds.slice(0, 35);
    const players = visible.map((id) => `<@${id}>`).join("、") || "尚未有人加入";
    return {
      content: `**【CoC 團務】**\nKP：<@${session.kpUserId}>\n玩家（${session.playerUserIds.length}）：${players}${visible.length < session.playerUserIds.length ? "、…" : ""}\n要參團的人請按「加入團務」。`,
      components: [row(
        { type: 2, style: 1, label: "加入團務", custom_id: `trpgjoin:${session.sessionId}` },
        { type: 2, style: 2, label: "退出團務", custom_id: `trpgleave:${session.sessionId}` },
      )],
    };
  }

  private async joinSession(interaction: FeatureInteraction, sessionId: string, join: boolean): Promise<boolean> {
    if (interaction.type !== 3) return false;
    const { guild, channel, actor } = context(interaction);
    if (!interaction.member?.user || !interaction.message) return false;
    await deferComponentUpdate(interaction);
    await this.serial(`${guild}:${channel}`, async () => {
      try {
        const session = await this.trpg.joinSession(guild, channel, sessionId, actor, join);
        const panel = this.sessionSignupPanel(session);
        await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components);
        if (!join && (session.combat || session.chase)) await this.refresh(guild, channel);
      } catch (error) {
        await sendInteractionFollowup(this.applicationId, interaction.token, error instanceof Error ? error.message : "更新報名名單失敗", true);
      }
    });
    return true;
  }

  // Slash combat/chase has already been acknowledged by the main dispatcher.
  async open(interaction: FeatureInteraction, kind: Kind, command = "start", rules?: CombatRules): Promise<void> {
    const { guild, channel, actor } = context(interaction);
    if (rules && (kind !== "combat" || command !== "start")) throw new Error("rules 只用於開啟新戰鬥時選規則");
    if (kind === "combat") {
      await this.serial(`${guild}:${channel}`, async () => {
        let current = await this.trpg.getSession(guild, channel);
        if (!current && command === "start") {
          await this.engine.open(guild, channel, actor, "combat", rules);
          current = await this.trpg.getSession(guild, channel);
        }
        if (!current) throw new Error("目前沒有進行中的戰鬥");
        await this.openCombat(interaction, guild, channel, actor, current, command, rules);
      });
      return;
    }
    const session = await this.requireSession(guild, channel);
    if (command === "end") {
      await this.engine.end(guild, session.scopeId, actor, kind);
      await updateDeferredComponentMessage(this.applicationId, interaction, "場景已結束；團務、筆記與持有物仍保留。", []);
      return;
    }
    if (command === "next") await this.result(interaction, await this.engine.nextRound(guild, session.scopeId, actor, kind));
    else if (!session[kind]?.phase || rules) await this.engine.open(guild, session.scopeId, actor, kind, rules);
    const live = await this.requireSession(guild, session.scopeId);
    const action = this.base(guild, channel, live, kind);
    const panel = this.publicPanel(action, live);
    await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components);
    const message = await discordRequest<{ id: string }>(`/webhooks/${this.applicationId}/${interaction.token}/messages/@original`);
    await this.trpg.mutateSession(guild, live.scopeId, (current) => {
      if (current.sessionId !== live.sessionId || !current[kind]) throw new Error("團務已變更");
      current[kind]!.panel = { channelId: channel, messageId: message.id };
    });
    await this.refresh(guild, live.scopeId);
  }

  private async openCombat(interaction: FeatureInteraction, guild: string, channel: string, actor: string, session: TrpgSession, command: string, rules?: CombatRules): Promise<void> {
    const scope = session.scopeId;
    if (command === "end") {
      await this.engine.end(guild, scope, actor, "combat");
      await this.closeCombatPanel(guild, scope, session.combat);
      await updateDeferredComponentMessage(this.applicationId, interaction, "戰鬥已結束。", []);
      return;
    }
    if (command === "next") {
      await this.showRoundOptions(interaction, this.base(guild, channel, session, "combat"), session, actor);
      return;
    }
    if (!session.combat?.phase || rules) await this.engine.open(guild, scope, actor, "combat", rules);

    const live = await this.requireSession(guild, scope);
    let panelRef = live.combat?.panel;
    if (panelRef) {
      try { await this.refresh(guild, scope, true); }
      catch (error) { if (!(error instanceof MissingCombatPanel) || error.messageId !== panelRef.messageId) throw error; panelRef = undefined; }
    }
    if (!panelRef) {
      const panel = this.publicPanel(this.base(guild, channel, live, "combat"), live);
      const message = await discordRequest<{ id: string }>(`/channels/${channel}/messages`, {
        token: this.token, method: "POST",
        body: { ...panel, allowed_mentions: { parse: [] }, nonce: interaction.id, enforce_nonce: true },
      });
      panelRef = { channelId: channel, messageId: message.id };
      await this.trpg.mutateSession(guild, scope, (current) => {
        if (current.sessionId !== live.sessionId || !current.combat) throw new Error("團務已變更");
        current.combat.panel = panelRef;
      });
      await this.refresh(guild, scope);
    }
    await updateDeferredComponentMessage(this.applicationId, interaction,
      `戰鬥面板已就緒。 [前往面板](https://discord.com/channels/${guild}/${panelRef.channelId}/${panelRef.messageId})`, []);
  }

  private async showRoundOptions(interaction: FeatureInteraction, action: Omit<Action, "expires" | "kind">, session: TrpgSession, actor: string): Promise<void> {
    await this.showMonsterOptions(interaction, action, session, actor, "round");
  }

  private async showMonsterOptions(interaction: FeatureInteraction, action: Omit<Action, "expires" | "kind">, session: TrpgSession, actor: string, mode: string, query = "", page = 0, notice?: string): Promise<void> {
    if (actor !== session.kpUserId) throw new Error("只有 KP 能準備怪物或推進回合");
    const combat = session.combat;
    const round = mode === "round";
    if (!combat?.active || combat.phase !== (round ? "running" : "preparing")) throw new Error("目前的戰鬥階段已變更");
    if (combat.pending) throw new Error("請先完成待回應攻防");
    const queued = combat.reinforcements ?? [];
    const message = !round ? "選擇怪物範本或手動新增。確認資料後，怪物會加入戰鬥準備名單。"
      : queued.length
      ? `已有 ${queued.length} 隻怪物等待加入：${queued.slice(0, 6).map((item) => safe(item.name)).join("、")}${queued.length > 6 ? "、…" : ""}。可以繼續新增，再一起加入下一輪。`
      : "下一輪要新增怪物嗎？";
    const removable = round
      ? queued.map((item, index) => ({ label: item.name, value: String(index) }))
      : (session.npcs ?? []).flatMap((npc) => npc.id && combat.actors?.some((item) => item.id === npc.id)
        ? [{ label: npc.name, value: npc.id }] : []);
    const matches = this.monsters.search(query, action.entities);
    const pages = Math.max(1, Math.ceil(Math.max(matches.length, removable.length) / 25));
    page = Math.min(Math.max(page, 0), pages - 1);
    const bound = { ...action, owner: actor, revision: combat.revision ?? 0, verb: mode, name: query, page };
    const controls = [row(
      ...(round ? [this.button(bound, "round-advance", queued.length ? "帶入怪物並開始下一輪" : "不新增，開始下一輪", {}, 1)] : []),
      this.button(bound, "round-monster", queued.length ? "再新增怪物" : "新增怪物"),
      ...(round && queued.length ? [this.button(bound, "round-discard", "不帶入，開始下一輪")] : []),
    )];
    const shown = matches.slice(page * 25, (page + 1) * 25);
    if (shown.length) controls.push(select(this.id({ ...bound, kind: "round-monster" }), "選擇怪物範本", shown.map((preset) => ({
      label: preset.name, value: preset.id,
      description: preset.hp === undefined || preset.dex === undefined ? `${preset.category}｜請確認 HP 和 DEX` : preset.category,
    }))));
    const removablePage = removable.slice(page * 25, (page + 1) * 25);
    if (removablePage.length) controls.push(select(this.id({ ...bound, kind: "monster-remove" }),
      round ? "移除待加入的怪物" : "從本場移除怪物／NPC",
      removablePage.map((item, index) => ({ ...item, label: `${page * 25 + index + 1}｜${item.label}`.slice(0, 100) }))));
    controls.push(row(
      this.button(bound, "monster-search", "搜尋怪物範本"),
      ...(query ? [this.button(bound, "monster-page", "清除搜尋", { page: 0, name: "" })]
        : [this.button(bound, "monster-page", action.entities ? "瀏覽怪物" : "神祇與存在", { page: 0, entities: !action.entities })]),
      ...(page > 0 ? [this.button(bound, "monster-page", "上一頁", { page: page - 1 })] : []),
      ...(page + 1 < pages ? [this.button(bound, "monster-page", "下一頁", { page: page + 1 })] : []),
    ));
    const searchStatus = query ? `搜尋「${safe(query.slice(0, 80))}」` : action.entities ? "神祇與存在" : "怪物";
    await updateDeferredComponentMessage(this.applicationId, interaction, [notice, message, `${searchStatus}｜${matches.length} 筆${pages > 1 ? `｜第 ${page + 1}/${pages} 頁` : ""}`].filter(Boolean).join("\n"), controls);
  }

  async npc(interaction: FeatureInteraction, name: string): Promise<void> {
    const { guild, channel, actor } = context(interaction);
    const session = await this.requireSession(guild, channel);
    if (session.kpUserId !== actor) throw new Error("只有目前 KP 能建立 NPC");
    const action = { ...this.base(guild, channel, session, "combat"), kind: "npc", owner: actor, name };
    await showInteractionModal(interaction, this.id(action), "臨時 NPC（只保存本次團務）", [
      field("hp", "目前 HP／最大 HP，例如 10/10", false), field("stats", "DEX／MOV／Build，例如 60/8/1", false),
      field("attacks", "每輪攻擊次數（省略為一般單次）", false), field("db", "DB，例如 0、-1、1d4", false), field("note", "備註（非數值欄，不會自動解析）", false),
    ]);
  }

  async refresh(guild: string, scope: string, forceCombat = false): Promise<void> {
    const key = `${guild}:${scope}`;
    const prior = this.refreshes.get(key);
    const next = (prior?.catch(() => {}) ?? Promise.resolve()).then(() => this.refreshPanels(guild, scope, forceCombat));
    this.refreshes.set(key, next);
    try { await next; } finally { if (this.refreshes.get(key) === next) this.refreshes.delete(key); }
  }

  private async refreshPanels(guild: string, scope: string, forceCombat: boolean): Promise<void> {
    const session = await this.trpg.getSession(guild, scope);
    if (!session) return;
    for (const kind of ["combat", "chase"] as const) {
      const scene = session[kind];
      if (!scene?.panel) continue;
      const action = this.base(guild, scene.panel.channelId, session, kind);
      const panel = this.publicPanel(action, session, kind === "combat" ? session.combat?.panel?.page : undefined);
      const key = `${guild}:${scope}:${kind}`, signature = JSON.stringify([scene.panel.messageId, scene.revision, panel.content]);
      if (!(forceCombat && kind === "combat") && this.published.get(key) === signature) continue;
      try { await editDiscordMessage(this.token, scene.panel.channelId, scene.panel.messageId, { ...panel, allowed_mentions: { parse: [] } }); }
      catch (error) {
        if (kind !== "combat" || !missingDiscordMessage(error)) throw error;
        if (forceCombat) throw new MissingCombatPanel(scene.panel.messageId);
        continue;
      }
      this.published.set(key, signature);
    }
  }

  private async closeCombatPanel(guild: string, scope: string, combat?: TrpgSession["combat"]): Promise<void> {
    if (!combat?.panel) return;
    this.published.delete(`${guild}:${scope}:combat`);
    await this.refreshes.get(`${guild}:${scope}`)?.catch(() => {});
    const { channelId, messageId } = combat.panel;
    const last = combat.lastResult ? splitDiscordMessage(combat.lastResult, 1830)[0] : undefined;
    const content = last ? `**【戰鬥已結束】**\n\n**【最近結果】**\n${last}` : "**【戰鬥已結束】**";
    try { await editDiscordMessage(this.token, channelId, messageId, { content, components: [], allowed_mentions: { parse: [] } }); }
    catch (error) { if (!missingDiscordMessage(error)) throw error; }
  }

  async handle(interaction: FeatureInteraction): Promise<boolean> {
    const custom = interaction.data?.custom_id;
    if (custom?.startsWith("trpgjoin:") || custom?.startsWith("trpgleave:")) return this.joinSession(interaction, custom.split(":")[1]!, custom.startsWith("trpgjoin:"));
    if (![3, 5].includes(interaction.type) || !custom?.startsWith("cocscene:")) return false;
    const id = custom.slice(9), action = this.actions.get(id), actor = interaction.member?.user?.id ?? interaction.user?.id;
    if (!action || action.expires < Date.now() || !actor || action.guild !== interaction.guild_id || action.channel !== interaction.channel_id || action.owner && action.owner !== actor) {
      await replyInteraction(this.applicationId, interaction, ["面板已過期、位置不符或不是你的操作；請重新開啟場景面板。"], true); return true;
    }
    if (interaction.type === 3 && (action.kind === "attack" || action.kind === "attack-adjust")) {
      const advanced = action.kind === "attack-adjust";
      const selected = interaction.data?.values?.[0];
      const attack = advanced ? action.attackChoices?.[Number(selected)] : action.attack;
      if (!attack) {
        await replyInteraction(this.applicationId, interaction, ["找不到這項攻擊，請使用最新戰鬥面板。"], true);
        return true;
      }
      const fields = attackFields(attack, advanced);
      if (fields.length) {
        const title = advanced ? "調整本次攻擊" : attack.maneuver ? "補充戰技資料" : "補充本次攻擊資料";
        await showInteractionModal(interaction, this.id({ ...action, attack, kind: "attack-submit" }), title, fields);
        return true;
      }
    }
    const modalKinds = ["config", "weapon", "defense", "locations", "obstacle", "chase-config", "chase-obstacle", "chase-other", "npc-edit", "round-monster", "monster-search"];
    if (interaction.type === 3 && modalKinds.includes(action.kind)) {
      const bound = { ...action, ...(action.kind === "npc-edit" ? { target: interaction.data?.values?.[0] ?? action.target } : {}), owner: actor, kind: `${action.kind}-submit` };
      if (action.kind === "weapon") {
        bound.preset = interaction.data?.values?.[0] ?? "custom";
        if (!findWeaponPreset(bound.preset)) {
          await replyInteraction(this.applicationId, interaction, ["找不到武器範本，請重新開啟準備面板。"], true); return true;
        }
      }
      if (action.kind === "round-monster") {
        bound.preset = interaction.data?.values?.[0];
        if (bound.preset && !this.monsters.get(bound.preset)) {
          await replyInteraction(this.applicationId, interaction, ["找不到怪物範本，請重新開啟準備面板。"], true); return true;
        }
      }
      const title = action.kind === "round-monster" ? action.verb === "round" ? "新增下一輪怪物" : "準備戰鬥怪物" : modalTitle(action.kind);
      await showInteractionModal(interaction, this.id(bound), title, this.modalFields({ ...action, preset: bound.preset }));
      return true;
    }
    const editsCombat = action.scene === "combat" && [
      "page", "combat-join", "combat-leave", "attack-target", "clear-target", "start", "end", "done", "aim", "reload", "delay",
      "attack", "attack-submit", "defense-submit",
    ].includes(action.kind);
    const personalPreparation = ["weapon-menu", "weapon-back", "config-submit", "weapon-submit", "weapon-remove", "slot", "ready", "modify"].includes(action.kind);
    const editsPrivate = Boolean(interaction.message) && (personalPreparation || [
      "round-advance", "round-discard", "round-monster-submit", "monster-remove", "monster-search-submit", "monster-page", "surprise", "private-result",
    ].includes(action.kind) || action.kind === "npc-edit-submit" && action.scene === "combat");
    if (editsCombat || editsPrivate) await deferComponentUpdate(interaction);
    else await deferInteractionResponse(interaction, true);
    await this.serial(`${action.guild}:${action.scope}`, async () => {
      try {
        if (!this.actions.has(id)) throw new Error("這個操作已處理，請使用最新面板");
        const session = await this.requireSession(action.guild, action.scope);
        if (session.sessionId !== action.session) throw new Error("團務已結束或變更");
        if (action.scene === "combat" && action.kind !== "npc" && session.combat?.id !== action.combatId) throw new Error("戰鬥已變更，請使用最新面板");
        if ((personalPreparation || action.kind === "npc-edit-submit") && action.actorFingerprint) {
          const participant = session.combat?.actors?.find((item) => item.id === action.target);
          if (!participant || JSON.stringify(participant) !== action.actorFingerprint) throw new Error("你的準備資料已更新，請開啟最新個人面板");
        } else if (!["page", "self", "npc-select", "combat-details", "combat-join", "combat-leave", "private-result"].includes(action.kind) && action.kind !== "npc" && (session[action.scene]?.revision ?? 0) !== action.revision) throw new Error("場景已更新，請使用最新面板，尚未擲骰或修改資料");
        if (editsCombat && session.combat?.panel && interaction.message && interaction.message.id !== session.combat.panel.messageId) {
          throw new Error("請用最新的戰鬥面板或重新輸入 /cc combat");
        }
        const target = action.target ?? actor;
        if (personalPreparation || action.kind === "chase-config-submit") this.authorize(session, actor, target);
        const args = [action.guild, action.scope, actor] as const;
        let result: SceneResult | undefined;
        if (action.kind === "combat-join" || action.kind === "combat-leave") {
          if (actor === session.kpUserId) return;
          await this.engine.setCombatParticipation(...args, action.kind === "combat-join");
          await this.refresh(action.guild, action.scope);
          return;
        }
        if (action.kind === "round-menu") {
          await this.showRoundOptions(interaction, action, session, actor);
          return;
        }
        if (action.kind === "monster-menu" || action.kind === "monster-search-submit" || action.kind === "monster-page") {
          const query = action.kind === "monster-search-submit" ? value(interaction, "query") : action.name;
          await this.showMonsterOptions(interaction, action, session, actor, action.verb ?? "prepare", query, action.kind === "monster-search-submit" ? 0 : action.page);
          return;
        }
        if (action.kind === "monster-remove") {
          const selection = interaction.data?.values?.[0];
          if (selection === undefined) throw new Error("請選擇一隻要移除的怪物");
          const round = action.verb === "round";
          const name = await this.engine.removeCombatMonster(...args, selection, round, action.revision);
          this.actions.delete(id);
          if (!round) await this.refresh(action.guild, action.scope);
          await this.showMonsterOptions(interaction, action, await this.requireSession(action.guild, action.scope),
            actor, action.verb ?? "prepare", action.name, action.page, `已移除「${safe(name)}」。`);
          return;
        }
        if (action.kind === "round-monster-submit") {
          const hp = value(interaction, "hp").split(/[/／]/u).map(strictInteger);
          if (hp.length !== 2) throw new Error("HP 請填目前／最大，例如 8/8");
          const [build, attacks, ...extra] = value(interaction, "build").split(/[/／]/u).map((part) => part.trim());
          if (extra.length) throw new Error("體格與攻擊次數請填 Build／次數，例如 1/3");
          if (action.preset && !attacks && this.monsters.get(action.preset)?.attacks === undefined) {
            throw new Error("這個範本沒有固定攻擊次數。請填本場採用的次數，例如體格 6 填 6/2，體格未知可填 /2。");
          }
          const attack = value(interaction, "monster_attack");
          const parts = attack.split(/[：:]/u).map((part) => part.trim());
          if (attack && parts.length !== 3) throw new Error("攻擊請填名稱:技能值:傷害，例如 爪擊:55:1D6");
          const [name, skill, damage] = parts;
          const nextRound = action.verb === "round";
          await this.engine.prepareMonster(...args, {
            name: value(interaction, "name"), hpCurrent: hp[0]!, hpMax: hp[1]!, dex: integer(interaction, "dex"),
            build: build ? strictInteger(build) : undefined, attacks: attacks ? strictInteger(attacks) : undefined,
            weapon: attack ? { name: name!, skillValue: strictInteger(skill!), damage: damage! } : undefined,
          }, nextRound);
          this.actions.delete(id);
          if (!nextRound) await this.refresh(action.guild, action.scope);
          await this.showMonsterOptions(interaction, action, await this.requireSession(action.guild, action.scope), actor, action.verb ?? "prepare", action.name, action.page);
          return;
        }
        if (action.kind === "round-advance" || action.kind === "round-discard") {
          result = await this.engine.nextRound(...args, "combat", action.kind === "round-discard");
          this.actions.delete(id);
          await this.refresh(action.guild, action.scope);
          const roundResult = ["已更新戰鬥面板。", result.privateText].filter(Boolean).join("\n\n");
          await this.showPrivateResult(interaction, { ...action, owner: actor }, roundResult);
          return;
        }
        if (action.kind === "combat-details" || action.kind === "private-result") {
          const details = action.text ?? session.combat?.lastResult ?? "目前沒有戰鬥結果。";
          await this.showPrivateResult(interaction, { ...action, owner: actor }, details, action.page);
          return;
        }
        if (action.kind === "page") {
          if (editsCombat) {
            await this.trpg.mutateSession(action.guild, action.scope, (current) => {
              if (current.sessionId !== action.session || !current.combat?.panel) throw new Error("戰鬥已結束，請用 /cc combat 開啟面板");
              current.combat.panel.page = action.page;
            });
            await this.refresh(action.guild, action.scope, true);
            return;
          }
          const panel = this.publicPanel({ ...action, revision: session[action.scene]?.revision ?? 0 }, session, action.page);
          await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components); return;
        }
        if (action.kind === "self" || action.kind === "npc-select") {
          if (action.scene === "combat" && action.kind === "self" && actor === session.kpUserId) {
            await this.showMonsterOptions(interaction, action, session, actor, "prepare"); return;
          }
          const selected = action.kind === "npc-select" ? interaction.data?.values?.[0] : target;
          if (!selected) throw new Error("未選擇 NPC"); this.authorize(session, actor, selected);
          const panel = this.personalPanel({ ...action, target: selected, owner: actor, revision: session[action.scene]?.revision ?? 0 }, session);
          await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components); return;
        }
        if (action.kind === "attack-target" || action.kind === "clear-target") {
          const victim = action.kind === "attack-target" ? interaction.data?.values?.[0] : undefined;
          if (action.kind === "attack-target" && !victim) throw new Error("請先選擇攻擊目標");
          await this.engine.selectCombatTarget(...args, victim);
          this.actions.delete(id);
          await this.refresh(action.guild, action.scope);
          return;
        }
        if (action.kind === "weapon-menu" || action.kind === "weapon-remove") {
          const participant = session.combat?.actors?.find((item) => item.id === target);
          if (session.combat?.phase !== "preparing" || !participant || participant.ready) throw new Error("請在戰鬥準備期間解除鎖定，再管理武器");
          let notice: string | undefined;
          let current = participant;
          if (action.kind === "weapon-remove") {
            const weaponId = interaction.data?.values?.[0];
            if (!weaponId) throw new Error("請選擇一項要移除的武器");
            const name = await this.engine.removeWeapon(...args, target, weaponId);
            this.actions.delete(id);
            const live = await this.requireSession(action.guild, action.scope);
            current = live.combat!.actors!.find((item) => item.id === target)!;
            notice = `已移除「${safe(name)}」。`;
            await this.refresh(action.guild, action.scope);
          }
          const options = WEAPON_PRESETS.map((preset) => ({
            label: preset.name, value: preset.id, description: preset.note ?? [WEAPON_TYPES[preset.type], preset.damage].filter(Boolean).join("｜"),
          }));
          const bound = { ...action, target, owner: actor, actorFingerprint: JSON.stringify(current) };
          const controls = [select(this.id({ ...bound, kind: "weapon" }), "選擇武器範本", options)];
          if (current.weapons.length) controls.push(select(this.id({ ...bound, kind: "weapon-remove" }), "移除已登記的武器",
            current.weapons.map((weapon, index) => ({ value: weapon.id, label: `${index + 1}｜${weapon.name}`.slice(0, 100) }))));
          controls.push(row(this.button(bound, "weapon-back", "返回個人準備")));
          await updateDeferredComponentMessage(this.applicationId, interaction,
            [notice, "可新增武器或移除誤加的項目。"].filter(Boolean).join("\n"), controls);
          return;
        }
        if (action.kind === "weapon-back") {
          const panel = this.personalPanel({ ...action, target, owner: actor, revision: session.combat?.revision ?? 0 }, session);
          await updateDeferredComponentMessage(this.applicationId, interaction, panel.content, panel.components); return;
        }
        if (action.kind === "surprise-menu" || action.kind === "surprise") {
          if (actor !== session.kpUserId) throw new Error("只有 KP 能標記突襲");
          if (action.kind === "surprise") {
            const selected = interaction.data?.values?.[0];
            if (!selected) throw new Error("請選擇角色");
            await this.engine.surprise(...args, selected, !session.combat?.actors?.find((item) => item.id === selected)?.surprise);
            this.actions.delete(id);
            await this.refresh(action.guild, action.scope);
          }
          await this.showKpOptions(interaction, action, await this.requireSession(action.guild, action.scope));
          return;
        }
        if (action.kind === "config-submit") {
          const hp = session.playerUserIds.includes(target) ? parseCombatHp(value(interaction, "hp")) : undefined;
          await this.engine.configureCombat(...args, target, integer(interaction, "dex"), optionalInteger(interaction, "tie"), value(interaction, "boost") === "是", hp);
        } else if (action.kind === "weapon-submit") {
          const skill = value(interaction, "skill").replaceAll("：", ":"); const split = skill.lastIndexOf(":");
          if (split < 1) throw new Error("技能請輸入 名稱:數值，例如 格鬥(鬥毆):60");
          const type = value(interaction, "type") as QuickWeapon["type"];
          if (!Object.hasOwn(WEAPON_TYPES, type)) throw new Error("請選武器類型");
          const [prepared, capacity, fault, ...extra] = value(interaction, "gun").split(/[/／]/u).map((item) => item.trim());
          if (extra.length || !["", "是", "否"].includes(prepared ?? "")) throw new Error("請依序填槍已準備／容量／故障值，例如 否/6/100；可留空");
          await this.engine.addWeapon(...args, target, {
            name: value(interaction, "name"), skillName: skill.slice(0, split), skillValue: strictInteger(skill.slice(split + 1)),
            damage: value(interaction, "damage"), type, prepared: type === "firearm" && prepared === "是",
            capacity: capacity ? strictInteger(capacity) : undefined, fault: fault ? strictInteger(fault) : undefined,
          });
        } else if (action.kind === "slot") await this.engine.setWeaponSlot(...args, target, action.slot!, interaction.data?.values?.[0] === "none" ? null : interaction.data?.values?.[0] ?? null);
        else if (action.kind === "ready" || action.kind === "modify") await this.engine.ready(...args, target, action.kind === "ready");
        else if (action.kind === "start") result = action.scene === "combat" ? await this.engine.startCombat(...args) : await this.engine.startChase(...args);
        else if (action.kind === "next") result = await this.engine.nextRound(...args, action.scene);
        else if (action.kind === "end") {
          await this.engine.end(...args, action.scene);
          if (editsCombat) await this.closeCombatPanel(action.guild, action.scope, session.combat);
          else result = { text: "場景已結束。" };
        }
        else if (action.kind === "done" || action.kind === "aim" || action.kind === "reload" || action.kind === "delay") result = await this.engine.combatAction(...args, action.kind, interaction.data?.values?.[0], action.slot);
        else if (action.kind === "attack" || action.kind === "attack-submit") {
          const attack = action.attack;
          if (!attack || !action.victim) throw new Error("請先選擇目標和武器");
          const [shots, fault, ...extra] = value(interaction, "shots").split(/[/／]/u).map((part) => part.trim());
          if (extra.length) throw new Error("請填發數／故障值，例如 1/96");
          const range = value(interaction, "range");
          const band = range ? attack.weapon.damage.split("/")[Number(range)] : undefined;
          if (range && !band) throw new Error("請選擇距離對應的傷害");
          result = await this.engine.launchAttack(...args, action.victim, attack.slot, {
            bonus: optionalInteger(interaction, "bonus"),
            shots: shots ? strictInteger(shots) : undefined,
            fault: fault ? strictInteger(fault) : optionalInteger(interaction, "fault"),
            damage: band ?? (value(interaction, "damage") || undefined),
            maneuver: attack.maneuver,
            attackerBuild: optionalInteger(interaction, "build"),
            attackerDamageBonus: value(interaction, "db") || undefined,
            rules: (value(interaction, "rules") || undefined) as CombatRules | undefined,
          });
        } else if (action.kind === "defense-submit") {
          if (action.verb === "none" && value(interaction, "confirm") !== "確認") throw new Error("請輸入 確認，尚未擲骰");
          result = await this.engine.defend(...args, action.verb as "fight" | "dodge" | "none", action.verb === "none" ? 0 : integer(interaction, "skill"), optionalInteger(interaction, "build"), value(interaction, "damage") || undefined);
        }
        else if (action.kind === "chase-config-submit") {
          const role = value(interaction, "role");
          if (!["pursuer", "escape", "observer"].includes(role)) throw new Error("角色填 pursuer／escape／observer");
          result = await this.engine.configureChase(...args, target, { role: role as "pursuer" | "escape" | "observer", mov: integer(interaction, "mov"), dex: integer(interaction, "dex"), checkValue: integer(interaction, "skill"), vehicle: value(interaction, "vehicle") === "是" });
        } else if (action.kind === "locations-submit") await this.engine.setLocations(...args, value(interaction, "names").split(/\n/u).filter((name) => name.trim()), integer(interaction, "gap"));
        else if (action.kind === "obstacle-submit") {
          const difficulty = value(interaction, "difficulty"); if (!["regular", "hard", "extreme"].includes(difficulty)) throw new Error("難度請填 regular／hard／extreme");
          await this.engine.addObstacle(...args, { from: integer(interaction, "from") - 1, name: value(interaction, "name"), skill: value(interaction, "skill"), difficulty: difficulty as "regular" | "hard" | "extreme", damage: value(interaction, "damage") || undefined });
        } else if (["chase-move", "chase-done", "chase-obstacle-submit", "chase-other-submit"].includes(action.kind)) result = await this.engine.chaseAction(...args, target,
          action.kind === "chase-move" ? "move" : action.kind === "chase-done" ? "done" : action.kind === "chase-obstacle-submit" ? "obstacle" : "other",
          { value: optionalInteger(interaction, "skill"), bonusAp: optionalInteger(interaction, "bonus"), cost: optionalInteger(interaction, "cost"), note: value(interaction, "note") });
        else if (action.kind === "npc" || action.kind === "npc-edit-submit") {
          const hp = value(interaction, "hp") ? value(interaction, "hp").split("/").map((raw) => raw.trim() ? strictInteger(raw) : undefined) : [undefined, undefined];
          const stats = value(interaction, "stats") ? value(interaction, "stats").split("/").map((raw) => raw.trim() ? strictInteger(raw) : undefined) : [undefined, undefined, undefined];
          if (hp.length !== 2 || stats.length !== 3) throw new Error("HP 填目前/最大；數值填 DEX/MOV/Build，未知欄可留空");
          const db = value(interaction, "db"); if (db && !/^[+-]?(?:\d+|\d*d\d+)$/iu.test(db)) throw new Error("DB 格式不合法");
          const input = { hpCurrent: hp[0], hpMax: hp[1], dex: stats[0], mov: stats[1], build: stats[2], attacks: optionalInteger(interaction, "attacks"), note: value(interaction, "note") || undefined };
          if (action.kind === "npc-edit-submit") { await this.engine.updateNpc(...args, target, { ...input, damageBonus: db || undefined }); result = { text: "已補充 NPC 明確數值；其餘未知項目維持 —。" }; }
          else {
            const npcId = await this.engine.addNpc(...args, { ...input, name: action.name! });
            if (db) await this.trpg.mutateSession(action.guild, action.scope, (current) => { current.npcs!.find((npc) => npc.id === npcId)!.damageBonus = db; });
            result = { text: `已建立臨時 NPC「${safe(action.name!)}」。武器與攻防技能由 KP 在場景的 NPC 選單設定。` };
          }
        } else throw new Error("不支援此場景操作");
        this.actions.delete(id);
        await this.refresh(action.guild, action.scope);
        if (editsCombat) {
          if (result?.privateText) await this.privateResult(interaction, result.privateText);
        } else if (personalPreparation || action.kind === "npc-edit-submit" && action.scene === "combat") {
          const live = await this.requireSession(action.guild, action.scope);
          if (action.verb === "kp-settings") {
            await this.showKpOptions(interaction, action, live, result?.text);
          } else {
            const panel = this.personalPanel({ ...this.base(action.guild, action.channel, live, action.scene), target, owner: actor }, live);
            const notice = action.kind === "weapon-submit" ? "已新增武器。可在下方選擇快捷欄。" : result?.text;
            await updateDeferredComponentMessage(this.applicationId, interaction, [panel.content, notice].filter(Boolean).join("\n"), panel.components);
          }
        } else if (result) {
          await updateDeferredComponentMessage(this.applicationId, interaction, "操作已完成，結果已公開。", []);
          await this.result(interaction, result);
        } else {
          await updateDeferredComponentMessage(this.applicationId, interaction, "已更新場景面板。", []);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "操作失敗，請重新開啟面板";
        if (editsPrivate) await showComponentWarning(this.applicationId, interaction, message);
        else if (editsCombat) await sendInteractionFollowup(this.applicationId, interaction.token, message, true);
        else await updateDeferredComponentMessage(this.applicationId, interaction, message, []);
      }
    });
    return true;
  }

  private publicPanel(action: Omit<Action, "expires" | "kind">, session: TrpgSession, page = 0): ScenePanel {
    const scene = session[action.scene];
    if (!scene?.active) return { content: "此場景已結束。", components: [] };
    const rows: unknown[] = [], lines = [`**【${action.scene === "combat" ? "戰鬥" : "追逐"}｜${scene.phase === "preparing" ? "準備" : `第 ${scene.round} 輪`}】**`];
    const detail = action.scene === "combat" ? session.combat?.lastResult : undefined;
    const actors = actorsInOrder<CombatActor | ChaseActor>(scene);
    const count = Math.max(1, Math.ceil(actors.length / 8)); page = Math.min(Math.max(page, 0), count - 1);
    const displayed = actors.slice(page * 8, (page + 1) * 8);
    let combatStartDisabled = false;
    if (action.scene === "combat") {
      const combat = session.combat!;
      lines.push(combat.rules === "pulp" ? "規則：Pulp Cthulhu（玩家英雄傷勢）" : "規則：CoC 7 版");
      if (session.combatOnly) lines.push(`獨立戰鬥｜KP <@${session.kpUserId}>`);
      if (combat.phase === "preparing") {
        const participants = combat.actors ?? [];
        const readyCount = participants.filter((item) => isCombatActorReady(session, item)).length;
        combatStartDisabled = readyCount === 0 || readyCount !== participants.length;
        lines.push(`準備完成 ${readyCount}/${participants.length}｜入列玩家請填目前／最大 HP 和 DEX，再按「準備完成」。`);
        if (!combat.actors?.length) lines.push("目前還沒有角色入列。");
      }
      for (const actor of displayed as NonNullable<typeof combat.actors>) {
        const state = session.players.find((item) => item.userId === actor.id) ?? session.npcs?.find((item) => item.id === actor.id);
        lines.push(`${sceneActorLabel(session, actor.id)}｜DEX ${actor.dex ?? "待補"}｜${combat.phase === "preparing" ? isCombatActorReady(session, actor) ? "✅ 準備完成" : "尚未準備" : actor.done ? "已完成" : `剩 ${actor.remaining} 次攻擊`}｜HP ${state?.hpCurrent ?? "—"}/${state?.hpMax ?? "—"}${state?.hpDead ? "【死亡】" : state?.hpDying ? "【瀕死】" : state?.hpUnconscious ? "【昏迷】" : ""}${actor.surprise ? "【突襲／措手不及】" : ""}`);
      }
      if (combat.phase === "running") {
        const current = combat.order?.map((id) => combat.actors?.find((actor) => actor.id === id)).find((actor) => actor && !actor.done);
        lines.push(`**目前行動：${current ? sceneActorLabel(session, current.id) : "全員完成"}**`);
        if (combat.pending) {
          const pending = combat.pending;
          lines.push(`**待回應：** ${sceneActorLabel(session, pending.attackerId)} → ${sceneActorLabel(session, pending.targetId)}｜${safe(pending.weapon.name)}${pending.rules ? pending.rules === "pulp" ? "｜本次 Pulp" : "｜本次 CoC 7 版" : ""}`);
          const dodge = pending.weapon.type === "firearm" ? "俯衝躲避" : "閃避";
          rows.push(row(...(isRangedWeapon(pending.weapon.type) ? ["dodge", "none"] : ["fight", "dodge"]).map((verb) => this.button(action, "defense", verb === "fight" ? "反擊" : verb === "dodge" ? dodge : "不躲避", { target: pending.targetId, owner: session.playerUserIds.includes(pending.targetId) ? pending.targetId : session.kpUserId, verb }))));
        } else if (current) {
          const owner = session.playerUserIds.includes(current.id) ? current.id : session.kpUserId;
          const selected = combat.selectedTarget;
          const targets = displayed.filter((item) => item.id !== current.id && !session.players.find((player) => player.userId === item.id)?.hpDead && !session.npcs?.find((npc) => npc.id === item.id)?.hpDead);
          const weapons = current.slots.map((id) => current.weapons.find((weapon) => weapon.id === id));
          if (targets.length) rows.push(select(this.id({ ...action, kind: "attack-target", target: current.id, owner }), "選擇攻擊目標（其他目標可換頁）", targets.map((item) => ({ label: plainLabel(session, item.id), value: item.id, default: item.id === selected }))));
          if (selected) {
            lines.push(`**目標：** ${sceneActorLabel(session, selected)}`);
            const bound = { owner, target: current.id, victim: selected };
            const stats = resourcePlayer(session, current.id);
            const attacks = weapons.flatMap((weapon, slot): AttackChoice[] => weapon ? [{
              slot, weapon, label: `${slot + 1}｜${weapon.name}`.slice(0, 80),
              missingBuild: false, missingDb: stats.damageBonus === undefined,
            }] : []);
            if (weapons[0] && !isRangedWeapon(weapons[0].type)) attacks.push({
              slot: 0, weapon: weapons[0], label: "戰技（欄 1）", maneuver: true,
              missingBuild: stats.buildValue === undefined, missingDb: false,
            });
            if (!attacks.length) lines.push("這名角色尚未登記快捷武器。");
            const choices = attacks.map((attack) => this.button(action, "attack", attack.label, { ...bound, attack }, attack.maneuver ? 2 : 1));
            rows.push(row(...choices, this.button(action, "clear-target", "取消目標", { owner })));
            if (attacks.length) rows.push(select(this.id({ ...action, ...bound, kind: "attack-adjust", attackChoices: attacks }),
              "調整本次攻擊（選武器或戰技）", attacks.map(({ label }, index) => ({ label, value: String(index) }))));
          }
          const reload = weapons[0]?.type === "firearm" ? [this.button(action, "reload", "換彈（欄 1）", { owner })] : [];
          rows.push(row(this.button(action, "done", "完成一次行動", { owner }), this.button(action, "aim", "瞄準", { owner }), ...reload));
          const other = combat.order!.filter((id) => id !== current.id && !combat.actors!.find((item) => item.id === id)!.done).slice(0, 25);
          if (other.length && !selected) rows.push(select(this.id({ ...action, kind: "delay", owner }), "延後到選定角色之後", other.map((id) => ({ label: plainLabel(session, id), value: id }))));
        }
      }
    } else {
      const chase = session.chase!;
      lines.push(`地點：${chase.locations.map((name, index) => `${index + 1}.${safe(name)}`).join(" → ").slice(0, 650) || "請 KP 設定"}`);
      for (const actor of displayed as NonNullable<typeof chase.actors>) lines.push(`${actorLabel(session, actor.id)}｜${actor.role}｜MOV ${actor.mov} → ${actor.adjustedMov}｜DEX ${actor.dex}｜${chase.phase === "running" ? `${safe(chase.locations[actor.position] ?? "—")}｜AP ${actor.ap}/${actor.apMax}${actor.done ? "（完成）" : ""}` : "已完成速度檢定"}`);
      if (chase.phase === "running") {
        const current = chase.order?.find((id) => !chase.actors!.find((actor) => actor.id === id)!.done);
        lines.push(`目前行動：${current ? actorLabel(session, current) : "全員完成"}`);
        if (current) { const bound = { target: current, owner: session.playerUserIds.includes(current) ? current : session.kpUserId };
          rows.push(row(this.button(action, "chase-move", "移動", bound), this.button(action, "chase-obstacle", "處理障礙", bound), this.button(action, "chase-other", "其他行動", bound), this.button(action, "chase-done", "本輪完成", bound))); }
      }
    }
    const editableNpcs = (session.npcs ?? []).filter((npc) => npc.id).slice(0, 25);
    if (scene.phase === "running" && editableNpcs.length && action.scene === "chase") rows.push(select(this.id({ ...action, kind: "npc-edit", owner: session.kpUserId }), "KP：補充 NPC 未知數值", editableNpcs.map((npc) => ({ label: npc.name.slice(0, 100), value: npc.id! }))));
    if (scene.phase === "preparing") {
      rows.unshift(row(
        this.button(action, "self", "設定自己的準備"),
        this.button(action, "start", action.scene === "combat" ? "開始戰鬥" : "全員準備後開始", { owner: session.kpUserId }, 2, combatStartDisabled),
      ));
      if (action.scene === "combat") rows.unshift(row(this.button(action, "combat-join", "加入戰鬥", {}, 1), this.button(action, "combat-leave", "退出戰鬥")));
      const npcs = (session.npcs ?? []).filter((npc) => npc.id && (action.scene !== "combat" || session.combat?.actors?.some((item) => item.id === npc.id))).slice(0, 25);
      if (npcs.length) rows.push(select(this.id({ ...action, kind: "npc-select", owner: session.kpUserId }), "KP：設定臨時 NPC", npcs.map((npc) => ({ label: npc.name.slice(0, 100), value: npc.id! }))));
      if (action.scene === "chase") rows.push(row(this.button(action, "locations", "設定地點", { owner: session.kpUserId }), this.button(action, "obstacle", "新增障礙", { owner: session.kpUserId })));
    }
    const controls = [this.button(action, "end", "結束場景", { owner: session.kpUserId }, 4)];
    if (scene.phase === "running" && (action.scene === "chase" || !session.combat?.pending && !session.combat?.selectedTarget)) {
      controls.unshift(this.button(action, action.scene === "combat" ? "round-menu" : "next", "下一回合", { owner: session.kpUserId }));
    }
    if (action.scene === "combat") {
      if (scene.phase === "preparing") controls.push(this.button(action, "monster-menu", "KP 準備怪物", { owner: session.kpUserId }));
      controls.push(this.button(action, "surprise-menu", "KP 設定", { owner: session.kpUserId, page }));
    }
    else if (scene.phase === "running") controls.push(this.button(action, "obstacle", "新增障礙", { owner: session.kpUserId }));
    if (action.scene === "combat" && count > 1) controls.push(this.button(action, "page", "切換名單頁", { page: (page + 1) % count }));
    else if (action.scene === "chase") {
      if (page > 0) controls.push(this.button(action, "page", "上一頁", { page: page - 1 }));
      if (page + 1 < count) controls.push(this.button(action, "page", "下一頁", { page: page + 1 }));
    }
    if (count > 1) lines.push(`第 ${page + 1}/${count} 頁`);
    let content = lines.join("\n");
    if (detail) {
      const result = `\n\n**【最近結果】**\n${detail}`;
      const remaining = 1940 - content.length;
      if (result.length > remaining) {
        controls.push(this.button(action, "combat-details", "完整結果"));
        const prefix = result.slice(0, Math.max(0, remaining));
        content += prefix.slice(0, prefix.lastIndexOf("\n")) + "\n…（點「完整結果」查看）";
      } else content += result;
    }
    rows.push(row(...controls));
    return { content: content.slice(0, 1975), components: rows.slice(0, 5) };
  }

  private personalPanel(action: Omit<Action, "expires" | "kind">, session: TrpgSession): { content: string; components: unknown[] } {
    if (action.scene === "chase") return { content: "登記本次追逐角色與速度資料；確認後只擲一次速度檢定，不自動讀角卡。", components: [row(this.button(action, "chase-config", "設定追逐角色"))] };
    const participant = session.combat?.actors?.find((item) => item.id === action.target);
    if (session.combat?.phase !== "preparing") throw new Error("目前不是戰鬥準備階段");
    if (!participant) throw new Error("請先在公開面板按「加入戰鬥」");
    action = { ...action, actorFingerprint: JSON.stringify(participant) };
    const player = session.players.find((item) => item.userId === participant.id);
    const hp = player?.hpCurrent !== undefined && player.hpMax !== undefined ? `${player.hpCurrent}/${player.hpMax}` : "";
    const lines = [`**【個人準備】**｜DEX ${participant.dex ?? "未填"}｜${participant.ready ? "已鎖定，先按修改才能變更" : "尚未鎖定"}`];
    if (player) lines.push(`**HP（目前／最大）** ${hp || "未填"}${participant.hpConfirmed ? "" : "｜本場待確認"}`);
    const rows: unknown[] = [];
    if (!participant.ready) {
      rows.push(row(this.button(action, "config", player ? "填寫 HP／DEX" : "DEX／同值技能", { hpForForm: player ? hp : undefined }), this.button(action, "weapon-menu", "武器管理")));
      for (let slot = 0; slot < 3; slot++) {
        const selected = participant.weapons.find((weapon) => weapon.id === participant.slots[slot]); lines.push(`欄 ${slot + 1}：${safe(selected?.name ?? "無")}`);
        rows.push(select(this.id({ ...action, kind: "slot", slot }), `武器欄 ${slot + 1}`, [{ label: "無", value: "none", default: !selected }, ...participant.weapons.map((weapon) => ({ label: weapon.name.slice(0, 100), description: `${weapon.skillName} ${weapon.skillValue}｜${weapon.damage}`.slice(0, 100), value: weapon.id, default: weapon.id === selected?.id }))]));
      }
    }
    rows.push(row(this.button(action, participant.ready ? "modify" : "ready", participant.ready ? "修改" : "準備完成", {}, 3), ...(!session.playerUserIds.includes(action.target!) ? [this.button(action, "npc-edit", "補充 NPC 未知數值")] : [])));
    return { content: lines.join("\n"), components: rows };
  }

  private modalFields(action: Action): unknown[] {
    switch (action.kind) {
      case "config": return [
        ...(action.hpForForm === undefined ? [] : [field("hp", "目前 HP／最大 HP，例如 10/12", true, action.hpForForm)]),
        field("dex", "DEX"), field("tie", "DEX 同值時的相關戰鬥技能值", false), field("boost", "此情境先手 +50 DEX？填 是／否", false),
      ];
      case "weapon": {
        const preset = findWeaponPreset(action.preset);
        const gun = preset && (preset.capacity !== undefined || preset.fault !== undefined) ? `否/${preset.capacity ?? ""}/${preset.fault ?? ""}` : undefined;
        return [modalField("name", "武器名稱", true, preset?.id === "custom" ? undefined : preset?.name.split("｜").at(-1)),
          modalField("skill", "技能名稱:數值", true, presetSkill(preset)),
          modalField("damage", "傷害骰式，可含 DB、半DB", true, preset?.damage),
          modalSelect("type", "武器類型", Object.entries(WEAPON_TYPES), preset?.type ?? "melee"),
          modalField("gun", "槍已準備／容量／故障值", false, gun, "如 否/6/100。無欄位可留空。")];
      }
      case "defense": return action.verb === "none" ? [field("confirm", "填 確認 接受不躲避", true)] : [field("skill", "本次反擊／閃避技能值"), field("build", "戰技首次需自己的 Build", false), field("damage", "反擊傷害骰式（可含 DB）", false)];
      case "chase-config": return [field("role", "分類 pursuer／escape／observer"), field("mov", "MOV"), field("dex", "DEX"), field("skill", "步行 CON／車輛駕駛技能值"), field("vehicle", "是否車輛？填 是／否", false)];
      case "locations": return [field("names", "地點，每行一個（至少三個）", true, undefined, 2), field("gap", "初始間距 1 或 2", true, "2")];
      case "obstacle": return [field("from", "障礙起點編號（從 1 起算）"), field("name", "障礙名稱"), field("skill", "可用技能"), field("difficulty", "難度 regular／hard／extreme", true, "regular"), field("damage", "失敗傷害骰式（可留空）", false)];
      case "chase-obstacle": return [field("skill", "障礙技能值"), field("bonus", "額外花費 AP 換獎勵骰 0／1／2", false, "0")];
      case "chase-other": return [field("cost", "花費 AP", true, "1"), field("note", "本次行動說明", false)];
      case "npc-edit": return [field("hp", "首次 HP 目前/最大（已知則留空）", false), field("stats", "DEX/MOV/Build（未知可留空）", false), field("attacks", "每輪攻擊次數（進行中不可重設）", false), field("db", "DB", false), field("note", "備註", false)];
      case "monster-search": return [field("query", "名稱、別名或分類", true, action.name)];
      case "round-monster": {
        const preset = this.monsters.get(action.preset);
        const buildAndAttacks = preset && (preset.build !== undefined || preset.attacks !== undefined) ? `${preset.build ?? ""}/${preset.attacks ?? ""}` : undefined;
        const attacksLabel = preset && preset.attacks === undefined ? "Build／每輪攻擊次數（請確認次數）" : "體格 Build／每輪攻擊次數（選填）";
        return [
          field("name", "怪物名稱", true, preset?.name), field("hp", "目前 HP／最大 HP，例如 8/8", true, preset?.hp === undefined ? undefined : `${preset.hp}/${preset.hp}`),
          field("dex", "DEX（決定行動順序）", true, preset?.dex?.toString()),
          field("build", attacksLabel, Boolean(preset && preset.attacks === undefined), buildAndAttacks),
          field("monster_attack", "近戰攻擊 名稱:技能值:傷害（選填）", false, preset?.attack),
        ];
      }
      default: throw new Error("不支援此表單");
    }
  }
  private authorize(session: TrpgSession, actor: string, target: string): void {
    if (session.playerUserIds.includes(target)) { if (actor !== target) throw new Error("只能設定自己的準備資料"); }
    else if (actor !== session.kpUserId || !session.npcs?.some((npc) => npc.id === target)) throw new Error("只能由 KP 設定本次 NPC");
  }
  private async showKpOptions(interaction: FeatureInteraction, action: Omit<Action, "expires" | "kind">, session: TrpgSession, notice?: string): Promise<void> {
    const candidates = actorsInOrder(session.combat).slice((action.page ?? 0) * 8, ((action.page ?? 0) + 1) * 8);
    const npcs = (session.npcs ?? []).filter((npc) => npc.id).slice(0, 25);
    const bound = { ...action, owner: session.kpUserId, revision: session.combat?.revision ?? 0, verb: "kp-settings" };
    const controls = [];
    if (candidates.length) controls.push(select(this.id({ ...bound, kind: "surprise" }), "切換本頁角色的突襲標記", candidates.map((item) => ({ label: plainLabel(session, item.id), value: item.id, description: item.surprise ? "已標記突襲" : "未標記突襲" }))));
    if (npcs.length) controls.push(select(this.id({ ...bound, kind: "npc-edit" }), "補充 NPC 未知數值", npcs.map((npc) => ({ label: npc.name.slice(0, 100), value: npc.id! }))));
    const prompt = controls.length ? "選角色切換突襲標記，或補充 NPC 數值。" : "目前沒有可設定的角色。";
    await updateDeferredComponentMessage(this.applicationId, interaction, [prompt, notice].filter(Boolean).join("\n"), controls);
  }
  private async showPrivateResult(interaction: FeatureInteraction, action: Omit<Action, "expires" | "kind">, content: string, page = 0): Promise<void> {
    const chunks = splitDiscordMessage(content, 1920);
    const bound = { ...action, text: content };
    const buttons = [
      ...(page > 0 ? [this.button(bound, "private-result", "上一頁", { page: page - 1 })] : []),
      ...(page + 1 < chunks.length ? [this.button(bound, "private-result", "下一頁", { page: page + 1 })] : []),
    ];
    await updateDeferredComponentMessage(this.applicationId, interaction, chunks[page] ?? content, buttons.length ? [row(...buttons)] : []);
  }
  private async requireSession(guild: string, scope: string): Promise<TrpgSession> { const session = await this.trpg.getSession(guild, scope); if (!session) throw new Error("目前沒有進行中的團務"); return session; }
  private base(guild: string, channel: string, session: TrpgSession, scene: Kind): Omit<Action, "kind" | "expires"> { return { guild, scope: session.scopeId, channel, session: session.sessionId, revision: session[scene]?.revision ?? 0, scene, combatId: scene === "combat" ? session.combat?.id : undefined }; }
  private button(action: Omit<Action, "kind" | "expires">, kind: string, label: string, extra: Partial<Action> = {}, style = 2, disabled = false): unknown { return { type: 2, style, label, custom_id: this.id({ ...action, ...extra, kind }), ...(disabled ? { disabled } : {}) }; }
  private id(action: Omit<Action, "expires">): string { for (const [id, item] of this.actions) if (item.expires < Date.now()) this.actions.delete(id); const id = randomUUID(); this.actions.set(id, { ...action, expires: Date.now() + 20 * 60_000 }); return `cocscene:${id}`; }
  private async result(interaction: FeatureInteraction, result: SceneResult): Promise<void> { for (const chunk of splitDiscordMessage(result.text)) await sendInteractionFollowup(this.applicationId, interaction.token, chunk, false); for (const chunk of result.privateText ? splitDiscordMessage(result.privateText) : []) await sendInteractionFollowup(this.applicationId, interaction.token, chunk, true); }
  private async privateResult(interaction: FeatureInteraction, text: string): Promise<void> {
    for (const chunk of splitDiscordMessage(text)) await sendInteractionFollowup(this.applicationId, interaction.token, chunk, true);
  }
  private async serial(key: string, operation: () => Promise<void>): Promise<void> { const prior = this.queues.get(key) ?? Promise.resolve(); const next = prior.catch(() => {}).then(operation); this.queues.set(key, next); try { await next; } finally { if (this.queues.get(key) === next) this.queues.delete(key); } }
}

function row(...components: unknown[]): unknown { return { type: 1, components }; }
function select(custom_id: string, placeholder: string, options: unknown[]): unknown { return row({ type: 3, custom_id, placeholder, min_values: 1, max_values: 1, options }); }
function field(custom_id: string, label: string, required = true, preset?: string, style = 1): unknown { return row({ type: 4, custom_id, label, style, required, max_length: style === 2 ? 2000 : 200, ...(preset ? { value: preset } : {}) }); }
function modalField(custom_id: string, label: string, required: boolean, preset?: string, description?: string): unknown {
  return { type: 18, label, description, component: { type: 4, custom_id, style: 1, required, max_length: 200, value: preset || undefined } };
}
function attackFields(attack: AttackChoice, advanced: boolean): unknown[] {
  const { weapon, maneuver, missingBuild, missingDb } = attack;
  const fields: unknown[] = [];
  if (advanced) fields.push(
    modalSelect("rules", "本次傷勢規則", [["", "沿用戰鬥設定"], ["coc", "CoC 7 版"], ["pulp", "Pulp Cthulhu"]], ""),
    modalField("bonus", "獎懲骰 -2 至 2（0 = 無）", false, "0"),
  );
  if (maneuver) {
    if (missingBuild) fields.push(modalField("build", "你的體格（Build）", true, undefined, "請填角卡上的體格，例如 0。"));
    return fields;
  }
  if (weapon.type === "firearm") {
    if (advanced) fields.push(modalField("shots", "發數／故障值", weapon.fault === undefined,
      weapon.fault === undefined ? undefined : `1/${weapon.fault}`, "例如 1/96。平常沿用武器的故障值。"));
    else if (weapon.fault === undefined) fields.push(modalField("fault", "武器故障值", true, undefined, "自訂槍械尚未設定故障值。"));
  }
  const bands = weapon.damage.split("/").map((damage) => damage.trim());
  if (advanced) {
    const presets = bands.length === 1 ? "可直接沿用武器的傷害。" : `武器的各段傷害為 ${weapon.damage}，請依距離填其中一組。`;
    fields.push(modalField("damage", "本次傷害骰式", bands.length > 1, bands.length === 1 ? bands[0] : undefined, presets.slice(0, 100)));
  } else if (bands.length > 25) {
    fields.push(modalField("damage", "距離對應的傷害骰式", true, undefined, "請從武器登記的各段傷害選一組。"));
  } else if (bands.length > 1) {
    const options = bands.map((damage, index): [string, string] => [String(index), `第 ${index + 1} 段｜${damage}`.slice(0, 100)]);
    fields.push(modalSelect("range", "選擇距離對應的傷害", options, ""));
  }
  if (missingDb && (advanced || bands.some((damage) => /DB/iu.test(damage)))) {
    fields.push(modalField("db", "你的傷害加值（DB）", !advanced && bands.every((damage) => /DB/iu.test(damage)),
      undefined, "所選傷害含 DB 時請填角卡上的傷害加值，例如 0 或 +1D4。"));
  }
  return fields;
}
function modalSelect(custom_id: string, label: string, choices: [string, string][], selected: string): unknown {
  return { type: 18, label, component: {
    type: 3, custom_id, min_values: 1, max_values: 1, required: true,
    options: choices.map(([key, label]) => ({ value: key || "default", label, default: key === selected })),
  } };
}
function value(interaction: FeatureInteraction, id: string): string {
  for (const row of interaction.data?.components ?? []) {
    for (const input of row.component ? [row.component] : row.components ?? []) {
      if (input.custom_id === id) return (input.values?.[0] === "default" ? "" : input.values?.[0] ?? input.value)?.trim() ?? "";
    }
  }
  return "";
}
function parseCombatHp(raw: string): { current: number; max: number } {
  const pair = /^(\d+)\s*[/／]\s*(\d+)$/u.exec(raw);
  if (!pair) throw new Error("請填目前／最大 HP，例如 10/12");
  return { current: strictInteger(pair[1]!), max: strictInteger(pair[2]!) };
}
function strictInteger(raw: string): number { if (!/^-?\d+$/u.test(raw.trim()) || !Number.isSafeInteger(Number(raw))) throw new Error("數值欄位必須填安全整數"); return Number(raw); }
function integer(interaction: FeatureInteraction, id: string): number { return strictInteger(value(interaction, id)); }
function optionalInteger(interaction: FeatureInteraction, id: string): number | undefined { return value(interaction, id) ? integer(interaction, id) : undefined; }
function context(interaction: FeatureInteraction) { const actor = interaction.member?.user?.id ?? interaction.user?.id; if (!interaction.guild_id || !interaction.channel_id || !actor) throw new Error("請在伺服器團務頻道使用"); return { guild: interaction.guild_id, channel: interaction.channel_id, actor }; }
function plainLabel(session: TrpgSession, id: string): string { return (session.npcs?.find((npc) => npc.id === id)?.name ?? `玩家 ${id}`).slice(0, 100); }
function sceneActorLabel(session: TrpgSession, id: string): string { return session.playerUserIds.includes(id) ? actorLabel(session, id) : safe(plainLabel(session, id)); }
function actorsInOrder<T extends { id: string }>(scene?: { actors?: T[]; phase?: string; order?: string[] }): T[] {
  const actors = [...(scene?.actors ?? [])];
  const order = scene?.order;
  return scene?.phase === "running" && order ? actors.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) : actors;
}
function missingDiscordMessage(error: unknown): boolean {
  return error instanceof Error && /^Discord API 404\b/u.test(error.message);
}
function safe(text: string): string { return text.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
function modalTitle(kind: string): string { return ({ config: "戰鬥準備資料", weapon: "快捷武器資料", defense: "回應攻防", locations: "追逐地點", obstacle: "追逐障礙", "chase-config": "本次追逐速度資料", "chase-obstacle": "處理障礙", "chase-other": "其他追逐行動", "monster-search": "搜尋怪物範本" } as Record<string, string>)[kind] ?? "場景操作"; }
