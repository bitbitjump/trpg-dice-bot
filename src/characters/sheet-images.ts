export type SheetImage = { id: string; url: string; cell: string; kind: "cell" | "floating" };
export function publicImageUrl(value: string | undefined): string | undefined {
  try { const url = new URL(value?.trim() ?? ""); return url.protocol === "https:" && !url.username && !url.password && url.href.length <= 4096 ? url.href : undefined; } catch { return; }
}
function decode(value: string): string {
  return value.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[0-9a-f]+);/giu, (part) => {
    const named: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&apos;": "'", "&lt;": "<", "&gt;": ">" };
    if (named[part]) return named[part]!;
    const code = part.startsWith("&#x") ? parseInt(part.slice(3, -1), 16) : Number(part.slice(2, -1));
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}
function attr(tag: string, name: string): string | undefined { const m = new RegExp(`\\b${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "iu").exec(tag); return m ? decode(m[2]!) : undefined; }
function a1(row: number, col: number): string { let text = ""; for (col++; col > 0; col = Math.floor((col - 1) / 26)) text = String.fromCharCode(65 + (col - 1) % 26) + text; return `${text}${row + 1}`; }

/** Reads inert markup/constant coordinates only; never evaluates source scripts or guesses the first image is a portrait. */
export function sheetImages(html: string): SheetImage[] {
  if (html.length > 2_000_000) return [];
  const result: SheetImage[] = [], occupied = new Map<number, number>();
  const add = (image: SheetImage) => { if (result.length < 100 && !result.some((item) => item.id === image.id)) result.push(image); };
  const table = html.match(/<table\b[^>]*>[\s\S]*?<\/table>/iu)?.[0] ?? "";
  for (const tr of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu)) {
    const row = Number(/\bid=["']\d+R(\d+)["']/u.exec(tr[1]!)?.[1]);
    if (!Number.isInteger(row) || row < 0 || row > 10_000) continue;
    let col = 0;
    for (const td of tr[1]!.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/giu)) {
      while ((occupied.get(col) ?? -1) >= row) col++;
      const width = Math.min(256, Math.max(1, Number(attr(td[1]!, "colspan") ?? 1)));
      const height = Math.min(1000, Math.max(1, Number(attr(td[1]!, "rowspan") ?? 1)));
      if (!Number.isInteger(width) || !Number.isInteger(height) || col > 1024) break;
      let imageNumber = 0;
      for (const image of td[2]!.matchAll(/<img\b[^>]*>/giu)) {
        const url = publicImageUrl(attr(image[0], "src"));
        if (url) add({ id: `cell:${a1(row, col)}:${imageNumber++}`, url, cell: a1(row, col), kind: "cell" });
      }
      if (height > 1) for (let c = col; c < col + width; c++) occupied.set(c, row + height - 1);
      col += width;
    }
  }
  const positions = new Map<string, { row: number; col: number }>();
  for (const m of html.matchAll(/\bposObj\(['"]\d+['"],\s*['"](embed_\d+)['"],\s*(\d+),\s*(\d+),\s*\d+,\s*\d+\)/gu)) positions.set(m[1]!, { row: Number(m[2]), col: Number(m[3]) });
  for (const div of html.matchAll(/<div\b[^>]*\bid=['"](embed_\d+)['"][^>]*>([\s\S]*?)<\/div>/giu)) {
    const position = positions.get(div[1]!);
    const image = div[2]!.match(/<img\b[^>]*>/iu)?.[0];
    const url = image && publicImageUrl(attr(image, "src"));
    if (url && position && position.row < 10_000 && position.col < 1024) add({ id: `floating:${div[1]}`, url, cell: a1(position.row, position.col), kind: "floating" });
  }
  return result;
}
