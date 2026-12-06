# 00 — 部署規格

## 1. 文件邊界

`00` 包含：

- GitHub 與 Render 部署
- Cloudflare 的喚醒入口與常駐文字骰
- CoC Help 隨部署載入的資料檔與驗收
- Discord Application、Bot、Gateway Intents 與權限
- OAuth 安裝申請及擁有者核准
- 全域環境變數
- Render 休眠、80%／95% 額度保護
- 部署所需的 Discord 權限、資料存放位置與日誌安全限制

`01_GLOBAL.md` 定義所有 TRPG 系統共用的 Bot 行為，包括資料生命週期、scope、Help、團務共用功能，以及骰子／自訂骰表。

- `/r`、`/sr`
- 骰式 DSL、重骰、爆骰、成功數與顯示格式
- `/table import`、`roll`、`list`、`show`、`delete`
- 自訂骰表格式、驗證、匯入與使用

各系統文件，例如 `02_COC.md`、`03_DX3.md`、`04_DND.md`，負責：

- 該系統專用指令
- 該系統規則詞條內容
- 詞條 aliases、related、GM／KP 快速參考
- 該系統特有判定與顯示規則

`00` 只定義部署、安裝、執行環境，以及功能運作所需的權限與基礎設施，不定義使用者功能的互動流程。全域功能與共用顯示規則以 `01_GLOBAL.md` 為準；各 TRPG 系統差異以對應系統文件為準。

## 2. 部署架構

```text
GitHub Private Repository
  ├─ main → Render Free Web Service（網站、一般互動、CoC Help）
  ├─ wake-worker/ → Cloudflare Workers / Queues Free（Discord 指令入口）
  └─ text-roll-worker/ → Cloudflare Workers / Durable Objects Free（文字骰）

Discord → 喚醒 Worker → Render /api/interactions 或 /api/wake
Discord Gateway → 常駐文字骰 Worker → 回覆原文字骰訊息
Render → 以簽章同步已核准伺服器 ID → 常駐文字骰 Worker
Discord 私訊及各 guild 隱藏頻道 → 安裝核准、角卡綁定、骰表及團務資料
```

### 2.1 GitHub

- Repository 預設 Private。
- 保存程式碼、測試、規格、部署描述與靜態 Help 資料。CoC 與 Pulp 詞條分別使用 [`data/COC_規則詞條.csv`](../data/COC_規則詞條.csv) 和 [`data/PULP_規則詞條.csv`](../data/PULP_規則詞條.csv)，隨 Git commit 部署，於啟動時載入。Pulp 啟動時會共用 CoC CSV 的武器分類，擴充 CSV 僅維護 Pulp 差異，不另複製武器預設。煤氣燈與瘋狂表各用自己的 JSON。
- 正式 Render 自動部署 `main`；Cloudflare Worker 有自己的設定與發布流程。只更新詞條、文件或 Render 程式時，只需推送 GitHub 並驗證 Render 新版。
- 不提交 `.env`、Token、Client Secret、Render API Key、日誌或 guild 資料。

### 2.2 Render

