import { appendPracticeMessage, bindPracticeCommand } from "/commands/practice-ui.js";
import { dndCheckCalculation, dndCheckRequest, nextDndMode, rollDndCheck } from "./check-rules.js";

const practice = document.querySelector("[data-dnd-practice]");
const form = practice.querySelector("#dnd-command");
const panel = practice.querySelector("#dnd-panel");
const parameters = practice.querySelector("#dnd-panel-parameters");
const result = practice.querySelector("#dnd-result");
const error = practice.querySelector("#dnd-practice-error");
const dialog = practice.querySelector("#dnd-edit");
const edit = dialog.querySelector("form");
const history = practice.querySelector("[data-scene-history]");
const prompt = practice.querySelector("[data-scene-prompt]");
const initialPrompt = prompt.textContent;
const updateComposer = bindPracticeCommand(form, () => "/dd check");
updateComposer();
let request;

form.addEventListener("submit", (event) => {
  event.preventDefault();
  showError(error);
  if (!/^\/dd\s+check$/iu.test(form.elements.command.value.trim())) return showError(error, "請輸入 /dd check。 ");
  try {
    request = readRequest(form);
    render();
    history.hidden = false;
    const values = [...new FormData(form)].filter(([name, value]) => name !== "command" && value !== "");
    appendPracticeMessage(history.querySelector("ol"), "你", ["/dd check", ...values.map(([name, value]) => name + ":" + value)].join(" "));
    prompt.textContent = "在骰塔的面板按「擲骰」，也可以切換優劣勢。";
    form.hidden = true;
    panel.hidden = false;
    panel.querySelector("h3").focus();
  } catch (cause) { showError(error, cause.message); }
});

practice.querySelector("[data-roll]").addEventListener("click", () => {
  const rolled = rollDndCheck(request, () => 1 + Math.floor(Math.random() * 20));
  const lines = [
    `D20：${rolled.values.join("、")} → 採用 ${rolled.selected}`,
    `屬性修正：${signed(request.ability)}`,
    `熟練加值：${signed(request.proficiency)}`,
    `其他修正：${signed(request.other)}`,
    `總值：${dndCheckCalculation(rolled)}`,
  ];
  if (request.dc !== undefined) lines.push(`${request.kind === "attack" ? "AC" : "DC"}：${request.dc}｜${rolled.success ? "成功" : "失敗"}`);
  result.textContent = lines.join("\n");
});

practice.querySelector("[data-mode]").addEventListener("click", () => { request = dndCheckRequest({ ...request, mode: nextDndMode(request.mode) }); render(); });
practice.querySelector("[data-edit]").addEventListener("click", () => {
  for (const name of ["ability", "proficiency", "other", "dc"]) edit.elements[name].value = request[name] ?? "";
  dialog.showModal();
});
practice.querySelector("[data-cancel]").addEventListener("click", () => dialog.close());
edit.addEventListener("submit", (event) => {
  event.preventDefault();
  try { request = dndCheckRequest({ ...request, ...numericFields(edit) }); render(); dialog.close(); }
  catch (cause) { showError(practice.querySelector("#dnd-edit-error"), cause.message); }
});
practice.querySelector("[data-reset]").addEventListener("click", () => {
  request = undefined;
  result.textContent = "";
  panel.hidden = history.hidden = true;
  history.querySelector("ol").replaceChildren();
  prompt.textContent = initialPrompt;
  form.hidden = false;
  form.reset();
  showError(error);
  updateComposer();
  form.elements.command.focus();
});

function readRequest(source) { return dndCheckRequest({ kind: source.elements.kind.value, mode: source.elements.mode.value, version: "2014", ...numericFields(source) }); }
function numericFields(source) { return { ability: Number(source.elements.ability.value), proficiency: Number(source.elements.proficiency.value), other: Number(source.elements.other.value), dc: source.elements.dc.value === "" ? undefined : Number(source.elements.dc.value) }; }
function render() { parameters.textContent = `${label(request.kind)}｜${label(request.mode)}｜屬性 ${signed(request.ability)}｜熟練 ${signed(request.proficiency)}｜其他 ${signed(request.other)}｜${request.kind === "initiative" ? "無目標值" : `目標 ${request.dc ?? "未設定"}`}`; result.textContent = ""; }
function label(value) { return ({ check: "能力／技能檢定", save: "豁免檢定", attack: "攻擊檢定", initiative: "先攻", normal: "普通", advantage: "優勢", disadvantage: "劣勢" })[value]; }
function signed(value) { return value > 0 ? `+${value}` : String(value); }
function showError(element, message = "") { element.textContent = message; element.hidden = !message; }
practice.hidden = false;
