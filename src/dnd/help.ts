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
  const replaceableKinds = new Set(["spell", "feat", "class", "subclass", "species", "background"]);
  const withoutEdition = (term: string) => normalizeHelpTerm(term).replace(/(?:（?2024）?|新版)$/u, "");
  const editionOf = (entry: { category: string; sourceBasis: string }) => (
    entry.category.split("/").includes("2024") || entry.sourceBasis.includes("5.2.1") ? "2024" : "2014"
  );
  for (const generated of detailed.entries) {
    const edition = generated.sourceBasis.includes("5.2.1") ? "2024" : "2014";
    const generatedTerms = new Set([generated.key, ...generated.aliases].map(withoutEdition));
    const summary = base.allEntries().find((entry) => entry.kind === generated.kind
      && entry.category.split("/").includes(edition)
      && [entry.key, ...entry.aliases].some((term) => generatedTerms.has(withoutEdition(term))));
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
  const retained = base.allEntries().filter((entry) => {
    if (!replaceableKinds.has(entry.kind)) return true;
    const edition = editionOf(entry);
    const entryTerms = new Set([entry.key, ...entry.aliases].map(withoutEdition));
    return !detailed.entries.some((generated) => generated.kind === entry.kind
      && editionOf(generated) === edition
      && [generated.key, ...generated.aliases].some((term) => entryTerms.has(withoutEdition(term))));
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
