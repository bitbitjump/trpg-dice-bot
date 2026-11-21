import { readFile } from "node:fs/promises";
import { parseWeaponEntry, weaponPresetsFromEntries, weaponPublicText } from "./weapon-presets.js";

export type CocHelpEntry = {
  key: string;
  aliases: string[];
  category: string;
  kind: string;
  publicText: string;
  kpQuickReference?: string;
  related: string[];
  sourceBasis: string;
  sourceLocator?: string;
  notes?: string;
  occupationPoints?: string;
  occupationSkills?: string;
  creditRating?: string;
  weapon?: import("./weapon-presets.js").WeaponPreset;
};

export type CocHelpResult =
  | { type: "home"; categories: string[] }
  | { type: "category"; label: string; categories: string[]; entries: string[] }
  | { type: "entry"; entry: CocHelpEntry }
  | { type: "candidates"; candidates: string[] }
  | { type: "missing" };

export class CocHelpIndex {
  private readonly entries: CocHelpEntry[];
  private readonly byTerm = new Map<string, CocHelpEntry[]>();
  private readonly byKey = new Map<string, CocHelpEntry>();

  private constructor(entries: CocHelpEntry[]) {
    this.entries = entries;
    this.validateAndIndex();
    weaponPresetsFromEntries(entries);
  }

  static async load(fileUrl = new URL("../../data/COC_規則詞條.csv", import.meta.url)): Promise<CocHelpIndex> {
    const text = await readFile(fileUrl, "utf8");
    return CocHelpIndex.fromCsv(text);
  }

  static async loadMany(fileUrls: URL[]): Promise<CocHelpIndex> {
    const indexes = await Promise.all(fileUrls.map((fileUrl) => CocHelpIndex.load(fileUrl)));
    return new CocHelpIndex(indexes.flatMap((index) => index.entries));
  }

  static fromCsv(text: string): CocHelpIndex {
    const rows = parseCsv(text.replace(/^\uFEFF/u, ""));
    const headers = rows.shift();
    if (!headers) throw new Error("CoC 詞條 CSV 沒有表頭");
    const column = new Map(headers.map((header, index) => [header.trim(), index]));
    for (const required of ["key", "aliases", "category", "kind", "public_text", "related", "source_basis"]) {
      if (!column.has(required)) throw new Error(`CoC 詞條 CSV 缺少欄位 ${required}`);
    }
    const quickReferenceColumn = column.has("kp_quick_reference") ? "kp_quick_reference" : column.has("dm_quick_reference") ? "dm_quick_reference" : undefined;
    if (!quickReferenceColumn) throw new Error("CoC 詞條 CSV 缺少欄位 kp_quick_reference 或 dm_quick_reference");
    if (column.has("weapon_id")) {
      for (const field of ["weapon_type", "weapon_skill", "weapon_base", "weapon_damage", "weapon_capacity", "weapon_fault", "weapon_range", "weapon_uses", "weapon_impale", "weapon_note"]) {
        if (!column.has(field)) throw new Error(`CoC 武器 CSV 缺少欄位 ${field}`);
      }
      if (headers.length !== column.size) throw new Error("CoC 武器 CSV 表頭重複");
      for (const row of rows.filter((row) => row.some((cell) => cell.trim()))) {
        if (row.length !== headers.length) throw new Error(`CoC 武器 CSV 欄位數錯誤：${row[0]}`);
      }
    }
    const value = (row: string[], name: string) => row[column.get(name) ?? -1]?.trim() ?? "";
    const entries = rows.filter((row) => row.some((cell) => cell.trim())).map((row) => ({
      key: value(row, "key"),
      aliases: splitList(value(row, "aliases")),
      category: value(row, "category"),
      kind: value(row, "kind"),
      publicText: value(row, "public_text"),
      kpQuickReference: value(row, quickReferenceColumn) || undefined,
      related: splitList(value(row, "related")),
      sourceBasis: value(row, "source_basis"),
      sourceLocator: value(row, "source_locator") || undefined,
      notes: value(row, "notes") || undefined,
      occupationPoints: value(row, "occupation_points") || undefined,
      occupationSkills: value(row, "occupation_skills") || undefined,
      creditRating: value(row, "credit_rating") || undefined,
      weapon: parseWeaponEntry((name: string) => value(row, name)),
    }));
    return new CocHelpIndex(entries);
  }

