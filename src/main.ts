import { loadConfig } from "./config.ts";
import { DiscordGateway } from "./discord/gateway.ts";
import { DiscordHandlers } from "./discord/handlers.ts";
import { DiscordChannelTableStore } from "./tables/discord-channel-table-store.ts";
import { startWebServer } from "./web-server.ts";
import { ApprovalManager } from "./approval-manager.ts";
import { UsageMonitor } from "./usage-monitor.ts";
import { DiscordGuildDataStore } from "./trpg/discord-guild-data-store.ts";
import { TrpgService } from "./trpg/service.ts";
import { CocHelpIndex } from "./coc/help.ts";
import { FeatureInteractions } from "./discord/feature-interactions.ts";
import { GaslightTraitIndex } from "./coc/gaslight-traits.ts";
import { CocSheetClient } from "./coc/sheet-client.ts";
import { CocSheetBindingStore } from "./coc/sheet-binding-store.ts";
import { BoundedTaskQueue } from "./concurrency/bounded-task-queue.ts";

const config = loadConfig();
const tables = new DiscordChannelTableStore(config.token, config.applicationId);
const approvals = new ApprovalManager(
  config.token,
  config.applicationId,
  config.clientSecret,
  config.ownerUserId,
  config.publicUrl,
  config.oauthRedirectUri,
);
const usage = new UsageMonitor(config.token, config.ownerUserId, config.renderApiKey, config.renderServiceId);
const guildData = new DiscordGuildDataStore(config.token, config.applicationId);
const trpg = new TrpgService(guildData);
const help = await CocHelpIndex.load();
const traits = await GaslightTraitIndex.load();
const features = new FeatureInteractions(config.token, config.applicationId, trpg, help, traits);
const sheetClient = new CocSheetClient(config.externalHttpTimeoutMs, config.externalHttpMaxRetries);
const sheetBindings = new CocSheetBindingStore(config.token, config.applicationId);
const heavyTasks = new BoundedTaskQueue(config.heavyTaskConcurrency, config.heavyTaskQueueLimit);
console.log(`CoC Help 已載入 ${help.count()} 個詞條`);
console.log(`煤氣燈特徵已載入 ${traits.count()} 格`);
const handlers = new DiscordHandlers(
  config.token,
  config.applicationId,
  tables,
  trpg,
  help,
  features,
  approvals,
  usage,
  sheetClient,
  sheetBindings,
  heavyTasks,
);
const gateway = new DiscordGateway(config.token, (eventName, data) => handlers.dispatch(eventName, data));
const webServer = startWebServer({
  port: config.port,
  applicationId: config.applicationId,
  displayName: config.botDisplayName,
  getGatewayStatus: () => gateway.status(),
  wakeGateway: () => gateway.start(),
  approvals,
  tables,
});

void initializeBackgroundServices().catch((error) => {
  console.error("背景初始化失敗；Web 與 Gateway 會繼續運作", error);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log(`收到 ${signal}，正在關閉`);
    gateway.stop();
    usage.stop();
    webServer.close(() => { process.exitCode = 0; });
  });
}

process.on("unhandledRejection", (error) => console.error("未處理的 Promise rejection", error));
process.on("uncaughtException", (error) => {
  console.error("未捕捉例外", error);
  gateway.stop();
  webServer.close();
  process.exitCode = 1;
});

async function initializeBackgroundServices(): Promise<void> {
  // 冷啟動不得先呼叫 Discord REST：Render 共用出口若正被 Cloudflare 限制，
  // 這些非必要請求會在使用者完成 OAuth 前就打開全域熔斷器。
  // 核准紀錄會在真正需要驗證/建立申請時才讀取；Slash Commands 只由
  // `npm run register` 明確同步，不在每次免費服務喚醒時重送。
  await usage.initialize();
}
