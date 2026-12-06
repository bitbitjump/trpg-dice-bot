import assert from "node:assert/strict";
import test from "node:test";
import { COMMANDS } from "../src/discord/commands.ts";
import { BOT_HELP_HOME, BOT_HELP_ROBOT, COC_HELP_ROBOT, DD_HELP_ROBOT, DX3_HELP_ROBOT } from "../src/discord/help-pages.ts";
import { registeredCommandsMatch } from "../src/discord/rest.ts";

test("新版 Slash Commands 結構符合 Discord 的選項數與 required 排序", () => {
  assert.deepEqual(COMMANDS.map((command) => command.name), ["wake", "pc", "r", "sr", "cc", "help", "dd", "dx", "trpg", "save", "thread", "table", "privacy", "servers"]);
  for (const command of COMMANDS) validateOptions(command.name, command.options ?? []);
});

test("擲骰次數在 Discord 指令介面不再設 20 次上限", () => {
  for (const commandName of ["r", "sr"]) {
    const command = COMMANDS.find((item) => item.name === commandName)!;
    const times = command.options?.find((item: any) => item.name === "times") as any;
    assert.equal(times.max_value, undefined);
  }
});

test("Slash Commands 只在結構不同時重新註冊", () => {
  const current = structuredClone(COMMANDS) as Array<Record<string, unknown>>;
  current.forEach((command, index) => Object.assign(command, { id: String(index), version: "remote-version", application_id: "app" }));
  assert.equal(registeredCommandsMatch(current, COMMANDS), true);
  const cc = current.find((command) => command.name === "cc") as any;
  cc.options.find((option: any) => option.name === "growth").options[0].required = true;
  assert.equal(registeredCommandsMatch(current, COMMANDS), false);
});

