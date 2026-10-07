# 00 — 部署規格

## 1. 文件邊界

`00` 包含：

- GitHub 與 Render 部署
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

各系統文件，例如 `03_DND.md`、`04_COC.md`，負責：

- 該系統專用指令
- 該系統規則詞條內容
- 詞條 aliases、related、GM／KP 快速參考
- 該系統特有判定與顯示規則

`00` 只定義部署、安裝、執行環境，以及功能運作所需的權限與基礎設施，不定義使用者功能的互動流程。全域功能與共用顯示規則以 `01_GLOBAL.md` 為準；各 TRPG 系統差異以對應系統文件為準。

## 2. 部署架構

```text
GitHub Private Repository
        │ 自動部署
        ▼
Render Free Web Service
        ├─ 安裝申請／喚醒網頁
        ├─ Discord Gateway
        ├─ Discord REST API
        └─ /healthz
                │
                ▼
Discord
  ├─ Bot 擁有者私訊：安裝核准紀錄
  └─ 各 guild 隱藏頻道：自己的骰表資料
```

### 2.1 GitHub

- Repository 預設 Private。
- 只保存程式碼、測試、規格與部署描述。
- 不提交 `.env`、Token、Client Secret、Render API Key、日誌或 guild 資料。

### 2.2 Render

- 使用 Free Web Service。
- 允許閒置後休眠，不使用保活服務。
- 不使用付費資料庫或 Persistent Disk。
- Ephemeral filesystem 不作為永久資料庫。
- 骰子 Bot 使用獨立 Hobby Workspace，不與卡牌 Bot 共用免費時數。
- 不加入付款方式。

### 2.3 Discord

- Discord 是互動平台，也是 guild 自訂骰表的保存位置。
- 每個 guild 的資料互相隔離。
- Bot 擁有者私訊只保存最少量的安裝核准資料。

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

Message Content Intent 只用於兩種明確啟動的短期擷取流程：伺服器成員執行 `/table import` 後的下一則多行訊息，以及玩家執行 `/trpg note recap` 後的下一則多行團務筆記。兩者都必須綁定指定 user、guild、channel，預設 5 分鐘逾時；平常不得解析或保存一般聊天。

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

Redirect URI 必須與公開網址完全一致。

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

朋友提出申請時，Bot 私訊擁有者：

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
- 原申請頁顯示最終安裝按鈕。
- 安裝連結使用 `guild_id` 鎖定目標 guild，禁止改選。

不同意：

- 將申請標記為 denied。
- 不提供最終安裝按鈕。

若 Bot 透過其他連結進入未核准 guild，Bot 必須鎖定功能並自動退出。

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
| `DISCORD_CLIENT_SECRET` | 是 | OAuth2 Client Secret 及簽章秘密 |
| `DISCORD_OWNER_USER_ID` | 是 | 唯一能核准安裝的 User ID |
| `PUBLIC_URL` | Render 可省略 | 公開根網址；可使用 `RENDER_EXTERNAL_URL` |
| `DISCORD_OAUTH_REDIRECT_URI` | 否 | 搬遷期間暫用的已登記 OAuth 回呼網址；一般部署省略 |
| `DISCORD_GUILD_ID` | 否 | 開發期測試 guild；正式環境移除 |
| `PORT` | 否 | HTTP port，預設 10000 |
| `BOT_DISPLAY_NAME` | 否 | 網頁顯示名稱 |
| `RENDER_API_KEY` | 建議 | 查詢 Metrics 及暫停服務 |
| `RENDER_SERVICE_ID` | 建議 | 目標 Render Service ID |

正式秘密只放 Render Secret Environment Variables 與 GitHub Actions Secrets。`.env.example` 只能列名稱，不可放真值。

## 6. 免費額度保護

### 6.1 基本策略

- 骰子 Bot 使用獨立 Render Workspace。
- Workspace 只放一個 Free Web Service。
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

首頁載入後才呼叫 `POST /api/wake` 啟動 Discord Gateway。單純開啟 OAuth、安裝申請或骰表管理頁只喚醒 HTTP 服務，不得讓 Bot 顯示上線。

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

### 7.3 Gateway

- 採延遲啟動；Web Service 冷啟動時不得自動連線。
- 只有首頁的明確喚醒請求才能啟動 Gateway；重複喚醒必須保持冪等，不得建立多條連線。
- Gateway 尚未啟動時，管理頁仍可透過 Discord REST 讀寫 guild-owned 骰表資料。
- 實作 heartbeat、ACK、session resume 與 reconnect。
- 可恢復時 Resume，不可恢復時 Identify。
- 重連採指數退避及 jitter。
- 致命錯誤不得無限重連。
- `GUILD_CREATE` 在冷啟動也可能針對既有 guild 觸發，不得重複申請或私訊。

## 8. 部署流程

1. 本機執行 `node --test`。
2. 確認 GitHub commit 不含秘密。
3. Push 到 Private Repository。
4. 建立獨立 Render Hobby Workspace。
5. New → Blueprint，連接 Repository 根目錄的 `render.yaml`。
6. 選 Free Plan 並填入 Secret Environment Variables。
7. 部署後取得 `.onrender.com` 網址。
8. 回 Discord Developer Portal 設定 OAuth2 Redirect。
9. 喚醒服務，由 Bot 擁有者完成首次安裝。
10. 測試 `/r expression:1d20`。
11. 用另一位管理員測試同意／不同意流程。
12. 依 `01_GLOBAL.md` 測試 `/help`、`/help robot`、系統 Help 的 ephemeral、公開按鈕、防重複公開與搜尋候選。
13. 測試 `/trpg note recap` 的單次訊息擷取、Modal 補欄、覆寫，以及 `/trpg note last` 的同頻道彙整。
14. 測試 `/save #頻道` 的來源 scope、權限、JSON 附件與目的地可見性保護。


## 9. 部署驗收標準

1. GitHub private repo 可正常部署到 Render Free Web Service。
2. `/healthz` 可回覆健康狀態，首頁可正常開啟安裝／狀態入口。
3. Discord Gateway 可正常連線並註冊 Slash Commands。
4. 必要環境變數缺失時啟動失敗且錯誤清楚，不得把秘密輸出到日誌。
5. Message Content Intent 只為 `01_GLOBAL.md` 明確定義的短期訊息擷取流程啟用，不得作一般聊天監控。
6. Render 休眠、重啟或重新部署後，Bot 可重新連線並從 Discord guild-owned storage 讀取需要的持久資料。
7. 不使用 Render ephemeral filesystem 作為永久 guild 資料庫。
8. 免費額度達保護門檻時依本文件規則降載／停止，且下月可恢復。
9. OAuth2、Bot 權限、Gateway Intents 與安裝核准流程符合本文件規格。
10. 部署日誌不得包含 Token、Client Secret、OAuth token、Render API Key 或使用者內容。
