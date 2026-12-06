import { adjustedCocTarget, formatCocTarget, parseCocModifier, classifyCocCheck, growthSucceeds, rollCocPercentile } from "/commands/coc/check-rules.js";
import { dndCheckCalculation, dndDeathRequest, rollDndCheck, rollDndDamage, rollDndDeath } from "/commands/dnd/check-rules.js";
import { dx3Calculation, dx3Request, parseDx3Expression, rollDx3 } from "/commands/dx3/check-rules.js";

import { appendPracticeMessage, bindPracticeCommand, normalizePracticeCommand } from "/commands/practice-ui.js";
import { chineseInstruction, fieldLabel } from "/commands/command-language.js";

for (const practice of document.querySelectorAll("[data-command-practice]")) setup(practice);

function setup(practice) {
  const find = (selector) => practice.querySelector(selector);
  const storySource = find("[data-scenario-data]");
  const { catalog, stories } = storySource ? JSON.parse(storySource.textContent)
    : { catalog: JSON.parse(find("[data-practice-data]").textContent), stories: [] };
  const picker = find("[data-command-picker]");
  const role = find("[data-command-role]");
  const perspective = find("[data-command-perspective]");
  const native = find("[data-practice-native]");
  const activity = find("[data-practice-activity]");
  const form = find("[data-practice-command]");
  const input = form.elements.command;
  const prompt = find("[data-practice-prompt]");
  const error = find("[data-practice-error]");
  const response = find("[data-practice-response]");
  const chat = response.querySelector("ol");
  const stepOpen = find("[data-step-open]");
  const stepForm = find("[data-practice-step]");
  const stepFields = find("[data-step-fields]");
  const required = find("[data-command-required]");
  const optional = find("[data-command-optional]");
  const fill = find("[data-practice-fill]");
  const reset = find("[data-practice-reset]");
  const advance = find("[data-practice-continue]");
  let lesson;
  let story;
  let stage;
  let chapter = 0;
  let index = 0;
  let data = {};
  let remembered = {};
  let reply;

  for (const entry of stories.length ? stories : catalog) picker.add(new Option(entry.title ?? entry.command, entry.id ?? entry.command));
  const updateComposer = bindPracticeCommand(form, () => lesson.command);
  const nextStep = () => data.finished ? undefined : lesson.steps[index];
  const hostName = () => story?.host ?? lesson?.scene?.host;
  const actor = (side) => side === "host" ? hostName() : "小雨";
  const startingSide = () => stage?.actor ?? (lesson.scene ? "host" : "player");
  const demonstrating = (side) => hostName() && perspective.value !== "both" && perspective.value !== side;

  function draw() {
    story = stories.find(({ id }) => id === picker.value);
    chapter = 0;
    remembered = {};
    chat.replaceChildren();
    response.hidden = reset.hidden = true;
    activity.hidden = Boolean(story?.native);
    native.hidden = !activity.hidden;
    if (story?.native) {
      setPerspective(story.host);
      const legacyPicker = native.querySelector("[data-lesson]");
      if (legacyPicker) {
        const legacyPerspective = native.querySelector("[data-perspective]");
        legacyPicker.value = story.id;
        legacyPerspective.value = story.host ? ({ host: "kp", player: "player", both: "both" })[perspective.value] : "both";
        legacyPerspective.dispatchEvent(new Event("change"));
      }
      return;
    }
    enterChapter();
  }

  function setPerspective(host) {
    role.hidden = !host;
    role.parentElement.classList.toggle("has-perspectives", Boolean(host));
    perspective.options[2].text = host ?? "主持人";
  }

  function enterChapter(focus = false) {
    stage = story?.stages[chapter];
    const base = catalog.find((item) => item.command === (stage?.command ?? picker.value));
    const sample = { ...base.sample, ...stage?.sample };
    for (const [field, key] of Object.entries(stage?.reuse ?? {})) if (remembered[key] !== undefined) sample[field] = remembered[key];
    lesson = stage ? {
      ...base,
      sample,
      options: base.options.map((option) => stage.fields?.includes(option.name) && !option.required ? { ...option, required: true, guided: true } : option),
      steps: base.steps.slice(0, stage.steps ?? base.steps.length).map((step) => stage.stepSample ? {
        ...step, fields: step.fields?.map((field) => ({ ...field, example: stage.stepSample[field.name] ?? field.example })),
      } : step),
      reply: stage.reply ?? base.reply,
      prompt: stage.prompt,
    } : base;
    setPerspective(hostName());
    data = {};
    index = 0;
    reply = undefined;
    error.hidden = stepOpen.hidden = stepForm.hidden = advance.hidden = true;
    form.hidden = false;
    input.value = "";
    input.placeholder = "例：" + lesson.command;
    prompt.textContent = chineseInstruction(lesson.prompt);
    required.replaceChildren(...lesson.options.filter((item) => item.required).map((item) => renderOption(item, lesson.sample[item.name])));
    const extras = lesson.options.filter((item) => !item.required);
    optional.querySelector("div").replaceChildren(...extras.map((item) => renderOption(item, lesson.sample[item.name])));
    optional.hidden = extras.length === 0;
    optional.open = false;
    fill.hidden = !Object.keys(lesson.sample).length;
    updateComposer();

    if (demonstrating(startingSide())) start(lesson.sample, true);
    else if (focus) input.focus({ preventScroll: true });
  }

  function nameFor(option, value) {
    return option?.choices?.find((choice) => String(choice.value) === value)?.name
      ?? (option?.type === 5 ? value === "true" ? "是" : "否" : value);
  }

  function renderReply(source) {
    return source.startsWith("$") ? simulate(source.slice(1), data, lesson.command)
      : chineseInstruction(source).replace(/\{(\w+)\}/gu, (_, key) => data[key] ?? remembered[key] ?? "—");
  }

  function start(values, demo = false) {
    for (const [key, value] of Object.entries(stage?.match ?? {})) {
      if (values[key] !== value) throw new Error("這個情境的「" + fieldLabel(key, lesson.command) + "」請選「" + nameFor(lesson.options.find((option) => option.name === key), value) + "」。");
    }
    data = { ...values };
    const text = renderReply(lesson.reply);
    const entry = [lesson.command, ...lesson.options.flatMap((option) =>
      values[option.name] ? [fieldLabel(option.name, lesson.command) + ":" + nameFor(option, values[option.name])] : [])].join(" ");
    response.hidden = reset.hidden = false;
    form.hidden = true;
    const speaker = hostName() ? actor(startingSide()) : "你";
    appendPracticeMessage(chat, speaker + (demo ? "（示範）" : ""), entry);
    reply = appendPracticeMessage(chat, "骰塔", text);
    reply.classList.add("practice-bot");
    index = 0;
    showNext(!demo);
  }

  function perform(step, values) {
    const previous = data;
    data = { ...data, ...values };
    try {
      reply.lastChild.textContent = "\n" + renderReply(step.reply);
      index++;
    } catch (problem) {
      data = previous;
      throw problem;
    }
  }

  function stepSide() {
    return stage?.stepActors?.[index] ?? lesson.scene?.steps[index] ?? (story?.host ? startingSide() : undefined);
  }

  function showNext(focus) {
    let step = nextStep();
    let side = stepSide();
    while (step && side && demonstrating(side)) {
      const label = actor(side) + "（示範）";
      const example = Object.fromEntries((step.fields ?? []).map((field) => [field.name, field.example ?? ""]));
      appendPracticeMessage(chat, label, step.button);
      perform(step, example);
      chat.append(reply);
      chat.scrollTop = chat.scrollHeight;
      step = nextStep();
      side = stepSide();
    }

    stepForm.hidden = true;
    stepOpen.hidden = !step;
    if (step) stepOpen.textContent = step.button;
    const nextChapter = Boolean(stage && chapter + 1 < story.stages.length);
    advance.hidden = Boolean(step) || !nextChapter;
    if (step) {
      prompt.textContent = side ? "現在由 " + actor(side) + " 操作，按「" + step.button + "」。"
        : "接著在骰塔的回覆按「" + step.button + "」。";
    } else {
      for (const key of stage?.remember ?? []) if (data[key] !== undefined) remembered[key] = String(data[key]);
      prompt.textContent = nextChapter ? "這一步完成，接著練習下一個操作。" : "練習完成。";
    }
    if (focus) (step ? stepOpen : nextChapter ? advance : reset).focus({ preventScroll: true });
  }

  function run(operation) {
    error.hidden = true;
    try { operation(); }
    catch (problem) {
      error.textContent = chineseInstruction(problem.message);
      error.hidden = false;
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    run(() => {
      if (normalizePracticeCommand(input.value) !== lesson.command) throw new Error("這一題請先輸入 " + lesson.command + "。");
      const values = Object.fromEntries([...new FormData(form)].filter(([, value]) => value !== ""));
      start(values);
    });
  });
  stepOpen.addEventListener("click", () => {
    run(() => {
      const step = nextStep();
      if (!step) return;
      if (step.fields?.length) {
        find("[data-step-title]").textContent = step.button;
        stepFields.replaceChildren(...step.fields.map(renderStepField));
        stepOpen.hidden = true;
        stepForm.hidden = false;
        stepFields.querySelector("input, select, textarea")?.focus({ preventScroll: true });
      } else {
        perform(step, {});
        showNext(true);
      }
    });
  });
  stepForm.addEventListener("submit", (event) => {
    event.preventDefault();
    run(() => {
      const step = nextStep();
      if (!step) return;
      perform(step, Object.fromEntries(new FormData(stepForm)));
      showNext(true);
    });
  });

  find("[data-step-cancel]").addEventListener("click", () => {
    error.hidden = true;
    stepForm.hidden = true;
    stepOpen.hidden = false;
    stepOpen.focus({ preventScroll: true });
  });
  picker.addEventListener("change", draw);
  perspective.addEventListener("change", draw);
  advance.addEventListener("click", () => { chapter++; enterChapter(true); });
  fill.addEventListener("click", () => {
    for (const [key, value] of Object.entries(lesson.sample)) {
      const option = form.elements.namedItem(key);
      if (!option) continue;
      option.value = value;
      if (optional.contains(option)) optional.open = true;
    }
  });
  reset.addEventListener("click", () => {
    draw();
    (form.hidden ? stepOpen : input).focus({ preventScroll: true });
  });
  const query = new URLSearchParams(location.search);
  const selected = query.get(stories.length ? "scenario" : "command");
  if ([...picker.options].some(({ value }) => value === selected)) picker.value = selected;
  draw();
  find("[data-practice-controls]").hidden = false;
}

