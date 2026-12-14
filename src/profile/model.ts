export const PROFILE_VERSION = 1 as const;

export const DIMENSIONS = ["social", "roleplay", "mechanics", "scenario", "keeper"] as const;
export type ProfileDimension = typeof DIMENSIONS[number];

export const DIMENSION_LABELS: Record<ProfileDimension, string> = {
  social: "社交癮",
  roleplay: "RP 癮",
  mechanics: "機制癮",
  scenario: "模組癮",
  keeper: "KP 癮",
};

export type ProfileOption = {
  id: string;
  label: string;
  scores?: Partial<Record<ProfileDimension, number>>;
};

export type ProfileQuestion = {
  id: string;
  chapter: "social" | "roleplay" | "build" | "scenario" | "player" | "keeper";
  prompt: string;
  options: ProfileOption[];
  reminder?: string[];
};

const option = (id: string, label: string, scores?: ProfileOption["scores"]): ProfileOption => ({ id, label, scores });

export const PROFILE_QUESTIONS: ProfileQuestion[] = [
  { id: "S01", chapter: "social", prompt: "有人私訊？", options: [option("welcome", "歡迎", { social: 2 }), option("okay", "不排斥", { social: 1 }), option("discourage", "不建議", { social: 0 }), option("dislike", "不喜歡", { social: -1 })] },
  { id: "S02", chapter: "social", prompt: "團務相關？", options: [option("dm", "可私訊", { social: 1, keeper: 0 }), option("public", "大群裡講", { social: 2, keeper: 0 }), option("group", "團務群講", { social: 1, keeper: 1 })] },
  { id: "S03", chapter: "social", prompt: "約團？", options: [option("friends", "熟人 only", { social: -1 }), option("one-friend", "有熟人就好", { social: 0 }), option("server", "全群內陌生人也 OK", { social: 1 }), option("outside", "群外陌生人也可以", { social: 2 })] },
  { id: "S04", chapter: "social", prompt: "團務中遇到不好的事？", options: [option("end", "流團也 OK", { social: 0, keeper: -1 }), option("continue", "咬牙撐著", { social: 1, keeper: 2 })] },

  { id: "R01", chapter: "roleplay", prompt: "通常扮演的角色是？", options: [option("proxy", "自我代理人", { scenario: 0 }), option("original", "純原創角色", { scenario: 2 })] },
  { id: "R02", chapter: "roleplay", prompt: "對角色態度？", options: [option("fate", "任人宰割", { roleplay: 2, scenario: 2 }), option("precious", "我的血與肉", { roleplay: 1, scenario: 0 })] },
  { id: "R03", chapter: "roleplay", prompt: "扮演時希望？", options: [option("finish", "聽我 RP 完", { roleplay: 2 }), option("interrupt", "可以中途插嘴", { roleplay: 1 })], reminder: ["不論如何", "請記得時刻關注", "其他團員的表現機會"] },

  { id: "C01", chapter: "build", prompt: "通常構築的方向是？", options: [option("combat", "戰鬥爽", { roleplay: -1, mechanics: 2 }), option("fun", "有趣大於一切", { roleplay: 2, mechanics: 1 })] },
  { id: "C02", chapter: "build", prompt: "構築時希望？", options: [option("lead", "單飛帶領", { social: -1, roleplay: 2, mechanics: 2 }), option("team", "團隊合作", { social: 1, roleplay: 1, mechanics: 1 })], reminder: ["不論如何", "請多多和團員討論", "以達到想要的成果"] },

  { id: "M01", chapter: "scenario", prompt: "面對魔改規則的劇本？", options: [option("all", "都吃", { roleplay: 1, scenario: 2, keeper: 0 }), option("story", "劇情好就 OK", { roleplay: 1, scenario: 1, keeper: 0 }), option("inevitable", "難免", { roleplay: 0, scenario: 0, keeper: -1 }), option("no", "不要", { roleplay: 0, scenario: 0, keeper: 0 })] },
  { id: "M02", chapter: "scenario", prompt: "面對改本的態度？", options: [option("okay", "都行", { scenario: 1 }), option("no", "不要", { scenario: 0 })] },
  { id: "M03", chapter: "scenario", prompt: "面對原創本的態度？", options: [option("write", "會寫", { roleplay: 2, scenario: 2, keeper: 0 }), option("clear", "規則清楚就好", { roleplay: 1, scenario: 1, keeper: 1 }), option("no", "不", { roleplay: -1, scenario: -1, keeper: 1 })] },
  { id: "M04", chapter: "scenario", prompt: "R18 內容？", options: [option("yes", "可以", { roleplay: 1, scenario: 2 }), option("fade", "不細述", { roleplay: 1, scenario: 1 }), option("no", "不要", { roleplay: 0, scenario: 0 })] },
  { id: "M05", chapter: "scenario", prompt: "打鬥？", options: [option("pvp", "暴打所有人", { social: 2, roleplay: 1, mechanics: 2, scenario: -1 }), option("outside", "一致對外可以", { social: 1, roleplay: 1, mechanics: 1, scenario: 1 }), option("reasonable", "合理就行", { social: 0, roleplay: 0, mechanics: 0, scenario: 2 }), option("no", "不要打架", { social: 0, roleplay: 0, mechanics: -1, scenario: 0 })] },
  { id: "M06", chapter: "scenario", prompt: "神人劇情？", options: [option("play", "玩", { roleplay: 2, scenario: 2, keeper: -1 }), option("maybe", "看情況", { roleplay: 0, scenario: 0, keeper: 0 }), option("no", "別約我", { roleplay: 0, scenario: -1, keeper: 1 })] },
  { id: "M07", chapter: "scenario", prompt: "播片硬控？", options: [option("yes", "可以", { roleplay: 0, scenario: 2, keeper: 1 }), option("adjust", "希望 KP 調整", { roleplay: 1, scenario: 0, keeper: 0 }), option("no", "不要", { roleplay: 1, scenario: -1, keeper: -1 })] },
  { id: "M08", chapter: "scenario", prompt: "按頭設定？", options: [option("yes", "可以", { roleplay: 1, mechanics: 0, scenario: 2 }), option("before", "開團前給可以", { roleplay: 1, mechanics: 0, scenario: 1 }), option("no", "不要", { roleplay: -1, mechanics: 1, scenario: -1 })] },
  { id: "M09", chapter: "scenario", prompt: "有個本沒有團但你很想推？", options: [option("keep", "自己帶團", { scenario: 2, keeper: 2 }), option("friend", "拉朋友帶", { scenario: 1, keeper: 1 }), option("wait", "死守尋找", { scenario: 0, keeper: 0 }), option("none", "沒有這種本", { scenario: -1, keeper: -1 })] },

  { id: "P01", chapter: "player", prompt: "對語音團的態度？", options: [option("yes", "可以", { social: 2 }), option("assist", "文字但語音輔助", { social: 1 }), option("no", "不要", { social: 0 })] },
  { id: "P02", chapter: "player", prompt: "通常文字團習慣？", options: [option("long", "長文", { social: 1, scenario: 2 }), option("mood", "看心情", { social: 0, scenario: 0 }), option("short", "短發", { social: 0, scenario: 0 })] },
  { id: "P03", chapter: "player", prompt: "車卡背景故事？", options: [option("novel", "短篇小說", { roleplay: 3, mechanics: 0, scenario: 1 }), option("article", "文章", { roleplay: 2, mechanics: 0, scenario: 1 }), option("summary", "簡介", { roleplay: 0, mechanics: 1, scenario: 0 }), option("mood", "看心情", { roleplay: 1, mechanics: 0, scenario: 0 }), option("what", "啥", { roleplay: -1, mechanics: 2, scenario: -1 })] },
  { id: "P04", chapter: "player", prompt: "車卡習慣？", options: [option("kp", "和 KP 討論", { social: 1, roleplay: 1, mechanics: 0 }), option("team", "和其他團員＆KP 共築", { social: 2, roleplay: 2, mechanics: 1 }), option("solo", "自己煮", { social: 0, roleplay: 1, mechanics: 1 })] },
  { id: "P05", chapter: "player", prompt: "團員回溯時間？", options: [option("kp", "看 KP", { social: 0, roleplay: 0 }), option("no", "不要", { social: -1, roleplay: 1 })] },
  { id: "P06", chapter: "player", prompt: "補充資訊？", options: [option("talk", "PL 可以在場內頻對話", { social: 1, roleplay: 0, keeper: -1 }), option("rp-only", "場內頻只能 RP", { social: 0, roleplay: 1, keeper: 1 })] },

  { id: "K01", chapter: "keeper", prompt: "希望團員回覆的速度？", options: [option("free", "有空即可", { keeper: -1 }), option("soon", "盡量回覆", { keeper: 0 }), option("now", "馬上反應", { keeper: 2 })], reminder: ["有人需要時間思考", "這需要體諒"] },
  { id: "K02", chapter: "keeper", prompt: "團員車卡討論設定時？", options: [option("long", "長文可", { social: 1, roleplay: 2, keeper: 1 }), option("short", "短發可", { social: 2, roleplay: 1, keeper: 0 }), option("summary", "給我簡介", { social: 0, roleplay: -1, keeper: -1 })] },
  { id: "K03", chapter: "keeper", prompt: "團員車卡速度？", options: [option("free", "有空再給", { roleplay: 0, keeper: -1 }), option("soon", "盡量快速", { roleplay: 0, keeper: 1 }), option("now", "立刻馬上", { roleplay: 1, keeper: 2 })] },
  { id: "K04", chapter: "keeper", prompt: "帶本時希望？", options: [option("finish", "等我描述完", { keeper: 2 }), option("interrupt", "可以中途插嘴", { keeper: 1 })] },
  { id: "K05", chapter: "keeper", prompt: "語音團中不在電腦前？", options: [option("all", "都行", { social: 0, keeper: -1 }), option("respond", "有反應即可", { social: 0, keeper: 1 }), option("reachable", "叫得到人就好", { social: 1, keeper: 1 }), option("no", "滾", { social: 0, keeper: 2 }), option("text", "不語音", { social: -1, keeper: 0 })] },
  { id: "K13", chapter: "keeper", prompt: "團務中雙開接受程度？", options: [option("all", "都可以", { social: 1, keeper: -1 }), option("no-kp", "不行同時帶團，其它可以", { social: 0, keeper: 0 }), option("no-play", "不行同時跑＆帶團，其它可以", { social: 0, keeper: 1 }), option("none", "不會＆不希望雙開", { social: 0, keeper: 2 })] },
  { id: "K06", chapter: "keeper", prompt: "有人希望你帶團？", options: [option("yes", "當然可以", { social: 2, keeper: 2 }), option("book", "給本就行", { social: 1, keeper: 1 }), option("friends", "考慮交情", { social: 0, keeper: 0 }), option("no", "滾", { social: 0, keeper: -1 })] },
  { id: "K07", chapter: "keeper", prompt: "跑團支援 R18 嗎？", options: [option("yes", "可以", { social: 2, roleplay: 1, keeper: 2 }), option("fade", "不細述", { social: 0, roleplay: 1, keeper: 1 }), option("no", "滾", { social: 0, roleplay: 0, keeper: 0 })] },
  { id: "K08", chapter: "keeper", prompt: "對合理拆劇本的態度？", options: [option("welcome", "歡迎", { social: 2, roleplay: 2, mechanics: 2, scenario: 0, keeper: 1 }), option("limit", "別過分", { social: 0, roleplay: 1, mechanics: 0, scenario: 0, keeper: 0 }), option("no", "不行", { social: 0, roleplay: -1, mechanics: 0, scenario: 1, keeper: 2 })] },
  { id: "K09", chapter: "keeper", prompt: "可以回溯時間嗎？", options: [option("yes", "可", { keeper: 0 }), option("maybe", "視情況", { keeper: 1 }), option("no", "下好離手", { keeper: 2 })] },
  { id: "K10", chapter: "keeper", prompt: "團員不了解規則？", options: [option("teach", "耐心講解", { social: 1, mechanics: 0, keeper: 1 }), option("prepare", "開團前該懂點", { social: 0, mechanics: 1, keeper: 1 }), option("read", "去讀規則", { social: -1, mechanics: 0, keeper: -1 })] },
  { id: "K14", chapter: "keeper", prompt: "決定好的時間是？", options: [option("gather", "集合時間", { keeper: 0 }), option("start", "跑團時間", { keeper: 1 }), option("depends", "看情況", { keeper: 0 })] },
  { id: "K12", chapter: "keeper", prompt: "有人想旁觀？", options: [option("maybe", "視情況 OK", { social: 0, roleplay: 0, keeper: 1 }), option("no", "別", { social: -1, roleplay: -1, keeper: 0 })], reminder: ["不論如何", "同意旁觀前", "請先詢問各團員"] },
];

