type Side = "host" | "player";

export type PracticeStage = {
  command: string;
  prompt: string;
  reply?: string;
  actor?: Side;
  sample?: Record<string, string>;
  fields?: string[];
  match?: Record<string, string>;
  steps?: number;
  stepActors?: Side[];
  stepSample?: Record<string, string>;
  remember?: string[];
  reuse?: Record<string, string>;
};

type Story = { id: string; title: string; host?: string; stages: PracticeStage[] };

function stage(command: string, prompt: string, options: Omit<PracticeStage, "command" | "prompt"> = {}): PracticeStage {
  return { command, prompt, ...options };
}

export const PRACTICE_STORIES: Record<string, Story[]> = {
  global: [
    { id: "pc-speech", title: "角色發言：呼叫詞、角卡頭像與台詞", stages: [
      stage("/help", "先查看機器人全域指令，找到 /pc 角色發言入口。", { sample: { topic: "robot" } }),
      stage("/pc", "你已登記小雨的角卡，預設可直接用 pc 小雨 發言。現在用 /pc 把呼叫詞改成 rain，並練習發言；角卡選單可選頭像。"),
    ] },
    { id: "dice-table", title: "做一張遭遇表：匯入、檢查、試擲、清理", stages: [
      stage("/table import", "你是準備今晚跑團的人。先匯入一張 1D6 遭遇表，再依骰塔提示貼上條目。", { remember: ["name"] }),
      stage("/table list", "請列出伺服器的骰表，確認剛匯入的骰表在清單裡。", { reply: "{name}（1D6）\n旅館傳聞（1D12）" }),
      stage("/table show", "檢查這張骰表的骰式與條目。", { reuse: { name: "name" } }),
      stage("/table roll", "團員走進走廊，你要用剛做好的骰表擲一次遭遇。", { reuse: { name: "name" } }),
      stage("/table delete", "測試完畢。刪除這張練習用的骰表。", { match: { confirm: "true" }, reuse: { name: "name" } }),
    ] },
    { id: "dice-basics", title: "桌邊擲骰：先打開說明，再公開擲骰和暗骰", stages: [
      stage("/wake", "朋友剛加入頻道，骰塔正在休眠。先喚醒，等原回覆更新成上線。"),
      stage("/help", "先確認骰塔有支援今天要跑的規則系統。"),
      stage("/r", "你要擲出兩顆六面骰再加 1，讓全桌看見。"),
      stage("/sr", "主持人請你私下擲一次 D6。用暗骰，只有你看得到結果。"),
      stage("/privacy", "跑完後，確認剛剛擲的骰值會不會被保存。"),
    ] },
    { id: "recap", title: "團務收尾：分流、備份與補團務白板", host: "主持人", stages: [
      stage("/trpg session start", "你是主持人。先開團，讓小雨按加入。", { actor: "host", steps: 1 }),
      stage("/thread", "主持人讓小雨單獨調查地下室。選「建立分流」並填玩家和支線標題。", { actor: "host", fields: ["players", "title"], match: { action: "create" } }),
      stage("/thread", "調查結束，主持人要合併支線資料。把 action 選成「合併到這裡」。", { actor: "host", sample: { action: "here" }, match: { action: "here" } }),
      stage("/trpg note recap", "小雨，把今晚找到的線索寫到團務白板。先貼內容，再補標題與時間。"),
      stage("/trpg note last", "確認團員可以在原頻道找回剛才的筆記。"),
      stage("/save", "由有管理伺服器權限的主持人，先保存團務的 JSON 快照。", { actor: "host" }),
      stage("/trpg session end", "大家已完成會後整理。主持人確認結束團務。", { actor: "host" }),
    ] },
    { id: "bot-owner", title: "骰塔擁有者：核對伺服器和資料範圍", stages: [
      stage("/servers", "朋友說申請已通過。以骰塔擁有者身分查看已加入的伺服器，核對是否出現在清單。"),
      stage("/privacy", "伺服器詢問資料存放位置。查看隱私說明，了解各伺服器保存的內容。"),
    ] },
  ],
  cc: [
    { id: "cc-sheet-switch", title: "換調查員：核對角卡後解除綁定", stages: [
      stage("/cc sheet", "下一團要換調查員。先確認目前綁定的是哪一張角卡。"),
      stage("/cc logout", "解除目前角卡，再用新角卡連結重新綁定。"),
      stage("/cc login", "用練習用的公開可讀連結，讓骰塔載入新角卡。"),
    ] },
    { id: "cc-investigator", title: "建立調查員：擲屬性、特徵與角卡綁定", stages: [
      stage("/cc create", "第一次做調查員。把五圍、三圍、幸運三組候選骰依序擲出並確認。"),
      stage("/cc trait", "這次是煤氣燈時代團。在特徵面板試搜尋一項特徵。"),
      stage("/cc login", "你已把數值手動填到角卡。現在貼公開可讀的練習連結，供骰塔查數值。"),
      stage("/cc sheet", "在僅自己可見的角卡面板確認技能欄。"),
      stage("/cc sheet-sync", "你在試算表修正了一個數值。同步後，下次檢定可直接用技能名稱。"),
    ] },
    { id: "cc-insanity", title: "目擊恐怖：SAN 檢定、症狀與遊戲時間", host: "KP", stages: [
      stage("/cc sc", "你目擊恐怖景象。這題用 SAN 55、成功／失敗都損失 5 點，方便接著練習症狀與 INT。", { sample: { san: "55", loss: "5/5" } }),
      stage("/cc time minute", "來到一段安靜的路程。KP 推進 10 分鐘，讓以分鐘為單位的狀態同步倒數。", { actor: "host" }),
      stage("/cc help", "桌上想重新確認理智規則。查「理智」並示範如何公開詞條。", { sample: { term: "理智" } }),
    ] },
    { id: "cc-resources", title: "施法受傷後：扣 MP、花幸運、急救到休養", host: "KP", stages: [
      stage("/cc mp", "你原有 MP 7/10。施法用 2 點，選「消耗」。"),
      stage("/cc luck", "現在要花 5 點 Luck 處理另一個判定，請選「花費」。", { fields: ["amount"], match: { action: "spend" } }),
      stage("/cc heal firstaid", "角色受傷，隊友開始急救。把骰塔需要的技能值和目前 HP 填進表單。"),
      stage("/cc time day", "這一段旅程過了一天。由 KP 推進 1 個遊戲日。", { actor: "host", sample: { n: "1" } }),
      stage("/cc heal recovery", "經過一天，看看是否有可確認的自然恢復。"),
    ] },
    { id: "cc-keeper", title: "KP 開場安排：秘密效果、門診治療與時間", host: "KP", stages: [
      stage("/cc hbuff", "小雨進到鬧鬼的房間，只有 KP 知道有持續效果。建立秘密效果，觀察只有 KP 看得到的內容。", { actor: "host" }),
      stage("/cc time hour", "離開後休息 3 小時。由 KP 推進時間，符合條件的角色會自然恢復 MP。", { actor: "host" }),
      stage("/cc heal medicine", "小雨讓醫師照護傷勢。確認目前 HP 和醫學值，較晚治療時要使用困難門檻。"),
    ] },
    { id: "cc-chase", title: "追趕嫌犯：準備 NPC、追逐與對抗", host: "KP", stages: [
      stage("/cc npc", "你是 KP。先登記要追的人，稱他為碼頭守衛。", { actor: "host", sample: { name: "碼頭守衛" } }),
      stage("/cc chase", "開啟追逐面板並準備路線，玩家跑速度檢定。", { actor: "host", stepActors: ["host", "player"] }),
      stage("/cc opposed", "嫌犯到了船上。小雨拉住他的手，請在對抗表單填雙方力量。"),
      stage("/cc item", "嫌犯留下銅鑰匙。把它記進小雨的物品欄。"),
    ] },
  ],
  dx: [
    { id: "dx-session", title: "跑一場 DX3：開團、登記角色、判定、回歸", host: "GM", stages: [
      stage("/trpg session start", "你是 GM。選 Double Cross 3rd 開團，再等小雨加入。", { actor: "host", sample: { system: "dx3" }, fields: ["system"], match: { system: "dx3" }, steps: 1 }),
      stage("/dx status", "小雨已報名。登記 HP、行動值和當前侵蝕率，讓團務面板能顯示角色狀態。"),
      stage("/dx check", "GM 說目前要突破封鎖線，請用 4 顆骰、Critical 8、修正 +3 對 20。", { fields: ["expression"] }),
      stage("/dx lois", "你這次遇上兒時友人，先登記成有效 Lois，等回歸會用到。", { steps: 1 }),
      stage("/dx backtrack", "劇情結束，現在做 Backtrack。看通常振與倍振各會用多少顆骰。"),
      stage("/trpg session end", "玩家都完成回歸。GM 確認結束團務。", { actor: "host" }),
    ] },
    { id: "dx-combat", title: "DX3 攻防：參戰、擲命中，再算傷害", host: "GM", stages: [
      stage("/dx combat", "GM 開一場獨立戰鬥。小雨加入，登記 HP 和行動值，準備後進入第 1 輪。", { actor: "host", steps: 4 }),
      stage("/dx check", "輪到小雨。擲攻擊判定的達成值，GM 會和防禦結果比較。", { sample: { expression: "4DX+3@8" }, fields: ["expression"], remember: ["achieved"] }),
      stage("/dx damage", "這題接著練習命中時如何結算。把先前擲出的達成值填進 achieved，攻擊力是 5。", { reuse: { achieved: "achieved" } }),
    ] },
    { id: "dx-combo", title: "異能與羈絆：查 Critical、存 Combo、使用 Titus", stages: [
      stage("/dx help", "GM 說異能會改變 Critical。先查詞條再決定要填多少。"),
      stage("/dx combo", "已開 DX3 團務並登記侵蝕率。存下「暗夜突擊」，再按「使用 Combo」。"),
      stage("/dx lois", "你和兒時友人的關係發生轉折。登記後轉成 Titus，再練習填寫昇華用途。"),
    ] },
  ],
  dd: [
    { id: "dd-encounter", title: "跑一段 D&D：調查書桌、攻擊與傷害", stages: [
      stage("/dd check", "GM 說在書桌附近找線索要擲 DC 15。屬性 +3、熟練 +2，先送出能力／技能檢定。", { fields: ["ability", "proficiency", "dc"] }),
      stage("/dd check", "下一刻守衛發現了你。換成「攻擊檢定」，用長劍對 AC 15。這次有優勢。", { sample: { kind: "attack", ability: "3", proficiency: "2", mode: "advantage", dc: "15" }, fields: ["kind", "ability", "proficiency", "mode", "dc"], match: { kind: "attack", mode: "advantage" } }),
      stage("/dd damage", "GM 確認後續一擊命中。擲長劍的 1D8 傷害，加屬性修正 3。若是重擊，可在選填欄位開啟重擊。", { fields: ["ability"] }),
    ] },
    { id: "dd-character", title: "準備上桌：查職業、種族、背景，綁定角卡", stages: [
      stage("/dd class", "你要做 2014 規則的戰士。先查戰士職業和分支。", { sample: { term: "戰士" }, fields: ["term"] }),
      stage("/dd species", "角色是矮人。核對種族特性。", { sample: { term: "矮人" }, fields: ["term"] }),
      stage("/dd background", "角色當過士兵。查背景和熟練項目。", { sample: { term: "士兵" }, fields: ["term"] }),
      stage("/dd growth", "把戰士、職業分支、矮人、士兵與升到的等級填進面板，確認這一級新獲得什麼、還要選什麼。", { sample: { class: "戰士", level: "3", subclass: "勇士", species: "矮人", background: "士兵" }, fields: ["class", "level", "subclass", "species", "background"], reply: "只有你看得到｜{class}升到 {level} 級｜{species}｜{background}\n實際面板只列本級新能力、進程變化與必選項目，並可原地查看法術、專長和分支。" }),
      stage("/dd build", "如果要回顧角色從 1 級累積到目前的全部能力，再使用相容的 build 查詢。", { sample: { class: "戰士", level: "3", species: "矮人", background: "士兵" }, fields: ["class", "level", "species", "background"] }),
      stage("/dd login", "你已填好範例角色卡。用公開可讀的連結讓骰塔綁定。"),
      stage("/dd sheet", "打開角卡私密面板，確認已綁定角色的技能。"),
    ] },
    { id: "dd-spells", title: "升級後補角卡：先看本級選擇，再選法術與同步", stages: [
      stage("/dd growth", "你的法師上升到 5 級。先由升級面板確認新法術環級和本級必選項目。", { sample: { class: "法師", level: "5", subclass: "塑能學派", species: "人類", background: "侍僧" }, fields: ["class", "level", "subclass", "species", "background"] }),
      stage("/dd spell", "你的法師上升到 5 級。查新法術「火球術」，確認環級和施放資訊。", { sample: { term: "火球術" }, fields: ["term"], remember: ["term"], reply: "只有你看得到｜法術「{term}」的詳細資料。\n實際詞條包含環級、施放時間、距離、成分和持續時間。" }),
      stage("/dd feat", "同時核對一項角色要用的專長。", { sample: { term: "擒抱者" }, fields: ["term"], reply: "只有你看得到｜專長「{term}」的詳細資料和適用版本。" }),
      stage("/dd choose", "角卡已綁定。把剛查到的法術記進目前的 Discord 角色設定。", { reuse: { name: "term" } }),
      stage("/dd sheet", "打開角卡，從「Discord 選擇」查看剛登記的法術。", { stepSample: { section: "Discord 選擇" } }),
      stage("/dd sheet-sync", "你也更新了 Google 試算表。重新同步，確認 Discord 內的選擇保留。"),
    ] },
    { id: "dd-farewell", title: "換角卡前：確認舊角色，再解除綁定", stages: [
      stage("/dd sheet", "準備換一張角卡。先確認現在綁定的是哪個角色。"),
      stage("/dd logout", "確認後解除舊角色的綁定。組隊資料仍可從原始試算表查回。"),
    ] },
    { id: "dd-death", title: "HP 歸零：查死亡豁免、逐輪擲到有結果", stages: [
      stage("/dd help", "角色倒地。先查死亡豁免，確認自然 1、自然 20 和累積成功失敗的處理。", { sample: { term: "死亡豁免" } }),
      stage("/dd death", "輪到倒地的角色。每回合在同一則面板擲死亡豁免，直到穩定、恢復 1 HP 或死亡。"),
    ] },
  ],
};
