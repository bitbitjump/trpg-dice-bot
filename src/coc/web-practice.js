import { canMarkGrowth, classifyCocCheck, growthSucceeds, meleeWinner, rank, successful } from "./check-rules.js";
import { WEAPON_PRESETS, WEAPON_TYPES, findWeaponPreset, presetSkill } from "./weapon-presets.js";

const practice = document.querySelector("#coc-practice");
const lesson = practice.querySelector("[data-lesson]");
const perspective = practice.querySelector("[data-perspective]");
const status = practice.querySelector("[data-status]");
const results = practice.querySelector("[data-results]");
const chat = results.querySelector("ol");
const form = practice.querySelector("[data-command-form]");
const commandInput = form.elements.namedItem("command");
const hint = form.querySelector("#command-hint");
const suggestions = form.querySelector("[data-suggestions]");
const fields = form.querySelector("[data-fields]");
const buttons = practice.querySelector("[data-buttons]");
let state;
let current;
let submittedLine;

function die(sides) {
  const sample = new Uint32Array(1);
  const ceiling = 2 ** 32 - (2 ** 32 % sides);
  do { crypto.getRandomValues(sample); } while (sample[0] >= ceiling);
  return sample[0] % sides + 1;
}

function say(name, text) {
  if (submittedLine) {
    appendMessage(...submittedLine);
    submittedLine = undefined;
  }
  appendMessage(name, text);
}

function appendMessage(name, text) {
  const item = document.createElement("li");
  const label = document.createElement("strong");
  label.textContent = name;
  item.append(label, document.createTextNode("\n" + text));
  chat.append(item);
  results.hidden = false;
  chat.scrollTop = chat.scrollHeight;
}

function makeField([name, example, options, optional = false, initial = ""]) {
  const label = document.createElement("label");
  label.textContent = name + (optional ? "（選填）" : "");
  const input = document.createElement(options ? "select" : "input");
  input.name = name;
  input.required = !optional;
  if (options) {
    input.append(new Option("請選擇", ""));
    for (const [value, text] of options) input.append(new Option(text, value));
  } else {
    input.placeholder = example;
    input.maxLength = 120;
  }
  input.value = initial;
  label.append(input);
  return label;
}

function button(label, handler) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.addEventListener("click", handler);
  return element;
}

function show(id, focus = true) {
  while (true) {
    current = steps[id];
    const otherRole = perspective.value === "player" ? "KP" : perspective.value === "kp" ? "小雨" : null;
    if (current.actor !== otherRole) break;
    const action = current.demoButton?.() ?? (current.run ? undefined : current.buttons[0]);
    if (action) {
      const [label, handler] = action;
      appendMessage(current.actor, label);
      id = handler();
    } else {
      const demo = current.demo ?? {};
      const heading = formatInput(demo);
      if (heading) appendMessage(current.actor, heading);
      id = current.run(demo);
    }
  }
  status.textContent = current.prompt;
  form.hidden = !current.command;
  commandInput.value = "";
  suggestions.replaceChildren();
  fields.replaceChildren();
  buttons.replaceChildren();
  if (current.command) {
    form.querySelector("[type=submit]").textContent = "送出指令";
    hint.textContent = "現在練習 " + current.command;
    updateComposer();
    if (focus) commandInput.focus({ preventScroll: true });
  } else if (current.fields) {
    form.querySelector("[type=submit]").textContent = current.submit ?? "送出表單";
    hint.textContent = "在骰塔跳出的表單填寫。";
    form.hidden = false;
    commandInput.parentElement.hidden = true;
    commandInput.disabled = true;
    renderFields();
    if (focus) fields.querySelector("input,select")?.focus({ preventScroll: true });
  }
  for (const [label, handler] of current.buttons ?? []) {
    buttons.append(button(label, () => {
      const next = handler();
      if (next) show(next);
    }));
  }
  if (focus && form.hidden) (buttons.firstElementChild ?? practice.querySelector("[data-reset]")).focus({ preventScroll: true });
}

function normalize(value) {
  return value.trim().toLowerCase().replace(/\s+/gu, " ");
}

function renderFields() {
  fields.replaceChildren(...(current.fields ?? []).map(makeField));
}

