import assert from "node:assert/strict";
import test from "node:test";
import {
  dndCheckRequest,
  dndDamageRequest,
  dndDeathRequest,
  formatDndCheckResult,
  formatDndDamageResult,
  runDndCheck,
  runDndDamage,
  runDndDeath,
} from "../src/dnd/checks.ts";
import { SequenceRandomSource } from "../src/rng.ts";
import { DndInteractions } from "../src/dnd/interactions.ts";
import { loadDndHelp } from "../src/dnd/help.ts";
import { findDndCatalogEntry } from "../src/dnd/catalog.ts";
import { dndHelpDetails, formatDndBroadCategory, formatDndCategory, formatDndHelpSummary, formatDndPublicSummary, resolveDndBroadCategory } from "../src/dnd/help-presentation.ts";
import { formatDndMonsterHp, isDndMonsterHpEntry, suggestDndMonsterHp } from "../src/dnd/monster-hp.ts";
import type { FeatureInteraction } from "../src/discord/feature-interactions.ts";

test("D&D 普通、優勢與劣勢會選正確 D20 並列出修正來源", () => {
  const request = dndCheckRequest({ kind: "check", mode: "advantage", version: "2024", ability: 3, proficiency: 2, other: -1, dc: 15 });
  const result = runDndCheck(request, new SequenceRandomSource([7, 13]));
  assert.equal(result.selected, 13);
  assert.equal(result.total, 17);
  assert.equal(result.success, true);
  const text = formatDndCheckResult(result, "調查");
  assert.match(text, /D20：7、\*\*13\*\*｜優勢取 13/u);
  assert.match(text, /屬性修正：\+3[\s\S]*熟練加值：\+2[\s\S]*其他修正：-1/u);
  assert.match(text, /總值：13 \+ 3 \+ 2 − 1 = 17/u);

  const disadvantage = runDndCheck(dndCheckRequest({ ...request, mode: "disadvantage" }), new SequenceRandomSource([7, 13]));
  assert.equal(disadvantage.selected, 7);
});

test("D&D 攻擊自然 20 與自然 1 覆蓋 AC 但能力檢定不自動成敗", () => {
  const critical = runDndCheck(dndCheckRequest({ kind: "attack", mode: "normal", version: "2024", ability: -99, proficiency: 0, other: 0, dc: 30 }), new SequenceRandomSource([20]));
  assert.equal(critical.success, true);
  assert.match(formatDndCheckResult(critical), /自動命中[\s\S]*重擊/u);
  const miss = runDndCheck(dndCheckRequest({ kind: "attack", mode: "normal", version: "2024", ability: 99, proficiency: 0, other: 0, dc: 1 }), new SequenceRandomSource([1]));
  assert.equal(miss.success, false);
  const check = runDndCheck(dndCheckRequest({ kind: "check", mode: "normal", version: "2024", ability: 20, proficiency: 0, other: 0, dc: 10 }), new SequenceRandomSource([1]));
  assert.equal(check.success, true);
});

test("D&D 重擊只加倍傷害骰並保留各固定修正一次", () => {
  const request = dndDamageRequest({ dice: "1d8", critical: true, ability: 3, magic: 1, other: -2, version: "2024" });
  const result = runDndDamage(request, new SequenceRandomSource([5, 7]));
  assert.deepEqual(result.values, [5, 7]);
  assert.equal(result.total, 14);
  const text = formatDndDamageResult(result, "長劍");
  assert.match(text, /重擊改擲 2d8/u);
  assert.match(text, /每顆骰：5、7 → 12/u);
  assert.match(text, /總傷害：12 \+ 3 \+ 1 − 2 = 14 = \*\*14\*\*/u);
  const minimum = runDndDamage(dndDamageRequest({ dice: "1d4", ability: -10, version: "2024" }), new SequenceRandomSource([1]));
  assert.equal(minimum.total, 0);
});

