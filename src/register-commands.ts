import { COMMANDS } from "./discord/commands.ts";
import { loadConfig } from "./config.ts";
import { registerCommands } from "./discord/rest.ts";

const config = loadConfig();
const result = await registerCommands(config.token, config.applicationId, COMMANDS, config.guildId);
const scope = config.guildId ? `伺服器 ${config.guildId}` : "全域";
console.log(`已向 ${scope} 註冊 ${Array.isArray(result) ? result.length : COMMANDS.length} 個頂層指令。`);
