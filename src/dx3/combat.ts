import { randomUUID } from "node:crypto";
import type { TrpgService } from "../trpg/service.ts";
import type { TrpgSession } from "../trpg/types.ts";
import type { Dx3CombatActor, Dx3CombatState, Dx3PlayerState } from "./session.ts";

export type Dx3CombatConfig = {
  hpCurrent: number;
  hpMax: number;
  actionValue: number;
};

export type Dx3EnemyInput = Dx3CombatConfig & { name: string };

export class Dx3CombatService {
  private readonly trpg: TrpgService;

  constructor(trpg: TrpgService) { this.trpg = trpg; }

  async getSession(guildId: string, scopeId: string): Promise<TrpgSession | undefined> {
    const session = await this.trpg.getSession(guildId, scopeId);
    if (session) requireDx3(session);
    return session;
  }

  async open(guildId: string, scopeId: string, actorId: string): Promise<Dx3CombatState> {
    return this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      gm(session, actorId);
      const state = (session.dx3 ??= { players: [] });
      state.combat ??= {
        id: randomUUID(), active: true, phase: "preparing", round: 1, revision: 0, actors: [], order: [],
      };
      return structuredClone(state.combat);
    }, { hostId: actorId, system: "dx3" });
  }

  async bindPanel(guildId: string, scopeId: string, combatId: string, channelId: string, messageId: string): Promise<void> {
    await this.trpg.mutateSession(guildId, scopeId, (session) => {
      const combat = requireCombat(session, combatId);
      combat.panel = { channelId, messageId };
    });
  }

  async join(guildId: string, scopeId: string, actorId: string, join: boolean): Promise<void> {
    await this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      const combat = requireCombat(session, undefined, "preparing");
      if (session.combatOnly) {
        if (join && !session.playerUserIds.includes(actorId)) session.playerUserIds.push(actorId);
        if (!join) {
          session.playerUserIds = session.playerUserIds.filter((id) => id !== actorId);
          session.dx3!.players = session.dx3!.players.filter((item) => item.userId !== actorId);
        }
      } else player(session, actorId);
      const found = combat.actors.find((item) => item.id === actorId);
      if (join && !found) {
        const state = ensurePlayer(session, actorId);
        combat.actors.push({ id: actorId, actionValue: state.actionValue, ready: false, done: false });
      } else if (!join && found) {
        combat.actors = combat.actors.filter((item) => item.id !== actorId);
      }
      bump(combat);
    });
  }

  async configurePlayer(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    input: Dx3CombatConfig,
  ): Promise<Dx3PlayerState> {
    return this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      player(session, targetId);
      selfOrGm(session, actorId, targetId);
      const combat = requireCombat(session, undefined, "preparing");
      const participant = combat.actors.find((item) => item.id === targetId && !item.npc);
      if (!participant) throw new Error("請先加入戰鬥");
      const values = config(input);
      const state = ensurePlayer(session, targetId);
      Object.assign(state, values);
      participant.actionValue = values.actionValue;
      participant.ready = false;
      bump(combat);
      return structuredClone(state);
    });
  }

  async ready(guildId: string, scopeId: string, actorId: string, ready: boolean): Promise<void> {
    await this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      const combat = requireCombat(session, undefined, "preparing");
      const participant = combat.actors.find((item) => item.id === actorId && !item.npc);
      if (!participant) throw new Error("請先加入戰鬥");
      if (ready) {
        const state = ensurePlayer(session, actorId);
        if (state.hpCurrent === undefined || state.hpMax === undefined || state.actionValue === undefined) {
          throw new Error("請先設定目前 HP、最大 HP 與行動值");
        }
        participant.actionValue = state.actionValue;
      }
      participant.ready = ready;
      bump(combat);
    });
  }

  async addEnemy(guildId: string, scopeId: string, actorId: string, input: Dx3EnemyInput): Promise<string> {
    return this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      gm(session, actorId);
      const combat = requireCombat(session, undefined, "preparing");
      if (combat.actors.length >= 50) throw new Error("一場戰鬥最多 50 名參戰者");
      const values = config(input);
      const name = input.name.normalize("NFKC").trim().slice(0, 100);
      if (!name) throw new Error("敵人名稱不可為空");
      const id = `npc-${randomUUID()}`;
      combat.actors.push({
        id, actionValue: values.actionValue, ready: true, done: false,
        npc: { name, hpCurrent: values.hpCurrent, hpMax: values.hpMax },
      });
      bump(combat);
      return id;
    });
  }

  async removeEnemy(guildId: string, scopeId: string, actorId: string, targetId: string): Promise<void> {
    await this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      gm(session, actorId);
      const combat = requireCombat(session, undefined, "preparing");
      const target = combat.actors.find((item) => item.id === targetId && item.npc);
      if (!target) throw new Error("找不到這名敵人");
      combat.actors = combat.actors.filter((item) => item.id !== targetId);
      bump(combat);
    });
  }

  async start(guildId: string, scopeId: string, actorId: string): Promise<void> {
    await this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      gm(session, actorId);
      const combat = requireCombat(session, undefined, "preparing");
      if (!combat.actors.length) throw new Error("請先讓玩家加入戰鬥或新增敵人");
      if (combat.actors.some((item) => !item.ready || item.actionValue === undefined)) {
        throw new Error("所有參戰者都設定行動值並準備完成後才能開始");
      }
      combat.phase = "running";
      combat.round = 1;
      resetRound(combat);
      bump(combat);
    });
  }

  async finishTurn(guildId: string, scopeId: string, actorId: string): Promise<void> {
    await this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      const combat = requireCombat(session, undefined, "running");
      const current = currentActor(combat);
      control(session, actorId, current);
      current.done = true;
      current.waiting = false;
      combat.lastResult = `${label(session, current)} 已完成行動。`;
      bump(combat);
    });
  }

  async wait(guildId: string, scopeId: string, actorId: string): Promise<void> {
    await this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      const combat = requireCombat(session, undefined, "running");
      const current = currentActor(combat);
      control(session, actorId, current);
      const remaining = combat.order.filter((id) => !combat.actors.find((item) => item.id === id)?.done);
      if (remaining.length < 2) throw new Error("目前沒有其他尚未行動的角色可供待機");
      combat.order = combat.order.filter((id) => id !== current.id);
      combat.order.push(current.id);
      current.waiting = true;
      combat.lastResult = `${label(session, current)} 選擇待機。`;
      bump(combat);
    });
  }

  async nextRound(guildId: string, scopeId: string, actorId: string): Promise<number> {
    return this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      gm(session, actorId);
      const combat = requireCombat(session, undefined, "running");
      if (combat.actors.some((item) => !item.done)) throw new Error("仍有角色尚未完成本輪行動");
      for (const participant of combat.actors) {
        if (!participant.npc) participant.actionValue = ensurePlayer(session, participant.id).actionValue ?? participant.actionValue;
      }
      combat.round += 1;
      resetRound(combat);
      combat.lastResult = `第 ${combat.round} 輪開始：準備階段。`;
      bump(combat);
      return combat.round;
    });
  }

  async adjustHp(guildId: string, scopeId: string, actorId: string, targetId: string, delta: number): Promise<number> {
    return this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      const combat = requireCombat(session);
      const target = combat.actors.find((item) => item.id === targetId);
      if (!target) throw new Error("角色不在目前戰鬥");
      control(session, actorId, target);
      delta = integer(delta, "HP 變動", -9999, 9999);
      let hp: number;
      if (target.npc) {
        target.npc.hpCurrent = Math.min(target.npc.hpMax, Math.max(0, target.npc.hpCurrent + delta));
        hp = target.npc.hpCurrent;
      } else {
        const state = ensurePlayer(session, target.id);
        if (state.hpCurrent === undefined || state.hpMax === undefined) throw new Error("請先設定角色 HP");
        state.hpCurrent = Math.min(state.hpMax, Math.max(0, state.hpCurrent + delta));
        hp = state.hpCurrent;
      }
      combat.lastResult = `${label(session, target)} HP ${delta >= 0 ? "+" : ""}${delta}，目前 ${hp}。`;
      bump(combat);
      return hp;
    });
  }

  async end(guildId: string, scopeId: string, actorId: string): Promise<Dx3CombatState> {
    return this.trpg.mutateSession(guildId, scopeId, (session, data) => {
      requireDx3(session);
      gm(session, actorId);
      const combat = requireCombat(session);
      if (session.combatOnly) data.sessions.splice(data.sessions.indexOf(session), 1);
      else delete session.dx3!.combat;
      return structuredClone(combat);
    });
  }
}

