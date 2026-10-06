import { rollExpression, splitDiscordMessage } from "../engine.ts";
import { parseDiceTable } from "../tables/table-parser.ts";
import { ImportSessionStore } from "../tables/import-sessions.ts";
import type { StoredDiceTable, TableStore } from "../tables/table-store.ts";
import { replyInteraction, sendChannelMessage } from "./rest.ts";
import type { ApprovalManager } from "../approval-manager.ts";
import type { UsageMonitor } from "../usage-monitor.ts";

type CommandOption = { name: string; type: number; value?: string | number | boolean; options?: CommandOption[] };
type Interaction = {
  id: string;
  token: string;
  type: number;
  guild_id?: string;
  channel_id?: string;
  member?: { user?: { id: string }; permissions?: string };
  user?: { id: string };
  data?: { name?: string; options?: CommandOption[]; custom_id?: string };
  message?: { id: string; content: string };
};
type Message = {
  guild_id?: string;
  channel_id: string;
  content: string;
  author: { id: string; bot?: boolean };
};

const MANAGE_GUILD = 0x20n;

export class DiscordHandlers {
  private readonly sessions = new ImportSessionStore();
  private readonly token: string;
  private readonly applicationId: string;
  private readonly tables: TableStore;
  private readonly approvals?: ApprovalManager;
  private readonly usage?: UsageMonitor;

  constructor(token: string, applicationId: string, tables: TableStore, approvals?: ApprovalManager, usage?: UsageMonitor) {
    this.token = token;
    this.applicationId = applicationId;
    this.tables = tables;
    this.approvals = approvals;
    this.usage = usage;
  }

  async dispatch(eventName: string, data: unknown): Promise<void> {
    if (eventName === "INTERACTION_CREATE") await this.handleInteraction(data as Interaction);
    if (eventName === "MESSAGE_CREATE") await this.handleMessage(data as Message);
    if (eventName === "GUILD_CREATE" && this.approvals) {
      const guildId = (data as { id?: string }).id;
      if (guildId && await this.approvals.rejectUnauthorizedGuild(guildId)) {
        console.warn(`已退出未核准伺服器 ${guildId}`);
      }
    }
  }

  private async handleInteraction(interaction: Interaction): Promise<void> {
    if (this.approvals && await this.approvals.handleComponent(interaction)) return;
    if (interaction.type !== 2 || !interaction.data?.name) return;
    try {
      this.usage?.noteChannel(interaction.channel_id);
      if (interaction.guild_id && this.approvals && !await this.approvals.isGuildApproved(interaction.guild_id)) {
        await this.reply(interaction, "此伺服器尚未取得機器人擁有者許可。", true);
        return;
      }
      if (await this.usage?.check(interaction.channel_id)) return;
      if (interaction.data.name === "r" || interaction.data.name === "sr") {
        await this.handleRoll(interaction, interaction.data.name === "sr");
        return;
      }
      if (interaction.data.name === "table") {
        await this.handleTable(interaction);
        return;
      }
      if (interaction.data.name === "privacy") {
        await this.reply(
          interaction,
          [
            "**資料與隱私**",
            "- 不保存一般擲骰、暗骰、聊天內容或操作紀錄。",
            "- 自訂骰表只保存在你目前 Discord 伺服器自己的隱藏資料頻道。",
            "- 不把伺服器資料集中傳回 Bot 擁有者、GitHub 或 Render 檔案系統。",
            "- `/table import` 只在管理員開啟的 5 分鐘 session 內讀取同一使用者、同一頻道的訊息。",
          ].join("\n"),
          true,
        );
        return;
      }
      await this.reply(interaction, "不支援此指令。", true);
    } catch (error) {
      console.error("指令執行失敗", error instanceof Error ? error.name : "UnknownError");
      await this.reply(interaction, `執行失敗：${userFacingError(error)}`, true);
    }
  }

