import assert from "node:assert/strict";
import test from "node:test";
import { COMMANDS } from "../src/discord/commands.ts";

test("新版 Slash Commands 結構符合 Discord 的選項數與 required 排序", () => {
  assert.deepEqual(COMMANDS.map((command) => command.name), ["r", "sr", "cc", "sc", "help", "trpg", "save", "thread", "table", "privacy"]);
  for (const command of COMMANDS) validateOptions(command.name, command.options ?? []);
});

test("擲骰次數在 Discord 指令介面不再設 20 次上限", () => {
  for (const commandName of ["r", "sr"]) {
    const command = COMMANDS.find((item) => item.name === commandName)!;
    const times = command.options?.find((item: any) => item.name === "times") as any;
    assert.equal(times.max_value, undefined);
  }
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
