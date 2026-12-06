import { appendPracticeMessage } from "/commands/practice-ui.js";
import { adjustedCocTarget, formatCocTarget, parseCocModifier, canMarkGrowth, classifyCocCheck, growthSucceeds, meleeWinner, rank, rollCocPercentile, successful } from "./check-rules.js";
import { WEAPON_TYPES, findWeaponPreset, presetSkill } from "./weapon-presets.js";
import { WEAPON_PRESETS } from "./weapon-data.js";
import { chineseInstruction, fieldLabel } from "/commands/command-language.js";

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

const practiceMonsters = [
  { id: "guard", name: "守衛", alias: "guard", hp: "8/8", dex: "50", build: "0/1", attack: "棍擊:50:1D6" },
  { id: "hunter", name: "獵犬", alias: "hound", hp: "10/10", dex: "75", build: "1/1", attack: "撕咬:55:1D6" },
];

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
  return appendMessage(name, text);
}

function appendMessage(name, text) {
  results.hidden = false;
  return appendPracticeMessage(chat, name, text);
}

function editPanel(panel, text) {
  panel.lastChild.textContent = "\n" + text;
}

function refreshSignup() {
  editPanel(state.signup, "【CoC 團務】\n玩家（" + (state.joined ? "1）：小雨" : "0）：尚未有人加入"));
}

function refreshCombat(round, detail) {
  const actors = [state.guard, ...state.reinforcements].filter(({ name }) => name)
    .map(({ name, dex, hp, max }) => name + "｜DEX " + dex + "｜HP " + hp + "/" + max);
  if (state.combatJoined) {
    const hp = state.combatHpConfirmed ? state.player.hp + "/" + state.player.max : "待確認";
    const ready = round ? "" : state.playerReady ? "｜準備完成" : "｜尚未準備";
    actors.unshift("小雨｜DEX " + (state.dex ?? "待補") + "｜HP " + hp + ready);
  }
  const title = round ? "第 " + round + " 輪" : "準備";
  editPanel(state.combat, ["【戰鬥｜" + title + "】", "規則：" + (state.combatRules === "pulp" ? "Pulp Cthulhu" : "CoC 7 版"), ...actors, detail].filter(Boolean).join("\n"));
}

function editPersonal(notice = "") {
  const hp = state.combatHpConfirmed ? state.player.hp + "/" + state.player.max : "未填";
  const content = "【個人準備】｜DEX " + (state.dex ?? "未填") + "｜HP " + hp + "｜武器欄 1：" + (state.weaponSlot?.name ?? "無") + (notice ? "\n" + notice : "");
  if (state.personal) editPanel(state.personal, content);
  else state.personal = say("骰塔（僅小雨可見）", content);
}

function openMonsterOptions(mode) {
  state.monsterMode = mode;
  state.monsterQuery = "";
  state.monsterPreset = undefined;
  if (mode === "round") state.monsterMenu = undefined;
  updateMonsterOptions();
  return "monster-options";
}

function updateMonsterOptions() {
  const titles = state.reinforcements.map(({ name }) => name);
  const text = state.monsterMode === "prepare" ? "【KP 準備怪物】\n可手填或搜尋練習範本。" + (state.guard.name ? "\n已加入 " + state.guard.name + "。" : "")
    : "【下一輪】\n" + (titles.length ? "待加入：" + titles.join("、") : "下一輪要新增怪物嗎？");
  if (state.monsterMenu) editPanel(state.monsterMenu, text);
  else state.monsterMenu = say("骰塔（僅 KP 可見）", text);
}

function makeField([name, example, options, optional = false, initial = ""]) {
  const label = document.createElement("label");
  label.textContent = fieldLabel(name, current?.command) + (optional ? "（選填）" : "");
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
      if (!current.inline) appendMessage(current.actor, label);
      id = handler();
    } else {
      const demo = current.demo ?? {};
      const heading = formatInput(demo);
      if (heading && !current.inline) appendMessage(current.actor, heading);
      id = current.run(demo);
    }
  }
  status.textContent = chineseInstruction(current.prompt);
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
  const parts = raw.split(/[/／]/u).map((part) => part.trim());
  if (parts.length !== 2) throw new Error("HP 請填目前／最大，例如 10/12。");
  return { hp: integer(parts[0], 0, Number.MAX_SAFE_INTEGER), max: integer(parts[1], 1, Number.MAX_SAFE_INTEGER) };
}

function check(value) {
  return classifyCocCheck(value, die(100));
}

