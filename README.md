# TRPG Discord 骰子機器人

可直接執行的零第三方依賴 TypeScript 實作。需要 Node.js 24 以上；不需要 npm 安裝套件。

## 已實作功能

- `/r` 公開骰、`/sr` ephemeral 暗骰
- `NdM`、`dM`、`+ - * /`、一元正負號、巢狀括號及複數骰池
- `kh`、`kl`
- `r` 單次重骰、`rr` 持續重骰
- `!` 最大值爆骰、`!<條件>` 條件爆骰
- `> >= < <= == !=` 成功數及括號總值比較
- compact／verbose 顯示及所有骰值歷史
- 支援大型骰池（例如 `777d6`）與大型骰面；只保留避免單次請求耗盡程序資源的極端安全護欄
- `/table import` 多行訊息匯入 session
- `#1`、`#1-5` 範圍與 `@dice` 驗證
- `/table roll`、`list`、`show`、`delete`
- `/privacy` 直接查看資料保存方式
- CoC 7版 `/cc check`、`/cc sc`、單項／批次技能成長、本場成功技能清單、一般對抗與車卡擲骰面板
- 登記角卡後直接用 `pc 小雨 大家好` 發言；`/pc 角色名:小雨 呼叫詞:rain` 可改簡稱，角卡選單可選頭像。成功後移除原指令，不轉換普通聊天。可從公開角卡預覽選取儲存格／浮動圖片，跨伺服器使用。
- Double Cross 3rd `/dx check` 判定面板：支援 `10DX+5@8>=20`、預填後手動調整、逐顆骰值、Critical 鏈與完整加減算式；[網頁操作講解與模擬練習](https://dice-tower-bitbitjump-oregon.onrender.com/commands/dx3)
- D&D 5e `/dd check`、`/dd damage`、`/dd death`：2014 舊版為預設、2024 新版並存；另有 `/dd login` 角卡匯入、`/dd growth` 原訊息升級面板，以及 SRD `/dd spell`、`/dd feat`、`/dd class`、`/dd species`、`/dd background` 精簡卡與分項查詢
- DX3 團務閉環：公開／個人狀態、行動值、登場侵蝕、戰鬥面板、Combo 保存與使用、Lois／Titus、傷害骰及 Backtrack
- `/help`、`/help robot`、`/cc help`、`/dd help` 與 `/dx help` 分層說明；各系統詞條支援分類、別名、近似搜尋與公開按鈕
- `/trpg session` 可選 CoC 7版或 DX3；另有持有物、recap 白板、分流 Thread 與 `/save` JSON 備份
- guild 資料隔離、Discord 伺服器內持久化及同名表明確覆寫
- Discord Gateway 斷線重連、session resume 及 rate-limit 基本處理
- Render 免費主機喚醒頁與 `/healthz` 上線狀態
- 原本同一隻骰塔的 Cloudflare Worker `/wake` 指令入口；網站喚醒並行保留（見 `wake-worker/`）
- 已核准伺服器可用 Cloudflare 常駐文字骰，例如在頻道直接輸入 `2d6`（見 [文字骰部署](text-roll-worker/README.md)）
- `/cc sheet` 私密角卡選單：分頁查詢自己的屬性、技能與成功門檻；與 `/cc create` 骰組完全獨立
- `/cc heal firstaid|medicine|recovery`：治療、瀕死穩定與經遊戲時間確認的自然恢復／重傷週檢
- `/cc time day|hour|minute`：遊戲時間、MP 恢復、SAN 日基準與瘋狂持續時間；不依現實時間背景觸發
- 戰鬥公開準備／行動面板：三格個人武器、DEX 順序、延後、反擊／閃避、槍械故障與發射計數、Build 戰技、臨時 NPC
- 追逐面板：一次性速度檢定、地點、AP、障礙、花 AP 換獎勵骰與傷害串接
- 公開與 KP 秘密效果的新增、修改、刪除／轉公開；秘密效果觸發只公開資源數值結果
- 失敗檢定的 Luck 門檻選擇與獨立確認，保留原骰；使用 Luck 不給成長標記
- 症狀自選／實骰、獨立發作與臨時性瘋狂持續時間、恐懼／躁狂 1D100 後續表
- 真人使用 Discord 指令、按鈕或有效訊息時更新 Render Web 活動時間；不做排程保活，停止操作後仍正常休眠
- Discord OAuth 管理員身分驗證、擁有者私訊核准與核准前禁止安裝
- 完整機器人網站：首頁可喚醒 Bot，另有公開指令說明與 Discord 登入管理中心
- TRPG 五癮檢測：34 題跑團偏好問卷、五圍雷達圖、特別在意事項、身份組配色、總覽／分區 PNG 匯出及 Discord 帳號分開保存（[設計與匯出規格](docs/04_TRPG_PROFILE.md)）
- 網頁骰表管理：只列出本人仍是成員且 Bot 已加入的伺服器；一般成員即可新增、查看、編輯／改名、下載及刪除該 guild 的骰表
- Render 80% 私訊警告、95% 頻道通知與自動暫停
- 可直接由 GitHub Repo 使用 `render.yaml` 部署

## 專案結構

```text
src/
  lexer.ts                 Tokenizer
  parser.ts                遞迴下降 parser 與 AST
  evaluator.ts             骰式求值、完整 trace、資源限制
  engine.ts                批次執行及 Discord 文字格式
  discord/                 Gateway、REST、Slash Command 與事件處理
  dx3/                     DX3 判定、團務狀態與互動面板
  dnd/                     D&D 5e 判定、互動面板與網站練習
  tables/                  骰表解析、匯入 session、持久化
test/                      Node 內建測試
data/COC_規則詞條.csv       CoC Help 的 13 欄詞條資料
data/DX3_規則詞條.csv       DX3 Help 與網站共用詞條
data/dnd_規則詞條.csv        D&D 規則、角色選項、法術、專長、生物、工具與世界觀單一繁中詞條庫
docs/03_DX3.md             DX3 指令、規則與驗收規格
docs/04_DND.md             D&D 版本、指令、資料與驗收規格
```

## Discord 準備

1. 在 Discord Developer Portal 建立 Application 及 Bot。
2. 在 Bot 頁面開啟 **Message Content Intent**。用於辨識完整的單行文字骰，以及由 `/table import` 或 `/trpg note recap` 啟動的限時單次訊息擷取。
3. 邀請 Bot 時授予下列能力：
   - `bot`
   - `applications.commands`
   - Manage Channels（首次匯入時建立該伺服器的隱藏資料頻道）
   - View Channels
   - Send Messages
   - Attach Files
   - Read Message History
   - Create Private Threads、Manage Threads、Send Messages in Threads（團務分流）
4. 複製 `.env.example` 為 `.env`，填入：

   ```dotenv
   DISCORD_TOKEN=你的_Bot_Token
   DISCORD_APPLICATION_ID=你的_Application_ID
   DISCORD_CLIENT_SECRET=你的_OAuth2_Client_Secret
   DISCORD_OWNER_USER_ID=你的_Discord_使用者_ID
   PUBLIC_URL=https://你的服務.onrender.com
   DISCORD_OAUTH_REDIRECT_URI=https://你的服務.onrender.com/oauth/callback
   DISCORD_GUILD_ID=測試伺服器_ID
   PORT=10000
   BOT_DISPLAY_NAME=TRPG 骰子機器人
   RENDER_API_KEY=你的_Render_API_Key
   RENDER_SERVICE_ID=你的_Render_Service_ID
   ```

   `DISCORD_GUILD_ID` 建議在開發期設定，guild commands 幾乎立即更新。正式全域註冊時移除此變數。

請勿提交 `.env`；它已列入 `.gitignore`。

## 免費部署：GitHub + Render

完整步驟與驗收見 [部署規格](docs/00_DEPLOYMENT.md)。CoC、DX3 與 D&D 詞條隨 `main` 一起部署。可用 `/cc help term:年齡調整`、`/dx help term:Critical`、`/dx check expression:10DX+5@8>=20`、`/dd help term:優勢` 與 `/dd check` 驗證；`/dx combat` 可直接開獨立戰鬥。要追蹤整團的 DX3 角色狀態，使用 `/trpg session start system:Double Cross 3rd` 後開 `/dx status`。詳細內容見 [DX3 規格](docs/03_DX3.md)與 [D&D 規格](docs/04_DND.md)。

1. 把本專案提交到一個 GitHub Repo。GitHub 只保存程式碼，不保存任何伺服器或使用者資料。
2. 在 Render 選擇 **New → Blueprint**，連接該 Repo。Render 會讀取根目錄的 `render.yaml`。
3. 建立時填入兩個 Secret：
   - `DISCORD_TOKEN`
   - `DISCORD_APPLICATION_ID`
   - `DISCORD_CLIENT_SECRET`
   - `DISCORD_OWNER_USER_ID`
   - `RENDER_API_KEY`（選填；若要啟用 80%／95% 額度保護才需要）
   - `RENDER_SERVICE_ID`（選填；同上）
4. 套用 Blueprint。Bot 連上 Discord 後會先比對既有 Slash Commands；只有結構有變更時才背景同步，因此合併含 `/dx` 的版本後會沿用原 Application 註冊新指令，也可用 `npm run register` 手動同步。
5. Render 會自動提供 `RENDER_EXTERNAL_URL`，不必手動填 `PUBLIC_URL`。部署完成後，開啟 Render 提供的 `.onrender.com` 網址；頁面會顯示主機啟動中或 Discord Bot 已上線，並提供邀請與管理按鈕。

在 Discord Developer Portal 的 OAuth2 Redirects 加入 `PUBLIC_URL/oauth/callback`。申請人會先以 Discord 登入；網頁只列出其擁有管理權限的伺服器。機器人擁有者本人可完成首次安裝，其他人則必須等待擁有者在 Discord 私訊中按「同意」。

一般部署不必另設 `DISCORD_OAUTH_REDIRECT_URI`。只有搬遷主機、且 Discord 尚未加入新網址時，才暫時把它設為已登記的舊回呼網址，並讓舊網址執行 `node src/oauth-callback-proxy.ts`、以 `OAUTH_PROXY_TARGET` 指向新服務；完成 Developer Portal 遷移後應移除此過渡層。

網站首頁提供 Bot 狀態、邀請申請、公開指令說明與「使用 Discord 登入並管理伺服器骰表」。安裝 Bot 仍限具管理權限者申請，但管理頁允許該伺服器的所有成員使用。成員可直接新增、查看、編輯／改名、下載及刪除骰表；新增與修改沿用 `/table import` 的完整格式驗證，並以單次 guild 資料更新寫入。管理 session 保存於一小時有效的 HttpOnly 簽章 Cookie；若手機 WebView 不接受 Cookie，則改用只保存在 Render 記憶體的一小時短效隨機代碼，不把 Discord 身分資料放進網址。每次操作都會檢查 OAuth 確認的 guild 成員身分及 Bot 核准狀態。網頁不建立持久化資料庫，所有骰表仍直接讀寫各 guild 自己的 `dice-bot-data` 頻道。

Discord Gateway 採延遲啟動：單純進入管理頁或指令頁只會喚醒 Web Service，Bot 仍保持離線，並以 Discord REST 讀寫骰表。開啟首頁、按「喚醒機器人」或原骰塔的 `/wake` 都可呼叫 `/api/wake` 讓 Bot 連上 Gateway；HTTP 接收到有效一般指令也會啟動 Gateway。Cloudflare 只在真人呼叫時轉送，不排程保活、不新增第二隻機器人。

若設定 Render API Key，機器人每 5 分鐘及執行指令前檢查自身服務的當月執行時間。約 600 小時（80%）時私訊擁有者，約 712.5 小時（95%）時通知最後使用頻道並呼叫 Render Suspend API。`.github/workflows/resume-render.yml` 會於每月 1 日嘗試重新啟動服務；需在 GitHub Actions Secrets 設定同名 `RENDER_API_KEY` 與 `RENDER_SERVICE_ID`。

這個設定不使用付費保活。Render 免費 Web Service 閒置後會休眠；下次開啟任一網站頁面會先喚醒 Web Service，首頁或 Discord `/wake` 可再喚醒 Discord Bot。免費方案的時數、流量與冷啟動限制仍以 [Render 官方說明](https://render.com/docs/free) 為準。

## 執行

先註冊指令：

```powershell
node src/register-commands.ts
```

啟動 Bot：

```powershell
node src/main.ts
```

執行測試：

```powershell
node --test
```

## 使用範例

```text
/r expression:4d6kh3*5
/r expression:4d6rr<=1 display:verbose
/r expression:1d6!
/r expression:10d6>=5
/r expression:(4d6kh3+2)>=15
/sr expression:1d20+5
```

骰塔醒著時，也可以在伺服器頻道直接傳 `2d6`、`6 4d6kh3` 或 `(2d6 + 3) * 2 # 傷害`。整則訊息須是單行骰式（可加次數與 `#` 註解），結果在原訊息下公開回覆；暗骰仍用 `/sr`。普通聊天不觸發、不延後休眠；睡著時先用 `/wake` 或首頁喚醒，不會補讀歷史訊息。

匯入骰表：

```text
/table import name:狂野法表
```

接著由同一使用者在同一頻道貼上：

```text
@dice 1d100
#1 效果 A
#2-5 效果 B
#6-100 效果 C
```

使用：

```text
/table roll name:狂野法表
```

## 資料保存與隱私

- GitHub Repo 與 Render 檔案系統不保存任何伺服器骰表。
- TRPG 五癮檢測的填答進度會保存在瀏覽器本機；使用者按下「儲存至 Discord」後，最新 JSON 才保存在該使用者與 Bot 的私訊附件，可由問卷頁刪除。
- 某個 guild 首次成功匯入骰表時，Bot 會在該 guild 建立 `dice-bot-data` 隱藏文字頻道。
- 頻道覆寫預設拒絕 `@everyone` 查看，只允許 Bot 讀寫；Discord 伺服器擁有者仍保有自己伺服器資料的最終控制權。
- 骰表以 JSON 附件版本存在自己的 guild，其他 guild 無法查詢。
- Bot 不持久化一般擲骰、暗骰結果、聊天內容或使用者操作紀錄。
- 骰表資料不保存建立者 ID、更新者 ID、操作時間或匯入行號。
- 成功寫入新版骰表後，Bot 會移除自己先前的舊版資料訊息，不保留操作版本歷史。
- `/table import` 只有在伺服器成員開啟 5 分鐘 session 後，才會讀取該使用者在同一 guild、同一頻道的訊息；成功或取消後立即停止等待。
- 本機單元測試仍使用 `data/` JSON adapter，但正式入口 `src/main.ts` 不會使用它。

## 安全說明

- 骰式不使用 `eval` 或動態程式執行。
- 正式擲骰使用 `node:crypto.randomInt`。
- 使用者無法指定 seed。
- Discord 訊息停用 allowed mentions；骰表中的 `@everyone`、`@here` 也會被中和。
- 該伺服器成員皆可 `import`、`replace`、`delete`；只有邀請／安裝 Bot 要求 Discord 的 Manage Guild、Administrator 或 Guild Owner 身分。
- 骰表解析失敗時不寫入資料，匯入 session 仍保留到逾時，供使用者修正後重貼。
- Render 日誌不輸出骰值、暗骰、匯入原文或 Discord 訊息內容。
