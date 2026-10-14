import { readFile } from "node:fs/promises";

export type GaslightTrait = {
  id: string;
  d6: number;
  d20: number;
  name: string;
  description: string;
  disadvantage: boolean;
  special: boolean;
};

export class GaslightTraitIndex {
  private readonly traits: GaslightTrait[];
  private readonly byId: Map<string, GaslightTrait>;

  private constructor(traits: GaslightTrait[]) {
    validateTraits(traits);
    this.traits = traits.toSorted((a, b) => a.d6 - b.d6 || a.d20 - b.d20);
    this.byId = new Map(this.traits.map((trait) => [trait.id, trait]));
  }

  static async load(path = new URL("../../data/coc_gaslight_traits.json", import.meta.url)): Promise<GaslightTraitIndex> {
    const parsed = JSON.parse(await readFile(path, "utf8")) as GaslightTrait[];
    return new GaslightTraitIndex(parsed);
  }

  static from(traits: GaslightTrait[]): GaslightTraitIndex {
    return new GaslightTraitIndex(structuredClone(traits));
  }

  get(d6: number, d20: number): GaslightTrait {
    const trait = this.byId.get(`${d6}-${d20}`);
    if (!trait) throw new Error(`煤氣燈特徵資料缺少 ${d6},${d20}`);
    return trait;
  }

  list(page = 1, pageSize = 20): { items: GaslightTrait[]; page: number; pages: number } {
    const pages = Math.ceil(this.traits.length / pageSize);
    const normalizedPage = Math.min(Math.max(1, page), pages);
    return {
      items: this.traits.slice((normalizedPage - 1) * pageSize, normalizedPage * pageSize),
      page: normalizedPage,
      pages,
    };
  }

  search(query: string): GaslightTrait[] {
    const term = normalize(query);
    if (!term) return [];
    return this.traits.filter((trait) => normalize(trait.name).includes(term));
  }

  count(): number {
    return this.traits.length;
  }
}

function validateTraits(traits: GaslightTrait[]): void {
  if (!Array.isArray(traits) || traits.length !== 120) throw new Error("煤氣燈特徵資料必須恰好有 120 格");
  const ids = new Set<string>();
  for (const trait of traits) {
    if (!Number.isSafeInteger(trait.d6) || trait.d6 < 1 || trait.d6 > 6
      || !Number.isSafeInteger(trait.d20) || trait.d20 < 1 || trait.d20 > 20) {
      throw new Error(`煤氣燈特徵格位不合法：${trait.id}`);
    }
    const expected = `${trait.d6}-${trait.d20}`;
    if (trait.id !== expected || ids.has(expected)) throw new Error(`煤氣燈特徵格位重複或 ID 錯誤：${trait.id}`);
    if (!trait.name.trim() || !trait.description.trim()) throw new Error(`煤氣燈特徵 ${trait.id} 缺少名稱或說明`);
    ids.add(expected);
  }
  for (let d6 = 1; d6 <= 6; d6 += 1) {
    for (let d20 = 1; d20 <= 20; d20 += 1) {
      if (!ids.has(`${d6}-${d20}`)) throw new Error(`煤氣燈特徵資料缺少 ${d6},${d20}`);
    }
  }
}

function normalize(value: string): string {
  return value.normalize("NFKC").trim().toLocaleLowerCase("zh-Hant").replaceAll(/\s+/gu, "");
}
