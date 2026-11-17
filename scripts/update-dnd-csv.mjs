import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const BASE = "https://5eclone.pingstudio.tw/";
const HEADERS = ["key", "aliases", "category", "kind", "public_text", "dm_quick_reference", "related", "source_basis", "source_locator", "notes"];
const CLASS_KEYS = ["barbarian", "bard", "cleric", "druid", "fighter", "monk", "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard"];
const CLASS_ZH = new Map();
const GENERATOR_SOURCE = "5eclone 繁中資料（D&D 5e 2014）";
const SCHOOL = { A: "防護", C: "咒法", D: "預言", E: "惑控", V: "塑能", I: "幻術", N: "死靈", T: "變化" };
const PROPER_SRD_NAMES = {
  "Bigby's Hand": "Arcane Hand", "Drawmij's Instant Summons": "Instant Summons", "Evard's Black Tentacles": "Black Tentacles",
  "Leomund's Secret Chest": "Secret Chest", "Leomund's Tiny Hut": "Tiny Hut", "Melf's Acid Arrow": "Acid Arrow",
  "Mordenkainen's Faithful Hound": "Faithful Hound", "Mordenkainen's Magnificent Mansion": "Magnificent Mansion",
  "Mordenkainen's Private Sanctum": "Private Sanctum", "Mordenkainen's Sword": "Arcane Sword", "Nystul's Magic Aura": "Arcanist's Magic Aura",
  "Otiluke's Freezing Sphere": "Freezing Sphere", "Otiluke's Resilient Sphere": "Resilient Sphere", "Otto's Irresistible Dance": "Irresistible Dance",
  "Rary's Telepathic Bond": "Telepathic Bond", "Tasha's Hideous Laughter": "Hideous Laughter", "Tenser's Floating Disk": "Floating Disk",
};
const RELATED_SUPPLEMENTS = [
  { file: "rules", key: "混合祖源", aliases: ["Mixed Ancestry"], category: "角色建立/種族", kind: "detail", text: "混合祖源角色可以在敘事上承襲多個族群；實際遊戲數值仍應選定一套種族／物種規則，其他外觀、文化與家世由玩家和 DM 協調，避免同時疊加多套種族能力。", source: "角色建立通用指引", locator: "Character Origins" },
  { file: "worlds", key: "威爾德蒙特", aliases: ["Wildemount"], category: "世界觀/艾克桑德利亞", kind: "lore", text: "威爾德蒙特是艾克桑德利亞的主要大陸之一，包含達倫帝國、克林王朝、荒洲與梅納傑海岸等區域；相關角色背景與組織以《Explorer's Guide to Wildemount》為主要來源。", source: "EGtW", locator: "Wildemount Gazetteer" },
  { file: "worlds", key: "拉文洛夫", aliases: ["Ravenloft", "Domains of Dread"], category: "世界觀/恐懼領域", kind: "lore", text: "拉文洛夫由迷霧隔開的多個恐懼領域組成，每個領域常受一名黑暗領主及其詛咒支配；角色背景與黑暗饋贈應依採用的領域和版本確認。", source: "VRGtR", locator: "Domains of Ravenloft" },
  { file: "worlds", key: "上古元素之眼教團", aliases: ["Cult of the Elder Elemental Eye", "Elder Elemental Eye"], category: "世界觀/組織", kind: "lore", text: "上古元素之眼教團以元素崇拜為外衣，往往分成空氣、大地、火焰與水四個教派；其實際信仰、領袖與陰謀依冒險模組設定。", source: "PotA", locator: "Elemental Cults" },
  { file: "worlds", key: "冒險公司", aliases: ["Acquisitions Incorporated", "Acq Inc"], category: "世界觀/組織", kind: "lore", text: "冒險公司是一個把冒險工作企業化的組織與戰役框架，成員可擔任不同公司職位並建立分部；專屬背景和職位能力依《Acquisitions Incorporated》使用。", source: "AI", locator: "Acquisitions Incorporated" },
  { file: "worlds", key: "異度風景", aliases: ["Planescape"], category: "世界觀/多元宇宙", kind: "lore", text: "異度風景是以印記城、外層位面與位面旅行為核心的設定；角色的派系、哲學與傳送門經歷通常比單一國籍更重要。", source: "SatO / Planescape", locator: "Sigil and the Outlands" },
  { file: "worlds", key: "巫光嘉年華", aliases: ["Witchlight Carnival"], category: "世界觀/妖精荒野", kind: "lore", text: "巫光嘉年華是一座穿梭世界的魔法嘉年華，也是前往妖精荒野的冒險入口；員工背景與嘉年華關係依《The Wild Beyond the Witchlight》使用。", source: "WBtW", locator: "Witchlight Carnival" },
  { file: "worlds", key: "達倫帝國", aliases: ["Dwendalian Empire"], category: "世界觀/艾克桑德利亞", kind: "lore", text: "達倫帝國是威爾德蒙特西部的強權，具有嚴密官僚、軍事與情報體系，並與克林王朝長期對立。", source: "EGtW", locator: "Dwendalian Empire" },
  { file: "worlds", key: "Revelry", aliases: ["狂歡海盜", "海盜聯盟"], category: "世界觀/艾克桑德利亞/組織", kind: "lore", text: "Revelry 是活動於梅納傑海岸一帶的海盜聯盟；角色若採用狂歡海盜背景，應與 DM 確認其船隊、名聲與陣營關係。", source: "EGtW", locator: "The Revelry" },
  { file: "worlds", key: "犯罪組織", aliases: ["Criminal Syndicate"], category: "世界觀/組織", kind: "lore", text: "犯罪組織是從地方幫派到跨國祕密網路的統稱。角色背景提供的聯絡人或地位只在該組織與戰役範圍內有效，具體資源由 DM 裁定。", source: "背景通用指引", locator: "Organizations" },
  { file: "worlds", key: "克林王朝", aliases: ["Kryn Dynasty"], category: "世界觀/艾克桑德利亞", kind: "lore", text: "克林王朝以威爾德蒙特東部的佐哈斯為中心，社會與盧克森信仰、輪迴觀念及地底族群歷史密切相關。", source: "EGtW", locator: "Kryn Dynasty" },
  { file: "worlds", key: "提亞瑪特", aliases: ["Tiamat"], category: "世界觀/神祇與強大存在", kind: "lore", text: "提亞瑪特是五首的邪惡彩色龍神祇，常與野心、貪婪及彩色龍的支配權相連；不同世界對其神格、囚禁地與教團描述可能不同。", source: "D&D 多元宇宙設定", locator: "Tiamat" },
  { file: "worlds", key: "龍之教團", aliases: ["Cult of the Dragon"], category: "世界觀/被遺忘國度/組織", kind: "lore", text: "龍之教團是被遺忘國度中的祕密組織，歷史上曾侍奉不死龍，部分派系則企圖迎回提亞瑪特；採用哪個時期由戰役決定。", source: "HotDQ / RoT", locator: "Cult of the Dragon" },
  { file: "worlds", key: "斯翠海文", aliases: ["Strixhaven"], category: "世界觀/阿卡維歐斯", kind: "lore", text: "斯翠海文是阿卡維歐斯上的魔法大學，由 Lorehold、Prismari、Quandrix、Silverquill 與 Witherbloom 五所學院構成。", source: "SCC", locator: "Strixhaven University" },
  { file: "classes", key: "荒野形態", aliases: ["Wild Shape"], category: "職業能力/2014/德魯伊", kind: "feature", text: "荒野形態是德魯伊以職業資源變形成野獸的能力。可用次數、可選生物挑戰等級、移動方式與持續時間會隨德魯伊等級和分支變化，使用時應查採用版次的德魯伊職業表。", source: "PHB14 / SRD5.1", locator: "Druid: Wild Shape", related: ["德魯伊", "變形"] },
  { file: "rules", key: "環境危害", aliases: ["Environmental Hazards"], category: "冒險/環境", kind: "rule", text: "環境危害包含極端溫度、窒息、墜落、尖銳地形與其他場景威脅。傷害、豁免與發生頻率依危害條目或冒險模組處理，不能一概套用同一數值。", source: "DMG14 / SRD5.1", locator: "The Environment" },
  { file: "rules", key: "裝備損壞", aliases: ["Object Damage", "Damaging Objects"], category: "物件與裝備", kind: "rule", text: "一般攻擊是否能損壞物件取決於材質、尺寸、護甲等級、生命值與傷害類型；角色裝備不會因普通命中自動損壞，只有規則或 DM 明確指定時才處理。", source: "DMG14 / SRD5.1", locator: "Objects" },
  { file: "worlds", key: "無底深淵", aliases: ["Abyss", "The Abyss"], category: "世界觀/位面/外層位面", kind: "lore", text: "無底深淵是與混亂邪惡高度關聯、由無數危險層域構成的外層位面，也是許多惡魔與惡魔領主的居所。", source: "DMG14", locator: "The Abyss" },
  { file: "tools", key: "弩矢盒", aliases: ["Crossbow Bolt Case", "Bolt Case"], category: "裝備/冒險裝備", kind: "equipment", text: "弩矢盒用來攜帶與保護弩矢；2014 基本裝備表的標準弩矢盒可裝 20 支弩矢。", source: "PHB14 / SRD5.1", locator: "Adventuring Gear" },
];
const sourceDirectory = process.argv[2] ? resolve(process.argv[2]) : undefined;
const masterCsv = process.argv[3] ? resolve(process.argv[3]) : undefined;

