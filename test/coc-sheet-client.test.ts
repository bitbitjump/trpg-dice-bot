import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { CocSheetClient, parseSheetDirectory, parseSpreadsheetId, resolveCocSheetValue } from "../src/coc/sheet-client.ts";

const SHEET_URL = "https://docs.google.com/spreadsheets/d/12345678901234567890/edit?usp=sharing";

test("實際兩種模板欄位、合併專精與最終值解析；空白模板不冒充角色", async () => {
  for (const [fixtureName, sheetName] of [["coc-auto-v3", "人物卡"], ["coc-icehand", "空白角卡"]]) {
    const fixture = JSON.parse(await readFile(new URL(`fixtures/${fixtureName}-layout.json`, import.meta.url), "utf8"));
    const rows = blankRows(sheetName === "人物卡" ? 76 : 139, 43);
    for (const [address, value] of Object.entries(fixture.cells)) setCell(rows, address, String(value));
    const client = new CocSheetClient(1_000, 0, async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/htmlview")) return new Response(directoryHtml(sheetName));
      if (url.pathname.endsWith("/htmlview/sheet")) return new Response("<table></table>");
      assert.ok(url.pathname.endsWith("/export"));
      assert.equal(url.searchParams.get("format"), "csv");
      assert.equal(url.searchParams.get("gid"), "12345");
      return new Response(toCsv(rows));
    });
    await assert.rejects(client.load(SHEET_URL), /缺少角色名稱/u);
    setCell(rows, sheetName === "人物卡" ? "B5" : "H4", "測試角色，非模板資料");
    const addresses = sheetName === "人物卡"
      ? ["S6", "S7", "S8", "S9", "S10", "S11", "S12", "S13", "Q14"]
      : ["K18", "K20", "K22", "K24", "K26", "K28", "K30", "K32", "K34"];
    addresses.forEach((address, i) => setCell(rows, address, String(40 + i * 5)));
    if (sheetName === "人物卡") {
      setCell(rows, "Q6", "10"); setCell(rows, "S6", "65");
      setCell(rows, "F27", "10"); setCell(rows, "L27", "72");
      setCell(rows, "Y57", "76"); setCell(rows, "Y28", "63");
    }
    const result = await client.load(SHEET_URL);
    assert.ok(result.character.values.filter((field) => field.kind === "skill").length >= 10);
    assert.equal(result.character.values.some((field) => field.name === "放棄的技能點"), false);
    if (sheetName === "人物卡") {
      assert.equal(resolveCocSheetValue(result.character, "STR").value, 65);
      assert.equal(resolveCocSheetValue(result.character, "心理學").value, 72);
      assert.equal(resolveCocSheetValue(result.character, "射擊（手槍）").value, 76);
      assert.equal(resolveCocSheetValue(result.character, "藝術／手藝（偽造）").value, 63);
      assert.equal(resolveCocSheetValue(result.character, "科學（數學）").value, 1);
    } else {
      assert.equal(resolveCocSheetValue(result.character, "搜查").value, 25);
      assert.equal(resolveCocSheetValue(result.character, "藝術／手藝（演技）").value, 5);
    }
    setCell(rows, addresses[0], "=BROKEN_FORMULA()");
    await assert.rejects(client.load(SHEET_URL), /缺少人物屬性/u);
    addresses.forEach((address) => setCell(rows, address, "0"));
    await assert.rejects(client.load(SHEET_URL), /空白模板/u);
  }
});

test("只接受固定 docs.google.com 試算表網址", () => {
  assert.equal(parseSpreadsheetId(SHEET_URL), "12345678901234567890");
  assert.throws(() => parseSpreadsheetId("https://evil.example/spreadsheets/d/12345678901234567890/edit"), /無效/u);
  assert.throws(() => parseSpreadsheetId("http://docs.google.com/spreadsheets/d/12345678901234567890/edit"), /無效/u);
});

test("COC7 自動角色卡 V3 依固定儲存格解析屬性與技能", async () => {
  const rows = blankRows(76, 25);
  setCell(rows, "A1", "COC 克蘇魯神話7版中文人物卡");
  setCell(rows, "O4", "人物屬性");
  setCell(rows, "S5", "最終值"); setCell(rows, "L25", "合計"); setCell(rows, "Y25", "合計");
  setCell(rows, "B5", "測試調查員");
  for (const [address, value] of Object.entries({ S6: 60, S7: 55, S8: 50, S9: 65, S10: 45, S11: 70, S12: 80, S13: 75, Q14: 40 })) setCell(rows, address, String(value));
  setCell(rows, "B27", "心理學"); setCell(rows, "L27", "66");
  setCell(rows, "P39", "偵查"); setCell(rows, "Y39", "72");
  const client = new CocSheetClient(1_000, 0, async (input) => new Response(
    new URL(String(input)).pathname.endsWith("/htmlview") ? directoryHtml("人物卡") : toCsv(rows),
  ));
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
  setCell(rows, "K17", "最終值"); setCell(rows, "R88", "一般成功"); setCell(rows, "AQ88", "一般成功");
  setCell(rows, "H4", "冰川測試員");
  for (const [address, value] of Object.entries({ K18: 60, K20: 55, K22: 50, K24: 45, K26: 65, K28: 70, K30: 75, K32: 80, K34: 35 })) setCell(rows, address, String(value));
  setCell(rows, "AC129", "圖書館使用"); setCell(rows, "AQ129", "74");
  const client = new CocSheetClient(1_000, 0, async (input) => {
    const url = new URL(String(input));
    return new Response(url.pathname.endsWith("/htmlview") ? directoryHtml("空白角卡") : toCsv(rows));
  });
  const binding = await client.load(SHEET_URL);
  assert.equal(binding.character.template, "coc7_icehand");
  assert.equal(resolveCocSheetValue(binding.character, "圖書館使用").value, 74);
});

function blankRows(rowCount: number, columnCount: number): string[][] {
  return Array.from({ length: rowCount }, () => Array<string>(columnCount).fill(""));
}

function directoryHtml(sheet: string): string {
  return `items.push({name: "${sheet}", pageUrl: "https:\\/\\/docs.google.com\\/htmlview\\/sheet?gid=12345", gid: "12345",initialSheet: false});`;
}

test("工作表 ID 由公開名稱對照讀取，不依賴模板 ID，不執行來源腳本", () => {
  const html = `${directoryHtml("人物卡")}\n${directoryHtml("空白角卡")}\n<script>throw new Error("do not execute");</script>`;
  assert.deepEqual([...parseSheetDirectory(html)], [["人物卡", "12345"], ["空白角卡", "12345"]]);
  assert.throws(() => parseSheetDirectory(directoryHtml("人物卡") + directoryHtml("人物卡")), /不唯一/u);
});

function setCell(rows: string[][], address: string, value: string): void {
  const match = /^([A-Z]+)(\d+)$/u.exec(address)!;
  let column = 0;
  for (const char of match[1]!) column = column * 26 + char.charCodeAt(0) - 64;
  rows[Number(match[2]) - 1]![column - 1] = value;
}

function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map((value) => `"${value.replace(/"/gu, '""')}"`).join(",")).join("\n");
}
