import { randomUUID } from "node:crypto";
import { rollExpression } from "../engine.ts";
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

  async startSession(guildId: string, scopeId: string, kpUserId: string, playerUserIds: string[]): Promise<TrpgSession> {
    return this.store.update(guildId, (data) => {
      if (data.sessions.some((session) => session.scopeId === scopeId && session.active)) {
        throw new Error("目前此範圍已有進行中的團務");
      }
      const players = uniqueIds(playerUserIds.filter((id) => id !== kpUserId));
      const session: TrpgSession = {
        scopeId,
        system: "coc",
        kpUserId,
        playerUserIds: players,
        active: true,
        gameElapsedMinutes: 0,
        players: players.map((userId) => ({ userId })),
        checkEvents: [],
      };
      data.sessions.push(session);
      return structuredClone(session);
    });
  }

  async getSession(guildId: string, scopeId: string): Promise<TrpgSession | undefined> {
    const data = await this.store.read(guildId);
    return data.sessions.find((session) => session.scopeId === scopeId && session.active);
  }

  async recordCocCheck(
    guildId: string,
    scopeId: string,
    event: Omit<CocCheckEvent, "id" | "occurredAt" | "growthMarked">,
  ): Promise<boolean> {
    const current = await this.store.read(guildId);
    const active = current.sessions.find((item) => item.scopeId === scopeId && item.active);
    if (!active || !active.playerUserIds.includes(event.userId)) return false;
    return this.store.update(guildId, (data) => {
      const session = data.sessions.find((item) => item.scopeId === scopeId && item.active);
      if (!session || !session.playerUserIds.includes(event.userId)) return false;
      session.checkEvents ??= [];
      session.checkEvents.push({ ...event, id: randomUUID(), occurredAt: new Date().toISOString(), growthMarked: false });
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

  async getCocGrowthData(
    guildId: string,
    scopeId: string,
    userId: string,
  ): Promise<{ active: boolean; events: CocCheckEvent[]; marks: Array<{ skillName: string; skillValue: number }> }> {
    const data = await this.store.read(guildId);
    const session = data.sessions.find((item) => item.scopeId === scopeId && item.active);
    if (!session || !session.playerUserIds.includes(userId)) return { active: false, events: [], marks: [] };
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
    skillName: string,
    skillValue: number,
  ): Promise<{ added: boolean; skillName: string; skillValue: number }> {
    const cleanName = validateGrowthSkill(skillName, skillValue);
    return this.store.update(guildId, (data) => {
      const session = requireSession(data, scopeId);
      if (!session.playerUserIds.includes(userId)) throw new Error("你必須先登記為目前團務玩家");
      const event = (session.checkEvents ?? []).find((item) => item.id === eventId && item.userId === userId);
      if (!event) throw new Error("找不到這筆檢定紀錄");
      if (event.level === "失敗" || event.level === "大失敗") {
        throw new Error("這筆檢定不符合成長標記條件");
      }
      if (event.skillName && normalizeName(event.skillName) !== normalizeName(cleanName)) {
        throw new Error(`這筆檢定已綁定技能「${event.skillName}」，不能改成其他技能`);
      }
      if (event.skillName && event.targetValue !== skillValue) {
        throw new Error(`這筆檢定的技能值是 ${event.targetValue}，不能改成 ${skillValue}`);
      }
      const player = findPlayer(session, userId);
      player.growthMarks ??= [];
      const existing = player.growthMarks.find((mark) => normalizeName(mark.skillName) === normalizeName(cleanName));
      event.growthMarked = true;
      if (existing) return { added: false, ...structuredClone(existing) };
      const mark = { skillName: cleanName, skillValue };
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

  async endSession(guildId: string, scopeId: string, actorId: string): Promise<void> {
    await this.store.update(guildId, (data) => {
      const index = data.sessions.findIndex((session) => session.scopeId === scopeId && session.active);
      if (index < 0) throw new Error("目前此範圍沒有進行中的團務");
      const session = data.sessions[index]!;
      if (session.kpUserId !== actorId) throw new Error("只有目前團務 KP 可以結束團務");
      data.sessions.splice(index, 1);
      for (const thread of data.threads.filter((item) => item.originScopeId === scopeId)) thread.active = false;
    });
  }

  async formatStatus(guildId: string, scopeId: string, requestedUserId?: string, requesterId?: string): Promise<string> {
    const data = await this.store.read(guildId);
    const session = requireSession(data, scopeId);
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
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player) => {
      initializePair(player, "hpCurrent", "hpMax", baseline, "HP");
      const oldValue = player.hpCurrent!;
      const maximum = player.hpMax!;
      const newValue = Math.max(0, oldValue - amount);
      const majorThisHit = amount >= Math.ceil(maximum / 2);
      player.hpCurrent = newValue;
      if (amount > maximum) {
        player.hpDead = true;
        player.hpDying = false;
        player.hpUnconscious = true;
      } else {
        if (majorThisHit) player.hpMajorWound = true;
        if (newValue === 0) {
          player.hpUnconscious = true;
          if (player.hpMajorWound) player.hpDying = true;
        }
      }
      const states = hpStateLabels(player);
      const summary = `HP ${oldValue} → ${newValue}｜受到 ${amount} 點傷害${states.length ? `｜${states.join("、")}` : ""}`;
      addEvent(player, { resource: "HP", summary, oldValue, newValue });
      return `${summary}\n重傷門檻：${Math.ceil(maximum / 2)}`;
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
      if (player.hpDead) throw new Error("角色已死亡，不能用一般 HP 恢復處理");
      if (player.hpDying) throw new Error("角色正在瀕死；請先使用急救／醫學流程穩定傷勢");
      const oldValue = player.hpCurrent!;
      const newValue = Math.min(player.hpMax!, oldValue + amount);
      player.hpCurrent = newValue;
      if (player.hpMajorWound && newValue >= Math.ceil(player.hpMax! / 2)) player.hpMajorWound = false;
      if (newValue > 0) player.hpUnconscious = false;
      const summary = `HP ${oldValue} → ${newValue}｜恢復 ${newValue - oldValue}`;
      addEvent(player, { resource: "HP", summary, oldValue, newValue });
      return summary;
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
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player) => {
      initializePair(player, "mpCurrent", "mpMax", baseline, "MP");
      const oldValue = player.mpCurrent!;
      const spent = Math.min(oldValue, amount);
      const overflow = amount - spent;
      player.mpCurrent = oldValue - spent;
      const lines = [`MP ${oldValue} → ${player.mpCurrent}｜消耗 ${amount}`];
      addEvent(player, { resource: "MP", summary: lines[0]!, oldValue, newValue: player.mpCurrent });
      if (overflow > 0) {
        initializePair(player, "hpCurrent", "hpMax", baseline?.hpCurrent === undefined || baseline.hpMax === undefined
          ? undefined
          : { current: baseline.hpCurrent, max: baseline.hpMax }, "HP");
        const oldHp = player.hpCurrent!;
        const newHp = Math.max(0, oldHp - overflow);
        player.hpCurrent = newHp;
        if (overflow >= Math.ceil(player.hpMax! / 2)) player.hpMajorWound = true;
        if (overflow > player.hpMax!) player.hpDead = true;
        if (newHp === 0) {
          player.hpUnconscious = true;
          if (player.hpMajorWound) player.hpDying = true;
        }
        const hpSummary = `HP ${oldHp} → ${newHp}｜MP 超支轉為 ${overflow} 點傷害`;
        addEvent(player, { resource: "HP", summary: hpSummary, oldValue: oldHp, newValue: newHp });
        lines.push(`超出 ${overflow} 點 → 轉為 HP 傷害`, hpSummary);
      }
      return lines.join("\n");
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
      const newValue = Math.min(player.mpMax!, oldValue + amount);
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

  async applySanResult(
    guildId: string,
    scopeId: string,
    userId: string,
    inputSan: number,
    newSan: number,
    loss: number,
  ): Promise<void> {
    const session = await this.getSession(guildId, scopeId);
    if (!session || !session.playerUserIds.includes(userId)) return;
    await this.store.update(guildId, (data) => {
      const currentSession = requireSession(data, scopeId);
      const player = findPlayer(currentSession, userId);
      if (player.sanCurrent !== undefined && player.sanCurrent !== inputSan) {
        throw new Error(`輸入 SAN ${inputSan} 與目前狀態 ${player.sanCurrent} 不一致`);
      }
      const oldValue = player.sanCurrent ?? inputSan;
      player.sanCurrent = newSan;
      if (player.dayStartSan !== undefined) player.daySanLoss = (player.daySanLoss ?? 0) + loss;
      addEvent(player, { resource: "SAN", summary: `SAN ${oldValue} → ${newSan}｜/cc sc 損失 ${loss}`, oldValue, newValue: newSan });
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
    return this.updatePlayer(guildId, scopeId, actorId, targetId, (player, session) => {
      if (input.hidden && session.kpUserId !== actorId) throw new Error("只有 KP 能建立秘密狀態");
      const buff = { ...input, id: randomUUID() };
      player.buffs ??= [];
      player.buffs.push(buff);
      return buff;
    });
  }

  async advanceTime(guildId: string, scopeId: string, actorId: string, minutes: number): Promise<string> {
    positiveInteger(minutes, "時間");
    return this.store.update(guildId, (data) => {
      const session = requireSession(data, scopeId);
      if (session.kpUserId !== actorId) throw new Error("只有目前團務 KP 可以推進遊戲時間");
      const before = session.gameElapsedMinutes;
      const after = before + minutes;
      const wholeHours = Math.floor(after / 60) - Math.floor(before / 60);
      const crossedDays = Math.floor(after / 1_440) - Math.floor(before / 1_440);
      session.gameElapsedMinutes = after;
      const recovery: string[] = [];
      for (const player of session.players) {
        if (crossedDays > 0 && player.sanCurrent !== undefined) {
          player.dayStartSan = player.sanCurrent;
          player.daySanLoss = 0;
        }
        if (wholeHours > 0 && player.mpCurrent !== undefined && player.mpMax !== undefined && player.powValue !== undefined) {
          const perHour = Math.max(1, Math.floor(player.powValue / 100) + 1);
          const oldValue = player.mpCurrent;
          player.mpCurrent = Math.min(player.mpMax, player.mpCurrent + wholeHours * perHour);
          if (player.mpCurrent !== oldValue) recovery.push(`<@${player.userId}> MP ${oldValue} → ${player.mpCurrent}`);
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
        system_data: {},
      },
    };
  }

  async combat(guildId: string, scopeId: string, actorId: string, action: "start" | "next" | "end"): Promise<string> {
    return this.store.update(guildId, (data) => {
      const session = requireSession(data, scopeId);
      if (session.kpUserId !== actorId) throw new Error("只有目前團務 KP 可以操作戰鬥面板");
      if (action === "end") {
        session.combat = undefined;
        return "戰鬥已結束；團務狀態與持有物仍保留。";
      }
      if (!session.combat?.active) session.combat = { active: true, round: 1 };
      const triggers: string[] = [];
      if (action === "next") {
        session.combat.round += 1;
        for (const player of session.players) {
          for (const buff of player.buffs ?? []) {
            if (session.combat.round % buff.everyRounds !== 0) continue;
            const rolled = rollExpression({ expression: buff.expression }).results[0];
            if (typeof rolled?.value !== "number") continue;
            if (!buff.resource) {
              if (!buff.hidden) triggers.push(`<@${player.userId}>｜${buff.note || "未命名效果"}：本輪觸發（${rolled.compact}）`);
              continue;
            }
            const change = applyBuffResource(player, buff.resource, rolled.value);
            triggers.push(`<@${player.userId}>｜${buff.hidden ? "秘密效果" : buff.note || "未命名效果"}｜${buff.resource}：${rolled.compact}\n${change}`);
          }
        }
      }
      const panel = `**【戰鬥｜第 ${session.combat.round} 輪】**\n${session.playerUserIds.map((id) => `• <@${id}>｜${formatPlayerLine(findPlayer(session, id))}`).join("\n")}\n\n戰鬥期間仍可正常聊天與使用其他指令。`;
      return triggers.length > 0 ? `**【Buff 觸發】**\n${triggers.join("\n")}\n\n${panel}` : panel;
    });
  }

  async chase(guildId: string, scopeId: string, actorId: string): Promise<string> {
    return this.store.update(guildId, (data) => {
      const session = requireSession(data, scopeId);
      if (session.kpUserId !== actorId) throw new Error("只有目前團務 KP 可以建立追逐面板");
      session.chase ??= { active: true, round: 1, locations: [] };
      return `**【追逐｜第 ${session.chase.round} 輪】**\n請由 KP 敘述並設定地點節點；追逐使用地點而非固定方格。\n參與玩家：${session.playerUserIds.map((id) => `<@${id}>`).join("、") || "—"}`;
    });
  }

  async addNpc(guildId: string, scopeId: string, actorId: string, name: string): Promise<string> {
    return this.store.update(guildId, (data) => {
      const session = requireSession(data, scopeId);
      if (session.kpUserId !== actorId) throw new Error("只有目前團務 KP 可以建立 NPC");
      session.npcs ??= [];
      const existing = session.npcs.find((npc) => normalizeName(npc.name) === normalizeName(name));
      if (!existing) session.npcs.push({ name: name.trim().slice(0, 100) });
      return `已建立臨時 NPC「${name.trim().slice(0, 100)}」。目前未提供的 HP／DEX／MOV／Build 顯示為 —。`;
    });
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
      if (origin.kpUserId !== actorId) throw new Error("只有目前團務 KP 可以建立分流");
      const participants = uniqueIds(participantUserIds);
      if (participants.length === 0 || participants.some((id) => !origin.playerUserIds.includes(id))) {
        throw new Error("分流玩家必須來自目前團務已登記玩家");
      }
      data.sessions.push({
        scopeId: threadScopeId,
        system: origin.system,
        kpUserId: origin.kpUserId,
        playerUserIds: participants,
        active: true,
        gameElapsedMinutes: origin.gameElapsedMinutes,
        players: participants.map((id) => structuredClone(findPlayer(origin, id))),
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
  ): Promise<T> {
    return this.store.update(guildId, (data) => {
      const session = requireSession(data, scopeId);
      if (!session.playerUserIds.includes(targetId)) throw new Error("指定玩家不在目前團務中");
      if (actorId !== targetId && actorId !== session.kpUserId) throw new Error("一般玩家只能修改自己的狀態");
      return operation(findPlayer(session, targetId), session);
    });
  }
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
    if (current > maximum) throw new Error(`目前 ${label} 不得大於最大值`);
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
  const base = `HP ${hp}｜MP ${known(player.mpCurrent)}/${known(player.mpMax)}｜SAN ${known(player.sanCurrent)}｜Luck ${known(player.luckCurrent)}`;
  if (buffs.length === 0) return base;
  return `${base}\n效果：${buffs.map((buff) => `${buff.note || "未命名"}｜${buff.expression}｜每 ${buff.everyRounds} 回合`).join("；")}`;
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
  if (["克蘇魯神話", "信用評級"].some((name) => normalizeName(name) === normalizeName(cleanName))) {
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

function applyBuffResource(player: CocPlayerState, resource: ResourceName, delta: number): string {
  const integerDelta = Math.trunc(delta);
  if (resource === "HP") {
    if (player.hpCurrent === undefined || player.hpMax === undefined) return "HP 未知，未自動修改";
    const oldValue = player.hpCurrent;
    player.hpCurrent = Math.max(0, Math.min(player.hpMax, oldValue + integerDelta));
    if (player.hpCurrent === 0) player.hpUnconscious = true;
    const summary = `HP ${oldValue} → ${player.hpCurrent}`;
    addEvent(player, { resource, summary, oldValue, newValue: player.hpCurrent });
    return summary;
  }
  if (resource === "MP") {
    if (player.mpCurrent === undefined || player.mpMax === undefined) return "MP 未知，未自動修改";
    const oldValue = player.mpCurrent;
    player.mpCurrent = Math.max(0, Math.min(player.mpMax, oldValue + integerDelta));
    const summary = `MP ${oldValue} → ${player.mpCurrent}`;
    addEvent(player, { resource, summary, oldValue, newValue: player.mpCurrent });
    return summary;
  }
  if (resource === "SAN") {
    if (player.sanCurrent === undefined) return "SAN 未知，未自動修改";
    const oldValue = player.sanCurrent;
    player.sanCurrent = Math.max(0, oldValue + integerDelta);
    const summary = `SAN ${oldValue} → ${player.sanCurrent}`;
    addEvent(player, { resource, summary, oldValue, newValue: player.sanCurrent });
    return summary;
  }
  if (player.luckCurrent === undefined) return "Luck 未知，未自動修改";
  const oldValue = player.luckCurrent;
  player.luckCurrent = Math.max(0, Math.min(99, oldValue + integerDelta));
  const summary = `Luck ${oldValue} → ${player.luckCurrent}`;
  addEvent(player, { resource, summary, oldValue, newValue: player.luckCurrent });
  return summary;
}
