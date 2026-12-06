import { randomUUID } from "node:crypto";
import { rollExpression } from "../engine.ts";
import { parseDiceExpression } from "../parser.ts";
import { applyCocBuff, applyHpDamage, applyHpHealing, applyMpSpend, buffScheduleLabel, usesPulpCombat } from "../coc/resources.ts";
import { classifyCocCheck, runCocCheck } from "../coc/checks.ts";
import { canMarkGrowth } from "../coc/check-rules.js";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";
import type { GuildDataStore } from "./guild-data-store.ts";
import type {
  CocBuff,
  CocCheckEvent,
  CocPlayerState,
  GuildTrpgData,
  InventoryItem,
  ResourceEvent,
  ResourceName,
  TrpgNote,
  TrpgSession,
} from "./types.ts";

export class TrpgService {
  private readonly store: GuildDataStore;

  constructor(store: GuildDataStore) {
    this.store = store;
  }

  async startSession(
    guildId: string,
    scopeId: string,
    kpUserId: string,
    playerUserIds: string[],
    system: TrpgSession["system"] = "coc",
  ): Promise<TrpgSession> {
    return this.store.update(guildId, (data) => {
      const existing = data.sessions.find((session) => session.scopeId === scopeId && session.active);
      if (existing) {
        if (!existing.combatOnly) throw new Error("目前此範圍已有進行中的團務");
        if (system !== existing.system) throw new Error("請以獨立戰鬥相同的系統開團，或先結束該場戰鬥");
        if (existing.kpUserId !== kpUserId) throw new Error("請由目前獨立戰鬥的 KP／GM 正式開團");
        delete existing.combatOnly;
        for (const userId of uniqueIds(playerUserIds)) {
          if (userId === kpUserId || existing.playerUserIds.includes(userId)) continue;
          existing.playerUserIds.push(userId);
          existing.players.push({ userId });
        }
        return structuredClone(existing);
      }
      const session = newSession(scopeId, kpUserId, playerUserIds, system);
      data.sessions.push(session);
      return structuredClone(session);
    });
  }

  async getSession(guildId: string, scopeId: string): Promise<TrpgSession | undefined> {
    const data = await this.store.read(guildId);
    return data.sessions.find((session) => session.scopeId === scopeId && session.active);
  }

  async joinSession(guildId: string, scopeId: string, sessionId: string, userId: string, join = true): Promise<TrpgSession> {
    return this.mutateSession(guildId, scopeId, (session) => {
      if (session.combatOnly || session.sessionId !== sessionId) throw new Error("這張報名面板已失效");
      if (session.kpUserId === userId) return structuredClone(session);
      const joined = session.playerUserIds.includes(userId);
      if (join && !joined) {
        const saved = session.withdrawnPlayers?.find((player) => player.userId === userId);
        if (saved) session.withdrawnPlayers = session.withdrawnPlayers!.filter((player) => player.userId !== userId);
        session.playerUserIds.push(userId);
        session.players.push(saved ?? { userId });
      } else if (!join && joined) {
        const combat = session.combat;
        const inCombat = combat?.actors?.some((actor) => actor.id === userId);
        const dx3Combat = session.dx3?.combat;
        const inDx3Combat = dx3Combat?.actors.some((actor) => actor.id === userId);
        if (inCombat && combat?.phase === "running"
          || inDx3Combat && dx3Combat?.phase === "running"
          || session.chase?.phase === "running" && session.chase.actors?.some((actor) => actor.id === userId)) {
          throw new Error("請等你參與的戰鬥或追逐結束後，再退出團務。");
        }
        const player = session.players.find((item) => item.userId === userId);
        if (player) (session.withdrawnPlayers ??= []).push(player);
        session.playerUserIds = session.playerUserIds.filter((id) => id !== userId);
        session.players = session.players.filter((item) => item.userId !== userId);
        if (combat && inCombat) {
          combat.actors = combat.actors!.filter((actor) => actor.id !== userId);
          combat.revision = (combat.revision ?? 0) + 1;
        }
        if (dx3Combat?.phase === "preparing" && inDx3Combat) {
          dx3Combat.actors = dx3Combat.actors.filter((actor) => actor.id !== userId);
          dx3Combat.revision += 1;
        }
        if (session.chase?.phase === "preparing" && session.chase.actors?.some((actor) => actor.id === userId)) {
          session.chase.actors = session.chase.actors.filter((actor) => actor.id !== userId);
          session.chase.revision = (session.chase.revision ?? 0) + 1;
        }
      }
      return structuredClone(session);
    });
  }

  async mutateSession<T>(guildId: string, scopeId: string, operation: (session: TrpgSession, data: GuildTrpgData) => T, standaloneCombat?: { hostId: string; system: TrpgSession["system"] }): Promise<T> {
    return this.store.update(guildId, (data) => {
      let session = data.sessions.find((item) => item.scopeId === scopeId && item.active);
      if (!session && standaloneCombat) {
        session = { ...newSession(scopeId, standaloneCombat.hostId, [], standaloneCombat.system), combatOnly: true };
        data.sessions.push(session);
      }
      if (!session) throw new Error("目前此範圍沒有進行中的團務");
      return operation(session, data);
    });
  }

  async recordCocCheck(
    guildId: string,
    scopeId: string,
    event: Omit<CocCheckEvent, "id" | "occurredAt" | "growthMarked">,
    eventId = randomUUID(),
  ): Promise<boolean> {
    const current = await this.store.read(guildId);
    const active = current.sessions.find((item) => item.scopeId === scopeId && item.active);
    if (!active || active.system !== "coc" || active.combatOnly || !active.playerUserIds.includes(event.userId)) return false;
    return this.store.update(guildId, (data) => {
      const session = data.sessions.find((item) => item.scopeId === scopeId && item.active);
      if (!session || session.system !== "coc" || session.combatOnly || !session.playerUserIds.includes(event.userId)) return false;
      session.checkEvents ??= [];
      if (!session.checkEvents.some((item) => item.id === eventId)) session.checkEvents.push({ ...event, id: eventId, occurredAt: new Date().toISOString(), growthMarked: false });
      return true;
    });
  }

  async sessionPendingSummary(guildId: string, scopeId: string): Promise<{ checks: number; marks: number }> {
    const session = await this.getSession(guildId, scopeId);
    if (!session) return { checks: 0, marks: 0 };
    return {
      checks: session.checkEvents?.length ?? 0,
      marks: session.players.reduce((total, player) => total + (player.growthMarks?.length ?? 0), 0),
    };
  }

