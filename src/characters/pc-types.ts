import { publicImageUrl } from "./sheet-images.ts";
export type PcSource = { system: "coc" | "dnd"; cardId: string; imageId?: string };
export type PcProfile = { alias: string; name: string; avatarUrl?: string; source?: PcSource };
export function pcAlias(raw: string): string {
  const value = raw.normalize("NFKC").trim().replace(/[ \t]+/gu, " ").toLowerCase();
  if (!/^[^@<>`\u0000-\u001f\u007f]{1,80}$/u.test(value)) throw new Error("呼叫詞請填 1～80 字，不含提及或控制字元。");
  return value;
}
export function pcProfile(value: PcProfile): PcProfile {
  const name = value.name?.trim();
  if (!name || name.length > 80 || /[\r\n\u0000-\u001f\u007f]/u.test(name)) throw new Error("角色名稱請填 1～80 字。");
  const avatarUrl = value.avatarUrl?.trim() ? publicImageUrl(value.avatarUrl) : undefined;
  if (value.avatarUrl?.trim() && !avatarUrl) throw new Error("頭像請填公開的 HTTPS 圖片網址，或使用「角卡頭像」選取。");
  const source = value.source;
  if (source && (!["coc", "dnd"].includes(source.system) || !/^[a-f0-9]{24}$/u.test(source.cardId) || source.imageId && source.imageId.length > 100)) throw new Error("角卡來源無效。");
  return { alias: pcAlias(value.alias), name, ...(avatarUrl ? { avatarUrl } : {}), ...(source ? { source: { ...source } } : {}) };
}
export function parsePcMessage(content: string): { alias: string; speech: string } | undefined {
  if (content.length > 2000) return;
  const match = /^pc[ \t]+([^\s]+)[ \t]+([\s\S]+)$/iu.exec(content);
  if (!match || !match[2]!.trim()) return;
  try { return { alias: pcAlias(match[1]!), speech: match[2]! }; } catch { return; }
}

export function defaultPcAlias(name: string, id: string): string {
  try { return pcAlias(name); } catch { return pcAlias(name.replace(/[@<>`\u0000-\u001f\u007f]/gu, "").slice(0, 70) || `角色${id.slice(0, 6)}`); }
}
/** Resolve the longest registered name; preserve the original speech, including its Unicode and line breaks. */
export function matchPcMessage(content: string, aliases: readonly string[]): { alias: string; speech: string } | undefined {
  const start = /^pc[ \t]+/iu.exec(content); if (!start) return;
  const tail = content.slice(start[0].length), known = new Set(aliases.map(pcAlias));
  const parts: string[] = []; let previous = 0, result: { alias: string; speech: string } | undefined;
  for (const token of tail.matchAll(/[^\s]+/gu)) {
    if (/[^ \t]/u.test(tail.slice(previous, token.index))) break;
    parts.push(token[0]); previous = token.index! + token[0].length;
    if (parts.join(" ").length > 160) break;
    let alias: string; try { alias = pcAlias(parts.join(" ")); } catch { continue; }
    const separator = /^[ \t]+/u.exec(tail.slice(previous));
    if (known.has(alias) && separator) { const speech = tail.slice(previous + separator[0].length); if (speech.trim()) result = { alias, speech }; }
  }
  return result;
}
