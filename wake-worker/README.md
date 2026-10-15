# 同一隻骰塔的 `/wake`

不建立第二個 Discord Application／Bot。原骰塔的所有 interactions 改由此 Cloudflare Worker 接收；Gateway 繼續處理伺服器事件及限時聊天匯入。網站喚醒仍保留。

## 行為

- `/wake`：驗證 Discord Ed25519 簽章、Application ID 與新鮮度後立即私密回覆；不得等待 Queue I/O 或 Render。以 `waitUntil` 在背景排入只有 `requestedAt` 的 Queue，consumer POST 原 Render `/api/wake`。回覆明確區分「收到指令」與「成功送達／已上線」，並保留網址作為備援。等待約一分鐘、可能更久後再使用其他指令。
- 其他 Slash Commands、按鈕、選單、modal submit：帶原簽章及短送達期限轉送 `/api/interactions`。Render 重新驗證並立即回空 202，沿用既有 REST callback，所以私密回覆、defer 與 type-9 modal 不變。
- Render 冷啟動造成送達逾期：不執行、不排隊重播原操作，只排喚醒；網路錯誤回覆提醒先確認是否有結果，禁止自動重試修改。
- 所有 Worker 對外 fetch 明確使用 `redirect: "manual"`，並只接受預期的 202；不得自動跟隨 3xx 把互動內容傳到另一個站台。Cloudflare Workers 不支援 Node fetch 可接受的 `redirect: "error"`；測試須包含此執行環境差異，不能只測 Node mock。
- 無 cron、無定時輪詢、無保活。Queue 一批敲門一次；HTTP 90 秒、失敗最多重試 2 次、間隔 60 秒，超過 5 分鐘丟棄。
- 不放 Bot Token／OAuth Client Secret 到 Worker；不記錄 payload、角卡、玩家或短效 interaction token。關閉 Worker logs，普通互動不入 Queue。

## 部署順序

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