test("D&D 死亡豁免處理自然 1、自然 20、三成功與三失敗", () => {
  const base = dndDeathRequest({ successes: 0, failures: 1, mode: "normal", version: "2024" });
  const one = runDndDeath(base, new SequenceRandomSource([1]));
  assert.equal(one.failures, 3);
  assert.equal(one.outcome, "dead");
  const twenty = runDndDeath(base, new SequenceRandomSource([20]));
  assert.deepEqual([twenty.successes, twenty.failures, twenty.outcome], [0, 0, "revive"]);
  const stable = runDndDeath(dndDeathRequest({ ...base, successes: 2, failures: 0 }), new SequenceRandomSource([10]));
  assert.equal(stable.outcome, "stable");
  const dead = runDndDeath(dndDeathRequest({ ...base, failures: 2 }), new SequenceRandomSource([2]));
  assert.equal(dead.outcome, "dead");
});

test("D&D 判定 Modal 預填現值並在原面板調整與擲骰", async () => {
  const calls: Array<{ url: string; method: string; body: any }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: String(input), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const controller = new DndInteractions("app", undefined, new SequenceRandomSource([18]));
    const base = { guild_id: "guild", channel_id: "channel", member: { user: { id: "user" } } };
    await controller.openCheck(interaction("open", 2, base), dndCheckRequest({ kind: "attack", mode: "normal", version: "2024", ability: 3, proficiency: 2, other: 1, dc: 15 }), "長劍");
    const opened = calls.at(-1)!.body;
    assert.match(opened.data.content, /屬性：\+3｜熟練：\+2｜其他：\+1/u);
    const editId = componentId(opened.data.components, "調整數值");
    await controller.handle(interaction("edit", 3, { ...base, data: { custom_id: editId } }));
    const modal = calls.at(-1)!.body;
    assert.equal(modal.type, 9);
    assert.deepEqual(modal.data.components.map((row: any) => row.components[0].value), ["3", "2", "1", "15", "長劍"]);
    await controller.handle(interaction("submit", 5, { ...base, data: { custom_id: modal.data.custom_id, components: modalValues({ ability: "4", proficiency: "3", other: "-1", dc: "18", note: "魔法長劍" }) } }));
    const adjusted = calls.at(-1)!;
    assert.equal(calls.at(-2)!.body.type, 6);
    assert.match(adjusted.url, /\/messages\/@original$/u);
    assert.match(adjusted.body.content, /屬性：\+4｜熟練：\+3｜其他：-1/u);
    await controller.handle(interaction("roll", 3, { ...base, data: { custom_id: componentId(adjusted.body.components, "擲骰") } }));
    const rolled = calls.at(-1)!;
    assert.equal(calls.at(-2)!.body.type, 6);
    assert.match(rolled.body.content, /D20：\*\*18\*\*/u);
    assert.match(rolled.body.content, /總值：18 \+ 4 \+ 3 − 1 = 24/u);
  } finally { globalThis.fetch = originalFetch; }
});

test("D&D 死亡豁免在原面板累積並可重設", async () => {
  const calls: Array<{ body: any }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init = {}) => {
    calls.push({ body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const controller = new DndInteractions("app", undefined, new SequenceRandomSource([1]));
    const base = { guild_id: "guild", channel_id: "channel", member: { user: { id: "user" } } };
    await controller.openDeath(interaction("death", 2, base), dndDeathRequest({ successes: 0, failures: 0, mode: "normal", version: "2024" }));
    const opened = calls.at(-1)!.body;
    await controller.handle(interaction("death-roll", 3, { ...base, data: { custom_id: componentId(opened.data.components, "擲死亡豁免") } }));
    const rolled = calls.at(-1)!.body;
    assert.match(rolled.content, /失敗：●●○ 2\/3/u);
    assert.match(rolled.content, /自然 1：失敗兩次/u);
    await controller.handle(interaction("death-reset", 3, { ...base, data: { custom_id: componentId(rolled.components, "重設") } }));
    assert.match(calls.at(-1)!.body.content, /失敗：○○○ 0\/3/u);
  } finally { globalThis.fetch = originalFetch; }
});

test("D&D 詳細查詢使用私人分頁並在原訊息切換", async () => {
  const calls: Array<{ url: string; body: any }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: String(input), body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const controller = new DndInteractions("app");
    const base = { guild_id: "guild", channel_id: "channel", member: { user: { id: "user" } } };
    await controller.openCatalog(interaction("catalog", 2, base), `${"第一頁內容。".repeat(260)}\n${"第二頁內容。".repeat(260)}`);
    const opened = calls.at(-1)!.body;
    assert.equal(opened.data.flags, 64);
    assert.match(opened.data.content, /第 1／[23] 頁/u);
    const nextId = componentId(opened.data.components, "下一頁");
    await controller.handle(interaction("catalog-next", 3, { ...base, data: { custom_id: nextId } }));
    assert.equal(calls.at(-2)!.body.type, 6);
    const updated = calls.at(-1)!;
    assert.match(updated.url, /\/messages\/@original$/u);
    assert.match(updated.body.content, /第 2／[23] 頁/u);

    const stale = await controller.handle(interaction("catalog-stale", 3, { ...base, data: { custom_id: nextId } }));
    assert.equal(stale, true);
    assert.match(calls.at(-1)!.body.data.content, /面板已經更新/u);
    assert.equal(calls.at(-1)!.body.data.flags, 64);
  } finally { globalThis.fetch = originalFetch; }
});

