import { withChineseOptions } from "./command-language.js";

const SUBCOMMAND = 1;
const SUBCOMMAND_GROUP = 2;
const STRING = 3;
const INTEGER = 4;
const BOOLEAN = 5;
const USER = 6;
const CHANNEL = 7;

const playerOption = { type: USER, name: "player", description: "玩家；省略時為自己", required: false };
const baselineOptions = [
  { type: INTEGER, name: "current", description: "尚未建立資料時的目前值", required: false, min_value: 0 },
  { type: INTEGER, name: "max", description: "尚未建立資料時的最大值", required: false, min_value: 1 },
];

const COMMAND_DEFINITIONS = [
  { name: "wake", description: "叫醒骰塔；稍候上線後再使用其他指令" },
  { name: "pc", description: "修改已登記角色的呼叫詞；預設直接用角色名發言", options: [
    { type: STRING, name: "character", description: "已登記的角色名稱", required: false, max_length: 100 },
    { type: STRING, name: "alias", description: "要改用的呼叫詞", required: false, max_length: 80 },
  ] },
  { name: "r", description: "公開擲骰", options: rollOptions() },
  { name: "sr", description: "暗骰；結果只有你看得到", options: rollOptions() },
  {
    name: "cc",
    description: "Call of Cthulhu 7版工具",
    options: [
      {
        type: SUBCOMMAND, name: "check", description: "一般百分骰檢定", options: [
          { type: STRING, name: "target", description: "技能／屬性名稱，或手動數值", required: true, max_length: 100 },
          { type: STRING, name: "note", description: "可選的檢定備註", required: false, max_length: 100 },
          { type: STRING, name: "skill", description: "手動填數值時可填技能名稱，供團務成長辨識", required: false, max_length: 100 },
          { type: STRING, name: "modifier", description: "本次數值修正，例如 +20、-20 或 20；純數字視為正數", required: false, max_length: 16 },
          { type: INTEGER, name: "bonus", description: "選擇獎勵骰或懲罰骰；省略時為普通", required: false, choices: [
            { name: "普通", value: 0 },
            { name: "獎勵骰 1 顆", value: 1 }, { name: "獎勵骰 2 顆", value: 2 },
            { name: "懲罰骰 1 顆", value: -1 }, { name: "懲罰骰 2 顆", value: -2 },
          ] },
        ],
      },
      {
        type: SUBCOMMAND, name: "help", description: "查詢 CoC 規則或指令說明", options: [
          { type: STRING, name: "term", description: "規則詞條、別名、分類；輸入 robot 查看指令", required: true, max_length: 100 },
        ],
      },
      {
        type: SUBCOMMAND, name: "sc", description: "理智檢定與 SAN 損失", options: [
          { type: STRING, name: "loss", description: "成功損失/失敗損失，例如 0/1d6", required: true, max_length: 100 },
          { type: INTEGER, name: "san", description: "省略時自動讀本頻道目前理智；手填與追蹤值不同時先確認", required: false, min_value: 0, max_value: 999 },
        ],
      },
      { type: SUBCOMMAND, name: "status", description: "查看目前團務的調查員狀態", options: [playerOption] },
      {
        type: SUBCOMMAND, name: "hp", description: "HP 傷害或恢復", options: [
          { type: STRING, name: "action", description: "操作", required: true, choices: [{ name: "傷害", value: "damage" }, { name: "恢復", value: "heal" }] },
          { type: INTEGER, name: "amount", description: "數值", required: true, min_value: 1 }, playerOption, ...baselineOptions,
        ],
      },
      {
        type: SUBCOMMAND, name: "mp", description: "MP 消耗或恢復", options: [
          { type: STRING, name: "action", description: "操作", required: true, choices: [{ name: "消耗", value: "spend" }, { name: "恢復", value: "restore" }] },
          { type: INTEGER, name: "amount", description: "數值", required: true, min_value: 1 }, playerOption, ...baselineOptions,
          { type: INTEGER, name: "hp_current", description: "MP 超支且 HP 未建立時的目前 HP", required: false, min_value: 0 },
          { type: INTEGER, name: "hp_max", description: "MP 超支且 HP 未建立時的最大 HP", required: false, min_value: 1 },
        ],
      },
      {
        type: SUBCOMMAND, name: "luck", description: "Luck 花費或聚會後回復", options: [
          { type: STRING, name: "action", description: "操作", required: true, choices: [{ name: "花費", value: "spend" }, { name: "回復檢定", value: "recover" }, { name: "Pulp｜避免死亡", value: "avoid-death" }] },
          { type: INTEGER, name: "amount", description: "花費數值", required: false, min_value: 1 }, playerOption,
          { type: INTEGER, name: "current", description: "尚未建立資料時的目前 Luck", required: false, min_value: 0 },
        ],
      },
      { type: SUBCOMMAND, name: "item", description: "新增或覆寫自己的持有物", options: [{ type: STRING, name: "name", description: "持有物名稱", required: true, max_length: 100 }] },
      {
        type: SUBCOMMAND, name: "growth", description: "技能成長檢定", options: [
          { type: STRING, name: "mode", description: "省略時開啟面板；marked 處理目前成長標記", required: false, choices: [{ name: "處理已標記技能", value: "marked" }] },
          { type: INTEGER, name: "value", description: "單項模式的目前技能值", required: false, min_value: 0, max_value: 999 },
          { type: STRING, name: "name", description: "單項模式的技能名稱", required: false, max_length: 100 },
        ],
      },
      { type: SUBCOMMAND_GROUP, name: "time", description: "推進遊戲內相對時間", options: ["day", "hour", "minute"].map((name) => ({
        type: SUBCOMMAND, name, description: `增加遊戲${name === "day" ? "天數" : name === "hour" ? "小時" : "分鐘"}`,
        options: [{ type: INTEGER, name: "n", description: "經過的正整數時間", required: true, min_value: 1 }],
      })) },
      { type: SUBCOMMAND_GROUP, name: "heal", description: "急救、醫學與自然恢復", options: ["firstaid", "medicine", "recovery"].map((name) => ({
        type: SUBCOMMAND, name, description: name === "firstaid" ? "急救與瀕死穩定" : name === "medicine" ? "醫學治療" : "確認自然／重傷每週恢復",
        options: [
          { type: INTEGER, name: "value", description: "技能值；重傷恢復時為 CON", required: false, min_value: 0, max_value: 999 },
          playerOption, ...baselineOptions,
          ...(name === "medicine" ? [{ type: BOOLEAN, name: "late", description: "隔天或較晚治療，採困難門檻", required: false }] : []),
        ],
      })) },
      ...["buff", "hbuff"].map((name) => ({
        type: SUBCOMMAND, name, description: name === "hbuff" ? "開啟 KP 秘密效果面板" : "開啟持續效果面板",
      })),
      {
        type: SUBCOMMAND, name: "opposed", description: "一般對抗檢定", options: [
          { type: STRING, name: "a_name", description: "A 名稱；全部省略時開啟表單", required: false, max_length: 100 },
          { type: INTEGER, name: "a_value", description: "A 數值", required: false, min_value: 0, max_value: 999 },
          { type: STRING, name: "b_name", description: "B 名稱", required: false, max_length: 100 },
          { type: INTEGER, name: "b_value", description: "B 數值", required: false, min_value: 0, max_value: 999 },
        ],
      },
      { type: SUBCOMMAND, name: "create", description: "開啟 CoC 調查員基本屬性擲骰面板", options: [
        { type: STRING, name: "display", description: "候選骰值的排版方式", required: false, choices: [{ name: "精簡（同行）", value: "compact" }, { name: "完整（逐行）", value: "verbose" }] },
      ] },
      { type: SUBCOMMAND, name: "trait", description: "煤氣燈特徵面板、抽取、瀏覽與搜尋", options: [
        { type: STRING, name: "action", description: "省略時開啟互動面板", required: false, choices: [{ name: "開啟面板", value: "panel" }, { name: "立即抽一次", value: "roll" }, { name: "瀏覽特徵表", value: "list" }, { name: "依名稱搜尋", value: "search" }] },
        { type: STRING, name: "name", description: "搜尋時提供特徵名稱", required: false, max_length: 100 },
      ] },
      { type: SUBCOMMAND, name: "login", description: "登記個人角卡並選用於本頻道，其他角色保留", options: [
        { type: STRING, name: "url", description: "公開可檢視的 Google 試算表網址", required: true, max_length: 500 },
      ] },
      { type: SUBCOMMAND, name: "sheet", description: "查詢角卡或切換本頻道使用角色，其他團不切換" },
      { type: SUBCOMMAND, name: "sheet-sync", description: "重新同步已綁定的 Google 試算表角卡" },
      { type: SUBCOMMAND, name: "logout", description: "移除選定角色的角卡與快取，其他角色保留" },
      {
        type: SUBCOMMAND, name: "combat", description: "戰鬥面板", options: [
          { type: STRING, name: "action", description: "操作", required: false, choices: [{ name: "開始／查看", value: "start" }, { name: "下一回合", value: "next" }, { name: "結束", value: "end" }] },
          { type: STRING, name: "rules", description: "KP 開新戰鬥時選擇規則，預設 CoC 7 版", required: false, choices: [{ name: "CoC 7 版", value: "coc" }, { name: "Pulp Cthulhu", value: "pulp" }] },
        ],
      },
      { type: SUBCOMMAND, name: "chase", description: "建立或查看追逐面板" },
      { type: SUBCOMMAND, name: "npc", description: "建立場景用臨時 NPC", options: [{ type: STRING, name: "name", description: "NPC 名稱", required: true, max_length: 100 }] },
    ],
  },
  {
    name: "help", description: "查看骰塔功能與已收錄的 TRPG 系統", options: [
      { type: STRING, name: "topic", description: "輸入 robot 查看全域指令", required: false, choices: [{ name: "機器人全域指令", value: "robot" }] },
    ],
  },
  {
    name: "dd",
    description: "D&D 5e 檢定、傷害、死亡豁免與規則查詢",
    options: [
      {
        type: SUBCOMMAND, name: "check", description: "開啟 D20 判定面板", options: [
          { type: STRING, name: "kind", description: "判定類型", required: false, choices: [
            { name: "能力／技能檢定", value: "check" }, { name: "豁免檢定", value: "save" },
            { name: "攻擊檢定", value: "attack" }, { name: "先攻", value: "initiative" },
          ] },
          { type: INTEGER, name: "ability", description: "屬性修正；預設 0", required: false, min_value: -999, max_value: 999 },
          { type: INTEGER, name: "proficiency", description: "這次要加入的熟練加值；未熟練填 0", required: false, min_value: -999, max_value: 999 },
          { type: INTEGER, name: "other", description: "魔法、掩護、力竭等其他總修正", required: false, min_value: -999, max_value: 999 },
          { type: STRING, name: "mode", description: "普通、優勢或劣勢", required: false, choices: [
            { name: "普通", value: "normal" }, { name: "優勢", value: "advantage" }, { name: "劣勢", value: "disadvantage" },
          ] },
          { type: INTEGER, name: "dc", description: "DC；攻擊時填 AC；先攻會忽略", required: false, min_value: 0, max_value: 999 },
          { type: STRING, name: "version", description: "預設使用 2014 舊版", required: false, choices: [
            { name: "2014 舊版（預設）", value: "2014" }, { name: "2024 新版", value: "2024" },
          ] },
          { type: STRING, name: "note", description: "技能、武器或判定備註", required: false, max_length: 100 },
        ],
      },
      {
        type: SUBCOMMAND, name: "damage", description: "擲傷害並列出每顆骰與修正來源", options: [
          { type: STRING, name: "dice", description: "傷害骰例如 1d8 或 2d6", required: true, max_length: 20 },
          { type: INTEGER, name: "ability", description: "屬性修正；預設 0", required: false, min_value: -999, max_value: 999 },
          { type: INTEGER, name: "magic", description: "魔法加值；預設 0", required: false, min_value: -999, max_value: 999 },
          { type: INTEGER, name: "other", description: "其他傷害修正；預設 0", required: false, min_value: -999, max_value: 999 },
          { type: BOOLEAN, name: "critical", description: "重擊時把傷害骰數加倍", required: false },
          { type: STRING, name: "version", description: "預設使用 2014 舊版", required: false, choices: [
            { name: "2014 舊版（預設）", value: "2014" }, { name: "2024 新版", value: "2024" },
          ] },
          { type: STRING, name: "note", description: "武器、法術或傷害備註", required: false, max_length: 100 },
        ],
      },
      {
        type: SUBCOMMAND, name: "death", description: "開啟會原地更新的死亡豁免面板", options: [
          { type: INTEGER, name: "successes", description: "目前成功次數；預設 0", required: false, min_value: 0, max_value: 3 },
          { type: INTEGER, name: "failures", description: "目前失敗次數；預設 0", required: false, min_value: 0, max_value: 3 },
          { type: STRING, name: "mode", description: "普通、優勢或劣勢", required: false, choices: [
            { name: "普通", value: "normal" }, { name: "優勢", value: "advantage" }, { name: "劣勢", value: "disadvantage" },
          ] },
          { type: STRING, name: "version", description: "預設使用 2014 舊版", required: false, choices: [
            { name: "2014 舊版（預設）", value: "2014" }, { name: "2024 新版", value: "2024" },
          ] },
        ],
      },
      { type: SUBCOMMAND, name: "login", description: "綁定並讀取 D&D Google 角卡", options: [
        { type: STRING, name: "url", description: "知道連結的任何人可檢視的 Google 試算表網址", required: true, max_length: 500 },
      ] },
      { type: SUBCOMMAND, name: "sheet", description: "查詢 D&D 角卡或切換本頻道角色，其他團不切換" },
      { type: SUBCOMMAND, name: "sheet-sync", description: "從原 Google 試算表重新同步 D&D 角卡" },
      { type: SUBCOMMAND, name: "logout", description: "移除選定 D&D 角色的角卡與快取，其他角色保留" },
      { type: SUBCOMMAND, name: "growth", description: "開啟升級面板，查看本級獲得能力與必選項目", options: [
        { type: STRING, name: "class", description: "省略時從已綁定角卡預填", required: false, choices: ["野蠻人", "吟遊詩人", "牧師", "德魯伊", "戰士", "武僧", "聖騎士", "遊俠", "遊蕩者", "術士", "契術師", "法師"].map((value) => ({ name: value, value })) },
        { type: INTEGER, name: "level", description: "升到的職業等級 1–20；省略時從角卡預填", required: false, min_value: 1, max_value: 20 },
        { type: STRING, name: "subclass", description: "職業分支；可留空或手動輸入", required: false, max_length: 100 },
        { type: STRING, name: "species", description: "種族或亞種；可自由輸入，省略時從角卡預填", required: false, max_length: 100 },
        { type: STRING, name: "background", description: "背景；省略時從角卡預填", required: false, choices: ["侍僧", "罪犯", "學者", "士兵"].map((value) => ({ name: value, value })) },
        { type: STRING, name: "version", description: "預設 2014 舊版", required: false, choices: [{ name: "2014 舊版（預設）", value: "2014" }, { name: "2024 新版", value: "2024" }] },
      ] },
      { type: SUBCOMMAND, name: "build", description: "相容舊流程：列出截至指定等級的累積能力", options: [
        { type: STRING, name: "class", description: "省略時從已綁定角卡預填", required: false, choices: ["野蠻人", "吟遊詩人", "牧師", "德魯伊", "戰士", "武僧", "聖騎士", "遊俠", "遊蕩者", "術士", "契術師", "法師"].map((value) => ({ name: value, value })) },
        { type: INTEGER, name: "level", description: "職業等級 1–20；省略時從角卡預填", required: false, min_value: 1, max_value: 20 },
        { type: STRING, name: "subclass", description: "職業分支；可留空或手動輸入", required: false, max_length: 100 },
        { type: STRING, name: "species", description: "種族或亞種；可自由輸入，省略時從角卡預填", required: false, max_length: 100 },
        { type: STRING, name: "background", description: "背景；省略時從角卡預填", required: false, choices: ["侍僧", "罪犯", "學者", "士兵"].map((value) => ({ name: value, value })) },
        { type: STRING, name: "version", description: "預設 2014 舊版", required: false, choices: [{ name: "2014 舊版（預設）", value: "2014" }, { name: "2024 新版", value: "2024" }] },
      ] },
      { type: SUBCOMMAND, name: "spell", description: "按名稱、職業、環級或學派查法術", options: [
        { type: STRING, name: "term", description: "法術名稱；省略時列出符合分類的法術", required: false, max_length: 100 },
        { type: STRING, name: "class", description: "限制職業法術表", required: false, choices: ["吟遊詩人", "牧師", "德魯伊", "聖騎士", "遊俠", "術士", "契術師", "法師"].map((value) => ({ name: value, value })) },
        { type: INTEGER, name: "level", description: "0 是戲法，1–9 是法術環級", required: false, min_value: 0, max_value: 9 },
        { type: STRING, name: "school", description: "限制法術學派", required: false, choices: ["防護", "咒法", "預言", "惑控", "塑能", "幻術", "死靈", "變化"].map((value) => ({ name: value, value })) },
        { type: STRING, name: "version", description: "預設 2014 舊版", required: false, choices: [{ name: "2014 舊版（預設）", value: "2014" }, { name: "2024 新版", value: "2024" }] },
      ] },
      { type: SUBCOMMAND, name: "feat", description: "按名稱或分類查專長", options: [
        { type: STRING, name: "term", description: "專長名稱；省略時列出符合分類的專長", required: false, max_length: 100 },
        { type: STRING, name: "category", description: "專長分類", required: false, choices: ["起源", "一般", "戰鬥風格", "史詩恩惠"].map((value) => ({ name: value, value })) },
        { type: STRING, name: "version", description: "預設 2014 舊版", required: false, choices: [{ name: "2014 舊版（預設）", value: "2014" }, { name: "2024 新版", value: "2024" }] },
      ] },
      { type: SUBCOMMAND, name: "class", description: "查職業或分支；逐級內容分項展開", options: [
        { type: STRING, name: "term", description: "職業或分支名稱；省略時列出全部", required: false, max_length: 100 },
        { type: STRING, name: "version", description: "預設 2014 舊版", required: false, choices: [{ name: "2014 舊版（預設）", value: "2014" }, { name: "2024 新版", value: "2024" }] },
      ] },
      { type: SUBCOMMAND, name: "species", description: "查完整種族與亞種特性", options: [
        { type: STRING, name: "term", description: "種族名稱；省略時列出全部", required: false, max_length: 100 },
        { type: STRING, name: "version", description: "預設 2014 舊版", required: false, choices: [{ name: "2014 舊版（預設）", value: "2014" }, { name: "2024 新版", value: "2024" }] },
      ] },
      { type: SUBCOMMAND, name: "background", description: "查完整背景利益與熟練", options: [
        { type: STRING, name: "term", description: "背景名稱；省略時列出全部", required: false, max_length: 100 },
        { type: STRING, name: "version", description: "預設 2014 舊版", required: false, choices: [{ name: "2014 舊版（預設）", value: "2014" }, { name: "2024 新版", value: "2024" }] },
      ] },
      { type: SUBCOMMAND, name: "choose", description: "把角色選擇保存到已綁定的 Discord 角色設定", options: [
        { type: STRING, name: "kind", description: "選擇類型", required: true, choices: [
          { name: "法術", value: "spell" }, { name: "專長", value: "feat" }, { name: "技能", value: "skill" },
          { name: "特性／Buff", value: "feature" }, { name: "職業分支", value: "subclass" },
        ] },
        { type: STRING, name: "name", description: "要加入或移除的名稱", required: true, max_length: 100 },
        { type: STRING, name: "action", description: "預設加入", required: false, choices: [{ name: "加入", value: "add" }, { name: "移除", value: "remove" }] },
      ] },
      { type: SUBCOMMAND, name: "help", description: "查詢 D&D 規則或指令說明", options: [
        { type: STRING, name: "term", description: "規則詞條、別名、分類；輸入 robot 查看指令", required: false, max_length: 100 },
      ] },
    ],
  },
  {
    name: "dx",
    description: "Double Cross 3rd 判定與規則查詢",
    options: [
      {
        type: SUBCOMMAND, name: "check", description: "開啟可調整並重複擲骰的 DX3 判定面板", options: [
          { type: STRING, name: "expression", description: "選填骰式，例如 10DX+5@8>=20", required: false, max_length: 100 },
        ],
      },
      { type: SUBCOMMAND, name: "status", description: "顯示 DX3 團務狀態與個人操作面板" },
      { type: SUBCOMMAND, name: "combo", description: "管理並使用自己的 DX3 Combo" },
      { type: SUBCOMMAND, name: "lois", description: "管理自己的 Lois／Titus" },
      { type: SUBCOMMAND, name: "backtrack", description: "開啟自己的 Backtrack 面板" },
      {
        type: SUBCOMMAND, name: "combat", description: "開啟、查看或推進 DX3 戰鬥面板", options: [
          { type: STRING, name: "action", description: "省略時開啟或查看戰鬥", required: false, choices: [
            { name: "開啟／查看", value: "start" },
            { name: "下一回合", value: "next" },
            { name: "結束戰鬥", value: "end" },
          ] },
        ],
      },
      {
        type: SUBCOMMAND, name: "damage", description: "依命中達成值擲傷害骰", options: [
          { type: INTEGER, name: "achieved", description: "命中達成值", required: true, min_value: 0, max_value: 99_999 },
          { type: INTEGER, name: "attack", description: "攻擊力加值；預設 0", required: false, min_value: -9_999, max_value: 9_999 },
          { type: STRING, name: "note", description: "攻擊名稱或備註", required: false, max_length: 100 },
        ],
      },
      {
        type: SUBCOMMAND, name: "help", description: "查詢 DX3 規則或指令說明", options: [
          { type: STRING, name: "term", description: "規則詞條、別名、分類；輸入 robot 查看指令", required: false, max_length: 100 },
        ],
      },
    ],
  },
  {
    name: "trpg", description: "跨系統團務工具", options: [
      {
        type: SUBCOMMAND_GROUP, name: "session", description: "團務設定", options: [
          { type: SUBCOMMAND, name: "start", description: "開團並張貼加入按鈕", options: [
            { type: STRING, name: "system", description: "本團使用的規則系統", required: false, choices: [{ name: "CoC 7 版", value: "coc" }, { name: "Double Cross 3rd", value: "dx3" }] },
            { type: STRING, name: "players", description: "預先登記玩家的 @提及或 ID，以空白分隔（選填）", required: false, max_length: 1_000 },
          ] },
          { type: SUBCOMMAND, name: "end", description: "顯示並確認結束目前團務" },
        ],
      },
      {
        type: SUBCOMMAND_GROUP, name: "note", description: "團務白板筆記", options: [
          { type: SUBCOMMAND, name: "recap", description: "擷取你接下來 5 分鐘內的下一則多行筆記" },
          { type: SUBCOMMAND, name: "last", description: "顯示目前頻道所有玩家的白板筆記" },
        ],
      },
    ],
  },
  { name: "save", description: "把來源頻道的 Bot 管理資料匯出成 JSON 備份", options: [{ type: CHANNEL, name: "channel", description: "要備份的來源頻道", required: true }] },
  {
    name: "thread", description: "建立或合併團務分流 Thread", options: [
      { type: STRING, name: "action", description: "建立時用 create，合併到目前位置用 here", required: true, choices: [{ name: "建立分流", value: "create" }, { name: "合併到這裡", value: "here" }] },
      { type: STRING, name: "players", description: "建立分流時的玩家 mentions 或 ID", required: false, max_length: 1_000 },
      { type: STRING, name: "title", description: "Thread 標題", required: false, max_length: 100 },
    ],
  },
  {
    name: "table", description: "管理及使用自訂骰表", options: [
      { type: SUBCOMMAND, name: "import", description: "開始多行訊息匯入", options: [
        { type: STRING, name: "name", description: "骰表名稱", required: true, max_length: 100 },
        { type: BOOLEAN, name: "replace", description: "明確覆寫同名骰表", required: false },
      ] },
      { type: SUBCOMMAND, name: "roll", description: "擲自訂骰表", options: [
        { type: STRING, name: "name", description: "骰表名稱", required: true, max_length: 100 },
        { type: INTEGER, name: "times", description: "執行次數", required: false, min_value: 1 },
      ] },
      { type: SUBCOMMAND, name: "list", description: "列出此伺服器的骰表" },
      { type: SUBCOMMAND, name: "show", description: "查看骰表摘要與條目", options: [{ type: STRING, name: "name", description: "骰表名稱", required: true, max_length: 100 }] },
      { type: SUBCOMMAND, name: "delete", description: "刪除此伺服器的骰表", options: [
        { type: STRING, name: "name", description: "骰表名稱", required: true, max_length: 100 },
        { type: BOOLEAN, name: "confirm", description: "確認刪除", required: true },
      ] },
    ],
  },
  { name: "privacy", description: "查看機器人的資料保存與隱私說明" },
  { name: "servers", description: "查看骰塔目前加入的伺服器（限擁有者）" },
];

export const COMMANDS = withChineseOptions(COMMAND_DEFINITIONS);

function rollOptions() {
  return [
    { type: STRING, name: "expression", description: "例如 777d6、4d6kh3、1d6!、10d6>=5", required: true, max_length: 500 },
    { type: INTEGER, name: "times", description: "執行次數", required: false, min_value: 1 },
    { type: STRING, name: "display", description: "顯示方式", required: false, choices: [{ name: "精簡", value: "compact" }, { name: "完整", value: "verbose" }] },
    { type: STRING, name: "comment", description: "擲骰原因或標籤", required: false, max_length: 200 },
  ];
}
