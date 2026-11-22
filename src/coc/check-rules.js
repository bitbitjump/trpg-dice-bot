/** @typedef {"大成功" | "極難成功" | "困難成功" | "一般成功" | "失敗" | "大失敗"} CocCheckLevel */
/** @typedef {{ value: number, roll: number, regular: number, hard: number, extreme: number, level: CocCheckLevel }} CocCheckResult */

/** @returns {CocCheckResult} */
export function classifyCocCheck(value, roll) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 999) throw new Error("檢定數值必須是 0 到 999 的整數");
  if (!Number.isSafeInteger(roll) || roll < 1 || roll > 100) throw new Error("百分骰結果必須是 1 到 100");
  const hard = Math.floor(value / 2);
  const extreme = Math.floor(value / 5);
  let level;
  if (roll === 1) level = "大成功";
  else if ((value >= 50 && roll === 100) || (value < 50 && roll >= 96)) level = "大失敗";
  else if (roll <= extreme) level = "極難成功";
  else if (roll <= hard) level = "困難成功";
  else if (roll <= value) level = "一般成功";
  else level = "失敗";
  return { value, roll, regular: value, hard, extreme, level };
}

/**
 * @param {number} value
 * @param {number} bonus
 * @param {{ integer(min: number, max: number): number }} random
 */
export function rollCocPercentile(value, bonus, random) {
  if (!Number.isSafeInteger(bonus) || Math.abs(bonus) > 2) throw new Error("獎懲骰請選普通、1 顆或 2 顆");
  if (!bonus) {
    const result = classifyCocCheck(value, random.integer(1, 100));
    return { result, text: `1D100 = ${result.roll}` };
  }
  const units = random.integer(0, 9);
  const tens = Array.from({ length: 1 + Math.abs(bonus) }, () => random.integer(0, 9));
  const values = tens.map((digit) => (digit * 10 + units) || 100);
  const roll = bonus > 0 ? Math.min(...values) : Math.max(...values);
  const label = bonus > 0 ? "獎勵骰" : "懲罰骰";
  return { result: classifyCocCheck(value, roll),
    text: `個位[${units}]｜十位[${tens.join(",")}]｜${label} ${Math.abs(bonus)} 顆｜候選[${values.join(",")}] = ${roll}` };
}

/** @param {CocCheckResult} check */
export function successful(check) {
  return check.level !== "失敗" && check.level !== "大失敗";
}

/** @param {CocCheckResult} check */
export function rank(check) {
  return ["大失敗", "失敗", "一般成功", "困難成功", "極難成功", "大成功"].indexOf(check.level);
}

/** @param {CocCheckResult} attack @param {CocCheckResult} defense @param {"fight" | "dodge"} mode */
export function meleeWinner(attack, defense, mode) {
  const attackRank = rank(attack);
  const defenseRank = rank(defense);
  if (successful(attack) && (attackRank > defenseRank || attackRank === defenseRank && mode === "fight")) return "attack";
  if (mode === "fight" && successful(defense) && defenseRank > attackRank) return "counter";
  return "no-hit";
}

export function growthSucceeds(value, roll) {
  return roll > value || roll >= 96;
}

/** @param {{ level: string, attributeName?: string, luckSpent?: number, skillName?: string, bonus?: number }} event */
export function canMarkGrowth({ level, attributeName, luckSpent, skillName, bonus = 0 }) {
  return level !== "失敗" && level !== "大失敗" && !attributeName && !luckSpent && bonus <= 0
    && !["克蘇魯神話", "信用評級", "信用等級", "信譽"].includes(skillName?.normalize("NFKC").trim());
}

/** Fixed target adjustment, separate from bonus/penalty percentile dice. */
export function parseCocModifier(input) {
  const text = String(input ?? "").normalize("NFKC").trim().replaceAll("−", "-");
  if (!text) return 0;
  if (!/^[+-]?\d+$/u.test(text) || !Number.isSafeInteger(Number(text))) throw new Error("數值修正請填 +20、-20 或 20 這類整數，純數字視為正數。");
  return Number(text);
}

export function adjustedCocTarget(baseValue, modifier = 0) {
  if (!Number.isSafeInteger(baseValue) || baseValue < 0 || baseValue > 999) throw new Error("原檢定數值必須是 0 到 999 的整數");
  if (!Number.isSafeInteger(modifier)) throw new Error("數值修正必須是整數");
  const target = baseValue + modifier;
  if (!Number.isSafeInteger(target) || target < 0 || target > 999) throw new Error("原值加上修正後的檢定數值必須介於 0 到 999，請確認修正值。");
  return target;
}

export function formatCocTarget(baseValue, modifier = 0) {
  return modifier ? `${baseValue} ${modifier < 0 ? "−" : "+"} ${Math.abs(modifier)} = ${baseValue + modifier}` : String(baseValue);
}