const get = async (path) => {
  if (sourceDirectory) {
    const filename = path === "data/class/index.json" ? "class-index.json" : path.split("/").at(-1);
    return JSON.parse(await readFile(new URL(`file:///${sourceDirectory.replaceAll("\\", "/")}/${filename}`), "utf8"));
  }
  const response = await fetch(new URL(path, BASE), { headers: { accept: "application/json", "user-agent": "dice-tower-dnd-csv-import" } });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
};

const [spellsData, racesData, backgroundsData, featsData, classIndex] = await Promise.all([
  get("data/spells/spells-phb.json"), get("data/races.json"), get("data/backgrounds.json"), get("data/feats.json"), get("data/class/index.json"),
]);
const classData = await Promise.all(CLASS_KEYS.map((key) => get(`data/class/${classIndex[key]}`)));

for (const data of classData) for (const item of data.class ?? []) {
  if (item.ENG_name && item.name) CLASS_ZH.set(item.ENG_name, item.name);
}

const master = masterCsv ? routeMaster(parseCsv(await readFile(masterCsv, "utf8"))) : { rules: [], species: [], classes: [], tools: [], worlds: [] };
const masterContentFingerprints = new Set(Object.values(master).flat().map(contentFingerprint));
const keepExisting = (item) => !isPriorGenerated(item) && !masterContentFingerprints.has(contentFingerprint(item));
let rules = mergeRows([
  ...master.rules,
  ...(await readRows("dnd_規則詞條.csv")).filter(keepExisting),
  ...(await readRows("dnd_法術.csv")).filter(keepExisting),
  ...(await readRows("dnd_背景.csv")).filter(keepExisting),
  ...(await readRows("dnd_專長.csv")).filter(keepExisting),
].map(normalize2024));
let species = mergeRows([...master.species, ...(await readRows("dnd_生物.csv")).filter(keepExisting)].map(normalize2024));
let classes = mergeRows([
  ...master.classes,
  ...(await readRows("dnd_職業.csv")).filter(keepExisting),
  ...(await readRows("dnd_職業進程.csv")).filter(keepExisting),
].map(normalize2024));
let tools = mergeRows([...master.tools, ...(await readRows("dnd_工具.csv")).filter(keepExisting)]);
let worlds = mergeRows([...master.worlds, ...(await readRows("dnd_世界觀.csv")).filter(keepExisting)]);

