# 00 — 部署與機器人全域設定

> 狀態：可實作規格  
> 適用範圍：Discord TRPG Bot  
> 本文件定義部署、Bot 全域設定、安裝核准、資料隔離、隱私、Help 系統與免費額度保護。骰式和各 TRPG 系統的詳細功能放在各自文件。

## 1. 文件邊界

`00` 包含：

- GitHub 與 Render 部署
- Discord Application、Bot、Gateway Intents 與權限
- OAuth 安裝申請及擁有者核准
- 全域環境變數
- Render 休眠、80%／95% 額度保護
- Guild 資料隔離、隱私、日誌與安全原則
- 全系統共用 `/help` 查詢介面、私密／公開顯示與搜尋規範

`01_DICE.md` 包含：

- `/r`、`/sr`
- 骰式 DSL、重骰、爆骰、成功數與顯示格式
- `/table import`、`roll`、`list`、`show`、`delete`
- 自訂骰表格式、驗證、匯入與使用

各系統文件，例如 `03_DND.md`、`04_COC.md`，負責：

- 該系統專用指令
- 該系統規則詞條內容
- 詞條 aliases、related、GM／KP 快速參考
- 該系統特有判定與顯示規則

`00` 只定義骰表存放位置及所需權限，不重複 `01` 的骰表操作細節；也只定義 `/help` 的共用行為，不重複各系統的規則內容。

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

### 4.6 Discord 登入後的骰表管理頁

- 安裝申請仍依 4.1 限制為 Guild Owner、Administrator 或具 Manage Guild 權限者。
- Bot 已獲准安裝後，該 guild 的所有現任成員都可以使用 Discord 指令或網頁管理該 guild 的骰表；匯入、覆寫、刪除皆不另要求管理員權限。
- 管理頁只列出 Discord OAuth `guilds` scope 確認使用者已加入，而且 Bot 已核准的 guild。
- 管理 session 使用一小時有效的 HttpOnly 簽章 Cookie；下載或刪除前必須再次驗證 session 內的 guild 成員資格與 Bot 核准狀態。
- 不得讓任何 guild 成員讀取或操作其他 guild 的資料。

## 5. 全域環境變數

| 變數 | 必要 | 說明 |
|---|---:|---|
| `DISCORD_TOKEN` | 是 | Bot Token |
| `DISCORD_APPLICATION_ID` | 是 | Application ID |
| `DISCORD_CLIENT_SECRET` | 是 | OAuth2 Client Secret 及簽章秘密 |
| `DISCORD_OWNER_USER_ID` | 是 | 唯一能核准安裝的 User ID |
| `PUBLIC_URL` | Render 可省略 | 公開根網址；可使用 `RENDER_EXTERNAL_URL` |
| `DISCORD_GUILD_ID` | 否 | 開發期測試 guild；正式環境移除 |
| `PORT` | 否 | HTTP port，預設 10000 |
| `BOT_DISPLAY_NAME` | 否 | 網頁顯示名稱 |
| `REGISTER_COMMANDS_ON_START` | 否 | 啟動時同步 Slash Commands |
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

- 實作 heartbeat、ACK、session resume 與 reconnect。
- 可恢復時 Resume，不可恢復時 Identify。
- 重連採指數退避及 jitter。
- 致命錯誤不得無限重連。
- `GUILD_CREATE` 在冷啟動也可能針對既有 guild 觸發，不得重複申請或私訊。

## 8. 資料隔離與隱私

### 8.1 不保存

Bot 不持久化：

- 一般擲骰及暗骰結果
- 聊天內容
- 使用者操作紀錄
- 骰表匯入原文
- 骰表建立者／更新者 ID
- 操作時間
- Help 查詢紀錄、查詢詞、閱讀紀錄或公開規則操作紀錄

例外：使用者主動透過 `/trpg note recap` 提交的團務筆記屬於明確要求保存的內容，不視為一般聊天紀錄。其保存規則見第 10 節；不得把同頻道其他訊息一起保存。

例外僅限「進行中的團務最小必要狀態」：若 guild 主動啟用團務，Bot 可保存該團務的 scope、TRPG system、KP User ID、玩家 User ID、啟用狀態，以及各系統明確定義為狀態面板所需的最小玩家狀態欄位。這些資料只用於團務權限判斷與狀態面板，不得擴張成完整角色卡資料庫。這些資料不是聊天監控或操作日誌，不得保存任何聊天內容、Help 查詢內容或閱讀紀錄；團務結束後必須刪除。若要跨 Render 休眠保留狀態，應保存於該 guild 自己的隱藏資料區，不得建立集中式跨 guild 名單。

### 8.2 骰表保存政策

詳細功能屬於 `01_DICE.md`。全域政策為：

