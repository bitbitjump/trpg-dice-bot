import { sheetImages, type SheetImage } from "../characters/sheet-images.ts";
export type CocSheetValue = {
  name: string;
  aliases: string[];
  value: number;
  kind: "attribute" | "skill";
};

export type CocSheetCharacter = {
  template: "coc7_auto_v3" | "coc7_icehand";
  name: string;
  images?: SheetImage[];
  values: CocSheetValue[];
  summary: { hp?: number; mp?: number; san?: number; luck?: number };
};

export type CocSheetBinding = {
  discordUserId?: string;
  spreadsheetId: string;
  sourceUrl: string;
  syncedAt: string;
  worksheetId?: string;
  character: CocSheetCharacter;
  accessRevokedAt?: string;
};

export class CocSheetError extends Error {
  readonly code: "invalid-url" | "permission" | "unsupported" | "invalid-data" | "temporary";

  constructor(
    code: "invalid-url" | "permission" | "unsupported" | "invalid-data" | "temporary",
    message: string,
  ) {
    super(message);
    this.code = code;
    this.name = "CocSheetError";
  }
}

type FetchLike = typeof fetch;

export class CocSheetClient {
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: FetchLike;

  constructor(
    timeoutMs = 10_000,
    maxRetries = 2,
    fetchImpl: FetchLike = fetch,
  ) {
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.fetchImpl = fetchImpl;
  }

  async load(sourceUrl: string): Promise<CocSheetBinding> {
    const spreadsheetId = parseSpreadsheetId(sourceUrl);
    const directory = await this.fetchGoogleText(new URL(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/htmlview`), true);
    if (directory.kind === "permission") {
      throw new CocSheetError("permission", "無法讀取此角卡，請確認 Google 試算表已開啟「知道連結的任何人」檢視權限。");
    }
    if (directory.kind !== "ok") throw new CocSheetError("unsupported", "尚未支援此角卡格式，或連結不存在");
    const sheets = parseSheetDirectory(directory.text);
    const candidates: Array<{ sheet: string; parse: (rows: string[][]) => CocSheetCharacter | undefined }> = [
      { sheet: "人物卡", parse: parseAutoV3 },
      { sheet: "空白角卡", parse: parseIcehand },
    ];
    let sawReadableSheet = false;
    let sawPermissionFailure = false;
    for (const candidate of candidates) {
      const gid = sheets.get(candidate.sheet);
      if (gid === undefined) continue;
      // gviz 會合併標題、略過空白列，不能用它搭配固定 A1 座標。
      const url = new URL(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/export`);
      url.searchParams.set("format", "csv");
      url.searchParams.set("gid", gid);
      const result = await this.fetchGoogleText(url);
      if (result.kind === "permission") {
        sawPermissionFailure = true;
        continue;
      }
      if (result.kind === "missing") continue;
      sawReadableSheet = true;
      const character = candidate.parse(parseCsv(result.text));
      if (character) {
        try { character.images = await this.readImages(spreadsheetId, gid); } catch { /* Optional portraits must not block valid character stats. */ }
        return {
          spreadsheetId,
          sourceUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
          syncedAt: new Date().toISOString(),
          worksheetId: gid,
          character,
        };
      }
    }
    if (!sawReadableSheet && sawPermissionFailure) {
      throw new CocSheetError("permission", "無法讀取此角卡，請確認 Google 試算表已開啟「知道連結的任何人」檢視權限。");
    }
    if (sawReadableSheet) throw new CocSheetError("invalid-data", "角卡資料不完整或數值無效");
    throw new CocSheetError("unsupported", "尚未支援此角卡格式");
  }