for (const item of rules) {
  if (item.key === "D&D 5e") item.public_text = "本資料庫同時收錄 2014 與 2024 的第五版規則。未特別指定時以 2014 舊版（SRD 5.1）為準；2024 新版會在名稱與分類明確標示。";
  if (item.key === "規則版本") item.public_text = "2014 舊版對應 SRD 5.1，是骰塔的預設 D&D 5e 版本。2024 新版對應 SRD 5.2.1；兩版並存，但角色、升級與規則查詢不會混用。";
}

rules = mergeRows([...rules, ...spellsData.spell.filter(isTranslated).map(spellRow), ...backgroundsData.background.filter(isTranslated).map(backgroundRow), ...featsData.feat.filter(isTranslated).map(featRow)]);
species = mergeRows([...species, ...raceRows(racesData.race)]);
classes = mergeRows([...classes, ...classRows(classData)]);
for (const item of RELATED_SUPPLEMENTS) {
  const target = item.file === "worlds" ? worlds : item.file === "tools" ? tools : item.file === "classes" ? classes : rules;
  const aliases = item.aliases ?? [];
  target.push({
    key: item.key, aliases: aliases.join(";"), category: item.category, kind: item.kind,
    public_text: item.text, dm_quick_reference: "", related: (item.related ?? []).join(";"),
    source_basis: item.source, source_locator: item.locator, notes: "",
  });
}
rules = mergeRows(rules);
classes = mergeRows(classes);
tools = mergeRows(tools);
worlds = mergeRows(worlds);