- 每個 guild 第一次成功匯入時建立自己的 `dice-bot-data` 隱藏頻道。
- 頻道預設拒絕 `@everyone` 查看，只允許 Bot 讀寫。
- Guild owner 保有自己資料的最終控制權。
- 骰表以 JSON 附件保存於自己的 guild。
- 不同 guild 不得互相讀取、修改或刪除。
- Bot 擁有者不得透過集中式後台查看其他 guild 骰表。
- GitHub 與 Render filesystem 不保存 guild 骰表。
- `dice-bot-data` 內由 Bot 寫入的訊息／附件屬於 Discord guild 端保存，不依賴 Render process 的記憶體或 ephemeral filesystem；Render 休眠、重啟或重新部署後，Bot 可透過 Discord API 重新讀取。
- 這種保存可作為 V1 的 guild-owned 持久化來源，但不是備份服務：若 guild／資料頻道／資料訊息被刪除、Bot 失去權限，或 Discord 端資料不可用，Bot 不能保證復原。
- 因此需要「跨數小時、數天甚至下次跑團仍存在」的團務白板、目前持有物等資料，可以存於 guild 隱藏資料區；只有純互動暫存狀態才依賴記憶體。

### 8.3 日誌

可記錄啟動、關閉、Gateway 狀態、指令註冊結果與不含內容的 HTTP 錯誤。

不得記錄：

- Bot Token、Client Secret、Render API Key、OAuth token
- 骰值、暗骰、聊天內容或骰表原文
- Discord User ID 或 guild 操作紀錄
- Help 查詢詞、Help 回覆內容或公開規則按鈕操作紀錄

## 9. 團務狀態面板全域規範

團務可提供一個公開的「玩家狀態面板」，用來快速查看目前作用範圍內已登記玩家的核心資源。全域層只定義 scope、玩家來源、資料生命週期與系統分流；實際顯示哪些欄位、欄位名稱與更新方式由各 TRPG 系統文件自行定義。

### 9.1 指令與系統分流

建議統一入口使用各系統自己的命令空間，例如 CoC 可使用：

```text
/cc status
```

其他 TRPG 系統可以使用自己的命令前綴，但狀態面板的 scope 與資料隔離規則必須遵守本節。

狀態面板不得硬編成固定 `HP / MP / SAN / Luck`。Bot 先依目前團務所登記的 TRPG system 取得對應系統的 `status schema`，再決定要顯示哪些欄位。例：

- CoC：由 `04_COC.md` 定義。
- D&D：未來由對應 D&D 文件定義。
- 其他系統：各自定義自己的玩家狀態欄位。

### 9.2 作用範圍

狀態面板只讀取「目前 Interaction 所在 scope」的進行中團務，不得跨團、跨頻道或把同一 guild 其他團務玩家混進來。

支援兩種 scope：

- `channel`：一般文字頻道即該頻道；Forum 以當前貼文／Thread 為範圍；Voice Channel 的文字聊天室以該 Voice Channel 為範圍。
- `category`：套用於指定 Discord Category 下的文字頻道、Forum 貼文／Threads 與 Voice Channel 文字聊天室。

若同時存在 category scope 與更精確的 channel／Thread／Voice Channel scope，以更精確的 scope 為準。

狀態面板只顯示該有效 scope 內「目前團務已登記的玩家」。不得因為某人正在頻道、正在語音、曾經發言，或擁有某個 Discord 身分組，就自動把他加入狀態面板。

### 9.3 顯示與互動

- 狀態面板使用一般頻道訊息，對該頻道可見成員公開。
- 玩家排序預設依團務玩家登記順序；若各系統另有明確排序規則，可由系統文件覆寫。
- 顯示內容以各 TRPG system 的 `status schema` 為準；全域層不得自行補不存在的資源欄位。
- 若目前 scope 沒有進行中團務，回覆「目前此範圍沒有進行中的團務」。
- 若團務存在但尚未登記玩家，回覆「目前團務尚未登記玩家」。
- 狀態面板不是聊天室監控。資料只能來自團務設定或玩家／KP 主動操作 Bot 更新的狀態，不得解析一般聊天訊息推測 HP、SAN、法術位等數值。

### 9.4 資料生命週期

狀態面板資料屬於「進行中團務的最小必要狀態」，可與團務 scope、KP／玩家名單一起暫存；團務結束時必須刪除。登記玩家加入團務時不得強制要求先輸入角色資源數值；尚未有資料的欄位由各系統以 `—` 等缺值標記顯示。

若需要跨 Render 休眠保留，可存於該 guild 自己的隱藏資料區。不得建立集中式跨 guild 的角色狀態資料庫。若個別 TRPG 系統需要顯示近期狀態變更，可只保留該系統明確規定的有限筆數滾動紀錄；不得無上限累積，也不得在團務結束後保留。

各系統可以定義目前值與最大值等欄位，但 V1 不要求保存完整角色卡；只保存狀態面板實際需要的最小資料。

