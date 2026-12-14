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
import { LocalTextRollControl } from "./discord/text-roll-control.ts";
import { loadPulpHelp } from "./coc/pulp-help.ts";
import { FeatureInteractions } from "./discord/feature-interactions.ts";
import { GaslightTraitIndex } from "./coc/gaslight-traits.ts";
import { CocSheetClient } from "./coc/sheet-client.ts";
import { CocSheetBindingStore } from "./coc/sheet-binding-store.ts";
import { BoundedTaskQueue } from "./concurrency/bounded-task-queue.ts";
import { COMMANDS } from "./discord/commands.ts";
import { ensureCommandsRegistered } from "./discord/rest.ts";
import { isDiscordUserActivity, RenderActivityTouch } from "./render-activity.ts";
import { CloudRuntimeActivity } from "./runtime-activity.ts";
import { readShortcut, shortcutSignatureHeader } from "./coc/shortcut-bridge.ts";
import { createHttpInteractionHandler } from "./discord/http-interactions.ts";
import { textRollScopes } from "./discord/text-roll-scope.ts";
import { TextRollApprovalSync } from "./discord/text-roll-approvals.ts";
import { loadDndHelp } from "./dnd/help.ts";
import { DndSheetClient } from "./dnd/sheet-client.ts";
import { DndSheetBindingStore } from "./dnd/sheet-binding-store.ts";
import { DiscordProfileStore } from "./profile/store.ts";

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
const profiles = new DiscordProfileStore(config.token);
const workerUrl = process.env.CLOUD_TEXT_ROLL_WORKER_URL?.trim();
const cloudTextRoll = workerUrl
  ? new TextRollApprovalSync(workerUrl, config.token, () => approvals.persistedGuildSnapshot())
  : undefined;
