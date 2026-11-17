# Dungeons & Dragons 5e（D&D）規格

## 1. 版本與來源

骰塔同時支援 2014 與 2024 的第五版規則。依產品決定，沒有明確選擇時一律採 2014 舊版：

- 2024：System Reference Document 5.2.1。
- 2014：System Reference Document 5.1。
- 同名規則有差異時以 2014 為預設；2024 內容以版次分類、名稱後綴或 `version:2024` 明確選取，兩版不可混在同一結果。
- 繁體中文名稱可參考社群常用譯名，但規則內容不得以非官方網站取代 SRD 核對。

SRD 5.2.1 與 SRD 5.1 均由 Wizards of the Coast LLC 以 Creative Commons Attribution 4.0 International（CC BY 4.0）提供：

- [System Reference Document 5.2.1](https://www.dndbeyond.com/srd)
- [System Reference Document 5.1](https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1.pdf)
- [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)

規則卡的 2014 舊版內容以專案內 5 份正式 CSV 的繁中知識庫為主，並匯入使用者指定的 5eclone 繁中結構化條目補足法術、職業、種族、背景與專長；每列保留來源書與頁碼。結構化的 SRD 資料由 Open5e `srd-2014` 與 `srd-2024` 文件產生，負責版次、環級、職業與進程篩選。2024 新版尚無完整繁中正文的條目先顯示繁中摘要，再附英文 SRD 供校對，不會與 2014 內容混用。

## 2. Discord 指令

D&D 專用根指令固定為 `/dd`：

```text
/dd check
/dd check kind:攻擊檢定 ability:3 proficiency:2 dc:15 mode:優勢 note:長劍
/dd damage dice:1d8 ability:3 note:長劍
/dd damage dice:1d8 ability:3 critical:是 note:長劍重擊
/dd death
/dd login url:<Google 試算表網址>
/dd sheet
/dd growth class:法師 level:5 subclass:塑能學派 species:人類 background:侍僧 version:2014
/dd build class:法師 level:5 subclass:塑能學派 species:人類 version:2014
/dd spell term:人類定身術 version:2014
/dd spell class:法師 level:3 school:塑能 version:2014
/dd feat term:擒抱者 version:2014
/dd feat category:起源 version:2024
/dd class term:法師
/dd class term:塑能學派
/dd species term:人類
/dd background term:侍僧
/dd choose kind:法術 name:火球術
/dd help
/dd help term:優勢
/dd help term:robot
```

`version` 省略時為 `2014`。選擇 `2024` 時面板與結果會標明新版；共通 D20 算法仍使用相同引擎。

## 3. `/dd check`

`kind` 可選能力／技能檢定、豁免檢定、攻擊檢定或先攻。欄位分工如下：

- `ability`：角色卡上的屬性修正。
- `proficiency`：本次實際加入的熟練加值；未熟練填 0；專精時填雙倍後的值。
- `other`：魔法、掩護、力竭、臨時狀態等其他總修正。
- `mode`：普通、優勢或劣勢。
- `dc`：一般檢定的 DC；攻擊檢定代表 AC；先攻忽略。
- `note`：技能、武器或用途，只顯示而不自行推導規則。

面板必須預填所有已知數字。調整數值、切換優劣勢及再次擲骰都編輯原訊息。結果列出每顆 D20、採用哪顆、屬性修正、熟練加值、其他修正、完整算式與總值。

攻擊檢定的自然 20 自動命中並標示重擊；自然 1 自動失手。一般能力檢定與豁免不把自然 20／1 當成自動成功／失敗。

## 4. `/dd damage`

傷害骰使用 `NdM`，例如 `1d8` 或 `2d6`。固定修正分成 `ability`、`magic` 與 `other`。結果必須列出每顆骰、骰子小計、各修正來源和總傷害。

`critical:是` 時只把傷害骰數加倍；固定修正只加入一次。此工具不自動套用抗性、免疫、易傷或扣除目標 HP。

## 5. `/dd death`

死亡豁免面板保存於單次互動記憶體 20 分鐘，不寫入永久團務資料：

- 10–20：一次成功。
- 2–9：一次失敗。
- 自然 1：兩次失敗。
- 自然 20：恢復 1 HP 並清除本面板的成功／失敗。
- 三次成功：穩定。
- 三次失敗：死亡。

每次擲骰、切換優劣勢與重設都更新同一面板。只有開啟面板的使用者可以操作。

## 6. 角卡、升級面板與選項查詢

`/dd login` 支援「DND 5E 冒險者世界 v2」Google 試算表的 `角色卡` 工作表。來源須開啟「知道連結的任何人可檢視」。骰塔讀取角色名稱、總等級、種族、背景、最多四個職業／分支、六項能力、豁免、技能、HP、模板防禦值、先攻、熟練與角卡特性。`/dd sheet` 以本人限定的私密分頁面板查看；`/dd sheet-sync` 重讀來源；`/dd logout` 刪除綁定。

來源試算表永遠唯讀。網址、快取與 Discord 角色選擇保存在該玩家與 Bot 的 Discord 私訊附件，不寫入 Render 磁碟、GitHub 或 Bot 擁有者私訊，也不直接回寫 Google Sheet。

`/dd growth` 是主要升級流程。`class`、升到的 `level`、`subclass`（可選）、`species`、`background`（可選）與 `version` 可在指令先填；全部角色欄位也能在面板按「調整角色」後手動修改。`species` 是自由文字欄位，不限制在內建選單；`/dd build` 的 `species` 亦同。已綁角卡時，省略的職業、等級、分支、種族與背景會自動預填，但使用者輸入永遠優先。預設讀取 2014 進程；手動選 2024 或在面板切換才使用新版。

升級面板只呈現**升到目標等級的新增內容**，不把 1 級至目前的全部能力重複貼出。至少包含：

- 本級新取得的核心職業能力與已選分支能力。
- 職業表在本級發生的變化，例如熟練加值、資源數、已知／準備法術數與法術位。
- 本級開放的新法術環級。
- 種族在該角色等級解鎖或提升的特性；1 級另提示套用種族與背景的起始利益。
- 必須處理的選擇，例如職業分支、屬性值提升／專長、戰鬥風格、專精、超魔法、魔能祈喚、武器精通、戲法與法術。
- SRD 未收錄的種族、背景或分支只保留名稱並提示來源不足，不臆造規則。

面板只有開啟者可操作，保存 20 分鐘並更新原私密訊息。按鈕可切換「本級摘要」「可用法術」「專長」「職業分支」及版次；長內容在同一訊息分頁。面板不直接替玩家做選擇，也不回寫 Google Sheet。選定後仍可用 `/dd choose` 保存到 Discord 角色設定。

`/dd build` 保留為相容舊流程，用來查看從 1 級累積至指定等級的核心與分支能力；新的逐級升級引導、網站情境和說明一律以 `/dd growth` 為主。

`/dd spell` 支援單一法術中英文名稱查詢，或依職業、0–9 環、學派與版次過濾。單項資料卡列出中英文名稱、環階、學派、儀式、施法時間、射程、V／S／M 構材、材料說明、持續時間、專注、豁免／攻擊、傷害、完整 SRD 效果、升環、可用職業與來源。2014 收錄 319 個 SRD 法術，2024 收錄 339 個。

`/dd feat` 支援名稱、分類與版次；2014 SRD 僅公開一項專長，2024 SRD 公開 17 項。`/dd class` 展開核心職業、SRD 分支、生命骰、豁免、逐級能力與職業表欄位；兩版各含 12 個核心職業及 12 個 SRD 分支。`/dd species` 展開種族／亞種特性；2014 有 13 筆，2024 有 9 筆。`/dd background` 展開技能、工具、裝備、專長等利益；2014 SRD 有 1 筆、2024 SRD 有 4 筆。這些數量只代表 SRD 公開內容，不假稱涵蓋所有付費出版物。

`/dd choose` 在綁定角卡後保存法術、專長、技能、特性／Buff 或職業分支；`action` 可選加入或移除。法術與專長必須先能由正式 CSV 詞條精確解析，避免把錯字當成角色選項。這些選擇保存在 D&D 角卡綁定附件中，重新同步角卡時會保留。

## 7. Help 與資料檔

Discord `/dd help` 與網站 `/rules?system=dnd` 共用以下資料：

1. `data/dnd_規則詞條.csv`
2. `data/dnd_生物.csv`
3. `data/dnd_職業.csv`
4. `data/dnd_工具.csv`
5. `data/dnd_世界觀.csv`
6. `data/dnd_srd_2014.json`
7. `data/dnd_srd_2024.json`
8. `data/dnd_zh_names.json`
9. `data/DND_SRD_LICENSE.md`

CSV 每列必須有 `key`、`aliases`、`category`、`kind`、`public_text`、`dm_quick_reference`、`related` 與 `source_basis`。D&D 的主持者是 DM，因此資料檔與使用者介面不得使用 CoC 的 `kp_quick_reference`／KP 稱呼；共用載入型別為了相容既有系統仍以 `kpQuickReference` 暫存主持人欄位。法術、專長與背景收在 `dnd_規則詞條.csv`，職業進程與職業能力收在 `dnd_職業.csv`；不另拆重複的專用 CSV。JSON 詳細資料由 `scripts/update-dnd-srd.mjs` 產生，5 份繁中 CSV 由 `scripts/update-dnd-csv.mjs` 更新。

使用者提供的主 CSV 是繁中詞條與種族介紹的主要文字來源；外部資料只補足數值、能力、法術細節、來源與缺漏內容，不覆蓋作者原文。匯入時以正規化後的 key 與 alias 合併同義詞條，保留一個主要顯示名稱，不產生重複詞條；2014 資料以完整繁中內容顯示，2024 資料保留繁中摘要與英文 SRD 校對文字，且兩版不可混用。

單一 Discord 詞條先以私密精簡卡顯示。職業、種族、背景與生物只列短介紹及特性名稱；使用者可從選單一次展開一項，避免長文刷屏。公開按鈕只會送出精簡摘要，不含 DM 的怪物 HP 面板或 `dm_quick_reference`。任何生物或玩家物種都可能被 DM 當作敵人／NPC，因此不以「玩家種族」分類阻擋怪物血量功能；有目前團務 DM 權限時，生物詞條提供「DM：怪物血量」私密面板。

怪物血量面板可選 1–20 的戰鬥等級與脆弱 d6、標準 d8、強韌 d10、首領 d12 體魄基準。1 級取骰面最大值，之後每級加入該骰的平均值（分別為 4／5／6／7）；DM 可用按鈕微調、手動輸入最後採用最大 HP，切換等級或體魄時保留本場調整。這是可編輯的跑團工具值，不宣稱是物種天生固定血量，也不修改玩家角卡；詞條有可明確解析的原 stat block HP 時只另列參考，不被建議值覆寫。面板只更新原本的私密訊息，沒有公開轉貼按鈕。公開網站同樣不得渲染 `dm_quick_reference`。

查詢「種族」「職業」「背景」「法術」「專長」或「生物」等大分類時，先列 2014 核心／常見建議，再列其他子分類與補充詞條；不能讓較偏門的世界設定子分類蓋過核心選項。

## 8. 網站

網站指令頁新增 D&D 分組與 `/commands/dnd`。指南提供「練習」與「講解」，並採用 [全域帶練介面](01_GLOBAL.md#223-指令欄位與網頁練習)：

- 逐個練習涵蓋所有 `/dd` 子指令，包括角卡、`/dd growth` 升級面板、相容的累積能力查詢，以及完整法術／專長／職業／種族／背景查詢。指南預設進入情境練習，包含調查到攻防、角色準備、先用升級面板確認本級選擇再選法術並同步角卡、解除角卡綁定，以及 HP 歸零後的死亡豁免。D20 情境可反覆調整數字、切換優劣勢與重擲。
- 說明 `ability`、`proficiency`、`other`、`mode` 與 `dc` 的填法。
- 詞條頁可切換 D&D 資料庫並顯示來源基準。

## 9. 驗收

- 普通、優勢與劣勢選骰正確。
- 各修正來源和總值完整顯示。
- 攻擊自然 20／1 正確覆蓋 AC 比較；能力檢定不誤套自動成敗。
- 重擊只加倍傷害骰，不加倍固定修正。
- 死亡豁免正確處理自然 1、自然 20、三成功與三失敗。
- Modal 帶入現值，所有面板操作編輯原訊息。
- D&D CSV 可合併搜尋且沒有重複 key、alias 或未解析的 related。
- D&D CSV 使用 `dm_quick_reference`；使用者提供的種族介紹不被補充資料覆蓋，同義 key／alias 只保留一個詞條。
- `/dd login` 能拒絕空白／不支援／非公開角卡；`/dd sheet` 不公開來源網址。
- `/dd growth` 能從角卡預填且手動欄位優先；未綁角卡或缺欄位時可從「調整角色」完成職業、等級、分支、種族與背景。`/dd growth` 與 `/dd build` 的種族欄位可自由輸入，不因內建資料不完整而阻擋流程。
- `/dd growth` 只列目標等級新增的核心／分支／種族能力、職業表變化、新法術環級與必選項目；切換摘要、法術、專長、分支、版次與分頁都更新原私密訊息。
- `/dd build` 保持相容，繼續列出截至指定等級的累積能力。
- `/dd spell` 與 `/dd feat` 可按分類列出並按中英文名稱展開。
- `/dd help term:種族` 等大分類優先顯示核心常見建議；長詞條先顯示精簡摘要，可在原私密面板逐項展開。
- 公開摘要與網站不含 DM 快速參考或怪物 HP；可戰鬥生物（含玩家物種）才顯示「DM：怪物血量」，只在私密面板依等級、體魄與手動調整計算本場最大 HP。
- `/dd spell term:人類定身術` 的詳細度包含施法時間、射程、構材、持續時間、效果、升環、職業與來源；`version:2024` 會切到新版而不混用。
- `/dd class`、`/dd species`、`/dd background` 可展開完整 SRD 能力；`/dd growth` 會合併目標等級的核心、分支與種族進程，`/dd build` 則保留累積檢視。
- `/dd choose` 只接受有效法術／專長名稱，並在角卡同步後保留 Discord 選擇。
- `/help`、`/help robot`、`/dd help`、網站指令頁、網站指南與詞條庫都能找到 D&D。
- 完整 `npm test` 通過後才可合併。
