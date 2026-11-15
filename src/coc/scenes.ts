import { randomUUID } from "node:crypto";
import { rollExpression } from "../engine.ts";
import { parseDiceExpression } from "../parser.ts";
import { classifyCocCheck, runCocCheck, type CocCheckResult } from "./checks.ts";
import { meleeWinner, rank, successful } from "./check-rules.js";
import { applyHpDamage, applyHpHealing, applyMpSpend, addResourceEvent, usesPulpCombat } from "./resources.ts";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";
import type { CocPlayerState, TrpgSession } from "../trpg/types.ts";
import type { TrpgService } from "../trpg/service.ts";
import { WEAPON_TYPES } from "./weapon-presets.js";

export type QuickWeapon = {
  id: string; name: string; skillName: string; skillValue: number; damage: string;
  type: keyof typeof WEAPON_TYPES; prepared: boolean; shots: number; capacity?: number; fault?: number;
};
export const isRangedWeapon = (type: QuickWeapon["type"]): boolean =>
  type === "firearm" || type === "missile" || type === "thrown";
export type CombatActor = {
  id: string; dex?: number; tieSkill?: number; ready: boolean; done: boolean;
  slots: [string | null, string | null, string | null]; weapons: QuickWeapon[];
  attacks: number; remaining: number; aimed?: boolean; surprise?: boolean; boosted?: boolean;
  enrollmentId?: string;
  hpConfirmed?: boolean;
  addedForCombat?: boolean;
};
export type CombatRules = "coc" | "pulp";
type Reinforcement = {
  name: string; hpCurrent: number; hpMax: number; dex: number; build?: number; attacks?: number;
  weapon?: { name: string; skillValue: number; damage: string };
};
export type CombatState = {
  active: boolean; round: number; phase?: "preparing" | "running"; revision?: number;
  id?: string;
  rules?: CombatRules;
  actors?: CombatActor[]; order?: string[]; panel?: { channelId: string; messageId: string; page?: number };
  selectedTarget?: string;
  lastResult?: string;
  reinforcements?: Reinforcement[];
  pending?: { attackerId: string; targetId: string; weapon: QuickWeapon; maneuver: boolean; bonus: number; shots: number; fault?: number; damage: string; rules?: CombatRules };
};
export type ChaseActor = { id: string; role: "pursuer" | "escape" | "observer"; mov: number; dex: number; checkValue: number; vehicle: boolean; speedRoll: number; adjustedMov: number; position: number; ap: number; apMax: number; done: boolean };
export type ChaseObstacle = { from: number; name: string; skill: string; difficulty: "regular" | "hard" | "extreme"; damage?: string };
export type ChaseState = { id?: string; active: boolean; round: number; locations: string[]; phase?: "preparing" | "running"; revision?: number; actors?: ChaseActor[]; obstacles?: ChaseObstacle[]; order?: string[]; gap?: number; lastResult?: string; panel?: { channelId: string; messageId: string; page?: number } };
export type SceneResult = { text: string; privateText?: string };

export class CocScenes {
  private readonly trpg: TrpgService;
  private readonly random: RandomSource;
  constructor(trpg: TrpgService, random: RandomSource = new CryptoRandomSource()) { this.trpg = trpg; this.random = random; }

