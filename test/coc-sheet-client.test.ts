import assert from "node:assert/strict";
import test from "node:test";
import { CocSheetClient, parseSpreadsheetId, resolveCocSheetValue } from "../src/coc/sheet-client.ts";

const SHEET_URL = "https://docs.google.com/spreadsheets/d/12345678901234567890/edit?usp=sharing";

test("只接受固定 docs.google.com 試算表網址", () => {
  assert.equal(parseSpreadsheetId(SHEET_URL), "12345678901234567890");
  assert.throws(() => parseSpreadsheetId("https://evil.example/spreadsheets/d/12345678901234567890/edit"), /無效/u);
  assert.throws(() => parseSpreadsheetId("http://docs.google.com/spreadsheets/d/12345678901234567890/edit"), /無效/u);
});

test("COC7 自動角色卡 V3 依固定儲存格解析屬性與技能", async () => {
  const rows = blankRows(76, 25);
  setCell(rows, "A1", "COC 克蘇魯神話7版中文人物卡");
  setCell(rows, "O5", "人物屬性");
  setCell(rows, "B5", "測試調查員");
  for (const [address, value] of Object.entries({ S6: 60, S7: 55, S8: 50, S9: 65, S10: 45, S11: 70, S12: 80, S13: 75, Q14: 40 })) setCell(rows, address, String(value));
  setCell(rows, "B27", "心理學"); setCell(rows, "L27", "66");
  setCell(rows, "P39", "偵查"); setCell(rows, "Y39", "72");
  const client = new CocSheetClient(1_000, 0, async () => new Response(toCsv(rows), { status: 200 }));
  const binding = await client.load(SHEET_URL);
  assert.equal(binding.character.template, "coc7_auto_v3");
  assert.equal(binding.character.name, "測試調查員");
  assert.equal(resolveCocSheetValue(binding.character, "DEX").value, 55);
  assert.equal(resolveCocSheetValue(binding.character, "搜查").value, 72);
});

test("冰川角色卡只在對應工作表與固定欄位命中", async () => {
  const rows = blankRows(139, 50);
  setCell(rows, "B4", "調查員姓名（ＰＣ）");
  setCell(rows, "B17", "屬性");
  setCell(rows, "H4", "冰川測試員");
  for (const [address, value] of Object.entries({ K18: 60, K20: 55, K22: 50, K24: 45, K26: 65, K28: 70, K30: 75, K32: 80, K34: 35 })) setCell(rows, address, String(value));
  setCell(rows, "AC129", "圖書館使用"); setCell(rows, "AQ129", "74");
  const client = new CocSheetClient(1_000, 0, async (input) => {
    const url = new URL(String(input));
    return url.searchParams.get("sheet") === "空白角卡"
      ? new Response(toCsv(rows), { status: 200 })
      : new Response("missing", { status: 400 });
  });
  const binding = await client.load(SHEET_URL);
  assert.equal(binding.character.template, "coc7_icehand");
  assert.equal(resolveCocSheetValue(binding.character, "圖書館使用").value, 74);
});

function blankRows(rowCount: number, columnCount: number): string[][] {
  return Array.from({ length: rowCount }, () => Array<string>(columnCount).fill(""));
}

function setCell(rows: string[][], address: string, value: string): void {
  const match = /^([A-Z]+)(\d+)$/u.exec(address)!;
  let column = 0;
  for (const char of match[1]!) column = column * 26 + char.charCodeAt(0) - 64;
  rows[Number(match[2]) - 1]![column - 1] = value;
}

function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map((value) => `"${value.replace(/"/gu, '""')}"`).join(",")).join("\n");
}
