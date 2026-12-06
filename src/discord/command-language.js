// Shared display names. Canonical Discord names and submitted choice values stay unchanged.
export const FIELD_LABELS = Object.freeze({
  expression: "骰式", times: "次數", display: "顯示方式", comment: "擲骰備註",
  character: "角色名", alias: "呼叫詞",
  target: "檢定值", note: "備註", skill: "技能名稱", modifier: "加減值", bonus: "獎懲骰",
  term: "詞條", san: "目前理智", loss: "理智損失", player: "玩家", action: "操作",
  amount: "數值", current: "目前值", max: "上限", hp_current: "目前生命", hp_max: "生命上限",
  name: "名稱", mode: "模式", value: "數值", n: "經過時間", late: "延後治療",
  a_name: "甲方名稱", a_value: "甲方數值", b_name: "乙方名稱", b_value: "乙方數值",
  url: "角卡網址", rules: "使用規則", topic: "主題", kind: "類型", ability: "屬性修正",
  proficiency: "熟練加值", other: "其他修正", dc: "目標值", version: "規則版本",
  dice: "傷害骰", magic: "魔法加值", critical: "重擊", successes: "成功次數", failures: "失敗次數",
  class: "職業", level: "等級", subclass: "職業分支", species: "種族", background: "背景",
  school: "學派", category: "分類", achieved: "命中達成值", attack: "攻擊力",
  system: "規則系統", players: "玩家名單", channel: "頻道", title: "標題", replace: "覆寫", confirm: "確認",
});

const LABEL_OVERRIDES = { "/dd spell.level": "法術環級", "/cc growth.value": "技能值" };
export function fieldLabel(name, command = "") {
  return LABEL_OVERRIDES[`${command}.${name}`] ?? FIELD_LABELS[name] ?? name;
}

const CHOICE_LABELS = {
  action: { damage: "傷害", heal: "恢復", spend: "花費", restore: "恢復", recover: "回復檢定", "avoid-death": "避免死亡", start: "開始／查看", next: "下一回合", end: "結束", panel: "開啟面板", roll: "立即抽一次", list: "瀏覽", search: "搜尋", create: "建立分流", here: "合併到這裡", add: "加入", remove: "移除" },
  mode: { marked: "處理已標記技能", normal: "普通", advantage: "優勢", disadvantage: "劣勢" },
  display: { compact: "精簡", verbose: "完整" },
  rules: { coc: "CoC 7 版", pulp: "Pulp（英雄規則）" },
  system: { coc: "CoC 7 版", dx3: "DX3" },
  topic: { robot: "機器人全域指令" },
  term: { robot: "指令總覽" },
  kind: { check: "能力／技能檢定", save: "豁免檢定", attack: "攻擊檢定", initiative: "先攻", spell: "法術", feat: "專長", skill: "技能", feature: "特性／效果", subclass: "職業分支" },
};

export function choiceLabel(name, value) {
  return CHOICE_LABELS[name]?.[value] ?? value;
}

export function isCommandOverview(term) {
  return ["robot", "指令總覽", "機器人", "機器人指令", "機器人全域指令"].includes(String(term ?? "").normalize("NFKC").trim().toLowerCase());
}

const INSTRUCTION_WORDS = {
  robot: "指令總覽", marked: "處理已標記技能", mentions: "提及", recap: "團務摘要",
  Luck: "幸運", NPC: "非玩家角色", Thread: "討論串", Buff: "效果", Build: "體格",
  Combo: "組合招式", Lois: "人際關係", Titus: "昇華關係", Backtrack: "回歸判定",
  Critical: "爆骰門檻", Fumble: "大失敗",
};

// Only use for authored instructions, never user names, saved data or game expressions.
export function chineseInstruction(text) {
  return String(text).replace(/(?:\/[a-z][a-z-]*(?: [a-z][a-z-]*(?![\w-]|:))*)|(?:\.roll (?:open|close)(?: server)?)|(?:\{\w+\})|\b[a-zA-Z][a-zA-Z0-9_]*\b/gu,
    (word, offset, source) => {
      if (word.startsWith("/") || word.startsWith(".") || word.startsWith("{")) return word;
      // A choice identifier in a command example is displayed as its menu label.
      const previous = /\b(\w+):$/u.exec(source.slice(0, offset));
      if (previous) return choiceLabel(previous[1], word);
      if (word === "level" && source.includes("/dd spell")) return fieldLabel(word, "/dd spell");
      return FIELD_LABELS[word] ?? INSTRUCTION_WORDS[word] ?? word;
    });
}

export function chineseInstructionHtml(html) {
  return html.split(/(<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<[^>]*>)/giu)
    .map((part) => part.startsWith("<") ? part : chineseInstruction(part)).join("");
}

export function withChineseOptions(commands) {
  function visit(node, path) {
    const command = path ? `${path} ${node.name}` : `/${node.name}`;
    const field = node.type > 2;
    return {
      ...node,
      ...(field ? { name_localizations: { "zh-TW": fieldLabel(node.name, path) } } : {}),
      description: chineseInstruction(node.description.replace("Call of Cthulhu", "克蘇魯的呼喚").replace("Double Cross 3rd", "DX3")),
      ...(node.choices ? { choices: node.choices.map((choice) => ({ ...choice,
        name: choice.name.replace("特性／Buff", "特性／效果").replace("Pulp Cthulhu", "Pulp（英雄規則）").replace("Pulp｜", "英雄規則｜"),
      })) } : {}),
      ...(node.options ? { options: node.options.map((child) => visit(child, command)) } : {}),
    };
  }
  return commands.map((command) => visit(command, ""));
}