另有一類「玩家主動要求保存、且用途跨越單次 Interaction／Render 休眠」的資料，例如團務 recap 白板或各系統定義的玩家持有物。這類資料可以使用 guild-owned 隱藏資料區持久化；是否在團務結束時刪除，由對應功能規格決定，不得一律套用 session state 的刪除規則。

### 9.5 團務結束

正式結束目前 scope 的團務使用：

```text
/trpg session end
```

只有目前團務 KP 可執行。Bot 必須先顯示確認摘要，清楚區分「會刪除」與「會保留」：

```text
【結束團務確認】

會刪除：
- 目前 session status
- Combat／Chase 當前狀態
- session-scoped buff／hidden buff
- 最近 5 筆資源異動
- 本次團務成長標記
- Thread lineage 中只屬於已結束 session 的 active 狀態

會保留：
- /trpg note recap 白板
- 玩家持有物
- 已由 /save 產生的備份附件
```

只有 KP 再按 `[確認結束]` 才真正清除。若 KP 想保留當前 status 快照，應先使用 `/save <#頻道>`。

團務結束不刪除 Discord 一般聊天，也不影響玩家自己已寫好的 recap／持有物。

## 10. 團務筆記／Recap

本功能提供跨 TRPG 系統共用的「團務白板筆記」。英文子指令使用 `recap`；`rest` 比較像休息，`downtime` 通常指幕間活動，而本功能的目的實際上是「回顧／紀錄上一段團務」，因此使用 `recap` 最精確。

### 10.1 寫入

指令：

```text
/trpg note recap
```

執行後 Bot 進入與 `/table import` 類似的短期擷取狀態：

1. 綁定目前 `user + guild + channel`。
2. 在 5 分鐘內讀取該使用者於同一頻道送出的下一則訊息，作為團務筆記內文。
3. 只擷取這一則訊息；完成、取消或逾時後立即停止擷取。
4. 允許多行文字與 Discord 原生換行；不得解析其他人的訊息，也不得繼續監控頻道。
5. 擷取成功後，Bot 主動開啟 Modal，要求補兩個欄位：
   - `標題`
   - `上次團務時間`
6. Modal 送出後才正式保存。若取消或逾時，不建立／覆寫筆記。

若 Discord 實作上允許在 Slash Command 參數中直接輸入短內容，可以作為額外捷徑，但 V1 的標準流程仍以「啟動後貼下一則多行訊息」為準，以支援較長、較自然的團務紀錄。

### 10.2 一人一塊白板，覆寫而非累積

每個玩家在同一個團務筆記頻道中只有一份目前筆記。

唯一鍵：

```text
guild_id + note_scope_id + author_user_id
```

其中 `note_scope_id` 定義為目前 Discord 對話範圍：

- 一般文字頻道：該 Channel ID。
- Forum：目前貼文／Thread ID。
- Voice Channel 的文字聊天室：該 Voice Channel ID。

Category 不共用同一份筆記；即使多個頻道屬於同一 Category，各頻道仍有各自白板。

同一玩家再次使用 `/trpg note recap` 並完成新內容後，直接覆寫自己在該頻道的舊筆記。不得保留上一版、上上版或版本歷史。

不同玩家彼此獨立，因此同一頻道可以同時存在多位玩家各自的一份白板筆記。

### 10.3 保存內容

每份目前筆記只保存：

```text
author_user_id
note_scope_id
title
last_session_time
body
```

- `author_user_id` 用於下次顯示目前紀錄人名稱／mention。
- 不另存 Discord 顯示名稱歷史，顯示時以 User ID 即時解析。
- `last_session_time` 是玩家自行輸入的文字；V1 不強制解析成 Discord timestamp，也不驗證是否真的等於上一場團務時間。
- `body` 只保存玩家在明確擷取流程中提交的那一則內容。
- 不保存建立時間、修改時間、舊版本或編輯歷史。
- 玩家覆寫時使用同一唯一鍵原子替換舊資料。

團務筆記和 `/cc status` 等「進行中團務狀態」不同：筆記的目的就是跨團務結束保留到下次開團前，因此不得在 session end 時一起刪除。它只在玩家主動覆寫，或未來提供明確刪除功能時變更。

### 10.4 儲存位置與隔離

團務筆記採與自訂骰表相同的 guild-owned storage 原則：

- 保存於該 guild 自己的隱藏資料區／`dice-bot-data` 類型資料頻道。
- 不寫入 GitHub、Render ephemeral filesystem 或集中式跨 guild 資料庫作永久來源。
- 不同 guild 絕對隔離。
- Bot 擁有者不得透過集中式後台瀏覽玩家筆記。
- 實作可使用 JSON 附件或等價 guild-owned record；更新時必須完整覆寫該玩家在該 scope 的目前紀錄，不建立版本串。

### 10.5 讀取上一輪筆記

指令：

```text
/trpg note last
```