function declarePracticeAttack(rules, damage) {
  state.attackRules = rules || "coc";
  state.counterRules = rules || state.combatRules;
  state.damage = damage || state.weaponSlot.damage[0];
  refreshCombat(1, "待回應：小雨 → " + state.guard.name + "｜" + state.weaponSlot.name + "｜" + state.damage +
    (rules ? "｜本次 " + (rules === "pulp" ? "Pulp Cthulhu" : "CoC 7 版") : ""));
  return "defend";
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
    if (/DB/iu.test(expression)) lines.push("傷害來源：" + expression + "｜練習角色傷害加值（DB）0。");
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
  refreshCombat(1, "【最近結果】\n" + lines.join("\n"));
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
  return (record.characterName ? record.characterName + "｜" : "") + (record.skillName || "未命名檢定") + " " + formatCocTarget(record.baseValue ?? record.value, record.modifier ?? 0) + "｜" + record.dice + " → " + record.level;
}

function markRecord() {
  const record = state.selected;
  record.marked = true;
  const key = record.skillName.normalize("NFKC").toLocaleLowerCase("zh-Hant");
  const baseValue = record.baseValue ?? record.value;
  if (!state.marks.has(key)) state.marks.set(key, { ...record, value: baseValue });
  say("骰塔", "已標記「" + record.skillName + " " + baseValue + "」的本次成長。");
  return "growth-list";
}

function buffPanel() {
  state.buffPanel = say("骰塔（僅小雨可見）", "【公開效果管理】\n目前沒有登記的效果。");
  state.buffPanel.hidden = perspective.value === "kp";
}

