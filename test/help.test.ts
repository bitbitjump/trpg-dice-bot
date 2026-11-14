import assert from "node:assert/strict";
import test from "node:test";
import { CocHelpIndex, formatPublicHelpEntry, isDelayedStatBlock } from "../src/coc/help.ts";

test("載入完整 CoC CSV 並以 key、alias、分類及近似詞搜尋", async () => {
  const help = await CocHelpIndex.load();
  assert.ok(help.count() >= 300);
  assert.equal(help.search("醫學").type, "entry");
  assert.equal(help.search("hard success").type, "entry");
  assert.equal(help.search("現代職業").type, "category");
  assert.notEqual(help.search("困難成攻").type, "missing");
});

test("公開 Help 永遠不包含 KP 快速參考", async () => {
  const help = await CocHelpIndex.load();
  const result = help.search("醫學");
  assert.equal(result.type, "entry");
  if (result.type !== "entry") return;
  const publicText = formatPublicHelpEntry(result.entry);
  assert.ok(publicText.includes(result.entry.publicText));
  if (result.entry.kpQuickReference) assert.ok(!publicText.includes(result.entry.kpQuickReference));
});

test("有歧義的 alias 只列候選，不擅自選一條規則", async () => {
  const help = await CocHelpIndex.load();
  const result = help.search("駕駛");
  assert.equal(result.type, "candidates");
});

test("年齡調整多行內容、神話人物別名與怪物的公開和 KP 欄位可從正式資料查詢", async () => {
  const help = await CocHelpIndex.load();
  const age = help.search("年齡修正");
  assert.equal(age.type, "entry");
  if (age.type === "entry") {
    assert.equal(age.entry.key, "年齡調整");
    assert.match(age.entry.publicText, /15–19[\s\S]*80–89[\s\S]*1D100[\s\S]*99/u);
  }
  const people = help.search("重要人物");
  assert.equal(people.type, "category");
  if (people.type === "category") assert.ok(people.entries.includes("蘭道夫・卡特"));
  const carter = help.search("Randolph Carter");
  assert.equal(carter.type, "entry");
  if (carter.type === "entry") assert.equal(carter.entry.key, "蘭道夫・卡特");
  const ghoul = help.get("食屍鬼");
  assert.ok(ghoul?.kpQuickReference && isDelayedStatBlock(ghoul));
  assert.match(formatPublicHelpEntry(ghoul), /皮克曼/u);
  assert.ok(!formatPublicHelpEntry(ghoul).includes(ghoul.kpQuickReference));
});
