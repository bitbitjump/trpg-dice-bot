import { TableValidationError } from "../errors.ts";
import { parseDiceExpression } from "../parser.ts";
import type { AstNode } from "../types.ts";

export type DiceTableEntry = {
  start: number;
  end: number;
  content: string;
  sourceLine: number;
};

export type ParsedDiceTable = {
  displayName: string;
  normalizedName: string;
  diceExpression: string;
  minResult: number;
  maxResult: number;
  entries: DiceTableEntry[];
};

type ParseTableOptions = {
  commandName?: string;
  maxEntries?: number;
  maxContentLength?: number;
  maxTotalLength?: number;
};

export function parseDiceTable(source: string, options: ParseTableOptions = {}): ParsedDiceTable {
  const maxEntries = options.maxEntries ?? 5_000;
  const maxContentLength = options.maxContentLength ?? 1_500;
  const maxTotalLength = options.maxTotalLength ?? 500_000;
  if (source.length > maxTotalLength) throw new TableValidationError(`匯入文字不可超過 ${maxTotalLength} 個字元`);

  let declaredName = "";
  let diceExpression = "";
  const entries: DiceTableEntry[] = [];
  const lines = source.replace(/\r\n?/gu, "\n").split("\n");

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const line = lines[index]!.trim();
    if (!line) continue;

    const directive = /^@(name|dice)\s+(.+)$/iu.exec(line);
    if (directive) {
      const key = directive[1]!.toLowerCase();
      const value = directive[2]!.trim();
      if (key === "name") {
        if (declaredName) throw new TableValidationError("@name 不可重複", lineNumber);
        declaredName = value;
      } else {
        if (diceExpression) throw new TableValidationError("@dice 不可重複", lineNumber);
        diceExpression = value;
      }
      continue;
    }

    const entry = /^#\s*(-?\d+)(?:\s*-\s*(-?\d+))?\s+(.+)$/u.exec(line);
    if (!entry) throw new TableValidationError("格式應為 #1 內容 或 #1-5 內容", lineNumber);
    const start = Number(entry[1]);
    const end = entry[2] ? Number(entry[2]) : start;
    const content = entry[3]!.trim();
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
      throw new TableValidationError("範圍必須是安全整數", lineNumber);
    }
    if (start > end) throw new TableValidationError("範圍起點不可大於終點", lineNumber);
    if (!content) throw new TableValidationError("條目內容不可為空", lineNumber);
    if (content.length > maxContentLength) {
      throw new TableValidationError(`單條內容不可超過 ${maxContentLength} 個字元`, lineNumber);
    }
    entries.push({ start, end, content, sourceLine: lineNumber });
    if (entries.length > maxEntries) throw new TableValidationError(`條目不可超過 ${maxEntries} 筆`);
  }

  const displayName = (options.commandName?.trim() || declaredName).trim();
  if (!displayName) throw new TableValidationError("缺少骰表名稱；請在指令提供 name 或加入 @name");
  if (displayName.length > 100) throw new TableValidationError("骰表名稱不可超過 100 個字元");
  if (!diceExpression) throw new TableValidationError("缺少 @dice");
  if (entries.length === 0) throw new TableValidationError("骰表至少需要一筆條目");

  const range = analyzeIntegerRange(parseDiceExpression(diceExpression));
  if (range.maximum - range.minimum + 1 > 100_000) {
    throw new TableValidationError("骰表可能結果範圍不可超過 100,000 個整數");
  }

  const sorted = [...entries].sort((left, right) => left.start - right.start || left.end - right.end);
  let expected = range.minimum;
  for (const entry of sorted) {
    if (entry.start < range.minimum || entry.end > range.maximum) {
      throw new TableValidationError(
        `範圍 #${entry.start}${entry.end === entry.start ? "" : `-${entry.end}`} 超出骰式可能結果 ${range.minimum}-${range.maximum}`,
        entry.sourceLine,
      );
    }
    if (entry.start < expected) {
      throw new TableValidationError("此範圍與前一個條目重疊", entry.sourceLine);
    }
    if (entry.start > expected) {
      throw new TableValidationError(`骰表缺少結果 ${expected}-${entry.start - 1}`, entry.sourceLine);
    }
    expected = entry.end + 1;
  }
  if (expected <= range.maximum) throw new TableValidationError(`骰表缺少結果 ${expected}-${range.maximum}`);

  return {
    displayName,
    normalizedName: normalizeTableName(displayName),
    diceExpression,
    minResult: range.minimum,
    maxResult: range.maximum,
    entries: sorted,
  };
}

export function normalizeTableName(name: string): string {
  return name.normalize("NFKC").trim().toLocaleLowerCase("zh-Hant");
}

function analyzeIntegerRange(node: AstNode): { minimum: number; maximum: number } {
  switch (node.type) {
    case "literal": return { minimum: node.value, maximum: node.value };
    case "dice":
      if (node.reroll || node.explode || node.keep || node.success) {
        throw new TableValidationError("骰表的 @dice 第一版不接受重骰、爆骰、kh/kl 或成功數");
      }
      return { minimum: node.count, maximum: node.count * node.sides };
    case "group": return analyzeIntegerRange(node.expression);
    case "unary": {
      const range = analyzeIntegerRange(node.operand);
      return node.operator === "-"
        ? { minimum: -range.maximum, maximum: -range.minimum }
        : range;
    }
    case "comparison": throw new TableValidationError("骰表的 @dice 不接受比較式");
    case "binary": {
      if (node.operator === "/") throw new TableValidationError("骰表的 @dice 不接受除法");
      const left = analyzeIntegerRange(node.left);
      const right = analyzeIntegerRange(node.right);
      if (node.operator === "+") {
        return { minimum: left.minimum + right.minimum, maximum: left.maximum + right.maximum };
      }
      if (node.operator === "-") {
        return { minimum: left.minimum - right.maximum, maximum: left.maximum - right.minimum };
      }
      const products = [
        left.minimum * right.minimum,
        left.minimum * right.maximum,
        left.maximum * right.minimum,
        left.maximum * right.maximum,
      ];
      return { minimum: Math.min(...products), maximum: Math.max(...products) };
    }
  }
}
