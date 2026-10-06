import { DiceSyntaxError } from "./errors.ts";
import { tokenize, type Token, type TokenKind } from "./lexer.ts";
import {
  DEFAULT_LIMITS,
  type AstNode,
  type ComparisonOperator,
  type Condition,
  type DiceNode,
  type Limits,
} from "./types.ts";

export function parseDiceExpression(source: string, limits: Limits = DEFAULT_LIMITS): AstNode {
  if (!source.trim()) throw new DiceSyntaxError("骰式不可為空");
  if (source.length > limits.maxExpressionLength) {
    throw new DiceSyntaxError(`骰式長度不可超過 ${limits.maxExpressionLength} 個字元`);
  }
  return new Parser(tokenize(source), limits).parse();
}

class Parser {
  private cursor = 0;
  private depth = 0;
  private readonly tokens: Token[];
  private readonly limits: Limits;

  constructor(tokens: Token[], limits: Limits) {
    this.tokens = tokens;
    this.limits = limits;
  }

  parse(): AstNode {
    const expression = this.parseComparison();
    if (!this.check("eof")) {
      throw new DiceSyntaxError(`未預期的內容「${this.current().lexeme}」`, this.current().position);
    }
    return expression;
  }

  private parseComparison(): AstNode {
    let left = this.parseAdditive();
    if (this.check("comparison")) {
      const operator = this.advance().lexeme as ComparisonOperator;
      const right = this.parseAdditive();
      left = { type: "comparison", operator, left, right };
      if (this.check("comparison")) {
        throw new DiceSyntaxError("不支援連鎖比較，請用括號拆成獨立骰式", this.current().position);
      }
    }
    return left;
  }

  private parseAdditive(): AstNode {
    let node = this.parseMultiplicative();
    while (this.check("plus") || this.check("minus")) {
      const operator = this.advance().lexeme as "+" | "-";
      node = { type: "binary", operator, left: node, right: this.parseMultiplicative() };
    }
    return node;
  }

  private parseMultiplicative(): AstNode {
    let node = this.parseUnary();
    while (this.check("star") || this.check("slash")) {
      const operator = this.advance().lexeme as "*" | "/";
      node = { type: "binary", operator, left: node, right: this.parseUnary() };
    }
    return node;
  }