const outputs = new Map([
  ["dnd_規則詞條.csv", rules], ["dnd_生物.csv", species], ["dnd_職業.csv", classes], ["dnd_工具.csv", tools], ["dnd_世界觀.csv", worlds],
]);
dedupeAll(outputs);
for (const [name, rows] of outputs) {
  rows.sort((a, b) => a.category.localeCompare(b.category, "zh-Hant") || a.key.localeCompare(b.key, "zh-Hant"));
  await writeFile(new URL(`../data/${name}`, import.meta.url), serialize(rows), "utf8");
  console.log(`${name}: ${rows.length}`);
}

function spellRow(item) {
  const level = item.level === 0 ? "戲法" : `${item.level}環`;
  const school = SCHOOL[item.school] ?? item.school ?? "未分類";
  const english = item.ENG_name.trim();
  const aliases = [english, PROPER_SRD_NAMES[english]].filter(Boolean);
  const classes = (item.classes?.fromClassList ?? []).filter((entry) => CLASS_ZH.has(entry.name)).map((entry) => CLASS_ZH.get(entry.name));
  const lines = [
    `${level} ${school}系法術（2014）${item.meta?.ritual ? "｜儀式" : ""}`,
    `英文：${english}`,
    `施法時間：${formatTime(item.time)}`,
    `射程：${formatRange(item.range)}`,
    `構材：${formatComponents(item.components)}`,
    `持續時間：${formatDuration(item.duration)}`,
    "", "效果：", render(item.entries),
  ];
  if (item.entriesHigherLevel) lines.push("", "升環施法：", render(item.entriesHigherLevel));
  if (classes.length) lines.push("", `職業：${[...new Set(classes)].join("、")}`);
  lines.push("", `來源：${item.source}${item.page ? ` p.${item.page}` : ""}｜${GENERATOR_SOURCE}`);
  return row(item.name, aliases, `法術/2014/${level}/${school}`, "spell", lines.join("\n"), classes, `data/spells/spells-phb.json｜${item.source}${item.page ? ` p.${item.page}` : ""}`);
}

function backgroundRow(item) {
  const text = [`背景（2014）`, item.ENG_name ? `英文：${item.ENG_name}` : "", "", render(item.entries), "", sourceLine(item)].filter(Boolean).join("\n");
  return row(item.name, [item.ENG_name].filter(Boolean), `背景/2014/${item.source ?? "其他"}`, "background", text, [], locator("data/backgrounds.json", item));
}

function featRow(item) {
  const text = [`專長（2014）`, item.ENG_name ? `英文：${item.ENG_name}` : "", item.prerequisite ? `先決條件：${render(item.prerequisite)}` : "", "", render(item.entries), "", sourceLine(item)].filter(Boolean).join("\n");
  return row(item.name, [item.ENG_name].filter(Boolean), `專長/2014/${item.source ?? "其他"}`, "feat", text, [], locator("data/feats.json", item));
}

function raceRows(items) {
  const rows = [];
  const selected = bestBy(items.filter(isTranslated), (item) => normalize(item.ENG_name));
  for (const item of selected) {
    const baseEnglish = item.ENG_name;
    const baseText = ["玩家種族（2014）", `英文：${baseEnglish}`, raceFacts(item), "", render(item.entries), "", sourceLine(item)].filter(Boolean).join("\n");
    rows.push(row(item.name, [baseEnglish].filter(Boolean), `生物/玩家種族/2014/${item.source ?? "其他"}`, "species", baseText, [], locator("data/races.json", item)));
    const subraces = bestBy((item.subraces ?? []).filter(isTranslated), (sub) => normalize(`${sub.ENG_name} ${baseEnglish}`));
    for (const sub of subraces) {
      if (!isTranslated(sub)) continue;
      const key = `${sub.name}${item.name}`;
      const english = `${sub.ENG_name} ${baseEnglish}`;
      const text = [`${item.name}亞種（2014）`, `英文：${english}`, raceFacts(sub), "", render(sub.entries), "", sourceLine({ ...sub, source: sub.source ?? item.source, page: sub.page ?? item.page })].filter(Boolean).join("\n");
      rows.push(row(key, [english], `生物/玩家種族/2014/${item.name}`, "species", text, [item.name], locator("data/races.json", { ...sub, source: sub.source ?? item.source, page: sub.page ?? item.page })));
    }
  }
  return rows;
}