  async readImages(spreadsheetId: string, gid: string): Promise<SheetImage[]> {
    if (!/^[\w-]{20,200}$/u.test(spreadsheetId) || !/^\d+$/u.test(gid)) throw new CocSheetError("invalid-url", "角卡圖片來源無效");
    const url = new URL(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/htmlview/sheet`);
    url.searchParams.set("headers", "true"); url.searchParams.set("gid", gid);
    const page = await this.fetchGoogleText(url, true);
    if (page.kind !== "ok") return [];
    return sheetImages(page.text);
  }

  private async fetchGoogleText(url: URL, allowHtml = false): Promise<
    { kind: "ok"; text: string } | { kind: "permission" | "missing" }
  > {
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          redirect: "follow",
          signal: AbortSignal.timeout(this.timeoutMs),
          headers: { "User-Agent": "dice-tower-coc-sheet-reader/1.0" },
        });
      } catch {
        if (attempt < this.maxRetries) continue;
        throw new CocSheetError("temporary", "Google 試算表暫時無法讀取，請稍後重試");
      }
      const responseHost = new URL(response.url || url).hostname;
      if (responseHost === "accounts.google.com") return { kind: "permission" };
      if (!isAllowedGoogleHost(responseHost)) {
        throw new CocSheetError("temporary", "Google 試算表回應了不安全的重新導向");
      }
      if (response.status === 403 || response.status === 401) return { kind: "permission" };
      if (response.status === 404 || response.status === 400) return { kind: "missing" };
      if ((response.status === 429 || response.status >= 500) && attempt < this.maxRetries) {
        await retryDelay(response, attempt);
        continue;
      }
      if (!response.ok) throw new CocSheetError("temporary", "Google 試算表暫時無法讀取，請稍後重試");
      const contentLength = Number(response.headers.get("content-length") ?? 0);
      if (contentLength > 2_000_000) throw new CocSheetError("invalid-data", "角卡資料超過 2 MB 安全上限");
      const text = await response.text();
      if (text.length > 2_000_000) throw new CocSheetError("invalid-data", "角卡資料超過 2 MB 安全上限");
      if (!allowHtml && /<html|<!doctype/iu.test(text)) return { kind: "permission" };
      return { kind: "ok", text };
    }
    throw new CocSheetError("temporary", "Google 試算表暫時無法讀取，請稍後重試");
  }
}

export function parseSheetDirectory(html: string): Map<string, string> {
  const sheets = new Map<string, string>();
  // 只讀公開 htmlview 的工作表名稱／ID 對照；不執行來源 script。
  const entries = /items\.push\(\{\s*name:\s*"((?:\\.|[^"\\])*)",\s*pageUrl:\s*"(?:\\.|[^"\\])*",\s*gid:\s*"(\d+)"/gu;
  for (const match of html.matchAll(entries)) {
    try {
      const escaped = match[1]!.replace(/\\x([0-9a-f]{2})/giu, "\\u00$1");
      const name = JSON.parse(`"${escaped}"`) as string;
      if (sheets.has(name)) throw new CocSheetError("unsupported", "角卡工作表名稱不唯一");
      sheets.set(name, match[2]!);
    } catch (error) {
      if (error instanceof CocSheetError) throw error;
      throw new CocSheetError("unsupported", "無法辨識公開角卡工作表，請稍後重試");
    }
  }
  return sheets;
}

export function resolveCocSheetValue(character: CocSheetCharacter, query: string): CocSheetValue {
  const key = normalizeName(query);
  const matches = character.values.filter((entry) => [entry.name, ...entry.aliases].some((name) => normalizeName(name) === key));
  if (matches.length === 0) throw new Error(`角卡中找不到「${query.trim()}」`);
  const distinct = [...new Map(matches.map((entry) => [`${entry.name}:${entry.value}`, entry])).values()];
  if (distinct.length > 1) throw new Error(`「${query.trim()}」對應多個欄位，請輸入完整技能名稱`);
  return distinct[0]!;
}

export function parseSpreadsheetId(sourceUrl: string): string {
  let url: URL;
  try {
    url = new URL(sourceUrl.trim());
  } catch {
    throw new CocSheetError("invalid-url", "無效的 Google 試算表連結");
  }
  if (url.protocol !== "https:" || url.hostname !== "docs.google.com") {
    throw new CocSheetError("invalid-url", "無效的 Google 試算表連結");
  }
  const match = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})\//u.exec(url.pathname);
  if (!match) throw new CocSheetError("invalid-url", "無效的 Google 試算表連結");
  return match[1]!;
}

function parseAutoV3(rows: string[][]): CocSheetCharacter | undefined {
  if (!cell(rows, "A1").includes("COC 克蘇魯神話7版") || cell(rows, "O4") !== "人物屬性"
    || cell(rows, "S5") !== "最終值" || cell(rows, "L25") !== "合計" || cell(rows, "Y25") !== "合計") return undefined;
  const name = cell(rows, "B5").trim();
  const attributes = [
    attribute("力量", "STR", numberCell(rows, "S6")), attribute("敏捷", "DEX", numberCell(rows, "S7")),
    attribute("意志", "POW", numberCell(rows, "S8")), attribute("體質", "CON", numberCell(rows, "S9")),
    attribute("外貌", "APP", numberCell(rows, "S10")), attribute("教育", "EDU", numberCell(rows, "S11")),
    attribute("體型", "SIZ", numberCell(rows, "S12")), attribute("智力", "INT", numberCell(rows, "S13")),
    attribute("幸運", "Luck", numberCell(rows, "Q14")),
  ];
  const skills: CocSheetValue[] = [];
  for (let row = 27; row <= 76; row += 1) {
    // CSV 不會重複填入合併儲存格；專精群組按已核對的固定範圍讀取。
    const left = row >= 59 && row <= 71 ? cell(rows, "B59") : cell(rows, `B${row}`);
    const right = row >= 27 && row <= 32 ? cell(rows, "P27")
      : row >= 47 && row <= 54 ? cell(rows, "P47")
      : row >= 56 && row <= 64 ? cell(rows, "P56") : cell(rows, `P${row}`);
    addSkill(skills, combineSkillName(left, cell(rows, `C${row}`)), numberCell(rows, `L${row}`));
    addSkill(skills, combineSkillName(right, cell(rows, `Q${row}`)), numberCell(rows, `Y${row}`));
  }
  return finishCharacter("coc7_auto_v3", name, attributes, skills, {
    hp: numberCell(rows, "V11"), mp: numberCell(rows, "V12"), san: numberCell(rows, "V13"), luck: numberCell(rows, "Q14"),
  });
}

function parseIcehand(rows: string[][]): CocSheetCharacter | undefined {
  if (!cell(rows, "B4").includes("調查員姓名") || cell(rows, "B17") !== "屬性"
    || cell(rows, "K17") !== "最終值" || cell(rows, "R88") !== "一般成功" || cell(rows, "AQ88") !== "一般成功") return undefined;
  const name = cell(rows, "H4").trim();
  const attributes = [
    attribute("力量", "STR", numberCell(rows, "K18")), attribute("體質", "CON", numberCell(rows, "K20")),
    attribute("敏捷", "DEX", numberCell(rows, "K22")), attribute("外貌", "APP", numberCell(rows, "K24")),
    attribute("意志", "POW", numberCell(rows, "K26")), attribute("智力", "INT", numberCell(rows, "K28")),
    attribute("體型", "SIZ", numberCell(rows, "K30")), attribute("教育", "EDU", numberCell(rows, "K32")),
    attribute("幸運", "Luck", numberCell(rows, "K34")),
  ];
  const skills: CocSheetValue[] = [];
  for (let row = 89; row <= 139; row += 1) {
    addSkill(skills, combineSkillName(cell(rows, `B${row}`), cell(rows, `D${row}`)), numberCell(rows, `R${row}`));
    const art = row >= 130 && row <= 133;
    const artName = art ? cell(rows, `AC${row}`) || cell(rows, `AA${row}`) : cell(rows, `AC${row}`);
    addSkill(skills, combineSkillName(art ? cell(rows, "AA130") : cell(rows, `AA${row}`), artName), numberCell(rows, `AQ${row}`));
  }
  return finishCharacter("coc7_icehand", name, attributes, skills, {
    hp: numberCell(rows, "Y5"), mp: numberCell(rows, "Y7"), san: numberCell(rows, "Y9"), luck: numberCell(rows, "Y11"),
  });
}

function finishCharacter(
  template: CocSheetCharacter["template"],
  name: string,
  attributes: CocSheetValue[],
  skills: CocSheetValue[],
  summary: CocSheetCharacter["summary"],
): CocSheetCharacter {
  if (!name) throw new CocSheetError("invalid-data", "角卡資料不完整或數值無效：缺少角色名稱");
  const validAttributes = attributes.filter((entry) => Number.isSafeInteger(entry.value));
  const core = validAttributes.filter((entry) => !entry.aliases.includes("Luck"));
  if (core.length !== 8 || core.every((entry) => entry.value === 0)) throw new CocSheetError("invalid-data", "角卡資料不完整或數值無效：缺少人物屬性，或仍為空白模板");
  return { template, name, values: [...validAttributes, ...skills], summary };
}

function attribute(name: string, english: string, value: number | undefined): CocSheetValue {
  return { name, aliases: [english], value: value ?? Number.NaN, kind: "attribute" };
}

function addSkill(target: CocSheetValue[], rawName: string, value: number | undefined): void {
  const name = cleanSkillName(rawName);
  if (!name || name.includes("【】") || name === "放棄的技能點" || value === undefined || !Number.isSafeInteger(value) || /^(?:其他|特殊|語言|母語|駕駛|生存|學問|科學|藝術|格鬥|射擊|藝術[／/]手藝|美術工藝)[：:]?[【\[]?[】\]]?$/u.test(name)) return;
  target.push({ name, aliases: skillAliases(name), value, kind: "skill" });
}

function combineSkillName(primary: string, secondary: string): string {
  const a = cleanSkillName(primary);
  const b = cleanSkillName(secondary);
  if (!b) return a;
  if (a === "藝術手工藝") return `藝術／手藝（${b}）`;
  if (a === "其他語言") return `語言（${b}）`;
  if (!a || /^(?:☐|［.+］|\[.+\]|社交|移動|醫療|特殊|戰鬥|槍枝|知識學問|職業興趣|調查|其他)$/u.test(a)) return b;
  if (a.includes(b)) return a;
  if (/[：:]$|【】|\(\)|（）/u.test(a) || /^(?:科學|射擊|格鬥|藝術[／/]手藝|駕駛|生存|學問|語言)/u.test(a)) {
    return `${a.replace(/[：:]$/u, "").replace(/【】|\(\)|（）/gu, "")}（${b}）`;
  }
  return b;
}

function cleanSkillName(value: string): string {
  return value.normalize("NFKC").replace(/[☐＊*Ω★☆]/gu, "").replace(/[\r\n]+/gu, "").trim();
}

function skillAliases(name: string): string[] {
  const aliases = new Set<string>();
  const inner = /[（(【]([^）)】]+)[）)】]/u.exec(name)?.[1];
  if (inner) aliases.add(inner);
  const replacements: Record<string, string[]> = {
    "偵查": ["搜查", "識破"], "識破/偵察": ["偵查", "搜查"], "領航": ["導航"],
    "心理治療/精神分析": ["心理治療", "精神分析"], "取悅/魅惑": ["取悅", "魅惑"],
    "妙手/巧手": ["妙手", "巧手"], "潛行/隱密行動": ["潛行", "隱密行動"],
  };
  for (const alias of replacements[name] ?? []) aliases.add(alias);
  return [...aliases];
}

function normalizeName(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("zh-TW").replace(/[\s＿_]+/gu, "").replace(/[·・]/gu, "");
}

function cell(rows: string[][], address: string): string {
  const match = /^([A-Z]+)(\d+)$/u.exec(address)!;
  let column = 0;
  for (const char of match[1]!) column = column * 26 + char.charCodeAt(0) - 64;
  return rows[Number(match[2]) - 1]?.[column - 1] ?? "";
}

function numberCell(rows: string[][], address: string): number | undefined {
  const raw = cell(rows, address).trim().replace(/,/gu, "");
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && Number.isSafeInteger(value) ? value : undefined;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n") { row.push(field.replace(/\r$/u, "")); rows.push(row); row = []; field = ""; }
    else field += char;
  }
  if (field || row.length) { row.push(field.replace(/\r$/u, "")); rows.push(row); }
  return rows;
}

function isAllowedGoogleHost(hostname: string): boolean {
  return hostname === "docs.google.com" || hostname.endsWith(".googleusercontent.com");
}

async function retryDelay(response: Response, attempt: number): Promise<void> {
  const retryAfter = Number(response.headers.get("retry-after"));
  const delay = Number.isFinite(retryAfter) && retryAfter >= 0
    ? retryAfter * 1_000
    : 300 * (attempt + 1) + Math.floor(Math.random() * 101);
  await new Promise((resolve) => setTimeout(resolve, Math.min(delay, 5_000)));
}
