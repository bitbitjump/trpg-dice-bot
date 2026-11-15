import { DiceEvaluationError, DiceSyntaxError } from "../errors.ts";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";
import {
  dndCheckCalculation,
  dndCheckRequest as prepareCheck,
  dndDamageRequest as prepareDamage,
  dndDeathRequest as prepareDeath,
  nextDndMode,
  rollDndCheck as rollCheck,
  rollDndDamage as rollDamage,
  rollDndDeath as rollDeath,
} from "./check-rules.js";

export type DndVersion = "2024" | "2014";
export type DndMode = "normal" | "advantage" | "disadvantage";
export type DndCheckKind = "check" | "save" | "attack" | "initiative";
export type DndCheckRequest = { kind: DndCheckKind; mode: DndMode; version: DndVersion; ability: number; proficiency: number; other: number; dc?: number };
export type DndDamageRequest = { dice: string; count: number; sides: number; critical: boolean; ability: number; magic: number; other: number; version: DndVersion };
export type DndDeathRequest = { successes: number; failures: number; mode: DndMode; version: DndVersion };

export function dndCheckRequest(input: Partial<DndCheckRequest> = {}): DndCheckRequest {
  try { return prepareCheck(input) as DndCheckRequest; }
  catch (error) { throw new DiceSyntaxError((error as Error).message); }
}

export function runDndCheck(source: DndCheckRequest, random: RandomSource = new CryptoRandomSource()) {
  try { return rollCheck(source, () => random.integer(1, 20)); }
  catch (error) { throw new DiceEvaluationError((error as Error).message); }
}

export function formatDndCheckResult(result: ReturnType<typeof runDndCheck>, note?: string): string {
  const { request } = result;
  const rolls = result.values.map((value: number, index: number) => index === result.selectedIndex ? `**${value}**` : String(value)).join("、");
  const lines = [
    `**【D&D ${versionLabel(request.version)}｜${kindLabel(request.kind)}${note ? `｜${safe(note)}` : ""}】**`,
    `D20：${rolls}${request.mode === "normal" ? "" : `｜${modeLabel(request.mode)}取 ${result.selected}`}`,
    `屬性修正：${signed(request.ability)}`,
    `熟練加值：${signed(request.proficiency)}`,
    `其他修正：${signed(request.other)}`,
    `總值：${dndCheckCalculation(result)}`,
  ];
  if (result.automatic === "critical") lines.push("自然 20：攻擊自動命中，且是重擊。");
  else if (result.automatic === "miss") lines.push("自然 1：攻擊自動失手。");
  if (request.dc !== undefined) lines.push(`${request.kind === "attack" ? "AC" : "DC"}：${request.dc}｜**${result.success ? "成功" : "失敗"}**`);
  return lines.join("\n");
}

export function dndDamageRequest(input: Partial<DndDamageRequest> = {}): DndDamageRequest {
  try { return prepareDamage(input) as DndDamageRequest; }
  catch (error) { throw new DiceSyntaxError((error as Error).message); }
}

export function runDndDamage(source: DndDamageRequest, random: RandomSource = new CryptoRandomSource()) {
  try { return rollDamage(source, (sides: number) => random.integer(1, sides)); }
  catch (error) { throw new DiceEvaluationError((error as Error).message); }
}

export function formatDndDamageResult(result: ReturnType<typeof runDndDamage>, note?: string): string {
  const { request } = result;
  const parts = [String(result.diceTotal)];
  for (const value of [request.ability, request.magic, request.other]) {
    if (value > 0) parts.push(`+ ${value}`);
    if (value < 0) parts.push(`− ${Math.abs(value)}`);
  }
  return [
    `**【D&D ${versionLabel(request.version)}｜傷害${note ? `｜${safe(note)}` : ""}】**`,
    `傷害骰：${request.dice}${request.critical ? `｜重擊改擲 ${request.count * 2}d${request.sides}` : ""}`,
    `每顆骰：${result.values.join("、")} → ${result.diceTotal}`,
    `屬性修正：${signed(request.ability)}`,
    `魔法加值：${signed(request.magic)}`,
    `其他修正：${signed(request.other)}`,
    `總傷害：${parts.join(" ")} = ${result.rawTotal}${result.rawTotal < 0 ? " → 最低 0" : ""} = **${result.total}**`,
  ].join("\n");
}

export function dndDeathRequest(input: Partial<DndDeathRequest> = {}): DndDeathRequest {
  try { return prepareDeath(input) as DndDeathRequest; }
  catch (error) { throw new DiceSyntaxError((error as Error).message); }
}

export function runDndDeath(source: DndDeathRequest, random: RandomSource = new CryptoRandomSource()) {
  try { return rollDeath(source, () => random.integer(1, 20)); }
  catch (error) { throw new DiceEvaluationError((error as Error).message); }
}

export { nextDndMode };

export function kindLabel(kind: DndCheckKind): string {
  return ({ check: "能力／技能檢定", save: "豁免檢定", attack: "攻擊檢定", initiative: "先攻" })[kind];
}
export function modeLabel(mode: DndMode): string { return ({ normal: "普通", advantage: "優勢", disadvantage: "劣勢" })[mode]; }
export function versionLabel(version: DndVersion): string { return version === "2024" ? "2024" : "2014"; }
function signed(value: number): string { return value > 0 ? `+${value}` : String(value); }
function safe(value: string): string { return value.trim().slice(0, 100).replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠"); }
