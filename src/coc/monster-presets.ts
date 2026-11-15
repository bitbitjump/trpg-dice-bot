// 使用專案 CoC 詞條的典型個體數值。特殊能力、護甲與 SAN 由 KP 裁定。
const presets = [
  { id: "deep-one", name: "深潛者", aliases: ["深潛族", "deep one"], hp: 13, dex: 50, build: 1, attacks: 1, attack: "格鬥:45:1D6+1D4" },
  { id: "ghoul", name: "食屍鬼", aliases: ["食尸鬼", "ghoul"], hp: 13, dex: 65, build: 1, attacks: 3, attack: "格鬥:40:1D6+1D4" },
  { id: "byakhee", name: "拜亞基", aliases: ["星駿", "byakhee"], hp: 14, dex: 67, build: 2, attacks: 2, attack: "格鬥:55:1D6+1D6" },
];

export function findMonsterPreset(id: string | undefined) {
  return presets.find((preset) => preset.id === id);
}

export function searchMonsterPresets(query = "") {
  const terms = query.normalize("NFKC").toLowerCase().trim().split(/\s+/u);
  return presets.filter((preset) => {
    const searchable = [preset.name, ...preset.aliases].join(" ");
    return terms.every((term) => searchable.includes(term));
  });
}
