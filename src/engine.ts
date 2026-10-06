import { evaluateAst } from "./evaluator.ts";
import { DiceEvaluationError } from "./errors.ts";
import { parseDiceExpression } from "./parser.ts";
import { CryptoRandomSource, type RandomSource } from "./rng.ts";
import { DEFAULT_LIMITS, type EvaluationResult, type Limits } from "./types.ts";

export type RollRequest = {
  expression: string;
  times?: number;
  display?: "compact" | "verbose";
  comment?: string;
};

export type RollBatch = {
  expression: string;
  results: EvaluationResult[];
  text: string;
};

export function rollExpression(
  request: RollRequest,
  random: RandomSource = new CryptoRandomSource(),
  limits: Limits = DEFAULT_LIMITS,
): RollBatch {
  const times = request.times ?? 1;
  if (!Number.isSafeInteger(times) || times < 1 || times > limits.maxTimes) {
    throw new DiceEvaluationError(`執行次數必須介於 1 與 ${limits.maxTimes}`);
  }
  const ast = parseDiceExpression(request.expression, limits);
  const results = Array.from({ length: times }, () => evaluateAst(ast, random, limits));
  const lines: string[] = [];
  if (request.comment?.trim()) lines.push(`**${escapeDiscordMarkdown(request.comment.trim())}**`, "");
  results.forEach((result, index) => {
    lines.push(`${index + 1}# ${result.compact}`);
    if (request.display === "verbose" && result.verbose.length > 0) {
      lines.push("", ...result.verbose);
    } else {
      if (result.stats.rerolls > 0) lines.push(`重骰 ${result.stats.rerolls} 次`);
      if (result.stats.explosions > 0) lines.push(`爆骰 ${result.stats.explosions} 次`);
    }
    if (index < results.length - 1) lines.push("");
  });
  return { expression: request.expression, results, text: lines.join("\n") };
}

export function splitDiscordMessage(text: string, maximum = 1_900): string[] {
  if (text.length <= maximum) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maximum) {
    let splitAt = remaining.lastIndexOf("\n", maximum);
    if (splitAt < maximum / 2) splitAt = maximum;
    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).replace(/^\n/u, "");
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

function escapeDiscordMarkdown(value: string): string {
  return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1");
}
