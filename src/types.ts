export type ComparisonOperator = ">" | ">=" | "<" | "<=" | "==" | "!=";

export type Condition = {
  operator: ComparisonOperator;
  threshold: number;
};

export type RerollModifier = {
  mode: "once" | "repeat";
  condition: Condition;
};

export type ExplodeModifier = {
  condition: Condition;
  implicitMaximum: boolean;
};

export type KeepModifier = {
  mode: "highest" | "lowest";
  count: number;
};

export type LiteralNode = { type: "literal"; value: number };
export type UnaryNode = { type: "unary"; operator: "+" | "-"; operand: AstNode };
export type BinaryNode = {
  type: "binary";
  operator: "+" | "-" | "*" | "/";
  left: AstNode;
  right: AstNode;
};
export type ComparisonNode = {
  type: "comparison";
  operator: ComparisonOperator;
  left: AstNode;
  right: AstNode;
};
export type GroupNode = { type: "group"; expression: AstNode };
export type DiceNode = {
  type: "dice";
  count: number;
  sides: number;
  reroll?: RerollModifier;
  explode?: ExplodeModifier;
  keep?: KeepModifier;
  success?: Condition;
};

export type AstNode = LiteralNode | UnaryNode | BinaryNode | ComparisonNode | GroupNode | DiceNode;

export type ValueTrace = {
  value: number;
  source: "base" | "explosion";
  kept: boolean;
};

export type DieTrace = {
  index: number;
  sides: number;
  original: number;
  rerolls: number[];
  final: number;
  values: ValueTrace[];
};

export type EvaluationStats = {
  rngCalls: number;
  rerolls: number;
  explosions: number;
};

export type EvaluationResult = {
  value: number | boolean;
  kind: "number" | "boolean";
  compact: string;
  verbose: string[];
  stats: EvaluationStats;
};

export type Limits = {
  maxDicePerPool: number;
  maxSides: number;
  maxAstDepth: number;
  maxRngCalls: number;
  maxChainLength: number;
  maxTimes: number;
  maxExpressionLength: number;
};

export const DEFAULT_LIMITS: Limits = {
  // These are emergency process-safety ceilings, not game-facing limits. They
  // deliberately sit far above practical Discord use (for example 777d6).
  maxDicePerPool: 100_000,
  maxSides: 281_474_976_710_655,
  maxAstDepth: 32,
  maxRngCalls: 1_000_000,
  maxChainLength: 100_000,
  maxTimes: 10_000,
  maxExpressionLength: 500,
};