const steps = {
  "short-check": {
    actor: "小雨", command: "cc 偵查 -50",
    prompt: "本頻道已選小雨的角卡，偵查 80。KP 說這次減 50。像在 Discord 聊天一樣直接輸入 cc 偵查 -50，不用先 /wake。",
    run() {
      const result = check(30);
      say("骰塔", "小雨｜偵查 80 − 50 = 30\n1D100 = " + result.roll + " → " + result.level + "\n一般 30｜困難 15｜極難 6\n原技能值仍是 80；這次修正不回寫角卡。");
      return "complete";
    },
  },
  "short-san": {
    actor: "小雨", command: "sc 0/1d6",
    prompt: "小雨目前理智 70。輸入 sc 0/1d6，自動讀角色理智；成功損失 0，失敗損失 1D6。",
    run() {
      const result = check(70), loss = successful(result) ? 0 : result.level === "大失敗" ? 6 : die(6);
      state.san = 70 - loss;
      say("骰塔", "小雨｜SAN 70\n1D100 = " + result.roll + " → " + result.level + "\nSAN：70 − " + loss + " = " + state.san + "\n已記住剩餘理智；下一次不需重填。Google 角卡保持唯讀。");
      return "short-san-manual";
    },
  },
  "short-san-manual": {
    actor: "小雨", command: "sc 60 0/1d6",
    prompt: "示範手動更正：輸入 sc 60 0/1d6。和目前紀錄不同時，骰塔會先請你確認。",
    run() {
      state.sanPanel = say("骰塔", "目前紀錄 " + state.san + "，手填 60。確認前不擲骰。");
      return "short-san-confirm";
    },
  },
  "short-san-confirm": {
    actor: "小雨", inline: true, prompt: "可確認更正或取消。兩者都更新這則訊息，不新增結果訊息。",
    buttons: [["確定使用 60", () => {
      const result = check(60), loss = successful(result) ? 0 : result.level === "大失敗" ? 6 : die(6);
      state.san = 60 - loss;
      editPanel(state.sanPanel, "已確認起始理智 60\n1D100 = " + result.roll + " → " + result.level + "\nSAN：60 − " + loss + " = " + state.san);
      return "complete";
    }], ["取消", () => { editPanel(state.sanPanel, "已取消，尚未擲骰。"); return "complete"; }]],
  },
  utility: {
    actor: "小雨", command: "/cc combat", prompt: "假設戰鬥已開始，小雨已加入並準備完成。先輸入 /cc combat 取回同一張戰鬥面板。",
    run() { state.utilityPanel = say("骰塔", "【戰鬥｜第 1 輪】\n小雨｜HP 7/12\n目前行動：小雨"); return "utility-open"; },
  },
  "utility-open": {
    actor: "小雨", inline: true, prompt: "這一輪想施展催眠或急救，不是攻擊。按「技能／治療」。",
    buttons: [["技能／治療", () => "utility-form"]],
  },
  "utility-form": {
    actor: "小雨", inline: true, fields: [["技能名稱", "", [["催眠", "催眠"], ["急救", "急救"]]]],
    demo: { "技能名稱": "急救" }, prompt: "選一項試試。這裡角卡催眠 60、急救 50，值已知就不必重填；治療對象留空為自己。",
    run(data) {
      const healing = data["技能名稱"] === "急救", value = healing ? 50 : 60, result = check(value);
      editPanel(state.utilityPanel, "【戰鬥｜第 1 輪】\n小雨｜HP " + (healing && successful(result) ? "8" : "7") + "/12\n" + data["技能名稱"] + " " + value + "｜1D100 = " + result.roll + " → " + result.level +
        (healing ? "\nCoC 急救成功恢復 1 HP；同次傷害不能重複成功急救。" : "\n催眠效果由 KP 裁定。") + "\n目前行動仍是小雨，不自動切回合。");
      return "complete";
    },
  },
  "buff-standalone": {
    actor: "小雨", command: "/cc buff",
    prompt: "你在跑團前試算一個陷阱。角色 HP 是 10/12，中了陷阱扣 1D4 HP。直接輸入 /cc buff。",
    run() {
      state.buffPanel = say("骰塔（僅小雨可見）", "【效果試算】\n可填效果骰式和角色目前值。");
      return "buff-standalone-open";
    },
  },
  "buff-standalone-open": {
    actor: "小雨", inline: true, prompt: "按「套用一次」填試算資料。",
    buttons: [["套用一次", () => "buff-standalone-form"]],
  },
  "buff-standalone-form": {
    actor: "小雨", inline: true, submit: "送出表單",
    prompt: "骰式填 -1D4，資源選 HP，基準填 10/12。看看結果和剩餘 HP。",
    fields: [["效果骰式", "例如 -1D4"], ["作用資源", "", [["HP", "HP"]]], ["目前／最大", "例如 10/12"]],
    run(data) {
      if (data["效果骰式"].trim().toUpperCase() !== "-1D4") throw new Error("這題請填 -1D4。");
      const baseline = hitPoints(data["目前／最大"]);
      const rolled = die(4);
      editPanel(state.buffPanel, "【效果試算】\n本次擲骰：-1D4 = -" + rolled
        + "\nHP " + baseline.hp + " → " + Math.max(0, baseline.hp - rolled) + "／" + baseline.max);
      return "complete";
    },
  },
  "buff-travel": {
    actor: "小雨", command: "/cc buff",
    prompt: "探索途中，你碰到有毒的機關，現在 HP 10/12。KP 說離開房間時扣 1D4 HP。先開效果管理。",
    run() {
      state.buffCombat = say("骰塔", "【調查員狀態】\n小雨｜HP 10/12");
      buffPanel();
      return "buff-add";
    },
  },
  buff: {
    actor: "小雨", command: "/cc buff",
    prompt: "你是小雨。戰鬥第 1 輪踩到毒刺，目前 HP 10/12。KP 說中毒每兩輪扣 1D4 HP。先開效果管理。",
    run() {
      state.buffCombat = say("骰塔", "【戰鬥｜第 1 輪】\n小雨｜HP 10/12");
      buffPanel();
      return "buff-add";
    },
  },
  "buff-add": {
    actor: "小雨", inline: true, prompt: "在私密的效果管理面板按「新增效果」。",
    buttons: [["新增效果", () => "buff-form"]],
  },
  "buff-form": {
    actor: "小雨", inline: true, submit: "送出表單",
    get prompt() {
      const frequency = lesson.value === "buff-travel" ? "頻率填 0，等劇情到了再手動套用。" : "頻率填 2，按戰鬥輪次結算。";
      return "對象留空代表自己。效果骰式填 -1D4，選 HP，備註填中毒。" + frequency;
    },
    get fields() { return [["效果骰式", "例如 -1D4"], ["作用資源", "", [["HP", "HP"], ["none", "無（只提示）"]]],
      ["效果名稱／備註", "例如 中毒", undefined, true], ["每幾輪觸發", lesson.value === "buff-travel" ? "0 代表只手動" : "例如 2"]]; },
    get demo() { return { "效果骰式": "-1D4", "作用資源": "HP", "效果名稱／備註": "中毒", "每幾輪觸發": lesson.value === "buff-travel" ? "0" : "2" }; },
    run(data) {
      const expression = data["效果骰式"].trim().toUpperCase();
      if (expression !== "-1D4") throw new Error("這題的效果骰式請填 -1D4。");
      const traveling = lesson.value === "buff-travel";
      const every = integer(data["每幾輪觸發"], 0, 999);
      if (every !== (traveling ? 0 : 2)) throw new Error(traveling ? "這題請填 0，代表只手動。" : "這題請填 2，等進入第 2、4 輪時觸發。");
      state.buffEffect = { expression, every, resource: data["作用資源"], name: data["效果名稱／備註"].trim() || "未命名效果" };
      state.buffRound = 1;
      editPanel(state.buffPanel, "【公開效果管理】\n" + state.buffEffect.name + "｜" + expression + "｜" + (traveling ? "只手動" : "每 2 輪"));
      return traveling ? "buff-travel-timing" : "buff-next";
    },
  },
  "buff-travel-timing": {
    actor: "KP", prompt: "你是 KP。調查員離開房間，到了約定的中毒時機。",
    buttons: [["宣告毒發", () => "buff-select"]],
  },
  "buff-apply": {
    actor: "小雨", inline: true, prompt: "選到中毒後，按「套用一次」。看看狀態面板和剛才的 HP 有什麼差別。",
    buttons: [["套用一次", () => {
      const before = state.player.hp;
      const rolled = die(4);
      if (state.buffEffect.resource === "HP") state.player.hp = Math.max(0, before - rolled);
      const detail = "本次擲骰：-1D4 = -" + rolled
        + (state.buffEffect.resource === "HP" ? "\nHP " + before + " → " + state.player.hp : "\n只提示，資源未改變。");
      editPanel(state.buffPanel, "【公開效果管理】\n" + state.buffEffect.name + "\n" + detail);
      editPanel(state.buffCombat, "【調查員狀態】\n小雨｜HP " + state.player.hp + "/12");
      state.buffManuallyApplied = true;
      return "buff-remove";
    }]],
  },
  "buff-next": {
    actor: "KP", inline: true,
    get prompt() { return "你是 KP。第 " + state.buffRound + " 輪的行動都完成了，按戰鬥面板的「下一回合」。"; },
    buttons: [["下一回合", () => "buff-advance"]],
  },
  "buff-advance": {
    actor: "KP", inline: true,
    prompt: "這輪沒有增援。按「不新增，開始下一輪」，看戰鬥面板有沒有扣血。",
    buttons: [["不新增，開始下一輪", () => {
      state.buffRound++;
      const before = state.player.hp;
      const effect = state.buffEffect;
      let detail = "效果已解除，本輪 HP 維持不變。";
      if (effect && state.buffRound % effect.every === 0) {
        const rolled = die(4);
        if (effect.resource === "HP") state.player.hp = Math.max(0, before - rolled);
        detail = effect.name + "｜-1D4 = -" + rolled
          + (effect.resource === "HP" ? "\nHP " + before + " → " + state.player.hp : "｜只提示，HP 維持不變。");
      } else if (effect) detail = "這輪沒有觸發「" + effect.name + "」。";
      editPanel(state.buffCombat, "【戰鬥｜第 " + state.buffRound + " 輪】\n小雨｜HP " + state.player.hp + "/12\n" + detail);
      if (state.buffRound === 2) return "buff-next";
      return state.buffRound === 3 ? "buff-reopen" : "complete";
    }]],
  },
  "buff-reopen": {
    actor: "小雨", command: "/cc buff",
    prompt: "第 3 輪沒有扣血。小雨已解毒，重新開效果管理，把中毒刪除。",
    run() { editPanel(state.buffPanel, "【公開效果管理】\n仍有「" + state.buffEffect.name + "」，可選取後刪除。"); return "buff-select"; },
  },
  "buff-select": {
    actor: "小雨", inline: true, submit: "選擇效果",
    prompt: "從效果清單選擇剛建立的效果。",
    get fields() { return [["效果", "", [["selected", state.buffEffect.name]]]]; },
    demo: { "效果": "selected" },
    run() { return lesson.value === "buff-travel" && !state.buffManuallyApplied ? "buff-apply" : "buff-remove"; },
  },
  "buff-remove": {
    actor: "小雨", inline: true,
    get prompt() { return lesson.value === "buff-travel" ? "解毒後按「刪除」，讓你以後不會誤選這個效果。" : "按「刪除」。下一輪本來會觸發，等 KP 推進確認。"; },
    buttons: [["刪除", () => {
      state.buffEffect = undefined;
      editPanel(state.buffPanel, "【公開效果管理】\n已刪除選定效果。");
      return lesson.value === "buff-travel" ? "complete" : "buff-next";
    }]],
  },
  start: {
    actor: "KP", command: "/trpg session start", prompt: "你是 KP。送出指令，讓玩家自己報名。",
    run() {
      state.signup = say("骰塔", "");
      refreshSignup();
      return "join-session";
    },
  },
  "join-session": {
    actor: "小雨", inline: true, prompt: "你是小雨。按「加入團務」或「退出團務」看同一張面板更新。",
    get buttons() {
      return [["加入團務", () => { state.joined = true; refreshSignup(); return "join-session"; }],
        ["退出團務", () => { state.joined = false; refreshSignup(); return "join-session"; }],
        ...(state.joined ? [["繼續", () => "status"]] : [])];
    },
    demoButton() { return this.buttons[state.joined ? 2 : 0]; },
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
    actor: "小雨", command: "/cc check", prompt: "KP 說「翻書桌，擲偵查」。target 填原值，skill 填名稱；modifier 可填 +20、-20 或 20，純數字視為加值。成長沿用原技能值。",
    fields: [["target", "例如 60"], ["note", "例如 翻書桌", undefined, true], ["skill", "例如 偵查", undefined, true],
      ["modifier", "+20、-20 或 20；不填為 0", undefined, true],
      ["bonus", "", [["0", "普通"], ["1", "獎勵骰 1 顆"], ["2", "獎勵骰 2 顆"], ["-1", "懲罰骰 1 顆"], ["-2", "懲罰骰 2 顆"]], true, "0"]],
    demo: { target: "60", note: "翻書桌", skill: "偵查" },
    run(data) {
      const bonus = Number(data.bonus ?? 0);
      const baseValue = integer(data.target.trim());
      const modifier = parseCocModifier(data.modifier);
      const { result: roll, text: dice } = rollCocPercentile(adjustedCocTarget(baseValue, modifier), bonus, {
        integer: (min, max) => min - 1 + die(max - min + 1),
      });
      const record = { ...roll, characterName: "小雨", baseValue, modifier, bonus, dice, skillName: data.skill.normalize("NFKC").trim(), marked: false };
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
      state.combat = say("骰塔", "");
      refreshCombat();
      return "prepare-monster";
    },
  },
  "prepare-monster": {
    actor: "KP", inline: true, prompt: "開戰前由 KP 準備第一隻怪物。",
    buttons: [["KP 準備怪物", () => openMonsterOptions("prepare")]],
  },
  "join-combat": {
    actor: "小雨", inline: true, prompt: "小雨可加入或退出。要參戰時，再按「設定自己的準備」。",
    get buttons() {
      return [["加入戰鬥", () => { state.combatJoined = true; refreshCombat(); return "join-combat"; }],
        ["退出戰鬥", () => { state.combatJoined = false; state.combatHpConfirmed = false; state.playerReady = false; refreshCombat(); return "join-combat"; }],
        ...(state.combatJoined ? [["設定自己的準備", () => { editPersonal(); return "prepare"; }]] : [])];
    },
    demoButton() { return this.buttons[state.combatJoined ? 2 : 0]; },
  },
  prepare: {
    actor: "小雨", inline: true,
    prompt: "先確認自己的目前／最大 HP 和 DEX，再完成準備。",
    get buttons() {
      return [["填寫 HP／DEX", () => "combat-setup"], ["武器管理", () => "weapon-preset"],
        ...(state.weapon ? [["武器欄 1", () => "weapon-slot"]] : []),
        ["準備完成", () => {
          if (state.dex === undefined || !state.combatHpConfirmed || !state.weaponSlot) {
            status.textContent = "這次練習請先填目前／最大 HP 和 DEX，再把武器放進欄 1。";
            return;
          }
          state.playerReady = true;
          editPersonal("已鎖定。");
          refreshCombat();
          return "battle-start";
        }],
        ...(state.weapon ? [["移除已登記的武器", () => {
          state.weapon = undefined;
          state.weaponSlot = undefined;
          editPersonal("已移除武器，武器欄 1 已清空。");
          return "prepare";
        }]] : [])];
    },
    demoButton() { return this.buttons[!state.combatHpConfirmed ? 0 : !state.weapon ? 1 : !state.weaponSlot ? 2 : 3]; },
  },
  "combat-setup": {
    actor: "小雨", inline: true, prompt: "輸入角色目前／最大 HP 和角卡上的 DEX。",
    get fields() {
      return [["目前 HP／最大 HP", "例如 10/12", undefined, false, state.player.max === undefined ? "" : state.player.hp + "/" + state.player.max],
        ["DEX", "例如 70", undefined, false, state.dex?.toString()],
        ["DEX 同值技能", "例如 60", undefined, true, state.tie?.toString()]];
    },
    demo: { "目前 HP／最大 HP": "10/12", DEX: "70", "DEX 同值技能": "60" },
    run(data) {
      const hp = hitPoints(data["目前 HP／最大 HP"]);
      const dex = integer(data.DEX.trim());
      const tie = data["DEX 同值技能"].trim();
      if (dex === state.guard.dex && !tie) throw new Error("和 NPC 的 DEX 相同時，請填同值技能。");
      state.tie = tie ? integer(tie) : 0;
      state.dex = dex;
      state.player = hp;
      state.combatHpConfirmed = true;
      editPersonal();
      refreshCombat();
      return "prepare";
    },
  },
  "weapon-preset": {
    actor: "小雨", inline: true, prompt: "選擇武器範本，下一步可以修改預填資料。",
    fields: [["武器範本", "", WEAPON_PRESETS.map((preset) => [preset.id, preset.name])]],
    demo: { "武器範本": "fist" },
    run(data) {
      state.preset = findWeaponPreset(WEAPON_PRESETS, data["武器範本"]);
      if (!state.preset) throw new Error("目前沒有這項武器資料，請重新選擇。若清單空白，請先使用其他練習。");
      return "weapon-form";
    },
  },
  "weapon-form": {
    actor: "小雨", inline: true,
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
      editPersonal("已新增「" + name + "」。在武器欄 1 選取後即可用來攻擊。");
      return "prepare";
    },
  },
  "weapon-slot": {
    actor: "小雨", inline: true, prompt: "從武器欄的下拉選單選剛新增的武器。",
    get fields() { return [["武器欄 1", "", [["weapon", state.weapon.name]]]]; },
    demo: { "武器欄 1": "weapon" },
    run() { state.weaponSlot = state.weapon; editPersonal(); return "prepare"; },
  },
  "battle-start": {
    actor: "KP", inline: true, prompt: "兩邊都準備好了，KP 在公開面板開戰。順序依 DEX，同值時比戰鬥技能。",
    buttons: [["開始戰鬥", () => {
      state.guardFirst = state.guard.dex > state.dex || state.guard.dex === state.dex && state.tie < (state.guard.skill ?? 0);
      refreshCombat(1, "目前行動：" + (state.guardFirst ? state.guard.name : "小雨"));
      return state.guardFirst ? "guard-pass" : "target";
    }]],
  },
  "guard-pass": {
    actor: "KP", inline: true, prompt: "NPC 先行。此情境他先花一個行動觀望。由 KP 按「完成一次行動」。",
    buttons: [["完成一次行動", () => { refreshCombat(1, "目前行動：小雨"); return "target"; }]],
  },
  target: {
    actor: "小雨", inline: true,
    prompt: "現在是玩家小雨。從攻擊目標選單選 NPC。",
    buttons: [["選擇攻擊目標", () => "target-form"]],
  },
  "target-form": {
    actor: "小雨", inline: true, prompt: "從面板選擇這一擊的目標。",
    get fields() { return [["目標", "", [[state.guard.name, state.guard.name]]]]; },
    get demo() { return { "目標": state.guard.name }; },
    run() { return "weapon"; },
  },
  weapon: {
    actor: "小雨", inline: true,
    get prompt() { return "直接按武器會用已登記的技能和傷害。只有這次要改參數，才選調整。"; },
    get buttons() {
      return [["1｜" + state.weaponSlot.name, () => state.weaponSlot.damage.length > 1 ? "attack-range" : declarePracticeAttack()],
        ["調整本次攻擊", () => "attack-form"]];
    },
  },
  "attack-range": {
    actor: "小雨", inline: true, prompt: "這件武器有不同距離的傷害，選這次適用的一段。",
    submit: "宣告攻擊",
    get fields() { return [["本次傷害", "", state.weaponSlot.damage.map((band, index) => [band, "第 " + (index + 1) + " 段｜" + band]), false, state.weaponSlot.damage[0]]]; },
    get demo() { return { "本次傷害": state.weaponSlot.damage[0] }; },
    run(data) { return declarePracticeAttack(undefined, data["本次傷害"]); },
  },
  "attack-form": {
    actor: "小雨", inline: true, prompt: "傷害會帶入武器骰式，多段武器預填第一段。DB 是用 STR＋SIZ 查表的角色傷害加值，這位練習角色的 DB 為 0。",
    submit: "送出攻擊",
    get fields() {
      const bands = state.weaponSlot.damage;
      return [["本次傷勢規則", "", [["default", "沿用戰鬥設定"], ["coc", "CoC 7 版"], ["pulp", "Pulp Cthulhu"]], true, "default"],
        ["本次傷害", "例如 1D3+DB", undefined, false, bands[0]]];
    },
    demo: {},
    run(data) {
      const rules = data["本次傷勢規則"] === "default" ? undefined : data["本次傷勢規則"];
      return declarePracticeAttack(rules, practiceDamage(data["本次傷害"]));
    },
  },
  defend: {
    actor: "KP", inline: true,
    prompt: "現在換 KP 替 NPC 選擇回應。",
    get buttons() {
      const type = state.weaponSlot.type;
      return [[type === "firearm" ? "俯衝躲避" : "閃避", () => "dodge"],
        ...(["firearm", "missile", "thrown"].includes(type)
          ? [["不躲避，直接結算", () => { doAttack("none"); return state.guardFirst ? "next" : "done"; }]]
          : [["反擊", () => "fight"]])];
    },
  },
  dodge: {
    actor: "KP", inline: true, prompt: "閃避預填 NPC 的 DEX ÷ 2 並捨去小數。可以改成 NPC 已登記的閃避值，送出後會擲雙方的骰。",
    get fields() { return [["閃避技能值", "例如 40", undefined, false, String(Math.floor(state.guard.dex / 2))]]; },
    demo: { "閃避技能值": "40" },
    run(data) { doAttack("dodge", data["閃避技能值"]); return state.guardFirst ? "next" : "done"; },
  },
  fight: {
    actor: "KP", inline: true, prompt: "反擊技能預填 NPC 的近戰技能，可按這次的技能調整。範例反擊傷害為 1D3。",
    get fields() { return [["反擊技能值", "例如 50", undefined, false, String(state.guard.skill ?? 25)]]; },
    demo: { "反擊技能值": "50" },
    run(data) { doAttack("fight", data["反擊技能值"]); return state.guardFirst ? "next" : "done"; },
  },
  done: {
    actor: "KP", inline: true,
    prompt: "範例中 NPC 不再攻擊。由 KP 按「完成一次行動」。",
    buttons: [["完成一次行動", () => "next"]],
  },
  next: {
    actor: "KP", command: "/cc combat", prompt: "全員完成。在 action 選「下一回合」。",
    fields: [["action", "", [["next", "下一回合"]]]],
    demo: { action: "next" },
    run() { return openMonsterOptions("round"); },
  },
  "monster-options": {
    actor: "KP", inline: true, submit: "套用範本",
    get prompt() {
      const context = state.monsterMode === "prepare" ? "開戰前準備" : "下一輪增援";
      return state.monsterQuery ? context + "｜搜尋「" + state.monsterQuery + "」找到 " + this.matches.length + " 筆。" : context + "｜選範本、搜尋或手動新增。";
    },
    get matches() {
      const terms = state.monsterQuery.normalize("NFKC").toLowerCase().split(/\s+/u);
      return practiceMonsters.filter(({ name, alias }) => terms.every((term) => (name + " " + alias).includes(term)));
    },
    get fields() {
      return this.matches.length ? [["怪物範本", "", this.matches.map(({ name, id }) => [id, name])]] : undefined;
    },
    demo: { "怪物範本": "guard" },
    demoButton() { return state.monsterMode === "round" || state.guard.name ? this.buttons[0] : undefined; },
    get buttons() {
      const queued = state.reinforcements.length > 0;
      const advance = (include) => {
        if (!include) state.reinforcements = [];
        const order = [{ name: "小雨", dex: state.dex }, state.guard, ...state.reinforcements].sort((a, b) => b.dex - a.dex);
        refreshCombat(2, (state.reinforcements.length ? "新加入：" + state.reinforcements.map(({ name }) => name).join("、") + "\n" : "") +
          "行動順序：" + order.map(({ name }) => name).join(" → "));
        editPanel(state.monsterMenu, "【下一輪】\n已更新戰鬥面板。");
        return lesson.value === "combat" ? "complete" : "combat-end";
      };
      const round = state.monsterMode === "round";
      const hasRemovable = round ? queued : Boolean(state.guard.name);
      return [...(round ? [[queued ? "帶入怪物並開始下一輪" : "不新增，開始下一輪", () => advance(true)]]
        : hasRemovable ? [["完成怪物準備", () => "join-combat"]] : []),
        [round && queued ? "再新增怪物" : "新增怪物", () => { state.monsterPreset = undefined; return "monster-form"; }],
        ["搜尋怪物範本", () => "monster-search"],
        ...(state.monsterQuery ? [["清除搜尋", () => { state.monsterQuery = ""; return "monster-options"; }]] : []),
        ...(hasRemovable ? [[round ? "移除待加入的怪物" : "從本場移除怪物／NPC", () => "monster-remove"]] : []),
        ...(round && queued ? [["不帶入，開始下一輪", () => advance(false)]] : [])];
    },
    run(data) {
      state.monsterPreset = this.matches.find(({ id }) => id === data["怪物範本"]);
      if (!state.monsterPreset) throw new Error("請選擇一個怪物範本。");
      return "monster-form";
    },
  },
  "monster-remove": {
    actor: "KP", inline: true, prompt: "選一筆誤加的怪物，移除後會更新原面板。", submit: "移除",
    get fields() {
      const entries = state.monsterMode === "round" ? state.reinforcements : [state.guard];
      return [["要移除的怪物", "", entries.map(({ name }, index) => [String(index), (index + 1) + "｜" + name])]];
    },
    run(data) {
      const selected = integer(data["要移除的怪物"], 0);
      if (state.monsterMode === "round") state.reinforcements.splice(selected, 1);
      else {
        state.guard = {};
        refreshCombat();
      }
      updateMonsterOptions();
      return "monster-options";
    },
  },
  "monster-search": {
    actor: "KP", inline: true, prompt: "輸入練習範本的中文或英文名稱，例如 守衛 或 hound。",
    fields: [["怪物名稱或別名", "例如 守衛"]],
    run(data) {
      state.monsterQuery = data["怪物名稱或別名"].trim();
      return "monster-options";
    },
  },
  "monster-form": {
    actor: "KP", inline: true, prompt: "確認或修改怪物資料。每輪攻擊次數和近戰攻擊可留空。",
    get fields() {
      const preset = state.monsterPreset;
      return [["怪物名稱", "例如 守衛", undefined, false, preset?.name], ["HP 目前／最大", "例如 8/8", undefined, false, preset?.hp],
        ["DEX", "例如 50", undefined, false, preset?.dex], ["Build／每輪攻擊次數", "例如 0/1", undefined, true, preset?.build],
        ["近戰攻擊", "例如 棍擊:50:1D6", undefined, true, preset?.attack]];
    },
    demo: { "怪物名稱": "守衛", "HP 目前／最大": "8/8", DEX: "50", "Build／每輪攻擊次數": "0/1", "近戰攻擊": "棍擊:50:1D6" },
    run(data) {
      const name = data["怪物名稱"].trim();
      if (!name || name.length > 100) throw new Error("請填怪物名稱，最多 100 字。");
      const hp = hitPoints(data["HP 目前／最大"]);
      const dex = integer(data.DEX.trim());
      const [build, attacks, ...extra] = (data["Build／每輪攻擊次數"] ?? "").split(/[/／]/u).map((part) => part.trim());
      if (extra.length || build && (!/^-?\d+$/u.test(build) || Number(build) < -100 || Number(build) > 999)) throw new Error("體格與攻擊次數請填 Build／次數，例如 0/1。");
      const attackCount = attacks ? integer(attacks, 1) : 1;
      const attack = data["近戰攻擊"]?.trim();
      let skill;
      if (attack) {
        const parts = attack.split(/[：:]/u).map((part) => part.trim());
        if (parts.length !== 3 || !parts[0] || /DB/iu.test(parts[2])) throw new Error("攻擊請填名稱:技能值:傷害，例如 爪擊:55:1D6。");
        skill = integer(parts[1]);
        practiceDamage(parts[2]);
      }
      const monster = { name, ...hp, dex, skill, attackCount };
      if (state.monsterMode === "prepare") {
        state.guard = monster;
        updateMonsterOptions();
        refreshCombat();
        return "monster-options";
      }
      state.reinforcements.push(monster);
      updateMonsterOptions();
      return "monster-options";
    },
  },
  "combat-end": {
    actor: "KP", command: "/cc combat", prompt: "戰鬥告一段落。在 action 選「結束」。",
    fields: [["action", "", [["end", "結束"]]]],
    demo: { action: "end" },
    run() { editPanel(state.combat, "【戰鬥已結束】"); return "growth"; },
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
    buttons: [["確認結束團務", () => { editPanel(state.signup, "【CoC 團務已結束】"); return "complete"; }]],
  },
  complete: { prompt: "練習完成。可以重新練習，或從上方換一個情境。" },
};

