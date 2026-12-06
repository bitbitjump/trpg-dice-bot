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
  everyRounds: number; // 0 means manual only.
  hidden: boolean;
};

export type CocPlayerState = {
  userId: string;
  hpCurrent?: number;
  hpMax?: number;
  hpMajorWound?: boolean;
  hpInjuryRules?: "coc" | "pulp";
  hpDying?: boolean;
  hpUnconscious?: boolean;
  hpDead?: boolean;
  mpCurrent?: number;
  mpMax?: number;
  sanCurrent?: number;
  sanCharacterId?: string;
  sanCharacterName?: string;
  luckCurrent?: number;
  powValue?: number;
  conValue?: number;
  intValue?: number;
  hpConPending?: boolean;
  dyingLastCheckedRound?: number;
  injuryRevision?: number;
  firstAidRevision?: number;
  medicineRevision?: number;
  lastRecoveryMinutes?: number;
  pendingRecoveryDays?: number;
  pendingRecoveryWeeks?: number;
  insanityMinutesRemaining?: number;
  insanityRoundsRemaining?: number;
  dayInsanityWarned?: boolean;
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
  characterId?: string;
  characterName?: string;
  occurredAt: string;
  targetValue: number;
  baseValue?: number;
  modifier?: number;
  roll: number;
  bonus?: number;
  level: string;
  source: "manual" | "sheet";
  skillName?: string;
  note?: string;
  growthEligible: boolean;
  growthMarked: boolean;
  attributeName?: string;
  luckSpent?: number;
  adjustedRoll?: number;
  finalSuccess?: boolean;
};

export type TrpgSession = {
  scopeId: string;
  sessionId?: string;
  system: "coc" | "dx3";
  combatOnly?: boolean;
  kpUserId: string;
  playerUserIds: string[];
  active: boolean;
  gameElapsedMinutes: number;
  statusPanel?: { channelId: string; messageId: string };
  signupPanel?: { channelId: string; messageId: string };
  players: CocPlayerState[];
  withdrawnPlayers?: CocPlayerState[];
  combat?: import("../coc/scenes.ts").CombatState;
  chase?: import("../coc/scenes.ts").ChaseState;
  npcs?: Array<{ id?: string; name: string; hpCurrent?: number; hpMax?: number; dex?: number; mov?: number; build?: number; buildValue?: number; damageBonus?: string; skillName?: string; skillValue?: number; damageExpression?: string; attacks?: number; note?: string; hpMajorWound?: boolean; hpDying?: boolean; hpUnconscious?: boolean; hpDead?: boolean }>;
  checkEvents?: CocCheckEvent[];
  dx3?: import("../dx3/session.ts").Dx3SessionState;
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
  textRollDisabledChannels?: string[];
  textRollGuildDisabled?: boolean;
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