test("D&D growth 面板預填角色、調整後原地顯示本級選擇並可查法術", async () => {
  const calls: Array<{ url: string; body: any }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: String(input), body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const controller = new DndInteractions("app", await loadDndHelp());
    const base = { guild_id: "guild", channel_id: "channel", member: { user: { id: "user" } } };
    await controller.openGrowth(interaction("growth", 2, base), { className: "法師", level: 5, subclass: "塑能學派", species: "人類", background: "侍僧", version: "2014", fromSheet: true });
    const opened = calls.at(-1)!.body;
    assert.equal(opened.data.flags, 64);
    assert.match(opened.data.content, /升到 5 級[\s\S]*3環法術位[\s\S]*法術書/u);

    await controller.handle(interaction("growth-edit", 3, { ...base, data: { custom_id: componentId(opened.data.components, "調整角色") } }));
    const modal = calls.at(-1)!.body;
    assert.equal(modal.type, 9);
    assert.deepEqual(modal.data.components.map((row: any) => row.components[0].value), ["法師", "5", "塑能學派", "人類", "侍僧"]);

    await controller.handle(interaction("growth-submit", 5, { ...base, data: { custom_id: modal.data.custom_id, components: modalValues({ class: "法師", level: "2", subclass: "", species: "人類", background: "" }) } }));
    assert.equal(calls.at(-2)!.body.type, 6);
    const updated = calls.at(-1)!.body;
    assert.match(updated.content, /升到 2 級[\s\S]*選擇職業分支/u);
    assert.match(calls.at(-1)!.url, /\/messages\/@original$/u);

    await controller.handle(interaction("growth-spells", 3, { ...base, data: { custom_id: componentId(updated.components, "可用法術") } }));
    assert.equal(calls.at(-2)!.body.type, 6);
    assert.match(calls.at(-1)!.body.content, /法師[\s\S]*1環/u);

    await controller.handle(interaction("growth-subclasses", 3, { ...base, data: { custom_id: componentId(calls.at(-1)!.body.components, "職業分支") } }));
    const subclassView = calls.at(-1)!.body;
    const subclassSelect = componentWithPlaceholder(subclassView.components, "選擇後套用到升級面板");
    assert.ok(subclassSelect.options.some((option: any) => option.label === "塑能學派"));
    await controller.handle(interaction("growth-subclass-select", 3, { ...base, data: { custom_id: subclassSelect.custom_id, values: ["塑能學派"] } }));
    assert.match(calls.at(-1)!.body.content, /職業：法師｜分支：塑能學派/u);
  } finally { globalThis.fetch = originalFetch; }
});

