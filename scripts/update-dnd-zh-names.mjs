import { writeFile } from "node:fs/promises";

const BASE = "https://5eclone.pingstudio.tw/";
const names = new Map();
const add = (items = []) => {
  for (const item of items) {
    const english = item?.ENG_name?.normalize("NFKC").trim();
    const traditional = item?.name?.normalize("NFKC").trim();
    if (english && traditional && english !== traditional && !names.has(english)) names.set(english, traditional);
    const shortEnglish = item?.ENG_shortName?.normalize("NFKC").trim();
    const shortTraditional = item?.shortName?.normalize("NFKC").trim();
    if (shortEnglish && shortTraditional && shortEnglish !== shortTraditional && !names.has(shortEnglish)) names.set(shortEnglish, shortTraditional);
  }
};
const get = async (path) => {
  const response = await fetch(new URL(path, BASE), { headers: { accept: "application/json", "user-agent": "dice-tower-name-index" } });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
};

const spells = await get("data/spells/spells-phb.json");
add(spells.spell);
for (const [path, property] of [["data/races.json", "race"], ["data/backgrounds.json", "background"], ["data/feats.json", "feat"]]) {
  const data = await get(path);
  add(data[property]);
}

const classIndex = await get("data/class/index.json");
for (const classKey of ["barbarian", "bard", "cleric", "druid", "fighter", "monk", "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard"]) {
  const data = await get(`data/class/${classIndex[classKey]}`);
  add(data.class);
  add(data.classFeature);
  add(data.subclassFeature);
  for (const cls of data.class ?? []) add(cls.subclasses);
}

const output = {
  source: BASE,
  purpose: "Traditional Chinese display-name aliases only; rule text comes from the CC-licensed SRD datasets.",
  generated_at: new Date().toISOString(),
  names: Object.fromEntries([...names].sort(([left], [right]) => left.localeCompare(right, "en"))),
};
await writeFile(new URL("../data/dnd_zh_names.json", import.meta.url), `${JSON.stringify(output, null, 2)}\n`, "utf8");
console.log(`names=${names.size}`);
