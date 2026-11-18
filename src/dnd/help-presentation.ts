import type { CocHelpEntry, CocHelpIndex, HelpSearchResult } from "../coc/help.ts";
import { formatHelpEntry } from "../coc/help.ts";
import { isDndMonsterHpEntry } from "./monster-hp.ts";

export type DndHelpDetail = { label: string; body: string };
export type DndHelpCategoryResult = Extract<HelpSearchResult, { type: "category" }>;

const SUMMARY_KINDS = new Set(["species", "class", "subclass", "background", "feat", "creature", "monster", "npc"]);
const COMMON_SUGGESTIONS: ReadonlyArray<{ matches: RegExp; entries: readonly string[] }> = [
  { matches: /(?:玩家)?種族/u, entries: ["人類", "矮人", "精靈", "半身人", "龍裔", "侏儒", "半精靈", "半獸人", "提夫林"] },
  { matches: /職業/u, entries: ["野蠻人", "吟遊詩人", "牧師", "德魯伊", "戰士", "武僧", "聖騎士", "遊俠", "遊蕩者", "術士", "契術師", "法師"] },
  { matches: /背景/u, entries: ["侍僧", "罪犯", "平民英雄", "貴族", "學者", "士兵", "隱士", "化外之民", "公會工匠", "水手", "藝人"] },
  { matches: /技能/u, entries: ["運動", "特技", "巧手", "隱匿", "奧秘", "歷史", "調查", "自然", "宗教", "馴獸", "洞悉", "醫藥", "察覺", "求生", "欺瞞", "威嚇", "表演", "說服"] },
  { matches: /法術/u, entries: ["魔法飛彈", "護盾術", "治療傷勢", "治療真言", "偵測魔法", "人類定身術", "火球術", "反制法術", "解除魔法"] },
  { matches: /專長/u, entries: ["警覺", "幸運", "健壯", "哨兵", "戰鬥施法者", "強弩專家", "巨武大師", "神射手", "治療師", "機動性", "魔法學徒", "適應力"] },
  { matches: /生物|怪物/u, entries: ["哥布林", "獸人", "狼", "骷髏", "殭屍", "食人魔", "梟熊", "巨魔"] },
];
const SECONDARY_SUGGESTIONS: ReadonlyArray<{ matches: RegExp; label: string; entries: readonly string[] }> = [
  { matches: /(?:玩家)?種族/u, label: "常見分支", entries: ["高等精靈", "木精靈", "卓爾精靈", "丘陵矮人", "山地矮人", "輕足半身人", "壯心半身人", "人類變體"] },
];
const BROAD_LABELS = new Set(["種族", "玩家種族", "職業", "背景", "技能", "法術", "專長", "生物", "怪物"]);
const CATEGORY_INTROS: ReadonlyArray<{ matches: RegExp; paragraphs: readonly string[] }> = [
  { matches: /(?:玩家)?種族/u, paragraphs: [
    "種族（2014）／物種（2024）描述角色的生理祖源與天生特性；文化、故鄉、家庭和個性不必由物種決定。",
    "角色的祖源不必限制在單一種族。角色可以同時承襲多個物種、族群或超自然血統；規則數值通常選一套主要種族／物種資料，其他祖源可放在外觀、語言、文化、家族與背景故事中。",
    "-# 骰塔預設先列 2014 核心種族。",
  ] },
  { matches: /技能/u, paragraphs: [
    "技能描述角色在特定活動上的訓練。DM 依角色實際行動選擇能力值，再判斷技能熟練是否適用；技能名稱不是只能用固定屬性的動作清單。",
    "18 項標準技能涵蓋體能、知識、感官與社交。查單一技能可看常見用途，再由 DM 依場景決定 DC 與採用的能力值。",
  ] },
  { matches: /職業/u, paragraphs: [
    "職業決定角色的生命骰、核心能力、熟練、升級進程與多數戰鬥定位；職業分支會在指定等級加入更專門的能力。",
    "-# 可先查核心職業，再用 `/dd growth` 依目標等級確認本級新能力、法術環級與必須做的選擇。",
  ] },
  { matches: /背景/u, paragraphs: [
    "背景描述角色成為冒險者以前的生活與訓練，通常提供技能、工具、語言、裝備或背景能力；它和自由撰寫的背景故事可以互相補充。",
  ] },
  { matches: /法術/u, paragraphs: [
    "法術可依職業、環級與學派查詢。施放時間、射程、構材、專注、持續時間及升環效果都以單一法術條目為準。",
  ] },
  { matches: /專長/u, paragraphs: [
    "專長是可選的角色能力；是否開放、取得時機與先決條件由採用版本、職業進程及 DM 決定。",
  ] },
  { matches: /生物|怪物/u, paragraphs: [
    "生物與怪物條目用來辨識可遭遇的生物、族群與常見特徵。任何玩家物種也可能成為敵人或 NPC，不會被排除在戰鬥用途之外。",
    "-# 公開卡只提供辨識與敘事摘要；目前團務的 DM 可從單一生物詞條開啟私密怪物 HP 面板，依等級與體魄調整本場數值。",
  ] },
];