  async spendCheckLuck(guildId: string, scopeId: string, userId: string, eventId: string, difficulty: "regular" | "hard" | "extreme", sessionId?: string): Promise<string> {
    return this.mutateSession(guildId, scopeId, (session) => {
      if (sessionId !== undefined && session.sessionId !== sessionId) throw new Error("團務已變更");
      const event = session.checkEvents?.find((item) => item.id === eventId && item.userId === userId);
      if (!event || event.level !== "失敗" || event.luckSpent || /^(?:Luck|幸運)$/iu.test(event.attributeName ?? event.note ?? "")) throw new Error("本次檢定不能使用 Luck");
      const threshold = difficulty === "regular" ? event.targetValue : Math.floor(event.targetValue / (difficulty === "hard" ? 2 : 5));
      const cost = event.roll - threshold;
      if (threshold < 1 || cost < 1 || !Number.isSafeInteger(cost)) throw new Error("這個成功門檻不可使用 Luck 達成");
      const player = findPlayer(session, userId);
      if (player.luckCurrent === undefined || player.luckCurrent < cost) throw new Error("Luck 未知或不足，尚未扣除");
      const old = player.luckCurrent; player.luckCurrent -= cost;
      event.luckSpent = cost; event.adjustedRoll = threshold; event.finalSuccess = true; event.growthEligible = false; event.growthMarked = false;
      const summary = `Luck ${old} → ${player.luckCurrent}｜花費 ${cost}`;
      addEvent(player, { resource: "Luck", oldValue: old, newValue: player.luckCurrent, summary });
      const originalRoll = event.bonus ? `原骰採用值：${event.roll}` : `原始骰值：1D100 = ${event.roll}`;
      return `${originalRoll}（保留，不重骰）\n${summary}\n調整結果：${threshold} → ${{ regular: "一般成功", hard: "困難成功", extreme: "極難成功" }[difficulty]}（不因調整為 1 而成為大成功）\n使用 Luck，不取得技能成長標記。`;
    });
  }

  async getCocGrowthData(
    guildId: string,
    scopeId: string,
    userId: string,
  ): Promise<{ active: boolean; events: CocCheckEvent[]; marks: Array<{ skillName: string; skillValue: number }> }> {
    const data = await this.store.read(guildId);
    const session = data.sessions.find((item) => item.scopeId === scopeId && item.active);
    if (!session || session.combatOnly || !session.playerUserIds.includes(userId)) return { active: false, events: [], marks: [] };
    const player = session.players.find((item) => item.userId === userId);
    return {
      active: true,
      events: structuredClone((session.checkEvents ?? []).filter((event) => event.userId === userId)),
      marks: structuredClone(player?.growthMarks ?? []),
    };
  }

  async markGrowthEvent(
    guildId: string,
    scopeId: string,
    userId: string,
    eventId: string,
    skillName?: string,
    skillValue?: number,
  ): Promise<{ added: boolean; skillName: string; skillValue: number }> {
    return this.store.update(guildId, (data) => {
      const session = requireSession(data, scopeId);
      if (!session.playerUserIds.includes(userId)) throw new Error("你必須先登記為目前團務玩家");
      const event = (session.checkEvents ?? []).find((item) => item.id === eventId && item.userId === userId);
      if (!event) throw new Error("找不到這筆檢定紀錄");
      if (!canMarkGrowth(event)) {
        throw new Error("這筆檢定不符合成長標記條件");
      }
      const baseValue = event.baseValue ?? event.targetValue;
      const cleanName = validateGrowthSkill(skillName ?? event.skillName ?? "", baseValue);
      if (event.skillName && normalizeName(event.skillName) !== normalizeName(cleanName)) {
        throw new Error(`這筆檢定已綁定技能「${event.skillName}」，不能改成其他技能`);
      }
      if (skillValue !== undefined && baseValue !== skillValue) {
        throw new Error(`這筆檢定的技能值是 ${baseValue}，不能改成 ${skillValue}`);
      }
      const player = findPlayer(session, userId);
      player.growthMarks ??= [];
      const existing = player.growthMarks.find((mark) => normalizeName(mark.skillName) === normalizeName(cleanName));
      if (event.growthMarked) return { added: false, skillName: cleanName, skillValue: baseValue };
      event.skillName ??= cleanName;
      event.growthEligible = true;
      event.growthMarked = true;
      if (existing) return { added: false, ...structuredClone(existing) };
      const mark = { skillName: cleanName, skillValue: baseValue };
      player.growthMarks.push(mark);
      return { added: true, ...mark };
    });
  }

  async getGrowthMarks(guildId: string, scopeId: string, userId: string): Promise<Array<{ skillName: string; skillValue: number }>> {
    const growth = await this.getCocGrowthData(guildId, scopeId, userId);
    if (!growth.active) throw new Error("你必須先登記為目前團務玩家");
    return growth.marks;
  }

  async clearGrowthMarks(guildId: string, scopeId: string, userId: string, skillNames: string[]): Promise<void> {
    const normalized = new Set(skillNames.map(normalizeName));
    await this.store.update(guildId, (data) => {
      const session = requireSession(data, scopeId);
      if (!session.playerUserIds.includes(userId)) throw new Error("你必須先登記為目前團務玩家");
      const player = findPlayer(session, userId);
      player.growthMarks = (player.growthMarks ?? []).filter((mark) => !normalized.has(normalizeName(mark.skillName)));
    });
  }

  async canViewKpReference(guildId: string | undefined, scopeId: string | undefined, userId: string): Promise<boolean> {
    if (!guildId || !scopeId) return true;
    const session = await this.getSession(guildId, scopeId);
    if (!session) return true;
    return session.kpUserId === userId || !session.playerUserIds.includes(userId);
  }

  async endSession(guildId: string, scopeId: string, actorId: string): Promise<TrpgSession> {
    return this.store.update(guildId, (data) => {
      const index = data.sessions.findIndex((session) => session.scopeId === scopeId && session.active);
      if (index < 0) throw new Error("目前此範圍沒有進行中的團務");
      const session = data.sessions[index]!;
      if (session.combatOnly) throw new Error(`目前只有獨立戰鬥，請從 /${session.system === "dx3" ? "dx" : "cc"} combat 面板結束`);
      if (session.kpUserId !== actorId) throw new Error("只有目前團務 KP 可以結束團務");
      data.sessions.splice(index, 1);
      for (const thread of data.threads.filter((item) => item.originScopeId === scopeId)) thread.active = false;
      return structuredClone(session);
    });
  }