function reset(focus = false) {
  for (const option of lesson.options) {
    option.disabled = perspective.value === "kp" && ["status", "check", "short-check", "short-san", "utility"].includes(option.value);
  }
  if (lesson.selectedOptions[0].disabled) lesson.value = "start";
  state = { player: { hp: 10, max: 12 }, guard: {}, reinforcements: [], successes: [], marks: new Map() };
  chat.replaceChildren();
  results.hidden = true;
  show(lesson.value, focus);
}

function formatInput(data) {
  const values = Object.entries(data).filter(([name, value]) => name !== "command" && value.trim());
  return current.command ? [current.command, ...values.map(([name, value]) => {
    const choices = current.fields?.find(([field]) => field === name)?.[2];
    const label = choices?.find(([key]) => key === value)?.[1] ?? value;
    return fieldLabel(name, current.command) + ":" + label;
  })].join(" ")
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
  submittedLine = current.inline ? undefined : [current.actor, formatInput(data)];
  try {
    const next = current.run(data);
    if (submittedLine) appendMessage(...submittedLine);
    submittedLine = undefined;
    show(next);
  } catch (error) {
    status.textContent = chineseInstruction(error.message);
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
      const baseline = firstChange.checked ? ` 目前值:${current} 上限:${max}` : "";
      const fields = firstChange.checked ? `，目前值填 ${current}，上限填 ${max}` : "";
      preview = `/cc hp 操作:${damage ? "傷害" : "恢復"} 數值:${amount}${baseline}\nDiscord 欄位：操作選「${damage ? "傷害" : "恢復"}」，數值填 ${amount}${fields}。\n基本 HP 試算：${current}/${max} → ${next}/${max}。實際指令也會依角色狀態處理重傷或瀕死。`;
    }
  }
  hpPreview.hidden = false;
  hpPreview.textContent = preview;
});
hpForm.hidden = false;
