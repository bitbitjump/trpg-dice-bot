import { COC_PRACTICE_SCENARIOS } from "./coc/web-guide.ts";
import { COMMANDS } from "./discord/commands.ts";
import { PRACTICE_STORIES } from "./web-practice-scenarios.ts";

type Option = {
  type: number;
  name: string;
  name_localizations?: Record<string, string>;
  description: string;
  required?: boolean;
  choices?: { name: string; value: string | number }[];
  options?: Option[];
  min_value?: number;
  max_value?: number;
  max_length?: number;
};

type PracticeField = { name: string; label: string; example?: string; choices?: string[]; multiline?: boolean; required?: boolean };
type Step = { button: string; reply: string; fields?: PracticeField[] };
type Scenario = { prompt: string; sample: Record<string, string>; reply: string; steps: Step[] };
type PracticeGroup = "global" | "cc" | "dx" | "dd";
type Actor = "host" | "player";

const sharedScenes: Record<string, { host: string; steps: readonly Actor[] }> = {
  "/trpg session start": { host: "主持人", steps: ["player", "player"] },
  "/cc combat": { host: "KP", steps: ["player", "player", "player", "host", "player", "host"] },
  "/dx combat": { host: "GM", steps: ["player", "player", "player", "host", "player", "host"] },
};

const field = (name: string, label: string, example?: string, choices?: string[]): PracticeField => ({ name, label, example, choices });
const step = (button: string, reply: string, ...fields: PracticeField[]): Step => ({ button, reply, fields });
const example = (prompt: string, sample: Record<string, string>, reply: string, ...steps: Step[]): Scenario => ({ prompt, sample, reply, steps });

const buffSteps = [
  step("新增效果", "$buffRegistered", field("effectName", "效果名稱", "中毒"),
    field("expression", "效果骰式", "-1D4"), field("resource", "作用資源", "HP", ["無", "HP", "MP", "SAN", "Luck"]),
    field("every", "每幾輪觸發（0＝只手動）", "0")),
  step("套用一次", "$buff"),
  step("刪除效果", "已從這個角色移除效果。"),
];

