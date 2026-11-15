import { randomUUID } from "node:crypto";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";
import type { TrpgService } from "../trpg/service.ts";
import type { TrpgSession } from "../trpg/types.ts";
import { dx3Request, runDx3Check, type Dx3CheckRequest, type Dx3CheckResult } from "./checks.ts";

export type Dx3Combo = Dx3CheckRequest & {
  id: string;
  name: string;
  encroachmentCost: number;
  attackPower?: number;
  note?: string;
};

export type Dx3Lois = {
  id: string;
  name: string;
  relation?: string;
  positive?: string;
  negative?: string;
  dominant?: "positive" | "negative";
  status: "lois" | "titus" | "sublimated";
  sublimation?: string;
};

export type Dx3PlayerState = {
  userId: string;
  characterName?: string;
  hpCurrent?: number;
  hpMax?: number;
  actionValue?: number;
  encroachment?: number;
  sceneEntries?: number;
  combos: Dx3Combo[];
  lois: Dx3Lois[];
  backtrack?: { firstRollDone: boolean; additionalUsed: boolean };
};

export type Dx3CombatActor = {
  id: string;
  actionValue?: number;
  ready: boolean;
  done: boolean;
  waiting?: boolean;
  npc?: { name: string; hpCurrent: number; hpMax: number };
};

export type Dx3CombatState = {
  id: string;
  active: boolean;
  phase: "preparing" | "running";
  round: number;
  revision: number;
  actors: Dx3CombatActor[];
  order: string[];
  panel?: { channelId: string; messageId: string };
  lastResult?: string;
};

export type Dx3SessionState = { players: Dx3PlayerState[]; combat?: Dx3CombatState };

export type Dx3BacktrackResult = {
  mode: "normal" | "double" | "additional";
  dice: number;
  values: number[];
  oldEncroachment: number;
  newEncroachment: number;
  returned: boolean;
};

export type Dx3DamageResult = { dice: number; values: number[]; attackPower: number; total: number };

export class Dx3SessionService {
  private readonly trpg: TrpgService;

  constructor(trpg: TrpgService) { this.trpg = trpg; }

  async getPlayer(guildId: string, scopeId: string, userId: string): Promise<Dx3PlayerState> {
    const session = await this.requireSession(guildId, scopeId);
    authorizePlayer(session, userId, userId);
    return structuredClone(findPlayer(session, userId));
  }

  async updatePlayer(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    values: { characterName?: string; hpCurrent?: number; hpMax?: number; actionValue?: number; encroachment?: number },
  ): Promise<Dx3PlayerState> {
    return this.mutatePlayer(guildId, scopeId, actorId, targetId, (player, session) => {
      const name = values.characterName?.normalize("NFKC").trim();
      if (name !== undefined) player.characterName = name.slice(0, 100) || undefined;
      if (values.hpCurrent !== undefined) player.hpCurrent = integer(values.hpCurrent, "目前 HP", 0, 9999);
      if (values.hpMax !== undefined) player.hpMax = integer(values.hpMax, "最大 HP", 1, 9999);
      if (values.actionValue !== undefined) {
        player.actionValue = integer(values.actionValue, "行動值", 0, 9999);
        const participant = session.dx3?.combat?.actors.find((item) => item.id === targetId && !item.npc);
        if (participant) {
          participant.actionValue = player.actionValue;
          participant.ready = false;
          session.dx3!.combat!.revision += 1;
        }
      }
      if (player.hpCurrent !== undefined && player.hpMax !== undefined && player.hpCurrent > player.hpMax) {
        throw new Error("目前 HP 不得大於最大 HP");
      }
      if (values.encroachment !== undefined) player.encroachment = integer(values.encroachment, "侵蝕率", 0, 9999);
      return structuredClone(player);
    });
  }

  async enterScene(
    guildId: string,
    scopeId: string,
    userId: string,
    random: RandomSource = new CryptoRandomSource(),
  ): Promise<{ value: number; oldEncroachment: number; newEncroachment: number }> {
    return this.mutatePlayer(guildId, scopeId, userId, userId, (player) => {
      const oldEncroachment = knownEncroachment(player);
      const value = random.integer(1, 10);
      player.encroachment = oldEncroachment + value;
      player.sceneEntries = (player.sceneEntries ?? 0) + 1;
      player.backtrack = undefined;
      return { value, oldEncroachment, newEncroachment: player.encroachment };
    });
  }