function bestBy(items, identity) {
  const selected = new Map();
  for (const item of items) {
    const key = identity(item);
    const current = selected.get(key);
    if (!current || raceScore(item) > raceScore(current)) selected.set(key, item);
  }
  return [...selected.values()];
}

function raceScore(item) {
  return (item.srd ? 10_000 : 0) + (item.source === "PHB" ? 5_000 : 0) + (!String(item.source ?? "").startsWith("UA") ? 1_000 : 0) + JSON.stringify(item.entries ?? []).length;
}

function classRows(allData) {
  const rows = [];
  for (const data of allData) {
    const cls = (data.class ?? []).find((item) => item.source === "PHB" && CLASS_KEYS.includes(String(item.ENG_name).toLowerCase().replaceAll(" ", "-"))) ?? (data.class ?? []).find((item) => item.source === "PHB");
    if (!cls || !isTranslated(cls)) continue;
    const coreFeatures = (data.classFeature ?? []).filter((item) => item.className === cls.ENG_name && item.source === "PHB" && isTranslated(item));
    const classText = ["核心職業（2014）", `英文：${cls.ENG_name}`, `生命骰：d${cls.hd?.faces ?? "—"}`, proficiencyText(cls), equipmentText(cls), "", "職業能力：", ...coreFeatures.map(featureBlock), "", sourceLine(cls)].filter(Boolean).join("\n");
    rows.push(row(cls.name, [cls.ENG_name], "職業/2014/核心職業", "class", classText, [], locator(`data/class/${classIndex[CLASS_KEYS.find((key) => cls.ENG_name.toLowerCase().replaceAll(" ", "-") === key) ?? ""] ?? ""}`, cls)));
    for (const feature of coreFeatures) {
      rows.push(row(`${cls.name}：${feature.name}`, [`${cls.ENG_name} ${feature.ENG_name ?? feature.name}`, feature.ENG_name].filter(Boolean), `職業能力/2014/${cls.name}/${feature.level ?? "未分級"}級`, "feature", featureBlock(feature), [cls.name], locator("data/class", feature)));
    }
    for (const subclass of (cls.subclasses ?? []).filter(isTranslated)) {
      const features = (data.subclassFeature ?? []).filter((feature) => feature.className === cls.ENG_name && feature.subclassShortName === subclass.ENG_shortName && feature.subclassSource === subclass.source && isTranslated(feature));
      if (!features.length) continue;
      const text = [`${cls.name}職業分支（2014）`, `英文：${subclass.ENG_name}`, "", ...features.map(featureBlock), "", sourceLine(subclass)].filter(Boolean).join("\n");
      rows.push(row(subclass.name, [subclass.ENG_name, subclass.ENG_shortName].filter(Boolean), `職業/2014/職業分支/${cls.name}`, "subclass", text, [cls.name], locator("data/class", subclass)));
      for (const feature of features) {
        rows.push(row(`${subclass.name}：${feature.name}`, [`${subclass.ENG_name} ${feature.ENG_name ?? feature.name}`, feature.ENG_name].filter(Boolean), `職業能力/2014/${cls.name}/${subclass.name}/${feature.level ?? "未分級"}級`, "feature", featureBlock(feature), [cls.name, subclass.name], locator("data/class", feature)));
      }
    }
  }
  return rows;
}

