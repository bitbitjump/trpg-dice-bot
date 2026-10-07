import { loadConfig } from "./config.ts";
import { COMMANDS } from "./discord/commands.ts";
import { DiscordGateway } from "./discord/gateway.ts";
import { DiscordHandlers } from "./discord/handlers.ts";
import { registerCommands } from "./discord/rest.ts";
import { DiscordChannelTableStore } from "./tables/discord-channel-table-store.ts";
import { startWebServer } from "./web-server.ts";
import { ApprovalManager } from "./approval-manager.ts";
import { UsageMonitor } from "./usage-monitor.ts";
import { DiscordGuildDataStore } from "./trpg/discord-guild-data-store.ts";
import { TrpgService } from "./trpg/service.ts";
import { CocHelpIndex } from "./coc/help.ts";
import { FeatureInteractions } from "./discord/feature-interactions.ts";

const config = loadConfig();
const tables = new DiscordChannelTableStore(config.token, config.applicationId);
const approvals = new ApprovalManager(
  config.token,
  config.applicationId,
  config.clientSecret,
  config.ownerUserId,
  config.publicUrl,
);
const usage = new UsageMonitor(config.token, config.ownerUserId, config.renderApiKey, config.renderServiceId);
const guildData = new DiscordGuildDataStore(config.token, config.applicationId);
const trpg = new TrpgService(guildData);
const help = await CocHelpIndex.load();
const features = new FeatureInteractions(config.token, config.applicationId, trpg, help);
console.log(`CoC Help 已載入 ${help.count()} 個詞條`);
const handlers = new DiscordHandlers(config.token, config.applicationId, tables, trpg, help, features, approvals, usage);
const gateway = new DiscordGateway(config.token, (eventName, data) => handlers.dispatch(eventName, data));
const webServer = startWebServer({
  port: config.port,
  applicationId: config.applicationId,
  displayName: config.botDisplayName,
  getGatewayStatus: () => gateway.status(),
  approvals,
  tables,
});
gateway.start();

void initializeExternalServices().catch((error) => {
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

async function initializeExternalServices(): Promise<void> {
  const results = await Promise.allSettled([approvals.initialize(), usage.initialize()]);
  for (const result of results) {
    if (result.status === "rejected") console.error("外部服務初始化失敗", result.reason);
  }
  if (!config.registerCommandsOnStart) return;
  try {
    await registerCommands(config.token, config.applicationId, COMMANDS, config.guildId);
    console.log(`Slash Commands 已註冊到${config.guildId ? `測試伺服器 ${config.guildId}` : "全域"}`);
  } catch (error) {
    console.error("Discord API 暫時無法註冊 Slash Commands；Bot 將先繼續上線並於下次啟動重試", error);
  }
}