  async adjustEncroachment(guildId: string, scopeId: string, actorId: string, targetId: string, delta: number): Promise<Dx3PlayerState> {
    return this.mutatePlayer(guildId, scopeId, actorId, targetId, (player) => {
      const old = knownEncroachment(player);
      player.encroachment = Math.max(0, old + integer(delta, "侵蝕率變動", -9999, 9999));
      return structuredClone(player);
    });
  }

  async saveCombo(
    guildId: string,
    scopeId: string,
    userId: string,
    input: Omit<Dx3Combo, "id"> & { id?: string },
  ): Promise<Dx3Combo> {
    return this.mutatePlayer(guildId, scopeId, userId, userId, (player) => {
      const name = text(input.name, "Combo 名稱", 100);
      const request = dx3Request(input);
      const combo: Dx3Combo = {
        ...request,
        id: input.id ?? randomUUID(),
        name,
        encroachmentCost: integer(input.encroachmentCost, "侵蝕值", 0, 999),
        ...(input.attackPower === undefined ? {} : { attackPower: integer(input.attackPower, "攻擊力", -9999, 9999) }),
        ...(input.note?.trim() ? { note: input.note.normalize("NFKC").trim().slice(0, 100) } : {}),
      };
      const index = player.combos.findIndex((item) => item.id === combo.id);
      if (index >= 0) player.combos[index] = combo;
      else {
        if (player.combos.length >= 20) throw new Error("每名角色最多保存 20 個 Combo");
        player.combos.push(combo);
      }
      return structuredClone(combo);
    });
  }

  async removeCombo(guildId: string, scopeId: string, userId: string, comboId: string): Promise<void> {
    await this.mutatePlayer(guildId, scopeId, userId, userId, (player) => {
      if (!player.combos.some((item) => item.id === comboId)) throw new Error("找不到這個 Combo");
      player.combos = player.combos.filter((item) => item.id !== comboId);
    });
  }

  async useCombo(
    guildId: string,
    scopeId: string,
    userId: string,
    comboId: string,
    random: RandomSource = new CryptoRandomSource(),
  ): Promise<{ combo: Dx3Combo; result: Dx3CheckResult; oldEncroachment: number; newEncroachment: number }> {
    return this.mutatePlayer(guildId, scopeId, userId, userId, (player) => {
      const combo = player.combos.find((item) => item.id === comboId);
      if (!combo) throw new Error("找不到這個 Combo");
      const result = runDx3Check(combo, random);
      const oldEncroachment = knownEncroachment(player);
      player.encroachment = oldEncroachment + combo.encroachmentCost;
      player.backtrack = undefined;
      return { combo: structuredClone(combo), result, oldEncroachment, newEncroachment: player.encroachment };
    });
  }

  async addLois(
    guildId: string,
    scopeId: string,
    userId: string,
    input: Omit<Dx3Lois, "id" | "status" | "sublimation">,
  ): Promise<Dx3Lois> {
    return this.mutatePlayer(guildId, scopeId, userId, userId, (player) => {
      if (player.lois.filter((item) => item.status !== "sublimated").length >= 7) throw new Error("Lois／Titus 欄位已滿（最多 7 格）");
      const lois: Dx3Lois = {
        id: randomUUID(), name: text(input.name, "Lois 名稱", 100), status: "lois",
        ...(input.relation?.trim() ? { relation: input.relation.normalize("NFKC").trim().slice(0, 50) } : {}),
        ...(input.positive?.trim() ? { positive: input.positive.normalize("NFKC").trim().slice(0, 50) } : {}),
        ...(input.negative?.trim() ? { negative: input.negative.normalize("NFKC").trim().slice(0, 50) } : {}),
        ...(input.dominant ? { dominant: input.dominant } : {}),
      };
      player.lois.push(lois);
      return structuredClone(lois);
    });
  }

  async changeLois(
    guildId: string,
    scopeId: string,
    userId: string,
    loisId: string,
    action: "titus" | "sublimate" | "remove",
    sublimation?: string,
  ): Promise<void> {
    await this.mutatePlayer(guildId, scopeId, userId, userId, (player) => {
      const lois = player.lois.find((item) => item.id === loisId);
      if (!lois) throw new Error("找不到這個 Lois");
      if (action === "remove") { player.lois = player.lois.filter((item) => item.id !== loisId); return; }
      if (action === "titus") {
        if (lois.status !== "lois") throw new Error("只有 Lois 可以轉為 Titus");
        lois.status = "titus";
        return;
      }
      if (lois.status !== "titus") throw new Error("只有 Titus 可以昇華");
      lois.status = "sublimated";
      lois.sublimation = text(sublimation ?? "未記錄用途", "昇華用途", 100);
    });
  }