test("D&D 所有種族都先顯示摘要，分類只推薦核心項目", async () => {
  const help = await loadDndHelp();
  const tiefling = help.get("提夫林")!;
  const summary = formatDndHelpSummary(tiefling);
  assert.match(summary, /可查特性：年齡、陣營、體型、黑暗視覺、煉獄抗性、煉獄傳承、語言/u);
  assert.doesNotMatch(summary, /你在看距離你60尺範圍內/u);
  assert.ok(summary.length < 700);
  assert.deepEqual(dndHelpDetails(tiefling).map((detail) => detail.label), ["年齡", "陣營", "體型", "黑暗視覺", "煉獄抗性", "煉獄傳承", "語言"]);
  for (const key of ["人類", "矮人", "精靈", "半身人", "龍裔", "侏儒", "半精靈", "半獸人", "提夫林"]) {
    const entry = help.get(key)!;
    const card = formatDndHelpSummary(entry);
    assert.match(card, new RegExp(`\\*\\*${key}\\*\\*`, "u"));
    assert.match(card, /分類：/u);
    assert.ok(card.length < 700, `${key} 應顯示精簡摘要`);
    assert.doesNotMatch(card, /【規則資料】/u);
  }
  assert.match(formatDndHelpSummary(help.get("人類")!), /可查特性：年齡、陣營、體型、語言/u);
  assert.match(formatDndHelpSummary(help.get("人類")!), /-# 從下方選單/u);
  assert.doesNotMatch(formatDndHelpSummary(help.get("人類")!), /人類在近二十歲時成年/u);

  const category = help.search("種族");
  assert.equal(category.type, "category");
  const text = formatDndCategory(help, category as Extract<typeof category, { type: "category" }>);
  assert.match(text, /種族（2014）／物種（2024）[^]*祖源不必限制在單一種族[^]*-# 骰塔預設先列 2014 核心種族[^]*想了解可以查：人類、矮人、精靈、半身人[^]*常見分支：高等精靈、木精靈、卓爾精靈/u);
  assert.doesNotMatch(text, /種族說明：混合祖源|世界觀限定|艾伯倫居民|龍紋/u);
  const classCategory = formatDndBroadCategory(help, "職業")!;
  assert.match(classCategory, /職業決定角色[^]*不限制角色的性格、出身或故事方向[^]*若想兼職，先和 DM 確認[^]*想了解可以查：野蠻人、吟遊詩人、牧師/u);
  assert.equal(classCategory.match(/若想兼職/gu)?.length, 1, "職業導讀不得重複");
  assert.match(classCategory, /-# 可先查核心職業，再用 `\/dd growth`/u);
  assert.doesNotMatch(classCategory, /其他分類：|請用 `\/dd help/u);
  assert.match(formatDndBroadCategory(help, "技能")!, /18 項標準技能[^]*想了解可以查：運動、特技、巧手、隱匿[^]*察覺[^]*說服/u);
  assert.match(formatDndBroadCategory(help, "法術")!, /想了解可以查：魔法飛彈、護盾術、治療傷勢/u);
  assert.match(formatDndBroadCategory(help, "專長")!, /想了解可以查：警覺、幸運、健壯、哨兵、戰鬥施法者、強弩專家、巨武大師、神射手、治療師、機動性、魔法學徒、適應力/u);
  assert.match(formatDndBroadCategory(help, "背景")!, /想了解可以查：侍僧、罪犯、平民英雄、貴族、學者、士兵、隱士、化外之民、公會工匠、水手、藝人/u);
  assert.ok(resolveDndBroadCategory(help, "技能"));

  const drow = help.search("卓爾");
  assert.equal(drow.type, "entry");
  if (drow.type === "entry") {
    assert.equal(drow.entry.key, "卓爾精靈");
    assert.match(formatDndHelpSummary(drow.entry), /可查特性：高級黑暗視覺、日光敏感、卓爾魔法、卓爾武器訓練/u);
    assert.deepEqual(dndHelpDetails(drow.entry).map((detail) => detail.label), ["高級黑暗視覺", "日光敏感", "卓爾魔法", "卓爾武器訓練"]);
  }
  const darkElf = help.search("黑暗精靈");
  assert.equal(darkElf.type === "entry" && darkElf.entry.key, "卓爾精靈");
  for (const [query, expected] of [
    ["雅靈", "雅靈精靈"],
    ["艾拉卓", "雅靈精靈"],
    ["影靈", "影靈精靈"],
    ["夏達凱", "影靈精靈"],
    ["名人冒險家的子孫", "名人冒險者後裔"],
    ["競爭對手實習生", "競爭實習生"],
    ["噩夢纏身", "鬼纏者"],
  ] as const) {
    const found = help.search(query);
    assert.equal(found.type === "entry" && found.entry.key, expected, `${query} 應直接解析到 ${expected}`);
  }

  const lucky = help.get("幸運")!;
  assert.equal(lucky.kind, "feat");
  assert.deepEqual(dndHelpDetails(lucky).map((detail) => detail.label), ["完整效果"]);
  assert.match(formatDndHelpSummary(lucky), /可查特性：完整效果/u);

  assert.match(help.get("警覺")!.category, /專長\/2014/u);
  assert.match(help.get("罪犯")!.category, /背景\/2014/u);
  assert.match(help.get("警覺（2024）")!.category, /專長\/2024/u);

  const bard = findDndCatalogEntry(help, "職業", { term: "吟遊詩人", version: "2014" })!;
  const levels = dndHelpDetails(bard);
  assert.ok(levels.length > 1);
  assert.match(levels[0]!.body, /^1級｜/u);
  assert.doesNotMatch(levels[0]!.body, /^2級｜/mu);
  assert.match(formatDndHelpSummary(bard), /可查等級／特性：[^\n]+共 \d+ 項/u);
});

test("D&D 主條目可公開但不建立延續查詢按鈕，回到摘要只在展開後出現", async () => {
  const calls: Array<{ url: string; body: any }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: String(input), body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const help = await loadDndHelp();
    const controller = new DndInteractions("app", help);
    const base = { guild_id: "guild", channel_id: "channel", member: { user: { id: "user" } } };
    const guide = formatDndBroadCategory(help, "種族")!;
    const topic = controller.helpTopicComponents(guide, "user") as any[];
    assert.ok(componentId(topic, "公開這條規則"));
    assert.throws(() => componentId(topic, "人類"), /找不到按鈕/u);
    assert.throws(() => componentWithPlaceholder(topic, "直接選擇推薦詞條"), /找不到選單/u);

    await controller.handle(interaction("topic-public", 3, { ...base, data: { custom_id: componentId(topic, "公開這條規則") }, message: { content: guide } } as any));
    const publicCall = calls.find((call) => /\/webhooks\/app\/token-topic-public$/u.test(call.url) && call.body?.content);
    assert.equal(publicCall?.body.content, guide);
    assert.equal(componentId(calls.at(-1)!.body.components, "已公開").startsWith("ddtopic:"), true);

    calls.length = 0;
    const humanEntry = help.get("人類")!;
    const humanComponents = controller.helpComponents(humanEntry, "user", false) as any[];
    assert.throws(() => componentId(humanComponents, "回到摘要"), /找不到按鈕/u);

    const detail = componentWithPlaceholder(humanComponents, "選一項特性查看詳細");
    await controller.handle(interaction("human-detail", 3, { ...base, data: { custom_id: detail.custom_id, values: ["0"] } }));
    const expanded = calls.at(-1)!.body;
    assert.match(expanded.content, /特性｜年齡/u);
    assert.ok(componentId(expanded.components, "回到摘要"));

    await controller.handle(interaction("human-summary", 3, { ...base, data: { custom_id: componentId(expanded.components, "回到摘要") } }));
    const returned = calls.at(-1)!.body;
    assert.doesNotMatch(returned.content, /特性｜年齡/u);
    assert.throws(() => componentId(returned.components, "回到摘要"), /找不到按鈕/u);
  } finally { globalThis.fetch = originalFetch; }
});

test("D&D 怪物 HP 依等級與體魄提供可調整的私密建議", async () => {
  assert.deepEqual(suggestDndMonsterHp(1, "standard"), {
    level: 1, profile: "standard", label: "標準", hitDie: 8, firstLevel: 8, perLevel: 5, hp: 8,
  });
  assert.equal(suggestDndMonsterHp(5, "standard").hp, 28);
  const help = await loadDndHelp();
  assert.equal(isDndMonsterHpEntry(help.get("精靈")!), true);
  assert.equal(isDndMonsterHpEntry(help.get("狼")!), true);
  assert.equal(isDndMonsterHpEntry(help.get("吟遊詩人")!), false);
  assert.match(formatDndMonsterHp(help.get("精靈")!, 5, "standard", 10), /等級建議：8 \+ \(5 − 1\) × 5 = \*\*28 HP\*\*[\s\S]*採用最大 HP：38/u);
});

test("D&D 生物的 DM 血量面板可選等級、微調與手填，公開摘要不含 HP", async () => {
  const calls: Array<{ url: string; body: any }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: String(input), body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const help = await loadDndHelp();
    const elf = help.get("精靈")!;
    const controller = new DndInteractions("app", help);
    const base = { guild_id: "guild", channel_id: "channel", member: { user: { id: "dm" } } };
    const components = controller.helpComponents(elf, "dm", true) as any[];
    assert.throws(() => componentId(controller.helpComponents(help.get("吟遊詩人")!, "dm", true) as any[], "DM：怪物血量"), /找不到按鈕/u);

    const dmId = componentId(components, "DM：敵人／NPC 血量");
    await controller.handle(interaction("dm-detail", 3, { ...base, data: { custom_id: dmId } }));
    const deferred = calls.find((call) => call.body?.type === 5);
    const firstPrivate = calls.find((call) => /\/messages\/@original$/u.test(call.url));
    assert.equal(deferred!.body.data.flags, 64);
    assert.match(firstPrivate!.body.content, /DM 私密｜精靈｜敵人／NPC 血量[\s\S]*戰鬥等級：1[\s\S]*採用最大 HP：8/u);

    calls.length = 0;
    const levelMenu = componentWithPlaceholder(firstPrivate!.body.components, "選擇戰鬥等級");
    await controller.handle(interaction("hp-level", 3, { ...base, data: { custom_id: levelMenu.custom_id, values: ["5"] } }));
    const levelFive = calls.at(-1)!.body;
    assert.match(levelFive.content, /戰鬥等級：5[\s\S]*採用最大 HP：28/u);

    calls.length = 0;
    await controller.handle(interaction("hp-plus", 3, { ...base, data: { custom_id: componentId(levelFive.components, "HP +10") } }));
    const adjusted = calls.at(-1)!.body;
    assert.match(adjusted.content, /本場調整：\+10[\s\S]*採用最大 HP：38/u);

    calls.length = 0;
    await controller.handle(interaction("hp-edit", 3, { ...base, data: { custom_id: componentId(adjusted.components, "手動輸入") } }));
    const modal = calls.at(-1)!.body;
    assert.deepEqual(modal.data.components.map((row: any) => row.components[0].value), ["5", "38"]);
    await controller.handle(interaction("hp-submit", 5, { ...base, data: { custom_id: modal.data.custom_id, components: modalValues({ level: "8", hp: "65" }) } }));
    assert.match(calls.at(-1)!.body.content, /戰鬥等級：8[\s\S]*採用最大 HP：65/u);

    calls.length = 0;
    const publicId = componentId(components, "公開這條規則");
    await controller.handle(interaction("public-summary", 3, { ...base, data: { custom_id: publicId, }, message: { content: formatDndHelpSummary(elf) } } as any));
    const publicCall = calls.find((call) => /\/webhooks\/app\/token-public-summary$/u.test(call.url) && call.body?.content);
    assert.ok(publicCall);
    assert.equal(publicCall!.body.content, formatDndPublicSummary(elf));
    assert.doesNotMatch(publicCall!.body.content, /採用最大 HP|等級建議|DM 私密/u);
  } finally { globalThis.fetch = originalFetch; }
});

function interaction(id: string, type: number, extra: Partial<FeatureInteraction>): FeatureInteraction { return { id, token: `token-${id}`, type, ...extra }; }
function componentId(rows: any[], label: string): string { for (const row of rows) for (const component of row.components ?? []) if (component.label === label) return component.custom_id; throw new Error(`找不到按鈕 ${label}`); }
function componentWithPlaceholder(rows: any[], placeholder: string): any { for (const row of rows) for (const component of row.components ?? []) if (component.placeholder === placeholder) return component; throw new Error(`找不到選單 ${placeholder}`); }
function modalValues(values: Record<string, string>): any[] { return Object.entries(values).map(([custom_id, value]) => ({ type: 1, components: [{ type: 4, custom_id, value }] })); }