const scenarios: Record<string, Scenario> = {
  "/wake": example("骰塔休眠時，在頻道送出喚醒請求。", {}, "只有你看得到｜已收到喚醒請求。", step("等待上線", "骰塔已上線，可以使用其他指令。")),
  "/pc": example("用自己的呼叫詞發言，設定綁帳號、跨伺服器可用。先用 /cc sheet 選好角色；舊角卡先 /cc sheet-sync。", {}, "只有你看得到｜pc 角色發言設定。",
    step("讀目前 CoC 角卡", "$pcSetup", field("pcAlias", "呼叫詞", "rain"), field("pcName", "角色顯示名稱", "小雨")),
    step("角卡頭像", "預覽角卡內的圖片，確認這張是人物肖像；不自動選裝飾圖。"),
    step("使用此頭像", "已保存頭像；圖片位置跟著此角色，角色設定綁帳號。"),
    step("送出聊天訊息", "$pcSpeak", { ...field("pcMessage", "聊天訊息（pc 呼叫詞 發言）", "pc rain 大家好"), multiline: true })),
  "/r": example("公開擲兩顆六面骰，再加 1。", { expression: "2d6+1" }, "$dice"),
  "/sr": example("擲一顆六面骰。這則回覆只會顯示給你。", { expression: "1d6" }, "$dice"),
  "/help": example("先看看骰塔支援的系統，也可以選「機器人全域指令」。", {}, "$help"),
  "/privacy": example("確認骰塔會保存哪些資料。", {}, "只有你看得到｜普通骰和暗骰不留紀錄。骰表、進行中狀態與主動提交的筆記保存在各自伺服器。"),
  "/servers": example("以骰塔擁有者身分查看伺服器清單。", {}, "只有你看得到｜骰塔目前在 2 個伺服器：星光跑團、測試據點。"),
  "/trpg session start": example("由主持人在頻道開團，等玩家自願報名。", {}, "報名已開放｜玩家 0 人。", step("加入團務（小雨）", "報名已開放｜玩家：小雨。"), step("退出團務（小雨）", "報名已開放｜玩家 0 人。")),
  "/trpg session end": example("這團已經收尾，主持人現在要關閉本次團務。", {}, "只有你看得到｜請確認結束本次團務。", step("確認結束", "團務已結束，已清除本次狀態。主動保存的筆記與持有物仍保留。")),
  "/trpg note recap": example("想把本次團務的線索存到白板。", {}, "請在同一頻道貼下一則多行筆記。", step("貼上筆記", "收到筆記。按下方按鈕補標題與上次團務時間。", { ...field("body", "多行筆記", "找到一張地下室地圖。\n約好隔天再去圖書館。"), multiline: true }), step("補標題與時間", "已保存「{title}」（{time}）。", field("title", "標題", "地下室的線索"), field("time", "上次團務時間", "週五晚間"))),
  "/trpg note last": example("打開這個頻道的團務白板，看之前存了什麼。", {}, "地下室的線索｜週五晚間\n找到一張地下室地圖，隔天再去圖書館。"),
  "/save": example("以有管理伺服器權限的身分，從指定頻道匯出團務快照。", { channel: "#跑團" }, "已產生 {channel} 的 JSON 備份附件。"),
  "/thread": example("KP 把小雨分到調查支線；回主場時可選「合併到這裡」。", { action: "create", players: "@小雨", title: "調查支線" }, "$thread"),
  "/table import": example("把新骰表匯入伺服器。輸入名稱後，再貼資料。", { name: "遭遇表" }, "請在同一頻道貼上骰表資料。", step("貼上骰表", "$tableImport", { ...field("tableText", "骰表原文", "@dice 1d6\n#1-3 巡邏\n#4-6 空無一人"), multiline: true })),
  "/table roll": example("伺服器有一張遭遇表。你要擲一次看本次遇到什麼。", { name: "遭遇表" }, "「{name}」｜練習骰例：1D6 = 2 → 巡邏。"),
  "/table list": example("想知道伺服器有哪些可用的骰表。", {}, "遭遇表（1D6）\n旅館傳聞（1D12）"),
  "/table show": example("想先核對骰表的骰式和條目。", { name: "遭遇表" }, "「{name}」｜1D6\n1–3 巡邏\n4–6 空無一人"),
  "/table delete": example("要刪除範例骰表。請將 confirm 選為是。", { name: "遭遇表", confirm: "true" }, "$tableDelete"),
  "/cc check": example("擲偵查 60。數值修正 modifier 可填 +20、-20 或 20；純數字是加值。bonus 另選獎懲骰，兩者可並用。", { target: "60", skill: "偵查", modifier: "-20" }, "$cocCheck"),
  "/cc help": example("想弄懂信用評級的用途，順便練習怎麼把詞條分享給團員。", { term: "信用評級" }, "只有你看得到｜{term} 的搜尋結果。", step("公開這條規則", "已在頻道公開詞條「{term}」。")),
  "/cc sc": example("未開團也能擲。練習角色目前 SAN 55，理智留空自動讀值，成功損失 0、失敗 1D6。聊天可直接傳 sc 0/1d6，手填範例見情境練習。", { loss: "0/1d6" }, "$san", step("症狀｜填 INT", "$sanInt", field("int", "INT", "65"))),
  "/cc status": example("已加入 CoC 團務。先打開狀態，再登記新的角色資源。", {}, "調查員｜小雨　HP —／—｜MP —／—｜SAN —｜Luck —。", step("查看自己的詳細狀態", "可用「初始化未知資源」填入目前值。"), step("初始化未知資源", "已更新小雨｜HP {hp}。", field("hp", "目前／最大 HP", "10/12"))),
  "/cc hp": example("已加入 CoC 團務。你的目前 HP 是 10／12，現在受了 3 點傷害。", { action: "damage", amount: "3" }, "$hp"),
  "/cc mp": example("已加入 CoC 團務。你的目前 MP 是 7／10，施法用掉 2 點。", { action: "spend", amount: "2" }, "$mp"),
  "/cc luck": example("已加入 CoC 團務。已知 Luck 42，現在練習花費 5 點。", { action: "spend", amount: "5" }, "$luck"),
  "/cc item": example("撿到一把鑰匙，把它記進自己的持有物。", { name: "黃銅鑰匙" }, "請在持有物表單填備註。", step("送出持有物表單", "「{name}」已記入自己的持有物。", { ...field("note", "備註", "在地下室找到"), required: false })),
  "/cc growth": example("本場的偵查檢定成功了。打開清單，從成功紀錄選一筆做成長。", {}, "$growth", step("選擇成功技能", "已選取「{skill}」。請確認標記。", field("skill", "本場成功技能", "偵查 60", ["偵查 60", "聆聽 45"])), step("確認標記", "已標記 {skill}。"), step("開始成長", "練習骰例｜成長檢定擲 82，成功後增加 1D10 = 5 點。")),
  "/cc time day": example("以 KP 身分推進兩個遊戲日，觀察 SAN 日基準更新。", { n: "2" }, "已推進 {n} 個遊戲日。已知 SAN 的角色更新日基準；待確認的 HP 恢復顯示在狀態面板。"),
  "/cc time hour": example("以 KP 身分推進遊戲內時間，查看 MP 自然恢復。", { n: "3" }, "已推進 {n} 個遊戲小時。有目前／最大 MP 和 POW 的角色依規則恢復。"),
  "/cc time minute": example("以 KP 身分把場景時間推進十分鐘。", { n: "10" }, "遊戲時間增加 {n} 分鐘。以分鐘計的瘋狂狀態同步倒數。"),
  "/cc heal firstaid": example("場上有人受傷。送出急救指令，補填骰塔沒有的資料。", {}, "骰塔開啟急救補值表單。", step("送出急救表單", "$heal", field("value", "急救技能值", "60"), field("hp", "目前／最大 HP", "6/12"))),
  "/cc heal medicine": example("送出醫學治療，需確認技能值，以及是否延遲治療。", {}, "骰塔開啟醫學補值表單。", step("送出醫學表單", "$heal", field("value", "醫學技能值", "55"), field("hp", "目前／最大 HP", "6/12"), field("late", "較晚治療", "否", ["否", "是"]))),
  "/cc heal recovery": example("已登記一日的自然恢復。查看並確認是否套用本日恢復。", {}, "練習角色 HP 6／12，已有 1 天待確認自然恢復。", step("確認恢復", "普通傷勢｜自然恢復 1 點，HP 6／12 → 7／12。")),
  "/cc buff": example("探索途中中毒。先登記只手動結算的效果，等劇情到了再套用。", {}, "只有你看得到｜公開效果管理。", ...buffSteps),
  "/cc hbuff": example("你是 KP。設定一個玩家看不到來源的持續效果。", {}, "只有 KP 看得到｜秘密效果管理。", ...buffSteps),
  "/cc opposed": example("用力量進行對抗。打開表單，登記 A、B 的數值。", {}, "請在對抗檢定表單填雙方數值。", step("送出對抗表單", "$opposed", field("a_name", "A 名稱", "小雨"), field("a_value", "A 數值", "60"), field("b_name", "B 名稱", "守衛"), field("b_value", "B 數值", "50"))),
  "/cc create": example("開啟角卡擲骰，看看每步有哪些候選，再逐步確認。", {}, "第一步｜五圍｜7 × 3D6。請先擲出一組候選值。", step("擲骰", "$createFirst"), step("確定採用", "第二步｜三圍｜4 × (2D6+6)"), step("擲骰", "$createSecond"), step("確定採用", "第三步｜幸運｜2 × 3D6"), step("擲骰", "$createThird"), step("確定採用", "三步已確認。從候選組取 5／3／1 個填自己的角色卡。")),
  "/cc trait": example("打開煤氣燈特徵面板。查看和搜尋結果只有操作者看得到。", {}, "$trait", step("搜尋特徵", "只有你看得到｜查詢「{query}」的特徵。", field("query", "特徵名稱", "夜眼"))),
  "/cc login": example("登記公開可讀的角卡，選用於目前跑團頻道。其他角卡與別團的選擇都保留。", { url: "https://docs.google.com/spreadsheets/d/sample/edit" }, "角卡已加入個人卡庫，並選用於目前頻道。用 /cc sheet 查看或切換角色。"),
  "/cc sheet": example("你同時跑兩團。打開本頻道角卡選單，按「切換角色」選用這團的 PC；另一團不受影響。", {}, "只有你看得到｜本頻道角卡選單。", step("切換角色", "本頻道已選用「{character}」。其他頻道的選擇保留。", field("character", "這一團使用的角色", "小雨", ["小雨", "阿青"])), step("查詢角卡", "只有你看得到｜「{character}」的「{section}」已展開。", field("section", "資料區塊", "技能", ["屬性", "技能"]))),
  "/cc sheet-sync": example("剛在 Google 試算表更新角卡，需要同步骰塔讀到的數值。", {}, "已重新讀取範例角卡。下次檢定可使用最新數值。"),
  "/cc logout": example("移除目前選定角色的角卡登記，其他角色保留。", {}, "已移除此角色，使用它的頻道須重新選卡；其他角色與 Google 試算表都保留。"),
  "/cc combat": example("未開團時，KP 直接開獨立戰鬥。玩家先報名並登記 HP、DEX。", {}, "$ccCombat",
    step("加入戰鬥（小雨）", "CoC｜戰鬥準備\n準備完成 0/1｜小雨 HP —／—。"),
    step("設定自己的準備", "已填寫小雨｜HP {hp}｜DEX {dex}。", field("hp", "目前／最大 HP", "10/12"), field("dex", "DEX", "70")),
    step("準備完成", "CoC｜戰鬥準備\n準備完成 1/1。"),
    step("開始戰鬥（KP）", "CoC｜第 1 輪\n目前行動：小雨。"),
    step("完成一次行動", "本輪已結束動作。"),
    step("下一回合（KP）", "CoC｜第 2 輪\n目前行動：小雨。")),
  "/cc chase": example("CoC 團務中開追逐。KP 先準備地點，玩家再設定角色。", {}, "追逐｜準備中\n等待 KP 設定地點。", step("設定地點", "路線已更新：{route}", field("route", "地點（每行一個）", "碼頭\n倉庫\n窄巷")), step("設定自己的準備", "已完成追逐速度檢定。KP 現在可開始。", field("mov", "MOV", "8"), field("dex", "DEX", "65"), field("value", "速度檢定技能值", "60"))),
  "/cc npc": example("以 KP 身分為當前 CoC 場景準備臨時 NPC。", { name: "巡邏守衛" }, "已建立場景 NPC「{name}」。可由 KP 在戰鬥／追逐補充數值。"),
  "/dx check": example("4 顆 D10、Critical 8、修正 +3、目標值 20。也可留空進面板再調。", { expression: "4DX+3@8>=20" }, "DX3 判定面板已開啟。按「擲骰」結算。", step("擲骰", "$dxCheck")),
  "/dx status": example("從團務狀態進入個人資料表單。", {}, "DX3 團務狀態｜HP、行動值與侵蝕率尚未登記。", step("修改自己的狀態", "小雨｜HP {hpCurrent}/{hpMax}｜行動值 {actionValue}｜侵蝕率 {encroachment}%。", field("hpCurrent", "目前 HP", "20"), field("hpMax", "最大 HP", "25"), field("actionValue", "行動值", "8"), field("encroachment", "侵蝕率", "45"))),
  "/dx combo": example("已加入 DX3 團務。先存一組 Combo，再用它擲骰。", {}, "只有你看得到｜Combo 面板。", step("新增 Combo", "已儲存「{combo}」｜{expression}。", field("combo", "Combo 名稱", "暗夜突擊"), field("expression", "骰式", "8DX@8"), field("cost", "侵蝕率消耗", "4")), step("使用 Combo", "已用「{combo}」結算判定並增加侵蝕率 {cost}%。")),
  "/dx lois": example("已加入 DX3 團務。新增一項 Lois，練習轉成 Titus。", {}, "只有你看得到｜Lois／Titus 面板。", step("新增 Lois", "已登記 Lois「{lois}」。", field("lois", "Lois 名稱", "兒時友人")), step("泰特斯化", "「{lois}」已成為 Titus。"), step("昇華", "「{lois}」已昇華｜{benefit}。", field("benefit", "本次昇華用途", "解除不利效果"))),
  "/dx backtrack": example("DX3 團務準備收尾。你有 4 項有效 Lois，練習通常振或倍振。", {}, "只有你看得到｜Backtrack｜範例侵蝕率 115%，有效 Lois 4。", step("選擇振法", "$backtrack", field("method", "振法", "通常振", ["通常振", "倍振"]))),
  "/dx combat": example("不開團也能用。GM 開準備面板，玩家登記 HP 和行動值。", {}, "$dxCombat",
    step("加入戰鬥（小雨）", "DX3｜戰鬥準備\n準備完成 0/1。"),
    step("設定我的資料", "小雨｜HP {hpCurrent}/{hpMax}｜行動 {actionValue}。", field("hpCurrent", "目前 HP", "20"), field("hpMax", "最大 HP", "25"), field("actionValue", "行動值", "8")),
    step("準備完成", "DX3｜戰鬥準備\n準備完成 1/1。"),
    step("開始戰鬥（GM）", "DX3｜第 1 輪\n目前行動：小雨。"),
    step("完成行動", "本輪全員已完成。"),
    step("下一回合（GM）", "DX3｜第 2 輪\n目前行動：小雨。")),
  "/dx damage": example("命中達成值 24、攻擊力加值 5，求傷害。", { achieved: "24", attack: "5" }, "$dxDamage"),
  "/dx help": example("查 DX3 的 Critical，可以再按公開分享給團員。", { term: "Critical" }, "只有你看得到｜{term} 詞條搜尋結果。", step("公開這條規則", "已公開「{term}」。")),
  "/dd check": example("用智力做 DC 15 的調查檢定。角色屬性 +3，熟練 +2。", { ability: "3", proficiency: "2", dc: "15" }, "D&D 判定面板已開啟。按「擲骰」結算。", step("擲骰", "$dndCheck")),
  "/dd damage": example("擲 1D8 傷害，並加上 3 點屬性修正。", { dice: "1d8", ability: "3" }, "$dndDamage"),
  "/dd death": example("角色瀕死。開一張面板追蹤成功／失敗次數。", {}, "已開啟死亡豁免面板。", step("擲死亡豁免", "$dndDeath"), step("下一次死亡豁免", "$dndDeath"), step("下一次死亡豁免", "$dndDeath"), step("下一次死亡豁免", "$dndDeath"), step("下一次死亡豁免", "$dndDeath")),
  "/dd login": example("模擬綁定一份已填寫、公開可讀的 D&D 角卡副本。", { url: "https://docs.google.com/spreadsheets/d/sample/edit" }, "只有你看得到｜已讀取範例角卡。用 /dd sheet 私下瀏覽內容。"),
  "/dd sheet": example("多張 D&D 角卡可分別用於不同團。先切換本頻道的角色，再查看資料。", {}, "只有你看得到｜D&D 角卡選單。", step("切換角色", "本頻道已選用「{character}」，其他團不切換。", field("character", "這一團使用的角色", "法師小雨", ["法師小雨", "遊俠阿青"])), step("查看角卡", "只有你看得到｜「{character}」的「{section}」已展開。", field("section", "資料區塊", "技能", ["屬性", "豁免", "技能", "特性", "熟練", "Discord 選擇"]))),
  "/dd sheet-sync": example("剛在 Google 試算表更新角卡，需要同步骰塔讀到的內容。", {}, "只有你看得到｜已重新同步範例角卡；Discord 內保存的選擇仍然保留。"),
  "/dd logout": example("移除選定 D&D 角色的角卡與選擇，其他角色仍保留。", {}, "只有你看得到｜已移除此角色；使用它的頻道須重新選卡。其他角色與 Google 試算表不受影響。"),
  "/dd growth": example("開啟升級面板，只看升到這一級新取得的能力、進程變化與必選項目；已登入時可沿用角卡資料，種族也可自由輸入。", { class: "法師", level: "5", subclass: "塑能學派", species: "人類", background: "侍僧", version: "2014" }, "只有你看得到｜2014 法師升到 5 級。\n本級新開放 3 環法術位，並提示法術書要加入 2 個可施放的法師法術。", step("調整角色", "角色欄位已預填；修改後原地重算本級能力與選擇。", field("class", "職業", "法師"), field("level", "升到的等級", "5"), { ...field("subclass", "職業分支", "塑能學派"), required: false }, field("species", "種族（可自由輸入）", "人類"), { ...field("background", "背景", "侍僧"), required: false }), step("查看可用法術", "列出目前最高可用環級的職業法術；可返回本級摘要。")),
  "/dd build": example("相容舊流程：列出舊版法師從 1 級到 5 級累積取得的職業能力。", { class: "法師", level: "5", species: "人類", version: "2014" }, "只有你看得到｜2014 法師 5 級｜人類\n等級進程：1–5 級職業特性與取得等級。"),
  "/dd spell": example("按職業、環級與學派篩選法術；填完整名稱時會顯示詳細說明。", { class: "法師", level: "3", school: "塑能" }, "只有你看得到｜法師・3 環・塑能法術的查詢結果。"),
  "/dd feat": example("新版有起源專長分類；舊版預設則可查 SRD 5.1 的擒抱者。", { category: "起源", version: "2024" }, "只有你看得到｜2024 起源專長的查詢結果。"),
  "/dd class": example("查看舊版法師或職業分支；先顯示短摘要，再一次展開一個等級或一項特性。", { term: "法師", version: "2014" }, "只有你看得到｜法師（2014）精簡卡與逐級選單。"),
  "/dd species": example("查看舊版人類的完整種族特性。", { term: "人類", version: "2014" }, "只有你看得到｜人類（2014）完整種族資料。"),
  "/dd background": example("查看背景提供的技能、工具、裝備與特性；2014 SRD 收錄侍僧。", { term: "侍僧", version: "2014" }, "只有你看得到｜侍僧（2014）完整背景資料。"),
  "/dd choose": example("角卡已綁定。把一個法術保存到 Discord 角色設定。", { kind: "spell", name: "火球術", action: "add" }, "只有你看得到｜已加入法術「{name}」。可在 /dd sheet 的 Discord 選擇中查看。"),
  "/dd help": example("查優勢的意思和擲法。", { term: "優勢" }, "只有你看得到｜{term} 詞條搜尋結果。", step("公開這條規則", "已公開「{term}」。")),
};

