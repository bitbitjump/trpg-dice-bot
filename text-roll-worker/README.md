# 骰塔常駐文字骰

使用現有骰塔 Application。Render 可照常休眠。此 Worker 維持一條 Discord Gateway 連線，處理已核准且已安裝骰塔的伺服器中完整、新收到的純文字骰式，例如 `2d6`、`6 4d6kh3`。各頻道依序回覆，可並行處理多個團。Slash Commands、按鈕、角卡、骰表、筆記與團務仍由既有 Render／喚醒入口處理。

## 安全與免費界線

- 只在 Workers **Free** 使用一個 SQLite Durable Object，不能升級方案。2 分鐘的排程只檢查這一條 Gateway 連線，必要時依退避重連，不敲 Render。
- 程式先驗證伺服器核准，再辨識可以讀取的頻道事件。普通聊天、機器人訊息、Webhook、逾期訊息不回覆、不儲存、不記錄、不轉送。沒有歷史補抓。
- Render 首次連上 Gateway 及核准有變動時，送出簽名的伺服器 ID 清單。Worker 持久化清單、同步時間，以及 `.roll close` 關閉頻道的 guild/channel ID 集合與 `.roll close server` 關閉伺服器的 guild ID 集合，不保存操作者與指令紀錄，也不讀取核准私訊。排隊中的骰式暫存於記憶體，結果直接回 Discord。
- `DISCORD_TOKEN` 必須是 Cloudflare **Secret**，不得放進本檔、Git、明文 vars 或聊天。無需 OAuth Client Secret、Render API Key 或管理權限。Token 必須對應 `DISCORD_APPLICATION_ID`。
- 健康頁只回模式、連線狀態、錯誤代碼與記憶體內的回覆數量，不回傳訊息、使用者 ID、頻道 ID、工作階段或 Token。
- 128 MB × 86,400 秒約 11,060 GB-s/日；單一常駐物件估算低於 13,000 GB-s/日免費額度，不代表帳號剩餘額度足夠或平台保證 24/7。若超額或試跑不穩，停用並回復原模式，不付費升級。

## 切換順序

1. 以 `wrangler deploy --config text-roll-worker/wrangler.jsonc` 發布，初始 `DICE_GATEWAY_MODE=off`，不連線、不回覆。必須確認帳號是 Free。
2. 在 Cloudflare Dashboard 此 Worker 的 Variables and Secrets 直接設定 `DISCORD_TOKEN` 為 Secret。不要為了試跑逕自重設原骰塔 Token；若沒有現有 Token，需另行規劃兩邊同步更新。
3. 將 Worker 模式改為 `probe`，等排程觸發；以 `/healthz` 驗證 `ready: true`。此時仍不回骰、不轉送任何內容。確認跨數次排程仍能連線，再切換。
4. 將已部署此版本的 Render 設定 `CLOUD_TEXT_ROLL_CHANNELS` 為相同的 `guildId/channelId` 清單。試跑頻道的完整單行骰式只走文字骰；細指令、一般筆記、骰表匯入與 `cancel` 仍由 Render 處理。若筆記正文剛好只有一行骰式，請放進 Markdown 程式碼區塊或加一行說明，以免被當成擲骰。其他頻道仍維持原流程。
5. 將 Worker 模式設為 `live`。設定 Render 的 `CLOUD_TEXT_ROLL_WORKER_URL` 為文字骰 Worker 的 HTTPS 網址並喚醒一次。確認 Worker `/healthz` 顯示 `ready: true` 和 `guildSync: true`。第一次同步前仍使用步驟 4 的試跑範圍。成功同步後，在不同已核准伺服器各擲一次並確認原有細指令。兩邊的 Discord 回覆共用同一訊息 nonce，可防止切換期間重複貼出。

回復：先將 Worker 模式設為 `off`（或關閉排程），再清空 Render 的 `CLOUD_TEXT_ROLL_WORKER_URL` 和 `CLOUD_TEXT_ROLL_CHANNELS`，恢復原本喚醒後的文字骰。保留既有喚醒 Worker 和 Discord 設定。

