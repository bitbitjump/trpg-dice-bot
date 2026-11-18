import type { CocHelpEntry } from "../coc/help.ts";

export type DndMonsterHpProfile = "fragile" | "standard" | "tough" | "boss";

export type DndMonsterHpSuggestion = {
  level: number;
  profile: DndMonsterHpProfile;
  label: string;
  hitDie: number;
  firstLevel: number;
  perLevel: number;
  hp: number;
};

const PROFILES: Readonly<Record<DndMonsterHpProfile, { label: string; hitDie: number }>> = {
  fragile: { label: "脆弱", hitDie: 6 },
  standard: { label: "標準", hitDie: 8 },
  tough: { label: "強韌", hitDie: 10 },
  boss: { label: "首領", hitDie: 12 },
};

const COMBATANT_KINDS = new Set(["species", "creature", "monster", "npc", "creature_type"]);

export function isDndMonsterHpEntry(entry: CocHelpEntry): boolean {
  return entry.category.split("/").some((part) => part === "生物" || part === "玩家種族")
    || COMBATANT_KINDS.has(entry.kind);
}

export function dndMonsterHpLabel(entry: CocHelpEntry): string {
  return entry.kind === "species" || entry.category.split("/").includes("玩家種族")
    ? "敵人／NPC 血量"
    : "怪物血量";
}

export function dndMonsterHpProfiles(): Array<{ value: DndMonsterHpProfile; label: string; description: string }> {
  return (Object.entries(PROFILES) as Array<[DndMonsterHpProfile, { label: string; hitDie: number }]>).map(([value, profile]) => ({
    value,
    label: `${profile.label} d${profile.hitDie}`,
    description: `1級 ${profile.hitDie} HP，之後每級 +${Math.floor(profile.hitDie / 2) + 1}`,
  }));
}

export function suggestDndMonsterHp(level: number, profile: DndMonsterHpProfile = "standard"): DndMonsterHpSuggestion {
  if (!Number.isInteger(level) || level < 1 || level > 20) throw new Error("怪物戰鬥等級必須是 1–20。");
  const selected = PROFILES[profile];
  if (!selected) throw new Error("不支援的怪物體魄基準。");
  const perLevel = Math.floor(selected.hitDie / 2) + 1;
  return {
    level,
    profile,
    label: selected.label,
    hitDie: selected.hitDie,
    firstLevel: selected.hitDie,
    perLevel,
    hp: selected.hitDie + (level - 1) * perLevel,
  };
}

export function extractDndMonsterSourceHp(entry: CocHelpEntry): number | undefined {
  const text = [entry.kpQuickReference, entry.publicText].filter(Boolean).join("\n");
  const match = /(?:^|\n)\s*(?:最大\s*)?(?:HP|生命值)\s*[：:]\s*(\d{1,4})(?=\s|$|[（(])/imu.exec(text);
  const hp = Number(match?.[1]);
  return Number.isSafeInteger(hp) && hp > 0 ? hp : undefined;
}

export function formatDndMonsterHp(
  entry: CocHelpEntry,
  level: number,
  profile: DndMonsterHpProfile,
  adjustment = 0,
): string {
  const suggestion = suggestDndMonsterHp(level, profile);
  const hp = Math.max(1, suggestion.hp + adjustment);
  const sourceHp = extractDndMonsterSourceHp(entry);
  const label = dndMonsterHpLabel(entry);
  return [
    `**【DM 私密｜${safe(entry.key)}｜${label}】**`,
    `戰鬥等級：${level}｜體魄：${suggestion.label} d${suggestion.hitDie}`,
    `等級建議：${suggestion.firstLevel} + (${level} − 1) × ${suggestion.perLevel} = **${suggestion.hp} HP**`,
    `本場調整：${signed(adjustment)}｜**採用最大 HP：${hp}**`,
    ...(sourceHp ? [`原始資料 HP：${sourceHp}（參考值，不會被等級建議覆寫）`] : []),
    "",
    "任何物種都能作為敵人或 NPC；這是可編輯的跑團用血量，不代表該物種天生具有固定 HP，也不會修改玩家角卡。",
    "切換等級或體魄會保留本場調整；可用按鈕微調或手動輸入最後採用值。",
  ].join("\n");
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function safe(value: string): string {
  return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1").replace(/@/gu, "＠");
}
