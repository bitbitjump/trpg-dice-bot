import { CocSheetClient, parseCsv, parseSheetDirectory, parseSpreadsheetId } from "../coc/sheet-client.ts";
import type { SheetImage } from "../characters/sheet-images.ts";

export type DndSheetField = {
  name: string;
  value: string;
  kind: "ability" | "save" | "skill" | "feature" | "proficiency";
};

export type DndSheetCharacter = {
  template: "adventurers_guild_v2";
  name: string;
  images?: SheetImage[];
  level: number;
  species?: string;
  background?: string;
  classes: Array<{ name: string; level: number; subclass?: string }>;
  fields: DndSheetField[];
  summary: { hp?: number; defense?: number; initiative?: number; proficiency?: number };
};

export type DndSheetBinding = {
  discordUserId?: string;
  spreadsheetId: string;
  sourceUrl: string;
  syncedAt: string;
  worksheetId?: string;
  character: DndSheetCharacter;
  selections?: { spells?: string[]; feats?: string[]; skills?: string[]; features?: string[]; subclasses?: string[] };
  accessRevokedAt?: string;
};

export class DndSheetError extends Error {
  readonly code: "invalid-url" | "permission" | "unsupported" | "invalid-data" | "temporary";
  constructor(code: DndSheetError["code"], message: string) { super(message); this.code = code; this.name = "DndSheetError"; }
}

type FetchLike = typeof fetch;

export class DndSheetClient {
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: FetchLike;
  constructor(timeoutMs = 10_000, maxRetries = 2, fetchImpl: FetchLike = fetch) { this.timeoutMs = timeoutMs; this.maxRetries = maxRetries; this.fetchImpl = fetchImpl; }

