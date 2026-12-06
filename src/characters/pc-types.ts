import { publicImageUrl } from "./sheet-images.ts";
export type PcSource = { system: "coc" | "dnd"; cardId: string; imageId?: string };
export type PcProfile = { alias: string; name: string; avatarUrl?: string; source?: PcSource };
export function pcAlias(raw: string): string {
  const value = raw.normalize("NFKC").trim().toLowerCase();
  if (!/^[^\s@<>`\u0000-\u001f\u007f]{1,32}$/u.test(value)) throw new Error("呼叫詞請填 1～32 字，不含空白、提及或控制字元。");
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