function normalize2024(value) {
  const row = { ...value };
  if (!/SRD 5\.2\.1/u.test(row.source_basis)) return row;
  const typed = new Set(["spell", "feat", "class", "subclass", "species", "background", "feature", "progression"]);
  if (!typed.has(row.kind)) return row;
  const collisionSuffix = /（(?:Spell|Feat|Class|Subclass|Species|Background|Feature|Progression)(?: \d+)?）/giu;
  const baseKey = row.key.replaceAll("（2024）", "").replace(collisionSuffix, "");
  row.key = `${baseKey}（2024）`;
  const aliases = split(row.aliases).map((alias) => {
    const clean = alias.replace(/(?:\s+2024)+$/u, "");
    return /新版/u.test(clean) ? clean : `${clean} 2024`;
  });
  if (row.kind === "progression") aliases.push(baseKey);
  row.aliases = [...new Set(aliases)].join(";");
  if (row.kind === "spell") row.category = addEdition(row.category, "法術");
  else if (row.kind === "feat") row.category = addEdition(row.category, "專長");
  else if (row.kind === "species") row.category = "生物/玩家種族/2024";
  else if (row.kind === "background") row.category = "背景/2024";
  else if (row.kind === "class") row.category = "職業/2024/核心職業";
  else if (row.kind === "subclass") row.category = addEdition(row.category, "職業");
  else row.category = `職業/2024/${row.kind === "progression" ? "進程" : "能力"}`;
  return row;
}

function addEdition(category, root) {
  const parts = category.split("/").filter(Boolean);
  if (parts[0] === root) parts.shift();
  const rest = parts.filter((part) => part !== "2024");
  return [root, "2024", ...rest].join("/");
}

function row(key, aliases, category, kind, publicText, related, sourceLocator) {
  return { key, aliases: aliases.join(";"), category, kind, public_text: publicText, dm_quick_reference: "", related: related.join(";"), source_basis: GENERATOR_SOURCE, source_locator: sourceLocator, notes: "" };
}

function isTranslated(item) {
  return Boolean(item?.name && item?.ENG_name && item.name !== item.ENG_name && /\p{Script=Han}/u.test(item.name));
}

function render(value, depth = 0) {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return cleanTags(String(value));
  if (Array.isArray(value)) return value.map((item) => render(item, depth)).filter(Boolean).join("\n");
  if (value.type === "list") return (value.items ?? []).map((item) => `- ${render(item, depth + 1)}`).join("\n");
  if (value.type === "item") return `${value.name ? `${cleanTags(value.name)}：` : ""}${render(value.entry ?? value.entries, depth + 1)}`;
  if (value.type === "table") {
    const lines = [value.caption ? `【${cleanTags(value.caption)}】` : "", (value.colLabels ?? []).map(render).join("｜")];
    for (const cells of value.rows ?? []) lines.push(cells.map((cell) => render(cell, depth + 1)).join("｜"));
    return lines.filter(Boolean).join("\n");
  }
  if (value.type === "refClassFeature" || value.type === "refSubclassFeature") return "";
  const body = render(value.entries ?? value.entry ?? value.items ?? value.rows ?? value.text, depth + 1);
  return [value.name ? `【${cleanTags(value.name)}】` : "", body].filter(Boolean).join("\n");
}

function cleanTags(value) {
  return value
    .replace(/\{@(?:dice|damage|chance|hit|dc|recharge)\s+([^}|]+)(?:\|[^}]*)?\}/giu, "$1")
    .replace(/\{@(?:spell|item|condition|skill|action|sense|creature|filter|classFeature|subclassFeature|race|background|feat)\s+([^}|]+)(?:\|[^}|]*)*(?:\|([^}]+))?\}/giu, (_all, first, display) => display || first)
    .replace(/\{@(?:i|b|bold|italic|note|book|link)\s+([^}]+)\}/giu, "$1")
    .replace(/\{@[^\s}]+\s+([^}|]+)(?:\|[^}]*)?\}/gu, "$1")
    .replace(/\s+([，。；：！？])/gu, "$1").trim();
}

function featureBlock(feature) {
  return `\n${feature.level ? `${feature.level}級｜` : ""}${feature.name}${feature.ENG_name ? `（${feature.ENG_name}）` : ""}\n${render(feature.entries)}`.trim();
}

function raceFacts(item) {
  const facts = [];
  if (item.size) facts.push(`體型：${render(item.size)}`);
  if (item.speed) facts.push(`速度：${typeof item.speed === "number" ? `${item.speed}尺` : Object.entries(item.speed).map(([key, value]) => `${key} ${value}尺`).join("、")}`);
  if (item.darkvision) facts.push(`黑暗視覺：${item.darkvision}尺`);
  return facts.join("\n");
}

