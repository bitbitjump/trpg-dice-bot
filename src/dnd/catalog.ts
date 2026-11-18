import type { CocHelpEntry, CocHelpIndex } from "../coc/help.ts";
import { formatHelpEntry, normalizeHelpTerm } from "../coc/help.ts";
import type { DndSheetCharacter } from "./sheet-client.ts";
import type { DndEdition } from "./srd-help.ts";

export type DndBuildRequest = { className?: string; subclass?: string; species?: string; background?: string; level?: number; version?: DndEdition };
export type DndCatalogFilter = { term?: string; className?: string; level?: number; category?: string; version?: DndEdition };
export type DndGrowthRequest = DndBuildRequest & { fromSheet?: boolean };
export type DndGrowthView = "summary" | "spells" | "feats" | "subclasses";

type ProgressionItem = { level: number; name: string; detail?: string; choice?: string };
type ProgressionTable = { name: string; type: string; values: Record<string, string> };
type ProgressionMetadata = { version: number; progression: ProgressionItem[]; tables?: ProgressionTable[] };

export function dndGrowthRequest(request: DndGrowthRequest, sheet?: DndSheetCharacter): DndGrowthRequest {
  return {
    className: clean(request.className) || sheet?.classes[0]?.name,
    level: request.level ?? sheet?.classes[0]?.level ?? sheet?.level,
    subclass: clean(request.subclass) || sheet?.classes[0]?.subclass,
    species: clean(request.species) || sheet?.species,
    background: clean(request.background) || sheet?.background,
    version: request.version ?? "2014",
    fromSheet: request.fromSheet ?? Boolean(sheet),
  };
}