  private parseUnary(): AstNode {
    if (this.check("plus") || this.check("minus")) {
      const operator = this.advance().lexeme as "+" | "-";
      return { type: "unary", operator, operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): AstNode {
    if (this.match("lparen")) {
      this.depth += 1;
      if (this.depth > this.limits.maxAstDepth) {
        throw new DiceSyntaxError(`括號深度不可超過 ${this.limits.maxAstDepth}`, this.previous().position);
      }
      const expression = this.parseComparison();
      this.consume("rparen", "缺少右括號 )");
      this.depth -= 1;
      return { type: "group", expression };
    }

    if (this.check("d")) return this.parseDice(1);

    if (this.check("number")) {
      const number = this.advance();
      if (this.check("d")) return this.parseDice(number.numericValue!);
      return { type: "literal", value: number.numericValue! };
    }

    throw new DiceSyntaxError(
      this.check("eof") ? "骰式不完整" : `未預期的內容「${this.current().lexeme}」`,
      this.current().position,
    );
  }

  private parseDice(count: number): DiceNode {
    const dToken = this.consume("d", "骰子格式應為 NdM");
    const sidesToken = this.consume("number", "d 後面必須接骰面數");
    const sides = sidesToken.numericValue!;
    if (!Number.isSafeInteger(count) || count < 1 || count > this.limits.maxDicePerPool) {
      throw new DiceSyntaxError(`每個骰池的骰子數量必須介於 1 與 ${this.limits.maxDicePerPool}`, dToken.position);
    }
    if (!Number.isSafeInteger(sides) || sides < 2 || sides > this.limits.maxSides) {
      throw new DiceSyntaxError(`骰面數必須介於 2 與 ${this.limits.maxSides}`, sidesToken.position);
    }

    const node: DiceNode = { type: "dice", count, sides };
    let phase = 0;

    while (true) {
      if (this.check("r") || this.check("rr")) {
        if (phase > 0 || node.reroll) this.modifierOrderError();
        const token = this.advance();
        node.reroll = {
          mode: token.kind === "rr" ? "repeat" : "once",
          condition: this.parseCondition("重骰修飾詞後必須接比較條件"),
        };
        this.rejectAlwaysTrueCondition(node.reroll.condition, sides, token.position, "重骰");
        phase = 1;
        continue;
      }

      if (this.match("bang")) {
        if (phase > 1 || node.explode) this.modifierOrderError();
        const bang = this.previous();
        const implicitMaximum = !this.check("comparison");
        node.explode = {
          condition: implicitMaximum
            ? { operator: "==", threshold: sides }
            : this.parseCondition("爆骰條件不完整"),
          implicitMaximum,
        };
        this.rejectAlwaysTrueCondition(node.explode.condition, sides, bang.position, "爆骰");
        phase = 2;
        continue;
      }

      if (this.check("kh") || this.check("kl")) {
        if (phase > 2 || node.keep) this.modifierOrderError();
        const token = this.advance();
        const amount = this.consume("number", `${token.lexeme} 後必須接保留數量`);
        const keepCount = amount.numericValue!;
        if (keepCount < 1 || keepCount > count) {
          throw new DiceSyntaxError(`${token.lexeme}${keepCount} 不能用在 ${count}d${sides}`, amount.position);
        }
        node.keep = {
          mode: token.kind === "kh" ? "highest" : "lowest",
          count: keepCount,
        };
        phase = 3;
        continue;
      }

      if (this.check("comparison")) {
        if (phase > 3 || node.success) this.modifierOrderError();
        node.success = this.parseCondition("成功數條件不完整");
        phase = 4;
        continue;
      }

      break;
    }
    return node;
  }

  private parseCondition(message: string): Condition {
    const operator = this.consume("comparison", message);
    let sign = 1;
    if (this.match("minus")) sign = -1;
    else this.match("plus");
    const threshold = this.consume("number", message);
    return {
      operator: operator.lexeme as ComparisonOperator,
      threshold: sign * threshold.numericValue!,
    };
  }

  private rejectAlwaysTrueCondition(
    condition: Condition,
    sides: number,
    position: number,
    label: string,
  ): void {
    const everyValueMatches = conditionMatchesEveryDieValue(condition, sides);
    if (everyValueMatches) throw new DiceSyntaxError(`${label}條件會涵蓋所有可能骰值，將形成無限循環`, position);
  }

  private modifierOrderError(): never {
    throw new DiceSyntaxError(
      "骰池修飾詞順序必須是重骰 → 爆骰 → kh/kl → 成功數，且同類修飾詞不可重複",
      this.current().position,
    );
  }

  private current(): Token {
    return this.tokens[this.cursor]!;
  }

  private previous(): Token {
    return this.tokens[this.cursor - 1]!;
  }

  private check(kind: TokenKind): boolean {
    return this.current().kind === kind;
  }

  private advance(): Token {
    const token = this.current();
    if (token.kind !== "eof") this.cursor += 1;
    return token;
  }

  private match(kind: TokenKind): boolean {
    if (!this.check(kind)) return false;
    this.advance();
    return true;
  }

  private consume(kind: TokenKind, message: string): Token {
    if (this.check(kind)) return this.advance();
    throw new DiceSyntaxError(message, this.current().position);
  }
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

function conditionMatchesEveryDieValue(condition: Condition, sides: number): boolean {
  switch (condition.operator) {
    case ">": return 1 > condition.threshold;
    case ">=": return 1 >= condition.threshold;
    case "<": return sides < condition.threshold;
    case "<=": return sides <= condition.threshold;
    case "==": return false;
    case "!=": return condition.threshold < 1 || condition.threshold > sides;
  }
}
