import type { CocHelpIndex } from "../coc/help.ts";
import { CocHelpIndex as SharedHelpIndex } from "../coc/help.ts";

export const DND_HELP_FILES = [
  "dnd_規則詞條.csv",
  "dnd_生物.csv",
  "dnd_職業.csv",
  "dnd_工具.csv",
  "dnd_世界觀.csv",
  "dnd_背景.csv",
  "dnd_職業進程.csv",
  "dnd_法術.csv",
  "dnd_專長.csv",
] as const;

export function loadDndHelp(): Promise<CocHelpIndex> {
  return SharedHelpIndex.loadMany(DND_HELP_FILES.map((name) => new URL(`../../data/${name}`, import.meta.url)));
}
