import { DiceEvaluationError, DiceSyntaxError } from "../errors.ts";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";

export type Dx3CheckRequest = {
  dice: number;
  critical: number;
  modifier: number;
  target?: number;
};

export type Dx3CheckRound = {
  values: number[];
  criticals: number;
  value: number;
};

export type Dx3CheckResult = {
  request: Dx3CheckRequest;
  rounds: Dx3CheckRound[];
  achieved: number;
  fumble: boolean;
  success?: boolean;
};

const MAX_DICE = 10_000;
const MAX_ROUNDS = 100;
const MAX_DRAWS = 100_000;

export function dx3Request(input: Partial<Dx3CheckRequest> = {}): Dx3CheckRequest {
  const request = {
    dice: input.dice ?? 1,
    critical: input.critical ?? 10,
    modifier: input.modifier ?? 0,
    ...(input.target === undefined ? {} : { target: input.target }),
  };
  if (!Number.isSafeInteger(request.dice) || request.dice < 1 || request.dice > MAX_DICE) {
    throw new DiceSyntaxError(`骰數必須是 1 到 ${MAX_DICE} 的整數`);
  }
  if (!Number.isSafeInteger(request.critical) || request.critical < 2 || request.critical > 10) {
    throw new DiceSyntaxError("Critical 值必須是 2 到 10 的整數");
  }
  if (!Number.isSafeInteger(request.modifier)) throw new DiceSyntaxError("修正值必須是安全整數");
  if (request.target !== undefined && !Number.isSafeInteger(request.target)) throw new DiceSyntaxError("目標值必須是安全整數");
  return request;
}

export function parseDx3Expression(source: string): Dx3CheckRequest {
  const expression = source.normalize("NFKC").replace(/[ \t]/gu, "").toUpperCase();
  if (!expression) throw new DiceSyntaxError("DX3 判定式不可為空");
  if (expression.length > 100) throw new DiceSyntaxError("DX3 判定式過長");

  const od = /^(\d+)DX((?:[+-]\d+)*)@(\d+)(?:>=([+-]?\d+))?$/u.exec(expression);
  const alternate = /^(\d+)DX(?:(\d+))?((?:[+-]\d+)*)(?:>=([+-]?\d+))?$/u.exec(expression);
  const match = od ?? alternate;
  if (!match) throw new DiceSyntaxError("DX3 判定式格式錯誤；請使用 10DX+5@8>=20 或 10DX8+5>=20");
  return dx3Request({
    dice: integer(match[1]!, "骰數"),
    critical: integer(od ? match[3]! : (match[2] || "10"), "Critical 值"),
    modifier: sumModifiers(od ? match[2]! : match[3]!),
    ...(match[4] === undefined ? {} : { target: integer(match[4], "目標值", true) }),
  });
}

export function formatDx3Expression(request: Dx3CheckRequest): string {
  const modifier = request.modifier === 0 ? "" : request.modifier > 0 ? `+${request.modifier}` : String(request.modifier);
  return `${request.dice}DX${modifier}@${request.critical}${request.target === undefined ? "" : `>=${request.target}`}`;
}

export function runDx3Check(
  source: Dx3CheckRequest,
  random: RandomSource = new CryptoRandomSource(),
): Dx3CheckResult {
  const request = dx3Request(source);
  let dice = request.dice;
  let draws = 0;
  const rounds: Dx3CheckRound[] = [];

  for (let round = 0; dice > 0; round += 1) {
    if (round >= MAX_ROUNDS) throw new DiceEvaluationError("DX3 Critical 次數超過安全上限");
    if (draws + dice > MAX_DRAWS) throw new DiceEvaluationError("這次 DX3 判定超過安全運算量，請減少骰數");
    const values = Array.from({ length: dice }, () => random.integer(1, 10)).sort((left, right) => left - right);
    draws += dice;
    const criticals = values.filter((value) => value >= request.critical).length;
    rounds.push({ values, criticals, value: criticals > 0 ? 10 : Math.max(...values) });
    dice = criticals;
  }

  const fumble = rounds[0]!.values.every((value) => value === 1);
  const achieved = fumble ? 0 : rounds.reduce((total, round) => total + round.value, request.modifier);
  const success = request.target === undefined ? undefined : !fumble && achieved >= request.target;
  return { request, rounds, achieved, fumble, success };
}

export function formatDx3Result(result: Dx3CheckResult, note?: string): string {
  const { request } = result;
  const lines = [
    `**【DX3 判定${note?.trim() ? `｜${escapeMarkdown(note.trim().slice(0, 100))}` : ""}】**`,
    `骰式：${escapeMarkdown(formatDx3Expression(request))}`,
    ...result.rounds.map((round, index) => {
      const critical = round.criticals ? `｜Critical × ${round.criticals}` : "";
      return `第 ${index + 1} 輪：${round.values.join("、")} → ${round.value}${critical}`;
    }),
  ];
  if (result.fumble) lines.push("達成值：0｜Fumble（自動失敗；不套用修正）");
  else {
    let calculation = result.rounds.map((round) => String(round.value)).join(" + ");
    if (request.modifier > 0) calculation += ` + ${request.modifier}`;
    else if (request.modifier < 0) calculation += ` − ${Math.abs(request.modifier)}`;
    lines.push(`達成值：${calculation} = ${result.achieved}`);
    if (request.target !== undefined) lines.push(`目標值：${request.target}｜**${result.success ? "成功" : "失敗"}**`);
  }
  return lines.join("\n");
}

function sumModifiers(source: string): number {
  if (!source) return 0;
  const parts = source.match(/[+-]\d+/gu);
  if (!parts || parts.join("") !== source) throw new DiceSyntaxError("修正值格式錯誤");
  const total = parts.reduce((sum, part) => sum + integer(part, "修正值", true), 0);
  if (!Number.isSafeInteger(total)) throw new DiceSyntaxError("修正值超出安全整數範圍");
  return total;
}

function integer(source: string, label: string, signed = false): number {
  if (!(signed ? /^[+-]?\d+$/u : /^\d+$/u).test(source)) throw new DiceSyntaxError(`${label}必須是整數`);
  const value = Number(source);
  if (!Number.isSafeInteger(value)) throw new DiceSyntaxError(`${label}超出安全整數範圍`);
  return value;
}

function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1");
}
