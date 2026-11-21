import { rollExpression, type RollRequest } from "../engine.ts";
import { DiceEvaluationError, DiceSyntaxError } from "../errors.ts";
import { parseDiceExpression } from "../parser.ts";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";
import { DEFAULT_LIMITS } from "../types.ts";

// Whole-message match only: no scanning prose, history, or code blocks for dice.
export function parseTextRoll(content: string): RollRequest | undefined {
  const line = content.trim();
  if (!line || /[\r\n\u2028\u2029]/u.test(line)) return undefined;
  const separator = line.indexOf("#");
  const expression = (separator < 0 ? line : line.slice(0, separator)).trim();
  const comment = separator < 0 ? undefined : line.slice(separator + 1).trim() || undefined;
  if (isDiceExpression(expression)) return { expression, times: 1, comment };

  const repeated = /^(\d+)[ \t]+(.+)$/u.exec(expression);
  if (!repeated) return undefined;
  const times = Number(repeated[1]);
  const dice = repeated[2]!;
  if (!Number.isSafeInteger(times) || times < 1 || times > DEFAULT_LIMITS.maxTimes || !isDiceExpression(dice)) return undefined;
  return { expression: dice, times, comment };
}

function isDiceExpression(expression: string): boolean {
  if (expression.length > DEFAULT_LIMITS.maxExpressionLength
    || !/^[0-9dDkKhHlLrR!+*/()<>= \t-]+$/u.test(expression)
    || !/[dD][ \t]*\d/u.test(expression)) return false;
  try {
    parseDiceExpression(expression);
    return true;
  } catch (error) {
    if (error instanceof DiceSyntaxError) return false;
    throw error;
  }
}

// A batch-wide emergency budget also covers repeats and exploding/rerolled dice.
// The existing slash-command limits are unchanged.
const TEXT_ROLL_RNG_BUDGET = 100_000;

export function rollTextDice(request: RollRequest, random: RandomSource = new CryptoRandomSource()): string {
  let remaining = TEXT_ROLL_RNG_BUDGET;
  return rollExpression(request, {
    integer(minimum, maximum) {
      if (remaining-- <= 0) throw new DiceEvaluationError("這次擲骰超過安全運算量，請拆成幾次。");
      return random.integer(minimum, maximum);
    },
  }).text;
}

/** Keep the original expression visible without letting its operators trigger Markdown formatting. */
export function formatTextRollReply(userId: string, original: string, result: string): string {
  const mention = /^\d{17,20}$/u.test(userId) ? `<@${userId}>\n` : "";
  const expression = original.trim().replace(/([\\`*_{}[\]()~|>])/gu, "\\$1");
  return `${mention}${expression}：\n${result}`;
}