- 使用 Free Web Service。
- 允許閒置後休眠，不使用保活服務。
- Discord Gateway 是服務主動連出的連線，使用者操作不一定會被 Render Web 入口計為入站活動；收到真人 Interaction 或有效訊息時，Bot 應以公開 Web URL 送出一次受限流的活動觸發。不得建立排程或無人操作時的循環保活，最後一次真人操作後仍須進入正常閒置倒數。
- 不使用付費資料庫或 Persistent Disk。
- Ephemeral filesystem 不作為永久資料庫。
- 目前公開站與網頁喚醒入口為 [Oregon 主站](https://dice-tower-bitbitjump-oregon.onrender.com/)。站內「喚醒機器人」直接開啟主站首頁。舊站保留原 OAuth 回呼轉送用途。CoC 指令和模擬練習使用主站的 [帶團指南](https://dice-tower-bitbitjump-oregon.onrender.com/commands/coc)。
- 骰子 Bot 使用獨立 Hobby Workspace，不與卡牌 Bot 共用免費時數。
- 不加入付款方式。

### 2.3 Discord

- Discord 是互動平台，也是 guild 自訂骰表的保存位置。
- 每個 guild 的資料互相隔離。
- Bot 擁有者私訊只保存最少量的安裝核准資料。
- CoC 角卡綁定以 Discord User ID 為主鍵，保存於該使用者與 Bot 的私訊附件，不放進擁有者私訊，也不因 guild 分成多份。

## 3. Discord 全域設定

### 3.1 必要識別與秘密

部署者需要：

- Application ID
- Bot Token
- OAuth2 Client Secret
- Bot 擁有者 Discord User ID

秘密不得出現在 GitHub、公開訊息、規格文件或 Render Logs。

### 3.2 Gateway Intents

需要：

- Guilds
- Guild Messages
- Message Content Intent

Message Content Intent 用於辨識整則訊息是否為文字骰式，以及兩種明確啟動的短期擷取：`/table import` 後的下一則多行訊息、`/trpg note recap` 後的下一則多行團務筆記。擷取綁定 user、guild、channel，預設 5 分鐘逾時。普通聊天不進行內容分析、不保存、也不觸發延後休眠；不回補離線期間的訊息。

### 3.3 Bot 權限

需要：

- View Channels
- Send Messages
- Read Message History
- Attach Files
- Manage Channels
- `bot` scope
- `applications.commands` scope

Manage Channels 只用於建立 guild 自己的 `dice-bot-data` 隱藏資料頻道。

### 3.4 OAuth2 Redirect

Discord Developer Portal 必須加入：

```text
https://<render-service>.onrender.com/oauth/callback
```

Discord Developer Portal 登記的 URI 必須與實際送給 Discord 的 `redirect_uri` 完全一致。一般部署使用主站的 `/oauth/callback`；搬遷時可用 `DISCORD_OAUTH_REDIRECT_URI` 指定已登記的舊回呼網址，再由舊服務依 README 的搬遷設定轉送。

## 4. 安裝申請與核准

### 4.1 申請資格

申請頁先使用 Discord OAuth：

```text
identify guilds
```

只列出申請人符合下列至少一項的 guild：

- Guild Owner
- Administrator
- Manage Guild

一般成員不得提出申請。

### 4.2 擁有者私訊

Discord Developer Portal 的「安裝連結」使用自訂 URL，指向正式站的 `/oauth/start?mode=install`。使用者從 Discord 的「新增應用程式」進入時，會走同一個網站申請流程。

朋友在網站送出申請時，Bot 私訊擁有者：

- 申請人 Discord 顯示名稱
- Discord username
- User ID
- Guild 名稱
- Guild ID
- 「同意」按鈕
- 「不同意」按鈕

只有 `DISCORD_OWNER_USER_ID` 能操作按鈕。

### 4.3 同意／不同意

同意：

- 將 guild 標記為 approved。
- 原申請頁顯示最終安裝按鈕，由申請人到 Discord 完成授權。
- 安裝連結使用 `guild_id` 鎖定目標 guild，禁止改選。
- 擁有者的私訊核准按鈕沒有申請等待期限。申請人可關閉原頁，日後用原 Discord 帳號登入並選同一 guild，續看待審進度或完成已核准的安裝。查詢網址有效 48 小時，重新登入可取得新的查詢網址。

不同意：

- 將申請標記為 denied。
- 不提供最終安裝按鈕。

先前產生的直邀連結仍可能由 Discord 完成安裝。未核准 guild 的骰塔功能維持鎖定，Bot 在確認核准紀錄已載入後會退出，包含休眠期間加入而在重連時出現的 guild。

### 4.4 首次安裝例外

Bot 尚未加入任何 guild 時，Discord 可能阻止它主動私訊擁有者。因此：

- 申請人等於 `DISCORD_OWNER_USER_ID` 時可自動通過首次申請。
- Bot 加入擁有者的第一個 guild 後建立私訊控制紀錄。
- 此例外不適用朋友。

### 4.5 安全要求

- OAuth state 必須有短效期限、安全簽章，並與安全 Cookie 綁定以防 CSRF。
- 核准 token 必須簽章，禁止竄改 user ID、guild ID 或狀態。
- 非擁有者點擊核准按鈕時必須拒絕。
- 核准紀錄只保存 user ID、guild ID 與 pending／approved／denied 狀態。

## 5. 全域環境變數

| 變數 | 必要 | 說明 |
|---|---:|---|
| `DISCORD_TOKEN` | 是 | Bot Token |
| `DISCORD_APPLICATION_ID` | 是 | Application ID |
| `DISCORD_PUBLIC_KEY` | 使用 HTTP 互動入口時 | 驗證 Discord 簽章的公開金鑰 |
| `DISCORD_CLIENT_SECRET` | 是 | OAuth2 Client Secret 及簽章秘密 |
| `DISCORD_OWNER_USER_ID` | 是 | 唯一能核准安裝的 User ID |
| `PUBLIC_URL` | Render 可省略 | 公開根網址；可使用 `RENDER_EXTERNAL_URL` |
| `DISCORD_OAUTH_REDIRECT_URI` | 否 | 要覆寫時填已登記的完整 HTTPS 回呼，預設為公開網址加 `/oauth/callback` |
| `DISCORD_GUILD_ID` | 否 | 開發期測試 guild；正式環境移除 |
| `PORT` | 否 | HTTP port，預設 10000 |
| `BOT_DISPLAY_NAME` | 否 | 網頁顯示名稱 |
| `CLOUD_TEXT_ROLL_WORKER_URL` | 啟用跨伺服器文字骰時 | 常駐文字骰 Worker 的 HTTPS 根網址 |
| `CLOUD_TEXT_ROLL_CHANNELS` | 否 | 初次同步前的試跑頻道清單，格式為 `guildId/channelId` |
| `RENDER_API_KEY` | 建議 | 查詢 Metrics 及暫停服務 |
| `RENDER_SERVICE_ID` | 建議 | 目標 Render Service ID |

正式秘密分別放在使用它的服務：Render Environment、常駐文字骰 Worker 的 Secret，以及每月恢復流程的 GitHub Actions Secrets。喚醒 Worker 使用 Application ID 和 Public Key 驗證互動。`.env.example` 只列變數與示例值。

Gateway 進入 READY 後，Bot 會讀取目前 Slash Commands 並與程式內定義比較；只有結構不同時才執行 bulk overwrite。這可讓部署後的新增／選填參數自動生效，同時避免每次免費主機喚醒都重送相同指令。

## 6. 免費額度保護

### 6.1 基本策略

- 骰子 Bot 使用獨立 Render Workspace。
- Workspace 內免費 Web Service 共用時數。若保留舊網址的轉址服務，也要在 Render Dashboard 檢查 Workspace 總用量；自動門檻只量測設定的主服務。
- 不使用 UptimeRobot、定時 Ping 或其他保活。
- 休眠期間不消耗免費 instance hours。
- 不綁付款方式，超額時接受服務暫停。

### 6.2 80%

當月用量約達 80%（600／750 小時）：

- 立即私訊 Bot 擁有者。
- 同一月份只通知一次。
- 不通知其他 guild。

### 6.3 95%

當月用量約達 95%（712.5／750 小時）：

1. 在最後使用 Bot 的頻道傳送：

   ```text
   抱歉，額度滿了，我們下個月再繼續
   ```

2. 私訊 Bot 擁有者。
3. 呼叫 Render Suspend Service API。
4. 停止 Discord Gateway。
5. 同一月份不得重複洗訊息。

若沒有可用的最後活動頻道，只私訊擁有者後暫停。

80%／95% 門檻需要設定 `RENDER_API_KEY` 和 `RENDER_SERVICE_ID`，且只控制 Render 主服務。常駐文字骰用 Cloudflare 帳號自己的免費額度，Render 暫停時仍可獨立回覆。各平台的用量以 [Render Free](https://render.com/docs/free)、[Workers](https://developers.cloudflare.com/workers/platform/pricing/) 與 [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) 的帳號用量為準。

### 6.4 下月恢復

- GitHub Actions 每月 1 日呼叫 Render Resume Service API。
- Repository Secrets：`RENDER_API_KEY`、`RENDER_SERVICE_ID`。
- 自動恢復失敗時允許手動 Resume。

## 7. HTTP 與 Gateway

### 7.1 首頁

顯示：

- Bot 名稱
- Gateway 是否 Ready
- Render 休眠與冷啟動說明
- 申請安裝按鈕
- 基本指令摘要
- 指令頁 `/commands`、全域練習 `/commands/global`、CoC 指南 `/commands/coc`、DX3 指南 `/commands/dx3`、D&D 指南 `/commands/dnd`，以及獨立的公開詞條查詢 `/rules`。指南與練習入口須可直接開啟，練習與資料規則見 `01_GLOBAL.md`。網頁與 Discord 的 `/cc help` 共用同一份詞條索引，網頁顯示詞條正文及可展開的靜態 KP 快速參考。Discord 公開按鈕只發送一般規則與相關詞條。
- Discord 戰鬥的怪物與武器範本、網站規則和 CoC 練習的武器選項，都從同一份 CoC 詞條 CSV 建立。武器沿用通用 13 欄並增設 11 個可選欄位，完整定義見 `02_COC.md` 11.0。新增或調整資料只需修改 CSV 並部署主服務，不另修改 JS／JSON 預設。啟動時會驗證欄位和武器 ID，並重新生成索引與練習資料，已登記裝備不覆蓋。
- CoC 帶團指南的練習在瀏覽器執行，使用練習用角色和怪物。公開頁面不會將操作送到 Discord 或改動伺服器團務。發布後可從「從開團到收團」驗證報名面板，從「戰鬥準備、攻防與增援」驗證怪物搜尋與原訊息更新。

### 7.2 `/healthz`

至少回傳：

```json
{
  "ok": true,
  "gateway_ready": true,
  "user": "BotName",
  "uptime_seconds": 123
}
```

不得回傳任何秘密、User ID、Guild ID 或骰表資料。

部署驗證可另回傳 `revision`，內容僅限 Render 的 `RENDER_GIT_COMMIT` Git commit hash；非合法 hash 或本機未設定時回 `null`。它用於確認實際運行的是哪一版程式，不包含登入／授權資料。

### 7.3 Gateway

- 實作 heartbeat、ACK、session resume 與 reconnect。
- 可恢復時 Resume，不可恢復時 Identify。
- 重連採指數退避及 jitter。
- 致命錯誤不得無限重連。
- `GUILD_CREATE` 在冷啟動也可能針對既有 guild 觸發。就緒後使用同一份核准紀錄檢查名單，已核准的 guild 直接保留，也不重送申請私訊。

### 7.4 Discord `/wake` 入口（原本同一隻骰塔）

部署換程序時不能只靠主程式記憶體保存喚醒意圖。既有文字骰 DO 以 HMAC 保護的 `POST /runtime-activity` 保存「最後使用時間」及「主服務有效啟用時間」，不保存歷史；讀取狀態不續期。主程式啟動時只在最後有效使用仍在 15 分鐘內時接續啟動 Gateway。真人操作續期；背景同步、健康輪詢及心跳不續期。文字骰只在主服務原本活躍時敲公開健康網址延後 Render 閒置，不另設 Render cron 保活。

`/wake` consumer 即使健康回覆已 READY，也要送一次 `POST /api/wake` 更新目前啟用時間，避免剛好讀到部署前的舊程序便略過喚醒。等待期間若 revision 變更或 uptime 回退，重新送喚醒；所有等待仍有既定時限。網站喚醒保留。

### CoC 聊天簡寫與發佈順序

- 文字骰 Worker 的 `RENDER_PUBLIC_URL` 指向 Oregon 主站，Render 的 `CLOUD_TEXT_ROLL_WORKER_URL` 指向既有文字骰 Worker。沿用現有 Secret；不新增機器人或付款方案。
- 僅 `cc <技能或數值> [加減值]`、`sc [理智] <成功/失敗損失式>` 會經 HMAC 簽署轉送 `/api/coc-shortcut`。使用現有 Bot Token 作簽署金鑰，Token 本身不在請求中傳送。一般聊天、Bot／Webhook、歷史訊息、關閉的頻道不轉送。正式 Worker 停用操作紀錄。
- 冷啟動先有限等待唯讀 `/healthz`，主程式可處理後才傳送一次真正操作；不重送結果不明的修改。主程式驗證簽章、來源訊息時效及核准伺服器，按來源訊息 ID 去重。Discord 回覆使用相同 nonce，後續編輯同一則訊息。
- 本次先部署文字骰 Worker（保留 Secret、原有 vars、明確設 `DICE_GATEWAY_MODE:live` 及 `RENDER_PUBLIC_URL`），再部署 Render 與喚醒 Worker。兩邊更新中不啟用第二條重複擲骰路由。先 dry-run 及本機測試，再核對實機 revision、常駐 Gateway 與喚醒健康狀態。
- 文字骰 Worker 設定 `durable_objects.code_update_strategy.mode = immediate`，使用支援此設定的 Wrangler 4.171.0 或更新版；舊工具不能作為成功驗收依據。Cloudflare 預設可延後常駐物件換版，發佈完成不代表現有 WebSocket 已用新程式。部署後須確認 `/healthz` 回報程式內的 `version` 及 `ready:true`，不能只看部署版本 ID。[Cloudflare 官方說明](https://developers.cloudflare.com/changelog/post/2026-10-30-durable-objects-deferred-code-updates/)
- 真實 Discord 驗收由使用者自行測：休眠後 `/wake` 原訊息變已上線；不用 `/wake` 傳 `cc 偵查 -50`、`sc 0/1d6` 與 `sc 70 0/1d6`；持續操作超過 15 分鐘仍可用；停止後才休眠。不能將 mock 或後端握手當成完成這些驗收。

#### 互動入口細節

`/pc` 設定及 `pc 呼叫詞 發言` 沿用同一個 Application。常駐文字入口只辨識這個明確前綴，再經既有 HMAC 簡寫橋送到 Render；不轉送普通聊天。文字 Worker 程式健康版本為 2.1.0。仍須先部署 Worker（保留 live／Secret／立即換版策略），再部署主程式及核對 Gateway 與指令結構。

新版邀請權限含「管理 Webhook」及「管理訊息」。既有伺服器不會自動提高 Bot 權限，也不重新邀請或繞過擁有者核准；管理員可在要使用的頻道授權。執行 pc 前即時檢查有效角色及頻道覆寫（短期快取），不足時保留原文、不建立角色副本。原有文字骰、角卡及各系統工具不要求這兩個額外權限。

Webhook 權杖只取自 Bot 自己擁有的 Webhook，僅短期存在程序記憶體，不寫資料附件、操作紀錄或 GitHub。角色設定與圖片來源存在本人私訊，Google 頭像僅匿名讀取公開工作表標記；不新增 Google OAuth 授權，也不修改模板。實際 Discord 訊息替換由使用者測試，部署驗證不送出、刪除或代言使用者的真實訊息。

- 程式位置：`wake-worker/`。使用原本同一個 Discord Application，不建立第二隻 Bot、不要求伺服器重新邀請。把原骰塔的 Interactions Endpoint 指向 Cloudflare Worker；因 Discord 接收方式互斥，所有指令、按鈕、選單及 modal submit 改由此 HTTP 入口轉送。Gateway 保留給伺服器事件與限時訊息匯入。
- Worker 驗證 Discord Ed25519 簽章，接收 `/wake` 後私密回覆「已收到喚醒請求」，並將一次性請求放入 Cloudflare Queue。
- Queue consumer 先對主服務 `GET /healthz` 觸發 Render 冷啟動，再呼叫 `POST /api/wake` 讓 Bot 啟動 Gateway。POST 被接受後須在同一個 Queue 嘗試的剩餘時限內短輪詢 `/healthz`，確認 `gateway_ready: true` 後編輯原本的私密回覆為「骰塔已上線」；不得因 POST 後第一次健康檢查仍未 READY 就直接白等下一次退避重試。時限內仍未確認才重試，最終失敗則更新原訊息並提供網站連結。
- 每批共用一次喚醒及查驗流程，最長 85 秒。未就緒最多退避重試 2 次，每次間隔 20 秒。工作超過 4 分鐘就停止處理。無排程保活。
- Queue 只暫存請求時間及 `/wake` 編輯原回覆需要的短效權杖，消費後移除。一般互動喚醒沒有回覆權杖入列。Worker 停用 invocation logs，無永久 Discord Bot Token／OAuth Client Secret，也無角色卡、骰值、聊天或玩家名單入列。
- 一般互動原樣轉送 `/api/interactions`，Render 再次驗證 Ed25519、Application ID、snowflake 時間及短送達期限，立即回空 202，再沿用現有 REST callback（含 modal／私密旗標／defer）。不得在 Worker 一律 defer 而破壞彈出表單。
- 冷啟動或過期時不得排隊／重播一般指令；只排喚醒。網路中斷可能無法確認送達，回覆必須提醒先確認結果，不可假稱原操作未執行並鼓勵重複修改。
- Render 的 `DISCORD_PUBLIC_KEY` 使用原 Application 的 Public Key（非秘密）；本專案原骰塔 ID 附有公開驗證鍵 fallback，其他自行部署者必須改填自己的 key。兩端均拒絕偽造、過期及其他 Application 的請求，Render 以互動 ID 去重。
- 使用 Cloudflare Workers Free 與 Queues Free，額度與該 Cloudflare 帳號其他服務共用，不加入付費方案。部署步驟及註冊指令見 `wake-worker/README.md`。
- `/wake` 接受請求不代表 Gateway 已經 Ready；不得把排隊成功宣稱成 Bot 已上線。網址喚醒仍保留。正式驗收須包含真實 `/wake`、Render 休眠後冷啟動、原有指令、按鈕與 modal 可用。失敗回復：清空原 Application 的 Interactions Endpoint，恢復原 Gateway 接收；不更換 Token、不刪除 Application。
- 更新與冷啟動驗收必須包含「先回載入 HTML／503／非 JSON／連線重置，後回應用健康 JSON」與「已接受喚醒後換版或同版重啟」兩種情境。前者在既有期限內退避等候，不能立即結束嘗試；後者按 revision 變動或 uptime 倒退辨識新進程並重送冪等喚醒。不得自動重播一般指令。首頁狀態查驗亦須能對新的應用進程補送喚醒，不能只等待舊進程的請求生效。

喚醒入口的原回覆編輯與喚醒等待須分開計時。喚醒最多 4 分鐘，原訊息在 14 分鐘安全期限內結束狀態更新。暫時的 Unknown Message 404 不能當編輯成功，429 遵守 retry_after，明確失效權杖停止重試。同批採最早期限，不讓新工作拖到舊回覆被靜默略過。只 PATCH 原訊息，不另發上線通知。

### 7.5 常駐文字骰

- 文字骰回覆格式與 `.roll close`／`.roll open`（含 server 範圍）改動須同時部署 Render 和常駐文字骰 Worker，不需要註冊新的 Slash 指令。Worker 發布時保留線上 Secret、既有 DO 綁定及 live 模式，不能直接以試跑用 off 預設覆蓋正式設定。
- 見 [`text-roll-worker/README.md`](../text-roll-worker/README.md)。這個 Worker 用同一個 Bot 的 Token Secret 連 Gateway，在已核准、已安裝且可讀寫的頻道處理完整單行骰式，例如 `2d6`。Render 可休眠，跨頻道可並行，同頻道依序回覆。
- Render 的 Gateway 就緒後，以簽章同步已核准伺服器 ID。Worker 持久化 ID 清單與同步時間；聊天與骰式只在處理時使用。Worker 每兩分鐘的排程只檢查自己的 Discord 連線。
- 查 Worker 的 `/healthz` 應顯示 `ready: true`、`guildSync: true`，以及合理的 `approvedGuilds` 數量。實測 Render 休眠時，從已核准伺服器送一次文字骰，只回覆一則結果。團務、角卡、骰表及一般指令由原服務處理。


## 7A. 多人同時操作與效能保護

### 7A.1 設計目標

- 支援多名玩家在同一 guild 同時進行角色建立、能力值調整及擲骰；不同 guild 亦不得互相阻塞。
- 不得因單一慢速外部 API、角色卡匯入、錯誤指令或長時間操作，阻塞整個 Discord Interaction 處理迴圈。
- 不以升級付費 Render 方案、額外常駐服務或付費資料庫作為完成本節的先決條件。
- 此節定義非功能性及部署驗收要求；建卡指令、資料欄位與角色卡操作細節仍由對應 TRPG 系統文件定義。

### 7A.2 Interaction 回應期限

- 所有 Slash Command、按鈕、選單與 Modal Submit 必須在 Discord 規定的 3 秒內完成初始 ACK；預估需讀寫資料、呼叫外部 API 或進行較大量計算的操作應儘早 defer，不可等工作結束才首次回應。
- defer 後使用 edit original response 或 followup 回報完成或失敗，且必須遵守 Interaction token 的有效期限（目前 15 分鐘）。
- Modal 的開啟必須使用符合 Discord Interaction 協定的初始回應，不能先 defer 再試圖對同一 Interaction 開 Modal。
- 不得在 defer 前進行同步網路請求、長時間 CPU 計算或等待共享鎖。
- 每次互動最終都應有結果、可理解的錯誤或明確的逾時訊息；不得永遠停留在「處理中」。

### 7A.3 並行與資料隔離

- 網路 I/O 一律採非阻塞方式，避免在 Node.js 事件迴圈中使用同步 HTTP、同步檔案讀寫或 CPU 密集型長迴圈；CPU 重工作應分批、設上限，必要時交由 Worker Thread 執行，但不可假設免費主機有多核心運算能力。
- 每名玩家的建卡流程以 guild ID、user ID、角色／會話識別碼（視系統實際支援）建立獨立操作狀態。不得以全域共用的「目前玩家」、「目前角色」或單一暫存物件承載所有玩家的進度。
- 只對**同一筆角色資料**的競爭修改進行短時間序列化或版本檢查；不同玩家、不同角色、不同 guild 的工作可並行執行。不得使用覆蓋整個 guild 或整個 Bot 的長時間全域鎖。
- 同一角色的並發更新必須有防止遺失更新的策略（例如版本檢查、原子化更新或角色級佇列），且處理重複送達的 Interaction 不可重複扣血、扣資源或重複提交建立角色操作。
- 對尚未提交的建卡狀態設定合理有效期限與清理策略；重啟後可能遺失的暫存狀態應向玩家說明。已提交的持久角色資料不得僅存於 Render ephemeral filesystem。

### 7A.4 排程、限流與外部服務

- 設定可調整的同時執行上限及有界等待佇列；限制耗時工作（如角色卡匯入／解析）的並行數，不得因此阻擋其他輕量指令的初始 ACK。
- 維持輕量指令與耗時工作之間的公平性，避免大量建卡讓 `/r` 等快速指令完全無法執行。
- 對 Discord REST API、Google Sheets 或其他外部資料來源實施合理併發限制、逾時及有限次重試；HTTP 429 應尊重服務端 Retry-After，禁止無上限立即重試。
- 佇列額滿、外部服務逾時或觸發限流時，提供可理解的提示，必要時請玩家稍後重試；不要直接讓整個程序崩潰。
- 具副作用操作的重試必須確認冪等性，避免重複寫入或重複扣除資源。

### 7A.5 效能觀測及錯誤隔離

- 在不記錄 Token、角卡私密內容、OAuth 憑證或敏感參數的前提下，記錄指令類型、耗時、是否已 ACK、排隊時間、成功／失敗、錯誤類型、目前併發數及外部 API 逾時／429 次數。
- 能區分 Interaction 初始 ACK 逾時、Discord REST 限流、外部角卡服務變慢、事件迴圈阻塞、記憶體不足及 Gateway 斷線等不同故障。
- 每項非同步工作皆須有錯誤攔截及清理機制；個別操作失敗不得造成未處理的 Promise rejection、永久鎖定或整個 Bot 停止接收指令。
- `/healthz` 保持輕量，健康檢查不可依賴排隊中的建卡任務，亦不得公開玩家或 guild 資料。

### 7A.6 壓力測試與驗收

- 以程式模擬至少 5、10、20 名不同玩家近乎同時發出建卡步驟、按鈕事件及擲骰指令，使用測試 guild／模擬 API，避免對 Discord 正式 API 進行違規流量測試。
- 驗證各玩家狀態完全隔離，沒有資料互蓋、跨玩家回覆、重複提交或遺失更新；同一角色的競爭修改亦須保持一致性。
- 驗證所有模擬 Interaction 都能在 3 秒期限內 ACK；超過可承載量時採明確拒絕或有限排隊，不得無限等待。
- 測試慢速／逾時 Google Sheets、Discord 429、單一建卡失敗、重複互動事件及 Render 重啟情況；確認其他玩家仍可使用不受影響的功能。
- 記錄 5／10／20 人負載下的 ACK 延遲、指令完成延遲、失敗率、事件迴圈延遲與記憶體使用量，讓維護者判斷免費方案的實際承載上限。不得在未經實測時宣稱保證支援固定人數。
- 若未通過測試，Agent 應先定位阻塞與競爭來源並修正程式碼，不能僅透過增加重試、拉長逾時或升級方案掩蓋缺陷。

### 7A.7 Agent 必須執行的修復工單（不需再詢問產品決策）

本節是**實作指令**，不是僅供參考的建議。接收本文件的程式 Agent 必須在現有 Repository 中逐項執行，保留原有命令名稱、回覆內容、權限、資料 scope、既有持久化方式及所有既有功能，不得因效能優化擅自刪減功能。若程式結構不同，需自行對照現有架構實作相同行為；不可假設有不存在的模組或檔案。

**執行順序：**

1. **盤點現況。** 查看 `package.json`、Bot 入口、Interaction handler、角色建立／修改指令、按鈕／Modal handler、Google Sheets 讀取層、Discord REST wrapper、資料儲存層及現有測試。記錄現存瓶頸和目前所有共享的可變狀態。先重現「多人同時建卡會卡住」或建立能顯示同樣阻塞的回歸測試，再改程式。
2. **統一 ACK。** 建立／修正共用 Interaction 入口，使每種 Interaction 在可能耗時的操作前就正確回應或 defer。按鈕與 Modal 必須使用與實際互動相容的回應種類；絕對不得重複 ACK、對已 defer 的 Interaction 開 Modal，或把延後回覆送到錯誤玩家。防止同一 Interaction 被重複處理。
3. **拆除全域阻塞。** 搜尋並修復主執行緒上的同步 I/O、大量同步解析、跨玩家共用的進度／暫存資料、等待外部 API 時持有的全域鎖，以及逐筆串行處理所有玩家工作的流程。禁止使用一條全域 FIFO 佇列包住全部指令。
4. **建立隔離與競爭控制。** 依實際資料模型，用 guild、user、角色／會話 ID 組成穩定識別。不同角色允許同時進行，同一角色的衝突寫入使用角色級序列化或版本檢查；所有鎖都必須在 `finally` 中釋放。已儲存資料不可被新的暫存流程覆寫。對提交角色、扣除資源等有副作用的操作加入去重控制。
5. **限制重工作與外部呼叫。** 角色卡解析／遠端匯入使用獨立、有限併發的工作池，不能阻擋 `/r` 等快速命令。初始設定採用同時執行 `4` 件重工作、最多 `40` 件等待工作，並讓兩個數字可以透過環境變數調整；這是保守的**初始值**，不是宣稱 Render Free 可保證支援的人數。單次外部 HTTP 請求預設 `10` 秒逾時；重試僅對適合重試的暫時性錯誤進行，最多 `2` 次並使用退避與 jitter，遇到 429 必須遵守 Retry-After。遇到佇列滿載立即給予清楚回應，不得無限制排隊。
6. **處理生命週期。** 加入任務完成、失敗、逾時、取消時的清理。避免非同步例外中斷 Gateway 事件處理；Bot 重啟後已提交的角色資料仍可取得，未提交流程依文件的暫存政策處理。不新增付費基礎設施。
7. **新增測試。** 使用 mocks／fake timers 或受控測試服務模擬 5、10、20 名不同玩家混合執行建卡、修改與擲骰；驗證資料隔離、正確 ACK、重複事件不重複寫入、慢速 Sheets 不拖垮擲骰、429 與逾時後恢復、佇列滿載提示、鎖釋放及重啟行為。避免以大量真實 Discord 指令進行壓測。
8. **執行驗證。** 執行專案既有測試與新增測試（包含 `node --test`，若專案另有標準指令亦須執行），整理執行前後的指標。遇到測試失敗要修到通過；不可只移除或跳過失敗測試。
9. **提交變更。** 更新 `.env.example` 與必要的部署文件，提供修改檔案清單、根因判斷、測試指令與結果、仍存在的風險。若具備 Git 與部署權限，依既有分支／部署流程提交並驗證 Render Logs 和 `/healthz`；未獲授權時不可擅自修改正式環境、洩露金鑰或聲稱已完成正式部署。

**預設環境變數（既有同名設定優先整合，不得產生兩套衝突配置）：**

| 名稱 | 預設值 | 用途 |
|---|---:|---|
| `HEAVY_TASK_CONCURRENCY` | `4` | 角色卡匯入／解析等重工作最大同時執行數 |
| `HEAVY_TASK_QUEUE_LIMIT` | `40` | 重工作最多等待件數，額滿直接回覆忙碌訊息 |
| `EXTERNAL_HTTP_TIMEOUT_MS` | `10000` | 外部 HTTP 單次請求逾時 |
| `EXTERNAL_HTTP_MAX_RETRIES` | `2` | 可安全重試的暫時性錯誤最多重試次數 |

**完成判定：** 不接受「已加 defer」、「已提高 timeout」、「已改成非同步」作為單獨完成證明。必須展示：既有功能未退化、20 名模擬玩家的狀態完全隔離、所有模擬 Interaction 於 3 秒內正確 ACK、受限或異常情況不會卡死全 Bot，並明列效能測試是否達標。若受程式架構或實測資源限制無法完全達標，必須據實列出未通過項目與可重現證據，不可宣稱修復完成。

## 8. 部署流程

多角色角卡庫的私訊附件使用 `version: 2`，包含個人卡庫及各伺服器／頻道的選用設定；同一讀取器仍相容舊版單卡附件，無需重邀機器人或重新授權。此為玩家主動登記的私人資料，不放入 GitHub、Render filesystem 或擁有者集中後台。涉及此格式的更新，須驗證舊卡讀回、第二張保留第一張、兩團各自選卡、重啟後讀回及寫入失敗保留舊選擇；不能只驗證畫面加上 PC 名稱。舊單卡程式無法解讀新卡庫格式，回復版本時應保留新版讀取器，不直接回滾持久化格式。

1. 使用 Node.js 24 執行 `node --test`，確認 CoC 與 Pulp 詞條都能從正式檔名載入 CSV，且 Discord 公開回覆只顯示公開欄位。上線後各開啟一筆本次修改的詞條，確認 `/rules` 顯示完整段落、例子與相關詞條。
2. 確認 GitHub commit 不含秘密。
3. Push 到 Private Repository。
4. 建立獨立 Render Hobby Workspace。
5. 新架時以根目錄的 `render.yaml` 建立 Free Web Service；更新既有服務時，確認連接 `main` 且自動部署開啟。
6. 選 Free Plan 並填入 Secret Environment Variables。
7. 部署後取得 `.onrender.com` 網址。
8. 回 Discord Developer Portal 設定 OAuth2 Redirect。
9. 喚醒服務，由 Bot 擁有者完成首次安裝。
10. 測試 `/r expression:1d20`。
11. 用另一位管理員測試同意／不同意流程。
12. 依 `01_GLOBAL.md` 測試 `/help`、`/help robot`、系統 Help 的 ephemeral、公開按鈕、防重複公開與搜尋候選。
13. 測試 `/trpg note recap` 的單次訊息擷取、Modal 補欄、覆寫，以及 `/trpg note last` 的同頻道彙整。
14. 測試 `/save #頻道` 的來源 scope、權限、JSON 附件與目的地可見性保護。
15. 執行第 7A 節的多人同時建卡、擲骰、外部 API 降速、限流及錯誤隔離測試。
16. 測試 `/cc login`、`/cc sheet`、`/cc sheet-sync`、`/cc logout`，並確認重啟後可從使用者自己的 Discord 私訊附件恢復綁定。
17. 對照 Render `/healthz` 的 `revision` 與本次 GitHub commit。驗證 `/cc help 年齡調整`、`/cc help 卡特`、`/cc help 重要人物`、`/cc help 食屍鬼`，並用玩家與 KP 各測一次完整數值權限。
18. 變更 Cloudflare 設定時，依兩份 Worker README 分別驗收 Discord 互動與常駐文字骰的連線。資料更新只需核對 Render 的版本。


## 9. 部署驗收標準

1. GitHub private repo 可正常部署到 Render Free Web Service。
2. `/healthz` 可回覆健康狀態，首頁可正常開啟安裝／狀態入口。
3. Discord Gateway 可正常連線並註冊 Slash Commands。
4. 必要環境變數缺失時啟動失敗且錯誤清楚，不得把秘密輸出到日誌。
5. Message Content Intent 只為 `01_GLOBAL.md` 定義的文字骰式辨識和短期訊息擷取使用，不得作一般聊天監控。
6. Render 休眠、重啟或重新部署後，Bot 可重新連線，從 Discord guild-owned storage 讀取 guild 資料，並從使用者自己的 Discord 私訊附件讀取 CoC 角卡綁定。
7. 不使用 Render ephemeral filesystem 作為永久 guild 資料庫。
8. 免費額度達保護門檻時依本文件規則降載／停止，且下月可恢復。
9. OAuth2、Bot 權限、Gateway Intents 與安裝核准流程符合本文件規格。
10. 部署日誌不得包含 Token、Client Secret、OAuth token、Render API Key 或使用者內容。
11. 多人同時操作符合第 7A 節的並行處理、ACK 時限、狀態隔離與壓力測試要求。
