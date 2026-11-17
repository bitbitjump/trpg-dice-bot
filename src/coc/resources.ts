import { rollExpression } from "../engine.ts";
import type { RandomSource } from "../rng.ts";
import type { CocBuff, CocPlayerState, ResourceEvent, ResourceName, TrpgSession } from "../trpg/types.ts";

export function usesPulpCombat(session: TrpgSession, targetId: string): boolean {
  return session.combat?.active === true && session.combat.rules === "pulp" && session.playerUserIds.includes(targetId);
}

export function addResourceEvent(player: CocPlayerState, event: ResourceEvent): void {
  player.recentResourceEvents = [event, ...(player.recentResourceEvents ?? [])].slice(0, 5);
}

export function applyHpDamage(player: CocPlayerState, amount: number, pulp = false): string {
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error("傷害必須是正整數");
  if (player.hpCurrent === undefined || player.hpMax === undefined) throw new Error("HP 未知，請先提供目前／最大 HP");
  if (player.hpDead) throw new Error("角色已死亡");
  const old = player.hpCurrent;
  player.hpCurrent = Math.max(0, old - amount);
  player.hpInjuryRules = pulp ? "pulp" : "coc";
  player.injuryRevision = (player.injuryRevision ?? 0) + 1;
  player.pendingRecoveryDays = 0; player.pendingRecoveryWeeks = 0;
  player.dyingLastCheckedRound = undefined;
  const half = Math.ceil(player.hpMax / 2);
  const lethal = pulp ? amount >= player.hpMax : amount > player.hpMax;
  if (lethal && player.hpCurrent === 0) {
    player.hpDead = true; player.hpDying = false; player.hpUnconscious = true; player.hpConPending = false;
  } else {
    if (amount >= half) {
      if (!pulp) player.hpMajorWound = true;
      player.hpConPending = player.hpCurrent > 0 && !player.hpUnconscious;
    }
    if (player.hpCurrent === 0) {
      player.hpUnconscious = true; player.hpConPending = false;
      if (pulp ? amount >= half : player.hpMajorWound) player.hpDying = true;
    }
  }
  const states = [player.hpMajorWound ? "重傷" : "", player.hpDying ? "瀕死" : "", player.hpUnconscious ? "昏迷" : "", player.hpDead ? "死亡" : ""].filter(Boolean);
  const summary = `HP ${old} → ${player.hpCurrent}｜受到 ${amount} 點傷害${states.length ? `｜${states.join("、")}` : ""}`;
  addResourceEvent(player, { resource: "HP", oldValue: old, newValue: player.hpCurrent, summary });
  return [summary, pulp ? `Pulp 單擊半血門檻：${half}` : `重傷門檻：${half}`,
    ...(player.hpConPending ? [pulp ? "單擊達半血門檻，需要 CON 檢定維持清醒。" : "重傷、倒地；需要 CON 檢定避免昏迷。"] : []),
    ...(player.hpDying ? ["下一輪結束起，每輪需要瀕死 CON 檢定；失敗即死亡。"] : []),
    ...(player.hpDead ? [pulp ? "單次傷害達到最大 HP，直接死亡；由 KP 裁定是否可花幸運避免死亡。" : "單次傷害超過最大 HP，直接死亡。"] : []),
  ].join("\n");
}

export function applyHpHealing(player: CocPlayerState, amount: number): string {
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error("恢復量必須是正整數");
  if (player.hpCurrent === undefined || player.hpMax === undefined) throw new Error("HP 未知，請先提供目前／最大 HP");
  if (player.hpDead) throw new Error("角色已死亡，不能用一般 HP 恢復處理");
  if (player.hpDying) throw new Error("角色正在瀕死；請先使用急救穩定傷勢");
  const old = player.hpCurrent;
  const restored = Math.min(amount, Math.max(0, player.hpMax - old));
  player.hpCurrent = old + restored;
  if (player.hpMajorWound && player.hpCurrent >= Math.ceil(player.hpMax / 2)) player.hpMajorWound = false;
  if (player.hpCurrent > 0 && !player.hpMajorWound) { player.hpUnconscious = false; player.hpConPending = false; }
  const summary = `HP ${old} → ${player.hpCurrent}｜恢復 ${restored}`;
  addResourceEvent(player, { resource: "HP", oldValue: old, newValue: player.hpCurrent, summary });
  return summary;
}

export function applyMpSpend(player: CocPlayerState, amount: number, pulp = false): string {
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error("MP 消耗必須是正整數");
  if (player.mpCurrent === undefined || player.mpMax === undefined) throw new Error("MP 未知，請先提供目前／最大 MP");
  const old = player.mpCurrent;
  const overflow = Math.max(0, amount - old);
  if (overflow && (player.hpCurrent === undefined || player.hpMax === undefined)) throw new Error("MP 超支需要 HP 資料，整筆操作尚未套用");
  if (overflow && player.hpDead) throw new Error("角色已死亡");
  player.mpCurrent = Math.max(0, old - amount);
  const summary = `MP ${old} → ${player.mpCurrent}｜消耗 ${amount}`;
  addResourceEvent(player, { resource: "MP", oldValue: old, newValue: player.mpCurrent, summary });
  return overflow ? `${summary}\n超出 ${overflow} 點 → 轉為 HP 傷害\n${applyHpDamage(player, overflow, pulp)}` : summary;
}

export function buffScheduleLabel(everyRounds: number): string {
  return everyRounds === 0 ? "只手動" : `每 ${everyRounds} 輪`;
}

export function applyCocBuff(player: CocPlayerState, buff: CocBuff, random: RandomSource, pulp = false): { dice: string; change: string } {
  const rolled = rollExpression({ expression: buff.expression }, random).results[0]!;
  if (!buff.resource) return { dice: rolled.compact, change: "只提示，資源未改變。" };
  if (typeof rolled.value !== "number") throw new Error("效果骰式必須產生整數");
  return { dice: rolled.compact, change: resourceDelta(player, buff.resource, rolled.value, pulp) };
}

function resourceDelta(player: CocPlayerState, resource: ResourceName, delta: number, pulp = false): string {
  if (!Number.isSafeInteger(delta)) throw new Error("效果數值必須是安全整數");
  if (!delta) return `${resource} 未改變`;
  if (resource === "HP") return delta < 0 ? applyHpDamage(player, -delta, pulp) : applyHpHealing(player, delta);
  if (resource === "MP" && delta < 0) return applyMpSpend(player, -delta, pulp);
  const key = resource === "MP" ? "mpCurrent" : resource === "SAN" ? "sanCurrent" : "luckCurrent";
  const old = player[key]; if (old === undefined) throw new Error(`${resource} 未知`);
  if (resource === "MP" && player.mpMax === undefined) throw new Error("MP 最大值未知");
  const next = resource === "MP" ? Math.max(old, Math.min(player.mpMax!, old + delta)) : Math.max(0, Math.min(resource === "Luck" ? 99 : Number.MAX_SAFE_INTEGER, old + delta));
  player[key] = next;
  if (resource === "SAN" && delta < 0 && player.dayStartSan !== undefined) player.daySanLoss = (player.daySanLoss ?? 0) - delta;
  const summary = `${resource} ${old} → ${next}`;
  addResourceEvent(player, { resource, oldValue: old, newValue: next, summary });
  return summary;
}