function renderOption(option, example) {
  const choices = option.choices ?? (option.type === 5 ? [{ name: "是", value: "true" }, { name: "否", value: "false" }] : undefined);
  const input = inputFor(option.name, choices);
  input.required = Boolean(option.required);
  if (!choices && option.type === 4) {
    input.type = "number";
    input.step = "1";
    if (option.min_value !== undefined) input.min = option.min_value;
    if (option.max_value !== undefined) input.max = option.max_value;
  } else if (!choices) input.maxLength = option.max_length ?? 100;
  if (option.type === 6) input.placeholder = "例如 @小雨";
  if (option.type === 7) input.placeholder = "例如 #跑團";
  const sampleChoice = choices?.find((choice) => String(choice.value) === example);
  if (example && !choices) input.placeholder = "例如 " + example;
  const description = sampleChoice ? option.description + "。本題可選「" + sampleChoice.name + "」。" : option.description;
  return labeled(option.name_localizations?.["zh-TW"] ?? fieldLabel(option.name), input, chineseInstruction(option.guided ? description + "。這個情境會填此欄。" : description));
}

function renderStepField(field) {
  const input = inputFor(field.name, field.choices?.map((value) => ({ name: value, value })), field.multiline);
  if (field.example) input.value = field.example;
  input.required = field.required ?? true;
  return labeled(field.label, input);
}