只讀取指令所在 `note_scope_id` 的目前筆記，並顯示該頻道所有玩家目前保存的白板內容。

輸出順序預設依玩家在此 scope 的目前筆記資料順序；不以「最後修改時間」排序，因系統不保存修改時間。

顯示格式：

```text
紀錄人 A
【標題】舊宅調查後半
【上次團務時間】2026/10/03
內容：
（玩家 A 的多行內文）

紀錄人 B
【標題】我記得的線索
【上次團務時間】上週六
內容：
（玩家 B 的多行內文）
```

在 Discord 實際輸出時：

- 每份筆記前必須顯示紀錄人目前名稱或 mention，不能只顯示 User ID。
- 標題、上次團務時間與內文放在同一筆內容區塊中。
- 多位玩家依序顯示，不把內容混成一份共同筆記。
- 某玩家尚未寫過筆記時，不為其顯示空白區塊。
- 若此頻道完全沒有任何筆記，回覆「此頻道目前沒有團務筆記」。
- `/trpg note last` 使用一般頻道訊息，讓下次開團前所有在場成員都能一起查看。

### 10.6 權限與覆寫

- 任何可以在該頻道使用 Bot 的玩家都可以建立自己的筆記，不要求 KP／管理員權限。
- 一般玩家只能覆寫自己的白板，不能修改其他人的筆記。
- 團務 KP／Guild 管理員也不應藉由一般寫入指令冒用其他作者；若未來需要管理刪除，應另建明確管理指令。
- `/trpg note last` 可由任何能在該頻道使用 Bot 的成員執行。
- 寫入時的內容擷取只接受原本啟動 `/trpg note recap` 的使用者。

### 10.7 驗收

1. `/trpg note recap` 後只擷取同 user、guild、channel 在 5 分鐘內的下一則訊息。
2. 擷取完成後一定再詢問 `標題` 與 `上次團務時間`，兩者和內文一起保存。
3. 同一玩家在同一頻道第二次完成筆記時覆寫第一份，不存在上一版／上上版。
4. 不同玩家在同一頻道各自只有一份目前白板，互不覆寫。
5. 相同玩家在不同 Channel／Forum Thread／Voice Channel 可各有不同筆記。
6. `/trpg note last` 只顯示指令所在頻道／Thread／Voice Channel 的目前筆記。
7. 每份輸出都顯示紀錄人名稱，並包含標題、上次團務時間與內文。
8. 完全沒有筆記時明確回覆無紀錄，不生成內容。
9. 筆記跨團務結束保留；session end 不刪除。
10. Bot 平常不讀取一般聊天，只有明確啟動的 5 分鐘擷取視窗可讀取那一則筆記訊息。
11. 筆記保存於 guild-owned 隱藏資料區，不建立集中式跨 guild 筆記庫。

## 11. `/thread` 分流討論串

`/thread` 用於跑團時把部分玩家暫時分流到獨立 Discord Thread，並把這些玩家目前由 Bot 管理的團務資料複製到該 Thread 的 scope。之後可用 `/thread here` 把分流中的最新資料合併到目前所在的頻道／Thread。

這是「分流 scope 與資料合併」功能，不是 Discord 一般聊天備份；Bot 不複製歷史聊天內容。

### 11.1 建立分流 Thread

語法：

```text
/thread <玩家1> <玩家2> [玩家3 ...]
```

玩家參數只接受目前 scope 已登記的團務玩家，可用 Discord mention 或可解析名稱。

只有目前團務 KP 可建立分流。Bot 在目前頻道建立新的私人／受限討論串，並把指定玩家加入該 Thread；Thread 名稱可由 Bot 產生預設名稱，或建立時讓 KP 輸入標題。

建立後，每個被選玩家的「目前資料快照」複製進新 Thread scope，至少包括：

- 目前系統狀態，例如 HP／MP／SAN／Luck、傷勢、buff。
- 該玩家的持有物。
- 該玩家在來源 scope 可見且屬於 Bot 管理的持久資料。
- 系統需要的最小 session metadata。

不複製：

- 一般聊天訊息。
- 擲骰歷史。
- Help 查詢歷史。
- Combat／Interaction 完整操作歷史。
- 其他未被選玩家的私人資料。

團務 recap 筆記維持其原本 `note_scope_id` 白板邏輯，不因 `/thread` 自動複製成新筆記；如需在新 Thread 留 recap，由玩家在該 Thread 自行建立。

### 11.2 分流後的資料獨立更新

新 Thread 建立後視為一個新的精確 scope。

- 被分流玩家可在 Thread 內正常使用 `/cc status`、資源指令、Combat、buff、持有物等功能。
- Thread 內的狀態變更先寫入 Thread 自己的 scope，不即時覆蓋來源頻道。
- 原來源頻道仍保留建立分流當下的資料版本，直到 KP 主動執行合併。
- 玩家在不同 scope 的資料可能暫時分歧，這是預期行為。
- 持有物若在 Thread 內修改，Thread 版本也視為該分流的最新版本，等待合併時一起處理。

