const applicationId = process.env.WAKE_DISCORD_APPLICATION_ID;
const botToken = process.env.WAKE_DISCORD_BOT_TOKEN;

if (!applicationId || !botToken) {
  throw new Error("請設定 WAKE_DISCORD_APPLICATION_ID 與 WAKE_DISCORD_BOT_TOKEN");
}

const response = await fetch(`https://discord.com/api/v10/applications/${applicationId}/commands`, {
  method: "POST",
  headers: {
    Authorization: `Bot ${botToken}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    name: "wake",
    description: "叫醒休眠中的骰塔",
    type: 1,
    contexts: [0],
    integration_types: [0],
  }),
});

const result = await response.json();
if (!response.ok) throw new Error(`Discord 指令註冊失敗 (${response.status}): ${JSON.stringify(result)}`);
console.log(`已註冊 /wake：${result.id}`);
