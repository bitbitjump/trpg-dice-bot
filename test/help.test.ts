import assert from "node:assert/strict";
import test from "node:test";
import { CocHelpIndex, formatHelpEntry, formatKpReference, formatPublicHelpEntry, isDelayedStatBlock, normalizeHelpTerm } from "../src/coc/help.ts";
import { MonsterPresetIndex } from "../src/coc/monster-presets.ts";
import { DND_HELP_FILES, loadDndHelp } from "../src/dnd/help.ts";
import { formatDndBroadCategory } from "../src/dnd/help-presentation.ts";

test("D&D CSV 合併為同一個 Discord 與網站搜尋索引", async () => {
  assert.deepEqual(DND_HELP_FILES, ["dnd_規則詞條.csv"]);
  const help = await loadDndHelp();
  assert.ok(help.count() >= 200);
  assert.equal(help.search("Advantage").type, "entry");
  assert.equal(help.search("戰士").type, "entry");
  assert.equal(help.search("Longsword").type, "entry");
  assert.equal(help.search("Material Plane").type, "entry");
  assert.equal(help.search("火球術").type, "entry");
  assert.equal(help.search("警覺").type, "entry");
  assert.match(help.get("警覺")!.category, /專長\/2014/u);
  assert.match(help.get("罪犯")!.category, /背景\/2014/u);
  assert.match(help.get("警覺（2024）")!.category, /專長\/2024/u);
  const drow = help.search("卓爾");
  assert.equal(drow.type === "entry" && drow.entry.key, "卓爾精靈");
  for (const [query, expected] of [["雅靈", "雅靈精靈"], ["艾拉卓", "雅靈精靈"], ["影靈", "影靈精靈"], ["夏達凱", "影靈精靈"]]) {
    const result = help.search(query);
    assert.equal(result.type === "entry" && result.entry.key, expected);
  }
  assert.equal(help.search("法師升級進程").type, "entry");
  const surprise = help.search("突襲");
  assert.equal(surprise.type, "entry");
  if (surprise.type === "entry") {
    assert.match(surprise.entry.publicText, /2014/u);
    assert.match(surprise.entry.sourceBasis, /5\.2\.1[\s\S]*5\.1/u);
  }
  assert.match(help.get("力竭")!.sourceBasis, /5\.2\.1[\s\S]*5\.1/u);
  const terms = new Map<string, Set<string>>();
  for (const entry of help.allEntries()) {
    for (const term of [entry.key, ...entry.aliases]) {
      const owners = terms.get(normalizeHelpTerm(term)) ?? new Set<string>();
      owners.add(entry.key);
      terms.set(normalizeHelpTerm(term), owners);
    }
    for (const related of entry.related) assert.notEqual(help.search(related).type, "missing", `${entry.key} 的 related「${related}」不存在`);
  }
  assert.deepEqual([...terms].filter(([, owners]) => owners.size > 1), []);
});