每個分流 Thread 必須保存最小 lineage：

```text
thread_scope_id
origin_scope_id
participant_user_ids
created_by_kp_user_id
active
```

不需保存建立時間或完整操作歷史。

### 11.3 `/thread here` 合併到目前 scope

KP 可以回到原頻道，或進入同一團務下另一個 Thread，執行：

```text
/thread here
```

Bot 將可合併的分流資料覆寫／新增到「目前 Interaction 所在 scope」。

合併規則：

- 以分流 Thread 中每位參與玩家的最新 Bot 資料為來源。
- 若目前 scope 已有該玩家：用來源 Thread 的最新狀態覆寫目前 scope 中該玩家對應狀態。
- 若目前 scope 尚未登記該玩家：先把玩家加入目前 scope 的團務玩家名單，再寫入其最新狀態與相關資料。
- 只合併該玩家自己的狀態、持有物與系統允許跨 scope 合併的資料；不合併一般聊天、骰骰歷史或 Help 歷史。
- 合併後立即刷新目前 scope 的公開狀態面板。
- 來源 Thread 的資料不因合併而刪除；它仍可繼續使用，除非 KP 結束／封存該分流。

若目前團務只有一個可用的 active 分流來源，`/thread here` 直接使用它。若存在兩個以上可合併的分流 Thread，Bot 不猜來源，應顯示下拉選單讓 KP 選擇一個或多個來源後再合併。

### 11.4 衝突與覆寫原則

`/thread here` 是明確的「以分流最新資料覆寫目的地」操作，不做欄位級自動猜測。

例如：

```text
原頻道：阿明 HP 10/12
分流 Thread：阿明 HP 6/12【重傷】
```

KP 在原頻道執行 `/thread here` 後：

```text
阿明 HP 6/12【重傷】
```

如果目的地原本沒有小葵，而來源 Thread 有小葵：

```text
小葵
HP 8/10｜MP 7/10｜SAN 51｜Luck 40
```

Bot 會把小葵新增到目的地團務玩家名單並建立其目前狀態。

為避免多人同時分流造成不明確覆寫：

- 同一玩家若同時存在於兩個 active 分流來源，KP 選取多來源合併時，Bot 必須先顯示衝突並要求指定要採用哪一個來源。
- 不使用時間戳自動判斷「哪個比較新」，因本專案不依賴完整修改歷史。
- 合併完成後公開列出哪些玩家被「更新」與哪些玩家被「新增」。

### 11.5 權限與 Discord Thread 邊界

- 建立 `/thread` 與執行 `/thread here` 都只限目前團務 KP。
- Bot 必須具有建立 Thread、查看 Thread、發送訊息與將成員加入 Thread 所需權限。
- 玩家只能被加入其原本有權參與的 guild 內團務分流，不跨 guild。
- Bot 不應藉由建立 Thread 讓原本無權查看來源團務資料的成員取得其他玩家資料。
- Thread 若被 Discord 刪除，其未合併回其他 scope 的 Thread-only 狀態可能無法恢復；可由 `/save` 另做人工備份。

### 11.6 驗收

1. `/thread <複數玩家>` 只接受目前 scope 已登記玩家，並建立新的受限 Thread。
2. 新 Thread 只複製被選玩家目前的 Bot 狀態、持有物與必要團務資料，不複製一般聊天或骰骰歷史。
3. 分流後 Thread 與原 scope 可獨立更新，直到 KP 主動合併。
4. `/thread here` 由 KP 在目的地 scope 執行，把來源 Thread 的最新玩家資料覆寫到目前 scope。
5. 目的地已有玩家則更新；沒有玩家則自動加入並建立其狀態。
6. 合併後立即刷新目的地狀態面板。
7. 多個可能來源時讓 KP 選；同一玩家有多來源衝突時不得自動猜。
8. 合併不刪除來源 Thread 資料。
9. Thread 只在同一 guild 內運作，且遵守 Discord 權限邊界。
10. `/thread` 與 `/thread here` 都不保存或搬運擲骰歷史。

## 12. `/save` 頻道資料備份

`/save` 用於把某個 Discord 頻道所屬的 Bot 管理資料做成一次性備份，並把備份檔貼到「執行 `/save` 的目前頻道」。這是手動快照，不是即時同步，也不是複製 Discord 一般聊天紀錄。

### 12.1 語法

```text
/save <#頻道>
```

也可接受可解析的 Channel ID。

例如：

```text
/save #舊宅團
/save 123456789012345678
```

`<#頻道>` 是「來源頻道」；指令所在頻道是「備份目的地」。

### 12.2 備份範圍

Bot 只備份「自己為該來源頻道管理的資料」，不得抓取或封存該頻道的一般聊天訊息。

