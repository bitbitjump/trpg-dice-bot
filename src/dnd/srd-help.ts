import { readFile } from "node:fs/promises";
import type { CocHelpEntry } from "../coc/help.ts";
import { normalizeHelpTerm } from "../coc/help.ts";

export type DndEdition = "2014" | "2024";

type Named = { name: string; key?: string; desc?: string };
type Feature = Named & {
  feature_type?: string;
  gained_at?: Array<{ level: number; detail?: string | null }>;
  data_for_class_table?: Array<{ level: number; column_value: string }>;
};
type SrdClass = Named & {
  features?: Feature[];
  hit_dice?: string | null;
  hit_points?: { hit_points_at_1st_level?: string; hit_points_at_higher_levels?: string };
  saving_throws?: Named[];
  subclass_of?: Named | null;
};
type SrdSpell = Named & {
  level: number;
  school?: Named;
  classes?: Named[];
  range_text?: string;
  ritual?: boolean;
  casting_time?: string;
  reaction_condition?: string | null;
  verbal?: boolean;
  somatic?: boolean;
  material?: boolean;
  material_specified?: string | null;
  material_cost?: number | null;
  material_consumed?: boolean;
  duration?: string;
  concentration?: boolean;
  saving_throw_ability?: string | null;
  attack_roll?: boolean;
  damage_roll?: string;
  damage_types?: Array<Named | string>;
  higher_level?: string;
};
type SrdSpecies = Named & { traits?: Array<Named & { type?: string | null; order?: number }>; subspecies_of?: Named | null };
type SrdBackground = Named & { benefits?: Array<Named & { type?: string }> };
type SrdFeat = Named & { type?: string; prerequisite?: string; benefits?: Named[] };
type SrdData = {
  spells: SrdSpell[];
  classes: SrdClass[];
  species: SrdSpecies[];
  backgrounds: SrdBackground[];
  feats: SrdFeat[];
};
type NameData = { names: Record<string, string> };

const SCHOOL: Record<string, string> = {
  Abjuration: "防護", Conjuration: "咒法", Divination: "預言", Enchantment: "惑控",
  Evocation: "塑能", Illusion: "幻術", Necromancy: "死靈", Transmutation: "變化",
};
const ABILITY: Record<string, string> = {
  strength: "力量", dexterity: "敏捷", constitution: "體質", intelligence: "智力", wisdom: "感知", charisma: "魅力",
};
const FEAT_TYPE: Record<string, string> = {
  Origin: "起源", General: "一般", "Fighting Style": "戰鬥風格", "Epic Boon": "史詩恩惠",
};
const COMMON_NAME: Record<string, string> = {
  Strength: "力量", Dexterity: "敏捷", Constitution: "體質", Intelligence: "智力", Wisdom: "感知", Charisma: "魅力",
};

export async function loadSrdHelpEntries(): Promise<{ entries: CocHelpEntry[]; replacedTerms: Set<string> }> {
  const [oldData, newData, names] = await Promise.all([
    readJson<SrdData>(new URL("../../data/dnd_srd_2014.json", import.meta.url)),
    readJson<SrdData>(new URL("../../data/dnd_srd_2024.json", import.meta.url)),
    readJson<NameData>(new URL("../../data/dnd_zh_names.json", import.meta.url)),
  ]);
  const translated = (name: string) => names.names[name] || COMMON_NAME[name] || name;
  const oldEntries = toEntries(oldData, "2014", translated);
  const newEntries = toEntries(newData, "2024", translated);
  const oldEnglishNames = new Set(allItems(oldData).map((item) => normalizeHelpTerm(item.name)));
  allItems(newData).forEach((item, index) => {
    if (oldEnglishNames.has(normalizeHelpTerm(item.name))) return;
    const generated = newEntries[index]!;
    const display = generated.key.replace(/（2024）$/u, "");
    generated.aliases.push(...[display, item.name].filter((alias) => !generated.aliases.some((current) => normalizeHelpTerm(current) === normalizeHelpTerm(alias))));
  });
  const entries = [...oldEntries, ...newEntries];
  const replacedTerms = new Set<string>();
  for (const data of [oldData, newData]) for (const item of [...data.spells, ...data.classes, ...data.species, ...data.backgrounds, ...data.feats]) {
    replacedTerms.add(normalizeHelpTerm(item.name));
    replacedTerms.add(normalizeHelpTerm(translated(item.name)));
  }
  return { entries, replacedTerms };
}

function toEntries(data: SrdData, edition: DndEdition, translated: (name: string) => string): CocHelpEntry[] {
  return [
    ...data.spells.map((spell) => spellEntry(spell, edition, translated)),
    ...data.classes.map((item) => classEntry(item, edition, translated)),
    ...data.species.map((item) => speciesEntry(item, edition, translated)),
    ...data.backgrounds.map((item) => backgroundEntry(item, edition, translated)),
    ...data.feats.map((item) => featEntry(item, edition, translated)),
  ];
}