  async open(guild: string, scope: string, actor: string, kind: "combat" | "chase", rules?: CombatRules): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      kp(session, actor);
      if (kind === "chase" && session.combatOnly) throw new Error("請先正式開團再建立追逐");
      if (rules !== undefined && rules !== "coc" && rules !== "pulp") throw new Error("無效的戰鬥規則");
      if (kind === "combat" && session.combat?.phase && rules && rules !== (session.combat.rules ?? "coc")) {
        throw new Error("戰鬥規則已選定，請結束本場後再選其他規則");
      }
      if (kind === "combat" && !session.combat?.phase) {
        session.combat = { id: randomUUID(), active: true, round: 1, rules: rules ?? "coc", phase: "preparing", revision: 0, actors: [], order: [] };
        for (const npc of session.npcs ?? []) { npc.id ??= `npc-${randomUUID()}`; session.combat.actors!.push(combatActor(npc.id, npc.dex, npc.attacks)); }
      }
      if (kind === "chase" && (!session.chase?.phase || !session.chase.active)) session.chase = { id: randomUUID(), active: true, round: 1, phase: "preparing", revision: 0, locations: [], actors: [], obstacles: [], order: [], gap: 2 };
    }, kind === "combat" ? actor : undefined);
  }

  async setCombatParticipation(guild: string, scope: string, actor: string, join: boolean): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      const combat = requireCombat(session, "preparing");
      let player = session.players.find((item) => item.userId === actor);
      if (!player || !session.playerUserIds.includes(actor)) {
        if (!session.combatOnly) throw new Error("請先按「加入團務」，再加入戰鬥");
        if (!join) return;
        if (actor === session.kpUserId) throw new Error("你是這場戰鬥的 KP，可操作 NPC");
        player = { userId: actor };
        session.players.push(player);
        session.playerUserIds.push(actor);
      }
      const actors = combat.actors!;
      const index = actors.findIndex((item) => item.id === actor);
      if (join && index === -1) {
        actors.push({ ...combatActor(actor, player.dexValue), enrollmentId: randomUUID() });
      } else if (!join && index !== -1) {
        actors.splice(index, 1);
        if (session.combatOnly) {
          session.players = session.players.filter((item) => item.userId !== actor);
          session.playerUserIds = session.playerUserIds.filter((id) => id !== actor);
        }
      }
      else return;
      combat.revision = (combat.revision ?? 0) + 1;
    });
  }

  async configureCombat(guild: string, scope: string, actor: string, target: string, dex: number, tieSkill?: number, boosted = false, hp?: { current: number; max: number }): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      ownActor(session, actor, target);
      const combat = requireCombat(session, "preparing");
      const participant = findCombat(combat, target);
      if (participant.ready) throw new Error("請先按修改解除準備鎖定");
      const dexValue = number(dex, "DEX");
      const tieValue = tieSkill === undefined ? undefined : number(tieSkill, "同 DEX 的戰鬥技能");
      const player = session.players.find((item) => item.userId === target);
      if (player) {
        if (!hp) throw new Error("請填目前／最大 HP，例如 10/12");
        if (!Number.isSafeInteger(hp.current) || hp.current < 0 || !Number.isSafeInteger(hp.max) || hp.max < 1) {
          throw new Error("目前 HP 需為非負整數，最大 HP 需為正整數");
        }
        if ((player.hpCurrent !== undefined && player.hpCurrent !== hp.current)
          || (player.hpMax !== undefined && player.hpMax !== hp.max)) {
          throw new Error(`HP 已登記為 ${player.hpCurrent ?? "—"}/${player.hpMax ?? "—"}。請依團務目前數值確認，傷害或恢復請用 /cc hp`);
        }
        player.hpCurrent = hp.current;
        player.hpMax = hp.max;
        player.dexValue = dexValue;
        participant.hpConfirmed = true;
      }
      participant.dex = dexValue;
      participant.tieSkill = tieValue;
      participant.boosted = boosted;
      combat.revision = (combat.revision ?? 0) + 1;
    });
  }

  async addWeapon(guild: string, scope: string, actor: string, target: string, input: Omit<QuickWeapon, "id" | "shots">): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      ownActor(session, actor, target);
      const combat = requireCombat(session, "preparing"); const participant = findCombat(combat, target);
      if (participant.ready) throw new Error("請先按修改解除鎖定");
      if (participant.weapons.length >= 24) throw new Error("本場武器選單最多 24 項；快捷欄仍只有三格");
      number(input.skillValue, "技能值");
      for (const band of input.damage.split("/")) validateDamage(band.trim());
      if (!input.name.trim() || !input.skillName.trim()) throw new Error("武器與技能名稱不可空白");
      if (!Object.hasOwn(WEAPON_TYPES, input.type)) throw new Error("武器類型不合法");
      if (input.capacity !== undefined && (!Number.isSafeInteger(input.capacity) || input.capacity < 1)) throw new Error("彈匣容量需為正整數");
      if (input.fault !== undefined && (!Number.isInteger(input.fault) || input.fault < 1 || input.fault > 100)) throw new Error("故障值須為 1–100");
      participant.weapons.push({ ...input, name: input.name.trim().slice(0, 80), skillName: input.skillName.trim().slice(0, 80), id: randomUUID(), shots: 0 });
      combat.revision = (combat.revision ?? 0) + 1;
    });
  }

  async removeWeapon(guild: string, scope: string, actor: string, target: string, weaponId: string): Promise<string> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      ownActor(session, actor, target);
      const combat = requireCombat(session, "preparing");
      const participant = findCombat(combat, target);
      if (participant.ready) throw new Error("請先按修改解除準備鎖定");
      const index = participant.weapons.findIndex((weapon) => weapon.id === weaponId);
      if (index < 0) throw new Error("找不到這項武器，請使用最新準備面板");
      const [removed] = participant.weapons.splice(index, 1);
      for (let slot = 0; slot < participant.slots.length; slot++) {
        if (participant.slots[slot] === weaponId) participant.slots[slot] = null;
      }
      combat.revision = (combat.revision ?? 0) + 1;
      return removed!.name;
    });
  }

  async setWeaponSlot(guild: string, scope: string, actor: string, target: string, slot: number, weaponId: string | null): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      ownActor(session, actor, target); const combat = requireCombat(session, "preparing"); const participant = findCombat(combat, target);
      if (participant.ready || !Number.isInteger(slot) || slot < 0 || slot > 2) throw new Error("武器欄位已鎖定或不合法");
      if (weaponId && !participant.weapons.some((weapon) => weapon.id === weaponId)) throw new Error("只能選擇自己的已設定武器");
      participant.slots[slot] = weaponId; combat.revision = (combat.revision ?? 0) + 1;
    });
  }

  async ready(guild: string, scope: string, actor: string, target: string, ready: boolean): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      ownActor(session, actor, target); const combat = requireCombat(session, "preparing"); const participant = findCombat(combat, target);
      if (ready && participant.dex === undefined) throw new Error("請先在準備資料填寫 DEX");
      if (ready && session.playerUserIds.includes(target) && !participant.hpConfirmed) throw new Error("請先在準備資料確認自己的目前／最大 HP");
      participant.ready = ready; combat.revision = (combat.revision ?? 0) + 1;
    });
  }

  async startCombat(guild: string, scope: string, actor: string): Promise<SceneResult> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      kp(session, actor); const combat = requireCombat(session, "preparing");
      if (!combat.actors?.length) throw new Error("請先讓這場要出手的玩家加入戰鬥，或設定參戰 NPC");
      if (combat.actors.some((item) => !isCombatActorReady(session, item))) throw new Error("所有已入列的角色準備完成後才能開始戰鬥。玩家請先確認自己的 HP");
      for (const item of combat.actors) {
        if (combat.actors.some((other) => other.id !== item.id && effectiveDex(other) === effectiveDex(item)) && item.tieSkill === undefined) throw new Error("相同 DEX 的角色需要補充相關戰鬥技能後才能排序");
      }
      combat.phase = "running"; resetCombat(combat); combat.revision = (combat.revision ?? 0) + 1;
      return { text: "戰鬥開始；DEX 同值依已提供的戰鬥技能排序。" };
    });
  }

  async selectCombatTarget(guild: string, scope: string, actor: string, target?: string): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      const combat = requireCombat(session, "running");
      const attacker = currentCombat(combat);
      ownActor(session, actor, attacker.id);
      if (combat.pending) throw new Error("請先完成目前待回應的攻防");
      if (target !== undefined && (target === attacker.id || !combat.actors?.some((item) => item.id === target) || resourcePlayer(session, target).hpDead)) {
        throw new Error("請選一名仍可參戰的目標");
      }
      combat.selectedTarget = target;
      combat.revision = (combat.revision ?? 0) + 1;
    });
  }

  async combatAction(guild: string, scope: string, actor: string, action: "done" | "delay" | "aim" | "reload", afterId?: string, slot = 0): Promise<SceneResult> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      const combat = requireCombat(session, "running"); const current = currentCombat(combat);
      ownActor(session, actor, current.id);
      if (combat.pending) throw new Error("請先完成目前待回應的攻防");
      if (action === "delay") {
        const after = combat.order!.indexOf(afterId ?? "");
        if (after < 0 || afterId === current.id || findCombat(combat, afterId!).done) throw new Error("請選本輪尚未行動的另一名角色");
        combat.order = combat.order!.filter((id) => id !== current.id);
        combat.order.splice(combat.order.indexOf(afterId!) + 1, 0, current.id);
      } else {
        if (action === "done" && current.remaining > 1) { current.remaining--; }
        else {
          if (action === "aim") current.aimed = true;
          if (action === "reload") {
            const weapon = slotWeapon(current, slot);
            if (weapon.type !== "firearm") throw new Error("此快捷欄不是槍械");
            weapon.shots = 0;
          }
          current.done = true; current.remaining = 0;
        }
      }
      combat.revision = (combat.revision ?? 0) + 1;
      combat.selectedTarget = undefined;
      return { text: action === "delay" ? "已延後，本輪結束後恢復正常 DEX 順序。" : action === "reload" ? "換彈已完成，消耗本輪完整行動；已發射計數歸零。" : action === "aim" ? "本輪已用於瞄準，下次相關射擊可取得 1 顆獎勵骰。" : "已完成一次行動。" };
    });
  }

  async launchAttack(guild: string, scope: string, actor: string, target: string, slot: number, options: { bonus?: number; shots?: number; fault?: number; damage?: string; maneuver?: boolean; attackerBuild?: number; attackerDamageBonus?: string; rules?: CombatRules } = {}): Promise<SceneResult> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      const combat = requireCombat(session, "running"); const attacker = currentCombat(combat); ownActor(session, actor, attacker.id);
      if (combat.pending) throw new Error("已有待處理攻防");
      findCombat(combat, target); if (target === attacker.id) throw new Error("攻擊目標不可是自己");
      const weapon = slotWeapon(attacker, slot);
      const ranged = isRangedWeapon(weapon.type);
      if (options.rules !== undefined && options.rules !== "pulp" && options.rules !== "coc") throw new Error("本次規則請選 CoC 7 版或 Pulp");
      if (ranged && options.maneuver) throw new Error("戰技請用近戰武器欄，或由 KP 另行裁定");
      const damage = options.damage?.trim() || weapon.damage;
      if (!options.maneuver && damage.includes("/")) throw new Error(`武器有多段傷害 ${weapon.damage}，請依距離在本次傷害欄填一組骰式`);
      if (!options.maneuver) validateDamage(damage);
      const bonus = options.bonus ?? 0;
      if (!Number.isInteger(bonus) || Math.abs(bonus) > 2) throw new Error("獎勵／懲罰骰只能是 -2 到 2");
      const shots = options.shots ?? 1;
      if (!Number.isSafeInteger(shots) || shots < 1 || shots > 100) throw new Error("本次射擊發數需為 1–100");
      const fault = options.fault ?? weapon.fault;
      if (fault !== undefined && (!Number.isInteger(fault) || fault < 1 || fault > 100)) throw new Error("故障值須為 1–100");
      if (weapon.type === "firearm" && fault === undefined) throw new Error("請提供武器故障值");
      if (weapon.type !== "firearm" && shots !== 1) throw new Error("只有槍械可在此欄選多發");
      const attackerState = resourcePlayer(session, attacker.id);
      const targetState = resourcePlayer(session, target);
      if (options.attackerBuild !== undefined) attackerState.buildValue = number(options.attackerBuild, "Build", -100);
      if (options.maneuver && attackerState.buildValue === undefined) throw new Error("首次戰技需要先提供自己的體格（Build）");
      if (!options.maneuver && /DB/iu.test(damage) && attackerState.damageBonus === undefined) {
        const db = options.attackerDamageBonus?.replace(/\s+/gu, "");
        if (!db) throw new Error("首次傷害需要 DB，請先補充傷害加值");
        if (!/^[+-]?(?:\d+|\d*d\d+)$/iu.test(db)) throw new Error("傷害加值請填 0、-1 或 +1D4 等數值");
        attackerState.damageBonus = db;
      }
      if (!options.maneuver && (targetState.hpCurrent === undefined || targetState.hpMax === undefined)) throw new Error("目標 HP 未知，請先提供 HP；尚未擲出攻擊骰");
      if (attackerState.hpDead || targetState.hpDead) throw new Error("已死亡角色不可參與本次攻防");
      combat.pending = { attackerId: attacker.id, targetId: target, weapon, maneuver: Boolean(options.maneuver), bonus, shots, fault, damage, rules: options.rules };
      combat.selectedTarget = undefined;
      combat.revision = (combat.revision ?? 0) + 1;
      return { text: ranged ? "目標請選擇是否躲避；雙方確認後才擲骰。" : "目標請選擇反擊或閃避，並提供本次技能值。" };
    });
  }

  async defend(guild: string, scope: string, actor: string, mode: "fight" | "dodge" | "none", value: number, targetBuild?: number, counterDamage?: string): Promise<SceneResult> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      const combat = requireCombat(session, "running"); const pending = combat.pending;
      if (!pending) throw new Error("沒有待處理攻防");
      ownActor(session, actor, pending.targetId);
      const attacker = findCombat(combat, pending.attackerId);
      let bonus = pending.bonus;
      const aState = resourcePlayer(session, pending.attackerId); const target = resourcePlayer(session, pending.targetId);
      if (aState.hpDead || target.hpDead) throw new Error("角色狀態已變更，請由 KP 處理本次攻防");
      if (mode !== "none") number(value, "防禦技能值");
      if (counterDamage && mode === "fight") {
        validateDamage(counterDamage);
        if (aState.hpCurrent === undefined || aState.hpMax === undefined) throw new Error("反擊傷害需要攻擊者 HP，尚未擲骰");
        if (/DB/iu.test(counterDamage) && target.damageBonus === undefined) throw new Error("反擊傷害需要防禦者 DB，尚未擲骰");
      }
      if (targetBuild !== undefined) target.buildValue = number(targetBuild, "Build", -100);
      const lines: string[] = [];
      if (pending.maneuver) {
        if (target.buildValue === undefined) throw new Error("戰技首次需要目標 Build");
        const difference = target.buildValue - aState.buildValue!;
        lines.push(`體格差：守方 ${target.buildValue} − 攻方 ${aState.buildValue} = ${difference}`);
        if (difference >= 3) {
          combat.pending = undefined;
          spendAttack(attacker);
          combat.revision = (combat.revision ?? 0) + 1;
          combat.lastResult = [...lines, "攻方體格小 3 或以上，戰技無法成功，沒有擲骰。"].join("\n");
          return { text: combat.lastResult };
        }
        if (difference > 0) {
          const subtotal = bonus - difference;
          bonus = Math.max(-2, subtotal);
          lines.push(`戰技獎懲骰：手動 ${pending.bonus} − 體格差 ${difference} = ${subtotal}${subtotal !== bonus ? ` → 套用 ${bonus}` : ""}`);
        }
      }
      if (pending.rules) lines.push(`本次傷勢規則：${pending.rules === "pulp" ? "Pulp Cthulhu" : "CoC 7 版"}`);
      const pulp = (id: string) => pending.rules === undefined ? usesPulpCombat(session, id) : pending.rules === "pulp";
      if (attacker.surprise || findCombat(combat, pending.targetId).surprise) lines.push("本次存在突襲／措手不及標記，請 KP 確認攻防資格與情境修正。");
      if (pending.weapon.type === "firearm") {
        if (mode === "fight") throw new Error("槍械攻擊不能用近戰反擊處理");
        const weapon = attacker.weapons.find((item) => item.id === pending.weapon.id) ?? pending.weapon;
        let cover = false;
        if (mode === "dodge") { const check = percentile(value, 0, this.random); lines.push(`俯衝躲避：${check.text} → ${check.result.level}`); cover = successful(check.result); }
        const terms = [
          ...(attacker.aimed ? [{ label: "瞄準", amount: 1 }] : []),
          ...(cover ? [{ label: "俯衝躲避", amount: -1 }] : []),
          ...(pending.shots > 1 ? [{ label: "連射", amount: -1 }] : []),
        ];
        const subtotal = terms.reduce((total, { amount }) => total + amount, bonus);
        const modifiers = Math.max(-2, Math.min(2, subtotal));
        if (bonus || terms.length) {
          const detail = terms.map(({ label, amount }) => ` ${amount > 0 ? "+" : "−"} ${label} ${Math.abs(amount)}`).join("");
          lines.push(`射擊獎懲骰：手動 ${bonus}${detail} = ${subtotal}${subtotal !== modifiers ? ` → 套用 ${modifiers}` : ""}`);
        }
        for (let index = 0; index < pending.shots; index++) {
          const attack = percentile(pending.weapon.skillValue, modifiers, this.random);
          weapon.shots++; lines.push(`${index + 1}# 射擊：${attack.text} / ${pending.weapon.skillValue} → ${attack.result.level}`);
          if (attack.result.roll >= pending.fault!) { lines.push(`達武器故障值 ${pending.fault}，槍械故障；停止後續射擊。`); break; }
          if (successful(attack.result)) lines.push(damageResult(target, pending.damage, aState.damageBonus, this.random, pulp(pending.targetId)));
          if (target.hpDead) break;
        }
        attacker.aimed = false; lines.push(`換彈後累計已發射 ${weapon.shots} 發${weapon.capacity === undefined ? "" : `｜容量 ${weapon.capacity}（提示，不強制禁止）`}`);
      } else if (isRangedWeapon(pending.weapon.type)) {
        if (mode === "fight") throw new Error("投射／投擲快捷攻擊請選閃避或不躲避；近距離反擊由 KP 裁定");
        const attack = percentile(pending.weapon.skillValue, bonus, this.random);
        const defense = mode === "dodge" ? percentile(value, 0, this.random) : undefined;
        lines.push(`攻擊：${attack.text} / ${pending.weapon.skillValue} → ${attack.result.level}`);
        if (defense) lines.push(`閃避：${defense.text} / ${value} → ${defense.result.level}`);
        if (pending.fault !== undefined && attack.result.roll >= pending.fault) lines.push(`達故障值 ${pending.fault}，本次攻擊失效。`);
        else if (defense ? meleeWinner(attack.result, defense.result, "dodge") === "attack" : successful(attack.result)) {
          lines.push(damageResult(target, pending.damage, aState.damageBonus, this.random, pulp(pending.targetId)));
        } else lines.push("攻擊未命中。");
      } else {
        if (mode === "none") throw new Error("近戰目標需要選反擊或閃避");
        if (mode === "fight" && counterDamage) validateDamage(counterDamage);
        const attack = percentile(pending.weapon.skillValue, bonus, this.random);
        const defense = percentile(value, 0, this.random);
        lines.push(`攻擊：${attack.text} / ${pending.weapon.skillValue} → ${attack.result.level}`, `${mode === "fight" ? "反擊" : "閃避"}：${defense.text} / ${value} → ${defense.result.level}`);
        const winner = meleeWinner(attack.result, defense.result, mode);
        if (winner === "attack") lines.push(pending.maneuver ? "戰技成功，具體效果交由宣告與 KP 裁定。" : damageResult(target, pending.damage, aState.damageBonus, this.random, pulp(pending.targetId)));
        else if (winner === "counter") {
          lines.push("反擊方勝。");
          if (counterDamage) lines.push(damageResult(aState, counterDamage, target.damageBonus, this.random, pulp(pending.attackerId)));
          else lines.push("反擊傷害尚未提供，請依實際傷害使用 HP 指令。 ");
        } else lines.push(mode === "dodge" && rank(attack.result) === rank(defense.result) ? "同成功等級，閃避方勝。" : "攻擊未命中。");
      }
      spendAttack(attacker); combat.pending = undefined; combat.revision = (combat.revision ?? 0) + 1;
      combat.lastResult = `${lines.join("\n")}\n\n【狀態更新】\n${actorLabel(session, pending.attackerId)} HP ${aState.hpCurrent ?? "—"}/${aState.hpMax ?? "—"}\n${actorLabel(session, pending.targetId)} HP ${target.hpCurrent ?? "—"}/${target.hpMax ?? "—"}${target.hpDying ? "【瀕死】" : target.hpMajorWound ? "【重傷】" : ""}`;
      return { text: combat.lastResult };
    });
  }

  async configureChase(guild: string, scope: string, actor: string, target: string, input: { role: ChaseActor["role"]; mov: number; dex: number; checkValue: number; vehicle: boolean }): Promise<SceneResult> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      ownActor(session, actor, target); const chase = requireChase(session, "preparing");
      if (chase.actors!.some((item) => item.id === target)) throw new Error("本次追逐已做速度檢定，不重骰；要重開請由 KP 結束後重新建立");
      number(input.mov, "MOV"); number(input.dex, "DEX"); number(input.checkValue, "速度檢定值");
      if (!["pursuer", "escape", "observer"].includes(input.role)) throw new Error("追逐角色分類無效");
      const speed = input.role === "observer" ? undefined : runCocCheck(input.checkValue, this.random);
      const adjustment = speed ? speed.level === "大成功" || speed.level === "極難成功" ? 1 : successful(speed) ? 0 : -1 : 0;
      chase.actors!.push({ ...input, id: target, speedRoll: speed?.roll ?? 0, adjustedMov: Math.max(0, input.mov + adjustment), position: 0, ap: 0, apMax: 0, done: false });
      chase.revision = (chase.revision ?? 0) + 1;
      chase.lastResult = speed ? `${actorLabel(session, target)} ${input.vehicle ? "駕駛" : "CON"} 速度檢定：1D100 = ${speed.roll} / ${input.checkValue} → ${speed.level}\n本次 MOV：基礎 ${input.mov} ${adjustment < 0 ? "−" : "+"} 檢定修正 ${Math.abs(adjustment)} = ${Math.max(0, input.mov + adjustment)}` : "已登記為本次追逐旁觀者。";
      return { text: chase.lastResult };
    });
  }

  async setLocations(guild: string, scope: string, actor: string, names: string[], gap = 2): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      kp(session, actor); const chase = requireChase(session, "preparing");
      if (names.length < 3 || names.length > 100 || names.some((name) => !name.trim())) throw new Error("地點需有 3–100 個非空名稱");
      if (gap !== 1 && gap !== 2) throw new Error("初始間距只接受 1 或 2 個地點");
      chase.locations = names.map((name) => name.trim().slice(0, 80)); chase.gap = gap; chase.revision = (chase.revision ?? 0) + 1;
    });
  }

  async addObstacle(guild: string, scope: string, actor: string, obstacle: ChaseObstacle): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      kp(session, actor); const chase = requireChase(session);
      if (!Number.isInteger(obstacle.from) || obstacle.from < 0 || obstacle.from >= chase.locations.length - 1) throw new Error("障礙地點索引不合法");
      if (!obstacle.name.trim() || !obstacle.skill.trim() || !["regular", "hard", "extreme"].includes(obstacle.difficulty)) throw new Error("障礙需要名称、可用技能與難度");
      if (obstacle.damage) validateDamage(obstacle.damage);
      if (chase.obstacles!.some((item) => item.from === obstacle.from)) throw new Error("這段地點已設定障礙");
      chase.obstacles!.push(obstacle); chase.revision = (chase.revision ?? 0) + 1;
    });
  }

  async startChase(guild: string, scope: string, actor: string): Promise<SceneResult> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      kp(session, actor); const chase = requireChase(session, "preparing");
      const actors = chase.actors!.filter((item) => item.role !== "observer");
      if (chase.locations.length < 3 || !actors.some((item) => item.role === "pursuer") || !actors.some((item) => item.role === "escape")) throw new Error("請先設定地點、至少一名追逐者與一名逃離者");
      const pursued = actors.filter((item) => item.role === "escape"), pursuers = actors.filter((item) => item.role === "pursuer");
      if (pursued.every((escape) => pursuers.every((pursuer) => escape.adjustedMov > pursuer.adjustedMov))) {
        chase.active = false;
        chase.lastResult = "逃離者調整後 MOV 高於全部追逐者，追逐直接結束。";
        return { text: chase.lastResult };
      }
      chase.phase = "running"; chase.order = actors.sort((a, b) => b.dex - a.dex).map((item) => item.id);
      const lines: string[] = [];
      for (let i = 0; i < actors.length - 1; i++) {
        if (actors[i]!.dex !== actors[i + 1]!.dex) continue;
        const a = runCocCheck(actors[i]!.dex, this.random), b = runCocCheck(actors[i + 1]!.dex, this.random);
        lines.push(`DEX 對抗：${actorLabel(session, actors[i]!.id)} 1D100=${a.roll} → ${a.level}；${actorLabel(session, actors[i + 1]!.id)} 1D100=${b.roll} → ${b.level}`);
        if (rank(b) > rank(a) || rank(a) === rank(b) && b.roll < a.roll) [chase.order[i], chase.order[i + 1]] = [chase.order[i + 1]!, chase.order[i]!];
        if (a.roll === b.roll) lines.push("DEX 對抗仍平手，暫保留登記順序，KP 可依實際規則重開排序。");
      }
      const minMov = Math.min(...actors.map((item) => item.adjustedMov));
      for (const item of actors) { item.apMax = 1 + item.adjustedMov - minMov; item.ap = item.apMax; item.position = item.role === "escape" ? chase.gap ?? 2 : 0; }
      chase.revision = (chase.revision ?? 0) + 1;
      chase.lastResult = ["追逐開始，普通地點移動消耗 1 AP。", `每輪 AP = 1 + 調整後 MOV − 場上最低 MOV（${minMov}）`, ...lines].join("\n");
      return { text: chase.lastResult };
    });
  }

  async chaseAction(guild: string, scope: string, actor: string, target: string, kind: "move" | "obstacle" | "other" | "done", options: { value?: number; bonusAp?: number; note?: string; cost?: number } = {}): Promise<SceneResult> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      ownActor(session, actor, target); const chase = requireChase(session, "running");
      const participant = chase.actors!.find((item) => item.id === target && item.role !== "observer");
      if (!participant || participant.done) throw new Error("這位角色本輪已完成或不在追逐中");
      const current = chase.order!.find((id) => !chase.actors!.find((item) => item.id === id)!.done);
      if (current !== target) throw new Error("尚未輪到這位角色");
      if (kind === "done") {
        participant.done = true;
        chase.revision = (chase.revision ?? 0) + 1;
        chase.lastResult = `${actorLabel(session, target)}｜本輪行動已完成。`;
        return { text: chase.lastResult };
      }
      const obstacle = chase.obstacles!.find((item) => item.from === participant.position);
      const extra = kind === "obstacle" ? options.bonusAp ?? 0 : 0;
      if (!Number.isInteger(extra) || extra < 0 || extra > 2) throw new Error("獎勵骰只能花 0、1 或 2 AP");
      const cost = kind === "other" ? options.cost ?? 1 : 1 + extra;
      if (!Number.isSafeInteger(cost) || cost < 1 || cost > participant.ap) throw new Error("行動點不足或消耗不合法");
      if (kind !== "other" && participant.position + 1 >= chase.locations.length) throw new Error("已到最後地點，請由 KP 裁定結束或補充場景");
      if (kind === "move" && obstacle) throw new Error("前方有障礙，請使用處理障礙");
      const lines: string[] = [];
      if (kind === "obstacle") {
        if (!obstacle || options.value === undefined) throw new Error("此處沒有障礙或未提供檢定值");
        if (obstacle.damage && resourcePlayer(session, target).hpCurrent === undefined) throw new Error("障礙可能造成傷害，需先提供目前／最大 HP；尚未擲骰");
        const check = percentile(options.value, extra, this.random);
        const threshold = check.result[obstacle.difficulty];
        const success = check.result.roll <= threshold && check.result.level !== "大失敗";
        lines.push(`${obstacle.name}｜${obstacle.skill}：${check.text} / ${options.value}｜門檻 ${threshold} → ${success ? "成功" : "失敗"}`);
        if (!success) {
          if (obstacle.damage) lines.push(damageResult(resourcePlayer(session, target), obstacle.damage, undefined, this.random, usesPulpCombat(session, target)));
          const loss = rollExpression({ expression: "1d3" }, this.random).results[0]!;
          participant.ap = Math.max(0, participant.ap - cost - (loss.value as number));
          lines.push(`額外行動點損失：1D3 → ${loss.compact}`);
        } else participant.ap -= cost;
      } else participant.ap -= cost;
      const apDetail = extra ? `1（處理障礙） + ${extra}（獎勵骰） = ${cost}` : String(cost);
      lines.push(`本次行動花費 AP：${apDetail}`);
      if (kind !== "other") participant.position++;
      if (participant.ap === 0) participant.done = true;
      chase.revision = (chase.revision ?? 0) + 1;
      lines.push(`${actorLabel(session, target)}：${chase.locations[participant.position]}｜AP ${participant.ap}/${participant.apMax}${options.note ? `｜${options.note.slice(0, 200)}` : ""}`);
      chase.lastResult = lines.join("\n");
      return { text: chase.lastResult };
    });
  }

  async prepareMonster(guild: string, scope: string, actor: string, input: Reinforcement, nextRound = false): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      kp(session, actor);
      const combat = requireCombat(session, nextRound ? "running" : "preparing");
      if (combat.pending) throw new Error("請先完成待回應攻防");
      if (!input.name.trim() || input.name.length > 100) throw new Error("怪物名稱不合法");
      number(input.hpCurrent, "目前 HP");
      number(input.hpMax, "最大 HP", 1);
      number(input.dex, "DEX");
      if (input.build !== undefined) number(input.build, "體格", -100);
      if (input.attacks !== undefined) number(input.attacks, "每輪攻擊次數", 1);
      if (input.weapon) {
        if (!input.weapon.name.trim()) throw new Error("請填攻擊名稱");
        number(input.weapon.skillValue, "攻擊技能值");
        validateDamage(input.weapon.damage);
        if (/DB/iu.test(input.weapon.damage)) throw new Error("怪物的傷害請填完整骰式，例如 1D6+1D4");
      }
      if (nextRound) (combat.reinforcements ??= []).push(input);
      else addCombatMonster(session, combat, input);
      combat.revision = (combat.revision ?? 0) + 1;
    });
  }

  async removeCombatMonster(guild: string, scope: string, actor: string, target: string, nextRound: boolean, revision: number): Promise<string> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      kp(session, actor);
      const combat = requireCombat(session, nextRound ? "running" : "preparing");
      if ((combat.revision ?? 0) !== revision) throw new Error("怪物名單已更新，請使用最新面板");
      if (combat.pending) throw new Error("請先完成待回應攻防");
      let name: string;
      if (nextRound) {
        const index = /^\d+$/u.test(target) ? Number(target) : -1;
        const monster = combat.reinforcements?.[index];
        if (!monster) throw new Error("找不到這隻待加入的怪物");
        name = monster.name;
        combat.reinforcements!.splice(index, 1);
      } else {
        const npc = session.npcs?.find((item) => item.id === target);
        if (!npc) throw new Error("請選擇已入列的怪物或 NPC");
        const participant = findCombat(combat, target);
        name = npc.name;
        combat.actors = combat.actors!.filter((item) => item.id !== target);
        if (participant.addedForCombat && !session.chase?.actors?.some((item) => item.id === target)) {
          session.npcs = session.npcs!.filter((item) => item.id !== target);
        }
      }
      combat.revision = (combat.revision ?? 0) + 1;
      return name;
    });
  }

  async queueReinforcement(guild: string, scope: string, actor: string, input: Reinforcement): Promise<void> {
    await this.prepareMonster(guild, scope, actor, input, true);
  }

  async nextRound(guild: string, scope: string, actor: string, kind: "combat" | "chase", discardReinforcements = false): Promise<SceneResult> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      kp(session, actor);
      if (kind === "combat") requireCombat(session, "running"); else requireChase(session, "running");
      if (session.combat?.pending) throw new Error("請先完成待回應攻防");
      const round = Math.max(session.combat?.phase === "running" ? session.combat.round : 0, session.chase?.phase === "running" ? session.chase.round : 0) + 1;
      const arrivals: string[] = [];
      const combat = session.combat;
      if (combat?.phase === "running") {
        // 推進追逐時也會推進並行的戰鬥，但只有 KP 確認戰鬥選項才會帶入候補。
        if (kind === "combat") {
          for (const monster of discardReinforcements ? [] : combat.reinforcements ?? []) {
            addCombatMonster(session, combat, monster);
            arrivals.push(monster.name);
          }
          combat.reinforcements = undefined;
        }
        combat.round = round;
        resetCombat(combat);
        combat.revision = (combat.revision ?? 0) + 1;
      }
      if (session.chase?.phase === "running") { session.chase.round = round; for (const item of session.chase.actors ?? []) { item.ap = item.apMax; item.done = false; } session.chase.revision = (session.chase.revision ?? 0) + 1; }
      const publicLines: string[] = arrivals.map((name) => `怪物加入第 ${round} 輪：${name.replace(/[@`*_~|>\r\n]/gu, " ")}`), privateLines: string[] = [];
      for (const player of session.players) {
        if (player.insanityRoundsRemaining !== undefined) player.insanityRoundsRemaining = Math.max(0, player.insanityRoundsRemaining - 1);
        if (session.combat?.phase !== "running") continue;
        for (const buff of player.buffs ?? []) {
          if (round % buff.everyRounds !== 0) continue;
          const rolled = rollExpression({ expression: buff.expression }, this.random).results[0]!;
          const detail = `<@${player.userId}>｜${buff.note || "未命名效果"}：${rolled.compact}`;
          if (!buff.resource) { (buff.hidden ? privateLines : publicLines).push(`${detail}｜本輪觸發`); continue; }
          try {
            const changed = resourceDelta(player, buff.resource, rolled.value as number, usesPulpCombat(session, player.userId));
            if (buff.hidden) { privateLines.push(`${detail}\n${changed}`); if (!/未知|未改變/u.test(changed)) publicLines.push(`<@${player.userId}>\n${changed}`); }
            else publicLines.push(`${detail}\n${changed}`);
          } catch (error) { (buff.hidden ? privateLines : publicLines).push(`${buff.hidden ? detail : `<@${player.userId}>`}｜未套用：${error instanceof Error ? error.message : "資料不足"}`); }
        }
      }
      if (publicLines.length && session.combat?.phase === "running") session.combat.lastResult = publicLines.join("\n");
      publicLines.push(`第 ${round} 輪開始。`, "【全員狀態】", ...session.players.map((player) => `<@${player.userId}> HP ${player.hpCurrent ?? "—"}/${player.hpMax ?? "—"}｜MP ${player.mpCurrent ?? "—"}/${player.mpMax ?? "—"}｜SAN ${player.sanCurrent ?? "—"}｜Luck ${player.luckCurrent ?? "—"}${player.hpDying ? "【瀕死：需 CON】" : ""}`));
      const text = publicLines.join("\n");
      if (session.chase?.phase === "running" && kind === "chase") session.chase.lastResult = text;
      return { text, privateText: privateLines.length ? privateLines.join("\n") : undefined };
    });
  }

  async end(guild: string, scope: string, actor: string, kind: "combat" | "chase"): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session, data) => {
      kp(session, actor);
      if (kind === "combat") {
        if (session.combatOnly) data.sessions.splice(data.sessions.indexOf(session), 1);
        else session.combat = undefined;
      } else session.chase = undefined;
    });
  }

  async addNpc(guild: string, scope: string, actor: string, input: { name: string; hpCurrent?: number; hpMax?: number; dex?: number; mov?: number; build?: number; attacks?: number; note?: string }): Promise<string> {
    return this.trpg.mutateSession(guild, scope, (session) => {
      kp(session, actor);
      if (session.combat?.phase === "running" || session.chase?.phase === "running") throw new Error("請在場景準備階段建立 NPC");
      if (!input.name.trim() || input.name.length > 100) throw new Error("NPC 名稱不合法");
      for (const key of ["hpCurrent", "hpMax", "dex", "mov", "attacks"] as const) if (input[key] !== undefined) number(input[key]!, key);
      if (input.hpMax !== undefined && input.hpMax < 1 || input.attacks !== undefined && input.attacks < 1) throw new Error("HP／攻擊次數不合法");
      if (input.build !== undefined) number(input.build, "Build", -100);
      const id = `npc-${randomUUID()}`;
      (session.npcs ??= []).push({ ...input, id, buildValue: input.build });
      if (session.combat?.phase === "preparing") { session.combat.actors!.push(combatActor(id, input.dex, input.attacks)); session.combat.revision = (session.combat.revision ?? 0) + 1; }
      return id;
    });
  }

  async surprise(guild: string, scope: string, actor: string, target: string, enabled: boolean): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => { kp(session, actor); const combat = requireCombat(session); findCombat(combat, target).surprise = enabled; combat.revision = (combat.revision ?? 0) + 1; });
  }

  async updateNpc(guild: string, scope: string, actor: string, target: string, input: { hpCurrent?: number; hpMax?: number; dex?: number; mov?: number; build?: number; attacks?: number; damageBonus?: string; note?: string }): Promise<void> {
    await this.trpg.mutateSession(guild, scope, (session) => {
      kp(session, actor); const npc = session.npcs?.find((item) => item.id === target); if (!npc) throw new Error("找不到本次 NPC");
      if (input.hpCurrent !== undefined || input.hpMax !== undefined) {
        if (npc.hpCurrent !== undefined || npc.hpMax !== undefined) throw new Error("已知 NPC HP 不用初始化重設；戰鬥傷害會直接更新");
        if (input.hpCurrent === undefined || input.hpMax === undefined || input.hpMax < 1) throw new Error("首次 HP 需同時填目前/最大");
        number(input.hpCurrent, "HP"); number(input.hpMax, "HP 最大值"); npc.hpCurrent = input.hpCurrent; npc.hpMax = input.hpMax;
      }
      if (input.damageBonus !== undefined && !/^[+-]?(?:\d+|\d*d\d+)$/iu.test(input.damageBonus)) throw new Error("DB 格式不合法");
      if (input.build !== undefined) { number(input.build, "Build", -100); npc.buildValue = input.build; }
      for (const key of ["dex", "mov", "attacks"] as const) if (input[key] !== undefined) {
        number(input[key]!, key); if (key === "attacks" && input[key]! < 1) throw new Error("攻擊次數須至少 1");
        if (session.combat?.phase === "running" && (key === "dex" || key === "attacks")) throw new Error("戰鬥已開始，DEX 與攻擊次數不可重設");
      }
      for (const [key, value] of Object.entries(input)) if (value !== undefined) (npc as Record<string, unknown>)[key] = value;
      const participant = session.combat?.actors?.find((item) => item.id === target);
      if (participant && session.combat?.phase === "preparing") { if (input.dex !== undefined) participant.dex = input.dex; if (input.attacks !== undefined) participant.attacks = input.attacks; participant.ready = false; }
      if (session.combat) session.combat.revision = (session.combat.revision ?? 0) + 1;
    });
  }
}

export function percentile(value: number, bonus: number, random: RandomSource): { result: CocCheckResult; text: string } {
  number(value, "檢定值");
  if (!bonus) { const result = runCocCheck(value, random); return { result, text: `1D100 = ${result.roll}` }; }
  const units = random.integer(0, 9), tens = Array.from({ length: 1 + Math.abs(bonus) }, () => random.integer(0, 9));
  const values = tens.map((digit) => digit === 0 && units === 0 ? 100 : digit * 10 + units);
  const roll = bonus > 0 ? Math.min(...values) : Math.max(...values);
  return { result: classifyCocCheck(value, roll), text: `個位[${units}]｜十位[${tens.join(",")}]｜${bonus > 0 ? "獎勵" : "懲罰"} ${Math.abs(bonus)} 骰｜候選[${values.join(",")}] = ${roll}` };
}

export function resourceDelta(player: CocPlayerState, resource: "HP" | "MP" | "SAN" | "Luck", delta: number, pulp = false): string {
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

export function actorLabel(session: TrpgSession, id: string): string { return session.playerUserIds.includes(id) ? `<@${id}>` : session.npcs?.find((item) => item.id === id)?.name ?? id; }
export function resourcePlayer(session: TrpgSession, id: string): CocPlayerState {
  const player = session.players.find((item) => item.userId === id); if (player) return player;
  const npc = session.npcs?.find((item) => item.id === id);
  if (!npc) throw new Error("角色不在目前場景");
  // NPC 的 HP 旗標沿用玩家資源規則，但不建立完整角色卡。
  return npc as unknown as CocPlayerState;
}
export function currentCombat(combat: CombatState): CombatActor { const current = combat.order?.map((id) => findCombat(combat, id)).find((item) => !item.done); if (!current) throw new Error("本輪全員已完成，請 KP 推進下一回合"); return current; }
function addCombatMonster(session: TrpgSession, combat: CombatState, { weapon, ...monster }: Reinforcement): void {
  const id = `npc-${randomUUID()}`;
  (session.npcs ??= []).push({ ...monster, id, buildValue: monster.build });
  const participant = combatActor(id, monster.dex, monster.attacks);
  participant.ready = true;
  participant.addedForCombat = true;
  if (weapon) {
    const weaponId = randomUUID();
    participant.tieSkill = weapon.skillValue;
    participant.weapons.push({ ...weapon, id: weaponId, type: "melee", skillName: "格鬥", prepared: false, shots: 0 });
    participant.slots[0] = weaponId;
  }
  combat.actors!.push(participant);
}

export function isCombatActorReady(session: TrpgSession, participant: CombatActor): boolean {
  return participant.ready && (!session.playerUserIds.includes(participant.id) || participant.hpConfirmed === true);
}

function combatActor(id: string, dex?: number, attacks = 1): CombatActor { return { id, dex, ready: false, done: false, slots: [null, null, null], weapons: [], attacks: Math.max(1, attacks), remaining: Math.max(1, attacks) }; }
function findCombat(combat: CombatState, id: string): CombatActor { const found = combat.actors?.find((item) => item.id === id); if (!found) throw new Error("角色不在目前戰鬥"); return found; }
function slotWeapon(actor: CombatActor, slot: number): QuickWeapon { const weapon = actor.weapons.find((item) => item.id === actor.slots[slot]); if (!weapon) throw new Error("此快捷欄是無，請設定武器；未登記武器仍可用其他骰子指令"); return weapon; }
function effectiveDex(actor: CombatActor): number { return (actor.dex ?? 0) + (actor.boosted || actor.slots.some((id) => actor.weapons.some((weapon) => weapon.id === id && weapon.type === "firearm" && weapon.prepared)) ? 50 : 0); }
function resetCombat(combat: CombatState): void { combat.selectedTarget = undefined; for (const actor of combat.actors ?? []) { actor.done = false; actor.remaining = actor.attacks; } combat.order = [...combat.actors ?? []].sort((a, b) => effectiveDex(b) - effectiveDex(a) || (b.tieSkill ?? 0) - (a.tieSkill ?? 0)).map((actor) => actor.id); }
function spendAttack(actor: CombatActor): void { actor.remaining = Math.max(0, actor.remaining - 1); if (!actor.remaining) actor.done = true; }
function kp(session: TrpgSession, actor: string): void { if (session.kpUserId !== actor) throw new Error("只有目前團務 KP 可以操作"); }
function ownActor(session: TrpgSession, actor: string, target: string): void { if (session.playerUserIds.includes(target)) { if (actor !== target) throw new Error("只能操作自己的準備／行動"); } else { kp(session, actor); if (!session.npcs?.some((item) => item.id === target)) throw new Error("找不到這名 NPC"); } }
function requireCombat(session: TrpgSession, phase?: CombatState["phase"]): CombatState { if (!session.combat?.active || phase && session.combat.phase !== phase) throw new Error("目前不是可操作的戰鬥階段"); return session.combat; }
function requireChase(session: TrpgSession, phase?: ChaseState["phase"]): ChaseState { if (!session.chase?.active || phase && session.chase.phase !== phase) throw new Error("目前不是可操作的追逐階段"); session.chase.actors ??= []; session.chase.obstacles ??= []; return session.chase; }
function number(value: number, label: string, minimum = 0): number { if (!Number.isSafeInteger(value) || value < minimum || value > 999) throw new Error(`${label} 數值不合法`); return value; }
function validateDamage(expression: string): void {
  const substituted = expression.replace(/(?:半\s*)?DB/giu, "0");
  if (substituted.includes("/")) throw new Error("請依距離選定單一傷害骰式，不把範圍傷害表當除法");
  if (!/^[\ddD\s()+*\-]+$/u.test(substituted)) throw new Error("傷害只接受有限骰式、常數、四則運算與 DB");
  parseDiceExpression(substituted);
}
function damageResult(target: CocPlayerState, expression: string, db: string | undefined, random: RandomSource, pulp: boolean): string {
  const usesDb = /DB/iu.test(expression);
  if (usesDb && db === undefined) throw new Error("DB 未知，尚未套用傷害");
  const halfDb = /半\s*DB/iu.test(expression) ? rollExpression({ expression: db!, display: "verbose" }, random).results[0] : undefined;
  const half = halfDb ? Math.trunc(Number(halfDb.value) / 2) : 0;
  const resolved = expression.replace(/(?:半\s*)?DB/giu, (token) => `(${token.startsWith("半") ? half : db ?? "0"})`);
  const rolled = rollExpression({ expression: resolved, display: "verbose" }, random).results[0]!;
  if (typeof rolled.value !== "number" || !Number.isSafeInteger(rolled.value)) throw new Error("傷害必須產生整數");
  const breakdown = halfDb ? `半 DB：${halfDb.compact} ÷ 2 → ${half}\n` : "";
  const origin = usesDb ? `傷害來源：\`${expression}\`｜角色傷害加值（DB） \`${db}\`\n` : "";
  return `${origin}${breakdown}傷害：\`${resolved}\` → ${rolled.compact}\n${rolled.value > 0 ? applyHpDamage(target, rolled.value, pulp) : "傷害不大於 0，不變更 HP。"}`;
}
