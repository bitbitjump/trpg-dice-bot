import assert from "node:assert/strict";
import test from "node:test";
import { loadDndHelp } from "../src/dnd/help.ts";
import { formatDndBuild, formatFeatCatalog, formatSpellCatalog } from "../src/dnd/catalog.ts";

test("D&D 角色支援會列出截至目前等級的能力且不混入未達等級", async () => {
  const help = await loadDndHelp();
  const text = formatDndBuild(help, { className: "法師", level: 5, species: "人類", background: "學者" });
  assert.match(text, /法師 5[\s\S]*1 級：施法[\s\S]*5 級：記憶法術/u);
  assert.doesNotMatch(text, /6 級：分支能力/u);
  assert.match(text, /種族摘要：[\s\S]*背景摘要：/u);
});

test("D&D 角色支援可從綁定角卡預填且手動欄位優先", async () => {
  const help = await loadDndHelp();
  const sheet = { name: "角色", level: 3, template: "adventurers_guild_v2" as const, species: "人類 Human", background: "學者 Sage", classes: [{ name: "法師", level: 3 }], fields: [], summary: {} };
  assert.match(formatDndBuild(help, {}, sheet), /法師 3[\s\S]*已從綁定角卡預填/u);
  assert.match(formatDndBuild(help, { className: "戰士", level: 2 }, sheet), /戰士 2/u);
});

test("法術與專長可按分類列出並按中英文名稱展開", async () => {
  const help = await loadDndHelp();
  assert.match(formatSpellCatalog(help, { className: "法師", level: 3, category: "塑能" }), /火球術/u);
  assert.match(formatSpellCatalog(help, { term: "Fireball" }), /火球術[\s\S]*敏捷豁免/u);
  assert.match(formatFeatCatalog(help, { category: "起源" }), /警覺[\s\S]*魔法學徒/u);
  assert.match(formatFeatCatalog(help, { term: "Alert" }), /警覺[\s\S]*先攻/u);
});