function spellEntry(spell: SrdSpell, edition: DndEdition, translated: (name: string) => string): CocHelpEntry {
  const display = translated(spell.name);
  const school = SCHOOL[spell.school?.name ?? ""] ?? spell.school?.name ?? "未分類";
  const level = spell.level === 0 ? "戲法" : `${spell.level}環`;
  const components = [spell.verbal && "聲音 V", spell.somatic && "姿勢 S", spell.material && `材料 M${spell.material_specified ? `（${spell.material_specified}${spell.material_cost ? `；費用 ${spell.material_cost}` : ""}${spell.material_consumed ? "；會消耗" : ""}）` : ""}`].filter(Boolean).join("、") || "無";
  const classes = (spell.classes ?? []).map((item) => translated(item.name));
  const lines = [
    `${level} ${school}系法術（${edition}）${spell.ritual ? "｜儀式" : ""}`,
    `英文：${spell.name}`,
    `施法時間：${localizePhrase(spell.casting_time || "—")}${spell.reaction_condition ? `（${spell.reaction_condition}）` : ""}`,
    `射程：${localizePhrase(spell.range_text || "—")}`,
    `構材：${components}`,
    `持續時間：${spell.concentration ? "專注，" : ""}${localizePhrase(spell.duration || "—")}`,
  ];
  if (spell.saving_throw_ability) lines.push(`豁免：${ABILITY[spell.saving_throw_ability.toLowerCase()] ?? spell.saving_throw_ability}豁免`);
  if (spell.attack_roll) lines.push("攻擊：需要法術攻擊檢定");
  if (spell.damage_roll) lines.push(`傷害骰：${spell.damage_roll}`);
  if (spell.damage_types?.length) lines.push(`傷害類型：${spell.damage_types.map((item) => translated(typeof item === "string" ? item : item.name)).join("、")}`);
  lines.push("", "效果（SRD 原文）：", spell.desc || "—");
  if (spell.higher_level) lines.push("", "升環施法：", spell.higher_level);
  if (classes.length) lines.push("", `職業：${classes.join("、")}`);
  return entry(display, spell.name, edition, `法術/${edition}/${level}/${school}`, "spell", lines.join("\n"), classes, "Spell Descriptions");
}

function classEntry(item: SrdClass, edition: DndEdition, translated: (name: string) => string): CocHelpEntry {
  const display = translated(item.name);
  const parent = item.subclass_of ? translated(item.subclass_of.name) : undefined;
  const lines = [`${parent ? `${parent}職業分支` : "核心職業"}（${edition}）`, `英文：${item.name}`];
  if (item.desc) lines.push("", item.desc);
  if (item.hit_dice) lines.push("", `生命骰：${item.hit_dice}`);
  if (item.hit_points?.hit_points_at_1st_level) lines.push(`1級生命值：${item.hit_points.hit_points_at_1st_level}`);
  if (item.hit_points?.hit_points_at_higher_levels) lines.push(`升級生命值：${item.hit_points.hit_points_at_higher_levels}`);
  if (item.saving_throws?.length) lines.push(`豁免熟練：${item.saving_throws.map((save) => translated(save.name)).join("、")}`);
  const features = (item.features ?? []).filter((feature) => feature.feature_type !== "CLASS_TABLE_DATA" && feature.feature_type !== "SPELL_SLOTS");
  if (features.length) {
    lines.push("", "職業能力：");
    for (const feature of features.sort(featureSort)) {
      const levels = feature.gained_at?.map((gain) => gain.level).sort((a, b) => a - b) ?? [];
      lines.push("", `${levels.length ? `${levels.join("／")}級｜` : ""}${translated(feature.name)}`, feature.desc || "—");
    }
  }
  const tableData = (item.features ?? []).filter((feature) => feature.data_for_class_table?.length);
  if (tableData.length) {
    lines.push("", "職業表欄位：");
    for (const feature of tableData) lines.push(`${translated(feature.name)}：${feature.data_for_class_table!.map((cell) => `${cell.level}級 ${cell.column_value}`).join("；")}`);
  }
  const progression = progressionNotes(item.features ?? [], translated);
  return {
    ...entry(display, item.name, edition, parent ? `職業/${edition}/職業分支/${parent}` : `職業/${edition}/核心職業`, parent ? "subclass" : "class", lines.join("\n"), parent ? [parent] : [], parent ? "Subclasses" : "Classes"),
    notes: progression || undefined,
  };
}