export function formatDndGrowth(help: CocHelpIndex, request: DndGrowthRequest): string {
  const version = request.version ?? "2014";
  if (request.level !== undefined && (request.level < 1 || request.level > 20 || !Number.isInteger(request.level))) throw new Error("目標等級必須是 1–20 的整數。");
  const missing = [!clean(request.className) && "職業", request.level === undefined && "目標等級", !clean(request.species) && "種族"].filter(Boolean);
  if (missing.length) return [
    `**【D&D ${version}｜升級支援】**`,
    `還需要：${missing.join("、")}`,
    "-# 按「調整角色」填入職業、分支（可留空）、種族、背景（可留空）與升到的等級。",
    request.fromSheet ? "-# 已從角卡預填能辨識的欄位；你仍可手動修改。" : "-# 若先使用 `/dd login`，下次開啟時會自動預填角卡內容。",
  ].join("\n");

  const className = clean(request.className)!;
  const species = clean(request.species)!;
  const background = clean(request.background);
  const subclass = clean(request.subclass);
  const level = request.level!;
  const classEntry = findEntry(help, `職業/${version}/核心職業`, className);
  if (!classEntry) throw new Error(`找不到「${className}」的 ${version} 職業資料。`);
  const speciesEntry = findEntry(help, `生物/玩家種族/${version}`, species);
  const backgroundEntry = background ? findEntry(help, `背景/${version}`, background) : undefined;
  const subclassEntry = subclass ? findEntry(help, `職業/${version}/職業分支`, subclass) : undefined;
  const classMeta = progressionMetadata(classEntry.notes);
  const subclassMeta = progressionMetadata(subclassEntry?.notes);
  const speciesMeta = progressionMetadata(speciesEntry?.notes);
  const features = classMeta.progression.filter((item) => item.level === level);
  const subclassFeatures = subclassMeta.progression.filter((item) => item.level === level);
  const speciesFeatures = speciesMeta.progression.filter((item) => item.level === level);
  const changes = tableChanges(classMeta.tables ?? [], level);
  const newSpellLevels = changes.filter((item) => item.table.type === "SPELL_SLOTS" && item.beforeNumber <= 0 && item.afterNumber > 0);
  const choices = [...features, ...subclassFeatures].flatMap((item) => item.choice ? [`${item.name}：${item.choice}`] : []);
  for (const change of changes) {
    const increase = change.afterNumber - change.beforeNumber;
    if (increase <= 0) continue;
    if (change.table.name === "已知戲法") choices.push(`選擇 ${increase} 個新戲法`);
    if (change.table.name === "已知法術") choices.push(`選擇 ${increase} 個新法術`);
    if (change.table.name === "已知祈喚") choices.push(`選擇 ${increase} 個新魔能祈喚`);
    if (change.table.name === "準備法術") choices.push(`準備法術上限增加 ${increase}；可重新調整準備清單`);
  }
  if (/法師|Wizard/iu.test(className) && level > 1) choices.push("法術書：依職業規則加入 2 個你目前能施放的法師法術");
  if (features.some((item) => /職業分支|奧術傳承|武術範型|神聖誓言|原初道途|學院|結社|領域|宗主|血脈|傳統/iu.test(`${item.name} ${item.choice ?? ""}`)) && !subclass) choices.push("尚未指定職業分支；本級需要選擇分支");

  const lines = [
    `**【D&D ${version}｜升到 ${level} 級】**`,
    `職業：${className}${subclass ? `｜分支：${subclass}` : ""}`,
    `種族：${species}${background ? `｜背景：${background}` : "｜背景：未指定"}`,
    "",
    `**這一級新獲得**`,
  ];
  if (!features.length && !subclassFeatures.length && !changes.length && !speciesFeatures.length) lines.push("- 本級沒有新增的 SRD 命名能力或表格數值；既有能力仍照常進展。");
  for (const item of features) lines.push(`- 職業｜${progressionLabel(item)}`);
  for (const item of subclassFeatures) lines.push(`- 分支｜${progressionLabel(item)}`);
  for (const item of speciesFeatures) lines.push(`- 種族｜${progressionLabel(item)}`);
  for (const change of changes) lines.push(`- 進程｜${change.table.name}：${change.before ?? "—"} → ${change.after}`);
  if (level === 1) {
    lines.push(`- 種族｜套用「${species}」的起始特性`);
    if (background) lines.push(`- 背景｜套用「${background}」的起始利益`);
  }
  if (!speciesEntry) lines.push(`- 注意｜${version} SRD 未收錄種族「${species}」，不臆造其升級能力。`);
  if (background && !backgroundEntry) lines.push(`- 注意｜${version} SRD 未收錄背景「${background}」，只保留名稱。`);
  if (subclass && !subclassEntry) lines.push(`- 注意｜${version} SRD 未收錄分支「${subclass}」，只保留名稱。`);
  if (newSpellLevels.length) lines.push(`- 法術｜新開放 ${newSpellLevels.map((item) => item.table.name).join("、")}`);
  lines.push("", "**這一級需要處理的選擇**");
  if (choices.length) for (const choice of [...new Set(choices)]) lines.push(`- ${choice}`);
  else lines.push("- SRD 進程沒有標示本級必選項目。若使用非 SRD 擴充內容，請再核對該來源書。");
  const highestSpellLevel = highestAvailableSpellLevel(classMeta.tables ?? [], level);
  if (highestSpellLevel !== undefined) lines.push("", `-# 法術按鈕會列出目前最高可用的 ${highestSpellLevel} 環職業法術；也可用 \`/dd spell\` 自行改環級。`);
  if (request.fromSheet) lines.push("-# 已從綁定角卡預填可辨識欄位；「調整角色」仍可手動修改。本面板不會回寫 Google Sheet。");
  return lines.join("\n");
}

export function formatDndGrowthView(help: CocHelpIndex, request: DndGrowthRequest, view: DndGrowthView): string {
  if (view === "summary") return formatDndGrowth(help, request);
  const version = request.version ?? "2014";
  const className = clean(request.className);
  if (!className || request.level === undefined || !clean(request.species)) return formatDndGrowth(help, request);
  if (view === "feats") return formatFeatCatalog(help, { version });
  if (view === "subclasses") return formatSubclassCatalog(help, className, version);
  const classEntry = findEntry(help, `職業/${version}/核心職業`, className);
  if (!classEntry) throw new Error(`找不到「${className}」的 ${version} 職業資料。`);
  const highest = highestAvailableSpellLevel(progressionMetadata(classEntry.notes).tables ?? [], request.level);
  if (highest === undefined) return `**D&D ${version}｜${className} ${request.level} 級法術**\nSRD 職業表沒有法術位資料；這個職業可能不是施法職業，或使用不同的施法進程。`;
  return formatSpellCatalog(help, { className, level: highest, version });
}