function inputFor(name, choices, multiline = false) {
  const input = document.createElement(choices ? "select" : multiline ? "textarea" : "input");
  input.name = name;
  if (choices) {
    input.add(new Option("請選擇", ""));
    for (const option of choices) input.add(new Option(option.name, option.value));
  }
  return input;
}

function labeled(text, input, description) {
  const label = document.createElement("label");
  label.append(text, input);
  if (description) {
    const help = document.createElement("small");
    help.textContent = description;
    label.append(help);
  }
  return label;
}

function die(sides) { return 1 + Math.floor(Math.random() * sides); }
function dice(expression, maximize = false) {
  const terms = expression.normalize("NFKC").toLowerCase().replace(/\s+/gu, "").match(/[+-]?(?:\d*d\d+|\d+)/gu) ?? [];
  if (!terms.length || terms.join("") !== expression.normalize("NFKC").toLowerCase().replace(/\s+/gu, "")
    || terms.slice(1).some((term) => !/^[+-]/u.test(term))) {
    throw new Error("這題練習基本加減骰式，請用 2D6+1 這類寫法。");
  }
  let total = 0;
  const text = terms.map((term, index) => {
    const sign = term.startsWith("-") ? -1 : 1;
    const prefix = sign < 0 ? " − " : index ? " + " : "";
    const [count, sides] = term.replace(/^[+-]/u, "").split("d");
    const size = Number(sides);
    if (!sides) { total += sign * Number(count); return prefix + count; }
    const rolls = Number(count || "1");
    if (rolls < 1 || rolls > 1000 || size < 1 || size > 1_000_000) throw new Error("這題請用較小的範例骰式。");
    const values = Array.from({ length: rolls }, () => maximize ? size : die(size));
    total += sign * values.reduce((sum, value) => sum + value, 0);
    return prefix + "[" + values.join("+") + "]";
  }).join("").trim();
  if (!Number.isSafeInteger(total)) throw new Error("這題請用較小的範例數值。");
  return { total, text: text + " = " + total };
}