function speciesEntry(item: SrdSpecies, edition: DndEdition, translated: (name: string) => string): CocHelpEntry {
  const display = translated(item.name);
  const parent = item.subspecies_of ? translated(item.subspecies_of.name) : undefined;
  const lines = [`${parent ? `${parent}亞種` : "玩家種族"}（${edition}）`, `英文：${item.name}`];
  if (item.desc) lines.push("", item.desc);
  for (const trait of [...(item.traits ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) lines.push("", `${translated(trait.name)}：${trait.desc || "—"}`);
  return entry(display, item.name, edition, `生物/玩家種族/${edition}${parent ? `/${parent}` : ""}`, "species", lines.join("\n"), parent ? [parent] : [], "Species");
}

function backgroundEntry(item: SrdBackground, edition: DndEdition, translated: (name: string) => string): CocHelpEntry {
  const display = translated(item.name);
  const lines = [`背景（${edition}）`, `英文：${item.name}`];
  if (item.desc) lines.push("", item.desc);
  for (const benefit of item.benefits ?? []) lines.push("", `${translated(benefit.name)}：${benefit.desc || "—"}`);
  return entry(display, item.name, edition, `背景/${edition}`, "background", lines.join("\n"), [], "Backgrounds");
}

function featEntry(item: SrdFeat, edition: DndEdition, translated: (name: string) => string): CocHelpEntry {
  const display = translated(item.name);
  const type = FEAT_TYPE[item.type || ""] ?? translated(item.type || "一般");
  const lines = [`${type}專長（${edition}）`, `英文：${item.name}`];
  if (item.prerequisite) lines.push(`先決條件：${item.prerequisite}`);
  if (item.desc) lines.push("", item.desc);
  for (const benefit of item.benefits ?? []) lines.push("", benefit.name ? `${translated(benefit.name)}：${benefit.desc || "—"}` : benefit.desc || "—");
  return entry(display, item.name, edition, `專長/${edition}/${type}`, "feat", lines.join("\n"), [], "Feats");
}

function entry(display: string, english: string, edition: DndEdition, category: string, kind: string, publicText: string, related: string[], locator: string): CocHelpEntry {
  const key = edition === "2014" ? display : `${display}（2024）`;
  const aliases = edition === "2014"
    ? [english, `${display} 2014`, `${english} 2014`, `${display} 舊版`]
    : [`${english} 2024`, `${display} 2024`, `${display} 新版`];
  const sourceBasis = edition === "2014" ? "SRD 5.1（CC BY 4.0）" : "SRD 5.2.1（CC BY 4.0）";
  return { key, aliases: [...new Set(aliases.filter((alias) => normalizeHelpTerm(alias) !== normalizeHelpTerm(key)))], category, kind, publicText: `${publicText}\n\n來源：${sourceBasis}｜${locator}`, related, sourceBasis, sourceLocator: locator };
}

function progressionNotes(features: Feature[], translated: (name: string) => string): string {
  const byLevel = new Map<number, string[]>();
  for (const feature of features) for (const gained of feature.gained_at ?? []) {
    if (!gained.level || feature.feature_type === "CLASS_TABLE_DATA" || feature.feature_type === "SPELL_SLOTS") continue;
    const values = byLevel.get(gained.level) ?? [];
    values.push(translated(feature.name));
    byLevel.set(gained.level, values);
  }
  return [...byLevel].sort(([left], [right]) => left - right).map(([level, values]) => `${level}=${[...new Set(values)].join("、")}`).join("¦");
}

function featureSort(left: Feature, right: Feature): number {
  const leftLevel = Math.min(...(left.gained_at?.map((item) => item.level) ?? [99]));
  const rightLevel = Math.min(...(right.gained_at?.map((item) => item.level) ?? [99]));
  return leftLevel - rightLevel || left.name.localeCompare(right.name, "en");
}

async function readJson<T>(url: URL): Promise<T> {
  return JSON.parse(await readFile(url, "utf8")) as T;
}

function allItems(data: SrdData): Named[] {
  return [...data.spells, ...data.classes, ...data.species, ...data.backgrounds, ...data.feats];
}

function localizePhrase(value: string): string {
  return value
    .replace(/^action$/iu, "1 個動作")
    .replace(/^bonus action$/iu, "1 個附贈動作")
    .replace(/^reaction$/iu, "1 個反應")
    .replace(/^instantaneous$/iu, "立即")
    .replace(/^touch$/iu, "觸及")
    .replace(/^self$/iu, "自身")
    .replace(/\bfeet\b/giu, "尺")
    .replace(/\bfoot\b/giu, "尺")
    .replace(/\bmiles?\b/giu, "哩")
    .replace(/\bminutes?\b/giu, "分鐘")
    .replace(/\bhours?\b/giu, "小時")
    .replace(/\bdays?\b/giu, "日");
}
