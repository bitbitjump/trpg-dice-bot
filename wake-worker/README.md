# 骰塔 `/wake` 喚醒器

這是獨立於主 Bot 的 Cloudflare Worker，只處理 `/wake`：

1. Discord 把 `/wake` 送到 Worker。
2. Worker 驗證 Discord 的 Ed25519 簽章並立即私密回覆。
3. Worker 對 Render 的 `/api/wake` 發出請求，觸發免費服務冷啟動。
4. 約 30～60 秒後，使用者重新輸入原本想用的骰塔指令。

主骰塔仍透過 Gateway 接收全部既有指令；因此喚醒器必須使用另一個 Discord Application，避免 Discord 將主骰塔的所有 Interaction 改送到 Worker。

## 部署

1. 在 Discord Developer Portal 建立名為「骰塔喚醒器」的新 Application，於 **Bot** 頁建立 Bot。
2. 從 **General Information** 複製 Public Key。
3. 安裝依賴並登入 Cloudflare：

   ```powershell
   npm install
   npx wrangler login
   ```

4. 保存 Public Key 並部署：

   ```powershell
   npx wrangler secret put DISCORD_PUBLIC_KEY
   npm run deploy
   ```

5. 把部署完成的 `https://dice-tower-wake.<帳號>.workers.dev/` 填入 Discord Application 的 **Interactions Endpoint URL**。
6. 在本機暫時設定喚醒器 Application ID 與 Bot Token，註冊 `/wake`：

   ```powershell
   $env:WAKE_DISCORD_APPLICATION_ID="喚醒器的 Application ID"
   $env:WAKE_DISCORD_BOT_TOKEN="喚醒器的 Bot Token"
   node register-command.mjs
   Remove-Item Env:WAKE_DISCORD_BOT_TOKEN
   ```

7. 以 Guild Install 邀請喚醒器到需要的伺服器；它不需要讀訊息、傳訊息或管理伺服器等權限，只需要 `applications.commands`。

`DISCORD_PUBLIC_KEY` 不是 Bot Token，但仍透過 Worker secret 管理。Bot Token 只用於本機一次性註冊指令，不應寫入檔案、GitHub 或 Worker。