function simulate(kind, data, command) {
  if (kind === "pcSetup") {
    if (!data.pcAlias?.trim() || /\s/u.test(data.pcAlias.trim())) throw new Error("請填不含空白的呼叫詞。");
    if (!data.pcName?.trim()) throw new Error("請填角色顯示名稱。");
    return "已設定 " + data.pcName.trim() + "，發言格式：pc " + data.pcAlias.trim() + " 發言內容。";
  }
  if (kind === "pcSpeak") {
    const alias = data.alias || data.pcAlias || data.character;
    const escaped = alias?.trim().replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/\s+/gu, "[ \\t]+");
    const match = escaped && new RegExp("^pc[ \\t]+" + escaped + "[ \\t]+([\\s\\S]+)$", "iu").exec(data.pcMessage ?? "");
    if (!match) throw new Error("請輸入 pc " + alias + " 發言內容。");
    return (data.character || data.pcName || "角色") + "：" + match[1] + "\n已用角色名字與選定頭像發言；原 pc 指令在成功後移除。這是練習，不傳送到 Discord。";
  }
  const num = (key, base = 0) => Number(data[key] ?? base);
  switch (kind) {
    case "dice": {
      const times = num("times", 1);
      if (times > 20) throw new Error("網頁練習請先用較少的擲骰次數。");
      const lines = Array.from({ length: times }, (_, index) => (times > 1 ? (index + 1) + "# " : "") + dice(data.expression).text);
      return [command === "/sr" ? "只有你看得到｜暗骰" : "公開擲骰", data.comment, ...lines].filter(Boolean).join("\n");
    }
    case "help": return data.topic === "robot" ? "全域指令｜擲骰 /r、暗骰 /sr、骰表 /table、團務 /trpg。" : "骰塔支援 CoC 7 版、Double Cross 3rd 和 D&D 5e。";
    case "thread": return data.action === "here" ? "已把指定分流資料合併到目前團務。" : "已建立「" + (data.title || "團務分流") + "」，已邀請 " + (data.players || "範例玩家") + "。";
    case "tableImport": {
      const lines = data.tableText.trim().split(/\r?\n/u).filter((line) => line.trim());
      const directive = lines.find((line) => /^@dice\s+/iu.test(line))?.split(/\s+/u)[1];
      const entries = lines.filter((line) => /^#\s*-?\d+(?:\s*-\s*-?\d+)?\s+.+/u.test(line));
      if (!directive || !entries.length) throw new Error("請填 @dice 骰式，以及 #1-3 內容 格式的條目。");
      dice(directive);
      return "已模擬匯入「" + data.name + "」｜" + directive.toUpperCase() + "｜" + entries.length + " 個條目。";
    }
    case "tableDelete": return data.confirm === "true" ? "已刪除「" + data.name + "」。" : "請將 confirm 選為「是」後再送出。";
    case "cocCheck": {
      const known = { "偵查": 60, "聆聽": 45, "力量": 55 };
      const baseValue = /^\d+$/u.test(data.target) ? Number(data.target) : Object.hasOwn(known, data.target) ? known[data.target] : undefined;
      if (baseValue === undefined) throw new Error("這張練習角卡有偵查、聆聽、力量，也可直接填數值。");
      const modifier = parseCocModifier(data.modifier);
      const target = adjustedCocTarget(baseValue, modifier);
      const { text, result } = rollCocPercentile(target, num("bonus"), { integer: (min, max) => min - 1 + die(max - min + 1) });
      return "小雨｜" + (data.skill || data.target) + " " + formatCocTarget(baseValue, modifier) + "｜" + text + " → " + result.level + "\n一般 " + result.regular + "｜困難 " + result.hard + "｜極難 " + result.extreme;
    }
    case "san": {
      const pair = data.loss.split("/");
      if (pair.length !== 2 || !pair[0].trim() || !pair[1].trim()) throw new Error("請填成功損失／失敗損失，例如 0/1d6。");
      const current = data.san?.trim() ? num("san") : 55;
      const check = classifyCocCheck(current, die(100));
      const success = check.roll <= current && check.level !== "大失敗";
      const loss = dice(pair[success ? 0 : 1], check.level === "大失敗");
      if (loss.total < 0) throw new Error("SAN 損失必須是非負數。");
      const final = Math.max(0, current - loss.total);
      data.finished = final === 0 || loss.total < 5;
      return "SAN 檢定：1D100 = " + check.roll + " → " + check.level + "\n損失 " + loss.text + "\nSAN " + current + " → " + final
        + (final === 0 ? "\nSAN 歸零。" : loss.total >= 5 ? "\n已達單次損失門檻，可另外進行 INT 檢定。" : "");
    }
    case "sanInt": {
      const value = num("int");
      const check = classifyCocCheck(value, die(100));
      return "INT 檢定：1D100 = " + check.roll + "｜INT " + value + "\n" + (check.roll <= value ? "角色理解了恐怖，進入臨時性瘋狂。" : "角色壓抑了記憶。");
    }
    case "hp":
    case "mp": {
      const hp = kind === "hp";
      const current = num("current", hp ? 10 : 7), max = num("max", hp ? 12 : 10);
      const restore = ["heal", "restore"].includes(data.action);
      const amount = num("amount");
      const next = restore ? Math.max(current, Math.min(max, current + amount)) : Math.max(0, current - amount);
      const surplus = !hp && !restore ? Math.max(0, amount - current) : 0;
      return kind.toUpperCase() + " " + current + "/" + max + " → " + next + "/" + max + (surplus ? "\nMP 不足的 " + surplus + " 點按 HP 傷害處理。" : "");
    }
    case "luck": {
      const current = num("current", 42);
      if (data.action === "avoid-death") return "練習角色沒有達到 Pulp 避免死亡的條件。";
      if (data.action === "spend") {
        const amount = num("amount");
        if (amount <= 0 || amount > current) throw new Error("請填正數，並確認有足夠的 Luck 可花費。");
        return "Luck " + current + " → " + (current - amount);
      }
      const roll = die(100);
      return "Luck 回復檢定 1D100 = " + roll + "｜" + (roll > current ? "Luck 回復到 " + (current + die(10)) : "Luck 維持 " + current);
    }
    case "growth": {
      if (data.value === undefined && !data.name) return "本場成功技能｜偵查 60、聆聽 45。";
      if (data.value === undefined || !data.name) throw new Error("單項成長需要同時填 value 和 name。");
      const roll = die(100), value = num("value"), gain = growthSucceeds(value, roll) ? die(10) : 0;
      data.finished = true;
      return data.name + "｜1D100 = " + roll + "｜" + value + " → " + (value + gain);
    }
    case "heal": {
      const hp = data.hp.match(/^(\d+)\/(\d+)$/u);
      if (!hp) throw new Error("HP 請填目前／最大，例如 6/12。");
      const isMedicine = command.endsWith(" medicine");
      const value = num("value");
      const target = isMedicine && (data.late === "是" || data.late === "true") ? Math.floor(value / 2) : value;
      const roll = die(100);
      const success = roll <= target && classifyCocCheck(value, roll).level !== "大失敗";
      if (!success) return "1D100 = " + roll + "｜門檻 " + target + "｜失敗，HP 維持 " + data.hp;
      const healed = isMedicine ? die(3) : 1;
      return "1D100 = " + roll + "｜門檻 " + target + "\n回復 " + healed + " HP｜" + data.hp + " → " + Math.min(Number(hp[2]), Number(hp[1]) + healed) + "/" + hp[2];
    }
    case "buffRegistered": {
      const every = num("every");
      if (!Number.isSafeInteger(every) || every < 0) throw new Error("頻率請填 0 或正整數。");
      return "已登記「" + data.effectName + "」｜" + data.resource + " " + data.expression + "｜" + (every === 0 ? "只手動。" : "每 " + every + " 輪。");
    }
    case "buff": {
      const roll = dice(data.expression);
      const change = data.resource === "HP"
        ? "\nHP 8/10 → " + Math.max(0, Math.min(10, 8 + roll.total)) + "/10"
        : data.resource === "無" ? "\n僅提醒。" : "\n" + data.resource + " 套用變動 " + roll.total;
      return "已套用一次。\n" + (command === "/cc hbuff" ? "只有 KP 看得到｜" : "") + data.effectName + "｜" + roll.text + change;
    }
    case "opposed": {
      const a = classifyCocCheck(num("a_value"), die(100)), b = classifyCocCheck(num("b_value"), die(100));
      return data.a_name + "：" + a.roll + " → " + a.level + "\n" + data.b_name + "：" + b.roll + " → " + b.level;
    }
    case "createFirst":
    case "createSecond":
    case "createThird": {
      const [count, formula] = kind === "createFirst" ? [7, "3d6"] : kind === "createSecond" ? [4, "2d6+6"] : [2, "3d6"];
      const values = Array.from({ length: count }, () => dice(formula));
      return data.display === "compact" ? values.map(({ total }) => total + "→" + total * 5).join("｜")
        : values.map(({ total, text }, index) => (index + 1) + "# " + text.split(" = ")[0] + " × 5 = " + total * 5).join("\n");
    }
    case "trait": return data.name ? "只有你看得到｜搜尋特徵「" + data.name + "」。" : "只有你看得到｜特徵面板：擲骰、瀏覽與搜尋。";
    case "ccCombat":
    case "dxCombat": {
      const system = kind === "ccCombat" ? "CoC" : "DX3";
      if (data.action === "end" || data.action === "next") {
        data.finished = true;
        return data.action === "end" ? system + "｜已結束戰鬥。" : system + "｜已請主持人處理下一回合。";
      }
      return system + "｜獨立戰鬥準備\n參戰名單目前為空。玩家可先按加入戰鬥。";
    }
    case "dxCheck": {
      const request = data.expression ? parseDx3Expression(data.expression) : dx3Request();
      const result = rollDx3(request, () => die(10));
      data.achieved = result.achieved;
      const details = result.rounds.slice(0, 12).map((round, index) => "第 " + (index + 1) + " 輪 [" + round.values.join(", ") + "]｜Critical " + round.criticals);
      return [...details, "達成值 " + dx3Calculation(result) + (request.target === undefined ? "" : "｜目標 " + request.target + "｜" + (result.success ? "成功" : "失敗"))].join("\n");
    }
    case "dxDamage": {
      const count = Math.floor(num("achieved") / 10) + 1;
      if (count > 1000) throw new Error("這題請用較小的範例達成值。");
      const values = Array.from({ length: count }, () => die(10));
      return count + "D10 [" + values.join("+") + "] + 攻擊力 " + num("attack") + " = " + (values.reduce((sum, value) => sum + value, 0) + num("attack"));
    }
    case "backtrack": {
      const count = data.method === "倍振" ? 8 : 4;
      const rolled = dice(count + "d10");
      return count + "D10 " + rolled.text + "\n侵蝕率 115% → " + Math.max(0, 115 - rolled.total) + "%";
    }
    case "dndCheck": {
      const result = rollDndCheck({ kind: data.kind, mode: data.mode, ability: num("ability"), proficiency: num("proficiency"), other: num("other"),
        dc: data.dc === undefined ? undefined : num("dc"), version: data.version }, () => die(20));
      return "D20 [" + result.values.join(", ") + "]｜採用 " + result.selected + "\n" + dndCheckCalculation(result)
        + (result.success === undefined ? "" : result.success ? " → 成功" : " → 失敗");
    }
    case "dndDamage": {
      const result = rollDndDamage({ dice: data.dice, critical: data.critical === "true", ability: num("ability"), magic: num("magic"), other: num("other"), version: data.version }, die);
      return "[" + result.values.join("+") + "]｜屬性 " + result.request.ability + "｜魔法 " + result.request.magic + "｜其他 " + result.request.other + "\n總傷害 " + result.total;
    }
    case "dndDeath": {
      const request = dndDeathRequest({ successes: num("successes"), failures: num("failures"), mode: data.mode, version: data.version });
      const result = rollDndDeath(request, () => die(20));
      data.successes = result.successes;
      data.failures = result.failures;
      data.finished = ["revive", "stable", "dead"].includes(result.outcome);
      const outcome = { revive: "恢復 1 HP", stable: "穩定", dead: "死亡" }[result.outcome];
      return "D20 [" + result.values.join(", ") + "]｜採用 " + result.selected + "\n成功 " + result.successes + "/3｜失敗 " + result.failures + "/3" + (outcome ? "｜" + outcome : "");
    }
    default: throw new Error("這個練習目前無法執行。");
  }
}