[Cloudflare 免費額度](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [Discord Gateway](https://docs.discord.com/developers/events/gateway)

## 頻道開關與回覆

### 系統簡寫及有效活動

角色發言另辨識 `pc 呼叫詞 發言`，支援純文字及多行台詞；只轉送這種明確指令，不轉送普通聊天。發言由 Render 的本人角色設定及 Webhook 流程處理，休眠時先自動啟動。`.roll close` 關文字骰，不關 pc。角色設定、角卡圖片及 Webhook 權杖不複製到 DO；DO 仍只持有既有目前活動時間及核准／文字開關設定。版本 2.2.0 的健康端點須顯示同版本且 `ready:true` 才算實際套用成功。

設定 `RENDER_PUBLIC_URL` 為主站 HTTPS 網址。常駐入口另辨識 `cc 偵查 -50`、`sc 0/1d6`、`sc 70 0/1d6`，遵守相同核准名單、文字開關、年齡及去重限制。僅將明確的當次簡寫經 HMAC 轉送主站 `/api/coc-shortcut`；先等健康端點完成冷啟動，真正操作最多送一次。普通文字骰仍直接回覆，不依賴 Render。

`POST /runtime-activity` 使用同一 Secret 的不同 HMAC 領域，保存目前使用／主服務啟用時間。主程式的有效操作送 touch；讀 status 不續期。部署後主程式僅接續未閒置 15 分鐘的使用狀態。DO 的文字骰操作只在主服務原本活躍時延長其閒置時間，不能因每次普通擲骰就啟動休眠主服務。cron 僅維持文字 Gateway，不敲 Render。資料不包含玩家或操作歷史，observability 維持停用。

正式發佈使用 Wrangler 4.171.0 以上，例如 `pnpm dlx wrangler@4.171.0 deploy --config text-roll-worker/wrangler.jsonc --keep-vars --var DICE_GATEWAY_MODE:live --var RENDER_PUBLIC_URL:https://dice-tower-bitbitjump-oregon.onrender.com/`。新版本先部署這個 Worker，再部署主程式，保留既有 Secret 及 DO 資料。設定檔的 `code_update_strategy.mode = immediate` 避免既有連線繼續執行舊程式；部署後必須確認健康端點的程式 `version` 與 `ready:true`，不能只看發佈成功。立即套用會讓 Gateway 重新連線，重複來源訊息的回覆仍以同一 nonce 去重。

成員在頻道單獨送出 `.roll close` 即關閉該頻道的文字骰，單獨送出 `.roll open` 重新開啟。關閉時控制指令仍可用，`/r`、`/sr` 與其他頻道保持原有行為。設定保存於既有 Durable Object，重啟不會恢復成開啟。控制指令與擲骰在同頻道依序處理，重複訊息 ID 不再次寫入或回覆。

整個伺服器使用 `.roll close server`／`.roll open server`，只允許伺服器擁有者、Administrator 或有 Manage Guild 權限者。權限只在明確操作時向 Discord 即時確認。伺服器關閉會蓋過各頻道設定，單頻道 `.roll open` 不會繞過它。重新開啟伺服器後，個別關閉的頻道仍維持關閉。伺服器開關也保存在既有 DO，重啟後保留。Discord `/help robot` 與網站「指令說明」同步列出兩種範圍。

每次擲骰只發一則回覆，格式為顯示提及擲骰者、原骰式、完整骰值。只顯示提及而不發通知，乘號保持可見。超長結果仍用同一則附件回覆。

更新程式時先 dry-run，再按上方固定工具版本與 live 參數發佈，保留現有 Secret 與 vars；不得用檔案內的初始 off 模式覆蓋正式服務。Render 設定了 `CLOUD_TEXT_ROLL_WORKER_URL` 後，文字骰及文字開關只交此 Worker，短期同步失敗不會啟用另一條忽略開關的備援讀骰路徑。