function proficiencyText(cls) {
  const start = cls.startingProficiencies ?? {};
  const parts = [start.armor?.length && `護甲：${start.armor.map(render).join("、")}`, start.weapons?.length && `武器：${start.weapons.map(render).join("、")}`, start.tools?.length && `工具：${start.tools.map(render).join("、")}`, start.skills?.length && `技能：${render(start.skills)}`].filter(Boolean);
  return parts.length ? `起始熟練：\n${parts.join("\n")}` : "";
}

function equipmentText(cls) {
  const items = cls.startingEquipment?.default ?? [];
  return items.length ? `起始裝備：\n${items.map((item) => `- ${render(item)}`).join("\n")}` : "";
}

function formatTime(time = []) { return time.map((item) => `${item.number ?? 1} ${({ action: "個動作", bonus: "個附贈動作", reaction: "個反應", minute: "分鐘", hour: "小時" })[item.unit] ?? item.unit}`).join("、") || "—"; }
function formatRange(range) { if (!range) return "—"; const distance = range.distance ?? {}; if (distance.type === "self") return "自身"; if (distance.type === "touch") return "觸及"; return `${distance.amount ?? ""}${distance.type === "feet" ? "尺" : distance.type ?? ""}` || range.type; }
function formatComponents(components = {}) { return [components.v && "聲音 V", components.s && "姿勢 S", components.m && `材料 M${typeof components.m === "string" ? `（${cleanTags(components.m)}）` : ""}`].filter(Boolean).join("、") || "無"; }
function formatDuration(duration = []) { return duration.map((item) => { if (item.type === "instant") return "立即"; if (item.type === "permanent") return "永久"; if (item.type === "timed") return `${item.concentration ? "專注，最長 " : ""}${item.duration?.amount ?? ""} ${({ round: "輪", minute: "分鐘", hour: "小時", day: "日" })[item.duration?.type] ?? item.duration?.type ?? ""}`; return item.type; }).join("、") || "—"; }
function sourceLine(item) { return `來源：${item.source ?? "未標示"}${item.page ? ` p.${item.page}` : ""}｜${GENERATOR_SOURCE}`; }
function locator(path, item) { return `${path}｜${item.source ?? "未標示"}${item.page ? ` p.${item.page}` : ""}`; }
function split(value = "") { return value.split(";").map((item) => item.trim()).filter(Boolean); }
function isPriorGenerated(item) { return masterCsv ? item.source_basis.includes(GENERATOR_SOURCE) : item.source_basis === GENERATOR_SOURCE; }

function contentFingerprint(item) {
  return JSON.stringify([
    item.category, item.kind, item.public_text, item.dm_quick_reference, item.related,
    item.source_basis, item.source_locator, item.notes,
  ]);
}

function routeMaster(rows) {
  const routed = { rules: [], species: [], classes: [], tools: [], worlds: [] };
  for (const source of rows) {
    const item = { ...source };
    const parts = item.category.split("/").filter(Boolean);
    const root = parts[0] ?? "規則";
    if (root === "種族" || root === "生物") {
      if (["race", "subrace", "lineage", "homebrew"].includes(item.kind) && root === "種族") {
        item.kind = "species";
        item.category = `生物/玩家種族/2014${parts.length > 1 ? `/${parts.slice(1).join("/")}` : ""}`;
      }
      routed.species.push(item);
    } else if (root === "職業") {
      if (item.kind === "class") item.category = "職業/2014/核心職業";
      else if (item.kind === "subclass") item.category = `職業/2014/職業分支/${parts[1] ?? "未分類"}`;
      else item.category = `職業能力/2014/${parts.slice(1).join("/") || "未分類"}`;
      routed.classes.push(item);
    } else if (root === "裝備" || root === "工具" || root === "物品") routed.tools.push(item);
    else if (root === "世界觀") routed.worlds.push(item);
    else {
      if (["background", "background_feature", "background_variant"].includes(item.kind)) {
        item.category = `背景/2014${parts.length > 1 ? `/${parts.slice(1).join("/")}` : ""}`;
      }
      routed.rules.push(item);
    }
  }
  return routed;
}

