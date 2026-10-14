import { rollExpression } from "../engine.ts";
import { parseDiceExpression } from "../parser.ts";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";
import type { AstNode } from "../types.ts";

export type CocCheckLevel = "大成功" | "極難成功" | "困難成功" | "一般成功" | "失敗" | "大失敗";

export type CocCheckResult = {
  value: number;
  roll: number;
  regular: number;
  hard: number;
  extreme: number;
  level: CocCheckLevel;
};

export function classifyCocCheck(value: number, roll: number): CocCheckResult {
  if (!Number.isSafeInteger(value) || value < 0 || value > 999) throw new Error("檢定數值必須是 0 到 999 的整數");
  if (!Number.isSafeInteger(roll) || roll < 1 || roll > 100) throw new Error("百分骰結果必須是 1 到 100");
  const hard = Math.floor(value / 2);
  const extreme = Math.floor(value / 5);
  let level: CocCheckLevel;
  if (roll === 1) level = "大成功";
  else if ((value >= 50 && roll === 100) || (value < 50 && roll >= 96)) level = "大失敗";
  else if (roll <= extreme) level = "極難成功";
  else if (roll <= hard) level = "困難成功";
  else if (roll <= value) level = "一般成功";
  else level = "失敗";
  return { value, roll, regular: value, hard, extreme, level };
}

export function runCocCheck(value: number, random: RandomSource = new CryptoRandomSource()): CocCheckResult {
  const rolled = rollExpression({ expression: "1d100" }, random).results[0]?.value;
  if (typeof rolled !== "number") throw new Error("百分骰未產生數字");
  return classifyCocCheck(value, rolled);
}

export type SanCheckResult = {
  check: CocCheckResult;
  success: boolean;
  lossExpression: string;
  loss: number;
  lossRollText?: string;
  usedMaximum: boolean;
  remainingSan: number;
  temporaryInsanityThreshold: boolean;
  permanentInsanity: boolean;
};

export function runSanCheck(
  san: number,
  successLoss: string,
  failureLoss: string,
  random: RandomSource = new CryptoRandomSource(),
): SanCheckResult {
  if (!Number.isSafeInteger(san) || san < 0 || san > 999) throw new Error("目前 SAN 必須是 0 到 999 的整數");
  validateSanLossExpression(successLoss);
  validateSanLossExpression(failureLoss);
  const check = runCocCheck(san, random);
  const success = check.roll <= san && check.level !== "大失敗";
  if (!success && check.level === "大成功") check.level = "失敗";
  const lossExpression = success ? successLoss : failureLoss;
  const usedMaximum = check.level === "大失敗";
  let loss: number;
  let lossRollText: string | undefined;
  if (usedMaximum) {
    loss = maximumOfSanLossExpression(failureLoss);
  } else {
    const batch = rollExpression({ expression: lossExpression, display: "verbose" }, random);
    const value = batch.results[0]?.value;
    if (typeof value !== "number" || !Number.isInteger(value)) throw new Error("SAN 損失式必須產生整數");
    loss = Math.max(0, value);
    lossRollText = batch.results[0]?.compact;
  }
  const remainingSan = Math.max(0, san - loss);
  return {
    check,
    success,
    lossExpression,
    loss,
    lossRollText,
    usedMaximum,
    remainingSan,
    temporaryInsanityThreshold: loss >= 5,
    permanentInsanity: remainingSan === 0,
  };
}

export function validateSanLossPair(value: string): [string, string] {
  const parts = value.split("/").map((part) => part.trim());
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error("SAN 損失格式必須是「成功損失/失敗損失」，例如 0/1d6");
  validateSanLossExpression(parts[0]);
  validateSanLossExpression(parts[1]);
  return [parts[0], parts[1]];
}

export function maximumOfSanLossExpression(expression: string): number {
  const maximum = maximumAst(parseDiceExpression(expression));
  if (!Number.isSafeInteger(maximum) || maximum < 0) throw new Error("SAN 損失式最大值必須是非負整數");
  return maximum;
}

function validateSanLossExpression(expression: string): void {
  if (!/^\s*(?:\d+|\d*d\d+)(?:\s*[+-]\s*\d+)*\s*$/iu.test(expression)) {
    throw new Error(`SAN 損失式「${expression}」只接受整數、NdM 與加減常數`);
  }
  maximumOfSanLossExpression(expression);
}

function maximumAst(node: AstNode): number {
  switch (node.type) {
    case "literal": return node.value;
    case "dice": {
      if (node.reroll || node.explode || node.keep || node.success) throw new Error("SAN 損失式不接受骰池修飾詞");
      return node.count * node.sides;
    }
    case "unary": return node.operator === "-" ? -maximumAst(node.operand) : maximumAst(node.operand);
    case "binary": {
      const left = maximumAst(node.left);
      const right = maximumAst(node.right);
      if (node.operator === "+") return left + right;
      if (node.operator === "-") return left - right;
      throw new Error("SAN 損失式只接受加減常數");
    }
    case "group": return maximumAst(node.expression);
    case "comparison": throw new Error("SAN 損失式不接受比較運算");
  }
}
