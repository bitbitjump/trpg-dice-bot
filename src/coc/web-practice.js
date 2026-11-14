import { classifyCocCheck, growthSucceeds, meleeWinner, rank, successful } from "./check-rules.js";

const practice = document.querySelector("#coc-practice");
const status = practice.querySelector("[data-status]");
const results = practice.querySelector("[data-results]");
const rollLog = results.querySelector("ol");
const actions = [...practice.querySelectorAll("button[data-action]")];
let guardHp;
let investigatorHp;

function die(sides) {
  const sample = new Uint32Array(1);
  const ceiling = 2 ** 32 - (2 ** 32 % sides);
  do { crypto.getRandomValues(sample); } while (sample[0] >= ceiling);
  return sample[0] % sides + 1;
}

function check(value) {
  return classifyCocCheck(value, die(100));
}

function log(title, ...lines) {
  const item = document.createElement("li");
  const label = document.createElement("strong");
  label.textContent = title;
  item.append(label, document.createTextNode("\n" + lines.join("\n")));
  rollLog.prepend(item);
}

function show(message, ...available) {
  const focused = actions.find((button) => button === document.activeElement);
  status.textContent = message;
  results.hidden = rollLog.childElementCount === 0;
  for (const button of actions) button.hidden = !available.includes(button.dataset.action);
  if (focused?.hidden) actions.find((button) => !button.hidden)?.focus();
}

function reset() {
  guardHp = 8;
  investigatorHp = 10;
  rollLog.replaceChildren();
  show("調查員翻查書桌。用偵查 60 擲 1D100。", "check");
}

function rollSearch() {
  const result = check(60);
  log("偵查 60｜本場檢定已記錄", `1D100 = ${result.roll} → ${result.level}`, "一般 60｜困難 30｜極難 12");
  if (successful(result)) {
    show("這筆成功檢定可以標記成長。", "mark", "combat", "reset");
  } else {
    show("這筆檢定不能標記成長。按「重新練習」可以再擲，或直接練習戰鬥。", "combat", "reset");
  }
}

function rollGrowth() {
  const roll = die(100);
  if (growthSucceeds(60, roll)) {
    const gain = die(10);
    log("偵查｜成長成功", `1D100 = ${roll}｜1D10 = ${gain}`, `技能值 60 → ${60 + gain}`);
  } else {
    log("偵查｜本次未成長", `1D100 = ${roll}｜技能值維持 60`);
  }
  show("成長已結算。接著練習跑一輪戰鬥。", "combat", "reset");
}

function resolveAttack(mode) {
  const attack = check(60);
  const defense = check(mode === "dodge" ? 40 : 50);
  const winner = meleeWinner(attack, defense, mode);
  const lines = [
    `鬥毆 60：1D100 = ${attack.roll} → ${attack.level}`,
    mode === "dodge"
      ? `閃避 40：1D100 = ${defense.roll} → ${defense.level}`
      : `反擊 50：1D100 = ${defense.roll} → ${defense.level}`,
  ];
  if (winner === "attack" || winner === "counter") {
    const damage = die(3);
    if (winner === "attack") {
      lines.push(`調查員命中｜傷害 1D3 = ${damage}｜守衛 HP ${guardHp} → ${guardHp - damage}`);
      guardHp -= damage;
    } else {
      lines.push(`守衛反擊命中｜傷害 1D3 = ${damage}｜調查員 HP ${investigatorHp} → ${investigatorHp - damage}`);
      investigatorHp -= damage;
    }
  } else {
    lines.push(mode === "dodge" && successful(defense) && rank(attack) === rank(defense)
      ? "同成功等級，閃避方勝。"
      : "攻擊未命中。");
  }
  log("第 1 輪｜攻防結算", ...lines);
  show("目前行動：守衛。這個範例讓守衛退到門口，結束他的行動。", "done", "reset");
}

const handleAction = {
  check: rollSearch,
  mark() {
    show("確認技能「偵查」，本次技能值為 60。", "confirm", "reset");
  },
  confirm() {
    log("偵查 60｜已標記技能成長");
    show("KP 宣布可以成長。用「開始成長」擲這一筆。", "growth", "reset");
  },
  growth: rollGrowth,
  combat() {
    show("第 1 輪｜目前行動：調查員（DEX 70）。守衛（DEX 50）HP 8。", "target", "reset");
  },
  target() {
    show("已選守衛。選擇放在「武器 1」的鬥毆 60，傷害 1D3。", "weapon", "reset");
  },
  weapon() {
    show("待回應：調查員 → 守衛。現在換你扮演 KP，替守衛選閃避或反擊。", "dodge", "fight", "reset");
  },
  dodge: () => resolveAttack("dodge"),
  fight: () => resolveAttack("fight"),
  done() {
    show("第 1 輪｜全員完成。由 KP 推進回合。", "next", "reset");
  },
  next() {
    log("第 2 輪開始", `調查員 HP ${investigatorHp}/10｜守衛 HP ${guardHp}/8`, "目前行動：調查員");
    show("你已跑完一輪。可以重來，試試另一種防禦。", "reset");
  },
  reset,
};

for (const button of actions) button.addEventListener("click", () => handleAction[button.dataset.action]());
reset();