export function commandPractices(group: PracticeGroup) {
  function leaves(entries: readonly Option[], prefix = ""): { command: string; description: string; options: Omit<Option, "options">[] }[] {
    return entries.flatMap(({ name, description, options = [] }) => {
      const command = prefix ? prefix + " " + name : "/" + name;
      return options.some((option) => option.type === 1 || option.type === 2)
        ? leaves(options, command) : [{ command, description, options }];
    });
  }
  return leaves(COMMANDS).filter(({ command }) => {
    const root = command.split(" ", 1)[0];
    return group === "global" ? !["/cc", "/dx", "/dd"].includes(root) : root === "/" + group;
  }).map((command) => {
    const scenario = scenarios[command.command];
    if (!scenario) throw new Error("缺少指令練習：" + command.command);
    return { ...command, ...scenario, scene: sharedScenes[command.command] };
  });
}

export function renderCommandPractice(group: PracticeGroup): string {
  return renderPracticeRoom(commandPractices(group));
}

export function renderScenarioPractice(group: PracticeGroup, nativePractice = ""): string {
  const builtIn = group === "cc" ? COC_PRACTICE_SCENARIOS
    : group === "dx" ? [{ id: "detailed-roll", title: "練熟 DX3 判定：調整骰池與重擲" }]
    : group === "dd" ? [{ id: "dnd-d20", title: "練熟 D20：重擲與切換優劣勢" }] : [];
  const native = builtIn.map((entry) => ({ ...entry, native: true }));
  const stories = [...(group === "cc" ? native : []), ...(PRACTICE_STORIES[group] ?? []), ...(group === "cc" ? [] : native)];
  const catalog = [...commandPractices(group), ...(group === "dx" ? commandPractices("global") : [])];
  return renderPracticeRoom(catalog, stories, nativePractice);
}

