import { normalizeHelpTerm, type CocHelpEntry, type CocHelpIndex } from "./help.ts";

const creatures = "克蘇魯神話/怪物";
const entities = "克蘇魯神話/神祇與存在";

type Preset = {
  id: string;
  name: string;
  aliases: string[];
  category: string;
  hp?: number;
  dex?: number;
  build?: number;
  attacks?: number;
  attack?: string;
};

export class MonsterPresetIndex {
  private readonly presets: Preset[];
  private readonly byId: Map<string, Preset>;

  constructor(help: CocHelpIndex) {
    this.presets = [...help.entriesUnder(creatures), ...help.entriesUnder(entities)].flatMap((entry) => {
      const preset = fromEntry(entry);
      return preset ? [preset] : [];
    });
    this.byId = new Map(this.presets.map((preset) => [preset.id, preset]));
  }

  get(id: string | undefined): Preset | undefined {
    return id ? this.byId.get(id) : undefined;
  }

  search(query: string, includeEntities = false): Preset[] {
    const term = normalizeHelpTerm(query);
    if (!term) return this.presets.filter((preset) => (preset.category !== "怪物") === includeEntities);
    return this.presets.filter((preset) => [preset.name, ...preset.aliases, preset.category]
      .some((candidate) => normalizeHelpTerm(candidate).includes(term)));
  }
}

function fromEntry(entry: CocHelpEntry): Preset | undefined {
  const sections = (entry.kpQuickReference ?? "").normalize("NFKC").split(/^【([^】\r\n]+)】[ \t]*\r?$/mu);
  const block = (name: string) => {
    for (let i = 1; i < sections.length; i += 2) if (sections[i] === name) return sections[i + 1]?.trim() ?? "";
    return "";
  };
  const stats = block("數值");
  if (!stats) return undefined;
  const battle = block("戰鬥");
  const fields = stats.split(/[|、;\r\n]/u).map((part) => part.trim());
  const db = stat(fields, "DB", /^[+-]?(?:\d+D\d+|\d+)[。.]?$/iu)?.replace(/^[+]|[。.]$/gu, "");
  const fixedAttacks = Number(/^每回合\s*(\d+)\s*次(?:攻擊)?\s*(?=[;,。]|$)/u.exec(battle)?.[1]);
  return {
    id: entry.key, name: entry.key, aliases: entry.aliases, category: entry.category.split("/").at(-1)!,
    hp: numericStat(fields, "HP", 1), dex: numericStat(fields, "DEX", 0), build: numericStat(fields, "Build", -100),
    attacks: fixedAttacks >= 1 && fixedAttacks <= 999 ? fixedAttacks : undefined,
    attack: fightingAttack(stats + "\n" + battle, db),
  };
}

function stat(fields: string[], label: string, pattern: RegExp): string | undefined {
  const matching = fields.filter((field) => field.startsWith(label + " ")).map((field) => field.slice(label.length).trim());
  return matching.every((value) => value === matching[0]) && matching[0] && pattern.test(matching[0]) ? matching[0] : undefined;
}

function numericStat(fields: string[], label: string, min: number): number | undefined {
  const value = stat(fields, label, /^-?\d+[。.]?$/u);
  if (value === undefined) return undefined;
  const number = Number(value.replace(/[。.]$/u, ""));
  return number >= min && number <= 999 ? number : undefined;
}

function fightingAttack(text: string, db: string | undefined): string | undefined {
  const checks = [...text.matchAll(/格鬥\s*(\d{1,3})%\s*(?:\(\s*\d+\s*\/\s*\d+\s*\))?/gu)];
  if (checks.length !== 1) return undefined;
  const check = checks[0]!;
  const tail = text.slice(check.index + check[0].length);
  const attack = /^\s*,\s*(?:通常|(?:命中)?造成)?\s*((?:\d+D\d+|\d+|DB)(?:\s*[+-]\s*(?:\d+D\d+|\d+|DB))*)(?:\s*(?:HP\s*)?傷害|\s*或依武器)?\s*(?=[;。\r\n]|$)/iu.exec(tail);
  if (!attack) return undefined;
  const expression = attack[1]!.replace(/\s+/gu, "").toUpperCase();
  if (expression.includes("DB") && db === undefined) return undefined;
  const damage = expression.replace(/DB/gu, db ?? "").replaceAll("+-", "-").replaceAll("--", "+");
  return `格鬥:${check[1]}:${damage}`;
}
