export function normalizePracticeCommand(value) {
  return value.trim().toLowerCase().replace(/\s+/gu, " ");
}

export function bindPracticeCommand(form, expected) {
  const input = form.elements.command;
  const options = form.querySelector("[data-command-options]");
  const suggestion = form.querySelector("[data-command-suggestion]");
  const hint = form.querySelector("[data-command-hint]");

  function update() {
    const command = expected();
    const typed = normalizePracticeCommand(input.value);
    const selected = typed === command;
    hint.textContent = "現在練習 " + command;
    suggestion.textContent = command;
    suggestion.hidden = selected || !command.startsWith(typed);
    options.hidden = options.disabled = !selected;
    return selected;
  }

  input.addEventListener("input", update);
  suggestion.addEventListener("click", () => {
    input.value = expected();
    update();
    const field = [...options.querySelectorAll("input, select")].find((item) => item.getClientRects().length);
    (field ?? form.querySelector('[type="submit"]')).focus({ preventScroll: true });
  });
  return update;
}

export function appendPracticeMessage(chat, name, text) {
  const item = document.createElement("li");
  const label = document.createElement("strong");
  label.textContent = name;
  item.append(label, document.createTextNode("\n" + text));
  chat.append(item);
  chat.scrollTop = chat.scrollHeight;
  return item;
}