  private async handleRoll(interaction: Interaction, secret: boolean): Promise<void> {
    const expression = option<string>(interaction, "expression");
    if (!expression) throw new Error("缺少 expression");
    const batch = rollExpression({
      expression,
      times: option<number>(interaction, "times") ?? 1,
      display: option<"compact" | "verbose">(interaction, "display") ?? "compact",
      comment: option<string>(interaction, "comment"),
    });
    const marker = secret ? "🔒 **暗骰**\n" : "";
    await this.reply(interaction, `${marker}${batch.text}`, secret);
  }

  private async handleTable(interaction: Interaction): Promise<void> {
    const guildId = interaction.guild_id;
    const channelId = interaction.channel_id;
    const userId = interaction.member?.user?.id ?? interaction.user?.id;
    if (!guildId || !channelId || !userId) throw new Error("自訂骰表只能在 Discord 伺服器頻道中使用");
    const subcommand = interaction.data?.options?.[0];
    if (!subcommand) throw new Error("缺少 table 子指令");

    switch (subcommand.name) {
      case "import": {
        this.requireManageGuild(interaction);
        const name = nestedOption<string>(subcommand, "name");
        if (!name) throw new Error("缺少骰表名稱");
        const replace = nestedOption<boolean>(subcommand, "replace") ?? false;
        this.sessions.create({ guildId, channelId, userId, name, replace });
        await this.reply(
          interaction,
          [
            `已開始匯入「${escapeMarkdown(name)}」。`,
            "請在 **5 分鐘內**於此頻道貼上一則多行訊息；輸入 `cancel` 可取消。",
            "格式：",
            "```text",
            "@dice 1d100",
            "#1 效果 A",
            "#2-5 效果 B",
            "#6-100 效果 C",
            "```",
          ].join("\n"),
          true,
        );
        return;
      }

      case "roll": {
        const name = nestedOption<string>(subcommand, "name");
        if (!name) throw new Error("缺少骰表名稱");
        const table = await this.tables.get(guildId, name);
        if (!table) throw new Error(`找不到骰表「${name}」`);
        const times = nestedOption<number>(subcommand, "times") ?? 1;
        const lines = [`**${escapeMarkdown(table.displayName)}**`];
        for (let index = 0; index < times; index += 1) {
          const roll = rollExpression({ expression: table.diceExpression });
          const value = roll.results[0]!.value;
          if (typeof value !== "number" || !Number.isInteger(value)) throw new Error("骰表骰式未產生整數");
          const entry = table.entries.find((candidate) => value >= candidate.start && value <= candidate.end);
          if (!entry) throw new Error(`骰表沒有涵蓋結果 ${value}`);
          const range = entry.start === entry.end ? `#${value}` : `#${value}（範圍 ${entry.start}-${entry.end}）`;
          lines.push("", `${index + 1}# ${table.diceExpression} = ${value}`, range, sanitizeTableContent(entry.content));
        }
        await this.reply(interaction, lines.join("\n"), false);
        return;
      }

      case "list": {
        const tables = await this.tables.list(guildId);
        const content = tables.length === 0
          ? "此伺服器尚未建立骰表。"
          : ["此伺服器的骰表：", ...tables.map((table) => `- ${escapeMarkdown(table.displayName)}（${table.diceExpression}，${table.entries.length} 條）`)].join("\n");
        await this.reply(interaction, content, true);
        return;
      }

      case "show": {
        const name = nestedOption<string>(subcommand, "name");
        if (!name) throw new Error("缺少骰表名稱");
        const table = await this.tables.get(guildId, name);
        if (!table) throw new Error(`找不到骰表「${name}」`);
        await this.reply(interaction, renderTable(table), true);
        return;
      }

      case "delete": {
        this.requireManageGuild(interaction);
        const name = nestedOption<string>(subcommand, "name");
        const confirmed = nestedOption<boolean>(subcommand, "confirm");
        if (!name) throw new Error("缺少骰表名稱");
        if (!confirmed) throw new Error("你尚未確認刪除；請將 confirm 設為 true");
        const deleted = await this.tables.delete(guildId, name);
        if (!deleted) throw new Error(`找不到骰表「${name}」`);
        await this.reply(interaction, `已刪除骰表「${escapeMarkdown(name)}」。`, true);
        return;
      }

      default:
        throw new Error(`不支援 /table ${subcommand.name}`);
    }
  }

