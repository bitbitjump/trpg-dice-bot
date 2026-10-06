import { loadConfig } from "./config.ts";
import { COMMANDS } from "./discord/commands.ts";
import { DiscordGateway } from "./discord/gateway.ts";
import { DiscordHandlers } from "./discord/handlers.ts";
import { registerCommands } from "./discord/rest.ts";
import { DiscordChannelTableStore } from "./tables/discord-channel-table-store.ts";
import { startWebServer } from "./web-server.ts";
import { ApprovalManager } from "./approval-manager.ts";
import { UsageMonitor } from "./usage-monitor.ts";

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
await approvals.initialize();
await usage.initialize();
const handlers = new DiscordHandlers(config.token, config.applicationId, tables, approvals, usage);
const gateway = new DiscordGateway(config.token, (eventName, data) => handlers.dispatch(eventName, data));
const webServer = startWebServer({
  port: config.port,
  applicationId: config.applicationId,
  displayName: config.botDisplayName,
  getGatewayStatus: () => gateway.status(),
  approvals,
  tables,
});

if (config.registerCommandsOnStart) {
  await registerCommands(config.token, config.applicationId, COMMANDS, config.guildId);
  console.log(`Slash Commands 已註冊到${config.guildId ? `測試伺服器 ${config.guildId}` : "全域"}`);
}

gateway.start();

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
