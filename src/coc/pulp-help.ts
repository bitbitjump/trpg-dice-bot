import { CocHelpIndex } from "./help.ts";

/** Pulp keeps its own differences and inherits weapon data from the CoC CSV. */
export async function loadPulpHelp(coc?: CocHelpIndex): Promise<CocHelpIndex> {
  const [base, pulp] = await Promise.all([
    coc ?? CocHelpIndex.load(),
    CocHelpIndex.load(new URL("../../data/PULP_規則詞條.csv", import.meta.url)),
  ]);
  return composePulpHelp(base, pulp);
}

export function composePulpHelp(coc: CocHelpIndex, pulp: CocHelpIndex): CocHelpIndex {
  const localKeys = new Set(pulp.allEntries().map((entry) => entry.key));
  const shared = coc.entriesUnder("武器").filter((entry) => !localKeys.has(entry.key)).map((entry) => ({
    ...entry,
    related: [...new Set(["Pulp武器與戰鬥", ...entry.related])],
  }));
  return CocHelpIndex.fromEntries([...pulp.allEntries(), ...shared]);
}