export type TrpgProfile = {
  version: typeof PROFILE_VERSION;
  nickname: string;
  color: string;
  theme: "dark" | "light";
  ranking: ProfileDimension[];
  answers: Record<string, string>;
  important: string[];
  details: {
    systems: string;
    playMethods: string;
    interpersonal: string;
    rpBuild: number;
    notes: string;
    lines: string;
    veils: string;
  };
  updatedAt?: string;
};

export function emptyProfile(nickname = ""): TrpgProfile {
  return {
    version: PROFILE_VERSION,
    nickname,
    color: "#77BEBE",
    theme: "dark",
    ranking: [...DIMENSIONS],
    answers: {},
    important: [],
    details: { systems: "", playMethods: "", interpersonal: "", rpBuild: 3, notes: "", lines: "", veils: "" },
  };
}

export function normalizeProfile(value: unknown, fallbackNickname = ""): TrpgProfile {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const profile = emptyProfile(fallbackNickname);
  profile.nickname = limitedText(source.nickname, 80) || fallbackNickname;
  profile.color = typeof source.color === "string" && /^#[0-9a-f]{6}$/iu.test(source.color) ? source.color.toUpperCase() : profile.color;
  profile.theme = source.theme === "light" ? "light" : "dark";
  const ranking = Array.isArray(source.ranking) ? source.ranking.filter(isDimension) : [];
  if (ranking.length === DIMENSIONS.length && new Set(ranking).size === DIMENSIONS.length) profile.ranking = ranking;
  const sourceAnswers = source.answers && typeof source.answers === "object" ? source.answers as Record<string, unknown> : {};
  for (const question of PROFILE_QUESTIONS) {
    const answer = sourceAnswers[question.id];
    if (typeof answer === "string" && question.options.some((candidate) => candidate.id === answer)) profile.answers[question.id] = answer;
  }
  const important = Array.isArray(source.important) ? source.important.filter((id): id is string => typeof id === "string") : [];
  profile.important = [...new Set(important)].filter((id) => PROFILE_QUESTIONS.some((question) => question.id === id));
  const details = source.details && typeof source.details === "object" ? source.details as Record<string, unknown> : {};
  profile.details = {
    systems: limitedText(details.systems, 500),
    playMethods: limitedText(details.playMethods, 500),
    interpersonal: limitedText(details.interpersonal, 1_000),
    rpBuild: Number.isInteger(details.rpBuild) ? Math.min(5, Math.max(1, Number(details.rpBuild))) : 3,
    notes: limitedText(details.notes, 2_000),
    lines: limitedText(details.lines, 2_000),
    veils: limitedText(details.veils, 2_000),
  };
  if (typeof source.updatedAt === "string" && Number.isFinite(Date.parse(source.updatedAt))) profile.updatedAt = source.updatedAt;
  return profile;
}

