# 骰塔常駐文字骰｜單頻道試跑

使用現有骰塔 Application。Render 可照常休眠；此獨立 Worker 維持一條 Discord Gateway 連線，只處理允許清單中完整且新收到的純文字骰式，例如 `2d6`、`6 4d6kh3`。Slash Commands、按鈕、角卡、骰表、筆記與團務仍由既有 Render／喚醒入口處理。不靠定時請求喚醒 Render。

## 安全與免費界線

- 只在 Workers **Free** 使用一個 SQLite Durable Object，不能升級方案。2 分鐘的排程只檢查這一條 Gateway 連線，必要時依退避重連，不敲 Render。
- Discord 的 Gateway 可能送來機器人可讀的其他頻道事件；程式先依 guild/channel 清單排除，才辨識骰式。普通聊天、機器人訊息、Webhook、逾期訊息不回覆、不儲存、不記錄、不轉送。沒有歷史補抓。
- `DISCORD_TOKEN` 必須是 Cloudflare **Secret**，不得放進本檔、Git、明文 vars 或聊天。無需 OAuth Client Secret、Render API Key 或管理權限。Token 必須對應 `DISCORD_APPLICATION_ID`。
- 健康頁只回模式、連線狀態、錯誤代碼與記憶體內的回覆數量，不回傳訊息、使用者 ID、頻道 ID、工作階段或 Token。
- 128 MB × 86,400 秒約 11,060 GB-s/日；單一常駐物件估算低於 13,000 GB-s/日免費額度，不代表帳號剩餘額度足夠或平台保證 24/7。若超額或試跑不穩，停用並回復原模式，不付費升級。

## 切換順序

1. 以 `wrangler deploy --config text-roll-worker/wrangler.jsonc` 發布，初始 `DICE_GATEWAY_MODE=off`，不連線、不回覆。必須確認帳號是 Free。
2. 在 Cloudflare Dashboard 此 Worker 的 Variables and Secrets 直接設定 `DISCORD_TOKEN` 為 Secret。不要為了試跑逕自重設原骰塔 Token；若沒有現有 Token，需另行規劃兩邊同步更新。
3. 將 Worker 模式改為 `probe`，等排程觸發；以 `/healthz` 驗證 `ready: true`。此時仍不回骰、不轉送任何內容。確認跨數次排程仍能連線，再切換。
4. 將已部署此版本的 Render 設定 `CLOUD_TEXT_ROLL_CHANNELS` 為相同的 `guildId/channelId` 清單。試跑頻道的完整單行骰式只走文字骰；細指令、一般筆記、骰表匯入與 `cancel` 仍由 Render 處理。若筆記正文剛好只有一行骰式，請放進 Markdown 程式碼區塊或加一行說明，以免被當成擲骰。其他頻道仍維持原流程。
5. 將 Worker 模式設為 `live`。在 Render 休眠時，在指定頻道傳一次 `2d6`，確認恰好一則原骰塔的公開結果，再確認原有細指令。兩邊的 Discord 回覆共用同一訊息 nonce，可防止切換期間重複貼出。

回復：先將 Worker 模式設為 `off`（或關閉排程），再將 Render 的 `CLOUD_TEXT_ROLL_CHANNELS` 清空，恢復原本喚醒後的文字骰。保留既有喚醒 Worker 和 Discord 設定。新 Worker 只有在 `live` 才會送出文字骰；任何未完成切換不得宣稱已支援免喚醒。

[Cloudflare 免費額度](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [Discord Gateway](https://docs.discord.com/developers/events/gateway)
