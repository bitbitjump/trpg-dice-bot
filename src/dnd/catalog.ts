import type { CocHelpEntry, CocHelpIndex } from "../coc/help.ts";
import { formatHelpEntry, normalizeHelpTerm } from "../coc/help.ts";
import type { DndSheetCharacter } from "./sheet-client.ts";

export type DndBuildRequest = { className?: string; subclass?: string; species?: string; background?: string; level?: number };
export type DndCatalogFilter = { term?: string; className?: string; level?: number; category?: string };

export function formatDndBuild(help: CocHelpIndex, request: DndBuildRequest, sheet?: DndSheetCharacter): string {
  const className = clean(request.className) || sheet?.classes[0]?.name;
  const level = request.level ?? sheet?.classes[0]?.level ?? sheet?.level;
  const species = clean(request.species) || sheet?.species;
  const background = clean(request.background) || sheet?.background;
  const subclass = clean(request.subclass) || sheet?.classes[0]?.subclass;
  if (!className) throw new Error("請選擇職業；若已 /dd login，也可以省略讓骰塔從角卡預填。");
  if (!level || level < 1 || level > 20) throw new Error("請提供 1–20 的職業等級。");
  const progression = findEntry(help, "職業進程", className);
  if (!progression) throw new Error(`找不到「${className}」的 2024 職業進程。`);
  const features = parseProgression(progression.notes).filter((item) => item.level <= level);
  const classEntry = findEntry(help, "職業/核心職業", className);
  const speciesEntry = species ? findEntry(help, "生物/玩家種族", species) : undefined;
  const backgroundEntry = background ? findEntry(help, "背景", background) : undefined;
  const lines = [
    `**【D&D 2024｜角色支援】**`,
    `職業：${className} ${level}${subclass ? `｜分支：${subclass}` : ""}`,
    `種族：${species || "未指定"}｜背景：${background || "未指定"}`,
  ];
  if (classEntry) lines.push("", classEntry.publicText);
  if (speciesEntry) lines.push(`種族摘要：${speciesEntry.publicText}`);
  if (backgroundEntry) lines.push(`背景摘要：${backgroundEntry.publicText}`);
  lines.push("", `**截至 ${level} 級取得的職業能力**`);
  for (const item of features) lines.push(`- ${item.level} 級：${item.features}`);
  const choiceLevels = features.filter((item) => /選擇|分支|專長|戰鬥風格|法術|祈願|超魔|武器精通/u.test(item.features));
  if (choiceLevels.length) lines.push("", `需要留意的選擇：${choiceLevels.map((item) => `${item.level}級`).join("、")}。可再用 \`/dd spell\`、\`/dd feat\` 或 \`/dd help\` 查內容。`);
  if (sheet) lines.push("", "已從綁定角卡預填可辨識欄位；斜線指令中手動填的值會覆蓋預填。", "Discord 內的選擇只保存在 Bot 的角色設定，不會回寫 Google Sheet。");
  return lines.join("\n").slice(0, 1_950);
}

export function formatSpellCatalog(help: CocHelpIndex, filter: DndCatalogFilter): string {
  return formatCatalog(help, "法術", filter, "法術", "請用 `/dd spell term:<法術名稱>` 展開單一法術。");
}

export function formatFeatCatalog(help: CocHelpIndex, filter: DndCatalogFilter): string {
  return formatCatalog(help, "專長", filter, "專長", "請用 `/dd feat term:<專長名稱>` 展開單一專長。");
}

function formatCatalog(help: CocHelpIndex, root: string, filter: DndCatalogFilter, label: string, hint: string): string {
  const entries = help.allEntries().filter((entry) => entry.category === root || entry.category.startsWith(`${root}/`));
  if (filter.term?.trim()) {
    const normalized = normalizeHelpTerm(filter.term);
    const exact = entries.find((entry) => [entry.key, ...entry.aliases].some((term) => normalizeHelpTerm(term) === normalized));
    if (exact) return formatHelpEntry(exact, false).slice(0, 1_950);
    const partial = entries.filter((entry) => [entry.key, ...entry.aliases].some((term) => normalizeHelpTerm(term).includes(normalized)));
    if (!partial.length) throw new Error(`找不到這個 D&D ${label}。`);
    return `**D&D ${label}搜尋**\n你是不是想查：${partial.slice(0, 20).map((entry) => entry.key).join("、")}`;
  }
  const matches = entries.filter((entry) => {
    if (filter.className && !entry.related.some((item) => normalizeHelpTerm(item) === normalizeHelpTerm(filter.className!))) return false;
    if (filter.level !== undefined && !entry.category.split("/").some((part) => normalizeHelpTerm(part) === normalizeHelpTerm(filter.level === 0 ? "戲法" : `${filter.level}環`))) return false;
    if (filter.category && !entry.category.split("/").some((part) => normalizeHelpTerm(part) === normalizeHelpTerm(filter.category!))) return false;
    return true;
  });
  const filters = [filter.className && `職業 ${filter.className}`, filter.level !== undefined && (filter.level === 0 ? "戲法" : `${filter.level}環`), filter.category].filter(Boolean).join("｜") || "全部分類";
  if (!matches.length) return `**D&D ${label}｜${filters}**\n目前 SRD 5.2.1 資料中沒有符合條件的項目。`;
  const grouped = new Map<string, string[]>();
  for (const entry of matches) { const group = entry.category.split("/").slice(1).join("／") || label; const list = grouped.get(group) ?? []; list.push(entry.key); grouped.set(group, list); }
  const lines = [`**D&D ${label}｜${filters}**`, `共 ${matches.length} 項（SRD 5.2.1）`];
  for (const [group, names] of grouped) lines.push("", `**${group}**`, names.join("、"));
  lines.push("", hint);
  return lines.join("\n").slice(0, 1_950);
}

function findEntry(help: CocHelpIndex, category: string, query: string): CocHelpEntry | undefined {
  const normalized = normalizeHelpTerm(query.replace(/\([^)]*\)|（[^）]*）/gu, ""));
  return help.allEntries().find((entry) => (entry.category === category || entry.category.startsWith(`${category}/`)) && [entry.key, ...entry.aliases].some((name) => {
    const candidate = normalizeHelpTerm(name);
    return normalized === candidate || normalized.includes(candidate) || candidate.includes(normalized);
  }));
}
function parseProgression(notes?: string): Array<{ level: number; features: string }> {
  return (notes ?? "").split("¦").map((part) => { const match = /^(\d+)=([\s\S]+)$/u.exec(part.trim()); return match ? { level: Number(match[1]), features: match[2]!.trim() } : undefined; }).filter((item): item is { level: number; features: string } => Boolean(item));
}
function clean(value?: string): string | undefined { return value?.normalize("NFKC").trim() || undefined; }