  async formatStatus(guildId: string, scopeId: string, requestedUserId?: string, requesterId?: string): Promise<string> {
    const data = await this.store.read(guildId);
    const session = requireSession(data, scopeId);
    requireCocSystem(session);
    if (session.playerUserIds.length === 0) return "目前團務尚未登記玩家";
    if (!requestedUserId) {
      const lines = ["**【調查員狀態】**"];
      for (const userId of session.playerUserIds) {
        lines.push("", `<@${userId}>`, formatPlayerLine(findPlayer(session, userId)));
      }
      return lines.join("\n");
    }
    if (!session.playerUserIds.includes(requestedUserId)) throw new Error("指定玩家不在目前團務中");
    const player = findPlayer(session, requestedUserId);
    const lines = [`**【<@${requestedUserId}>｜調查員狀態】**`, formatPlayerLine(player)];
    if (requestedUserId === requesterId) {
      lines.push("", "**【近期紀錄】**");
      const events = player.recentResourceEvents ?? [];
      if (events.length === 0) lines.push("—");
      else events.forEach((event, index) => lines.push(`${index + 1}. ${event.summary}`));
      const inventory = data.inventories.find((item) => item.scopeId === scopeId && item.userId === requestedUserId)?.items ?? [];
      lines.push("", "**【持有物】**");
      if (inventory.length === 0) lines.push("—");
      else for (const item of inventory) lines.push(item.note ? `${item.name}\n備註：${item.note}` : item.name);
      const light = [
        `DEX ${known(player.dexValue)}`,
        `MOV ${known(player.movValue)}`,
        `Build ${known(player.buildValue)}`,
        `DB ${player.damageBonus ?? "—"}`,
        `POW ${known(player.powValue)}`,
      ];
      lines.push("", `**【輕量資料】**\n${light.join("｜")}`);
    }
    return lines.join("\n");
  }