test("Help 指令分為機器人總覽、全域指令與 CoC 詞條", () => {
  const help = COMMANDS.find((command) => command.name === "help")! as any;
  assert.equal(help.options[0].name, "topic");
  assert.equal(help.options[0].required, false);

  const cc = COMMANDS.find((command) => command.name === "cc")! as any;
  const ccHelp = cc.options.find((item: any) => item.name === "help");
  assert.equal(ccHelp.options[0].name, "term");
  assert.equal(ccHelp.options[0].required, true);
  for (const name of ["buff", "hbuff"]) assert.equal(cc.options.find((item: any) => item.name === name).options, undefined);
  const ccCheck = cc.options.find((item: any) => item.name === "check");
  assert.deepEqual(ccCheck.options.map((item: any) => [item.name, item.type, item.required]), [["target", 3, true], ["note", 3, false], ["skill", 3, false], ["modifier", 3, false], ["bonus", 4, false]]);
  assert.deepEqual(ccCheck.options.find((item: any) => item.name === "bonus").choices.map((choice: any) => choice.value), [0, 1, 2, -1, -2]);
  const ccSc = cc.options.find((item: any) => item.name === "sc");
  assert.deepEqual(ccSc.options.map((item: any) => item.name), ["loss", "san"]);
  assert.equal(ccSc.options[1].required, false);
  const ccCreate = cc.options.find((item: any) => item.name === "create");
  assert.deepEqual(ccCreate.options[0].choices.map((choice: any) => choice.value), ["compact", "verbose"]);
  assert.equal(COMMANDS.some((command) => command.name === "sc"), false);
  const trait = cc.options.find((item: any) => item.name === "trait");
  assert.deepEqual(trait.options[0].choices.map((item: any) => item.value), ["panel", "roll", "list", "search"]);
  const heal = cc.options.find((item: any) => item.name === "heal");
  assert.deepEqual(heal.options.map((item: any) => item.name), ["firstaid", "medicine", "recovery"]);
  const time = cc.options.find((item: any) => item.name === "time");
  assert.deepEqual(time.options.map((item: any) => item.name), ["day", "hour", "minute"]);
  assert.deepEqual(["login", "sheet", "sheet-sync", "logout"].map((name) => cc.options.some((item: any) => item.name === name)), [true, true, true, true]);
  const ccGrowth = cc.options.find((item: any) => item.name === "growth");
  assert.deepEqual(ccGrowth.options.map((item: any) => [item.name, item.required]), [
    ["mode", false], ["value", false], ["name", false],
  ]);
  assert.equal(ccGrowth.options[0].choices[0].value, "marked");
  assert.ok(cc.options.length <= 25);

  const trpg = COMMANDS.find((command) => command.name === "trpg")! as any;
  const sessionStart = trpg.options.find((item: any) => item.name === "session").options.find((item: any) => item.name === "start");
  assert.deepEqual(sessionStart.options[0].choices.map((item: any) => item.value), ["coc", "dx3"]);

  const dx3 = COMMANDS.find((command) => command.name === "dx")! as any;
  assert.deepEqual(dx3.options.map((item: any) => item.name), ["check", "status", "combo", "lois", "backtrack", "combat", "damage", "help"]);
  assert.deepEqual(dx3.options[0].options.map((item: any) => item.name), ["expression"]);
  assert.deepEqual(dx3.options.find((item: any) => item.name === "combat").options[0].choices.map((item: any) => item.value), ["start", "next", "end"]);
  assert.deepEqual(dx3.options.find((item: any) => item.name === "damage").options.map((item: any) => [item.name, item.required]), [["achieved", true], ["attack", false], ["note", false]]);
  assert.equal(dx3.options.find((item: any) => item.name === "help").options[0].required, false);

  const dd = COMMANDS.find((command) => command.name === "dd")! as any;
  assert.deepEqual(dd.options.map((item: any) => item.name), ["check", "damage", "death", "login", "sheet", "sheet-sync", "logout", "growth", "build", "spell", "feat", "class", "species", "background", "choose", "help"]);
  assert.deepEqual(dd.options[0].options.map((item: any) => item.name), ["kind", "ability", "proficiency", "other", "mode", "dc", "version", "note"]);
  assert.deepEqual(dd.options.find((item: any) => item.name === "damage").options.map((item: any) => [item.name, item.required]), [
    ["dice", true], ["ability", false], ["magic", false], ["other", false], ["critical", false], ["version", false], ["note", false],
  ]);
  assert.deepEqual(dd.options.find((item: any) => item.name === "build").options.map((item: any) => item.name), ["class", "level", "subclass", "species", "background", "version"]);
  assert.deepEqual(dd.options.find((item: any) => item.name === "growth").options.map((item: any) => [item.name, item.required]), [["class", false], ["level", false], ["subclass", false], ["species", false], ["background", false], ["version", false]]);
  for (const command of ["growth", "build"]) {
    const species = dd.options.find((item: any) => item.name === command).options.find((item: any) => item.name === "species");
    assert.equal(species.choices, undefined);
    assert.equal(species.max_length, 100);
    assert.match(species.description, /自由輸入/u);
  }
  assert.deepEqual(dd.options.find((item: any) => item.name === "spell").options.map((item: any) => item.name), ["term", "class", "level", "school", "version"]);
  assert.deepEqual(dd.options.find((item: any) => item.name === "feat").options.map((item: any) => item.name), ["term", "category", "version"]);
  assert.deepEqual(dd.options.find((item: any) => item.name === "choose").options.map((item: any) => [item.name, item.required]), [["kind", true], ["name", true], ["action", false]]);

  assert.match(BOT_HELP_HOME, /目前收錄的 TRPG 系統/u);
  assert.match(BOT_HELP_HOME, /Double Cross 3rd[\s\S]*\/dx/u);
  assert.match(BOT_HELP_HOME, /Dungeons & Dragons[\s\S]*\/dd/u);
  assert.match(BOT_HELP_ROBOT, /全域指令/u);
  assert.match(BOT_HELP_ROBOT, /\/dx/u);
  assert.match(COC_HELP_ROBOT, /\/cc help/u);
  assert.match(DX3_HELP_ROBOT, /\/dx check/u);
  assert.match(DX3_HELP_ROBOT, /\/dx combat/u);
  assert.match(DD_HELP_ROBOT, /\/dd check/u);
});

function validateOptions(path: string, options: any[]): void {
  assert.ok(options.length <= 25, `${path} 超過 Discord 每層 25 個選項上限`);
  let optionalSeen = false;
  for (const option of options) {
    if (option.type !== 1 && option.type !== 2) {
      if (option.required === false || option.required === undefined) optionalSeen = true;
      if (option.required === true) assert.equal(optionalSeen, false, `${path}.${option.name} 的 required 選項排在 optional 後面`);
    }
    if (option.options) validateOptions(`${path}.${option.name}`, option.options);
  }
}