function mergeRows(rows) {
  const merged = [];
  const byTerm = new Map();
  for (const source of rows) {
    const item = { ...source, aliases: split(source.aliases).join(";"), related: split(source.related).join(";") };
    const terms = [item.key, ...split(item.aliases)].map(normalize).filter((term) => term.length >= 2);
    const existing = terms.map((term) => byTerm.get(term)).find(Boolean);
    if (!existing) {
      merged.push(item);
      for (const term of terms) if (!byTerm.has(term)) byTerm.set(term, item);
      continue;
    }
    const aliases = new Set([...split(existing.aliases), item.key, ...split(item.aliases)]);
    aliases.delete(existing.key);
    existing.aliases = [...aliases].join(";");
    existing.related = [...new Set([...split(existing.related), ...split(item.related)])].join(";");
    if (item.source_basis === GENERATOR_SOURCE && !normalize(existing.public_text).includes(normalize(item.public_text))) {
      existing.public_text = `${existing.public_text}\n\n【規則資料】\n${item.public_text}`;
    }
    existing.source_basis = combine(existing.source_basis, item.source_basis);
    existing.source_locator = combine(existing.source_locator, item.source_locator);
    existing.notes = combine(existing.notes, item.notes);
    for (const term of [existing.key, ...split(existing.aliases)].map(normalize)) if (!byTerm.has(term)) byTerm.set(term, existing);
  }
  return merged;
}

function combine(left = "", right = "") {
  return [...new Set([left, right].flatMap((value) => value.split("；")).map((value) => value.trim()).filter(Boolean))].join("；");
}

async function readRows(name) {
  try { return parseCsv(await readFile(new URL(`../data/${name}`, import.meta.url), "utf8")); }
  catch (error) { if (error?.code === "ENOENT") return []; throw error; }
}

function parseCsv(text) {
  const matrix = [];
  let row = [], field = "", quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) { if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1; } else if (char === '"') quoted = false; else field += char; continue; }
    if (char === '"') quoted = true; else if (char === ",") { row.push(field); field = ""; } else if (char === "\n") { row.push(field.replace(/\r$/u, "")); matrix.push(row); row = []; field = ""; } else field += char;
  }
  if (field || row.length) { row.push(field.replace(/\r$/u, "")); matrix.push(row); }
  const headers = matrix.shift()?.map((item) => item.replace(/^\uFEFF/u, "").trim()) ?? [];
  return matrix.filter((cells) => cells.some((cell) => cell.trim())).map((cells) => Object.fromEntries(HEADERS.map((header) => {
    const sourceHeader = header === "dm_quick_reference" && !headers.includes(header) ? "kp_quick_reference" : header;
    return [header, cells[headers.indexOf(sourceHeader)]?.trim() ?? ""];
  })));
}

function serialize(rows) {
  const quote = (value) => { const text = String(value ?? ""); return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };
  return `${HEADERS.join(",")}\n${rows.map((row) => HEADERS.map((header) => quote(row[header])).join(",")).join("\n")}\n`;
}

function dedupeAll(outputs) {
  const keyOwners = new Map();
  const rows = [...outputs.values()].flat();
  for (const item of rows) {
    const base = item.key.trim();
    const source = item.source_locator?.split("｜").at(-1)?.split(" ")[0] || "同名";
    let key = base;
    let count = 2;
    if (keyOwners.has(normalize(key))) key = `${base}（${source}）`;
    while (keyOwners.has(normalize(key))) key = `${base}（${source} ${count++}）`;
    item.key = key;
    keyOwners.set(normalize(key), item);
  }
  const termOwners = new Map([...keyOwners]);
  const priority = [...rows].sort((a, b) => (a.source_basis === GENERATOR_SOURCE ? 0 : /5\.2\.1/u.test(a.source_basis) ? 2 : 1) - (b.source_basis === GENERATOR_SOURCE ? 0 : /5\.2\.1/u.test(b.source_basis) ? 2 : 1));
  for (const item of priority) {
    const aliases = [];
    for (const alias of split(item.aliases)) {
      const normalized = normalize(alias);
      if (!normalized || normalized === normalize(item.key) || termOwners.has(normalized)) continue;
      termOwners.set(normalized, item);
      aliases.push(alias);
    }
    item.aliases = aliases.join(";");
  }
}

function normalize(value) { return value.normalize("NFKC").toLocaleLowerCase("zh-Hant").replace(/[\s\u3000]+/gu, ""); }
