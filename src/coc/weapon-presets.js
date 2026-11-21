export const WEAPON_TYPES = {
  melee: "近戰",
  firearm: "槍械",
  missile: "弓弩／遠程投射",
  thrown: "投擲",
  magic: "法術／特殊（近戰流程）",
};

/** @typedef {{ id: string, name: string, type: keyof typeof WEAPON_TYPES, skill: string, base?: number,
 * damage: string, capacity?: number, fault?: number, range?: string, uses?: string, impale?: boolean, note?: string }} WeaponPreset */

/** Parse the optional weapon columns in the shared rules CSV, without built-in statistics. */
export function parseWeaponEntry(value) {
  const id = value("weapon_id");
  const columns = ["weapon_type", "weapon_skill", "weapon_base", "weapon_damage", "weapon_capacity", "weapon_fault", "weapon_range", "weapon_uses", "weapon_impale", "weapon_note"];
  if (!id) {
    if (columns.some((column) => value(column))) throw new Error(`武器資料缺少 weapon_id：${value("key")}`);
    return undefined;
  }
  const fail = (field) => { throw new Error(`武器「${value("key")}」的 ${field} 無效`); };
  if (!/^[a-z][a-z0-9-]{0,49}$/u.test(id)) fail("weapon_id");
  const type = value("weapon_type");
  if (!Object.hasOwn(WEAPON_TYPES, type)) fail("weapon_type");
  const number = (field, min, max) => {
    const raw = value(field);
    if (!raw) return undefined;
    if (!/^\d+$/u.test(raw) || Number(raw) < min || Number(raw) > max) fail(field);
    return Number(raw);
  };
  const skill = value("weapon_skill"), damage = value("weapon_damage");
  const base = number("weapon_base", 0, 999);
  if (Boolean(skill) !== (base !== undefined)) fail("weapon_skill / weapon_base");
  if (damage && !damage.split("/").every((band) => /^(?:\d+D\d+|\d+|半DB|DB)(?:[+-](?:\d+D\d+|\d+|半DB|DB))*$/iu.test(band))) fail("weapon_damage");
  const impale = value("weapon_impale");
  if (impale && !["是", "否"].includes(impale)) fail("weapon_impale");
  if (!value("category").startsWith("武器/")) fail("category");
  if (!["custom", "arcane"].includes(id) && (!skill || !damage)) fail("weapon_skill / weapon_damage");
  return { id, name: value("key"), type, skill, base, damage,
    capacity: number("weapon_capacity", 1, 9999), fault: number("weapon_fault", 1, 100),
    range: value("weapon_range") || undefined, uses: value("weapon_uses") || undefined,
    impale: impale ? impale === "是" : undefined, note: value("weapon_note") || undefined };
}

/** @param {Iterable<{weapon?: WeaponPreset}>} entries */
export function weaponPresetsFromEntries(entries) {
  const presets = Array.from(entries).flatMap((entry) => entry.weapon ? [{ ...entry.weapon }] : []);
  const ids = new Set();
  for (const preset of presets) {
    if (ids.has(preset.id)) throw new Error(`武器範本 ID 重複：${preset.id}`);
    ids.add(preset.id);
  }
  return presets;
}

export function weaponPublicText(weapon) {
  if (!weapon) return "";
  return [
    `武器類型：${WEAPON_TYPES[weapon.type]}`,
    ...(weapon.skill ? [`使用技能：${weapon.skill}（未訓練基礎值 ${weapon.base}%）`] : []),
    ...(weapon.damage ? [`基礎傷害：${weapon.damage}`] : []),
    ...(weapon.range ? [`基本射程／接戰距離：${weapon.range}`] : []),
    ...(weapon.uses ? [`每回合使用次數：${weapon.uses}`] : []),
    ...(weapon.capacity !== undefined ? [`容量：${weapon.capacity}`] : []),
    ...(weapon.fault !== undefined ? [`故障值：${weapon.fault}`] : []),
    ...(weapon.impale !== undefined ? [`可貫穿：${weapon.impale ? "是" : "否"}`] : []),
  ].map((line) => "- " + line).join("\n");
}

export function findWeaponPreset(presets, id) {
  return presets.find((preset) => preset.id === id);
}

export function presetSkill(preset) {
  return preset?.skill ? `${preset.skill}:${preset.base}` : "";
}