function updateComposer() {
  commandInput.parentElement.hidden = false;
  commandInput.disabled = false;
  const typed = normalize(commandInput.value);
  const selected = typed === current.command;
  suggestions.replaceChildren();
  if (!selected && current.command.startsWith(typed)) {
    suggestions.append(button(current.command, () => {
      commandInput.value = current.command;
      updateComposer();
      (fields.querySelector("input,select") ?? form.querySelector("[type=submit]")).focus();
    }));
  }
  if (selected && !fields.childElementCount) renderFields();
  if (!selected) fields.replaceChildren();
}

function integer(raw, min = 0, max = 999) {
  const value = Number(raw);
  if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error("請輸入 " + min + " 到 " + max + " 之間的整數。");
  }
  return value;
}

function hitPoints(raw) {
  const parts = raw.split("/").map((part) => part.trim());
  if (parts.length !== 2) throw new Error("HP 請填目前／最大，例如 10/12。");
  return { hp: integer(parts[0], 0, Number.MAX_SAFE_INTEGER), max: integer(parts[1], 1, Number.MAX_SAFE_INTEGER) };
}

function check(value) {
  return classifyCocCheck(value, die(100));
}

function doAttack(mode, raw) {
  const weapon = state.weaponSlot;
  const defense = mode === "none" ? undefined : check(integer(raw));
  const cover = weapon.type === "firearm" && defense && successful(defense);
  const units = cover ? die(10) - 1 : 0;
  const candidates = cover ? Array.from({ length: 2 }, () => 10 * (die(10) - 1) + units || 100) : [];
  const attack = cover ? classifyCocCheck(weapon.value, Math.max(...candidates)) : check(weapon.value);
  const winner = weapon.fault && attack.roll >= weapon.fault ? "fault"
    : defense && weapon.type !== "firearm" ? meleeWinner(attack, defense, mode)
    : successful(attack) ? "attack" : "no-hit";
  const lines = [weapon.name + "｜" + weapon.skill + " " + attack.value +
    (cover ? "｜俯衝懲罰骰候選 [" + candidates.join("、") + "]" : "") + "：1D100 = " + attack.roll + " → " + attack.level];
  if (defense) lines.push((mode === "fight" ? "反擊 " : weapon.type === "firearm" ? "俯衝躲避 " : "閃避 ") +
    defense.value + "：1D100 = " + defense.roll + " → " + defense.level);
  if (winner === "fault") {
    lines.push("達故障值 " + weapon.fault + "，本次攻擊失效。");
  } else if (winner === "no-hit") {
    lines.push(weapon.type !== "firearm" && defense && mode === "dodge" && successful(defense) && rank(attack) === rank(defense)
      ? "同成功等級，閃避方勝。" : "攻擊未命中。");
  } else {
    const target = winner === "attack" ? state.guard : state.player;
    const expression = winner === "attack" ? state.damage : "1D3";
    const rolls = expression.match(/[+-]?(?:\d*D\d+|半DB|DB|\d+)/giu).map((term) => {
      const dice = /^([+-]?)(\d*)D(\d+)$/iu.exec(term);
      if (!dice) return /DB/iu.test(term) ? term.replace(/半?DB/iu, "0") : term;
      const values = Array.from({ length: Number(dice[2] || 1) }, () => die(Number(dice[3])));
      return dice[1] + values.reduce((sum, value) => sum + value, 0) + "[" + values.join("+") + "]";
    });
    const damage = Math.max(0, rolls.reduce((sum, value) => sum + Number.parseInt(value, 10), 0));
    const old = target.hp;
    target.hp = Math.max(0, target.hp - damage);
    lines.push((winner === "attack" ? state.guard.name : "小雨") + " 承受傷害 " + expression +
      "｜" + rolls.map((term, i) => i && !/^[+-]/u.test(term) ? "+" + term : term).join("") +
      " = " + damage + "，HP " + old + " → " + target.hp + "。");
    const rules = winner === "attack" ? state.attackRules : state.counterRules;
    if (rules === "pulp" && damage > 0 && damage >= Math.ceil(target.max / 2)) {
      lines.push(target.hp ? "Pulp｜請擲 CON 維持清醒。" : damage >= target.max ? "Pulp｜單擊達最大 HP，判定死亡。" : "Pulp｜本次單擊造成瀕死。");
    }
    if (!target.hp) lines.push("HP 歸零；由 KP 確認傷勢與後續處理。");
  }
  say("骰塔", lines.join("\n"));
}