  private async handleMessage(message: Message): Promise<void> {
    if (message.author.bot || !message.guild_id) return;
    this.usage?.noteChannel(message.channel_id);
    if (this.approvals && !await this.approvals.isGuildApproved(message.guild_id)) return;
    const session = this.sessions.get(message.guild_id, message.channel_id, message.author.id);
    if (!session) return;
    if (message.content.trim().toLocaleLowerCase() === "cancel") {
      this.sessions.cancel(session.guildId, session.channelId, session.userId);
      await sendChannelMessage(this.token, message.channel_id, `已取消匯入「${escapeMarkdown(session.name)}」。`);
      return;
    }

    try {
      const parsed = parseDiceTable(message.content, { commandName: session.name });
      const saved = await this.tables.save(session.guildId, session.userId, parsed, session.replace);
      this.sessions.cancel(session.guildId, session.channelId, session.userId);
      await sendChannelMessage(
        this.token,
        message.channel_id,
        [
          `${saved.replaced ? "已覆寫" : "已匯入"}「${escapeMarkdown(saved.table.displayName)}」`,
          `骰式：${saved.table.diceExpression}`,
          `範圍：${saved.table.minResult}-${saved.table.maxResult}`,
          `條目：${saved.table.entries.length}`,
          `覆蓋值：${saved.table.maxResult - saved.table.minResult + 1}/${saved.table.maxResult - saved.table.minResult + 1}`,
        ].join("\n"),
      );
    } catch (error) {
      await sendChannelMessage(
        this.token,
        message.channel_id,
        `匯入失敗：${userFacingError(error)}\n資料尚未儲存；請修正後在 session 到期前重新貼上。`,
      );
    }
  }

  private requireManageGuild(interaction: Interaction): void {
    const permissions = BigInt(interaction.member?.permissions ?? "0");
    if ((permissions & MANAGE_GUILD) === 0n) throw new Error("需要「管理伺服器」權限");
  }

  private async reply(interaction: Interaction, content: string, ephemeral: boolean): Promise<void> {
    await replyInteraction(
      this.applicationId,
      interaction,
      splitDiscordMessage(content),
      ephemeral,
    );
  }
}

function option<T>(interaction: Interaction, name: string): T | undefined {
  return interaction.data?.options?.find((item) => item.name === name)?.value as T | undefined;
}

function nestedOption<T>(subcommand: CommandOption, name: string): T | undefined {
  return subcommand.options?.find((item) => item.name === name)?.value as T | undefined;
}

function renderTable(table: StoredDiceTable): string {
  const previewLimit = 50;
  const lines = [
    `**${escapeMarkdown(table.displayName)}**`,
    `骰式：${table.diceExpression}`,
    `範圍：${table.minResult}-${table.maxResult}`,
    `條目：${table.entries.length}`,
    "",
  ];
  for (const entry of table.entries.slice(0, previewLimit)) {
    const label = entry.start === entry.end ? `#${entry.start}` : `#${entry.start}-${entry.end}`;
    lines.push(`${label} ${sanitizeTableContent(entry.content)}`);
  }
  if (table.entries.length > previewLimit) {
    lines.push("", `尚有 ${table.entries.length - previewLimit} 條未顯示，避免大量訊息洗版。`);
  }
  return lines.join("\n");
}

function sanitizeTableContent(content: string): string {
  return content.replace(/@(everyone|here)/giu, "＠$1");
}

function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_{}\[\]()#+\-.!|>])/gu, "\\$1");
}

function userFacingError(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 1_500);
  return "未知錯誤";
}