export function dndGrowthSubclassOptions(help: CocHelpIndex, request: DndGrowthRequest): Array<{ label: string; value: string; description: string; default?: boolean }> {
  const className = clean(request.className);
  if (!className) return [];
  const version = request.version ?? "2014";
  return subclassEntries(help, className, version).slice(0, 24).map((entry) => ({
    label: entry.key.slice(0, 100), value: entry.key.slice(0, 100), description: `${version}｜${className}職業分支`.slice(0, 100),
    default: normalizeHelpTerm(entry.key) === normalizeHelpTerm(request.subclass ?? ""),
  }));
}

export function formatDndBuild(help: CocHelpIndex, request: DndBuildRequest, sheet?: DndSheetCharacter): string {
  const className = clean(request.className) || sheet?.classes[0]?.name;
  const level = request.level ?? sheet?.classes[0]?.level ?? sheet?.level;
  const species = clean(request.species) || sheet?.species;
  const background = clean(request.background) || sheet?.background;
  const subclass = clean(request.subclass) || sheet?.classes[0]?.subclass;
  const version = request.version ?? "2014";
  if (!className) throw new Error("請選擇職業；若已 /dd login，也可以省略讓骰塔從角卡預填。");
  if (!level || level < 1 || level > 20) throw new Error("請提供 1–20 的職業等級。");
  const classEntry = findEntry(help, `職業/${version}/核心職業`, className);
  if (!classEntry) throw new Error(`找不到「${className}」的 ${version} 職業資料。`);
  const features = parseProgression(classEntry.notes).filter((item) => item.level <= level);
  const subclassEntry = subclass ? findEntry(help, `職業/${version}/職業分支`, subclass) : undefined;
  const subclassFeatures = parseProgression(subclassEntry?.notes).filter((item) => item.level <= level);
  const speciesEntry = species ? findEntry(help, `生物/玩家種族/${version}`, species) : undefined;
  const backgroundEntry = background ? findEntry(help, `背景/${version}`, background) : undefined;
  const lines = [
    `**【D&D ${version}｜角色支援】**`,
    `職業：${className} ${level}${subclass ? `｜分支：${subclass}` : ""}`,
    `種族：${species || "未指定"}｜背景：${background || "未指定"}`,
  ];
  lines.push("", `職業摘要：${summary(classEntry.publicText)}`);
  if (speciesEntry) lines.push(`種族摘要：${summary(speciesEntry.publicText)}`);
  else if (species) lines.push(`種族摘要：${version} SRD 未收錄「${species}」；保留角色欄位但不臆造特性。`);
  if (backgroundEntry) lines.push(`背景摘要：${summary(backgroundEntry.publicText)}`);
  else if (background) lines.push(`背景摘要：${version} SRD 未收錄「${background}」；保留角色欄位但不臆造利益。`);
  lines.push("", `**截至 ${level} 級取得的職業能力**`);
  for (const item of features) lines.push(`- ${item.level} 級：${item.features}`);
  for (const item of subclassFeatures) lines.push(`- ${item.level} 級（分支）：${item.features}`);
  if (subclass && !subclassEntry) lines.push("", `找不到「${subclass}」的 ${version} SRD 分支資料；名稱仍保留為角色選擇，但不臆造能力。`);
  const choiceLevels = [...features, ...subclassFeatures].filter((item) => /選擇|分支|專長|戰鬥風格|法術|祈願|超魔|武器精通/u.test(item.features));
  if (choiceLevels.length) lines.push("", `需要留意的選擇：${choiceLevels.map((item) => `${item.level}級`).join("、")}。`, "-# 可用 `/dd spell`、`/dd feat` 或 `/dd help` 查內容。");
  if (sheet) lines.push("", "-# 已從綁定角卡預填可辨識欄位；斜線指令中手動填的值會覆蓋預填。", "-# Discord 內的選擇只保存在 Bot 的角色設定，不會回寫 Google Sheet。");
  return lines.join("\n");
}

export function formatSpellCatalog(help: CocHelpIndex, filter: DndCatalogFilter): string {
  return formatCatalog(help, "法術", filter, "法術", "請用 `/dd spell term:<法術名稱>` 展開單一法術。");
}

export function formatFeatCatalog(help: CocHelpIndex, filter: DndCatalogFilter): string {
  return formatCatalog(help, "專長", filter, "專長", "請用 `/dd feat term:<專長名稱>` 展開單一專長。");
}