function practiceDamage(raw) {
  const expression = raw.replace(/\s+/gu, "").toUpperCase();
  const term = "(?:[0-9]{0,2}D[1-9][0-9]{0,2}|半?DB|[0-9]{1,3})";
  if (!new RegExp("^" + term + "(?:[+-]" + term + ")*$", "u").test(expression) || expression.length > 70) {
    throw new Error("練習接受骰式相加減，例如 1D3+1+DB 或 2D6+4。範例角色的 DB 是 0。");
  }
  return expression;
}

function afterSearch() {
  return lesson.value === "check" ? "growth" : "hp";
}

function recordLabel(record) {
  return (record.skillName || "未命名檢定") + " " + record.value + "｜1D100 = " + record.roll + " → " + record.level;
}

function markRecord() {
  const record = state.selected;
  record.marked = true;
  const key = record.skillName.normalize("NFKC").toLocaleLowerCase("zh-Hant");
  if (!state.marks.has(key)) state.marks.set(key, record);
  say("骰塔", "已標記「" + record.skillName + " " + record.value + "」的本次成長。");
  return "growth-list";
}

const steps = {
  start: {
    actor: "KP", command: "/trpg session start", prompt: "你是 KP。送出指令，讓玩家自己報名。",
    run() {
      say("骰塔", "【CoC 團務】\n要參團的人請按「加入團務」。");
      return "join-session";
    },
  },
  "join-session": {
    actor: "小雨", prompt: "你是小雨。從團務面板加入。",
    buttons: [["加入團務", () => { say("骰塔", "玩家：小雨"); return "status"; }]],
  },
  status: {
    actor: "小雨", command: "/cc status", prompt: "現在是玩家小雨。先開團務狀態面板。",
    run() { say("骰塔", "團務狀態｜HP —／—"); return "self"; },
  },
  self: {
    actor: "小雨",
    prompt: "在團務面板開啟自己的詳細狀態。",
    buttons: [["查看自己的詳細狀態", () => "init"]],
  },
  init: {
    actor: "小雨",
    prompt: "在你的詳細面板選「初始化未知資源」。",
    buttons: [["初始化未知資源", () => "hp-form"]],
  },
  "hp-form": {
    actor: "小雨", prompt: "在 HP 欄填自己的目前與最大血量。為了後面的扣血練習，示範可填 10/12。",
    fields: [["HP 目前／最大", "例如 10/12"]],
    demo: { "HP 目前／最大": "10/12" },
    run(data) {
      state.player = hitPoints(data["HP 目前／最大"]);
      say("骰塔", "小雨 HP " + state.player.hp + "/" + state.player.max + "，已登記。");
      return lesson.value === "status" ? "hp" : "check";
    },
  },
  check: {
    actor: "小雨", command: "/cc check", prompt: "KP 說「翻書桌，擲偵查」。target 填數值，skill 填名稱，成長面板會沿用兩欄。",
    fields: [["target", "例如 60"], ["note", "例如 翻書桌", undefined, true], ["skill", "例如 偵查", undefined, true]],
    demo: { target: "60", note: "翻書桌", skill: "偵查" },
    run(data) {
      const roll = check(integer(data.target.trim()));
      const record = { ...roll, skillName: data.skill.normalize("NFKC").trim(), marked: false };
      if (canMarkGrowth(record)) state.successes.push(record);
      say("骰塔", recordLabel(record) + "\n一般 " + roll.regular + "｜困難 " + roll.hard + "｜極難 " + roll.extreme + "。這筆檢定已記錄。");
      return successful(roll) ? "success" : "failed";
    },
  },
  success: {
    actor: "小雨",
    prompt: "檢定成功。可再擲一筆，或繼續。收團前用成長面板，就能直接看到本場的成功技能。",
    buttons: [["再擲一筆檢定", () => "check"], ["繼續", afterSearch]],
    demoButton() { return this.buttons[1]; },
  },
  failed: {
    actor: "小雨",
    prompt: "這筆檢定失敗，仍有本場紀錄。你可以再擲一筆檢定，或繼續。",
    buttons: [["再試一次檢定", () => "check"], ["繼續", afterSearch]],
    demoButton() { return this.buttons[1]; },
  },
  "mark-form": {
    actor: "小雨", prompt: "這筆檢定只記了數值。補上技能名稱，骰塔會沿用原技能值。",
    fields: [["技能名稱", "例如 偵查"]],
    demo: { "技能名稱": "偵查" },
    run(data) {
      const name = data["技能名稱"].normalize("NFKC").trim();
      if (!name) throw new Error("請填技能名稱。");
      if (["克蘇魯神話", "信用評級", "信用等級", "信譽"].includes(name)) {
        throw new Error(name + "不取得一般技能成長標記。");
      }
      state.selected.skillName = name;
      return markRecord();
    },
  },
  hp: {
    actor: "小雨", command: "/cc hp", prompt: "小雨中了陷阱。選「傷害」，再輸入這次的傷害量。",
    fields: [["action", "", [["damage", "傷害"], ["heal", "恢復"]]], ["amount", "例如 3"]],
    demo: { action: "damage", amount: "3" },
    run(data) {
      if (data.action !== "damage") throw new Error("這次是受到傷害，請選「傷害」。");
      const damage = integer(data.amount, 1);
      const old = state.player.hp;
      state.player.hp = Math.max(0, old - damage);
      let notice = "";
      if (!state.player.hp && damage > state.player.max) notice = "｜單次傷害超過最大 HP，死亡";
      else if (damage >= Math.ceil(state.player.max / 2)) notice = state.player.hp ? "｜重傷，請擲 CON" : "｜重傷、瀕死";
      else if (!state.player.hp) notice = "｜昏迷";
      say("骰塔", "HP " + old + " → " + state.player.hp + "/" + state.player.max + notice);
      if (lesson.value === "status" || notice) return "complete";
      return "npc";
    },
  },
  npc: {
    actor: "KP", command: "/cc npc", prompt: "守衛進門。替這個 NPC 輸入名字。",
    fields: [["name", "例如 守衛"]],
    demo: { name: "守衛" },
    run(data) {
      if (!data.name.trim()) throw new Error("請填 NPC 名稱。");
      state.guard.name = data.name.trim();
      return "npc-form";
    },
  },
  "npc-form": {
    actor: "KP", prompt: "填 NPC 的血量和戰鬥數值。例：HP 8/8，DEX／MOV／Build 填 50/8/0。",
    fields: [["HP 目前／最大", "例如 8/8"], ["DEX／MOV／Build", "例如 50/8/0"]],
    demo: { "HP 目前／最大": "8/8", "DEX／MOV／Build": "50/8/0" },
    run(data) {
      const hp = hitPoints(data["HP 目前／最大"]);
      const parts = data["DEX／MOV／Build"].split("/").map((part) => part.trim());
      if (parts.length !== 3 || !/^-?\d+$/u.test(parts[2]) || !Number.isSafeInteger(Number(parts[2]))) throw new Error("請填 DEX／MOV／Build，例如 50/8/0。");
      const dex = integer(parts[0]);
      integer(parts[1]);
      Object.assign(state.guard, hp, { dex });
      say("骰塔", "已建立 " + state.guard.name + "，HP " + hp.hp + "/" + hp.max + "。");
      return "combat";
    },
  },
  combat: {
    actor: "KP", command: "/cc combat", prompt: "輸入指令開啟戰鬥準備面板。",
    fields: [["rules", "", [["coc", "CoC 7 版"], ["pulp", "Pulp Cthulhu"]], true]],
    demo: {},
    run(data) {
      const pulp = data.rules === "pulp";
      state.combatRules = pulp ? "pulp" : "coc";
      say("骰塔", "【戰鬥｜準備】\n規則：" + (pulp ? "Pulp Cthulhu（玩家英雄傷勢）" : "CoC 7 版") +
        "\n要出手的玩家請按「加入戰鬥」。\n" + state.guard.name + "｜尚未準備");
      if (pulp) say("KP", "正式團務先登記 Pulp 角卡的 HP。這個範例練習武器準備和攻防操作。");
      return "join-combat";
    },
  },
  "join-combat": {
    actor: "小雨", prompt: "這場小雨要參戰。在公開面板加入戰鬥。",
    buttons: [["加入戰鬥", () => { say("骰塔", "小雨｜尚未準備"); return "personal-prep"; }]],
  },
  "personal-prep": {
    actor: "小雨", prompt: "玩家在公開面板打開自己的準備。",
    buttons: [["設定自己的準備", () => "prepare"]],
  },
  prepare: {
    actor: "小雨",
    get prompt() { return "個人準備｜DEX " + (state.dex ?? "未填") + "｜武器欄 1：" + (state.weaponSlot?.name ?? "無"); },
    get buttons() {
      return [["DEX／同值技能", () => "dex-form"], ["新增武器資料", () => "weapon-preset"],
        ...(state.weapon ? [["武器欄 1", () => "weapon-slot"]] : []),
        ["準備完成", () => {
          if (state.dex === undefined || !state.weaponSlot) {
            status.textContent = "這次練習請先填 DEX 並將武器放進欄 1。";
            return;
          }
          say("骰塔", "小雨已準備完成。");
          return "npc-ready";
        }]];
    },
    demoButton() { return this.buttons[state.dex === undefined ? 0 : !state.weapon ? 1 : !state.weaponSlot ? 2 : 3]; },
  },
  "dex-form": {
    actor: "小雨", prompt: "輸入角色卡的 DEX。",
    fields: [["DEX", "例如 70"], ["DEX 同值技能", "例如 60", undefined, true]],
    demo: { DEX: "70", "DEX 同值技能": "60" },
    run(data) {
      const dex = integer(data.DEX.trim());
      const tie = data["DEX 同值技能"].trim();
      if (dex === state.guard.dex && !tie) throw new Error("和 NPC 的 DEX 相同時，請填同值技能。");
      state.tie = tie ? integer(tie) : 0;
      state.dex = dex;
      return "prepare";
    },
  },
  "weapon-preset": {
    actor: "小雨", prompt: "選擇武器範本，下一步可以修改預填資料。",
    fields: [["武器範本", "", WEAPON_PRESETS.map((preset) => [preset.id, preset.name])]],
    demo: { "武器範本": "fist" },
    run(data) { state.preset = findWeaponPreset(data["武器範本"]); return "weapon-form"; },
  },
  "weapon-form": {
    actor: "小雨",
    get prompt() { return state.preset.note ?? "按角卡調整技能值，名稱和其他欄位也可以改。練習角色 DB 為 0。"; },
    get fields() {
      const { id, name, damage, type, capacity, fault } = state.preset;
      return [["武器名稱", "例如 拳頭", undefined, false, id === "custom" ? "" : name.split("｜").at(-1)],
        ["相關技能名稱:數值", "例如 格鬥（鬥毆）:60", undefined, false, presetSkill(state.preset)],
        ["傷害骰式", "例如 1D3+DB", undefined, false, damage],
        ["類型", "", Object.entries(WEAPON_TYPES), false, type],
        ["容量／故障值", "例如 6/100", undefined, true, capacity || fault ? (capacity ?? "") + "/" + (fault ?? "") : ""]];
    },
    demo: { "武器名稱": "拳頭", "相關技能名稱:數值": "格鬥（鬥毆）:60", "傷害骰式": "1D3+DB", "類型": "melee", "容量／故障值": "" },
    run(data) {
      const name = data["武器名稱"].trim();
      const skill = /^(.+?)[:：]\s*(\d+)$/u.exec(data["相關技能名稱:數值"].trim());
      if (!name || !skill) throw new Error("請填武器名稱與技能名稱:數值。");
      const damage = data["傷害骰式"].trim().split("/").map(practiceDamage);
      const [, fault] = (data["容量／故障值"] ?? "").split("/");
      state.weapon = { name, skill: skill[1], value: integer(skill[2]), damage, type: data["類型"], fault: fault ? integer(fault.trim(), 1, 100) : undefined };
      say("骰塔", "已新增「" + name + "」。在武器欄 1 選取後即可用來攻擊。");
      return "prepare";
    },
  },
  "weapon-slot": {
    actor: "小雨", prompt: "從武器欄的下拉選單選剛新增的武器。",
    get fields() { return [["武器欄 1", "", [["weapon", state.weapon.name]]]]; },
    demo: { "武器欄 1": "weapon" },
    run() { state.weaponSlot = state.weapon; return "prepare"; },
  },
  "npc-ready": {
    actor: "KP", prompt: "KP 從「KP：設定臨時 NPC」打開守衛的準備面板，確認後按「準備完成」。",
    buttons: [["KP：設定臨時 NPC", () => "npc-prep"]],
  },
  "npc-prep": {
    actor: "KP", prompt: "這位 NPC 已填 DEX。核對數值後按「準備完成」。",
    buttons: [["準備完成", () => { say("骰塔", state.guard.name + " 已準備完成。"); return "battle-start"; }]],
  },
  "battle-start": {
    actor: "KP", prompt: "兩邊都準備好了，KP 在公開面板開戰。順序依 DEX，同值時比戰鬥技能。",
    buttons: [["開始戰鬥", () => {
      state.guardFirst = state.guard.dex > state.dex || state.guard.dex === state.dex && state.tie < 50;
      say("骰塔", "【戰鬥｜第 1 輪】\n目前行動：" + (state.guardFirst ? state.guard.name : "小雨"));
      return state.guardFirst ? "guard-pass" : "target";
    }]],
  },
  "guard-pass": {
    actor: "KP", prompt: "NPC 先行。此情境他先花一個行動觀望。由 KP 按「完成一次行動」。",
    buttons: [["完成一次行動", () => { say("骰塔", "目前行動：小雨"); return "target"; }]],
  },
  target: {
    actor: "小雨",
    prompt: "現在是玩家小雨。從攻擊目標選單選 NPC。",
    buttons: [["選擇攻擊目標", () => "target-form"]],
  },
  "target-form": {
    actor: "小雨", prompt: "從面板選擇這一擊的目標。",
    get fields() { return [["目標", "", [[state.guard.name, state.guard.name]]]]; },
    get demo() { return { "目標": state.guard.name }; },
    run() { return "weapon"; },
  },
  weapon: {
    actor: "小雨",
    get prompt() { return "選擇武器。武器欄 1 已放「" + state.weaponSlot.name + "」。"; },
    get buttons() { return [["1｜" + state.weaponSlot.name, () => "attack-form"]]; },
  },
  "attack-form": {
    actor: "小雨", prompt: "確認本次攻擊；練習使用武器欄內的傷害和技能值。",
    submit: "送出攻擊",
    get fields() {
      const bands = state.weaponSlot.damage;
      return [["本次傷勢規則", "", [["default", "沿用戰鬥設定"], ["coc", "CoC 7 版"], ["pulp", "Pulp Cthulhu"]], true, "default"],
        ...(bands.length > 1 ? [["本次傷害", "", bands.map((band) => [band, band])]] : [])];
    },
    demo: {},
    run(data) {
      const rules = data["本次傷勢規則"] === "default" ? undefined : data["本次傷勢規則"];
      state.attackRules = rules || "coc";
      state.counterRules = rules || state.combatRules;
      state.damage = data["本次傷害"] || state.weaponSlot.damage[0];
      say("骰塔", "待回應：小雨 → " + state.guard.name +
        (rules ? "｜本次 " + (rules === "pulp" ? "Pulp Cthulhu" : "CoC 7 版") : "｜沿用戰鬥設定"));
      return "defend";
    },
  },
  defend: {
    actor: "KP",
    prompt: "現在換 KP 替 NPC 選擇回應。",
    get buttons() {
      const type = state.weaponSlot.type;
      return [[type === "firearm" ? "俯衝躲避" : "閃避", () => "dodge"],
        ...(["firearm", "missile", "thrown"].includes(type)
          ? [["不躲避", () => { doAttack("none"); return state.guardFirst ? "next" : "done"; }]]
          : [["反擊", () => "fight"]])];
    },
  },
  dodge: {
    actor: "KP", prompt: "填 NPC 的閃避技能值，送出後會擲雙方的骰。",
    fields: [["閃避技能值", "例如 40"]],
    demo: { "閃避技能值": "40" },
    run(data) { doAttack("dodge", data["閃避技能值"]); return state.guardFirst ? "next" : "done"; },
  },
  fight: {
    actor: "KP", prompt: "填 NPC 的反擊技能值。反擊傷害在這個範例用 1D3。",
    fields: [["反擊技能值", "例如 50"]],
    demo: { "反擊技能值": "50" },
    run(data) { doAttack("fight", data["反擊技能值"]); return state.guardFirst ? "next" : "done"; },
  },
  done: {
    actor: "KP",
    prompt: "範例中 NPC 不再攻擊。由 KP 按「完成一次行動」。",
    buttons: [["完成一次行動", () => "next"]],
  },
  next: {
    actor: "KP", command: "/cc combat", prompt: "全員完成。在 action 選「下一回合」。",
    fields: [["action", "", [["next", "下一回合"]]]],
    demo: { action: "next" },
    run() { return "round-options"; },
  },
  "round-options": {
    actor: "KP",
    get prompt() {
      return state.reinforcements.length ? "待加入：" + state.reinforcements.map((monster) => monster.name).join("、") : "下一輪要新增怪物嗎？";
    },
    get buttons() {
      const queued = state.reinforcements.length > 0;
      const advance = (monsters) => {
        const order = [{ name: "小雨", dex: state.dex }, state.guard, ...monsters].sort((a, b) => b.dex - a.dex);
        say("骰塔", "第 2 輪開始\n" + (monsters.length ? "新加入：" + monsters.map((monster) => monster.name).join("、") + "\n" : "") +
          "行動順序：" + order.map((participant) => participant.name).join(" → "));
        return lesson.value === "npc" ? "complete" : "combat-end";
      };
      return [[queued ? "帶入怪物並開始下一輪" : "不新增，開始下一輪", () => advance(state.reinforcements)],
        [queued ? "再新增怪物" : "新增怪物", () => "round-monster"],
        ...(queued ? [["不帶入，開始下一輪", () => advance([])]] : [])];
    },
  },
  "round-monster": {
    actor: "KP", prompt: "輸入增援怪物的名稱、HP 和 DEX。也可以練習填體格與近戰攻擊。",
    fields: [["怪物名稱", "例如 食屍鬼"], ["HP 目前／最大", "例如 10/10"], ["DEX", "例如 75"],
      ["體格 Build", "例如 1", undefined, true], ["近戰攻擊", "例如 爪擊:55:1D6", undefined, true]],
    run(data) {
      const name = data["怪物名稱"].trim();
      if (!name || name.length > 100) throw new Error("請填怪物名稱，最多 100 字。");
      const hp = hitPoints(data["HP 目前／最大"]);
      const dex = integer(data.DEX.trim());
      const build = data["體格 Build"]?.trim();
      if (build && (!/^-?\d+$/u.test(build) || Number(build) < -100 || Number(build) > 999)) throw new Error("體格請填 -100 到 999 之間的整數。");
      const attack = data["近戰攻擊"]?.trim();
      if (attack) {
        const parts = attack.split(/[：:]/u).map((part) => part.trim());
        if (parts.length !== 3 || !parts[0] || /DB/iu.test(parts[2])) throw new Error("攻擊請填名稱:技能值:傷害，例如 爪擊:55:1D6。");
        integer(parts[1]);
        practiceDamage(parts[2]);
      }
      state.reinforcements.push({ name, ...hp, dex });
      return "round-options";
    },
  },
  "combat-end": {
    actor: "KP", command: "/cc combat", prompt: "戰鬥告一段落。在 action 選「結束」。",
    fields: [["action", "", [["end", "結束"]]]],
    demo: { action: "end" },
    run() { say("骰塔", "戰鬥結束。"); return "growth"; },
  },
  growth: {
    actor: "小雨", command: "/cc growth", prompt: "小雨打開成長面板，骰塔會直接列出本場的成功技能。",
    run() {
      say("骰塔", "本場成功技能紀錄\n" + (state.successes.map(recordLabel).join("\n") || "目前沒有符合成長條件的成功紀錄。"));
      return state.successes.length ? "growth-list" : "growth-empty";
    },
  },
  "growth-list": {
    actor: "小雨", prompt: "從本場成功技能紀錄選一筆，或開始結算已標記的技能。", submit: "選取紀錄",
    get fields() {
      const choices = state.successes.flatMap((record, index) => record.marked ? [] : [[String(index), recordLabel(record)]]);
      return choices.length ? [["本場成功技能", "", choices]] : undefined;
    },
    get demo() { return { "本場成功技能": String(state.successes.findIndex((record) => !record.marked)) }; },
    demoButton() { return this.fields ? undefined : this.buttons[0]; },
    get buttons() {
      return state.marks.size ? [["開始成長", () => {
        for (const { skillName, value } of state.marks.values()) {
          const roll = die(100);
          const gain = growthSucceeds(value, roll) ? die(10) : 0;
          say("骰塔", skillName + "｜1D100 = " + roll + (gain
            ? "｜1D10 = " + gain + "｜技能值 " + value + " → " + (value + gain)
            : "｜未成長，技能值 " + value));
        }
        return lesson.value === "check" ? "complete" : "end";
      }]] : [["略過成長", () => lesson.value === "check" ? "complete" : "end"]];
    },
    run(data) {
      state.selected = state.successes[Number(data["本場成功技能"])];
      return "confirm-record";
    },
  },
  "confirm-record": {
    actor: "小雨",
    get prompt() { return recordLabel(state.selected); },
    get buttons() {
      return [["標記選定紀錄", () => state.selected.skillName ? markRecord() : "mark-form"],
        ["返回成功紀錄", () => "growth-list"]];
    },
  },
  "growth-empty": {
    actor: "小雨",
    prompt: "本場沒有符合成長條件的成功紀錄。",
    buttons: [["繼續", () => lesson.value === "check" ? "complete" : "end"]],
  },
  end: {
    actor: "KP", command: "/trpg session end", prompt: "先確認玩家都結算完成長，再結束團務。",
    run() { say("骰塔", "結束團務確認｜本場檢定和成長標記將清除。"); return "confirm-end"; },
  },
  "confirm-end": {
    actor: "KP",
    prompt: "按下確認後，這場練習就結束。",
    buttons: [["確認結束團務", () => { say("骰塔", "團務已結束。"); return "complete"; }]],
  },
  complete: { prompt: "練習完成。可以重新練習，或從上方換一個情境。" },
};