function renderPracticeRoom(
  catalog: ReturnType<typeof commandPractices>,
  stories?: readonly { id: string; title: string }[],
  nativePractice = "",
): string {
  const data = JSON.stringify(stories ? { catalog, stories } : catalog).replaceAll("<", "\\u003c");
  const id = stories ? "scenario-practice" : "command-practice";
  return `<section class="practice-room command-practice" data-command-practice aria-labelledby="${id}-title">
    <h2 id="${id}-title">練習｜#跑團</h2>
    <p>${stories ? "選一個桌上情境，跟著提示在模擬聊天室操作。" : "像在 Discord 一樣送出指令，看看骰塔會怎麼回應。"}</p>
    <noscript><p>指令練習需要開啟 JavaScript。</p></noscript>
    <div data-practice-controls hidden>
      <div class="practice-selectors" data-command-selectors>
        <label data-command-role hidden>練習視角
          <span class="practice-select"><select data-command-perspective>
            <option value="both">雙視角</option><option value="player">玩家</option><option value="host">主持人</option>
          </select></span>
        </label>
        <label>選擇練習
          <span class="practice-select"><select data-command-picker></select></span>
        </label>
      </div>
      <div data-practice-native hidden>${nativePractice}</div>
      <div data-practice-activity>
      <div class="practice-results" data-practice-response hidden>
        <ol aria-label="模擬聊天室" aria-live="polite"></ol>
        <div data-practice-followup>
          <button type="button" data-step-open hidden></button>
          <form class="practice-composer" data-practice-step hidden>
            <h3 data-step-title></h3>
            <div class="hp-fields" data-step-fields></div>
            <div class="practice-actions">
              <button type="submit">送出表單</button>
              <button type="button" class="practice-secondary" data-step-cancel>取消</button>
            </div>
          </form>
        </div>
      </div>
      <p class="practice-status" data-practice-prompt role="status"></p>
      <button type="button" data-practice-continue hidden>繼續情境</button>
      <form class="practice-composer" data-practice-command>
        <label class="practice-input">斜線指令 <input name="command" autocomplete="off" spellcheck="false" maxlength="80" required aria-describedby="${id}-hint"></label>
        <p id="${id}-hint" data-command-hint></p>
        <div class="practice-actions" data-suggestions><button type="button" data-command-suggestion></button></div>
        <fieldset data-command-options hidden disabled>
          <div data-command-required class="hp-fields"></div>
          <details data-command-optional><summary>選填欄位</summary><div class="hp-fields"></div></details>
          <button type="button" class="practice-secondary" data-practice-fill hidden>帶入範例值</button>
        </fieldset>
        <button type="submit">送出指令</button>
      </form>
      <p data-practice-error role="alert" hidden></p>
      <button type="button" data-reset data-practice-reset hidden>重新練習</button>
      </div>
    </div>
    <script type="application/json" ${stories ? "data-scenario-data" : "data-practice-data"}>${data}</script>
  </section><script type="module" src="/commands/command-practice.js"></script>`;
}

