import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ApprovalManager, ManagementSession, OAuthMode } from "./approval-manager.ts";
import type { StoredDiceTable, TableStore } from "./tables/table-store.ts";
import { parseDiceTable } from "./tables/table-parser.ts";
import { COC_GUIDE_CSS, COC_GUIDE_PATH, COC_GUIDE_SECTIONS, COC_PRACTICE, COC_SESSION_EXAMPLE } from "./coc/web-guide.ts";
import { DX3_EXPLANATION, DX3_GUIDE_CSS, DX3_GUIDE_PATH, DX3_PRACTICE } from "./dx3/web-guide.ts";
import { DND_EXPLANATION, DND_GUIDE_CSS, DND_GUIDE_PATH, DND_PRACTICE } from "./dnd/web-guide.ts";
import { COMMAND_PRACTICE_CSS, renderCommandPractice, renderScenarioPractice } from "./web-command-practice.ts";
import { weaponPresetsFromEntries, weaponPublicText } from "./coc/weapon-presets.js";
import { kpReferenceSections, type CocHelpEntry, type CocHelpIndex } from "./coc/help.ts";
import { chineseInstructionHtml } from "./discord/command-language.js";
import { normalizeProfile } from "./profile/model.ts";
import { renderProfilePage } from "./profile/page.ts";
import type { ProfileStore } from "./profile/store.ts";

type GatewayStatus = { gatewayReady: boolean; user?: string };
type WebManagementSession = { token: string; expiresAt: number };
type RuleLibrary = { id: string; label: string; index: CocHelpIndex; example: string; description?: string; relatedSystems?: readonly string[] };
const RULES_PATH = "/rules";
const GLOBAL_PRACTICE_PATH = "/commands/global";
const guideScripts = new Map([
  ["/commands/command-language.js", readFileSync(new URL("./discord/command-language.js", import.meta.url))],
  ["/commands/practice-ui.js", readFileSync(new URL("./web-practice-ui.js", import.meta.url))],  ["/commands/command-practice.js", readFileSync(new URL("./web-command-practice.js", import.meta.url))],
  [`${COC_GUIDE_PATH}/practice.js`, readFileSync(new URL("./coc/web-practice.js", import.meta.url))],
  [`${COC_GUIDE_PATH}/check-rules.js`, readFileSync(new URL("./coc/check-rules.js", import.meta.url))],
  [`${COC_GUIDE_PATH}/weapon-presets.js`, readFileSync(new URL("./coc/weapon-presets.js", import.meta.url))],
  [`${DX3_GUIDE_PATH}/practice.js`, readFileSync(new URL("./dx3/web-practice.js", import.meta.url))],
  [`${DX3_GUIDE_PATH}/check-rules.js`, readFileSync(new URL("./dx3/check-rules.js", import.meta.url))],
  [`${DND_GUIDE_PATH}/practice.js`, readFileSync(new URL("./dnd/web-practice.js", import.meta.url))],
  [`${DND_GUIDE_PATH}/check-rules.js`, readFileSync(new URL("./dnd/check-rules.js", import.meta.url))],
]);

export type WebServerOptions = {
  port: number;
  applicationId: string;
  displayName: string;
  getGatewayStatus: () => GatewayStatus;
  buildRevision?: string;
  wakeGateway?: () => void | Promise<void>;
  approvals?: ApprovalManager;
  tables?: TableStore;
  profiles?: ProfileStore;
  ruleLibraries?: readonly RuleLibrary[];
  handleHttpInteraction?: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  handleCocShortcut?: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
};

