import { DiceEvaluationError } from "./errors.ts";
import { CryptoRandomSource, type RandomSource } from "./rng.ts";
import {
  DEFAULT_LIMITS,
  type AstNode,
  type ComparisonOperator,
  type Condition,
  type DieTrace,
  type EvaluationResult,
  type EvaluationStats,
  type Limits,
  type ValueTrace,
} from "./types.ts";

type InternalResult = {
  value: number | boolean;
  kind: "number" | "boolean";
  render: string;
  verbose: string[];
};

type EvaluationContext = {
  random: RandomSource;
  limits: Limits;
  stats: EvaluationStats;
};

export function evaluateAst(
  ast: AstNode,
  random: RandomSource = new CryptoRandomSource(),
  limits: Limits = DEFAULT_LIMITS,
): EvaluationResult {
  const context: EvaluationContext = {
    random,
    limits,
    stats: { rngCalls: 0, rerolls: 0, explosions: 0 },
  };
  const result = evaluateNode(ast, context);
  const finalValue = result.kind === "boolean" ? (result.value ? "成功" : "失敗") : formatNumber(result.value as number);
  const needsFinal = ast.type !== "dice" && ast.type !== "literal";
  return {
    value: result.value,
    kind: result.kind,
    compact: needsFinal ? `${result.render} = ${finalValue}` : result.render,
    verbose: result.verbose,
    stats: { ...context.stats },
  };
}

function evaluateNode(node: AstNode, context: EvaluationContext): InternalResult {
  switch (node.type) {
    case "literal":
      return { value: node.value, kind: "number", render: formatNumber(node.value), verbose: [] };

    case "unary": {
      const operand = evaluateNode(node.operand, context);
      const value = requireNumber(operand);
      const evaluated = node.operator === "-" ? -value : value;
      return {
        value: evaluated,
        kind: "number",
        render: `${node.operator}${operand.render}`,
        verbose: operand.verbose,
      };
    }

    case "group": {
      const inner = evaluateNode(node.expression, context);
      return { ...inner, render: `(${inner.render})` };
    }

    case "binary": {
      const left = evaluateNode(node.left, context);
      const right = evaluateNode(node.right, context);
      const leftValue = requireNumber(left);
      const rightValue = requireNumber(right);
      let value: number;
      switch (node.operator) {
        case "+": value = leftValue + rightValue; break;
        case "-": value = leftValue - rightValue; break;
        case "*": value = leftValue * rightValue; break;
        case "/":
          if (rightValue === 0) throw new DiceEvaluationError("不能除以零");
          value = leftValue / rightValue;
          break;
      }
      if (!Number.isFinite(value)) throw new DiceEvaluationError("運算結果超出可處理範圍");
      return {
        value,
        kind: "number",
        render: `${left.render}${node.operator}${right.render}`,
        verbose: [...left.verbose, ...right.verbose],
      };
    }

    case "comparison": {
      const left = evaluateNode(node.left, context);
      const right = evaluateNode(node.right, context);
      const value = compare(requireNumber(left), node.operator, requireNumber(right));
      return {
        value,
        kind: "boolean",
        render: `${left.render}${node.operator}${right.render}`,
        verbose: [...left.verbose, ...right.verbose],
      };
    }

    case "dice":
      return evaluateDice(node, context);
  }
}

function evaluateDice(node: Extract<AstNode, { type: "dice" }>, context: EvaluationContext): InternalResult {
  const traces: DieTrace[] = [];

  for (let dieIndex = 0; dieIndex < node.count; dieIndex += 1) {
    const original = roll(node.sides, context);
    const rerolls: number[] = [];
    let final = original;

    if (node.reroll && matches(final, node.reroll.condition)) {
      if (node.reroll.mode === "once") {
        final = roll(node.sides, context);
        rerolls.push(final);
        context.stats.rerolls += 1;
      } else {
        while (matches(final, node.reroll.condition)) {
          if (rerolls.length >= context.limits.maxChainLength) {
            throw new DiceEvaluationError(`單顆骰子的重骰鏈超過 ${context.limits.maxChainLength} 次`);
          }
          final = roll(node.sides, context);
          rerolls.push(final);
          context.stats.rerolls += 1;
        }
      }
    }

    const values: ValueTrace[] = [{ value: final, source: "base", kept: true }];
    if (node.explode) {
      let current = final;
      while (matches(current, node.explode.condition)) {
        const explosionCount = values.length - 1;
        if (explosionCount >= context.limits.maxChainLength) {
          throw new DiceEvaluationError(`單顆骰子的爆骰鏈超過 ${context.limits.maxChainLength} 次`);
        }
        current = roll(node.sides, context);
        values.push({ value: current, source: "explosion", kept: true });
        context.stats.explosions += 1;
      }
    }

    traces.push({ index: dieIndex + 1, sides: node.sides, original, rerolls, final, values });
  }

  if (node.keep) applyKeep(traces, node.keep.mode, node.keep.count);

  const keptValues = traces.flatMap((trace) => trace.values).filter((value) => value.kept);
  const numericValue = keptValues.reduce((sum, item) => sum + item.value, 0);
  const successCount = node.success
    ? keptValues.filter((item) => matches(item.value, node.success!)).length
    : undefined;
  const value = successCount ?? numericValue;
  const body = traces.map((trace) => renderTrace(trace, node.success)).join("+");
  const render = node.success ? `${value} successes[${body}]` : `${formatNumber(value)}[${body}]`;
  const verbose = renderVerbose(traces, context.stats);
  return { value, kind: "number", render, verbose };
}