if (cloudTextRoll) approvals.onPersistedGuildsChanged = () => cloudTextRoll.refresh();
const usage = new UsageMonitor(config.token, config.ownerUserId, config.renderApiKey, config.renderServiceId);
const guildData = new DiscordGuildDataStore(config.token, config.applicationId);
const trpg = new TrpgService(guildData);
const help = await CocHelpIndex.load();
const pulpHelp = await loadPulpHelp(help);
const dx3Help = await CocHelpIndex.load(new URL("../data/DX3_規則詞條.csv", import.meta.url));
const dndHelp = await loadDndHelp();
const traits = await GaslightTraitIndex.load();
const features = new FeatureInteractions(config.token, config.applicationId, trpg, help, traits);
const sheetClient = new CocSheetClient(config.externalHttpTimeoutMs, config.externalHttpMaxRetries);
const sheetBindings = new CocSheetBindingStore(config.token, config.applicationId);
const dndSheetClient = new DndSheetClient(config.externalHttpTimeoutMs, config.externalHttpMaxRetries);
const dndSheetBindings = new DndSheetBindingStore(config.token, config.applicationId);
const heavyTasks = new BoundedTaskQueue(config.heavyTaskConcurrency, config.heavyTaskQueueLimit);
const renderActivity = new RenderActivityTouch(config.publicUrl);
const runtimeActivity = workerUrl ? new CloudRuntimeActivity(workerUrl, config.token) : undefined;
function noteActivity(): void {
  renderActivity.touch();
  void runtimeActivity?.touch().catch(() => console.warn("暫時無法同步目前活動時間"));
}
console.log(`CoC Help 已載入 ${help.count()} 個詞條`);
console.log(`DX3 Help 已載入 ${dx3Help.count()} 個詞條`);
console.log(`D&D Help 已載入 ${dndHelp.count()} 個詞條`);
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
  textRollScopes(process.env.CLOUD_TEXT_ROLL_CHANNELS),
  () => Boolean(workerUrl),
  dx3Help,
  dndHelp,
  dndSheetClient,
  dndSheetBindings,
  new LocalTextRollControl(guildData),
);
let commandSyncStarted = false;
const gateway = new DiscordGateway(config.token, async (eventName, data) => {
  if (isDiscordUserActivity(eventName, data)) noteActivity();
  await handlers.dispatch(eventName, data, noteActivity);
  if (eventName === "READY") {
    cloudTextRoll?.refresh();
    void handlers.reconcileGuildApprovals();
  }
  if (eventName === "READY" && !commandSyncStarted) {
    commandSyncStarted = true;
    void ensureCommandsRegistered(config.token, config.applicationId, COMMANDS, config.guildId)
      .then((changed) => console.log(changed ? "Slash Commands 已同步新版結構" : "Slash Commands 已是最新版本"))
      .catch((error) => console.error("Slash Commands 背景同步失敗；Bot 其餘功能仍可使用", error));
  }
});
// Refresh only from an already awake Render process. The Worker never polls Render.
const approvalSyncTimer = setInterval(() => {
  if (!gateway.status().gatewayReady) return;
  cloudTextRoll?.refresh();
  void handlers.reconcileGuildApprovals();
}, 60_000).unref();
const webServer = startWebServer({
  port: config.port,
  applicationId: config.applicationId,
  displayName: config.botDisplayName,
  getGatewayStatus: () => gateway.status(),
  buildRevision: process.env.RENDER_GIT_COMMIT,
  wakeGateway: async () => { gateway.start(); renderActivity.touch(); await runtimeActivity?.touch().catch(() => console.warn("暫時無法保存喚醒狀態")); },
  handleCocShortcut: async (request, response) => {
    const parts: Buffer[] = []; let length = 0;
    for await (const part of request) { length += part.length; if (length > 16_000) { response.writeHead(413); response.end(); return; } parts.push(part); }
    const message = await readShortcut(Buffer.concat(parts).toString("utf8"), String(request.headers[shortcutSignatureHeader.toLowerCase()] ?? ""), config.token);
    if (!message) { response.writeHead(401); response.end(); return; }
    gateway.start(); noteActivity();
    // Handler claims the message synchronously before awaiting state/Discord I/O.
    void handlers.handleTextShortcut(message).catch(() => console.warn("文字檢定處理未完成"));
    response.writeHead(202, { "Cache-Control": "no-store" }); response.end();
  },
  approvals,
  tables,
  profiles,
  ruleLibraries: [
    { id: "coc", label: "CoC 7 版", index: help, example: "年齡調整、卡特、食屍鬼" },
    { id: "pulp", label: "Pulp Cthulhu", index: pulpHelp, example: "英雄原型、幸運、避免死亡",
      description: "共用 CoC 7 版的武器條目與數值，Pulp 的天賦、幸運與英雄傷勢另列。", relatedSystems: ["coc"] },
    { id: "dx3", label: "Double Cross 3rd", index: dx3Help, example: "判定、Critical、侵蝕率" },
    { id: "dnd", label: "D&D 5e（2014／2024）", index: dndHelp, example: "人類定身術、法師、塑能學派、人類",
      description: "預設顯示 2014 舊版（SRD 5.1）；2024 新版（SRD 5.2.1）以版次分類與名稱後綴並存。" },
  ],
  handleHttpInteraction: config.discordPublicKey ? createHttpInteractionHandler({
    publicKey: config.discordPublicKey,
    applicationId: config.applicationId,
    dispatch: async (interaction) => {
      gateway.start();
      if (isDiscordUserActivity("INTERACTION_CREATE", interaction)) noteActivity();
      await handlers.dispatch("INTERACTION_CREATE", interaction, noteActivity);
    },
  }) : undefined,
});

void initializeBackgroundServices().catch((error) => {
  console.error("背景初始化失敗；Web 與 Gateway 會繼續運作", error);
});
// A deploy replaces process memory. Resume only an unexpired user-activity lease.
void runtimeActivity?.shouldResume().then((resume) => { if (resume) gateway.start(); })
  .catch(() => console.warn("暫時無法讀取更新前的啟用狀態；仍可使用喚醒入口"));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log(`收到 ${signal}，正在關閉`);
    gateway.stop();
    clearInterval(approvalSyncTimer);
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
  // 這些非必要請求會在使用者喚醒 Gateway 前就打開全域熔斷器。
  // 核准紀錄會在真正需要驗證/建立申請時才讀取；Slash Commands 會等
  // Gateway READY 後比對現有結構，只有版本不同時才重送。
  await usage.initialize();
}
