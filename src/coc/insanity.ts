import { readFileSync } from "node:fs";
import { CryptoRandomSource, type RandomSource } from "../rng.ts";
const tables = JSON.parse(readFileSync(new URL("../../data/coc_insanity_tables.json", import.meta.url), "utf8")) as { phobia: { roll: number; text: string }[]; mania: { roll: number; text: string }[] };
for (const entries of [tables.phobia, tables.mania]) if (entries.length !== 100 || entries.some((entry, index) => entry.roll !== index + 1 || !entry.text)) throw new Error("瘋狂後續骰表不完整");
export const IMMEDIATE_SYMPTOMS = ["失憶", "假性殘疾", "暴力傾向", "偏執", "人際依賴", "昏厥", "逃避行為", "歇斯底里", "恐懼症", "躁狂症"];
export const SUMMARY_SYMPTOMS = ["失憶", "遭竊", "遍體鱗傷", "暴力傾向", "極端信念", "重要之人", "被收容", "逃避行為", "恐懼症", "躁狂症"];
const descriptions = {
  immediate: ["只記得最後的安全地点，不記得之後的經歷。", "暫時產生心理性的感官或肢體缺失感。", "可能不分敵我進行暴力攻擊，由 KP 處理行動。", "無法信任周遭的人，陷入被監視或背叛的妄想。", "將眼前的人誤認為重要之人，依背景關係行動。", "暫時昏倒。", "不顧其他事情，盡力逃離現場。", "出現大笑、哭泣、嘶吼等失控情緒。", "想像恐懼來源存在，並為避開它採取行動。", "渴望沉浸於新出現的躁狂誘因。"],
  summary: ["清醒時身在陌生地點，個人記憶逐漸恢復。", "清醒時發現遭竊；珍貴之物另依 Luck 檢定，其他貴重品由 KP 處理。", "清醒時遍體瘀傷，HP 降為發作前的一半，但這項效果不造成重傷。", "一段時間內有強烈的暴力與破壞欲，後果交由 KP 描述。", "依調查員背景，以極端方式表現自己的信念。", "不顧一切試圖接近背景中的重要之人。", "清醒時在醫療收容機構或拘留場所，原因交由 KP 描述。", "清醒時已遠離原地，具體位置交由 KP 描述。", "出現新的恐懼症，清醒後仍試圖避開恐懼源。", "發作時沉浸於新的躁狂症，具體表現由玩家與 KP 處理。"],
};
export function rollInsanity(mode: "immediate" | "summary", selected?: number, random: RandomSource = new CryptoRandomSource()) {
  const index = selected ?? random.integer(1, 10) - 1;
  if (!Number.isInteger(index) || index < 0 || index >= 10) throw new Error("症狀選擇無效");
  const duration = random.integer(1, 10);
  const lines = [`${mode === "immediate" ? "即時" : "總結"}症狀：${selected === undefined ? `1D10 = ${index + 1} → ` : "自選 → "}${(mode === "immediate" ? IMMEDIATE_SYMPTOMS : SUMMARY_SYMPTOMS)[index]}`, descriptions[mode][index], `發作時間：1D10 = ${duration} ${mode === "immediate" ? "輪" : "小時"}`];
  if (index >= 8) { const roll = random.integer(1, 100); lines.push(`${index === 8 ? "恐懼症" : "躁狂症"}表：1D100 = ${roll} → ${tables[index === 8 ? "phobia" : "mania"][roll - 1]!.text}`); }
  const hours = mode === "immediate" ? random.integer(1, 10) : duration;
  if (mode === "immediate") lines.push(`臨時性瘋狂總時間：1D10 = ${hours} 小時（與即時發作輪數分開）`);
  return { text: lines.join("\n"), rounds: mode === "immediate" ? duration : 0, minutes: hours * 60, bruised: mode === "summary" && index === 2 };
}
