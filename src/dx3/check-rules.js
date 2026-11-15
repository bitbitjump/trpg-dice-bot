const MAX_DICE = 10_000;
const MAX_ROUNDS = 100;
const MAX_DRAWS = 100_000;

export function dx3Request(input = {}) {
  const request = {
    dice: input.dice ?? 1,
    critical: input.critical ?? 10,
    modifier: input.modifier ?? 0,
    ...(input.target === undefined ? {} : { target: input.target }),
  };
  if (!Number.isSafeInteger(request.dice) || request.dice < 1 || request.dice > MAX_DICE) {
    throw new Error(`骰數必須是 1 到 ${MAX_DICE} 的整數`);
  }
  if (!Number.isSafeInteger(request.critical) || request.critical < 2 || request.critical > 10) {
    throw new Error("Critical 值必須是 2 到 10 的整數");
  }
  if (!Number.isSafeInteger(request.modifier)) throw new Error("修正值必須是安全整數");
  if (request.target !== undefined && !Number.isSafeInteger(request.target)) throw new Error("目標值必須是安全整數");
  return request;
}

export function parseDx3Expression(source) {
  const expression = source.normalize("NFKC").replace(/[ \t]/gu, "").toUpperCase();
  if (!expression) throw new Error("DX3 判定式不可為空");
  if (expression.length > 100) throw new Error("DX3 判定式過長");

  const od = /^(\d+)DX((?:[+-]\d+)*)@(\d+)(?:>=([+-]?\d+))?$/u.exec(expression);
  const alternate = /^(\d+)DX(?:(\d+))?((?:[+-]\d+)*)(?:>=([+-]?\d+))?$/u.exec(expression);
  const match = od ?? alternate;
  if (!match) throw new Error("DX3 判定式格式錯誤；請使用 10DX+5@8>=20 或 10DX8+5>=20");
  return dx3Request({
    dice: integer(match[1], "骰數"),
    critical: integer(od ? match[3] : (match[2] || "10"), "Critical 值"),
    modifier: sumModifiers(od ? match[2] : match[3]),
    ...(match[4] === undefined ? {} : { target: integer(match[4], "目標值", true) }),
  });
}

export function formatDx3Expression(request) {
  const modifier = request.modifier === 0 ? "" : request.modifier > 0 ? `+${request.modifier}` : String(request.modifier);
  return `${request.dice}DX${modifier}@${request.critical}${request.target === undefined ? "" : `>=${request.target}`}`;
}

export function rollDx3(request, rollD10) {
  let dice = request.dice;
  let draws = 0;
  const rounds = [];

  for (let round = 0; dice > 0; round += 1) {
    if (round >= MAX_ROUNDS) throw new Error("DX3 Critical 次數超過安全上限");
    if (draws + dice > MAX_DRAWS) throw new Error("這次 DX3 判定超過安全運算量，請減少骰數");
    const values = Array.from({ length: dice }, rollD10).sort((left, right) => left - right);
    draws += dice;
    const criticals = values.filter((value) => value >= request.critical).length;
    rounds.push({ values, criticals, value: criticals > 0 ? 10 : Math.max(...values) });
    dice = criticals;
  }

  const fumble = rounds[0].values.every((value) => value === 1);
  const achieved = fumble ? 0 : rounds.reduce((total, round) => total + round.value, request.modifier);
  const success = request.target === undefined ? undefined : !fumble && achieved >= request.target;
  return { request, rounds, achieved, fumble, success };
}

export function dx3Calculation(result) {
  const { request } = result;
  let calculation = result.rounds.map((round) => String(round.value)).join(" + ");
  if (request.modifier > 0) calculation += ` + ${request.modifier}`;
  else if (request.modifier < 0) calculation += ` − ${Math.abs(request.modifier)}`;
  return `${calculation} = ${result.achieved}`;
}

function sumModifiers(source) {
  if (!source) return 0;
  const parts = source.match(/[+-]\d+/gu);
  if (!parts || parts.join("") !== source) throw new Error("修正值格式錯誤");
  const total = parts.reduce((sum, part) => sum + integer(part, "修正值", true), 0);
  if (!Number.isSafeInteger(total)) throw new Error("修正值超出安全整數範圍");
  return total;
}

function integer(source, label, signed = false) {
  if (!(signed ? /^[+-]?\d+$/u : /^\d+$/u).test(source)) throw new Error(`${label}必須是整數`);
  const value = Number(source);
  if (!Number.isSafeInteger(value)) throw new Error(`${label}超出安全整數範圍`);
  return value;
}