可包含的資料類型依目前功能：

- 來源頻道／scope 的目前玩家狀態，例如各 TRPG 系統定義的 HP、MP、SAN、Luck、傷勢、buff 等「目前值／目前旗標」。
- `/trpg note recap` 的各玩家目前白板筆記。
- 該頻道／scope 下各 TRPG 系統定義的玩家持有物。
- 其他未來明確標記為 `guild-owned persistent data` 且具有該來源 scope 的資料。
- 若某系統明確將部分團務設定設計為可持久化，也可納入。

`/save` 備份的是「目前狀態快照」，不是事件歷史。即使來源狀態在正常 session end 流程中會被刪除，只要玩家在刪除前執行 `/save`，該次備份仍可包含當下狀態。

預設不包含：

- 一般聊天內容。
- Discord 訊息歷史。
- 一般擲骰、暗骰、傷害骰、成長骰等骰值歷史。
- Combat 每回合操作歷史、未完成面板與 Interaction 暫存。
- Help 查詢或閱讀紀錄。
- HP／MP／SAN／Luck 的完整變更流水帳；只備份目前值與規格明確保留的有限近期紀錄。
- Bot Token、Client Secret、OAuth token、Render key 等任何秘密。

### 12.3 備份格式

Bot 將來源頻道目前可備份資料整理為一份 JSON 附件，例如：

```text
trpg-bot-backup-<source_channel_id>.json
```

最外層至少包含：

```json
{
  "schema_version": 1,
  "guild_id": "...",
  "source_channel_id": "...",
  "source_channel_name": "...",
  "data": {}
}
```

可加上 `created_at` 作為「這份備份檔建立時間」；這是備份檔本身的中繼資料，不是使用者操作歷史。

資料內容必須按功能 namespace 分區，例如：

```text
data.status
data.notes
data.inventory
data.system_data
```

未來新增資料類型時只能新增 namespace，不得破壞舊版可讀性。

### 12.4 目的地與可見性

備份檔直接送到執行 `/save` 的目前頻道，並明確標示來源頻道名稱／mention。

例如：

```text
已建立 #舊宅團 的 Bot 資料備份。
來源：#舊宅團
```

下方附 JSON 檔。

因為備份檔可能含玩家持有物與團務筆記，`/save` 不應讓一般玩家任意把其他頻道資料搬到可見範圍更廣的頻道。

權限規則：

- 執行者必須至少具有來源頻道與目的地頻道的查看權限。
- V1 額外要求執行者具 `Manage Guild`，或是該 guild 已登記的團務 KP 且來源、目的地都屬於自己有權管理的團務 scope。
- Bot 送出前要檢查目的地可見性；不得因 `/save` 把原本只有少數人可見的資料直接洩漏給更廣泛成員。
- 最安全的 V1 行為：若目的地的可見成員集合明顯比來源資料 scope 更寬，拒絕並提示改到私人／管理用頻道執行。
- Bot 不私下另存第二份集中備份；備份就是使用者要求建立並貼出的那份附件。

### 12.5 與原始資料的關係

`/save` 只建立快照，不改動來源資料：

- 不刪除來源。
- 不把來源 scope 改成目的地。
- 不建立雙向同步。
- 後續來源資料改變，不會自動更新舊備份。
- 多次執行 `/save` 可以產生多份不同時間點的備份檔；這是使用者主動建立的備份版本，不等於 Bot 在背景保存操作歷史。

因此 `/save` 是前述 guild-owned storage 的額外人工備援方式：即使原始隱藏資料訊息日後被刪除，只要使用者自己保留了先前的備份附件，仍可能人工還原資料。

### 12.6 還原邊界

本節目前只定義「匯出備份」。V1 不自動提供 `/restore`，避免覆蓋既有資料時產生誤操作。

若未來加入 `/restore`，必須另外定義：

- schema version 驗證
- guild / scope 對應
- 衝突處理
- 覆寫前確認
- 不同 guild 間禁止直接匯入
- 權限與審計邊界

在 `/restore` 尚未定義前，備份檔視為人工保管／災難復原材料，不得默認 Bot 可以直接吃回去。

### 12.7 驗收

1. `/save #來源頻道` 只匯出 Bot 管理資料，不讀取一般聊天訊息。
2. 備份附件貼在執行指令的目前頻道。
3. 備份清楚標示 guild、來源頻道與 schema version。
4. status、notes、inventory 與其他 persistent data 使用分區 namespace。
5. 擲骰歷史、純暫存 Combat／Interaction 歷史不進備份。
6. 執行者沒有足夠權限時拒絕。
7. 目的地可見範圍明顯比來源敏感資料更寬時拒絕，避免資料外洩。
8. `/save` 不修改、移動或刪除來源資料。
9. 舊備份不會隨來源資料更新。
10. V1 不自動還原；`/restore` 必須另立規格。