  async load(sourceUrl: string): Promise<DndSheetBinding> {
    let spreadsheetId: string;
    try { spreadsheetId = parseSpreadsheetId(sourceUrl); }
    catch { throw new DndSheetError("invalid-url", "無效的 Google 試算表連結"); }
    const directory = await this.fetchText(new URL(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/htmlview`), true);
    if (directory.kind === "permission") throw new DndSheetError("permission", "無法讀取此角卡，請開啟「知道連結的任何人」檢視權限。");
    if (directory.kind !== "ok") throw new DndSheetError("unsupported", "尚未支援此 D&D 角卡格式，或連結不存在");
    const sheets = parseSheetDirectory(directory.text);
    let sawReadable = false;
    let sawPermission = false;
    // 僅綁定玩家的正式角色卡；不能把模板內建的範例角色誤認成玩家資料。
    for (const sheetName of ["角色卡"]) {
      const gid = sheets.get(sheetName);
      if (gid === undefined) continue;
      const url = new URL(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/export`);
      url.searchParams.set("format", "csv");
      url.searchParams.set("gid", gid);
      const result = await this.fetchText(url);
      if (result.kind === "permission") { sawPermission = true; continue; }
      if (result.kind !== "ok") continue;
      sawReadable = true;
      const character = parseAdventurersGuild(parseCsv(result.text));
      if (!character) continue;
      try { character.images = await this.readImages(spreadsheetId, gid); } catch { /* Portraits are optional; keep valid stats readable. */ }
      return { spreadsheetId, sourceUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`, syncedAt: new Date().toISOString(), worksheetId: gid, character };
    }
    if (!sawReadable && sawPermission) throw new DndSheetError("permission", "無法讀取此角卡，請開啟「知道連結的任何人」檢視權限。");
    if (sawReadable) throw new DndSheetError("invalid-data", "角卡資料不完整、仍是空白模板，或格式版本不相容");
    throw new DndSheetError("unsupported", "找不到支援的「角色卡」工作表");
  }

  async readImages(spreadsheetId: string, gid: string): Promise<SheetImage[]> { return new CocSheetClient(this.timeoutMs, this.maxRetries, this.fetchImpl).readImages(spreadsheetId, gid); }

  private async fetchText(url: URL, allowHtml = false): Promise<{ kind: "ok"; text: string } | { kind: "permission" | "missing" }> {
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(this.timeoutMs), headers: { "User-Agent": "dice-tower-dnd-sheet-reader/1.0" } });
      } catch {
        if (attempt < this.maxRetries) continue;
        throw new DndSheetError("temporary", "Google 試算表暫時無法讀取，請稍後重試");
      }
      const host = new URL(response.url || url).hostname;
      if (host === "accounts.google.com" || response.status === 401 || response.status === 403) return { kind: "permission" };
      if (host !== "docs.google.com" && !host.endsWith(".googleusercontent.com")) throw new DndSheetError("temporary", "Google 試算表回應了不安全的重新導向");
      if (response.status === 400 || response.status === 404) return { kind: "missing" };
      if ((response.status === 429 || response.status >= 500) && attempt < this.maxRetries) continue;
      if (!response.ok) throw new DndSheetError("temporary", "Google 試算表暫時無法讀取，請稍後重試");
      if (Number(response.headers.get("content-length") ?? 0) > 2_000_000) throw new DndSheetError("invalid-data", "角卡資料超過 2 MB 安全上限");
      const text = await response.text();
      if (text.length > 2_000_000) throw new DndSheetError("invalid-data", "角卡資料超過 2 MB 安全上限");
      if (!allowHtml && /<html|<!doctype/iu.test(text)) return { kind: "permission" };
      return { kind: "ok", text };
    }
    throw new DndSheetError("temporary", "Google 試算表暫時無法讀取，請稍後重試");
  }
}

export function parseAdventurersGuild(rows: string[][]): DndSheetCharacter | undefined {
  if (cell(rows, "B3") !== "角色名稱" || cell(rows, "T3") !== "等級" || cell(rows, "W3") !== "種族" || cell(rows, "B10") !== "力量") return undefined;
  const name = cell(rows, "B2").trim();
  const level = integer(cell(rows, "S2"));
  if (!name || !level || level < 1 || level > 20) throw new DndSheetError("invalid-data", "角卡缺少角色名稱或有效等級（1–20）");
  const classes: DndSheetCharacter["classes"] = [];
  for (let row = 11; row <= 14; row += 1) {
    const className = cleanChoice(cell(rows, `AC${row}`));
    const classLevel = integer(cell(rows, `AK${row}`));
    if (className && classLevel && classLevel > 0) classes.push({ name: className, level: classLevel, subclass: cleanChoice(cell(rows, `AH${row}`)) || undefined });
  }
  if (!classes.length) throw new DndSheetError("invalid-data", "角卡沒有可辨識的職業與職業等級");
  const fields: DndSheetField[] = [];
  for (let row = 10; row <= 15; row += 1) {
    const ability = cell(rows, `B${row}`).trim();
    const score = cleanNumber(cell(rows, `F${row}`));
    const modifier = cleanNumber(cell(rows, `L${row}`));
    const save = cleanNumber(cell(rows, `X${row}`));
    if (ability && score !== undefined) fields.push({ name: ability, value: `${score}（${signed(modifier ?? Math.floor((score - 10) / 2))}）`, kind: "ability" });
    if (ability && save !== undefined) fields.push({ name: `${ability}豁免`, value: signed(save), kind: "save" });
  }
  for (let row = 22; row <= 39; row += 1) {
    const skill = cell(rows, `E${row}`).replace(/[()（）][^()（）]+[)）]$/u, "").trim();
    const value = cleanNumber(cell(rows, `B${row}`));
    if (skill && value !== undefined) fields.push({ name: skill, value: signed(value), kind: "skill" });
  }
  for (const column of ["Y", "AV"] as const) for (let row = 51; row <= 70; row += 1) {
    const value = cleanChoice(cell(rows, `${column}${row}`));
    if (value && !fields.some((entry) => entry.kind === "feature" && entry.name === value)) fields.push({ name: value, value: column === "Y" ? "種族／背景／專長" : "職業", kind: "feature" });
  }
  for (let row = 50; row <= 64; row += 1) {
    const value = cell(rows, `B${row}`).replace(/[\r\n]+/gu, " ").trim();
    if (value) fields.push({ name: value.split(/[：:]/u)[0]!.trim(), value, kind: "proficiency" });
  }
  return {
    template: "adventurers_guild_v2", name, level,
    species: cleanChoice(cell(rows, "W2")) || undefined,
    background: cleanChoice(cell(rows, "BA4")) || undefined,
    classes, fields,
    summary: {
      hp: cleanNumber(cell(rows, "Y22")), defense: cleanNumber(cell(rows, "AO22")),
      initiative: cleanNumber(cell(rows, "AZ27")), proficiency: cleanNumber(cell(rows, "B45")),
    },
  };
}

function cell(rows: string[][], address: string): string {
  const match = /^([A-Z]+)(\d+)$/u.exec(address)!;
  let column = 0;
  for (const char of match[1]!) column = column * 26 + char.charCodeAt(0) - 64;
  return rows[Number(match[2]) - 1]?.[column - 1] ?? "";
}
function integer(value: string): number | undefined { const number = Number(value.trim()); return Number.isSafeInteger(number) ? number : undefined; }
function cleanNumber(value: string): number | undefined { const match = /[+-]?\d+/u.exec(value.replace(/,/gu, "")); return match ? integer(match[0]) : undefined; }
function cleanChoice(value: string): string { return value.normalize("NFKC").replace(/[\r\n]+/gu, " ").trim(); }
function signed(value: number): string { return value > 0 ? `+${value}` : String(value); }