export function shouldSummarizeDndHelp(entry: CocHelpEntry): boolean {
  return SUMMARY_KINDS.has(entry.kind);
}

export function dndHelpDetails(entry: CocHelpEntry): DndHelpDetail[] {
  if (!shouldSummarizeDndHelp(entry)) return [];
  const classLevels = levelSections(entry.publicText);
  if (classLevels.length) return classLevels.slice(0, 25);
  const sections = namedSections(entry.publicText)
    .filter((section) => section.label !== "規則資料")
    .slice(0, 25);
  if (sections.length) return sections;
  if ((entry.kind === "feat" && entry.publicText.length > 60)
    || (entry.kind === "background" && entry.publicText.length > 180)) {
    return [{ label: entry.kind === "feat" ? "完整效果" : "完整背景資料", body: entry.publicText }];
  }
  return [];
}

export function formatDndHelpSummary(entry: CocHelpEntry): string {
  if (!shouldSummarizeDndHelp(entry)) return fit(formatHelpEntry(entry, false), 1_850);
  const details = dndHelpDetails(entry);
  const intro = firstSummary(entry.publicText);
  const lines = [`**${safe(entry.key)}**`];
  if (intro) lines.push(intro);
  lines.push(`分類：${safe(entry.category.replaceAll("/", " › "))}`);
  if (details.length) {
    const visible = details.slice(0, 8).map((detail) => safe(detail.label)).join("、");
    lines.push(`可查${entry.kind === "class" || entry.kind === "subclass" ? "等級／特性" : "特性"}：${visible}${details.length > 8 ? `等（共 ${details.length} 項）` : ""}`);
    lines.push(isDndMonsterHpEntry(entry)
      ? `-# 從下方選單一次查看一項；${entry.kind === "species" ? "敵人／NPC" : "怪物"} HP 由 DM 私密面板調整。`
      : "-# 從下方選單一次查看一項，避免一次貼出整篇內容。");
  }
  if (entry.related.length) lines.push(`想了解可以查：${entry.related.slice(0, 8).map(safe).join("、")}`);
  return fit(lines.join("\n"), 1_850);
}

