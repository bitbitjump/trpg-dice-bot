import assert from "node:assert/strict";
import test from "node:test";
import { parseAdventurersGuild } from "../src/dnd/sheet-client.ts";

test("D&D 冒險者世界角卡依固定欄位解析角色、職業、能力、技能與特性", () => {
  const rows = Array.from({ length: 81 }, () => Array<string>(100).fill(""));
  set(rows, "B2", "雷蒙德"); set(rows, "S2", "5"); set(rows, "W2", "人類 Human"); set(rows, "BA4", "學者 Sage");
  set(rows, "B3", "角色名稱"); set(rows, "T3", "等級"); set(rows, "W3", "種族");
  set(rows, "AC11", "法師"); set(rows, "AH11", "塑能學派"); set(rows, "AK11", "5");
  for (const [offset, [name, score, modifier, save]] of [["力量", "10", "+0", "+0"], ["敏捷", "14", "+2", "+2"], ["體魄", "13", "+1", "+1"], ["智力", "16", "+3", "+6"], ["感知", "13", "+1", "+1"], ["魅力", "9", "-1", "-1"]].entries()) {
    const row = 10 + offset; set(rows, `B${row}`, name); set(rows, `F${row}`, score); set(rows, `L${row}`, modifier); set(rows, `X${row}`, save);
  }
  set(rows, "E22", "運動(力量)"); set(rows, "B22", "+0"); set(rows, "E26", "奧術(智力)"); set(rows, "B26", "+6");
  set(rows, "Y51", "戰鬥施法者 War Caster"); set(rows, "AV51", "奧術恢復 Arcane Recovery"); set(rows, "B51", "語言：通用語、精靈語");
  set(rows, "Y22", "32"); set(rows, "AO22", "15"); set(rows, "AZ27", "+2"); set(rows, "B45", "+3");
  const character = parseAdventurersGuild(rows)!;
  assert.equal(character.name, "雷蒙德");
  assert.deepEqual(character.classes, [{ name: "法師", level: 5, subclass: "塑能學派" }]);
  assert.equal(character.fields.find((field) => field.name === "智力")?.value, "16（+3）");
  assert.equal(character.fields.find((field) => field.name === "奧術")?.value, "+6");
  assert.equal(character.fields.find((field) => field.name.includes("戰鬥施法者"))?.kind, "feature");
  assert.deepEqual(character.summary, { hp: 32, defense: 15, initiative: 2, proficiency: 3 });
});

test("D&D 角卡拒絕空白模板與非支援工作表", () => {
  assert.equal(parseAdventurersGuild([[]]), undefined);
  const rows = Array.from({ length: 20 }, () => Array<string>(50).fill(""));
  set(rows, "B3", "角色名稱"); set(rows, "T3", "等級"); set(rows, "W3", "種族"); set(rows, "B10", "力量");
  assert.throws(() => parseAdventurersGuild(rows), /角色名稱|等級/u);
});

function set(rows: string[][], address: string, value: string): void {
  const match = /^([A-Z]+)(\d+)$/u.exec(address)!; let column = 0;
  for (const char of match[1]!) column = column * 26 + char.charCodeAt(0) - 64;
  while (rows.length < Number(match[2])) rows.push([]);
  while (rows[Number(match[2]) - 1]!.length < column) rows[Number(match[2]) - 1]!.push("");
  rows[Number(match[2]) - 1]![column - 1] = value;
}
