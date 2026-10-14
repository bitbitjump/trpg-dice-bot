export type ResourceName = "HP" | "MP" | "SAN" | "Luck";

export type ResourceEvent = {
  resource: ResourceName;
  summary: string;
  oldValue: number;
  newValue: number;
};

export type InventoryItem = {
  name: string;
  note: string;
};

export type CocBuff = {
  id: string;
  expression: string;
  resource?: ResourceName;
  note: string;
  everyRounds: number;
  hidden: boolean;
};

export type CocPlayerState = {
  userId: string;
  hpCurrent?: number;
  hpMax?: number;
  hpMajorWound?: boolean;
  hpDying?: boolean;
  hpUnconscious?: boolean;
  hpDead?: boolean;
  mpCurrent?: number;
  mpMax?: number;
  sanCurrent?: number;
  luckCurrent?: number;
  powValue?: number;
  dexValue?: number;
  movValue?: number;
  buildValue?: number;
  damageBonus?: string;
  dayStartSan?: number;
  daySanLoss?: number;
  growthMarks?: Array<{ skillName: string; skillValue: number }>;
  recentResourceEvents?: ResourceEvent[];
  buffs?: CocBuff[];
};

export type CocCheckEvent = {
  id: string;
  userId: string;
  occurredAt: string;
  targetValue: number;
  roll: number;
  level: string;
  source: "manual" | "sheet";
  skillName?: string;
  note?: string;
  growthEligible: boolean;
  growthMarked: boolean;
};

export type TrpgSession = {
  scopeId: string;
  system: "coc";
  kpUserId: string;
  playerUserIds: string[];
  active: boolean;
  gameElapsedMinutes: number;
  players: CocPlayerState[];
  combat?: { active: boolean; round: number };
  chase?: { active: boolean; round: number; locations: string[] };
  npcs?: Array<{ name: string; hpCurrent?: number; hpMax?: number; dex?: number; mov?: number; build?: number }>;
  checkEvents?: CocCheckEvent[];
};

export type TrpgNote = {
  scopeId: string;
  authorUserId: string;
  title: string;
  lastSessionTime: string;
  body: string;
};

export type PlayerInventory = {
  scopeId: string;
  userId: string;
  items: InventoryItem[];
};

export type ThreadLineage = {
  threadScopeId: string;
  originScopeId: string;
  participantUserIds: string[];
  createdByKpUserId: string;
  active: boolean;
};

export type GuildTrpgData = {
  version: 1;
  guildId: string;
  sessions: TrpgSession[];
  notes: TrpgNote[];
  inventories: PlayerInventory[];
  threads: ThreadLineage[];
};

export function emptyGuildTrpgData(guildId: string): GuildTrpgData {
  return { version: 1, guildId, sessions: [], notes: [], inventories: [], threads: [] };
}