export function currentActor(combat: Dx3CombatState): Dx3CombatActor {
  const actor = combat.order.map((id) => combat.actors.find((item) => item.id === id)).find((item) => item && !item.done);
  if (!actor) throw new Error("本輪全員已完成，請 GM 推進下一回合");
  return actor;
}

function resetRound(combat: Dx3CombatState): void {
  for (const actor of combat.actors) { actor.done = false; actor.waiting = false; }
  combat.order = [...combat.actors]
    .sort((a, b) => (b.actionValue ?? -1) - (a.actionValue ?? -1))
    .map((actor) => actor.id);
}

function requireDx3(session: TrpgSession): void {
  if (session.system !== "dx3") throw new Error("目前團務不是 DX3；請在其他頻道或討論串開啟 DX3 戰鬥");
}

function requireCombat(session: TrpgSession, id?: string, phase?: Dx3CombatState["phase"]): Dx3CombatState {
  requireDx3(session);
  const combat = session.dx3?.combat;
  if (!combat?.active || id && combat.id !== id || phase && combat.phase !== phase) throw new Error("目前不是可操作的 DX3 戰鬥階段");
  return combat;
}

function gm(session: TrpgSession, actorId: string): void {
  if (session.kpUserId !== actorId) throw new Error("只有目前 GM 能操作 DX3 戰鬥流程");
}