  async damageHp(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    amount: number,
    baseline?: { current: number; max: number },
  ): Promise<string> {
    positiveInteger(amount, "傷害");
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player, session) => {
      initializePair(player, "hpCurrent", "hpMax", baseline, "HP");
      return applyHpDamage(player, amount, usesPulpCombat(session, targetId));
    });
  }

  async healHp(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    amount: number,
    baseline?: { current: number; max: number },
  ): Promise<string> {
    positiveInteger(amount, "恢復量");
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player) => {
      initializePair(player, "hpCurrent", "hpMax", baseline, "HP");
      return applyHpHealing(player, amount);
    });
  }

  async spendMp(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    amount: number,
    baseline?: { current: number; max: number; hpCurrent?: number; hpMax?: number },
  ): Promise<string> {
    positiveInteger(amount, "MP 消耗");
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player, session) => {
      initializePair(player, "mpCurrent", "mpMax", baseline, "MP");
      const overflow = Math.max(0, amount - player.mpCurrent!);
      if (overflow > 0) {
        initializePair(player, "hpCurrent", "hpMax", baseline?.hpCurrent === undefined || baseline.hpMax === undefined
          ? undefined
          : { current: baseline.hpCurrent, max: baseline.hpMax }, "HP");
      }
      return applyMpSpend(player, amount, usesPulpCombat(session, targetId));
    });
  }

  async restoreMp(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    amount: number,
    baseline?: { current: number; max: number },
  ): Promise<string> {
    positiveInteger(amount, "MP 恢復量");
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player) => {
      initializePair(player, "mpCurrent", "mpMax", baseline, "MP");
      const oldValue = player.mpCurrent!;
      const newValue = Math.max(oldValue, Math.min(player.mpMax!, oldValue + amount));
      player.mpCurrent = newValue;
      const summary = `MP ${oldValue} → ${newValue}｜恢復 ${newValue - oldValue}`;
      addEvent(player, { resource: "MP", summary, oldValue, newValue });
      return summary;
    });
  }

  async spendLuck(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    amount: number,
    current?: number,
  ): Promise<string> {
    positiveInteger(amount, "Luck 花費");
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player) => {
      if (player.luckCurrent === undefined) {
        if (current === undefined) throw new Error("Luck 尚未建立；請在 current 提供目前 Luck");
        player.luckCurrent = nonNegativeInteger(current, "目前 Luck");
      }
      if (amount > player.luckCurrent) throw new Error("不能花費超過目前 Luck");
      const oldValue = player.luckCurrent;
      player.luckCurrent -= amount;
      const summary = `Luck ${oldValue} → ${player.luckCurrent}｜花費 ${amount}`;
      addEvent(player, { resource: "Luck", summary, oldValue, newValue: player.luckCurrent });
      return summary;
    });
  }

  async recoverLuck(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    checkRoll: number,
    recoveryRoll?: number,
    current?: number,
  ): Promise<string> {
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player) => {
      if (player.luckCurrent === undefined) {
        if (current === undefined) throw new Error("Luck 尚未建立；請在 current 提供目前 Luck");
        player.luckCurrent = nonNegativeInteger(current, "目前 Luck");
      }
      const oldValue = player.luckCurrent;
      if (checkRoll <= oldValue) return `Luck 回復檢定：1D100 = ${padPercentile(checkRoll)} / Luck ${oldValue} → 未回復\nLuck 維持 ${oldValue}`;
      if (recoveryRoll === undefined) throw new Error("Luck 回復成功時缺少 1D10 結果");
      player.luckCurrent = Math.min(99, oldValue + recoveryRoll);
      const summary = `Luck ${oldValue} → ${player.luckCurrent}｜回復 ${player.luckCurrent - oldValue}`;
      addEvent(player, { resource: "Luck", summary, oldValue, newValue: player.luckCurrent });
      return `Luck 回復檢定：1D100 = ${padPercentile(checkRoll)} / Luck ${oldValue} → 成功\n回復：1D10 = ${recoveryRoll}\n${summary}`;
    });
  }

  async avoidPulpDeath(guildId: string, scopeId: string, actorId: string, targetId: string, random: RandomSource = new CryptoRandomSource()): Promise<string> {
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player, session) => {
      if (actorId !== session.kpUserId) throw new Error("請由 KP 確認英雄如何避開死亡");
      if (!player.hpDead || !(player.hpInjuryRules ? player.hpInjuryRules === "pulp" : usesPulpCombat(session, targetId))) {
        throw new Error("避免死亡僅可用於依 Pulp 傷勢已判定死亡的英雄");
      }
      const luck = player.luckCurrent;
      if (luck === undefined || luck < 30) throw new Error("請先登記目前 Luck，且需至少 30 點");
      const recovery = rollExpression({ expression: "1d6+1", display: "verbose" }, random).results[0]!;
      player.luckCurrent = 0;
      addEvent(player, { resource: "Luck", oldValue: luck, newValue: 0, summary: `Luck ${luck} → 0｜避免死亡` });
      player.hpDead = false;
      player.hpDying = false;
      player.hpMajorWound = false;
      player.hpConPending = false;
      return `Pulp｜避免死亡\nLuck ${luck} → 0\n恢復骰：1D6+1 = ${recovery.compact}\n${applyHpHealing(player, recovery.value as number)}\n由 KP 與玩家決定英雄如何在下一幕重新出現。`;
    });
  }

  async applySanResult(
    guildId: string,
    scopeId: string,
    userId: string,
    inputSan: number,
    newSan: number,
    loss: number,
    expectedSessionId?: string,
    character?: { id: string; name: string },
    initializeIfUnknown = false,
  ): Promise<string | undefined> {
    const session = await this.getSession(guildId, scopeId);
    if (!session || session.system !== "coc" || !session.playerUserIds.includes(userId) || !initializeIfUnknown && session.players.find((player) => player.userId === userId)?.sanCurrent === undefined) return;
    if (expectedSessionId !== undefined && session.sessionId !== expectedSessionId) return;
    return this.store.update(guildId, (data) => {
      const currentSession = data.sessions.find((item) => item.scopeId === scopeId && item.active && item.sessionId === session.sessionId);
      if (!currentSession?.playerUserIds.includes(userId)) return;
      const player = findPlayer(currentSession, userId);
      if (player.sanCurrent === undefined && !initializeIfUnknown) return;
      if (player.sanCurrent !== undefined && player.sanCurrent !== inputSan) {
        throw new Error(`輸入 SAN ${inputSan} 與目前狀態 ${player.sanCurrent} 不一致`);
      }
      const oldValue = player.sanCurrent ?? inputSan;
      player.sanCurrent = newSan;
      if (character) { player.sanCharacterId = character.id; player.sanCharacterName = character.name; }
      if (player.dayStartSan !== undefined) player.daySanLoss = (player.daySanLoss ?? 0) + loss;
      addEvent(player, { resource: "SAN", summary: `SAN ${oldValue} → ${newSan}｜/cc sc 損失 ${loss}`, oldValue, newValue: newSan });
      if (player.dayStartSan === undefined) return "本日 SAN 基準未知，無法自動判定 1/5 門檻。";
      if (player.dayStartSan > 0 && !player.dayInsanityWarned && (player.daySanLoss ?? 0) >= Math.ceil(player.dayStartSan / 5)) {
        player.dayInsanityWarned = true;
        return "已達本日不定性瘋狂門檻；症狀與持續狀態仍由正式瘋狂流程處理。";
      }
    });
  }

  async addSanReward(
    guildId: string,
    scopeId: string,
    userId: string,
    amount: number,
  ): Promise<{ oldValue: number; newValue: number } | undefined> {
    const session = await this.getSession(guildId, scopeId);
    const current = session?.players.find((player) => player.userId === userId)?.sanCurrent;
    if (current === undefined) return undefined;
    return this.store.update(guildId, (data) => {
      const player = findPlayer(requireSession(data, scopeId), userId);
      const oldValue = player.sanCurrent!;
      player.sanCurrent = oldValue + amount;
      addEvent(player, {
        resource: "SAN",
        summary: `SAN ${oldValue} → ${player.sanCurrent}｜技能達 90% 獎勵 ${amount}`,
        oldValue,
        newValue: player.sanCurrent,
      });
      return { oldValue, newValue: player.sanCurrent };
    });
  }

  async setLightValues(guildId: string, scopeId: string, actorId: string, targetId: string, values: Partial<CocPlayerState>): Promise<void> {
    await this.updatePlayer(guildId, scopeId, actorId, targetId, (player) => {
      for (const field of ["dexValue", "movValue", "powValue", "conValue", "intValue", "buildValue"] as const) {
        const value = values[field];
        if (value === undefined) continue;
        if (!Number.isSafeInteger(value) || value < (field === "buildValue" ? -100 : 0) || value > 999) throw new Error("輕量數值不合法");
        player[field] = value;
      }
      if (values.damageBonus !== undefined) {
        const db = values.damageBonus.trim();
        if (!/^[+-]?(?:\d+|\d*d\d+)$/iu.test(db)) throw new Error("DB 只接受常數或簡單骰式，例如 0、-1、+1d4");
        player.damageBonus = db;
      }
    });
  }

  async initializeResources(guildId: string, scopeId: string, actorId: string, targetId: string, values: Partial<CocPlayerState>): Promise<void> {
    await this.updatePlayer(guildId, scopeId, actorId, targetId, (player) => {
      for (const [current, maximum] of [["hpCurrent", "hpMax"], ["mpCurrent", "mpMax"]] as const) {
        if (values[current] === undefined && values[maximum] === undefined) continue;
        if (player[current] !== undefined || player[maximum] !== undefined) throw new Error("已建立的 HP／MP 請使用資源指令修改，不重設狀態");
        initializePair(player, current, maximum, { current: values[current]!, max: values[maximum]! }, current === "hpCurrent" ? "HP" : "MP");
      }
      for (const key of ["sanCurrent", "luckCurrent", "dayStartSan"] as const) {
        if (values[key] === undefined) continue;
        if (player[key] !== undefined) throw new Error("已建立的資源或當日基準不能用初始化覆寫");
        player[key] = nonNegativeInteger(values[key]!, key);
      }
      if (values.dayStartSan !== undefined) { player.daySanLoss = 0; player.dayInsanityWarned = false; }
    });
  }

  async hpConCheck(guildId: string, scopeId: string, actorId: string, targetId: string, con: number, random: RandomSource = new CryptoRandomSource()): Promise<string> {
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player, session) => {
      if (player.hpDead) throw new Error("角色已死亡");
      if (!player.hpConPending && !player.hpDying) throw new Error("目前沒有需要處理的重傷／瀕死 CON 檢定");
      const round = Math.max(session.combat?.round ?? 0, session.chase?.round ?? 0);
      if (player.hpDying && round > 0 && player.dyingLastCheckedRound === round) throw new Error("本輪已做瀕死 CON 檢定，不能重複擲骰");
      const check = runCocCheck(con, random);
      player.conValue = con;
      const failed = check.level === "失敗" || check.level === "大失敗";
      const dying = Boolean(player.hpDying);
      if (dying && round > 0) player.dyingLastCheckedRound = round;
      player.hpConPending = false;
      if (failed) {
        player.hpUnconscious = true;
        if (dying) { player.hpDead = true; player.hpDying = false; }
      }
      return `CON 檢定：1D100 = ${check.roll} / CON ${con} → ${check.level}\n${failed ? dying ? "瀕死檢定失敗，死亡。" : "昏迷。" : dying ? "仍然瀕死；下一輪仍需檢定。" : "保持清醒。"}`;
    });
  }

  async applyInsanity(guildId: string, scopeId: string, userId: string, expectedSession: string | undefined, rounds: number, minutes: number, bruised: boolean): Promise<string | undefined> {
    const session = await this.getSession(guildId, scopeId);
    if (!session) { if (expectedSession) throw new Error("團務已結束"); return undefined; }
    if (session.sessionId !== expectedSession) throw new Error("團務已變更，請重新檢定");
    if (!session.playerUserIds.includes(userId)) return undefined;
    return this.mutateSession(guildId, scopeId, (current) => {
      if (current.sessionId !== expectedSession) throw new Error("團務已變更");
      const player = findPlayer(current, userId);
      player.insanityRoundsRemaining = rounds; player.insanityMinutesRemaining = minutes;
      if (bruised) {
        if (player.hpCurrent === undefined) return "HP 未知，遍體鱗傷的 HP 效果需由 KP 確認，未猜測數值。";
        const old = player.hpCurrent; player.hpCurrent = Math.floor(old / 2);
        if (player.hpCurrent === 0) player.hpUnconscious = true;
        const summary = `HP ${old} → ${player.hpCurrent}｜遍體鱗傷（不因本項效果新增重傷）`;
        addEvent(player, { resource: "HP", oldValue: old, newValue: player.hpCurrent, summary }); return summary;
      }
      return undefined;
    });
  }

  async treatHp(
    guildId: string, scopeId: string, actorId: string, targetId: string,
    kind: "firstaid" | "medicine" | "recovery", value?: number,
    options: { late?: boolean; baseline?: { current: number; max: number } } = {},
    random: RandomSource = new CryptoRandomSource(),
  ): Promise<string> {
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player, session) => {
      initializePair(player, "hpCurrent", "hpMax", options.baseline, "HP");
      const pulp = player.hpInjuryRules === undefined ? usesPulpCombat(session, targetId) : player.hpInjuryRules === "pulp";
      if (player.hpDead) throw new Error("角色已死亡，不能進行治療");
      const injury = player.injuryRevision ?? 0;
      const label = kind === "firstaid" ? "急救" : kind === "medicine" ? "醫學" : "自然恢復";
      if (kind === "firstaid" && player.firstAidRevision === injury) throw new Error("同一次傷害已成功急救，不能重複回血；再次受傷後才有新機會");
      if (kind === "medicine" && player.medicineRevision === injury) throw new Error("同一次傷害已成功接受醫學治療，不能重複回血");
      if (kind === "medicine" && player.hpDying) throw new Error("瀕死角色必須先成功急救穩定");
      if (kind === "recovery" && player.hpDying) throw new Error("瀕死角色不能直接自然恢復");
      if (kind === "recovery" && (pulp || !player.hpMajorWound)) {
        const days = player.pendingRecoveryDays ?? 0;
        if (!days) throw new Error("尚未經過可恢復的完整遊戲日，請由 KP 使用 /cc time 推進遊戲時間");
        player.pendingRecoveryDays = 0;
        player.lastRecoveryMinutes = session.gameElapsedMinutes;
        const hpPerDay = pulp ? 2 : 1;
        return `自然恢復：${days} 個遊戲日 × 每日 ${hpPerDay} HP = ${days * hpPerDay} HP\n${applyHpHealing(player, days * hpPerDay)}`;
      }
      if (kind === "recovery" && !(player.pendingRecoveryWeeks ?? 0)) throw new Error("尚未到重傷每週恢復檢定時間");
      const checkValue = value ?? (kind === "recovery" ? player.conValue : undefined);
      if (checkValue === undefined) throw new Error(`${label}需要技能值或 CON，請在 value 提供數值`);
      const check = runCocCheck(checkValue, random);
      if (kind === "recovery") { player.pendingRecoveryWeeks = (player.pendingRecoveryWeeks ?? 1) - 1; player.conValue = checkValue; }
      const threshold = options.late && kind === "medicine" ? check.hard : check.regular;
      const success = check.roll <= threshold && check.level !== "大失敗";
      const thresholdDetail = options.late && kind === "medicine" ? `困難 ${checkValue} ÷ 2（捨去小數）= ${threshold}` : `一般 ${threshold}`;
      const lines = [`${label}檢定：1D100 = ${check.roll}｜門檻 ${thresholdDetail} → ${success ? check.level : "失敗"}`];
      if (!success) return [...lines, "HP 未恢復。"].join("\n");
      if (kind === "firstaid") {
        player.firstAidRevision = injury;
        if (pulp) {
          const stabilized = player.hpDying;
          const maximum = stabilized && ["極難成功", "大成功"].includes(check.level);
          const healing = maximum ? 4 : random.integer(1, 4);
          player.hpDying = false;
          return [...lines, `Pulp 急救：${maximum ? "極難以上固定" : "1D4 = "}${healing}${stabilized ? "｜瀕死已穩定" : ""}`,
            applyHpHealing(player, healing)].join("\n");
        }
        if (player.hpDying) {
          const old = player.hpCurrent!;
          player.hpDying = false; player.hpCurrent = 1; player.hpUnconscious = true;
          addEvent(player, { resource: "HP", oldValue: old, newValue: 1, summary: `HP ${old} → 1｜急救暫時穩定瀕死` });
          return [...lines, `HP ${old} → 1｜得到 1 點暫時 HP，瀕死已暫時穩定。`, "仍需後續醫學與 CON 判定，暫時 HP 不代表重傷痊癒。"].join("\n");
        }
        return [...lines, applyHpHealing(player, 1)].join("\n");
      }
      if (kind === "medicine") player.medicineRevision = injury;
      const expression = pulp ? "1d4" : kind === "recovery" && ["極難成功", "大成功"].includes(check.level) ? "2d3" : "1d3";
      const rolled = rollExpression({ expression, display: "verbose" }, random).results[0]!;
      lines.push(`恢復骰：${expression} = ${rolled.compact}`, applyHpHealing(player, rolled.value as number));
      if (kind === "recovery" && ["極難成功", "大成功"].includes(check.level)) player.hpMajorWound = false;
      if (kind === "medicine") lines.push("本次醫學治療需至少約一小時的劇情時間；同一傷害不重複回血。");
      return lines.join("\n");
    }, kind !== "recovery");
  }

  async saveItem(guildId: string, scopeId: string, userId: string, name: string, note: string): Promise<InventoryItem> {
    const cleanName = name.trim().slice(0, 100);
    if (!cleanName) throw new Error("持有物名稱不可為空");
    return this.store.update(guildId, (data) => {
      let inventory = data.inventories.find((item) => item.scopeId === scopeId && item.userId === userId);
      if (!inventory) {
        inventory = { scopeId, userId, items: [] };
        data.inventories.push(inventory);
      }
      const normalized = normalizeName(cleanName);
      const existing = inventory.items.find((item) => normalizeName(item.name) === normalized);
      const saved = { name: cleanName, note: note.trim().slice(0, 1_000) };
      if (existing) Object.assign(existing, saved);
      else inventory.items.push(saved);
      return saved;
    });
  }

  async saveNote(guildId: string, note: TrpgNote): Promise<void> {
    await this.store.update(guildId, (data) => {
      const index = data.notes.findIndex((item) => item.scopeId === note.scopeId && item.authorUserId === note.authorUserId);
      const clean = {
        ...note,
        title: note.title.trim().slice(0, 100),
        lastSessionTime: note.lastSessionTime.trim().slice(0, 100),
        body: note.body.trim().slice(0, 10_000),
      };
      if (!clean.title || !clean.lastSessionTime || !clean.body) throw new Error("標題、上次團務時間與筆記內容都不可為空");
      if (index >= 0) data.notes[index] = clean;
      else data.notes.push(clean);
    });
  }

  async formatNotes(guildId: string, scopeId: string): Promise<string> {
    const notes = (await this.store.read(guildId)).notes.filter((note) => note.scopeId === scopeId);
    if (notes.length === 0) return "此頻道目前沒有團務筆記";
    return notes.map((note) => [
      `<@${note.authorUserId}>`,
      `【標題】${note.title}`,
      `【上次團務時間】${note.lastSessionTime}`,
      "內容：",
      note.body,
    ].join("\n")).join("\n\n");
  }

  async addBuff(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    input: Omit<CocBuff, "id">,
  ): Promise<CocBuff> {
    parseDiceExpression(input.expression);
    nonNegativeInteger(input.everyRounds, "回合頻率");
    if (input.resource && !["HP", "MP", "SAN", "Luck"].includes(input.resource)) throw new Error("效果資源不合法");
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player, session) => {
      if (input.hidden && session.kpUserId !== actorId) throw new Error("只有 KP 能建立秘密狀態");
      const buff = { ...input, id: randomUUID() };
      player.buffs ??= [];
      player.buffs.push(buff);
      return buff;
    });
  }

  async changeBuff(guildId: string, scopeId: string, actorId: string, targetId: string, buffId: string, action: "remove" | "reveal" | "edit", input?: Omit<CocBuff, "id">): Promise<void> {
    if (input) { parseDiceExpression(input.expression); nonNegativeInteger(input.everyRounds, "回合頻率"); if (input.resource && !["HP", "MP", "SAN", "Luck"].includes(input.resource)) throw new Error("效果資源不合法"); }
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player, session) => {
      const buff = player.buffs?.find((item) => item.id === buffId);
      if (!buff) throw new Error("找不到效果");
      if ((buff.hidden || action === "reveal" || input?.hidden) && actorId !== session.kpUserId) throw new Error("只有 KP 能管理秘密效果");
      if (action === "remove") player.buffs = player.buffs!.filter((item) => item.id !== buffId);
      else if (action === "reveal") buff.hidden = false;
      else { if (!input) throw new Error("缺少效果資料"); Object.assign(buff, input); }
    });
  }

  async applyBuff(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    buffId: string,
    sessionId: string,
    random: RandomSource = new CryptoRandomSource(),
  ): Promise<{ buff: CocBuff; dice: string; change: string }> {
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player, session) => {
      if (session.sessionId !== sessionId) throw new Error("團務已變更，請重新開啟效果面板");
      const buff = player.buffs?.find((item) => item.id === buffId);
      if (!buff) throw new Error("找不到效果");
      if (buff.hidden && session.kpUserId !== actorId) throw new Error("只有 KP 能管理秘密效果");
      const result = applyCocBuff(player, buff, random, usesPulpCombat(session, targetId));
      return { buff: { ...buff }, ...result };
    });
  }

  async advanceTime(guildId: string, scopeId: string, actorId: string, minutes: number): Promise<string> {
    positiveInteger(minutes, "時間");
    return this.store.update(guildId, (data) => {
      const session = requireSession(data, scopeId);
      if (session.kpUserId !== actorId) throw new Error("只有目前團務 KP 可以推進遊戲時間");
      const before = session.gameElapsedMinutes;
      const after = before + minutes;
      if (!Number.isSafeInteger(after)) throw new Error("累積遊戲時間超出安全整數範圍");
      const wholeHours = Math.floor(after / 60) - Math.floor(before / 60);
      const crossedDays = Math.floor(after / 1_440) - Math.floor(before / 1_440);
      session.gameElapsedMinutes = after;
      const recovery: string[] = [];
      for (const player of session.players) {
        if (crossedDays > 0 && player.sanCurrent !== undefined) {
          player.dayStartSan = player.sanCurrent;
          player.daySanLoss = 0;
          player.dayInsanityWarned = false;
        }
        if (player.insanityMinutesRemaining !== undefined) player.insanityMinutesRemaining = Math.max(0, player.insanityMinutesRemaining - minutes);
        const pulp = player.hpInjuryRules === undefined ? usesPulpCombat(session, player.userId) : player.hpInjuryRules === "pulp";
        if (crossedDays > 0 && player.hpCurrent !== undefined && player.hpMax !== undefined && player.hpCurrent < player.hpMax && !player.hpDead && !player.hpDying && (pulp || !player.hpMajorWound)) player.pendingRecoveryDays = (player.pendingRecoveryDays ?? 0) + crossedDays;
        const weeks = Math.floor(after / 10_080) - Math.floor(before / 10_080);
        if (weeks > 0 && !pulp && player.hpMajorWound && !player.hpDead && !player.hpDying) player.pendingRecoveryWeeks = (player.pendingRecoveryWeeks ?? 0) + weeks;
        if (wholeHours > 0 && player.mpCurrent !== undefined && player.powValue === undefined) recovery.push(`<@${player.userId}> POW 未知，未自動恢復 MP。`);
        if (wholeHours > 0 && player.mpCurrent !== undefined && player.mpMax !== undefined && player.powValue !== undefined) {
          const perHour = Math.max(1, Math.floor(player.powValue / 100) + 1);
          const oldValue = player.mpCurrent;
          player.mpCurrent = Math.max(oldValue, Math.min(player.mpMax, player.mpCurrent + wholeHours * perHour));
          if (player.mpCurrent !== oldValue) recovery.push(`<@${player.userId}> MP ${oldValue} → ${player.mpCurrent}`);
          if (player.mpCurrent !== oldValue) addEvent(player, { resource: "MP", oldValue, newValue: player.mpCurrent, summary: `MP ${oldValue} → ${player.mpCurrent}｜遊戲時間自然恢復` });
        }
      }
      const lines = [
        "**【遊戲時間前進】**",
        `+${formatDuration(minutes)}`,
        `累積經過：${formatDuration(after)}`,
      ];
      if (recovery.length > 0) lines.push("", "MP 自然恢復：", ...recovery);
      if (crossedDays > 0) lines.push("", `已跨過 ${crossedDays} 個完整遊戲日；已更新 SAN 當日基準。`);
      lines.push("", "HP 自然恢復／重傷週檢需由玩家或 KP 明確確認後套用。");
      return lines.join("\n");
    });
  }

  async createBackup(guildId: string, sourceScopeId: string, sourceName = sourceScopeId): Promise<Record<string, unknown>> {
    const data = await this.store.read(guildId);
    const session = data.sessions.find((item) => item.scopeId === sourceScopeId && item.active);
    return {
      schema_version: 1,
      guild_id: guildId,
      source_channel_id: sourceScopeId,
      source_channel_name: sourceName,
      created_at: new Date().toISOString(),
      data: {
        status: session ? {
          system: session.system,
          kp_user_id: session.kpUserId,
          player_user_ids: session.playerUserIds,
          game_elapsed_minutes: session.gameElapsedMinutes,
          players: session.players,
        } : null,
        notes: data.notes.filter((note) => note.scopeId === sourceScopeId),
        inventory: data.inventories.filter((inventory) => inventory.scopeId === sourceScopeId),
        system_data: session?.system === "dx3" ? { dx3: session.dx3 ?? { players: [] } } : {},
      },
    };
  }


  async createThreadSnapshot(
    guildId: string,
    originScopeId: string,
    threadScopeId: string,
    actorId: string,
    participantUserIds: string[],
  ): Promise<void> {
    await this.store.update(guildId, (data) => {
      const origin = requireSession(data, originScopeId);
      if (origin.combatOnly) throw new Error("請先正式開團再建立分流");
      if (origin.kpUserId !== actorId) throw new Error("只有目前團務 KP 可以建立分流");
      const participants = uniqueIds(participantUserIds);
      if (participants.length === 0 || participants.some((id) => !origin.playerUserIds.includes(id))) {
        throw new Error("分流玩家必須來自目前團務已登記玩家");
      }
      data.sessions.push({
        sessionId: randomUUID(),
        scopeId: threadScopeId,
        system: origin.system,
        kpUserId: origin.kpUserId,
        playerUserIds: participants,
        active: true,
        gameElapsedMinutes: origin.gameElapsedMinutes,
        players: participants.map((id) => structuredClone(findPlayer(origin, id))),
        ...(origin.system === "dx3" ? { dx3: { players: (origin.dx3?.players ?? []).filter((player) => participants.includes(player.userId)).map((player) => structuredClone(player)) } } : {}),
      });
      data.threads.push({ threadScopeId, originScopeId, participantUserIds: participants, createdByKpUserId: actorId, active: true });
      for (const userId of participants) {
        const inventory = data.inventories.find((item) => item.scopeId === originScopeId && item.userId === userId);
        if (inventory) data.inventories.push({ scopeId: threadScopeId, userId, items: structuredClone(inventory.items) });
      }
    });
  }

  async mergeSingleThread(guildId: string, destinationScopeId: string, actorId: string): Promise<{ updated: string[]; added: string[] }> {
    return this.store.update(guildId, (data) => {
      const destination = requireSession(data, destinationScopeId);
      if (destination.kpUserId !== actorId) throw new Error("只有目前團務 KP 可以合併分流");
      const candidates = data.threads.filter((thread) => thread.active && thread.originScopeId === destinationScopeId);
      if (candidates.length === 0) throw new Error("找不到可合併的 active 分流");
      if (candidates.length > 1) throw new Error("目前有多個可合併分流；V1 請先在只剩一個來源時執行，避免自動猜測衝突");
      const source = requireSession(data, candidates[0]!.threadScopeId);
      const updated: string[] = [];
      const added: string[] = [];
      for (const userId of source.playerUserIds) {
        const sourcePlayer = structuredClone(findPlayer(source, userId));
        const index = destination.players.findIndex((player) => player.userId === userId);
        if (index >= 0) {
          destination.players[index] = sourcePlayer;
          updated.push(userId);
        } else {
          destination.playerUserIds.push(userId);
          destination.players.push(sourcePlayer);
          added.push(userId);
        }
        const sourceInventory = data.inventories.find((item) => item.scopeId === source.scopeId && item.userId === userId);
        if (sourceInventory) {
          const destinationInventory = data.inventories.find((item) => item.scopeId === destinationScopeId && item.userId === userId);
          if (destinationInventory) destinationInventory.items = structuredClone(sourceInventory.items);
          else data.inventories.push({ scopeId: destinationScopeId, userId, items: structuredClone(sourceInventory.items) });
        }
        if (destination.system === "dx3") {
          const sourceDx3 = source.dx3?.players.find((player) => player.userId === userId);
          if (sourceDx3) {
            const players = (destination.dx3 ??= { players: [] }).players;
            const dx3Index = players.findIndex((player) => player.userId === userId);
            if (dx3Index >= 0) players[dx3Index] = structuredClone(sourceDx3);
            else players.push(structuredClone(sourceDx3));
          }
        }
      }
      return { updated, added };
    });
  }

  private async updatePlayer<T>(
    guildId: string,
    scopeId: string,
    actorId: string,
    targetId: string,
    operation: (player: CocPlayerState, session: TrpgSession) => T,
    treatment = false,
  ): Promise<T> {
    return this.store.update(guildId, (data) => {
      const session = requireSession(data, scopeId);
      requireCocSystem(session);
      if (!session.playerUserIds.includes(targetId)) throw new Error("指定玩家不在目前團務中");
      if (actorId !== targetId && actorId !== session.kpUserId) {
        if (!treatment || !session.playerUserIds.includes(actorId)) throw new Error("一般玩家只能修改自己的狀態；參團玩家可透過急救／醫學治療隊友。");
        const patient = findPlayer(session, targetId);
        if (patient.hpCurrent === undefined || patient.hpMax === undefined) throw new Error("請對方先登記目前／最大 HP，再進行治療。");
      }
      return operation(findPlayer(session, targetId), session);
    });
  }
}

