import { parseCocModifier } from "./check-rules.js";

export function parseCheckInput(input: string, explicitModifier?: string) {
  const text = input.normalize("NFKC").trim().replaceAll("−", "-");
  if (!text || /[\r\n\u2028\u2029]/u.test(text)) throw new Error("請填技能名稱或數值，例如 偵查 -50。");
  const suffix = /^(.+?)(?:\s*([+-]\d+)|\s+(\d+))$/u.exec(text);
  const inline = suffix?.[2] ?? suffix?.[3];
  if (inline !== undefined && explicitModifier?.trim()) throw new Error("加減值只需填一處：可和技能一起輸入，或填在加減值欄。");
  const target = (suffix?.[1] ?? text).trim();
  if (/[+-]\s*$/u.test(target)) throw new Error("加減值請填一個正負號及整數，例如 -20。");
  const manual = /^(\d+)\s+(.+)$/u.exec(target);
  return { target: manual?.[1] ?? target, skill: manual?.[2]?.trim(), modifier: parseCocModifier(inline ?? explicitModifier) };
}
export type CocShortcut = { kind: "check"; target: string; skill?: string; modifier: number; note?: string }
  | { kind: "sc"; san?: number; loss: string; note?: string };
export function parseCocShortcut(content: string): CocShortcut | undefined {
  if (/[\r\n\u2028\u2029]/u.test(content)) return;
  const line = content.normalize("NFKC").trim();
  if (!line || line.length > 2_000 || /[\r\n\u2028\u2029]/u.test(line)) return;
  const hash = line.indexOf("#"), head = (hash < 0 ? line : line.slice(0, hash)).trim();
  const note = hash < 0 ? undefined : line.slice(hash + 1).trim().slice(0, 100) || undefined;
  const check = /^\/?cc\s+(.+)$/iu.exec(head);
  if (check) {
    try { return { kind: "check", ...parseCheckInput(check[1]!), note }; } catch { return; }
  }
  const sc = /^sc\s+(?:(\d+)\s+)?([^\s].*\/.*)$/iu.exec(head);
  if (sc) return { kind: "sc", san: sc[1] === undefined ? undefined : Number(sc[1]), loss: sc[2]!.trim(), note };
}