function player(session: TrpgSession, actorId: string): void {
  if (!session.playerUserIds.includes(actorId)) throw new Error("請先加入目前團務");
}

function selfOrGm(session: TrpgSession, actorId: string, targetId: string): void {
  if (actorId !== targetId && actorId !== session.kpUserId) throw new Error("一般玩家只能修改自己的戰鬥資料");
}

function control(session: TrpgSession, actorId: string, target: Dx3CombatActor): void {
  if (target.npc) gm(session, actorId);
  else selfOrGm(session, actorId, target.id);
}

function ensurePlayer(session: TrpgSession, userId: string): Dx3PlayerState {
  const state = (session.dx3 ??= { players: [] });
  let found = state.players.find((item) => item.userId === userId);
  if (!found) { found = { userId, combos: [], lois: [] }; state.players.push(found); }
  found.combos ??= [];
  found.lois ??= [];
  return found;
}

function config(input: Dx3CombatConfig): Dx3CombatConfig {
  const hpMax = integer(input.hpMax, "最大 HP", 1, 9999);
  const hpCurrent = integer(input.hpCurrent, "目前 HP", 0, 9999);
  if (hpCurrent > hpMax) throw new Error("目前 HP 不得大於最大 HP");
  return { hpCurrent, hpMax, actionValue: integer(input.actionValue, "行動值", 0, 9999) };
}

function integer(value: number, label: string, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(`${label}必須是 ${minimum} 到 ${maximum} 的整數`);
  return value;
}

function bump(combat: Dx3CombatState): void { combat.revision += 1; }

function label(session: TrpgSession, actor: Dx3CombatActor): string {
  return actor.npc?.name ?? ensurePlayer(session, actor.id).characterName ?? `<@${actor.id}>`;
}
