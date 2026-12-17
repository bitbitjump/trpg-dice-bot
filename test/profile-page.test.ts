import assert from "node:assert/strict";
import test from "node:test";
import { renderProfilePage } from "../src/profile/page.ts";

test("五癮頁包含完整流程，且內嵌 JavaScript 可通過語法解析", () => {
  const html = renderProfilePage("骰塔", "測試者", undefined, "mobile-sid");
  assert.match(html, /TRPG 五癮檢測/u);
  assert.match(html, /按住拖曳排行/u);
  assert.match(html, /儲存至 Discord/u);
  assert.match(html, /下載完整 PNG/u);
  assert.match(html, /自我介紹時可以放的/u);
  assert.match(html, /跑團前可以放的/u);
  assert.match(html, /帶團前可以放的/u);
  assert.match(html, /分別下載勾選 PNG/u);
  assert.match(html, /checkbox\.onchange=renderExportPreview/u);
  assert.match(html, /for\(const item of selected\)await download\(item\.chapters,item\.name\)/u);
  assert.match(html, /自我介紹.*跑團前.*帶團前/u);
  assert.match(html, /linear-gradient\(90deg,#f00/u);
  assert.match(html, /rank-placeholder/u);
  assert.match(html, /讓我們深入淺出/u);
  assert.match(html, /summaryCard/u);
  assert.doesNotMatch(html, /團務相關？/u);
  assert.doesNotMatch(html, /通常文字團習慣？/u);
  assert.doesNotMatch(html, /團員不了解規則？/u);
  assert.match(html, /mobile-sid/u);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)].map((match) => match[1]);
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Function(scripts[0]));
});