## 13. Help 系統全域規範

### 13.1 統一入口

各 TRPG 系統共用：

```text
/help <system> [term]
```

例如：

```text
/help coc
/help coc 醫學
/help dnd 擒抱
```

`system` 用於指定規則系統；`term` 為可選查詢詞條。各系統實際可用詞條與內容由對應系統文件定義。

### 13.2 預設私密回覆

- `/help` 查詢預設使用 Discord ephemeral response。
- 預設只有指令執行者能看到查詢結果。
- 私密版本可包含該系統定義的 GM／KP 快速參考。
- Help 系統不得因查詢而保存使用者 ID、查詢內容或閱讀紀錄。
- `kp_quick_reference` 的定位包含 GM／DM／KP 桌邊提示、村規，以及怪物完整數值、攻擊、護甲、SAN 損失、隱藏能力等不應直接公開到頻道的資訊；不另設與其定位重複的 `private` 欄位。

若 guild 主動啟用「團務 Help 保護」，Bot 只在收到 Slash Command／Interaction 時做一次權限判斷，不得因此持續讀取或監控聊天室。啟用時由團務成員明確登記 KP 與玩家，並指定作用範圍：

- `channel`：只套用於啟用時所在的 Discord 對話範圍。一般文字頻道即該頻道；Forum 內啟用時以當前貼文／Thread 為該次團務範圍；在語音頻道的文字聊天室啟用時，以該 Voice Channel 的聊天室為範圍。
- `category`：套用於指定 Discord Category 之下的文字頻道、Forum 貼文／Threads，以及 Voice Channel 的文字聊天室。
- 不得因為某個頻道屬於團務範圍，就解析其中的一般訊息、語音內容或成員發言。範圍判斷只使用 Discord Interaction 提供的 guild／channel／parent／category 識別資訊。
- 查詢者若在符合目前範圍的進行中團務被登記為玩家，私密 Help 只顯示 `publicText` 與一般 related，不顯示 `gmQuickReference`／`kp_quick_reference`。
- 查詢者若是該團 KP，或不是該團登記玩家，仍可在自己的 ephemeral Help 中看到 `kp_quick_reference`。
- 沒有符合目前頻道／類別的進行中團務時，維持一般 Help 行為，不額外限制 `kp_quick_reference`。
- 若同時存在 category scope 與更精確的 channel／Forum Thread／Voice Channel scope，以更精確的 scope 為準。
- 團務結束後立即停用該 scope 並刪除該團務成員對照資料，不保留歷史名單。

此機制是「Interaction 發生時查權限表」，不是聊天室監控。實作不需要為此新增 Message Content Intent 用途，也不需要讓 Bot 追蹤誰正在語音頻道、誰發過訊息或誰讀過哪條規則。

### 13.3 公開規則按鈕

每個成功命中的私密 Help 回覆下方提供：

```text
[公開這條規則]
```

規則：

- 只有原本執行 `/help` 的使用者能操作該按鈕。
- 按下後，Bot 在原指令所在頻道送出該詞條的公開版本。
- 公開版只包含正式規則內容與相關詞條。
- 公開版不得包含 GM／KP 快速參考、私密備註或只供查詢者使用的提示。
- 同一筆 Help 回覆成功公開一次後，按鈕應停用或拒絕再次公開，避免洗版。
- 若 Bot 無法在原頻道發言，應以私密訊息告知失敗原因，不得改投其他頻道。

### 13.4 不可刷排

Help 系統的目標是快速查詢，不是一次輸出整章規則。

- 一次查詢只展開一個詞條。
- 大主題只回覆「簡短總覽＋可繼續查詢的子詞條」，不得把所有子規則一次全文展開。
- 使用者若要詳細內容，必須再查指定子詞條。
- 搜尋結果若有多個候選，只列候選詞條名稱，不同時展開多份規則。
- 公開版本同樣遵守不可刷排規則。
- 若單一詞條本身仍過長，應拆成主詞條與子詞條，而不是用多則訊息連續刷出整章內容。

例如查詢：

```text
/help coc 治療
```

應回覆治療總覽並列出 `急救`、`醫學`、`重傷恢復` 等可查詞條，而不是直接輸出所有醫療規則全文。

### 13.5 詳細搜尋

查詢流程依序為：

1. 詞條 key 精確比對。
2. alias 精確比對。
3. Unicode、大小寫、全半形與一般空白正規化後比對。
4. 字串近似搜尋／拼字建議。

規則：

- 支援各系統定義的中文名、英文名、縮寫與常見別名。
- 不使用生成式 AI 猜規則內容。
- 找到詞條後只能回傳該詞條預先定義的固定內容。
- 若只有一個高度可能結果，可提示「你是不是想查：X」。
- 若有多個可能結果，最多列出少量候選詞條，讓使用者重新選擇。
- 找不到時不得自行生成答案。
- 各系統文件負責定義自己的 key、aliases、related 與搜尋索引。
- 中文顯示文字原則上使用繁體中文與臺灣常用詞彙；因規則譯本、專有名詞或跨地區搜尋相容而保留的其他譯名，應放在 alias，不得因此改變主要顯示名稱。

