# 同一隻骰塔的 `/wake`

不建立第二個 Discord Application／Bot。原骰塔的所有 interactions 改由此 Cloudflare Worker 接收；Gateway 繼續處理伺服器事件及限時聊天匯入。網站喚醒仍保留。

## 行為

- `/wake`：驗證 Discord Ed25519 簽章、Application ID 與新鮮度後立即私密回覆。Queue consumer 先請求 `GET /healthz` 觸發 Render 冷啟動，再呼叫 `POST /api/wake` 啟動 Gateway。只在 `/healthz` 回報 `gateway_ready: true` 時編輯原回覆為「骰塔已上線」。重試後仍未確認就編輯原回覆並保留網站喚醒。
- 冷啟動先回 HTML 載入頁、503、非 JSON 或短暫連線錯誤時，在本次有限時限內退避等待，不能立刻消耗一次 Queue 嘗試。只有取得應用自己的健康 JSON 後才送喚醒 POST；等待過程若版號改變或 uptime 倒退，代表換了進程，必須重新送一次喚醒。同一進程已接受時只查驗就緒狀態，不重複送 POST。單個 HTTP 請求最多 10 秒，避免單次卡住用光整個喚醒時限。
- 其他 Slash Commands、按鈕、選單、modal submit：帶原簽章及短送達期限轉送 `/api/interactions`。Render 重新驗證並立即回空 202，沿用既有 REST callback，所以私密回覆、defer 與 type-9 modal 不變。
- Render 冷啟動造成送達逾期：不執行、不排隊重播原操作，只排喚醒；網路錯誤回覆提醒先確認是否有結果，禁止自動重試修改。
- 所有對外 fetch 使用 `redirect: "manual"`。互動轉送及 `POST /api/wake` 須回傳預期的 202，Gateway 是否就緒取自 `/healthz` JSON。
- 無 cron 或保活。Queue 每批共用喚醒及查驗流程，最長 85 秒，最多退避重試 2 次，間隔 20 秒，喚醒工作超過 4 分鐘就停止敲 Render，但仍在短效回覆權杖的安全期限內把原訊息改成「狀態確認已逾時」。入列失敗時，背景只嘗試一次短時喚醒並更新回覆。
- 原訊息與初次 ACK 建立先後可能造成暫時的 Discord Unknown Message 404。先短暫等待再重試原訊息編輯，仍失敗才交 Queue 有限退避，不能把 404 當作編輯成功。Discord 429 依 retry_after 延後，401／明確失效 webhook 不反覆重試。不得新增訊息或保存完整錯誤回應。
- 編輯期限與喚醒期限分開：喚醒最多 4 分鐘，原回覆更新最多 14 分鐘，保留 Discord 15 分鐘短效權杖的安全餘裕。同批工作按最早期限規劃等待，較新的工作不能讓舊回覆被略過。
- Queue 暫存請求時間與 `/wake` 的短效回覆權杖，處理後移除。普通互動只入列喚醒時間。Worker logs 停用，無永久 Bot Token／OAuth Client Secret、玩家名單、角卡或聊天入列。

## 部署順序

v2.5 即使健康狀態已 READY，也送一次 `/api/wake` 更新跨程序活動時間。Render 搭配文字骰 Worker 的有效活動時間恢復部署前未閒置的 Gateway，不能只依賴舊程序的記憶體或 READY 回覆。背景健康檢查不得自行續期，沒有新增定期保活。

1. 先部署主程式（包含 `/wake` 指令及簽章驗證入口），啟動 Gateway 後自動同步完整指令。
2. 使用 Workers Free、Queues Free；建立 `dice-tower-wake` Queue。
3. Worker vars 依 `wrangler.jsonc`：同一隻的 `DISCORD_APPLICATION_ID`、`DISCORD_PUBLIC_KEY`，及固定 `RENDER_WAKE_URL`、`RENDER_INTERACTIONS_URL`。自行架設其他 Application 時必須改成自己的值，Render 也需設定 `DISCORD_PUBLIC_KEY`。
4. Producer binding `WAKE_QUEUE` 連上述 Queue；consumer 指向同 Worker，batch 10／wait 1 秒／max retries 2／concurrency 1。停用 observability logs，不設定 cron。
5. 可用 Wrangler 部署；或執行 `node build-dashboard.mjs`，將 `dist/worker.js` 模組上傳 Cloudflare Dashboard，並手動設定上述 vars、binding 及 consumer。
6. 驗證 `/healthz` 及拒絕無效簽章後，才把**原骰塔** Developer Portal → General Information → Interactions Endpoint URL 設成 Worker URL。Discord 會驗證 PONG 及錯誤簽章 401。
7. 用真實 Discord `/wake`、一般指令、按鈕及彈出表單測試。不要把本機 mock 測試宣稱為真實冷啟動驗收。

**回復方式：**清空原 Application 的 Interactions Endpoint URL 並保存，恢復原 Gateway 接收。不要刪 Application、換 Token 或重邀請機器人。

只使用免費方案、不新增付款方式、不升級。Workers／Queues 額度與帳號內其他服務共用；超額可能不可用，不能保證無限免費。刪除了舊版要求第二隻 Bot 的註冊腳本，以免誤用。

官方： [Discord HTTP + REST callback](https://docs.discord.com/developers/interactions/receiving-and-responding)、[Workers Free](https://developers.cloudflare.com/workers/platform/pricing/)、[Queues Free](https://developers.cloudflare.com/queues/platform/pricing/)。