  static fromEntries(entries: readonly CocHelpEntry[]): CocHelpIndex {
    return new CocHelpIndex(entries.map((entry) => ({
      ...entry,
      aliases: [...entry.aliases],
      related: [...entry.related],
    })));
  }

  search(term?: string, { partial = false } = {}): CocHelpResult {
    if (!term?.trim()) {
      return { type: "home", categories: this.topCategories() };
    }
    const normalized = normalizeHelpTerm(term);
    const exact = this.byTerm.get(normalized);
    if (exact?.length === 1) return { type: "entry", entry: exact[0]! };
    if (exact && exact.length > 1) return { type: "candidates", candidates: [...new Set(exact.map((entry) => entry.key))].slice(0, 5) };

    const matchingPaths = [...new Set(this.entries.map((entry) => entry.category))].filter((path) =>
      path.split("/").some((segment) => normalizeHelpTerm(segment) === normalized)
      || normalizeHelpTerm(path) === normalized);
    if (matchingPaths.length > 0) return this.categoryResult(term.trim(), matchingPaths, partial ? Infinity : 20);

    if (partial && normalized) {
      const matches = this.entries.filter((entry) =>
        [entry.key, ...entry.aliases].some((name) => normalizeHelpTerm(name).includes(normalized)));
      if (matches.length) return { type: "candidates", candidates: matches.map((entry) => entry.key) };
    }

    const scored = this.entries.map((entry) => ({
      entry,
      score: Math.min(...[entry.key, ...entry.aliases].map((candidate) => levenshtein(normalized, normalizeHelpTerm(candidate)))),
    })).sort((left, right) => left.score - right.score || left.entry.key.localeCompare(right.entry.key, "zh-Hant"));
    const maximum = Math.max(2, Math.floor(normalized.length * 0.4));
    const candidates = [...new Set(scored.filter((item) => item.score <= maximum).slice(0, 5).map((item) => item.entry.key))];
    return candidates.length > 0 ? { type: "candidates", candidates } : { type: "missing" };
  }

  get(key: string): CocHelpEntry | undefined {
    return this.byKey.get(normalizeHelpTerm(key));
  }

  entriesUnder(path: string): CocHelpEntry[] {
    return this.entries.filter(({ category }) => category === path || category.startsWith(`${path}/`));
  }

  browse(path = ""): { categories: string[]; entries: string[] } {
    const prefix = path ? `${path}/` : "";
    const categories = new Set<string>();
    const entries: string[] = [];
    for (const entry of this.entries) {
      if (entry.category === path) {
        entries.push(entry.key);
      } else if (entry.category.startsWith(prefix)) {
        categories.add(prefix + entry.category.slice(prefix.length).split("/")[0]);
      }
    }
    const paths = [...categories].sort((a, b) => a.localeCompare(b, "zh-Hant"));
    return { categories: paths, entries: this.withoutCategoryTopics(entries, paths) };
  }

  count(): number {
    return this.entries.length;
  }

  allEntries(): readonly CocHelpEntry[] {
    return this.entries;
  }

  private topCategories(): string[] {
    return [...new Set(this.entries.map((entry) => entry.category.split("/")[0]!).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, "zh-Hant"));
  }

  private categoryResult(label: string, paths: string[], limit: number): CocHelpResult {
    const exactPaths = paths.filter((path) => path.split("/").some((segment) => normalizeHelpTerm(segment) === normalizeHelpTerm(label)));
    const selected = exactPaths.length > 0 ? exactPaths : paths;
    const categories = new Set<string>();
    const entries = new Set<string>();
    for (const path of selected) {
      const parts = path.split("/");
      const matchedIndex = parts.findIndex((part) => normalizeHelpTerm(part) === normalizeHelpTerm(label));
      if (matchedIndex >= 0 && parts[matchedIndex + 1]) categories.add(parts[matchedIndex + 1]!);
      for (const entry of this.entries.filter((candidate) => candidate.category === path)) entries.add(entry.key);
    }
    return {
      type: "category",
      label,
      categories: [...categories].slice(0, limit),
      entries: this.withoutCategoryTopics(entries, categories).slice(0, limit),
    };
  }