export type DimensionRange = { min: number; max: number; questions: number };

export function scoreRanges(): Record<ProfileDimension, DimensionRange> {
  const ranges = Object.fromEntries(DIMENSIONS.map((dimension) => [dimension, { min: 0, max: 0, questions: 0 }])) as Record<ProfileDimension, DimensionRange>;
  for (const question of PROFILE_QUESTIONS) {
    for (const dimension of DIMENSIONS) {
      const values = question.options.map((candidate) => candidate.scores?.[dimension]).filter((value): value is number => value !== undefined);
      if (values.length === 0) continue;
      ranges[dimension].min += Math.min(...values);
      ranges[dimension].max += Math.max(...values);
      ranges[dimension].questions += 1;
    }
  }
  return ranges;
}

export function calculateScores(profileValue: unknown): Record<ProfileDimension, { raw: number; base: number; habit: number; final: number }> {
  const profile = normalizeProfile(profileValue);
  const ranges = scoreRanges();
  const raw = Object.fromEntries(DIMENSIONS.map((dimension) => [dimension, 0])) as Record<ProfileDimension, number>;
  for (const question of PROFILE_QUESTIONS) {
    const selected = question.options.find((candidate) => candidate.id === profile.answers[question.id]);
    if (!selected?.scores) continue;
    for (const dimension of DIMENSIONS) raw[dimension] += selected.scores[dimension] ?? 0;
  }
  return Object.fromEntries(DIMENSIONS.map((dimension) => {
    const rank = profile.ranking.indexOf(dimension);
    const base = rank < 0 ? 50 : [100, 75, 50, 25, 0][rank];
    const range = ranges[dimension];
    const habit = range.max === range.min ? 50 : (raw[dimension] - range.min) / (range.max - range.min) * 100;
    return [dimension, { raw: raw[dimension], base, habit, final: base * 0.2 + habit * 0.8 }];
  })) as Record<ProfileDimension, { raw: number; base: number; habit: number; final: number }>;
}

export function isCompleteProfile(profileValue: unknown): boolean {
  const profile = normalizeProfile(profileValue);
  return profile.nickname.trim().length > 0 && PROFILE_QUESTIONS.every((question) => Boolean(profile.answers[question.id]));
}

function limitedText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isDimension(value: unknown): value is ProfileDimension {
  return typeof value === "string" && (DIMENSIONS as readonly string[]).includes(value);
}