export function formatDndPublicSummary(entry: CocHelpEntry): string {
  const text = formatDndHelpSummary(entry);
  return shouldSummarizeDndHelp(entry)
    ? text.replace(/\n-# 從下方選單一次查看一項[^\n]*/u, "\n-# 需要細節時請用 `/dd help term:<詞條>` 私下查詢。")
    : text;
}

export function formatDndHelpDetail(entry: CocHelpEntry, detail: DndHelpDetail): string {
  return fit(`${formatDndHelpSummary(entry)}\n\n**特性｜${safe(detail.label)}**\n${detail.body}`, 1_900);
}

export function formatDndCategory(
  index: CocHelpIndex,
  result: DndHelpCategoryResult,
): string {
  const lines = [`**D&D｜${safe(result.label)}**`];
  const intro = CATEGORY_INTROS.find((item) => item.matches.test(result.label));
  const authored = index.get(result.label);
  if (authored && ["topic", "guide"].includes(authored.kind)) {
    lines.push(authored.publicText, ...(intro?.paragraphs.slice(1) ?? []));
  } else if (intro) lines.push(...intro.paragraphs);
  const common = commonSuggestions(index, result.label);
  if (common.length) lines.push("", `想了解可以查：${common.map(safe).join("、")}`);
  const secondary = secondarySuggestions(index, result.label);
  if (secondary?.entries.length) lines.push(`${secondary.label}：${secondary.entries.map(safe).join("、")}`);
  const speciesListing = /(?:玩家)?種族/u.test(result.label);
  const commonSet = new Set([...common, ...(secondary?.entries ?? []), ...(speciesListing ? ["混合祖源"] : [])]);
  const more = result.entries.filter((key) => !commonSet.has(key) && !isCampaignSpecificEntry(index.get(key))).slice(0, common.length ? 8 : 16);
  if (more.length) lines.push(`${common.length ? "更多詞條" : "可查詞條"}：${more.map(safe).join("、")}`);
  return fit(lines.join("\n"), 1_900);
}

export function resolveDndBroadCategory(index: CocHelpIndex, term: string | undefined): DndHelpCategoryResult | undefined {
  const label = term?.normalize("NFKC").trim();
  if (!label || !BROAD_LABELS.has(label)) return undefined;
  const searched = index.search(label);
  if (searched.type === "category") return searched;
  return { type: "category", label, ...index.browse(label) };
}

export function formatDndBroadCategory(index: CocHelpIndex, term: string | undefined): string | undefined {
  const result = resolveDndBroadCategory(index, term);
  return result ? formatDndCategory(index, result) : undefined;
}

function namedSections(text: string): DndHelpDetail[] {
  const matches = [...text.matchAll(/^【([^】\r\n]+)】[ \t]*\r?$/gmu)];
  return matches.map((match, index) => ({
    label: match[1]!.trim().slice(0, 100),
    body: text.slice(match.index! + match[0].length, matches[index + 1]?.index ?? text.length).trim(),
  })).filter((section) => section.body);
}

function levelSections(text: string): DndHelpDetail[] {
  const matches = [...text.matchAll(/^(\d{1,2})級｜/gmu)];
  const grouped = new Map<string, string[]>();
  matches.forEach((match, index) => {
    const level = `${match[1]}級能力`;
    const body = text.slice(match.index!, matches[index + 1]?.index ?? sourceStart(text, match.index!)).trim();
    if (body) grouped.set(level, [...(grouped.get(level) ?? []), body]);
  });
  return [...grouped].map(([label, bodies]) => ({ label, body: bodies.join("\n\n") }));
}

function sourceStart(text: string, after: number): number {
  const index = text.indexOf("\n來源：", after);
  return index < 0 ? text.length : index;
}

function firstSummary(text: string): string {
  const raw = text.split(/^【規則資料】[ \t]*$/mu)[0]!.trim().replace(/\s+/gu, " ");
  if (!raw) return "";
  const sentences = raw.match(/[^。！？]+[。！？]?/gu) ?? [raw];
  return shorten(sentences.slice(0, 2).join(""), 260);
}

function shorten(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function fit(text: string, max: number): string {
  return shorten(text, max);
}

function safe(value: string): string {
  return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠");
}

function isCampaignSpecificCategory(category: string): boolean {
  return /艾伯倫|龍紋|Eberron|ERLW/iu.test(category);
}

function isCampaignSpecificEntry(entry?: CocHelpEntry): boolean {
  return Boolean(entry && (
    isCampaignSpecificCategory(entry.category)
    || /龍紋/u.test(entry.key)
    || /世界觀限定/u.test(entry.notes ?? "")
  ));
}

function commonSuggestions(index: CocHelpIndex, label: string): string[] {
  const preferred = COMMON_SUGGESTIONS.find((group) => group.matches.test(label));
  const limit = /技能/u.test(label) ? 18 : 12;
  return uniqueResolved(index, preferred?.entries ?? []).slice(0, limit);
}

function secondarySuggestions(index: CocHelpIndex, label: string): { label: string; entries: string[] } | undefined {
  const preferred = SECONDARY_SUGGESTIONS.find((group) => group.matches.test(label));
  if (!preferred) return undefined;
  return { label: preferred.label, entries: uniqueResolved(index, preferred.entries) };
}

function uniqueResolved(index: CocHelpIndex, terms: readonly string[]): string[] {
  const resolved = terms.flatMap((term) => {
    const exact = index.get(term);
    if (exact) return [/\p{Script=Han}/u.test(term) ? term : exact.key];
    const searched = index.search(term);
    return searched.type === "entry" ? [/\p{Script=Han}/u.test(term) ? term : searched.entry.key] : [];
  });
  return [...new Set(resolved)];
}