export function formatClassCatalog(help: CocHelpIndex, filter: DndCatalogFilter): string {
  return formatCatalog(help, "職業", filter, "職業／分支", "請用 `/dd class term:<名稱>` 開啟精簡卡，再一次查看一個等級或特性。");
}

export function formatSpeciesCatalog(help: CocHelpIndex, filter: DndCatalogFilter): string {
  return formatCatalog(help, "生物/玩家種族", filter, "種族", "請用 `/dd species term:<種族名稱>` 開啟精簡卡，再一次查看一項種族特性。");
}

export function formatBackgroundCatalog(help: CocHelpIndex, filter: DndCatalogFilter): string {
  return formatCatalog(help, "背景", filter, "背景", "請用 `/dd background term:<背景名稱>` 開啟精簡卡，再一次查看一項背景利益。");
}

export function findDndCatalogEntry(help: CocHelpIndex, root: string, filter: DndCatalogFilter): CocHelpEntry | undefined {
  const version = filter.version ?? "2014";
  const term = filter.term?.trim();
  if (!term) return undefined;
  const entries = help.allEntries().filter((entry) => entry.category === `${root}/${version}` || entry.category.startsWith(`${root}/${version}/`));
  const comparable = (value: string) => normalizeHelpTerm(value).replace(/(?:（?2014）?|（?2024）?|舊版|新版)$/u, "");
  const normalized = comparable(term);
  return entries.find((entry) => [entry.key, ...entry.aliases].some((value) => comparable(value) === normalized));
}

function formatCatalog(help: CocHelpIndex, root: string, filter: DndCatalogFilter, label: string, hint: string): string {
  const version = filter.version ?? "2014";
  const entries = help.allEntries().filter((entry) => (entry.category === `${root}/${version}` || entry.category.startsWith(`${root}/${version}/`)));
  if (filter.term?.trim()) {
    const normalized = normalizeHelpTerm(filter.term);
    const comparable = (term: string) => normalizeHelpTerm(term).replace(/(?:（?2014）?|（?2024）?|舊版|新版)$/u, "");
    const exact = findDndCatalogEntry(help, root, filter);
    if (exact) return formatHelpEntry(exact, false);
    const partial = entries.filter((entry) => [entry.key, ...entry.aliases].some((term) => comparable(term).includes(comparable(normalized))));
    if (!partial.length) throw new Error(`找不到這個 D&D ${label}。`);
    return `**D&D ${label}搜尋**\n你是不是想查：${partial.slice(0, 20).map((entry) => entry.key).join("、")}`;
  }
  const matches = entries.filter((entry) => {
    if (filter.className && !entry.related.some((item) => normalizeHelpTerm(item) === normalizeHelpTerm(filter.className!))) return false;
    if (filter.level !== undefined && !entry.category.split("/").some((part) => normalizeHelpTerm(part) === normalizeHelpTerm(filter.level === 0 ? "戲法" : `${filter.level}環`))) return false;
    if (filter.category && !entry.category.split("/").some((part) => normalizeHelpTerm(part) === normalizeHelpTerm(filter.category!))) return false;
    return true;
  });
  const filters = [`${version} 版`, filter.className && `職業 ${filter.className}`, filter.level !== undefined && (filter.level === 0 ? "戲法" : `${filter.level}環`), filter.category].filter(Boolean).join("｜");
  if (!matches.length) return `**D&D ${label}｜${filters}**\n目前 ${version === "2014" ? "SRD 5.1" : "SRD 5.2.1"} 資料中沒有符合條件的項目。`;
  const grouped = new Map<string, string[]>();
  for (const entry of matches) { const group = entry.category.split("/").slice(1).join("／") || label; const list = grouped.get(group) ?? []; list.push(entry.key); grouped.set(group, list); }
  const lines = [`**D&D ${label}｜${filters}**`, `共 ${matches.length} 項（${version === "2014" ? "SRD 5.1" : "SRD 5.2.1"}）`];
  for (const [group, names] of grouped) lines.push("", `**${group}**`, names.join("、"));
  lines.push("", `-# ${hint}`);
  return lines.join("\n");
}

