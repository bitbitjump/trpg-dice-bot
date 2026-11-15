const CHECK_KINDS = new Set(["check", "save", "attack", "initiative"]);
const ROLL_MODES = new Set(["normal", "advantage", "disadvantage"]);
const VERSIONS = new Set(["2024", "2014"]);

export function dndCheckRequest(input = {}) {
  const request = {
    kind: input.kind ?? "check",
    mode: input.mode ?? "normal",
    version: input.version ?? "2024",
    ability: input.ability ?? 0,
    proficiency: input.proficiency ?? 0,
    other: input.other ?? 0,
    ...(input.dc === undefined ? {} : { dc: input.dc }),
  };
  if (!CHECK_KINDS.has(request.kind)) throw new Error("D&D 判定類型無效");
  if (!ROLL_MODES.has(request.mode)) throw new Error("優劣勢模式無效");
  if (!VERSIONS.has(request.version)) throw new Error("D&D 規則版本無效");
  for (const [key, label] of [["ability", "屬性修正"], ["proficiency", "熟練加值"], ["other", "其他修正"]]) {
    integer(request[key], label, -999, 999);
  }
  if (request.kind === "initiative" && request.dc !== undefined) delete request.dc;
  if (request.dc !== undefined) integer(request.dc, request.kind === "attack" ? "AC" : "DC", 0, 999);
  return request;
}

export function rollDndCheck(source, rollD20) {
  const request = dndCheckRequest(source);
  const count = request.mode === "normal" ? 1 : 2;
  const values = Array.from({ length: count }, rollD20);
  for (const value of values) integer(value, "D20 骰值", 1, 20);
  let selectedIndex = 0;
  if (request.mode === "advantage") selectedIndex = values[1] > values[0] ? 1 : 0;
  if (request.mode === "disadvantage") selectedIndex = values[1] < values[0] ? 1 : 0;
  const selected = values[selectedIndex];
  const total = selected + request.ability + request.proficiency + request.other;
  const automatic = request.kind === "attack" && selected === 20 ? "critical"
    : request.kind === "attack" && selected === 1 ? "miss" : undefined;
  const success = request.dc === undefined ? undefined
    : automatic === "critical" ? true : automatic === "miss" ? false : total >= request.dc;
  return { request, values, selectedIndex, selected, total, automatic, success };
}

export function dndCheckCalculation(result) {
  const parts = [String(result.selected)];
  for (const value of [result.request.ability, result.request.proficiency, result.request.other]) {
    if (value > 0) parts.push(`+ ${value}`);
    if (value < 0) parts.push(`− ${Math.abs(value)}`);
  }
  return `${parts.join(" ")} = ${result.total}`;
}

export function dndDamageRequest(input = {}) {
  const dice = String(input.dice ?? "1d6").normalize("NFKC").trim().toLowerCase();
  const match = /^(\d{1,3})d(\d{1,4})$/u.exec(dice);
  if (!match) throw new Error("傷害骰請填 NdM，例如 1d8");
  const count = integer(Number(match[1]), "傷害骰數", 1, 100);
  const sides = integer(Number(match[2]), "傷害骰面數", 2, 10_000);
  const request = {
    dice: `${count}d${sides}`,
    count,
    sides,
    critical: Boolean(input.critical),
    ability: input.ability ?? 0,
    magic: input.magic ?? 0,
    other: input.other ?? 0,
    version: input.version ?? "2024",
  };
  if (!VERSIONS.has(request.version)) throw new Error("D&D 規則版本無效");
  for (const [key, label] of [["ability", "屬性修正"], ["magic", "魔法加值"], ["other", "其他修正"]]) {
    integer(request[key], label, -999, 999);
  }
  return request;
}

export function rollDndDamage(source, rollDie) {
  const request = dndDamageRequest(source);
  const rolledCount = request.count * (request.critical ? 2 : 1);
  const values = Array.from({ length: rolledCount }, () => rollDie(request.sides));
  for (const value of values) integer(value, "傷害骰值", 1, request.sides);
  const diceTotal = values.reduce((sum, value) => sum + value, 0);
  const rawTotal = diceTotal + request.ability + request.magic + request.other;
  const total = Math.max(0, rawTotal);
  return { request, values, diceTotal, rawTotal, total };
}

export function dndDeathRequest(input = {}) {
  const request = {
    successes: input.successes ?? 0,
    failures: input.failures ?? 0,
    mode: input.mode ?? "normal",
    version: input.version ?? "2024",
  };
  integer(request.successes, "成功次數", 0, 3);
  integer(request.failures, "失敗次數", 0, 3);
  if (!ROLL_MODES.has(request.mode)) throw new Error("優劣勢模式無效");
  if (!VERSIONS.has(request.version)) throw new Error("D&D 規則版本無效");
  return request;
}

export function rollDndDeath(source, rollD20) {
  const request = dndDeathRequest(source);
  const count = request.mode === "normal" ? 1 : 2;
  const values = Array.from({ length: count }, rollD20);
  for (const value of values) integer(value, "D20 骰值", 1, 20);
  const selected = request.mode === "advantage" ? Math.max(...values)
    : request.mode === "disadvantage" ? Math.min(...values) : values[0];
  let successes = request.successes;
  let failures = request.failures;
  let outcome;
  if (selected === 20) {
    successes = 0;
    failures = 0;
    outcome = "revive";
  } else if (selected === 1) {
    failures = Math.min(3, failures + 2);
    outcome = failures >= 3 ? "dead" : "double-failure";
  } else if (selected >= 10) {
    successes = Math.min(3, successes + 1);
    outcome = successes >= 3 ? "stable" : "success";
  } else {
    failures = Math.min(3, failures + 1);
    outcome = failures >= 3 ? "dead" : "failure";
  }
  return { request, values, selected, successes, failures, outcome };
}

export function nextDndMode(mode) {
  return mode === "normal" ? "advantage" : mode === "advantage" ? "disadvantage" : "normal";
}

function integer(value, label, minimum, maximum) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${label}必須是 ${minimum} 到 ${maximum} 的整數`);
  }
  return value;
}