test("D&D 全部詞條通過新手查詢與資料品質稽核", async () => {
  const help = await CocHelpIndex.load(new URL("../data/dnd_規則詞條.csv", import.meta.url));
  assert.equal(help.count(), 2_599);
  const terms = new Map<string, Set<string>>();
  for (const entry of help.allEntries()) {
    assert.ok(entry.category.trim(), `${entry.key} 缺少分類`);
    assert.ok(entry.kind.trim(), `${entry.key} 缺少 kind`);
    assert.ok(entry.sourceBasis.trim(), `${entry.key} 缺少來源基礎`);
    assert.match(entry.publicText, /[\p{Script=Han}]/u, `${entry.key} 沒有繁中正文`);
    assert.doesNotMatch(entry.publicText, /&(?:#x?[0-9A-Fa-f]+|[A-Za-z]+);|<[^>]+>/u, `${entry.key} 含 HTML 殘留`);
    assert.doesNotMatch(`${entry.publicText}\n${entry.kpQuickReference ?? ""}`, /(^|[^A-Za-z])KP([^A-Za-z]|$)|守秘人/u, `${entry.key} 把 D&D 的 DM 誤稱為 KP`);
    for (const line of `${entry.publicText}\n${entry.kpQuickReference ?? ""}`.split(/\r?\n/u)) {
      if (/(?:\/dd\b|骰塔|機器人|\bBot\b)/u.test(line)) assert.match(line, /^-# /u, `${entry.key} 的指令／Bot 說明必須使用 -#`);
    }
    if (entry.kind === "topic") assert.ok(entry.publicText.trim().length >= 30, `${entry.key} 主題詞條只有一句空泛定義`);
    const paragraphs = entry.publicText.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph.length >= 50 && !paragraph.startsWith("【規則資料】"));
    assertNoNearDuplicateParagraphs(entry.key, paragraphs, 0.88);
    for (const term of [entry.key, ...entry.aliases]) {
      const owners = terms.get(normalizeHelpTerm(term)) ?? new Set<string>();
      owners.add(entry.key);
      terms.set(normalizeHelpTerm(term), owners);
    }
  }
  assert.deepEqual([...terms].filter(([, owners]) => owners.size > 1), []);
  assert.match(help.get("角色建立")!.publicText, /沒有唯一正確的選擇順序[^]*和 DM 一起確認/u);
  assert.match(help.get("職業")!.publicText, /不限制角色的性格、出身或故事方向[^]*若想兼職/u);
  assert.match(help.get("世界觀")!.publicText, /官方設定、自訂世界[^]*先和 DM 確認/u);
  assert.match(help.get("神祇")!.publicText, /角色不必只用職業決定信仰[^]*玩家可以選擇/u);

  const runtime = await loadDndHelp();
  for (const category of ["種族", "職業", "背景", "技能", "法術", "專長", "生物"]) {
    const paragraphs = formatDndBroadCategory(runtime, category)!.split(/\n/u).map((paragraph) => paragraph.trim()).filter((paragraph) => (
      paragraph.length >= 30
      && !paragraph.startsWith("**")
      && !paragraph.startsWith("-#")
      && !/^(?:想了解可以查|更多詞條|可查詞條)：/u.test(paragraph)
    ));
    assertNoNearDuplicateParagraphs(`D&D｜${category}`, paragraphs, 0.65);
  }
});

function assertNoNearDuplicateParagraphs(label: string, paragraphs: string[], threshold: number): void {
  for (let left = 0; left < paragraphs.length; left++) for (let right = left + 1; right < paragraphs.length; right++) {
    const similarity = paragraphSimilarity(paragraphs[left]!, paragraphs[right]!);
    assert.ok(similarity < threshold, `${label} 內文重疊（${similarity.toFixed(2)}）：${paragraphs[left]}／${paragraphs[right]}`);
  }
}

function paragraphSimilarity(left: string, right: string): number {
  const bigrams = (value: string): Set<string> => {
    const normalized = value.normalize("NFKC").replace(/[\s\p{P}\p{S}]+/gu, "");
    return new Set(Array.from({ length: Math.max(0, normalized.length - 1) }, (_, index) => normalized.slice(index, index + 2)));
  };
  const leftBigrams = bigrams(left);
  const rightBigrams = bigrams(right);
  let shared = 0;
  for (const bigram of leftBigrams) if (rightBigrams.has(bigram)) shared += 1;
  return shared / Math.max(1, Math.min(leftBigrams.size, rightBigrams.size));
}

test("DX3 詞條 CSV 可供 Discord 與網站共用搜尋", async () => {
  const help = await CocHelpIndex.load(new URL("../data/DX3_規則詞條.csv", import.meta.url));
  assert.ok(help.count() >= 10);
  assert.equal(help.search("暴擊").type, "entry");
  assert.equal(help.search("侵蝕率").type, "entry");
  const check = help.search("判定");
  assert.equal(check.type, "entry");
  if (check.type === "entry") assert.match(check.entry.publicText, /骰池[\s\S]*Critical[\s\S]*修正/u);
});

test("載入完整 CoC CSV 並以 key、alias、分類及近似詞搜尋", async () => {
  const help = await CocHelpIndex.load();
  assert.ok(help.count() >= 300);
  assert.equal(help.search("醫學").type, "entry");
  assert.equal(help.search("hard success").type, "entry");
  assert.equal(help.search("現代職業").type, "category");
  assert.notEqual(help.search("困難成攻").type, "missing");
});

test("Discord 公開 Help 不包含 KP 快速參考", async () => {
  const help = await CocHelpIndex.load();
  const result = help.search("醫學");
  assert.equal(result.type, "entry");
  if (result.type !== "entry") return;
  const publicText = formatPublicHelpEntry(result.entry);
  assert.ok(publicText.includes(result.entry.publicText));
  if (result.entry.kpQuickReference) assert.ok(!publicText.includes(result.entry.kpQuickReference));
});

test("Discord 的 KP 參考有清楚的村規分級與怪物數值分段", async () => {
  const help = await CocHelpIndex.load();
  const skill = help.get("技能")!;
  const privateText = formatHelpEntry(skill, true);
  assert.match(privateText, /\*\*村規\*\*[\s\S]+\n- 01–30[^\n]+\n- 31–50/u);
  assert.doesNotMatch(formatPublicHelpEntry(skill), /村規\*\*|\n- 01–30/u);
  const ghoul = help.get("食屍鬼")!;
  assert.match(formatKpReference(ghoul.kpQuickReference!), /\*\*數值\*\*[\s\S]+\n\n\*\*戰鬥\*\*[\s\S]+\n\n\*\*SAN\*\*/u);
  assert.equal(new MonsterPresetIndex(help).get("食屍鬼")?.hp, 13);
});

test("建角財務、技能點分配與戰役老化可從原詞條查到", async () => {
  const help = await CocHelpIndex.load();
  assert.ok(help.get("信用評級")?.related.includes("現金與資產表"));
  assert.match(help.get("現金與資產表")!.publicText, /1920 年代[\s\S]*現代[\s\S]*\$1,600／\$40,000／\$200/u);
  assert.match(help.get("技能點分配")!.publicText, /EDU × 4[\s\S]*INT × 2[\s\S]*45／22／9/u);
  assert.ok(help.get("年齡調整")?.related.includes("遊戲中老化"));
  assert.match(help.get("遊戲中老化")!.publicText, /38 歲到 52 歲[\s\S]*兩次 EDU/u);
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

test("怪物範本讀取 CSV 的分類、順序、別名與可明確轉成表單的數值", async () => {
  const help = await CocHelpIndex.load();
  const presets = new MonsterPresetIndex(help);
  const withStats = help.entriesUnder("克蘇魯神話/怪物").filter((entry) => /^【數值】/mu.test(entry.kpQuickReference ?? ""));
  assert.deepEqual(presets.search("").map(({ name }) => name), withStats.map(({ key }) => key));
  assert.ok(help.browse("克蘇魯神話/怪物").entries.includes("夏塔克鳥"));
  assert.equal(presets.get("夏塔克鳥"), undefined);
  assert.ok(presets.search("", true).length > 25);
  const ghoul = presets.search("Ghoul")[0]!;
  assert.deepEqual([ghoul.hp, ghoul.dex, ghoul.build, ghoul.attacks, ghoul.attack], [13, 65, 1, 3, "格鬥:40:1D6+1D4"]);
  assert.equal(presets.get("人面鼠")?.attack, "格鬥:35:1D4-2");
  assert.equal(presets.get("星之彩")?.attack, undefined);
  assert.equal(presets.get("鑽地魔蟲")?.attacks, undefined);
  assert.equal(presets.get("奈亞拉托提普")?.hp, undefined);
  assert.equal(presets.get("阿撒托斯")?.dex, undefined);
  assert.equal(presets.get("克蘇魯")?.attack, "格鬥:100:1D6+21D6");
  assert.equal(presets.get("神祇與存在"), undefined);
  assert.equal(presets.get("外神"), undefined);
});

test("主持詞條由同一份 CSV 提供給 Discord 和網站", async () => {
  const help = await CocHelpIndex.load();
  assert.deepEqual(help.browse("主持").entries, ["時間流逝", "主持檢定", "主持戰鬥", "主持追逐", "主持理智檢定"]);
  assert.equal(help.search("何時擲骰").type, "entry");
  for (const entry of help.entriesUnder("主持")) {
    for (const related of entry.related) assert.notEqual(help.search(related).type, "missing");
  }
});

test("創角導讀沿用 CSV，含實際車卡步驟與年齡規則連結", async () => {
  const help = await CocHelpIndex.load();
  const result = help.search("角色建立");
  assert.equal(result.type, "entry");
  if (result.type !== "entry") return;
  assert.equal(result.entry.key, "角色創建");
  assert.match(result.entry.publicText, /\/cc create[\s\S]+7 取 5[\s\S]+4 取 3[\s\S]+2 取 1/u);
  assert.ok(result.entry.related.includes("年齡調整"));
});

test("新增的公職與社福職業可依別名查到完整建角欄位", async () => {
  const help = await CocHelpIndex.load();
  for (const [query, key] of [["社工", "社會工作師"], ["外交人員", "外交官"], ["議員", "民選官員"]]) {
    const result = help.search(query);
    assert.equal(result.type, "entry");
    if (result.type === "entry") {
      assert.equal(result.entry.key, key);
      assert.ok(result.entry.occupationPoints && result.entry.occupationSkills && result.entry.creditRating);
    }
  }
  assert.ok(help.browse("職業/公共行政與外交").entries.includes("政務官"));
  assert.ok(help.browse("職業/社會人士").entries.includes("社福個案助理"));
});

test("資料室新分類可瀏覽，化身數值維持 KP 權限並可供戰鬥範本使用", async () => {
  const help = await CocHelpIndex.load();
  const mythos = help.browse("克蘇魯神話").categories;
  for (const category of ["神話年表", "神祕典籍與禁忌知識", "世界地理", "神祇與存在", "怪物", "重要人物"]) {
    assert.ok(mythos.includes(`克蘇魯神話/${category}`));
  }
  const bloodyTongue = help.search("Bloody Tongue");
  assert.equal(bloodyTongue.type, "entry");
  if (bloodyTongue.type === "entry") {
    assert.equal(bloodyTongue.entry.key, "血腥之舌");
    assert.ok(isDelayedStatBlock(bloodyTongue.entry));
    assert.doesNotMatch(formatPublicHelpEntry(bloodyTongue.entry), /HP 70|1D100/u);
  }
  const presets = new MonsterPresetIndex(help);
  assert.equal(presets.get("黑法老")?.hp, 15);
  assert.equal(presets.get("黑法老")?.attacks, undefined);
  assert.equal(presets.get("太古永生者"), undefined);
});

test("奈亞化身由主詞條連到獨立條目，區分譯名相近的原作形態", async () => {
  const help = await CocHelpIndex.load();
  const parent = help.get("奈亞拉托提普");
  assert.deepEqual(help.search("奈亞化身"), { type: "entry", entry: parent });
  assert.ok(parent);
  const avatars = help.browse("克蘇魯神話/神祇與存在/化身").entries;
  for (const [name, key] of [
    ["Haunter of the Dark", "黑暗住民"],
    ["Dweller in Darkness", "暗夜嚎叫者"],
    ["Tick-Tock Man", "滴答人"],
    ["Kruschtya Equation", "克魯什恰方程式"],
  ]) {
    const result = help.search(name);
    assert.equal(result.type, "entry");
    assert.equal(result.entry.key, key);
    assert.ok(parent.related.includes(key));
    assert.ok(result.entry.related.includes(parent.key));
    assert.ok(avatars.includes(key));
  }
  const presets = new MonsterPresetIndex(help);
  assert.equal(presets.get("暗夜嚎叫者"), undefined);
  assert.ok(help.get("克蘇魯")?.related.includes("萬鯊之父"));
  assert.ok(help.get("哈斯塔")?.related.includes("翡翠喇嘛"));
});