### 13.6 詞條資料邊界

建議共用資料介面：

```ts
type HelpEntry = {
  key: string;
  aliases: string[];
  publicText: string;
  gmQuickReference?: string[];
  related?: string[];
};
```

- `publicText`：正式規則內容，可用於私密與公開版本。
- `gmQuickReference`：只出現在私密版本；名稱可依系統顯示為 GM／DM／KP 快速參考。
- `related`：顯示「想了解可以查」的其他詞條。
- 系統文件可擴充欄位，但不得改變私密／公開資料隔離原則。
- `gmQuickReference`／各系統的 `kp_quick_reference` 是否對查詢者可見，應在回覆組裝階段依目前團務 scope 做權限判斷；資料檔本身不需要複製成玩家版與 KP 版。

## 14. 部署流程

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
12. 測試 `/help <system> <term>` 的 ephemeral、公開按鈕、防重複公開與搜尋候選。
13. 測試 `/trpg note recap` 的單次訊息擷取、Modal 補欄、覆寫，以及 `/trpg note last` 的同頻道彙整。
14. 測試 `/save #頻道` 的來源 scope、權限、JSON 附件與目的地可見性保護。

## 15. 驗收標準

1. GitHub 不含任何秘密。
2. Render 使用 Free Plan、未綁付款方式且能閒置休眠。
3. 一般成員無法提出安裝申請。
4. 核准私訊顯示申請人名稱、User ID、guild 名稱與 ID。
5. 非擁有者無法操作核准按鈕。
6. 未核准申請看不到安裝按鈕。
7. 未核准 guild 無法使用 Bot，且 Bot 自動退出。
8. 不同 guild 的骰表完全隔離。
9. 80% 只私訊擁有者一次。
10. 95% 會通知最後活動頻道、私訊擁有者並暫停 Render。
11. 下月可由 GitHub Actions 或手動方式恢復。
12. 即使監控失敗，也不會因 Render 超額扣款。
13. `/help` 預設只有查詢者可見。
14. Help 公開版不包含 GM／KP 快速參考。
15. 同一 Help 查詢不能被重複公開造成洗版。
16. 大主題 Help 不會一次刷出所有子規則。
17. 精確詞條、alias、正規化與近似搜尋皆有測試。
18. 找不到詞條時不會生成不存在的規則。
19. 啟用團務 Help 保護後，當前 scope 內被登記為玩家者無法看到 `kp_quick_reference`，KP 與非玩家仍可在自己的 ephemeral Help 中查看。
20. 團務保護可正確作用於一般文字頻道、Forum 貼文／Thread、Voice Channel 的文字聊天室，以及 Category scope。
21. 團務 Help 保護不需要讀取一般聊天訊息、語音內容或持續監控成員活動；權限只在 Interaction 發生時判斷。
22. 團務結束後不再套用該 scope，並刪除該團務成員對照資料。
23. 狀態面板只顯示目前有效 scope 內已登記玩家，不跨頻道／Thread／Category 混入其他團務。
24. 狀態面板欄位依目前團務的 TRPG system 定義，不由全域層硬編固定欄位。
25. 團務結束後同時刪除狀態面板的暫存玩家狀態，不保留變更歷史。
26. 團務筆記每名玩家每個頻道只保留一份目前白板；再次寫入直接覆寫，不保存版本歷史。
27. `/trpg note last` 只彙整目前頻道的筆記，且每份都顯示紀錄人名稱、標題、上次團務時間與內文。
28. 團務筆記在 session end 後仍保留，且 Message Content Intent 只在明確的 note capture 視窗中讀取下一則訊息。
29. `/save #頻道` 匯出該來源頻道目前的狀態、筆記、持有物與其他 Bot 管理持久資料，不包含一般聊天或擲骰歷史。
30. `/save` 的備份附件只在權限與目的地可見範圍安全時送出，且不改動來源資料。
31. 備份 JSON 具 schema version 並按資料類型分 namespace，V1 不自動 restore。
32. `/thread <玩家...>` 可建立受限分流並複製指定玩家目前資料，不包含聊天或骰骰歷史。
33. `/thread here` 可把分流最新資料合併到目前 scope；既有玩家覆寫、缺少玩家新增，衝突時必須由 KP 選來源。

## 16. 第一版不包含

- 付費常駐主機或資料庫
- 公開 App Directory 上架
- 集中式跨 guild 管理後台
- Bot 擁有者查看其他 guild 的骰表、聊天或擲骰紀錄
- 使用外部服務阻止 Render 休眠
- 使用大型語言模型即時生成 Help 規則答案