function reset(focus = false) {
  for (const option of lesson.options) {
    option.disabled = perspective.value === "kp" && (option.value === "status" || option.value === "check");
  }
  if (lesson.selectedOptions[0].disabled) lesson.value = "start";
  state = { player: { hp: 10, max: 12 }, guard: {}, reinforcements: [], successes: [], marks: new Map() };
  chat.replaceChildren();
  results.hidden = true;
  show(lesson.value, focus);
}

function formatInput(data) {
  const values = Object.entries(data).filter(([name, value]) => name !== "command" && value.trim());
  return current.command ? [current.command, ...values.map(([name, value]) => name + ":" + value)].join(" ")
    : values.map(([name, value]) => name + "：" + value).join("｜");
}

commandInput.addEventListener("input", updateComposer);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (current.command && normalize(commandInput.value) !== current.command) {
    status.textContent = "請在指令欄輸入 " + current.command + "，也可以從建議選單選取。";
    return;
  }
  const data = Object.fromEntries(new FormData(form));
  submittedLine = [current.actor, formatInput(data)];
  try {
    const next = current.run(data);
    if (submittedLine) appendMessage(...submittedLine);
    submittedLine = undefined;
    show(next);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    submittedLine = undefined;
  }
});
lesson.addEventListener("change", () => reset());
perspective.addEventListener("change", () => reset());
practice.querySelector("[data-reset]").addEventListener("click", () => reset(true));
reset();
practice.querySelector("[data-practice-ui]").hidden = false;