function newSession(scopeId: string, kpUserId: string, playerUserIds: string[], system: TrpgSession["system"] = "coc"): TrpgSession {
  const players = uniqueIds(playerUserIds.filter((id) => id !== kpUserId));
  return {
    sessionId: randomUUID(), scopeId, system, kpUserId, playerUserIds: players,
    active: true, gameElapsedMinutes: 0, players: players.map((userId) => ({ userId })), checkEvents: [],
  };
}

function requireCocSystem(session: TrpgSession): void {
  if (session.system !== "coc") throw new Error("目前團務是 DX3；請使用 /dx 指令");
}

function requireSession(data: GuildTrpgData, scopeId: string): TrpgSession {
  const session = data.sessions.find((item) => item.scopeId === scopeId && item.active);
  if (!session) throw new Error("目前此範圍沒有進行中的團務");
  return session;
}

function findPlayer(session: TrpgSession, userId: string): CocPlayerState {
  let player = session.players.find((item) => item.userId === userId);
  if (!player) {
    player = { userId };
    session.players.push(player);
  }
  return player;
}

function initializePair(
  player: CocPlayerState,
  currentKey: "hpCurrent" | "mpCurrent",
  maximumKey: "hpMax" | "mpMax",
  baseline: { current: number; max: number } | undefined,
  label: string,
): void {
  if (player[currentKey] === undefined || player[maximumKey] === undefined) {
    if (!baseline) throw new Error(`${label} 尚未建立；請同時提供 current 與 max`);
    const current = nonNegativeInteger(baseline.current, `目前 ${label}`);
    const maximum = positiveInteger(baseline.max, `最大 ${label}`);
    if (currentKey === "mpCurrent" && current > maximum) throw new Error(`目前 ${label} 不得大於最大值`);
    player[currentKey] = current;
    player[maximumKey] = maximum;
  }
}

