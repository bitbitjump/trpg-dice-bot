import { appendPracticeMessage, bindPracticeCommand } from "/commands/practice-ui.js";
import { dx3Calculation, dx3Request, formatDx3Expression, parseDx3Expression, rollDx3 } from "./check-rules.js";

const practice = document.querySelector("[data-dx3-practice]");
const commandForm = practice.querySelector("#dx3-command");
const command = commandForm.elements.namedItem("command");
const expression = commandForm.elements.namedItem("expression");
const panel = practice.querySelector("#dx3-panel");
const heading = panel.querySelector("h3");
const parameters = panel.querySelector("#dx3-panel-parameters");
const result = panel.querySelector("#dx3-result");
const error = practice.querySelector("#dx3-practice-error");
const dialog = practice.querySelector("#dx3-edit");
const editForm = dialog.querySelector("form");
const editError = dialog.querySelector("#dx3-edit-error");
const history = practice.querySelector("[data-scene-history]");
const prompt = practice.querySelector("[data-scene-prompt]");
const initialPrompt = prompt.textContent;
const updateComposer = bindPracticeCommand(commandForm, () => "/dx check");
updateComposer();

let request;

commandForm.addEventListener("submit", (event) => {
  event.preventDefault();
  showError(error);
  if (!/^\/dx\s+check$/iu.test(command.value.trim())) {
    showError(error, "請輸入 /dx check，再把骰式填在下方的 expression。");
    command.focus();
    return;
  }
  try {
    const entered = expression.value.trim();
    request = entered ? parseDx3Expression(entered) : dx3Request();
    renderPanel();
    history.hidden = false;
    appendPracticeMessage(history.querySelector("ol"), "你", "/dx check" + (entered ? " expression:" + entered : ""));
    prompt.textContent = "在骰塔的面板按「擲骰」，也可以先調整數值。";
    commandForm.hidden = true;
    panel.hidden = false;
    heading.focus();
  } catch (cause) {
    showError(error, cause.message);
    expression.focus();
  }
});

practice.querySelector("[data-edit]").addEventListener("click", () => {
  for (const name of ["dice", "critical", "modifier", "target"]) {
    editForm.elements.namedItem(name).value = request[name] ?? "";
  }
  showError(editError);
  dialog.showModal();
});

practice.querySelector("[data-cancel]").addEventListener("click", () => dialog.close());

editForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = new FormData(editForm);
  try {
    request = dx3Request({
      dice: Number(fields.get("dice")),
      critical: Number(fields.get("critical")),
      modifier: Number(fields.get("modifier")),
      target: fields.get("target") === "" ? undefined : Number(fields.get("target")),
    });
    renderPanel();
    dialog.close();
  } catch (cause) {
    showError(editError, cause.message);
  }
});

practice.querySelector("[data-roll]").addEventListener("click", () => {
  showError(error);
  try {
    const roll = rollDx3(request, () => 1 + Math.floor(Math.random() * 10));
    const rounds = document.createElement("ol");
    for (const [index, round] of roll.rounds.entries()) {
      const row = document.createElement("li");
      const detail = round.criticals ? `Critical × ${round.criticals}，本輪計 10` : `本輪取最高骰 ${round.value}`;
      row.textContent = `第 ${index + 1} 輪｜[${round.values.join("、")}] → ${detail}`;
      rounds.append(row);
    }
    const total = document.createElement("p");
    total.textContent = roll.fumble ? "達成值 0｜Fumble（首輪全 1）" : `達成值｜${dx3Calculation(roll)}`;
    if (request.target !== undefined) total.textContent += `｜目標值 ${request.target}｜${roll.success ? "成功" : "失敗"}`;
    result.replaceChildren(rounds, total);
  } catch (cause) {
    result.replaceChildren();
    showError(error, cause.message);
  }
});

practice.querySelector("[data-reset]").addEventListener("click", () => {
  request = undefined;
  showError(error);
  result.replaceChildren();
  panel.hidden = true;
  commandForm.hidden = false;
  commandForm.reset();
  updateComposer();
  history.hidden = true;
  history.querySelector("ol").replaceChildren();
  prompt.textContent = initialPrompt;
  command.focus();
});

function renderPanel() {
  parameters.textContent = `${formatDx3Expression(request)}｜${request.dice} 顆 D10｜Critical ${request.critical}｜修正 ${request.modifier}｜目標 ${request.target ?? "未設定"}`;
  result.replaceChildren();
  showError(error);
}

function showError(element, message = "") {
  element.textContent = message;
  element.hidden = !message;
}

practice.hidden = false;