function findEntry(help: CocHelpIndex, category: string, query: string): CocHelpEntry | undefined {
  const normalized = normalizeHelpTerm(query.replace(/\([^)]*\)|（[^）]*）/gu, ""));
  const entries = help.allEntries().filter((entry) => entry.category === category || entry.category.startsWith(`${category}/`));
  return entries.find((entry) => [entry.key, ...entry.aliases].some((name) => normalized === normalizeHelpTerm(name)))
    ?? entries.find((entry) => [entry.key, ...entry.aliases].some((name) => {
      const candidate = normalizeHelpTerm(name);
      return normalized.includes(candidate) || candidate.includes(normalized);
    }));
}
function parseProgression(notes?: string): Array<{ level: number; features: string }> {
  const metadata = progressionMetadata(notes);
  if (metadata.version >= 2) {
    const levels = new Map<number, string[]>();
    for (const item of metadata.progression) {
      const values = levels.get(item.level) ?? [];
      values.push(progressionLabel(item));
      levels.set(item.level, values);
    }
    return [...levels].sort(([left], [right]) => left - right).map(([level, values]) => ({ level, features: [...new Set(values)].join("、") }));
  }
  return (notes ?? "").split("¦").map((part) => { const match = /^(\d+)=([\s\S]+)$/u.exec(part.trim()); return match ? { level: Number(match[1]), features: match[2]!.trim() } : undefined; }).filter((item): item is { level: number; features: string } => Boolean(item));
}
function progressionMetadata(notes?: string): ProgressionMetadata {
  if (!notes?.trim().startsWith("{")) return { version: 1, progression: [] };
  try {
    const parsed = JSON.parse(notes) as Partial<ProgressionMetadata>;
    return { version: parsed.version ?? 1, progression: Array.isArray(parsed.progression) ? parsed.progression : [], tables: Array.isArray(parsed.tables) ? parsed.tables : [] };
  } catch { return { version: 1, progression: [] }; }
}
function progressionLabel(item: ProgressionItem): string { return `${item.name}${item.detail ? `（${item.detail}）` : ""}`; }
function tableChanges(tables: ProgressionTable[], level: number): Array<{ table: ProgressionTable; before?: string; after: string; beforeNumber: number; afterNumber: number }> {
  return tables.flatMap((table) => {
    const after = table.values[String(level)];
    if (after === undefined) return [];
    const before = level > 1 ? table.values[String(level - 1)] : undefined;
    if (level > 1 && before === after) return [];
    return [{ table, before, after, beforeNumber: numericValue(before), afterNumber: numericValue(after) }];
  });
}
function numericValue(value?: string): number { const match = /-?\d+/u.exec(value ?? ""); return match ? Number(match[0]) : 0; }
function highestAvailableSpellLevel(tables: ProgressionTable[], level: number): number | undefined {
  const available = tables.flatMap((table) => {
    if (table.type !== "SPELL_SLOTS" || numericValue(table.values[String(level)]) <= 0) return [];
    const match = /^(\d+)環法術位$/u.exec(table.name);
    return match ? [Number(match[1])] : [];
  });
  return available.length ? Math.max(...available) : undefined;
}
function formatSubclassCatalog(help: CocHelpIndex, className: string, version: DndEdition): string {
  const entries = subclassEntries(help, className, version);
  if (!entries.length) return `**D&D ${version}｜${className}職業分支**\n目前 SRD 沒有收錄這個職業可用的分支；不代表其他正式規則書沒有。`;
  return [`**D&D ${version}｜${className}職業分支**`, ...entries.map((entry) => `- ${entry.key}`), "", "-# 用 `/dd class term:<分支名稱>` 展開完整內容。"].join("\n");
}
function subclassEntries(help: CocHelpIndex, className: string, version: DndEdition): CocHelpEntry[] {
  return help.allEntries().filter((entry) => entry.category.startsWith(`職業/${version}/職業分支/`) && entry.related.some((item) => normalizeHelpTerm(item) === normalizeHelpTerm(className)));
}
function clean(value?: string): string | undefined { return value?.normalize("NFKC").trim() || undefined; }
function summary(value: string): string {
  const text = value.split(/\n(?:職業能力|職業表欄位|效果(?:（SRD 原文）)?)[：:]?/u)[0]!.replace(/\n+/gu, " ").trim();
  return text.length > 500 ? text.slice(0, 499).trimEnd() + "…" : text;
}