export const COMMAND_PRACTICE_CSS = `
  .command-practice [data-command-selectors]:not(.has-perspectives){grid-template-columns:minmax(0,1fr)}
  .command-practice .hp-fields:not(:empty){margin:.6rem 0}
  .command-practice .hp-fields small{display:block;color:#bac0ce;font-size:.82rem}
  .command-practice .hp-fields textarea{display:block;width:100%;margin-top:.2rem;padding:.5rem .6rem;min-height:5rem;border:1px solid #646a7d;border-radius:.4rem;background:#1b1e25;color:#fff;font:inherit;resize:vertical}
  .command-practice details{margin:.65rem 0}
  .command-practice summary{cursor:pointer}
  .command-practice [data-command-options]:not([hidden]){margin-bottom:.75rem}
  .command-practice [data-practice-error]{color:#ffaaa7}
  .command-practice [data-practice-followup] button{margin-top:.25rem}
  .command-practice [data-practice-native] .practice-room{padding:0;border:0;background:none}
  .command-practice [data-practice-native] .practice-room > h2,.command-practice [data-practice-native] .practice-room > p,.command-practice [data-practice-native] .practice-selectors{display:none}
  .command-practice [data-practice-continue]{margin-inline-end:.5rem}
  .command-practice .practice-bot{padding:.55rem .65rem;border:1px solid #454a58;border-inline-start:3px solid #7c8af0;background:#232630;border-radius:.45rem;white-space:pre-wrap}
  .guide-switch{display:flex;flex-wrap:wrap;gap:.6rem;margin-bottom:1rem}
  .guide-switch .button{width:auto;margin:0}
  .guide-switch [aria-pressed=true]{background:#444b79;border-color:#818cda}
`;