  private withoutCategoryTopics(entries: Iterable<string>, categories: Iterable<string>): string[] {
    const labels = new Set(Array.from(categories, (category) => normalizeHelpTerm(category.split("/").at(-1)!)));
    return [...entries].filter((entry) => !labels.has(normalizeHelpTerm(entry)) || this.get(entry)?.kind !== "topic");
  }

  private validateAndIndex(): void {
    for (const entry of this.entries) {
      if (!entry.key || !entry.publicText) throw new Error("CoC 詞條 key 與 public_text 不可為空");
      const normalizedKey = normalizeHelpTerm(entry.key);
      if (this.byKey.has(normalizedKey)) throw new Error(`CoC 詞條 key 重複：「${entry.key}」`);
      this.byKey.set(normalizedKey, entry);
      for (const term of [entry.key, ...entry.aliases]) {
        const normalized = normalizeHelpTerm(term);
        const matches = this.byTerm.get(normalized) ?? [];
        if (!matches.some((match) => match.key === entry.key)) matches.push(entry);
        this.byTerm.set(normalized, matches);
      }
    }
  }
}

export function kpReferenceSections(text: string): { title: string; body: string }[] {
  const [intro, ...parts] = text.split(/^[ \t]*【([^】\r\n]+)】[ \t]*/mu);
  const sections = intro?.trim() ? [{ title: "", body: intro.trim() }] : [];
  for (let index = 0; index < parts.length; index += 2) {
    const title = parts[index]!.trim();
    const body = parts[index + 1]?.trim();
    if (!body) continue;
    sections.push({
      title: title === "KP快速參考" ? "桌邊建議" : title,
      body: title === "數值" ? body.replace(/；[ \t]*(?=(?:DB\s|格鬥|SAN\s|特殊[：:]))/gu, "\n") : body,
    });
  }
  return sections;
}

export function formatKpReference(text: string): string {
  return kpReferenceSections(text).map(({ title, body }) => title ? `**${escapeMarkdown(title)}**\n${body}` : body).join("\n\n");
}

export function formatHelpEntry(entry: CocHelpEntry, includeKp: boolean): string {
  const lines = [`**${escapeMarkdown(entry.key)}**`, entry.publicText];
  if (entry.weapon) lines.push("", weaponPublicText(entry.weapon));
  if (entry.occupationPoints) lines.push("", `職業技能點：${entry.occupationPoints}`);
  if (entry.occupationSkills) lines.push(`本職技能：${entry.occupationSkills}`);
  if (entry.creditRating) lines.push(`信用評級：${entry.creditRating}`);
  if (includeKp && entry.kpQuickReference) lines.push("", "**KP 快速參考**", "", formatKpReference(entry.kpQuickReference));
  if (entry.related.length > 0) lines.push("", `想了解可以查：${entry.related.join("、")}`);
  return lines.join("\n");
}

export function formatPublicHelpEntry(entry: CocHelpEntry): string {
  return formatHelpEntry(entry, false);
}

export function isDelayedStatBlock(entry: CocHelpEntry): boolean {
  return /克蘇魯神話\/(怪物|神祇|神話生物|外神|舊日支配者|舊神|化身)/u.test(entry.category)
    && Boolean(entry.kpQuickReference);
}

export function normalizeHelpTerm(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("zh-Hant").replace(/[\s\u3000]+/gu, "");
}

function splitList(value: string): string[] {
  return value.split(";").map((item) => item.trim()).filter(Boolean);
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else field += character;
      continue;
    }
    if (character === '"') quoted = true;
    else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field.replace(/\r$/u, ""));
      rows.push(row);
      row = [];
      field = "";
    } else field += character;
  }
  if (quoted) throw new Error("CoC 詞條 CSV 引號未閉合");
  if (field || row.length > 0) {
    row.push(field.replace(/\r$/u, ""));
    rows.push(row);
  }
  return rows;
}

function levenshtein(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        current[column - 1]! + 1,
        previous[column]! + 1,
        previous[column - 1]! + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous[right.length]!;
}

function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1");
}
