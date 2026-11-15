import { DiceEvaluationError, DiceSyntaxError } from "../errors.ts";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";
import { dx3Calculation, dx3Request as prepareDx3, formatDx3Expression as formatExpression, parseDx3Expression as parseExpression, rollDx3 } from "./check-rules.js";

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

export function dx3Request(input: Partial<Dx3CheckRequest> = {}): Dx3CheckRequest {
  try { return prepareDx3(input); }
  catch (error) { throw new DiceSyntaxError((error as Error).message); }
}

export function parseDx3Expression(source: string): Dx3CheckRequest {
  try { return parseExpression(source); }
  catch (error) { throw new DiceSyntaxError((error as Error).message); }
}

export function formatDx3Expression(request: Dx3CheckRequest): string {
  return formatExpression(request);
}

export function runDx3Check(source: Dx3CheckRequest, random: RandomSource = new CryptoRandomSource()): Dx3CheckResult {
  const request = dx3Request(source);
  try { return rollDx3(request, () => random.integer(1, 10)); }
  catch (error) { throw new DiceEvaluationError((error as Error).message); }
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
    lines.push(`達成值：${dx3Calculation(result)}`);
    if (request.target !== undefined) lines.push(`目標值：${request.target}｜**${result.success ? "成功" : "失敗"}**`);
  }
  return lines.join("\n");
}

function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1");
}
