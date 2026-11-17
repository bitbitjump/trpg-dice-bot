import type { CocHelpEntry, CocHelpIndex, HelpSearchResult } from "../coc/help.ts";
import { formatHelpEntry, formatKpReference } from "../coc/help.ts";

export type DndHelpDetail = { label: string; body: string };

const SUMMARY_KINDS = new Set(["species", "class", "subclass", "background", "creature", "monster", "npc"]);
const COMMON_SUGGESTIONS: ReadonlyArray<{ matches: RegExp; entries: readonly string[] }> = [
  { matches: /(?:玩家)?種族/u, entries: ["人類", "矮人", "精靈", "半身人", "龍裔", "侏儒", "半精靈", "半獸人", "提夫林"] },
  { matches: /職業/u, entries: ["野蠻人", "吟遊詩人", "牧師", "德魯伊", "戰士", "武僧", "聖騎士", "遊俠", "遊蕩者", "術士", "契術師", "法師"] },
  { matches: /背景/u, entries: ["侍僧", "罪犯", "民間英雄", "貴族", "學者", "士兵", "隱士", "外鄉人"] },
  { matches: /法術/u, entries: ["魔法飛彈", "護盾術", "治療傷勢", "治療真言", "偵測魔法", "人類定身術", "火球術", "反制法術", "解除魔法"] },
  { matches: /專長/u, entries: ["警覺", "幸運", "擒抱者", "強韌", "哨兵", "戰地施法者"] },
  { matches: /生物|怪物/u, entries: ["哥布林", "獸人", "狼", "骷髏", "殭屍", "食人魔", "梟熊", "巨魔"] },
];
const BROAD_LABELS = new Set(["種族", "玩家種族", "職業", "背景", "法術", "專長", "生物", "怪物"]);

export function shouldSummarizeDndHelp(entry: CocHelpEntry): boolean {
  return SUMMARY_KINDS.has(entry.kind) && entry.publicText.length > 650;
}

export function dndHelpDetails(entry: CocHelpEntry): DndHelpDetail[] {
  if (!shouldSummarizeDndHelp(entry)) return [];
  const classLevels = levelSections(entry.publicText);
  if (classLevels.length) return classLevels.slice(0, 25);
  return namedSections(entry.publicText)
    .filter((section) => section.label !== "規則資料")
    .slice(0, 25);
}

export function formatDndHelpSummary(entry: CocHelpEntry): string {
  if (!shouldSummarizeDndHelp(entry)) return fit(formatHelpEntry(entry, false), 1_850);
  const details = dndHelpDetails(entry);
  const intro = firstSummary(entry.publicText);
  const lines = [`**${safe(entry.key)}**`];
  if (intro) lines.push(intro);
  lines.push(`分類：${safe(entry.category.replaceAll("/", " › "))}`);
  if (details.length) {
    lines.push(`可查特性：${details.map((detail) => safe(detail.label)).join("、")}`);
    lines.push("從下方選單一次查看一項；完整數值與 DM 補充只會私密回覆。");
  }
  if (entry.related.length) lines.push(`相關：${entry.related.slice(0, 8).map(safe).join("、")}`);
  return fit(lines.join("\n"), 1_850);
}

export function formatDndPublicSummary(entry: CocHelpEntry): string {
  const text = formatDndHelpSummary(entry);
  return shouldSummarizeDndHelp(entry)
    ? text.replace(/\n從下方選單一次查看一項；完整數值與 DM 補充只會私密回覆。/u, "\n需要細節時請用 `/dd help term:<詞條>` 私下查詢。")
    : text;
}

export function formatDndHelpDetail(entry: CocHelpEntry, detail: DndHelpDetail): string {
  return fit(`${formatDndHelpSummary(entry)}\n\n**特性｜${safe(detail.label)}**\n${detail.body}`, 1_900);
}

export function formatDndDmDetail(entry: CocHelpEntry): string {
  const lines = [`**${safe(entry.key)}｜DM 詳細（私密）**`, entry.publicText];
  if (entry.kpQuickReference) lines.push("", "**DM 快速參考**", "", formatKpReference(entry.kpQuickReference));
  lines.push("", "此內容只供目前查詢者私下查看，不提供公開轉貼按鈕。");
  return lines.join("\n");
}

export function hasDndDmDetail(entry: CocHelpEntry): boolean {
  return Boolean(entry.kpQuickReference) || shouldSummarizeDndHelp(entry);
}

export function formatDndCategory(
  index: CocHelpIndex,
  result: Extract<HelpSearchResult, { type: "category" }>,
): string {
  const lines = [`**D&D｜${safe(result.label)}**`];
  const preferred = COMMON_SUGGESTIONS.find((group) => group.matches.test(result.label));
  const common = preferred?.entries.filter((key) => Boolean(index.get(key))).slice(0, 12) ?? [];
  if (common.length) lines.push(`常見建議：${common.map(safe).join("、")}`);
  if (result.categories.length) lines.push(`其他分類：${result.categories.slice(0, 10).map((item) => safe(item.split("/").at(-1) ?? item)).join("、")}`);
  const commonSet = new Set(common);
  const more = result.entries.filter((entry) => !commonSet.has(entry)).slice(0, common.length ? 8 : 16);
  if (more.length) lines.push(`${common.length ? "更多詞條" : "可查詞條"}：${more.map(safe).join("、")}`);
  lines.push("用 `/dd help term:<具體詞條>` 開啟精簡卡，再從選單查看單項內容。");
  return fit(lines.join("\n"), 1_900);
}

export function formatDndBroadCategory(index: CocHelpIndex, term: string | undefined): string | undefined {
  const label = term?.normalize("NFKC").trim();
  if (!label || !BROAD_LABELS.has(label)) return undefined;
  const searched = index.search(label);
  if (searched.type === "category") return formatDndCategory(index, searched);
  const listing = index.browse(label);
  return formatDndCategory(index, { type: "category", label, ...listing });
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