export function startWebServer(options: WebServerOptions) {
  const startedAt = Date.now();
  const managementSessions = new Map<string, WebManagementSession>();
  const server = createServer((request, response) => {
    void handleRequest(request, response, options, startedAt, managementSessions).catch((error) => {
      console.error("HTTP request 處理失敗", error instanceof Error ? error.message : "UnknownError");
      if (!response.headersSent) response.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
      response.end(renderNotice("發生錯誤", error instanceof Error ? error.message : "伺服器發生錯誤"));
    });
  });
  server.listen(options.port, "0.0.0.0", () => {
    console.log(`喚醒頁已監聽 0.0.0.0:${options.port}`);
  });
  return server;
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: WebServerOptions,
  startedAt: number,
  managementSessions: Map<string, WebManagementSession>,
): Promise<void> {
    try {
      applySecurityHeaders(response);
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      if (request.method === "POST" && url.pathname === "/api/coc-shortcut" && options.handleCocShortcut) {
        await options.handleCocShortcut(request, response); return;
      }
      if (request.method === "POST" && url.pathname === "/api/interactions" && options.handleHttpInteraction) {
        await options.handleHttpInteraction(request, response);
        return;
      }
      if (request.method === "GET" && url.pathname === "/healthz") {
        const gateway = options.getGatewayStatus();
        response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({
          ok: true,
          gateway_ready: gateway.gatewayReady,
          user: gateway.user ?? null,
          uptime_seconds: Math.floor((Date.now() - startedAt) / 1_000),
          revision: options.buildRevision && /^[a-f0-9]{7,40}$/iu.test(options.buildRevision) ? options.buildRevision : null,
        }));
        return;
      }
      if (request.method === "GET" && url.pathname === "/") {
        const navigation = request.headers["sec-fetch-mode"] === "navigate"
          && request.headers["sec-fetch-dest"] === "document"
          && !request.headers["sec-purpose"] && !request.headers.purpose;
        if (navigation) void Promise.resolve(options.wakeGateway?.()).catch(() => console.warn("暫時無法保存喚醒狀態"));
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        response.end(renderLandingPage(options.displayName, options.applicationId, Boolean(options.approvals), Boolean(options.ruleLibraries?.length), Boolean(options.profiles), navigation));
        return;
      }
      if (request.method === "GET" && url.pathname === "/oauth/start" && options.approvals) {
        const requestedMode = url.searchParams.get("mode");
        const mode: OAuthMode = requestedMode === "manage" || requestedMode === "profile" ? requestedMode : "install";
        const location = options.approvals.oauthStartUrl(mode);
        const oauthState = new URL(location).searchParams.get("state") ?? "";
        response.writeHead(302, {
          Location: location,
          "Set-Cookie": `oauth_state=${encodeURIComponent(oauthState)}; HttpOnly; Secure; SameSite=Lax; Path=/oauth; Max-Age=600`,
          "Cache-Control": "no-store",
        });
        response.end();
        return;
      }
      if (request.method === "GET" && url.pathname === "/oauth/callback" && options.approvals) {
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        if (!code || !state) throw new Error("Discord 沒有回傳完整的登入授權資料");
        const cookieState = readCookie(request.headers.cookie, "oauth_state");
        if (!cookieState || cookieState !== state) throw new Error("登入狀態驗證失敗，請返回首頁重新申請");
        const result = await options.approvals.exchangeOAuth(code, state);
        if (result.mode === "manage" || result.mode === "profile") {
          const session = options.approvals.createManagementSession(result.user, result.guilds);
          const sid = randomBytes(24).toString("base64url");
          managementSessions.set(sid, { token: session, expiresAt: Date.now() + 60 * 60_000 });
          removeExpiredManagementSessions(managementSessions);
          response.writeHead(303, {
            Location: `/${result.mode === "profile" ? "profile" : "manage"}?sid=${encodeURIComponent(sid)}`,
            "Set-Cookie": [
              "oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/oauth; Max-Age=0",
              managementCookie(session),
            ],
            "Cache-Control": "no-store",
          });
          response.end();
          return;
        }
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Set-Cookie": "oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/oauth; Max-Age=0",
          "Cache-Control": "no-store",
        });
        response.end(renderGuildPicker(options.displayName, result.user, result.guilds, options.approvals));
        return;
      }
      if (request.method === "POST" && url.pathname === "/request-access" && options.approvals) {
        const body = new URLSearchParams(await readBody(request));
        const requestToken = body.get("request_token");
        if (!requestToken) throw new Error("缺少申請資料");
        const statusToken = await options.approvals.createRequest(requestToken);
        response.writeHead(303, { Location: `/status?request=${encodeURIComponent(statusToken)}`, "Cache-Control": "no-store" });
        response.end();
        return;
      }
      if (request.method === "GET" && url.pathname === "/status" && options.approvals) {
        const token = url.searchParams.get("request");
        if (!token) throw new Error("缺少申請狀態資料");
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        response.end(renderStatusPage(options.displayName, token));
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/status" && options.approvals) {
        const token = url.searchParams.get("request");
        if (!token) throw new Error("缺少申請狀態資料");
        const status = await options.approvals.getStatus(token);
        response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify(status));
        return;
      }
      if (request.method === "GET" && url.pathname === "/manage" && options.approvals && options.tables) {
        const resolved = managementSession(request, options.approvals, managementSessions, url.searchParams.get("sid"));
        const session = resolved.session;
        session.guilds = (await Promise.all(session.guilds.map(async (guild) =>
          await options.approvals!.isGuildApproved(guild.id) ? guild : undefined
        ))).filter((guild): guild is { id: string; name: string } => guild !== undefined);
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Set-Cookie": managementCookie(resolved.token),
        });
        response.end(renderManagementHome(options.displayName, session, resolved.sid));
        return;
      }
      if (request.method === "GET" && url.pathname === "/commands") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        response.end(renderCommandsPage(options.displayName));
        return;
      }
      if (request.method === "GET" && url.pathname === "/profile") {
        if (!options.approvals || !options.profiles) {
          response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
          response.end(renderNotice("TRPG 五癮檢測", "Discord 登入與帳號保存尚未設定"));
          return;
        }
        const token = readCookie(request.headers.cookie, "manage_session");
        const requestedSid = url.searchParams.get("sid");
        if (!token && !requestedSid) {
          response.writeHead(303, { Location: "/oauth/start?mode=profile", "Cache-Control": "no-store" });
          response.end();
          return;
        }
        const resolved = managementSession(request, options.approvals, managementSessions, requestedSid);
        let profile;
        try {
          profile = await options.profiles.load(resolved.session.userId);
        } catch (error) {
          console.warn("Discord 跑團偏好暫時無法載入；改用瀏覽器本機進度", error instanceof Error ? error.message : "UnknownError");
        }
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Set-Cookie": managementCookie(resolved.token),
        });
        response.end(renderProfilePage(options.displayName, resolved.session.userName, profile, resolved.sid));
        return;
      }
      if ((request.method === "GET" || request.method === "PUT" || request.method === "DELETE")
        && url.pathname === "/api/profile" && options.approvals && options.profiles) {
        const resolved = managementSession(request, options.approvals, managementSessions, url.searchParams.get("sid"));
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        if (request.method === "GET") {
          response.writeHead(200);
          response.end(JSON.stringify({ profile: await options.profiles.load(resolved.session.userId) ?? null }));
          return;
        }
        assertSameOrigin(request);
        if (request.method === "DELETE") {
          response.writeHead(200);
          response.end(JSON.stringify({ deleted: await options.profiles.delete(resolved.session.userId) }));
          return;
        }
        let body: unknown;
        try {
          body = JSON.parse(await readBody(request, 100_000)) as unknown;
        } catch {
          response.writeHead(400);
          response.end('{"error":"跑團偏好資料格式無效"}');
          return;
        }
        const profile = await options.profiles.save(resolved.session.userId, normalizeProfile(body));
        response.writeHead(200);
        response.end(JSON.stringify({ profile }));
        return;
      }
      if (request.method === "GET" && url.pathname === RULES_PATH && options.ruleLibraries?.length) {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        response.end(renderRulesPage(options.displayName, options.ruleLibraries, url.searchParams));
        return;
      }
      if (request.method === "GET" && [COC_GUIDE_PATH, DX3_GUIDE_PATH, DND_GUIDE_PATH, GLOBAL_PRACTICE_PATH].includes(url.pathname)) {
        applySecurityHeaders(response, true);
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        response.end(url.pathname === DX3_GUIDE_PATH ? renderDx3Guide(options.displayName)
          : url.pathname === DND_GUIDE_PATH ? renderDndGuide(options.displayName)
          : url.pathname === GLOBAL_PRACTICE_PATH ? renderGlobalPractice(options.displayName)
          : renderCocGuide(options.displayName));
        return;
      }
      if (request.method === "GET" && url.pathname === `${COC_GUIDE_PATH}/weapon-data.js`) {
        const help = options.ruleLibraries?.find((library) => library.id === "coc")?.index;
        response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
        response.end(`export const WEAPON_PRESETS = ${JSON.stringify(weaponPresetsFromEntries(help?.allEntries() ?? []))};`);
        return;
      }
      const guideScript = request.method === "GET" ? guideScripts.get(url.pathname) : undefined;
      if (guideScript) {
        response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
        response.end(guideScript);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/wake") {
        await options.wakeGateway?.();
        response.writeHead(202, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end('{"ok":true}');
        return;
      }
      if (request.method === "GET" && url.pathname === "/manage/guild" && options.approvals && options.tables) {
        const resolved = managementSession(request, options.approvals, managementSessions, url.searchParams.get("sid"));
        const session = resolved.session;
        const guild = managedGuild(session, url.searchParams.get("guild"));
        if (!await options.approvals.isGuildApproved(guild.id)) throw new Error("骰塔尚未獲准加入此伺服器");
        const tables = await options.tables.list(guild.id);
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        response.end(renderGuildManagement(options.displayName, session, guild, tables, options.approvals, url.searchParams, resolved.sid));
        return;
      }
      if (request.method === "GET" && url.pathname === "/manage/table.json" && options.approvals && options.tables) {
        const { session } = managementSession(request, options.approvals, managementSessions, url.searchParams.get("sid"));
        const guild = managedGuild(session, url.searchParams.get("guild"));
        if (!await options.approvals.isGuildApproved(guild.id)) throw new Error("骰塔尚未獲准加入此伺服器");
        const name = url.searchParams.get("name") ?? "";
        const table = await options.tables.get(guild.id, name);
        if (!table) throw new Error("找不到這份骰表");
        const filename = `${safeFilename(table.displayName)}.json`;
        response.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
          "Cache-Control": "no-store",
        });
        response.end(`${JSON.stringify(table, null, 2)}\n`);
        return;
      }
      if (request.method === "GET" && url.pathname === "/manage/table/edit" && options.approvals && options.tables) {
        const resolved = managementSession(request, options.approvals, managementSessions, url.searchParams.get("sid"));
        const guild = managedGuild(resolved.session, url.searchParams.get("guild"));
        if (!await options.approvals.isGuildApproved(guild.id)) throw new Error("骰塔尚未獲准加入此伺服器");
        const requestedName = url.searchParams.get("name");
        const table = requestedName ? await options.tables.get(guild.id, requestedName) : undefined;
        if (requestedName && !table) throw new Error("找不到這份骰表");
        const saveToken = options.approvals.createTableSaveToken(resolved.session, guild.id, table?.displayName);
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        response.end(renderTableEditor(
          options.displayName,
          guild,
          table ? { originalName: table.displayName, name: table.displayName, source: tableSource(table) } : undefined,
          saveToken,
          resolved.sid,
        ));
        return;
      }
      if (request.method === "POST" && url.pathname === "/manage/table/save" && options.approvals && options.tables) {
        const body = new URLSearchParams(await readBody(request, 2_000_000));
        const resolved = managementSession(request, options.approvals, managementSessions, body.get("sid"));
        const action = options.approvals.verifyTableSave(resolved.session, body.get("action_token") ?? "");
        const guild = managedGuild(resolved.session, action.guildId);
        if (!await options.approvals.isGuildApproved(guild.id)) throw new Error("骰塔尚未獲准加入此伺服器");
        const name = (body.get("name") ?? "").trim();
        const source = body.get("source") ?? "";
        try {
          const parsed = parseDiceTable(source, { commandName: name });
          if (action.originalName) await options.tables.update(guild.id, resolved.session.userId, action.originalName, parsed);
          else await options.tables.save(guild.id, resolved.session.userId, parsed, false);
          response.writeHead(303, {
            Location: `/manage/guild?guild=${encodeURIComponent(guild.id)}&${action.originalName ? "updated" : "created"}=1${sidParameter(resolved.sid)}`,
            "Cache-Control": "no-store",
          });
          response.end();
        } catch (error) {
          const saveToken = options.approvals.createTableSaveToken(resolved.session, guild.id, action.originalName);
          response.writeHead(400, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
          response.end(renderTableEditor(options.displayName, guild, {
            originalName: action.originalName,
            name,
            source,
            error: error instanceof Error ? error.message : "骰表儲存失敗",
          }, saveToken, resolved.sid));
        }
        return;
      }
      if (request.method === "POST" && url.pathname === "/manage/table/delete" && options.approvals && options.tables) {
        const body = new URLSearchParams(await readBody(request));
        const resolved = managementSession(request, options.approvals, managementSessions, body.get("sid"));
        const session = resolved.session;
        const actionToken = body.get("action_token") ?? "";
        const action = options.approvals.verifyTableAction(session, actionToken);
        if (!await options.approvals.isGuildApproved(action.guildId)) throw new Error("骰塔尚未獲准加入此伺服器");
        await options.tables.delete(action.guildId, action.tableName);
        response.writeHead(303, {
          Location: `/manage/guild?guild=${encodeURIComponent(action.guildId)}&deleted=1${sidParameter(resolved.sid)}`,
          "Cache-Control": "no-store",
        });
        response.end();
        return;
      }
      if (request.method === "POST" && url.pathname === "/manage/logout") {
        const body = new URLSearchParams(await readBody(request));
        const sid = body.get("sid");
        if (sid) managementSessions.delete(sid);
        response.writeHead(303, {
          Location: "/",
          "Set-Cookie": "manage_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0",
          "Cache-Control": "no-store",
        });
        response.end();
        return;
      }
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("找不到此頁面");
    } catch (error) {
      throw error;
    }
}

