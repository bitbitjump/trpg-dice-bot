export const WEAPON_TYPES = {
  melee: "近戰",
  firearm: "槍械",
  missile: "弓弩／遠程投射",
  thrown: "投擲",
  magic: "法術／特殊（近戰流程）",
};

/** @typedef {{ id: string, name: string, type: keyof typeof WEAPON_TYPES, skill: string, base?: number,
 * damage: string, capacity?: number, fault?: number, note?: string }} WeaponPreset */

/** @type {WeaponPreset[]} */
export const WEAPON_PRESETS = [
  { id: "fist", name: "空手／拳頭", type: "melee", skill: "格鬥（鬥毆）", base: 25, damage: "1D3+DB" },
  { id: "knuckles", name: "指虎", type: "melee", skill: "格鬥（鬥毆）", base: 25, damage: "1D3+1+DB" },
  { id: "small-club", name: "小型棍棒", type: "melee", skill: "格鬥（鬥毆）", base: 25, damage: "1D6+DB" },
  { id: "large-club", name: "大型棍棒", type: "melee", skill: "格鬥（鬥毆）", base: 25, damage: "1D8+DB" },
  { id: "small-knife", name: "小型刀具", type: "melee", skill: "格鬥（鬥毆）", base: 25, damage: "1D4+DB" },
  { id: "machete", name: "大型刀具", type: "melee", skill: "格鬥（鬥毆）", base: 25, damage: "1D8+DB" },
  { id: "sword", name: "中型劍", type: "melee", skill: "格鬥（劍）", base: 20, damage: "1D6+1+DB" },
  { id: "axe", name: "斧頭／鐮刀", type: "melee", skill: "格鬥（斧）", base: 15, damage: "1D6+1+DB" },
  { id: "whip", name: "長鞭", type: "melee", skill: "格鬥（鞭）", base: 5, damage: "1D3+半DB" },
  { id: "spear", name: "近戰矛", type: "melee", skill: "格鬥（矛）", base: 20, damage: "1D8+1" },
  { id: "bow", name: "弓箭", type: "missile", skill: "射擊（弓）", base: 15, damage: "1D6+半DB", capacity: 1, fault: 97 },
  { id: "crossbow", name: "十字弩", type: "missile", skill: "射擊（弓）", base: 15, damage: "1D8+2", capacity: 1, fault: 96 },
  { id: "rock", name: "投擲石塊", type: "thrown", skill: "投擲", base: 20, damage: "1D4+半DB" },
  { id: "thrown-spear", name: "投擲矛", type: "thrown", skill: "投擲", base: 20, damage: "1D8+半DB" },
  { id: "handgun", name: "手槍｜.32 左輪", type: "firearm", skill: "射擊（手槍）", base: 20, damage: "1D8", capacity: 6, fault: 100 },
  { id: "rifle", name: "步槍｜.303 李恩菲爾德", type: "firearm", skill: "射擊（步槍／霰彈槍）", base: 25, damage: "2D6+4", capacity: 10, fault: 100 },
  { id: "shotgun", name: "霰彈槍｜12 號泵動", type: "firearm", skill: "射擊（步槍／霰彈槍）", base: 25, damage: "4D6/2D6/1D6", capacity: 5, fault: 100 },
  { id: "smg", name: "衝鋒槍｜湯普森", type: "firearm", skill: "射擊（衝鋒槍）", base: 15, damage: "1D10+2", capacity: 20, fault: 96 },
  { id: "machine-gun", name: "機槍｜M1918", type: "firearm", skill: "射擊（機槍）", base: 10, damage: "2D6+4", capacity: 20, fault: 100 },
  { id: "blast", name: "爆炸物｜手榴彈", type: "thrown", skill: "投擲", base: 20, damage: "4D10", fault: 99, note: "只登記單一目標的基礎傷害，範圍與衰減由 KP 裁定。" },
  { id: "arcane", name: "自訂法術／特殊攻擊", type: "magic", skill: "", damage: "", note: "先由 KP 確認是否適合用近戰攻防流程處理。" },
  { id: "custom", name: "完全自訂", type: "melee", skill: "", damage: "" },
];

export function findWeaponPreset(id) {
  return WEAPON_PRESETS.find((preset) => preset.id === id);
}

export function presetSkill(preset) {
  return preset?.skill ? `${preset.skill}:${preset.base}` : "";
}
