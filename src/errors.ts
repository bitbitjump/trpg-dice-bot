export class DiceSyntaxError extends Error {
  readonly position: number;

  constructor(message: string, position = 0) {
    super(`${message}（位置 ${position + 1}）`);
    this.name = "DiceSyntaxError";
    this.position = position;
  }
}

export class DiceEvaluationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiceEvaluationError";
  }
}

export class TableValidationError extends Error {
  readonly line?: number;

  constructor(message: string, line?: number) {
    super(line ? `第 ${line} 行：${message}` : message);
    this.name = "TableValidationError";
    this.line = line;
  }
}