function renderLandingPage(displayName: string, applicationId: string, approvalEnabled: boolean, hasRules: boolean, profileEnabled: boolean, wakingOnNavigation: boolean): string {
  const title = escapeHtml(displayName);
  const inviteUrl = approvalEnabled
    ? "/oauth/start"
    : `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(applicationId)}&permissions=101392&integration_type=0&scope=bot%20applications.commands`;
  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title}｜TRPG Discord 機器人</title>
  <style>
    :root{color-scheme:dark;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
    *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:.65rem;background:#17181c;color:#f5f5f5}
    main{width:min(40rem,100%);padding:1.75rem;border:1px solid #34363f;border-radius:1rem;background:#23252b;box-shadow:0 1rem 3rem #0005}
    h1{margin:0 0 .65rem;font-size:1.5rem}p{margin:.7rem 0;line-height:1.5}#state{padding:.8rem .9rem;border-radius:.6rem;background:#30333c}.ready{color:#78e08f}.waiting{color:#ffd36a}
    #wake-retry{margin:.4rem 0 .75rem;padding:.45rem .75rem;color:inherit;background:#3a3d46;border:1px solid #63687b;border-radius:.45rem;font:inherit;cursor:pointer}
    small{display:block;color:#b8bbc6;line-height:1.5}.command-spotlight{margin-top:1.1rem;padding:1.1rem;border:1px solid #3f4350;border-radius:.65rem;background:#2b2e35}.command-spotlight strong,.command-spotlight span{display:block}.command-spotlight code{display:inline-block;margin:.7rem 0 .45rem;padding:.3rem .5rem;border-radius:.35rem;background:#191a1f;color:#fff}.command-spotlight span{color:#d4d6dc;line-height:1.5}.command-spotlight a{display:inline-block;margin-top:.7rem;color:#aeb8ff;text-decoration:none;font-size:.9rem}.home-actions{display:grid;grid-template-columns:1fr;gap:.55rem;margin-top:1rem;padding-top:1rem;border-top:1px solid #3a3d46}
    .invite{display:grid;place-items:center;min-height:2.75rem;padding:.55rem .7rem;border-radius:.55rem;background:#5865f2;color:white;text-align:center;text-decoration:none;font-size:.92rem;font-weight:700}.invite.secondary{background:#3a3d46}.invite:hover{filter:brightness(1.12)}
    @media(max-width:40rem){main{transform:translateY(-3vh)}}
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p>寫給自己和朋朋玩的 TRPG 機器人，<br>非友人還請不要打擾我，因為我沒錢。</p>
    <p id="state" class="waiting">主機醒了，正在登入 Discord……</p>
    <button type="button" id="wake-retry" hidden>再試一次喚醒</button>
    <small>看到「已上線」後就能回到 Discord 使用指令。免費主機閒置後會再次休眠；下次開啟這個網址即可喚醒。</small>
    <section class="command-spotlight">
      <strong>隨機指令介紹</strong>
      <code id="spotlight-command">/r</code>
      <span id="spotlight-description">公開擲骰，並顯示每一顆骰子的結果。</span>
      <a href="/commands">查看完整指令說明</a>
    </section>
    <div class="home-actions">
      <a class="invite secondary" href="/commands">指令說明</a>
      ${hasRules ? `<a class="invite secondary" href="${RULES_PATH}">TRPG 詞條查詢</a>` : ""}
      ${profileEnabled ? '<a class="invite secondary" href="/profile">TRPG 五癮檢測</a>' : ""}
      <a class="invite" href="${inviteUrl}">申請加入</a>
      ${approvalEnabled ? '<a class="invite secondary" href="/oauth/start?mode=manage">管理骰表</a>' : ""}
    </div>
  </main>
  <script>
    const state = document.querySelector('#state');
    const retry = document.querySelector('#wake-retry');
    let startedAt;
    let wakeAccepted = false;
    let previousHealth;
    async function requestWake() {
      try {
        const response = await fetch('/api/wake', { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000) });
        wakeAccepted = response.status === 202;
      } catch (_) { wakeAccepted = false; }
    }
    async function wake(sendRequest) {
      retry.hidden = true;
      startedAt = Date.now();
      wakeAccepted = false;
      previousHealth = undefined;
      state.textContent = '主機醒了，正在登入 Discord……';
      state.className = 'waiting';
      if (sendRequest) {
        await requestWake();
      }
      await check();
    }
    async function check() {
      try {
        const response = await fetch('/healthz', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
        const data = await response.json();
        if (data.gateway_ready) {
          state.textContent = '機器人已上線：' + (data.user || 'Discord Bot');
          state.className = 'ready';
          return;
        }
        if (previousHealth && (data.revision !== previousHealth.revision
          || typeof data.uptime_seconds === 'number' && typeof previousHealth.uptime_seconds === 'number' && data.uptime_seconds < previousHealth.uptime_seconds)) wakeAccepted = false;
        previousHealth = data;
        if (data.ok && !wakeAccepted) await requestWake();
      } catch (_) { /* Keep checking until the current attempt expires. */ }
      if (Date.now() - startedAt < 60000) setTimeout(check, 3000);
      else {
        state.textContent = '骰塔暫時還未連上 Discord。';
        retry.hidden = false;
      }
    }
    retry.addEventListener('click', () => wake(true));
    wake(${!wakingOnNavigation});
    const commandTips = [
      ['/r','公開擲骰；可設定次數、顯示方式與擲骰原因。'],
      ['/sr','暗骰；完整結果只有你本人看得到。'],
      ['/table roll','擲目前伺服器保存的自訂骰表。'],
      ['/table import','用下一則多行訊息匯入自訂骰表。'],
      ['/trpg session start','在目前頻道開團，玩家可按鈕自行加入。'],
      ['/trpg note recap','保存你的多行團務回顧筆記。'],
      ['/cc check','進行 CoC 7版百分骰檢定；modifier 填 +20、-20 或 20（純數字是加值），bonus 另選獎懲骰。'],
      ['/cc sc','進行理智檢定並計算 SAN 損失。'],
      ['/cc create','開啟 CoC 調查員基本屬性擲骰面板。'],
      ['/cc growth','開啟本場檢定紀錄與批次技能成長面板。'],
      ['/cc trait','抽取與管理煤氣燈時代人物特徵。'],
      ['/cc login','綁定自己的公開 Google 試算表角卡。'],
      ['/cc opposed','進行 CoC 一般對抗檢定。'],
      ['/cc combat','開啟或操作 CoC 戰鬥面板。'],
      ['/cc chase','建立或查看 CoC 追逐面板。'],
      ['/dx status','查看 Double Cross 3rd 團務狀態。'],
      ['/dx combat','開啟或查看 Double Cross 3rd 戰鬥面板。'],
      ['/dx combo','管理並使用 DX3 Combo。'],
      ['/dx check','開啟 Double Cross 3rd 判定面板。'],
      ['/dd check','開啟 D&D 5e 檢定、豁免、攻擊或先攻面板。'],
      ['/dd death','在同一面板追蹤 D&D 死亡豁免。'],
      ['/dd login／sheet','綁定並私密瀏覽 D&D Google 試算表角卡。'],
      ['/dd growth','開啟原訊息升級面板，列出本級新能力、進程變化與必選項目。'],
      ['/dd build','相容舊流程：回顧截至指定等級的累積能力。'],
      ['/dd spell／feat','2014 預設、2024 並存；單項顯示完整 SRD 資料卡。'],
      ['/dd class／species／background','查職業、分支、種族、亞種與背景；一次展開一個等級或特性。'],
      ['/dd choose','把法術、專長、技能、特性或分支保存到 Discord 角色設定。'],
      ['/privacy','查看骰塔的資料保存與隱私說明。']
    ];
    let selected = Math.floor(Math.random()*commandTips.length);
    try {
      const previous = Number(sessionStorage.getItem('dice-tower-command-tip') ?? NaN);
      if(Number.isInteger(previous)&&previous>=0&&previous<commandTips.length&&commandTips.length>1){selected=(previous+1+Math.floor(Math.random()*(commandTips.length-1)))%commandTips.length}
      sessionStorage.setItem('dice-tower-command-tip',String(selected));
    } catch (_) { /* Some in-app browsers disallow session storage. */ }
    document.querySelector('#spotlight-command').textContent=commandTips[selected][0];
    document.querySelector('#spotlight-description').textContent=commandTips[selected][1];
  </script>
</body>
</html>`;
}

function renderGuildPicker(
  displayName: string,
  user: { id: string; username: string; global_name?: string | null },
  guilds: Array<{ id: string; name: string }>,
  approvals: ApprovalManager,
): string {
  const account = escapeHtml(user.global_name || user.username);
  const options = guilds.map((guild) =>
    `<option value="${escapeHtml(approvals.requestToken(user, guild))}">${escapeHtml(guild.name)}</option>`,
  ).join("");
  const picker = guilds.length
    ? `<form class="install-picker" method="post" action="/request-access">
        <label for="install-guild">伺服器</label>
        <select id="install-guild" name="request_token" required>
          ${guilds.length > 1 ? '<option value="" disabled selected>選擇伺服器</option>' : ""}
          ${options}
        </select>
        <p>首次申請會私訊擁有者。待審或已同意的伺服器會開啟原進度。</p>
        <button class="button" type="submit">申請或查看進度</button>
      </form>`
    : `<p class="install-empty">找不到你有「管理伺服器」權限的伺服器。請確認登入的是有管理權限的 Discord 帳號。</p>`;
  return page(`${displayName}｜申請安裝`, `
    <h1>申請安裝${escapeHtml(displayName)}</h1>
    <p class="install-account">已使用 <strong>${account}</strong> 登入</p>
    ${picker}`, INSTALL_PICKER_CSS);
}

const INSTALL_PICKER_CSS = `
  body{min-height:100svh}
  main{width:min(35rem,100%);padding:clamp(1rem,4vw,1.5rem)}
  main>h1{font-size:clamp(1.45rem,5vw,1.8rem);margin-bottom:.4rem}
  .install-account{margin:0 0 1.1rem;color:#c2c6d1;overflow-wrap:anywhere}
  .install-account strong{color:#edf0ff;font-weight:650}
  .install-picker,.install-empty{padding:1rem;border:1px solid #4a4e60;border-radius:.75rem;background:#292c35}
  .install-picker label{display:block;margin-bottom:.45rem;font-weight:650}
  .install-picker select{width:100%;min-height:2.85rem;background:#191b22;color:#f5f5f5;border:1px solid #646a80;border-radius:.5rem;padding:.5rem .65rem;font:inherit}
  .install-picker select:invalid{color:#c2c6d1}
  .install-picker p{font-size:.9rem;line-height:1.5;color:#c2c6d1;margin:.65rem 0 1rem}
  .install-picker .button{width:auto;min-height:2.75rem;margin:0 0 0 auto;padding-inline:1.15rem;font:inherit;font-weight:700}
  .install-picker :focus-visible{outline:2px solid #aeb8ff;outline-offset:2px}
  .install-empty{line-height:1.55;margin:0}
  @media(max-width:28rem){
    nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.3rem}
    nav a{font-size:clamp(.68rem,3.5vw,.86rem);padding:.45rem .1rem;text-align:center;white-space:nowrap}
    .install-picker .button{width:100%}
  }
`;

function renderStatusPage(displayName: string, token: string): string {
  const encoded = JSON.stringify(token).replace(/</gu, "\\u003c");
  return page(displayName, `
    <h1>安裝申請進度</h1>
    <p id="state" class="waiting" role="status">正在讀取申請進度……</p>
    <div id="install"></div>
    <p class="help">可以先關掉這頁。稍後用同一個 Discord 帳號登入，選原本的伺服器即可接著看進度。</p>
    <a class="back" href="/oauth/start?mode=install">返回安裝申請</a>
    <script>
      const request=${encoded};
      const state=document.querySelector('#state');const install=document.querySelector('#install');
      let timer, pending=false, finished=false;
      async function check(){
        if(pending||finished||document.hidden)return;
        clearTimeout(timer);pending=true;
        try{
          const response=await fetch('/api/status?request='+encodeURIComponent(request),{cache:'no-store'});
          if(!response.ok)throw new Error();
          const data=await response.json();
          if(data.status==='approved'){
            finished=true;
            state.textContent='已同意。請到 Discord 按「授權」完成安裝。';state.className='ready';
            const link=document.createElement('a');link.className='invite';link.href=data.installUrl;link.textContent='完成安裝機器人';install.replaceChildren(link);return;
          }
          if(data.status==='denied'){finished=true;state.textContent='申請未獲同意。';state.className='denied';return}
          if(data.status==='unavailable'){finished=true;state.textContent='請返回安裝申請，用原 Discord 帳號查看進度。';return}
          state.textContent='申請已送出，等待擁有者審核。';
        }catch(_){state.textContent='暫時無法讀取進度，稍後會再試。'}
        finally{pending=false;if(!finished&&!document.hidden)timer=setTimeout(check,15000);}
      }
      document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(timer);else check();});
      check();
    </script>`);
}

function renderManagementHome(displayName: string, session: ManagementSession, sid?: string): string {
  const guilds = session.guilds.length === 0
    ? "<p>找不到你已加入且已獲准使用骰塔的 Discord 伺服器。</p>"
    : session.guilds.map((guild) => `<a class="card" href="/manage/guild?guild=${encodeURIComponent(guild.id)}${sidParameter(sid)}">
        <strong>${escapeHtml(guild.name)}</strong><small>伺服器 ID：${escapeHtml(guild.id)}</small>
      </a>`).join("\n");
  return page(displayName, `
    <h1>管理伺服器骰表</h1>
    <p>登入身分：${escapeHtml(session.userName)}（<code>${escapeHtml(session.userId)}</code>）</p>
    <p class="help">只列出你目前已加入，而且已獲准安裝骰塔的伺服器；該伺服器成員皆可管理自己的骰表資料。</p>
    <div class="cards">${guilds}</div>
    <form method="post" action="/manage/logout">${sidInput(sid)}<button class="invite secondary" type="submit">登出管理頁</button></form>`);
}

function renderGuildManagement(
  displayName: string,
  session: ManagementSession,
  guild: { id: string; name: string },
  tables: StoredDiceTable[],
  approvals: ApprovalManager,
  query: URLSearchParams,
  sid?: string,
): string {
  const notice = query.get("deleted") === "1" ? '<p class="success">骰表已刪除。</p>'
    : query.get("created") === "1" ? '<p class="success">骰表已新增。</p>'
      : query.get("updated") === "1" ? '<p class="success">骰表已更新。</p>' : "";
  const contents = tables.length === 0
    ? "<p>這個伺服器目前沒有保存任何自訂骰表。</p>"
    : tables.map((table) => {
      const entries = table.entries.map((entry) => {
        const range = entry.start === entry.end ? String(entry.start) : `${entry.start}-${entry.end}`;
        return `<li><code>#${range}</code> ${escapeHtml(entry.content)}</li>`;
      }).join("");
      const actionToken = approvals.createTableActionToken(session, guild.id, table.displayName);
      return `<section class="table-card">
        <h2>${escapeHtml(table.displayName)}</h2>
        <p>骰式：<code>${escapeHtml(table.diceExpression)}</code>｜範圍：${table.minResult}-${table.maxResult}</p>
        <details><summary>查看 ${table.entries.length} 個條目</summary><ol>${entries}</ol></details>
        <div class="actions">
          <a class="button" href="/manage/table/edit?guild=${encodeURIComponent(guild.id)}&name=${encodeURIComponent(table.displayName)}${sidParameter(sid)}">編輯骰表</a>
          <a class="button secondary" href="/manage/table.json?guild=${encodeURIComponent(guild.id)}&name=${encodeURIComponent(table.displayName)}${sidParameter(sid)}">下載 JSON</a>
          <form method="post" action="/manage/table/delete" onsubmit="return confirm('確定要刪除這份骰表嗎？此操作無法復原。')">
            <input type="hidden" name="action_token" value="${escapeHtml(actionToken)}">
            ${sidInput(sid)}
            <button class="button danger" type="submit">刪除骰表</button>
          </form>
        </div>
      </section>`;
    }).join("\n");
  return page(displayName, `
    <a class="back" href="/manage${sid ? `?sid=${encodeURIComponent(sid)}` : ""}">← 返回伺服器清單</a>
    <h1>${escapeHtml(guild.name)}</h1>
    <p class="help">這裡顯示的資料直接來自本伺服器自己的隱藏 <code>dice-bot-data</code> 頻道；網站與 Render 不另存副本。</p>
    <a class="invite" href="/manage/table/edit?guild=${encodeURIComponent(guild.id)}${sidParameter(sid)}">新增骰表</a>
    ${notice}${contents}`);
}

function renderTableEditor(
  displayName: string,
  guild: { id: string; name: string },
  draft: { originalName?: string; name: string; source: string; error?: string } | undefined,
  saveToken: string,
  sid?: string,
): string {
  const editing = Boolean(draft?.originalName);
  const source = draft?.source ?? "@dice 1d100\n\n#1 效果一\n#2-100 效果二";
  return page(displayName, `
    <a class="back" href="/manage/guild?guild=${encodeURIComponent(guild.id)}${sidParameter(sid)}">← 返回 ${escapeHtml(guild.name)}</a>
    <h1>${editing ? "編輯" : "新增"}骰表</h1>
    <p class="help">輸入骰表名稱、骰式與完整結果範圍。儲存前會套用與 Discord <code>/table import</code> 相同的格式驗證；驗證失敗不會留下半套資料。</p>
    ${draft?.error ? `<p class="error">${escapeHtml(draft.error)}</p>` : ""}
    <form method="post" action="/manage/table/save" class="editor-form">
      <input type="hidden" name="action_token" value="${escapeHtml(saveToken)}">
      ${sidInput(sid)}
      <label>骰表名稱<input name="name" maxlength="100" required value="${escapeHtml(draft?.name ?? "")}" placeholder="例如：狂野法表"></label>
      <label>骰表內容<textarea name="source" required spellcheck="false">${escapeHtml(source)}</textarea></label>
      <small>格式：第一行使用 <code>@dice 1d100</code>；條目使用 <code>#1 內容</code> 或 <code>#2-5 內容</code>。</small>
      <button class="invite" type="submit">${editing ? "儲存修改" : "新增骰表"}</button>
    </form>`);
}

function tableSource(table: StoredDiceTable): string {
  return [
    `@dice ${table.diceExpression}`,
    "",
    ...table.entries.map((entry) => `#${entry.start}${entry.end === entry.start ? "" : `-${entry.end}`} ${entry.content}`),
  ].join("\n");
}

function renderCommandsPage(displayName: string): string {
  const groups = [
    ["基本功能", [
      ["/wake", "原本同一隻骰塔的喚醒指令；稍候再用其他指令，網址喚醒也保留"],
      ["/help", "查看骰塔功能與目前收錄的 TRPG 系統"],
      ["/help robot", "查看機器人的全域指令"],
      ["/r", "公開擲骰；支援多次擲骰、精簡／完整顯示與註解"],
      ["/sr", "暗骰；只有使用者本人看得到結果"],
      [".roll close / .roll open", "整句送出，關閉／開啟目前頻道的文字骰辨識；不影響其他頻道與斜線擲骰"],
      [".roll close server / .roll open server", "關閉／開啟整個伺服器的文字骰辨識，需管理伺服器權限；原有個別頻道設定會保留"],
      ["/privacy", "查看資料保存與隱私說明"],
      ["/servers", "擁有者私密查看骰塔目前加入的伺服器"],
      ["/table import", "從下一則多行訊息匯入或明確覆寫骰表"],
      ["/table roll", "擲指定的伺服器骰表"],
      ["/table list", "列出目前伺服器的骰表"],
      ["/table show", "查看骰表摘要與條目"],
      ["/table delete", "確認後刪除骰表"],
    ]],
    ["跨系統團務", [
      ["/trpg session start", "在目前頻道開團，玩家可按鈕自行加入"],
      ["/trpg session end", "確認後結束目前團務"],
      ["/trpg note recap", "擷取下一則多行團務筆記"],
      ["/trpg note last", "顯示目前頻道的團務白板筆記"],
      ["/thread", "建立團務分流，或將分流狀態合併回目前位置"],
      ["/save", "把指定頻道的 Bot 管理資料匯出成 JSON 備份"],
    ]],
    ["Call of Cthulhu 7版", [
      ["/cc help", "查詢 CoC 規則詞條；輸入 robot 查看 CoC 指令"],
      ["/cc check", "百分骰技能或屬性檢定"],
      ["/cc sc", "理智檢定與 SAN 損失"],
      ["/cc create", "開啟調查員基本屬性擲骰面板"],
      ["/cc status", "查看目前團務的調查員狀態"],
      ["/cc hp・mp・luck", "管理 HP、MP 與 Luck"],
      ["/cc item・growth・time", "持有物、技能成長與遊戲內時間"],
      ["/cc trait action:roll", "抽取與採用煤氣燈人物特徵"],
      ["/cc trait action:list/search", "瀏覽或搜尋煤氣燈特徵表"],
      ["/cc heal firstaid・medicine・recovery", "急救、醫學治療與自然恢復確認"],
      ["/cc time day・hour・minute", "推進遊戲時間；不依現實時間自動治療"],
      ["/cc login・sheet・sheet-sync・logout", "綁定、查看、同步或清除 Google 試算表角卡"],
      ["/cc buff・hbuff", "建立公開或 KP 秘密的持續效果"],
      ["/cc opposed", "一般對抗檢定"],
      ["/cc combat・chase・npc", "戰鬥、追逐與臨時 NPC 面板"],
    ]],
    ["Double Cross 3rd", [
      ["/trpg session start system:Double Cross 3rd", "建立 DX3 團務與玩家加入面板"],
      ["/dx status", "公開團務狀態；個人面板可調整 HP／行動值／侵蝕與登場"],
      ["/dx combat", "未開團也可開啟戰鬥卡片，追蹤 HP、行動值、待機與回合"],
      ["/dx check", "開啟可重複調整、原地更新的 DX3 判定面板"],
      ["/dx check expression:10DX+5@8>=20", "以常用骰式帶入骰數、修正、Critical 與目標值"],
      ["/dx combo", "保存、編輯、使用 Combo，並在使用後增加侵蝕率"],
      ["/dx lois", "管理 Lois／Titus、泰特斯化與昇華"],
      ["/dx damage", "依命中達成值與攻擊力擲傷害骰"],
      ["/dx backtrack", "依有效 Lois 進行通常振、倍振或追加振"],
      ["/dx help", "瀏覽 DX3 規則分類"],
      ["/dx help term:Critical", "查詢 DX3 規則詞條、別名或分類"],
    ]],
    ["Dungeons & Dragons 5e", [
      ["/dd check", "能力／技能、豁免、攻擊與先攻；支援普通、優勢、劣勢"],
      ["/dd check kind:attack ability:3 proficiency:2 dc:15", "把屬性、熟練與其他加減分開列出並和 AC 比較"],
      ["/dd damage dice:1d8 ability:3", "列出每顆傷害骰、各修正來源與總傷害"],
      ["/dd death", "在原訊息追蹤死亡豁免成功與失敗"],
      ["/dd login url:<Google 試算表>", "唯讀匯入 D&D 角卡；再用 /dd sheet 私密瀏覽"],
      ["/dd growth class:法師 level:5 subclass:塑能學派 species:人類", "開啟升級面板，只列本級新能力、法術位變化與必選項目；綁定角卡後可預填"],
      ["/dd build class:法師 level:5 version:2014", "相容舊流程：列出截至目前等級累積取得的職業與分支能力"],
      ["/dd spell term:人類定身術 version:2014", "顯示環階、學派、施法時間、射程、構材、持續時間、效果、升環、職業與來源"],
      ["/dd spell class:法師 level:3 school:塑能", "按職業、環級、學派與版次列出法術；預設 2014"],
      ["/dd feat category:起源 version:2024", "按版次與專長分類列出或展開完整內容"],
      ["/dd class term:法師", "先看核心職業摘要，再一次展開一個等級或特性"],
      ["/dd class term:塑能學派", "先看職業分支摘要，再分項查看取得等級"],
      ["/dd species term:人類", "查看種族／亞種及所有特性"],
      ["/dd background term:侍僧", "查看背景提供的技能、工具、裝備與特性"],
      ["/dd choose kind:法術 name:火球術", "把角色選擇保存到 Discord；不回寫 Google Sheet"],
      ["/dd help", "瀏覽 D&D 規則分類；預設 2014 舊版，2024 新版並存"],
      ["/dd help term:優勢", "查詢規則、職業、背景、法術、專長、生物、工具或世界觀"],
    ]],
  ] as const;
  const content = groups.map(([title, commands], index) => accordionSection(
    `command-panel-${index}`, title,
    commands.map(([command, description]) => chineseInstructionHtml(`<div class="command"><code>${escapeHtml(command)}</code><span>${escapeHtml(description)}</span></div>`)).join("") +
      (title === "Double Cross 3rd" ? `<p><a class="back" href="${RULES_PATH}?system=dx3">DX3 規則詞條</a></p>`
        : title === "Dungeons & Dragons 5e" ? `<p><a class="back" href="${RULES_PATH}?system=dnd">D&D 規則詞條</a></p>` : ""),
  )).join("");
  return page(displayName, `<h1>骰塔指令說明</h1>
    <a class="invite secondary" href="${GLOBAL_PRACTICE_PATH}">全域指令練習</a>
    <a class="invite secondary" href="${COC_GUIDE_PATH}">CoC 7 版帶團指南</a>
    <a class="invite secondary" href="${DX3_GUIDE_PATH}">DX3 判定指南與練習</a>
    <a class="invite secondary" href="${DND_GUIDE_PATH}">D&D 5e 指南與練習</a>
    <p class="help">點選分類即可展開或收合指令。</p>${content}${accordionScript()}`);
}

function renderRulesPage(displayName: string, libraries: readonly RuleLibrary[], params: URLSearchParams): string {
  const selected = libraries.find((library) => library.id === params.get("system")) ?? libraries[0]!;
  const { index } = selected;
  const query = (params.get("q") ?? "").trim().slice(0, 100);
  const category = (params.get("category") ?? "").slice(0, 160);
  const key = (params.get("entry") ?? "").slice(0, 100);
  function url(library: RuleLibrary, param?: "q" | "entry" | "category", value = ""): string {
    const search = new URLSearchParams();
    if (library !== libraries[0]) search.set("system", library.id);
    if (param && value) search.set(param, value);
    return search.size ? `${RULES_PATH}?${search}` : RULES_PATH;
  }
  const home = url(selected);
  const link = (param: "q" | "entry" | "category", value: string, label = value) =>
    `<a href="${escapeHtml(url(selected, param, value))}">${escapeHtml(label)}</a>`;
  const links = (items: string[], param: "q" | "entry" | "category", leafLabels = false) =>
    `<ul class="rules-links">${items.map((item) => `<li>${link(param, item, leafLabels ? item.split("/").at(-1)! : item)}</li>`).join("")}</ul>`;

  function relatedLinks(items: string[]): string {
    return `<ul class="rules-links">${items.map((item) => {
      // Fuzzy candidates are not an exact related-rule destination.
      const exact = (library: RuleLibrary) => library.index.get(item) ?? (() => {
        const result = library.index.search(item);
        return result.type === "entry" ? result.entry : undefined;
      })();
      const inherited = !exact(selected) ? libraries.find((library) => selected.relatedSystems?.includes(library.id) && exact(library)) : undefined;
      return inherited
        ? `<li><a href="${escapeHtml(url(inherited, "q", item))}">${escapeHtml(item)}（${escapeHtml(inherited.label)}）</a></li>`
        : `<li>${link("q", item, item)}</li>`;
    }).join("")}</ul>`;
  }

  function ruleBody(text: string): string {
    return text.split(/^\x60\x60\x60(?:text)?[ \t]*\r?$/mu).map((block, index) => {
      if (index % 2) return `<pre>${escapeHtml(block.trim())}</pre>`;
      return block.trim().split(/\r?\n(?:[ \t]*\r?\n)+/u).filter(Boolean).map((paragraph) => {
        const lines = paragraph.split(/\r?\n/u);
        if (lines.every((line) => line.startsWith("- "))) {
          return `<ul class="rule-list">${lines.map((line) => `<li>${escapeHtml(line.slice(2))}</li>`).join("")}</ul>`;
        }
        if (!lines.every((line, lineIndex) => line.startsWith(`${lineIndex + 1}. `))) return `<p>${escapeHtml(paragraph)}</p>`;
        return `<ol class="rule-steps">${lines.map((line) => `<li>${escapeHtml(line.slice(line.indexOf(". ") + 2))}</li>`).join("")}</ol>`;
      }).join("");
    }).join("");
  }

  function kpPanel(reference: string | undefined): string {
    if (!reference) return "";
    const sections = kpReferenceSections(reference).map(({ title, body }) =>
      `<section>${title ? `<h3>${escapeHtml(title)}</h3>` : ""}${ruleBody(body)}</section>`);
    return `<details class="rule-kp"><summary>KP 快速參考</summary><div>${sections.join("")}</div></details>`;
  }

  function entryBody(entry: CocHelpEntry): string {
    const occupation = [
      ["職業技能點", entry.occupationPoints],
      ["本職技能", entry.occupationSkills],
      ["信用評級", entry.creditRating],
    ].flatMap(([label, value]) => value ? [`<dt>${label}</dt><dd>${escapeHtml(value)}</dd>`] : []).join("");
    const englishAlias = selected.id === "dnd" ? entry.aliases.find((alias) => /[A-Za-z]/u.test(alias))?.replace(/[ \t]+(?:2014|2024)$/u, "") : undefined;
    return `<article class="rule-entry${selected.id === "dnd" ? " dnd-rule-card" : ""}">
      <p class="rules-category">${link("category", entry.category, entry.category.replaceAll("/", " › "))}</p>
      <h2>${escapeHtml(entry.key)}${englishAlias ? ` <small>${escapeHtml(englishAlias)}</small>` : ""}</h2>
      ${ruleBody(entry.publicText)}
      ${entry.weapon ? ruleBody(weaponPublicText(entry.weapon)) : ""}
      ${occupation ? `<dl>${occupation}</dl>` : ""}
      ${selected.id === "dnd" ? "" : kpPanel(entry.kpQuickReference)}
      ${entry.related.length ? `<h3>相關詞條</h3>${relatedLinks(entry.related)}` : ""}
      ${selected.id === "dnd" ? `<p class="rules-category">來源基準：${escapeHtml(entry.sourceBasis)}${entry.sourceLocator ? `｜${escapeHtml(entry.sourceLocator)}` : ""}</p>` : ""}
    </article>`;
  }

  let content: string;
  if (key) {
    const entry = index.get(key);
    content = entry ? entryBody(entry) : "<p>找不到這筆詞條。</p>";
  } else if (query) {
    const result = index.search(query, { partial: true });
    if (result.type === "entry") content = entryBody(result.entry);
    else if (result.type === "candidates") content = `<h2>搜尋結果</h2>${links(result.candidates, "entry")}`;
    else if (result.type === "category") content = `<h2>${escapeHtml(result.label)}</h2>
      ${links(result.categories, "q")}${links(result.entries, "entry")}`;
    else content = `<p>找不到「${escapeHtml(query)}」的詞條。可以試試其他譯名或縮短關鍵字。</p>`;
  } else {
    const listing = index.browse(category);
    const parent = category.split("/").slice(0, -1).join("/");
    const parentLink = parent ? link("category", parent, "上一層分類") : `<a href="${escapeHtml(home)}">所有分類</a>`;
    const topic = category ? index.get(category.split("/").at(-1)!) : undefined;
    const overview = topic?.kind === "topic" && (topic.category === parent || topic.category === category && listing.categories.length) ? topic : undefined;
    const intro = overview ? `<div class="rule-intro">${ruleBody(overview.publicText)}${selected.id === "dnd" ? "" : kpPanel(overview.kpQuickReference)}</div>` : "";
    const entries = listing.entries.filter((entry) => entry !== overview?.key);
    content = category
      ? `<p class="rules-category">${parentLink}</p><h2>${escapeHtml(category.replaceAll("/", " › "))}</h2>${intro}`
      : "<h2>依分類瀏覽</h2>";
    if (!overview && !listing.categories.length && !entries.length) content += "<p>這個分類沒有詞條。</p>";
    if (listing.categories.length) content += links(listing.categories, "category", true);
    if (entries.length) content += links(entries, "entry");
    if (overview?.related.length && overview.category === category) content += `<h3>相關詞條</h3>${links(overview.related, "q")}`;
  }

  return page(`${displayName}｜${selected.label} 詞條查詢`, `<h1>詞條查詢</h1>
    <nav class="guide-tabs" aria-label="選擇規則">${libraries.map((library) => {
      const href = library === selected ? home : url(library, "q", query || key);
      return `<a href="${escapeHtml(href)}"${library === selected ? ' aria-current="page"' : ""}>${escapeHtml(library.label)}</a>`;
    }).join("")}</nav>
    ${selected.description ? `<p>${escapeHtml(selected.description)}</p>` : ""}
    ${selected.id === "dx3" ? `<p class="rules-category"><a href="${DX3_GUIDE_PATH}">DX3 判定指南與練習</a></p>` : ""}
    ${selected.id === "dnd" ? `<p class="rules-category"><a href="${DND_GUIDE_PATH}">D&D 5e 指南與練習</a></p>` : ""}
    <form class="rules-search" action="${RULES_PATH}" method="get" role="search">
      <input type="hidden" name="system" value="${escapeHtml(selected.id)}">
      <label for="rule-query">詞條名稱或別名</label>
      <div><input id="rule-query" name="q" type="search" value="${escapeHtml(query)}" maxlength="100" placeholder="${escapeHtml(selected.example)}"><button type="submit">搜尋</button></div>
    </form>
    ${query || key ? `<p class="rules-category"><a href="${escapeHtml(home)}">瀏覽所有分類</a></p>` : ""}
    ${content}`, COC_GUIDE_CSS + RULES_CSS, true);
}

const RULES_CSS = `
  .rules-search{margin:0 0 1.3rem}
  .rules-search label{display:block;margin:0 0 .45rem;color:#d4d6dc}
  .rules-search div{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.55rem}
  .rules-search input,.rules-search button{min-height:2.75rem;border-radius:.55rem;font:inherit}
  .rules-search input{width:100%;padding:.55rem .7rem;border:1px solid #646a7d;background:#191c22;color:#fff}
  .rules-search button{padding:.55rem .95rem;border:1px solid #828bff;background:#4655db;color:#fff;font-weight:700;cursor:pointer}
  .rules-links{list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(9rem,100%),1fr));gap:.5rem;padding:0;margin:.7rem 0 1rem}
  .rules-links a{display:flex;align-items:center;min-height:2.65rem;padding:.45rem .65rem;border:1px solid #454a58;border-radius:.5rem;background:#2b2e35;color:#e4e7ff;text-decoration:none;overflow-wrap:anywhere}
  .rules-links a:hover,.rules-links a:focus-visible{background:#383d50}
  .rules-category a{color:#bbc5ff}
  .rules-category{margin:.5rem 0;font-size:.92rem;overflow-wrap:anywhere}
  .rule-intro{line-height:1.6}
  .rule-steps,.rule-list{padding-inline-start:1.5rem}
  .rule-steps li + li{margin-block-start:.65rem}
  .rule-entry{padding:.85rem 1rem;border:1px solid #454a58;border-radius:.65rem;background:#2b2e35;overflow-wrap:anywhere}
  .rule-entry h2{font-size:1.35rem}
  .dnd-rule-card h2{color:#e7a12a;border-bottom:2px solid #d89012;padding-bottom:.55rem}
  .dnd-rule-card h2 small{color:#d6b46f;font-family:Georgia,serif;font-size:.78em;font-weight:500}
  .dnd-rule-card .rules-category{color:#84bff3}
  .rule-entry h3{font-size:1rem;margin-bottom:.4rem}
  .rule-entry p{line-height:1.65;white-space:pre-line}
  .rule-entry pre{max-width:100%;overflow:auto;padding:.65rem;background:#191c22;border-radius:.5rem}
  .rule-entry dl{line-height:1.6}
  .rule-entry dt{font-weight:700;margin-top:.5rem}
  .rule-entry dd{margin:0}
  .rule-entry .rules-links a{background:#363a48}
  .rule-kp{margin:1rem 0;border:1px solid #51576b;border-radius:.55rem;background:#23262e}
  .rule-kp summary{display:flex;align-items:center;justify-content:space-between;min-height:2.75rem;padding:.5rem .75rem;cursor:pointer;font-weight:700;color:#e4e7ff;list-style:none}
  .rule-kp summary::-webkit-details-marker{display:none}
  .rule-kp summary::after{content:"+";color:#bbc5ff;font-size:1.1rem}
  .rule-kp[open] summary::after{content:"−"}
  .rule-kp[open] summary{border-bottom:1px solid #454a58}
  .rule-kp > div{padding:.7rem .75rem;line-height:1.65}
  .rule-kp section + section{margin-top:.8rem;padding-top:.8rem;border-top:1px solid #454a58}
  .rule-kp section > :first-child{margin-top:0}
  .rule-kp section > :last-child{margin-bottom:0}
  nav a[aria-current=page]{background:#4655db;color:#fff}
`;

function renderCocGuide(displayName: string): string {
  const sections = COC_GUIDE_SECTIONS.map((section) => accordionSection(
    section.id, section.title, `<div class="guide-instructions">${section.content}</div>`,
  )).join("");
  return renderTrainingGuide(displayName, "CoC 7 版帶團指南", "cc", COC_PRACTICE,
    `${COC_SESSION_EXAMPLE}<h2>指令及欄位細節</h2>${sections}${accordionScript()}`);
}

function renderDx3Guide(displayName: string): string {
  return renderTrainingGuide(displayName, "DX3 指令指南", "dx", DX3_PRACTICE, DX3_EXPLANATION, DX3_GUIDE_CSS);
}

function renderDndGuide(displayName: string): string {
  return renderTrainingGuide(displayName, "D&D 5e 指南", "dd", DND_PRACTICE, DND_EXPLANATION, DND_GUIDE_CSS);
}

function renderGlobalPractice(displayName: string): string {
  return page(`${displayName}｜全域指令練習`, `<h1>全域指令練習</h1>${practiceViews("global")}`, COC_GUIDE_CSS + COMMAND_PRACTICE_CSS);
}

function renderTrainingGuide(displayName: string, title: string, group: "cc" | "dx" | "dd", practice: string, explanation: string, css = ""): string {
  return page(`${displayName}｜${title}`, `<h1>${title}</h1>
    <div class="guide-tabs" aria-label="指南區域">
      <a href="#practice" aria-current="page">練習</a><a href="#explain">講解</a>
    </div>
    <div id="practice">${practiceViews(group, chineseInstructionHtml(practice))}</div>
    <div id="explain">${chineseInstructionHtml(explanation)}</div>
    <script>
      const tabs = [...document.querySelectorAll('.guide-tabs a')];
      function showGuidePanel() {
        const current = location.hash === '#explain' ? '#explain' : '#practice';
        for (const tab of tabs) {
          const href = tab.getAttribute('href');
          document.querySelector(href).hidden = href !== current;
          if (href === current) tab.setAttribute('aria-current', 'page');
          else tab.removeAttribute('aria-current');
        }
      }
      for (const tab of tabs) {
        tab.addEventListener('click', (event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          const href = tab.getAttribute('href');
          if (location.hash !== href) history.pushState(null, '', href);
          showGuidePanel();
        });
      }
      addEventListener('hashchange', showGuidePanel);
      addEventListener('popstate', showGuidePanel);
      showGuidePanel();
    </script>`, COC_GUIDE_CSS + COMMAND_PRACTICE_CSS + css);
}

function practiceViews(group: "global" | "cc" | "dx" | "dd", native = ""): string {
  return `<div class="guide-switch" aria-label="練習方式">
      <button type="button" class="button secondary" data-exercise="scenario" aria-pressed="true">情境練習</button>
      <button type="button" class="button secondary" data-exercise="commands" aria-pressed="false">逐個指令</button>
    </div>
    <div id="exercise-scenario">${renderScenarioPractice(group, native)}</div>
    <div id="exercise-commands" hidden>${renderCommandPractice(group)}</div>
    <script>
      {
        const options = [...document.querySelectorAll('[data-exercise]')];
        function selectExercise(name) {
          for (const option of options) {
            const active = option.dataset.exercise === name;
            option.setAttribute('aria-pressed', String(active));
            document.getElementById('exercise-' + option.dataset.exercise).hidden = !active;
          }
        }
        for (const option of options) option.addEventListener('click', () => selectExercise(option.dataset.exercise));
        if (new URLSearchParams(location.search).has('command')) selectExercise('commands');
      }
    </script>`;
}

function accordionSection(id: string, title: string, content: string): string {
  return `<section class="command-group">
    <button class="accordion-toggle" type="button" aria-expanded="false" aria-controls="${id}">${escapeHtml(title)}</button>
    <div class="accordion-body" id="${id}" inert><div class="command-list">${content}</div></div>
  </section>`;
}

function accordionScript(): string {
  return `<script>
    for (const button of document.querySelectorAll('.accordion-toggle')) {
      button.addEventListener('click', () => {
        const open = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(open));
        button.closest('.command-group').classList.toggle('expanded', open);
        document.getElementById(button.getAttribute('aria-controls')).inert = !open;
      });
    }
  </script>`;
}

function renderNotice(title: string, message: string): string {
  const login = message === "請先使用 Discord 登入管理頁"
    ? '<a class="invite" href="/oauth/start?mode=manage">使用 Discord 登入管理頁</a>'
    : "";
  return page(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${login}<a class="invite secondary" href="/">返回首頁</a>`);
}

function page(title: string, content: string, css = "", rulesActive = false): string {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title><style>${sharedCss()}${css}</style></head><body><main><nav><a href="/">喚醒機器人</a><a href="/commands">指令說明</a><a href="${RULES_PATH}"${rulesActive ? ' aria-current="page"' : ""}>詞條查詢</a><a href="/profile">五癮檢測</a><a href="/oauth/start?mode=manage">管理骰表</a></nav>${content}</main></body></html>`;
}

function sharedCss(): string {
  return `:root{color-scheme:dark;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:.65rem;background:#17181c;color:#f5f5f5}main{width:min(52rem,100%);padding:1.35rem;border:1px solid #34363f;border-radius:1rem;background:#23252b;box-shadow:0 1rem 3rem #0005}nav{display:flex;gap:.45rem;flex-wrap:wrap;margin-bottom:1rem;padding-bottom:.75rem;border-bottom:1px solid #3a3d46}nav a{color:#d7dcff;text-decoration:none;padding:.42rem .6rem;border-radius:.45rem;background:#30333c}h1{margin:0 0 .7rem;font-size:1.5rem}h2{font-size:1.15rem;margin:.2rem 0}#state{padding:.75rem;border-radius:.7rem;background:#30333c}.ready,.success{color:#78e08f}.waiting{color:#ffd36a}.denied,.error{color:#ff8b88}.error{padding:.7rem;border:1px solid #8d3c43;border-radius:.6rem;background:#3a252a}small,.help{color:#b8bbc6;line-height:1.5}.help{margin:.75rem 0;padding-top:.7rem;border-top:1px solid #3a3d46}code{color:#fff;background:#30333c;padding:.15rem .35rem;border-radius:.3rem}.invite,.button{display:block;width:100%;border:0;margin-top:.7rem;padding:.7rem .85rem;border-radius:.65rem;background:#5865f2;color:white;text-align:center;text-decoration:none;font-weight:700;cursor:pointer}.secondary{background:#3a3d46}.danger{background:#b23b48}.invite:hover,.button:hover{filter:brightness(1.12)}.cards{display:grid;gap:.6rem;margin-top:.75rem}.card,.table-card{display:block;padding:.8rem;border:1px solid #3a3d46;border-radius:.7rem;background:#2b2e35;color:#fff;text-decoration:none}.card small{display:block;margin-top:.25rem}.table-card{margin-top:.75rem}.table-card ol{padding-left:1.6rem;line-height:1.55}.actions{display:grid;grid-template-columns:repeat(3,1fr);gap:.6rem}.actions form{margin:0}.actions .button{margin-top:.7rem}.back{color:#aeb8ff;text-decoration:none}.editor-form label{display:block;margin-top:.7rem;font-weight:700}.editor-form input,.editor-form textarea{display:block;width:100%;margin-top:.35rem;padding:.68rem;border:1px solid #4a4d58;border-radius:.55rem;background:#191a1f;color:#fff;font:inherit}.editor-form textarea{min-height:24rem;resize:vertical;font-family:ui-monospace,"Cascadia Code",monospace;line-height:1.5}.command-group{margin-top:.6rem;border:1px solid #3a3d46;border-radius:.65rem;background:#2b2e35;overflow:hidden}.accordion-toggle{display:block;width:100%;border:0;padding:.75rem .85rem;background:#343741;color:#fff;font:inherit;font-weight:700;text-align:left;cursor:pointer}.accordion-body{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .32s ease,opacity .26s ease}.command-group.expanded .accordion-body{grid-template-rows:1fr;opacity:1}.command-list{min-height:0;overflow:hidden;padding:0 .8rem}.command-group.expanded .command-list{padding-bottom:.3rem}.command{display:grid;grid-template-columns:minmax(10rem,15rem) 1fr;gap:1rem;padding:.65rem 0;border-top:1px solid #3a3d46}.command span{color:#d4d6dc;line-height:1.45}@media(prefers-reduced-motion:reduce){.accordion-body{transition:none}}@media(max-width:40rem){main{padding:1rem}nav{font-size:.92rem}.actions{grid-template-columns:1fr}.command{grid-template-columns:1fr;gap:.3rem}}`;
}

async function readBody(request: IncomingMessage, maxBytes = 16_384): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new Error("表單內容過大");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function assertSameOrigin(request: IncomingMessage): void {
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (!origin || !host || new URL(origin).host !== host) throw new Error("請從骰塔網站頁面送出資料");
}

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const item of (header ?? "").split(";")) {
    const [key, ...rest] = item.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

function managementSession(
  request: IncomingMessage,
  approvals: ApprovalManager,
  sessions: Map<string, WebManagementSession>,
  requestedSid: string | null,
): { session: ManagementSession; token: string; sid?: string } {
  let token = readCookie(request.headers.cookie, "manage_session");
  let sid: string | undefined;
  if (requestedSid) {
    const stored = sessions.get(requestedSid);
    if (stored && stored.expiresAt > Date.now()) {
      token ??= stored.token;
      sid = requestedSid;
    } else {
      sessions.delete(requestedSid);
    }
  }
  if (!token) throw new Error("請先使用 Discord 登入管理頁");
  return { session: approvals.readManagementSession(token), token, sid };
}

function managementCookie(token: string): string {
  return `manage_session=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=3600`;
}

function sidParameter(sid: string | undefined): string {
  return sid ? `&sid=${encodeURIComponent(sid)}` : "";
}

function sidInput(sid: string | undefined): string {
  return sid ? `<input type="hidden" name="sid" value="${escapeHtml(sid)}">` : "";
}

function removeExpiredManagementSessions(sessions: Map<string, WebManagementSession>): void {
  const now = Date.now();
  for (const [sid, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(sid);
  }
}

function managedGuild(session: ManagementSession, guildId: string | null): { id: string; name: string } {
  const guild = session.guilds.find((candidate) => candidate.id === guildId);
  if (!guild) throw new Error("你不是此伺服器成員，或登入資料已失效");
  return guild;
}

function safeFilename(value: string): string {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_").trim();
  return (cleaned || "dice-table").slice(0, 100);
}

function applySecurityHeaders(response: ServerResponse, guide = false): void {
  response.setHeader("Content-Security-Policy", `default-src 'self'; script-src ${guide ? "'self' " : ""}'unsafe-inline'; style-src 'unsafe-inline'; connect-src ${guide ? "'none'" : "'self'"}; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://discord.com`);
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}
