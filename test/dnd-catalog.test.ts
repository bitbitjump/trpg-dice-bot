import assert from "node:assert/strict";
import test from "node:test";
import { loadDndHelp } from "../src/dnd/help.ts";
import { dndGrowthRequest, formatBackgroundCatalog, formatClassCatalog, formatDndBuild, formatDndGrowth, formatDndGrowthView, formatFeatCatalog, formatSpeciesCatalog, formatSpellCatalog } from "../src/dnd/catalog.ts";

test("D&D 角色支援會列出截至目前等級的能力且不混入未達等級", async () => {
  const help = await loadDndHelp();
  const text = formatDndBuild(help, { className: "法師", level: 5, species: "人類", background: "侍僧" });
  assert.match(text, /D&D 2014[\s\S]*法師 5[\s\S]*1 級：奧術恢復、施法[\s\S]*4 級：屬性值提升/u);
  assert.doesNotMatch(text, /6 級/u);
  assert.match(text, /種族摘要：[\s\S]*背景摘要：/u);
});

test("D&D 角色支援可從綁定角卡預填且手動欄位優先", async () => {
  const help = await loadDndHelp();
  const sheet = { name: "角色", level: 3, template: "adventurers_guild_v2" as const, species: "人類 Human", background: "學者 Sage", classes: [{ name: "法師", level: 3 }], fields: [], summary: {} };
  assert.match(formatDndBuild(help, {}, sheet), /法師 3[\s\S]*已從綁定角卡預填/u);
  assert.match(formatDndBuild(help, { className: "戰士", level: 2 }, sheet), /戰士 2/u);
});

test("D&D growth 只列目標等級的新能力、進程變化與必選項目", async () => {
  const help = await loadDndHelp();
  const wizardFive = formatDndGrowth(help, { className: "法師", level: 5, subclass: "塑能學派", species: "人類", background: "侍僧" });
  assert.match(wizardFive, /升到 5 級[\s\S]*3環法術位：— → 2[\s\S]*新開放 3環法術位/u);
  assert.match(wizardFive, /需要處理的選擇[\s\S]*法術書[\s\S]*2 個/u);
  assert.doesNotMatch(wizardFive, /奧術恢復/u);
  assert.match(formatDndGrowthView(help, { className: "法師", level: 5, species: "人類" }, "spells"), /3環[\s\S]*火球術/u);

  const fighterFour = formatDndGrowth(help, { className: "戰士", level: 4, species: "矮人" });
  assert.match(fighterFour, /屬性值提升[\s\S]*專長替代規則/u);
  const wizardTwo = formatDndGrowth(help, { className: "法師", level: 2, species: "人類" });
  assert.match(wizardTwo, /選擇職業分支[\s\S]*尚未指定職業分支/u);
});

test("D&D growth 從角卡預填但保留手動覆寫，並顯示種族等級能力", async () => {
  const help = await loadDndHelp();
  const sheet = { name: "角色", level: 3, template: "adventurers_guild_v2" as const, species: "提夫林", background: "侍僧", classes: [{ name: "法師", level: 3, subclass: "塑能學派" }], fields: [], summary: {} };
  const prefilled = dndGrowthRequest({}, sheet);
  assert.deepEqual({ className: prefilled.className, level: prefilled.level, subclass: prefilled.subclass, species: prefilled.species, background: prefilled.background, fromSheet: prefilled.fromSheet }, { className: "法師", level: 3, subclass: "塑能學派", species: "提夫林", background: "侍僧", fromSheet: true });
  assert.match(formatDndGrowth(help, prefilled), /種族｜煉獄傳承[\s\S]*已從綁定角卡預填/u);
  assert.equal(dndGrowthRequest({ className: "戰士", level: 4, species: "人類" }, sheet).className, "戰士");
});

test("法術與專長可按分類列出並按中英文名稱展開", async () => {
  const help = await loadDndHelp();
  assert.match(formatSpellCatalog(help, { className: "法師", level: 3, category: "塑能" }), /火球術/u);
  assert.match(formatSpellCatalog(help, { term: "Fireball" }), /火球術[\s\S]*敏捷豁免/u);
  assert.match(formatFeatCatalog(help, { category: "起源", version: "2024" }), /警覺[\s\S]*魔法學徒/u);
  assert.match(formatFeatCatalog(help, { term: "Alert", version: "2024" }), /警覺[\s\S]*先攻/u);
});

test("職業、分支、種族與背景可展開到完整 SRD 資料卡", async () => {
  const help = await loadDndHelp();
  assert.match(formatClassCatalog(help, { term: "法師" }), /生命骰[\s\S]*奧術恢復[\s\S]*施法/u);
  assert.match(formatClassCatalog(help, { term: "塑能學派" }), /法師職業分支[\s\S]*強力戲法/u);
  assert.match(formatSpeciesCatalog(help, { term: "人類" }), /Human，在多數 D&D 世界中[\s\S]*玩家種族（2014）[\s\S]*速度/u);
  assert.match(formatBackgroundCatalog(help, { term: "侍僧" }), /背景（2014）[\s\S]*技能熟練/u);
  const holdPerson = formatSpellCatalog(help, { term: "Hold Person" });
  assert.match(holdPerson, /人類定身術[\s\S]*施法時間[\s\S]*射程[\s\S]*構材[\s\S]*持續時間[\s\S]*效果[\s\S]*升環施法[\s\S]*職業/u);
  assert.doesNotMatch(holdPerson, /Choose a humanoid|must succeed on a Wisdom saving throw/u);
  assert.match(formatSpellCatalog(help, { term: "Hold Person", version: "2024" }), /人類定身術（2024）[\s\S]*SRD 原文/u);
});