function addEvent(player: CocPlayerState, event: ResourceEvent): void {
  player.recentResourceEvents = [event, ...(player.recentResourceEvents ?? [])].slice(0, 5);
}

function hpStateLabels(player: CocPlayerState): string[] {
  const labels: string[] = [];
  if (player.hpMajorWound) labels.push("重傷");
  if (player.hpDying) labels.push("瀕死");
  else if (player.hpUnconscious) labels.push("昏迷");
  if (player.hpDead) labels.push("死亡");
  return labels;
}

function formatPlayerLine(player: CocPlayerState): string {
  const labels = hpStateLabels(player);
  const hp = `${known(player.hpCurrent)}/${known(player.hpMax)}${labels.length ? `【${labels.join("／")}】` : ""}`;
  const buffs = (player.buffs ?? []).filter((buff) => !buff.hidden);
  const base = `HP ${hp}｜MP ${known(player.mpCurrent)}/${known(player.mpMax)}｜SAN ${known(player.sanCurrent)}｜Luck ${known(player.luckCurrent)}${(player.insanityMinutesRemaining ?? 0) > 0 ? `\n臨時性瘋狂剩 ${player.insanityMinutesRemaining} 遊戲分鐘｜發作剩 ${player.insanityRoundsRemaining ?? 0} 輪` : ""}`;
  if (buffs.length === 0) return base;
  return `${base}\n效果：${buffs.map((buff) => `${buff.note || "未命名"}｜${buff.expression}｜${buffScheduleLabel(buff.everyRounds)}`).join("；")}`;
}