const hpForm = document.querySelector("#hp-practice");
const hpAction = hpForm.elements.namedItem("action");
const hpValue = hpForm.elements.namedItem("hp");
const hpAmount = hpForm.elements.namedItem("amount");
const firstChange = hpForm.elements.namedItem("first");
const hpPreview = hpForm.querySelector(".hp-preview");

hpAction.addEventListener("change", () => {
  const initializing = hpAction.value === "init";
  hpAmount.disabled = initializing;
  firstChange.closest("label").hidden = initializing;
  if (initializing) firstChange.checked = false;
});

hpForm.addEventListener("input", () => {
  hpPreview.hidden = true;
});

hpForm.addEventListener("submit", (event) => {
  event.preventDefault();
  let hp;
  try { hp = hitPoints(hpValue.value); } catch {
    hpPreview.hidden = false;
    hpPreview.textContent = "請輸入「目前／最大 HP」，例如 10/12。最大值至少 1，目前值可為 0 或超過最大值。";
    return;
  }
  const { hp: current, max } = hp;
  const action = hpAction.value;
  let preview;
  if (action === "init") {
    preview = `Discord：選 /cc status →「查看自己的詳細狀態」→「初始化未知資源」。\nHP 欄填 ${current}/${max} 後送出。`;
  } else {
    const amount = hpAmount.valueAsNumber;
    if (!Number.isSafeInteger(amount) || amount < 1) {
      preview = "變動量請填正整數，例如 3。";
    } else {
      const damage = action === "damage";
      const next = damage ? Math.max(0, current - amount) : current + Math.min(Math.max(0, max - current), amount);
      const baseline = firstChange.checked ? ` current:${current} max:${max}` : "";
      const fields = firstChange.checked ? `，current 填 ${current}，max 填 ${max}` : "";
      preview = `/cc hp action:${action} amount:${amount}${baseline}\nDiscord 欄位：action 選「${damage ? "傷害" : "恢復"}」，amount 填 ${amount}${fields}。\n基本 HP 試算：${current}/${max} → ${next}/${max}。實際指令也會依角色狀態處理重傷或瀕死。`;
    }
  }
  hpPreview.hidden = false;
  hpPreview.textContent = preview;
});
hpForm.hidden = false;