  async backtrack(
    guildId: string,
    scopeId: string,
    userId: string,
    mode: "normal" | "double" | "additional",
    random: RandomSource = new CryptoRandomSource(),
  ): Promise<Dx3BacktrackResult> {
    return this.mutatePlayer(guildId, scopeId, userId, userId, (player) => {
      const encroachment = knownEncroachment(player);
      const activeLois = player.lois.filter((item) => item.status === "lois").length;
      if (activeLois < 1) throw new Error("目前沒有可用於 Backtrack 的 Lois");
      const state = player.backtrack ?? { firstRollDone: false, additionalUsed: false };
      if (mode === "additional") {
        if (!state.firstRollDone || state.additionalUsed || encroachment <= 99) throw new Error("目前不能進行追加振");
        state.additionalUsed = true;
      } else {
        if (state.firstRollDone) throw new Error("本場已擲過 Backtrack；若仍超過 99，請使用追加振");
        state.firstRollDone = true;
      }
      const dice = activeLois * (mode === "double" ? 2 : 1);
      const values = Array.from({ length: dice }, () => random.integer(1, 10));
      const reduction = values.reduce((sum, value) => sum + value, 0);
      player.encroachment = Math.max(0, encroachment - reduction);
      player.backtrack = state;
      return {
        mode, dice, values, oldEncroachment: encroachment, newEncroachment: player.encroachment,
        returned: player.encroachment <= 99,
      };
    });
  }

  private async requireSession(guildId: string, scopeId: string): Promise<TrpgSession> {
    const session = await this.trpg.getSession(guildId, scopeId);
    if (!session) throw new Error("目前此範圍沒有進行中的團務");
    requireDx3(session);
    return session;
  }

  private async mutatePlayer<T>(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    operation: (player: Dx3PlayerState, session: TrpgSession) => T,
  ): Promise<T> {
    return this.trpg.mutateSession(guildId, scopeId, (session) => {
      requireDx3(session);
      authorizePlayer(session, actorId, targetId);
      return operation(findPlayer(session, targetId), session);
    });
  }
}

export function rollDx3Damage(achieved: number, attackPower: number, random: RandomSource = new CryptoRandomSource()): Dx3DamageResult {
  achieved = integer(achieved, "命中達成值", 0, 99999);
  attackPower = integer(attackPower, "攻擊力", -9999, 9999);
  const dice = Math.floor(achieved / 10) + 1;
  const values = Array.from({ length: dice }, () => random.integer(1, 10));
  return { dice, values, attackPower, total: values.reduce((sum, value) => sum + value, attackPower) };
}

export function formatDx3Player(player: Dx3PlayerState): string {
  const name = player.characterName ? `｜${safe(player.characterName)}` : "";
  const active = player.lois.filter((item) => item.status === "lois").length;
  const titus = player.lois.filter((item) => item.status === "titus").length;
  return `**<@${player.userId}>${name}**\nHP ${player.hpCurrent ?? "—"}/${player.hpMax ?? "—"}｜行動值 ${player.actionValue ?? "—"}｜侵蝕率 ${player.encroachment ?? "—"}%｜Lois ${active}｜Titus ${titus}｜Combo ${player.combos.length}`;
}

function requireDx3(session: TrpgSession): void {
  if (session.system !== "dx3") throw new Error("目前團務不是 DX3；請以 /trpg session start system:Double Cross 3rd 開團");
}

function authorizePlayer(session: TrpgSession, actorId: string, targetId: string): void {
  if (!session.playerUserIds.includes(targetId)) throw new Error("指定玩家不在目前團務中");
  if (actorId !== targetId && actorId !== session.kpUserId) throw new Error("一般玩家只能修改自己的狀態");
}

function findPlayer(session: TrpgSession, userId: string): Dx3PlayerState {
  const state = (session.dx3 ??= { players: [] });
  let player = state.players.find((item) => item.userId === userId);
  if (!player) { player = { userId, combos: [], lois: [] }; state.players.push(player); }
  player.combos ??= [];
  player.lois ??= [];
  return player;
}

function knownEncroachment(player: Dx3PlayerState): number {
  if (player.encroachment === undefined) throw new Error("侵蝕率尚未設定；請先在 /dx status 的個人面板輸入");
  return player.encroachment;
}

function integer(value: number, label: string, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(`${label}必須是 ${minimum} 到 ${maximum} 的整數`);
  return value;
}

function text(value: string, label: string, maximum: number): string {
  const clean = value.normalize("NFKC").trim();
  if (!clean) throw new Error(`${label}不可為空`);
  return clean.slice(0, maximum);
}

function safe(value: string): string { return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