function known(value: number | undefined): string {
  return value === undefined ? "—" : String(value);
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${label}必須是正整數`);
  return value;
}

function nonNegativeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label}必須是非負整數`);
  return value;
}

function uniqueIds(values: string[]): string[] {
  return [...new Set(values.filter((value) => /^\d+$/u.test(value)))];
}

function normalizeName(value: string): string {
  return value.normalize("NFKC").trim().toLocaleLowerCase("zh-Hant");
}

function validateGrowthSkill(skillName: string, skillValue: number): string {
  const cleanName = skillName.normalize("NFKC").trim().slice(0, 100);
  if (!cleanName) throw new Error("技能名稱不可為空");
  if (!Number.isSafeInteger(skillValue) || skillValue < 0 || skillValue > 999) throw new Error("技能值必須是 0 到 999 的整數");
  if (["克蘇魯神話", "信用評級", "信用等級", "信譽"].some((name) => normalizeName(name) === normalizeName(cleanName))) {
    throw new Error(`${cleanName} 不取得一般技能成長標記`);
  }
  return cleanName;
}

function padPercentile(value: number): string {
  return String(value).padStart(2, "0");
}

function formatDuration(minutes: number): string {
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor((minutes % 1_440) / 60);
  const remainder = minutes % 60;
  const parts: string[] = [];
  if (days) parts.push(`${days} 天`);
  if (hours) parts.push(`${hours} 小時`);
  if (remainder || parts.length === 0) parts.push(`${remainder} 分`);
  return parts.join(" ");
}
