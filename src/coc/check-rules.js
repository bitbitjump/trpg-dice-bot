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

/** @param {{ level: string, attributeName?: string, luckSpent?: number, skillName?: string }} event */
export function canMarkGrowth({ level, attributeName, luckSpent, skillName }) {
  return level !== "失敗" && level !== "大失敗" && !attributeName && !luckSpent
    && !["克蘇魯神話", "信用評級", "信用等級", "信譽"].includes(skillName?.normalize("NFKC").trim());
}
