import { DiceSyntaxError } from "./errors.ts";

export type TokenKind =
  | "number"
  | "d"
  | "kh"
  | "kl"
  | "rr"
  | "r"
  | "bang"
  | "plus"
  | "minus"
  | "star"
  | "slash"
  | "lparen"
  | "rparen"
  | "comparison"
  | "eof";

export type Token = {
  kind: TokenKind;
  lexeme: string;
  position: number;
  numericValue?: number;
};

const SINGLE: Record<string, TokenKind> = {
  "!": "bang",
  "+": "plus",
  "-": "minus",
  "*": "star",
  "/": "slash",
  "(": "lparen",
  ")": "rparen",
  ">": "comparison",
  "<": "comparison",
};

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;

  while (index < source.length) {
    const char = source[index]!;
    if (/\s/u.test(char)) {
      index += 1;
      continue;
    }

    if (/\d/u.test(char)) {
      const start = index;
      while (index < source.length && /\d/u.test(source[index]!)) index += 1;
      const lexeme = source.slice(start, index);
      tokens.push({ kind: "number", lexeme, position: start, numericValue: Number(lexeme) });
      continue;
    }

    const lower = source.slice(index).toLowerCase();
    const keyword = (["kh", "kl", "rr", "r", "d"] as const).find((value) =>
      lower.startsWith(value),
    );
    if (keyword) {
      tokens.push({ kind: keyword, lexeme: source.slice(index, index + keyword.length), position: index });
      index += keyword.length;
      continue;
    }

    const pair = source.slice(index, index + 2);
    if ([">=", "<=", "==", "!="].includes(pair)) {
      tokens.push({ kind: "comparison", lexeme: pair, position: index });
      index += 2;
      continue;
    }

    const singleKind = SINGLE[char];
    if (singleKind) {
      tokens.push({ kind: singleKind, lexeme: char, position: index });
      index += 1;
      continue;
    }

    if (char === "=") {
      throw new DiceSyntaxError("比較相等請使用 ==", index);
    }
    throw new DiceSyntaxError(`無法辨識「${char}」`, index);
  }

  tokens.push({ kind: "eof", lexeme: "", position: source.length });
  return tokens;
}