function roll(sides: number, context: EvaluationContext): number {
  if (context.stats.rngCalls >= context.limits.maxRngCalls) {
    throw new DiceEvaluationError(`單次指令的 RNG 呼叫不可超過 ${context.limits.maxRngCalls} 次`);
  }
  context.stats.rngCalls += 1;
  return context.random.integer(1, sides);
}

function applyKeep(traces: DieTrace[], mode: "highest" | "lowest", count: number): void {
  const flattened = traces.flatMap((trace, traceIndex) =>
    trace.values.map((item, valueIndex) => ({ item, traceIndex, valueIndex })),
  );
  const sorted = [...flattened].sort((left, right) => {
    const difference = mode === "highest"
      ? right.item.value - left.item.value
      : left.item.value - right.item.value;
    return difference || left.traceIndex - right.traceIndex || left.valueIndex - right.valueIndex;
  });
  const kept = new Set(sorted.slice(0, count).map((item) => item.item));
  for (const item of flattened) item.item.kept = kept.has(item.item);
}

function renderTrace(trace: DieTrace, success?: Condition): string {
  const base = trace.values[0]!;
  const history = [trace.original, ...trace.rerolls];
  const baseText = trace.rerolls.length > 0
    ? `${base.value}(${history.join("→")})`
    : String(base.value);
  const rendered = [decorateValue(baseText, base, success)];
  for (const explosion of trace.values.slice(1)) {
    rendered.push(decorateValue(String(explosion.value), explosion, success));
  }
  return rendered.join("→");
}

function decorateValue(text: string, trace: ValueTrace, success?: Condition): string {
  const keptText = trace.kept ? text : `~~${text}~~`;
  if (!trace.kept || !success) return keptText;
  return `${keptText}${matches(trace.value, success) ? "✓" : "✗"}`;
}

function renderVerbose(traces: DieTrace[], stats: EvaluationStats): string[] {
  const lines: string[] = [];
  const rerolled = traces.filter((trace) => trace.rerolls.length > 0);
  if (rerolled.length > 0) {
    lines.push("重骰：");
    for (const trace of rerolled) {
      lines.push(`第${trace.index}骰：${[trace.original, ...trace.rerolls].join(" → ")}（重骰 ${trace.rerolls.length} 次）`);
    }
    lines.push(`總重骰：${stats.rerolls} 次`);
  }
  const exploded = traces.filter((trace) => trace.values.length > 1);
  if (exploded.length > 0) {
    lines.push("爆骰：");
    for (const trace of exploded) {
      lines.push(`第${trace.index}骰：${trace.values.map((value) => value.value).join(" → ")}（爆骰 ${trace.values.length - 1} 次）`);
    }
    lines.push(`總爆骰：${stats.explosions} 次`);
  }
  const dropped = traces.flatMap((trace) => trace.values).filter((value) => !value.kept).length;
  if (dropped > 0) lines.push(`捨棄：${dropped} 顆（主結果以刪除線標示）`);
  return lines;
}

function requireNumber(result: InternalResult): number {
  if (result.kind !== "number") throw new DiceEvaluationError("布林判定結果不能直接參與數值運算");
  return result.value as number;
}

function matches(value: number, condition: Condition): boolean {
  return compare(value, condition.operator, condition.threshold);
}

function compare(left: number, operator: ComparisonOperator, right: number): boolean {
  switch (operator) {
    case ">": return left > right;
    case ">=": return left >= right;
    case "<": return left < right;
    case "<=": return left <= right;
    case "==": return left === right;
    case "!=": return left !== right;
  }
}

function formatNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(10)));
}
