import type { CocHelpIndex } from "../coc/help.ts";
import { CocHelpIndex as SharedHelpIndex } from "../coc/help.ts";
import { normalizeHelpTerm } from "../coc/help.ts";
import { loadSrdHelpEntries } from "./srd-help.ts";

export const DND_HELP_FILES = [
  "dnd_規則詞條.csv",
] as const;

export function loadDndHelp(): Promise<CocHelpIndex> {
  return loadDetailedDndHelp();
}

async function loadDetailedDndHelp(): Promise<CocHelpIndex> {
  const base = await SharedHelpIndex.loadMany(DND_HELP_FILES.map((name) => new URL(`../../data/${name}`, import.meta.url)));
  const detailed = await loadSrdHelpEntries();
  const baseEntries = base.allEntries();
  const replaceableKinds = new Set(["spell", "feat", "class", "subclass", "species", "background"]);
  const withoutEdition = (term: string) => normalizeHelpTerm(term).replace(/(?:（?2024）?|新版)$/u, "");
  const editionOf = (entry: { category: string; sourceBasis: string }) => (
    entry.category.split("/").includes("2024") || entry.sourceBasis.includes("5.2.1") ? "2024" : "2014"
  );
  const scopedTerm = (entry: { kind: string; category: string; sourceBasis: string }, term: string) => (
    `${entry.kind}\u0000${editionOf(entry)}\u0000${withoutEdition(term)}`
  );
  // Build lookup tables once. The prior nested find/some loops compared every CSV
  // entry with every generated SRD entry and made each Render cold start rebuild an
  // effectively quadratic index.
  const firstBaseOwner = new Map<string, number>();
  for (const [index, entry] of baseEntries.entries()) {
    for (const term of [entry.key, ...entry.aliases]) {
      const scoped = scopedTerm(entry, term);
      if (!firstBaseOwner.has(scoped)) firstBaseOwner.set(scoped, index);
    }
  }
  const generatedTermsByScope = new Map<string, Set<string>>();
  for (const entry of detailed.entries) {
    const scope = `${entry.kind}\u0000${editionOf(entry)}`;
    const terms = generatedTermsByScope.get(scope) ?? new Set<string>();
    for (const term of [entry.key, ...entry.aliases]) terms.add(withoutEdition(term));
    generatedTermsByScope.set(scope, terms);
  }
  for (const generated of detailed.entries) {
    const edition = generated.sourceBasis.includes("5.2.1") ? "2024" : "2014";
    const ownerIndexes = [generated.key, ...generated.aliases]
      .map((term) => firstBaseOwner.get(`${generated.kind}\u0000${edition}\u0000${withoutEdition(term)}`))
      .filter((index): index is number => index !== undefined);
    const summary = ownerIndexes.length ? baseEntries[Math.min(...ownerIndexes)] : undefined;
    if (!summary) continue;
    for (const alias of [summary.key, ...summary.aliases]) {
      if (normalizeHelpTerm(alias) !== normalizeHelpTerm(generated.key)
        && !generated.aliases.some((current) => normalizeHelpTerm(current) === normalizeHelpTerm(alias))) generated.aliases.push(alias);
    }
    generated.publicText = edition === "2014"
      ? summary.publicText
      : `繁中摘要：${summary.publicText}\n\n${generated.publicText}`;
    generated.kpQuickReference = summary.kpQuickReference;
  }
  const retained = baseEntries.filter((entry) => {
    if (!replaceableKinds.has(entry.kind)) return true;
    const generatedTerms = generatedTermsByScope.get(`${entry.kind}\u0000${editionOf(entry)}`);
    return !generatedTerms || ![entry.key, ...entry.aliases].some((term) => generatedTerms.has(withoutEdition(term)));
  });
  const usedTerms = new Map<string, string>();
  for (const entry of retained) for (const term of [entry.key, ...entry.aliases]) usedTerms.set(normalizeHelpTerm(term), entry.key);
  for (const entry of detailed.entries) {
    if (usedTerms.has(normalizeHelpTerm(entry.key))) {
      const label = entry.kind === "spell" ? "法術" : entry.kind;
      entry.key += `（${label}）`;
    }
    entry.aliases = entry.aliases.map((alias) => {
      const normalized = normalizeHelpTerm(alias);
      if (!usedTerms.has(normalized) || usedTerms.get(normalized) === entry.key) return alias;
      const suffix = entry.kind === "spell" ? " Spell" : ` ${entry.kind}`;
      return alias.endsWith(suffix) ? alias : alias + suffix;
    });
    for (const term of [entry.key, ...entry.aliases]) usedTerms.set(normalizeHelpTerm(term), entry.key);
  }
  return SharedHelpIndex.fromEntries([...retained, ...detailed.entries]);
}
