import { randomInt } from "node:crypto";

export interface RandomSource {
  integer(minimum: number, maximum: number): number;
}

export class CryptoRandomSource implements RandomSource {
  integer(minimum: number, maximum: number): number {
    return randomInt(minimum, maximum + 1);
  }
}

export class SequenceRandomSource implements RandomSource {
  private cursor = 0;
  private readonly values: number[];

  constructor(values: number[]) {
    this.values = values;
  }

  integer(minimum: number, maximum: number): number {
    if (this.cursor >= this.values.length) {
      throw new Error("固定序列 RNG 已耗盡");
    }
    const value = this.values[this.cursor++]!;
    if (value < minimum || value > maximum) {
      throw new Error(`固定序列值 ${value} 不在 ${minimum}..${maximum} 內`);
    }
    return value;
  }
}
