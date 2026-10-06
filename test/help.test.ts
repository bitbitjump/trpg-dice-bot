import assert from "node:assert/strict";
import test from "node:test";
import { CocHelpIndex, formatPublicHelpEntry } from "../src/coc/help.ts";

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
