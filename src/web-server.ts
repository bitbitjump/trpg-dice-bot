import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import type { ApprovalManager, ManagementSession, OAuthMode } from "./approval-manager.ts";
import type { StoredDiceTable, TableStore } from "./tables/table-store.ts";

type GatewayStatus = { gatewayReady: boolean; user?: string };
type WebManagementSession = { token: string; expiresAt: number };

export type WebServerOptions = {
  port: number;
  applicationId: string;
  displayName: string;
  getGatewayStatus: () => GatewayStatus;
  wakeGateway?: () => void;
  approvals?: ApprovalManager;
  tables?: TableStore;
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
      if (request.method === "GET" && url.pathname === "/healthz") {
        const gateway = options.getGatewayStatus();
        response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({
          ok: true,
          gateway_ready: gateway.gatewayReady,
          user: gateway.user ?? null,
          uptime_seconds: Math.floor((Date.now() - startedAt) / 1_000),
        }));
        return;
      }
      if (request.method === "GET" && url.pathname === "/") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        response.end(renderLandingPage(options.displayName, options.applicationId, Boolean(options.approvals)));
        return;
      }
      if (request.method === "GET" && url.pathname === "/oauth/start" && options.approvals) {
        const mode: OAuthMode = url.searchParams.get("mode") === "manage" ? "manage" : "install";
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
        if (result.mode === "manage") {
          const session = options.approvals.createManagementSession(result.user, result.guilds);
          const sid = randomBytes(24).toString("base64url");
          managementSessions.set(sid, { token: session, expiresAt: Date.now() + 60 * 60_000 });
          removeExpiredManagementSessions(managementSessions);
          response.writeHead(303, {
            Location: `/manage?sid=${encodeURIComponent(sid)}`,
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
      if (request.method === "POST" && url.pathname === "/api/wake") {
        options.wakeGateway?.();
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

function renderLandingPage(displayName: string, applicationId: string, approvalEnabled: boolean): string {
  const title = escapeHtml(displayName);
  const inviteUrl = approvalEnabled
    ? "/oauth/start"
    : `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(applicationId)}&permissions=101392&integration_type=0&scope=bot%20applications.commands`;
  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title}喚醒器</title>
  <style>
    :root{color-scheme:dark;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
    *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1rem;background:#17181c;color:#f5f5f5}
    main{width:min(36rem,100%);padding:2rem;border:1px solid #34363f;border-radius:1rem;background:#23252b;box-shadow:0 1rem 3rem #0005}
    h1{margin:0 0 1rem;font-size:1.6rem}#state{padding:1rem;border-radius:.7rem;background:#30333c}.ready{color:#78e08f}.waiting{color:#ffd36a}
    small,.help{color:#b8bbc6;line-height:1.7}.help{margin-top:1.25rem;padding-top:1rem;border-top:1px solid #3a3d46}
    code{color:#fff;background:#30333c;padding:.15rem .35rem;border-radius:.3rem}.invite{display:block;margin-top:1rem;padding:.85rem 1rem;border-radius:.65rem;background:#5865f2;color:white;text-align:center;text-decoration:none;font-weight:700}.invite.secondary{background:#3a3d46}.invite:hover{filter:brightness(1.12)}
  </style>
</head>
<body>
  <main>
    <h1>${title}喚醒器</h1>
    <p>寫給自己和朋朋玩的 TRPG 機器人，非友人還請不要打擾我，因為我沒錢。</p>
    <p id="state" class="waiting">主機醒了，正在登入 Discord……</p>
    <small>看到「已上線」後就能回到 Discord 使用指令。免費主機閒置後會再次休眠；下次開啟這個網址即可喚醒。</small>
    <p class="help"><strong>骰子指令</strong><br>
      使用 <code>/r</code> 公開擲骰、<code>/sr</code> 暗骰，或用 <code>/table import</code> 匯入自訂骰表。每個伺服器的骰表只保存在該伺服器自己的隱藏資料頻道。
      <a class="invite" href="${inviteUrl}">申請加入我的伺服器</a>
      ${approvalEnabled ? '<a class="invite secondary" href="/oauth/start?mode=manage">使用 Discord 登入並管理伺服器骰表</a>' : ""}
    </p>
  </main>
  <script>
    const state = document.querySelector('#state');
    fetch('/api/wake',{method:'POST',cache:'no-store'}).catch(()=>{});
    async function check(){
      try{
        const response=await fetch('/healthz',{cache:'no-store'});const data=await response.json();
        if(data.gateway_ready){state.textContent='機器人已上線：'+(data.user||'Discord Bot');state.className='ready';setTimeout(check,5*60*1000);return}
        state.textContent='主機醒了，正在登入 Discord……';
      }catch(_){state.textContent='仍在啟動中，請不要關閉這個頁面……'}
      setTimeout(check,2000)
    }
    check();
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
  const choices = guilds.length === 0
    ? "<p>找不到你擁有「管理伺服器」權限的伺服器。</p>"
    : guilds.map((guild) => `<form method="post" action="/request-access">
        <input type="hidden" name="request_token" value="${escapeHtml(approvals.requestToken(user, guild))}">
        <button class="invite" type="submit">申請加入 ${escapeHtml(guild.name)}</button>
      </form>`).join("\n");
  return page(displayName, `
    <h1>選擇伺服器</h1>
    <p>登入身分：${escapeHtml(user.global_name || user.username)}（<code>${escapeHtml(user.id)}</code>）</p>
    <p class="help">只列出你有權管理的伺服器。送出後，機器人會私訊擁有者審核。</p>
    ${choices}`);
}

function renderStatusPage(displayName: string, token: string): string {
  const encoded = JSON.stringify(token).replace(/</gu, "\\u003c");
  return page(displayName, `
    <h1>等待擁有者核准</h1>
    <p id="state" class="waiting">申請已送出，請保持此頁面開啟。</p>
    <div id="install"></div>
    <script>
      const request=${encoded};
      const state=document.querySelector('#state');const install=document.querySelector('#install');
      async function check(){
        try{
          const response=await fetch('/api/status?request='+encodeURIComponent(request),{cache:'no-store'});
          const data=await response.json();
          if(data.status==='approved'){
            state.textContent='申請已通過！';state.className='ready';
            const link=document.createElement('a');link.className='invite';link.href=data.installUrl;link.textContent='完成安裝機器人';install.replaceChildren(link);return;
          }
          if(data.status==='denied'){state.textContent='申請未獲同意，無法安裝機器人。';state.className='denied';return}
          state.textContent='仍在等待擁有者決定……';
        }catch(_){state.textContent='暫時無法讀取狀態，稍後會自動重試。'}
        setTimeout(check,3000)
      }check();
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
  const notice = query.get("deleted") === "1" ? '<p class="success">骰表已刪除。</p>' : "";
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
    ${notice}${contents}`);
}

function renderNotice(title: string, message: string): string {
  const login = message === "請先使用 Discord 登入管理頁"
    ? '<a class="invite" href="/oauth/start?mode=manage">使用 Discord 登入管理頁</a>'
    : "";
  return page(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${login}<a class="invite secondary" href="/">返回首頁</a>`);
}

function page(title: string, content: string): string {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title><style>${sharedCss()}</style></head><body><main>${content}</main></body></html>`;
}

function sharedCss(): string {
  return `:root{color-scheme:dark;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1rem;background:#17181c;color:#f5f5f5}main{width:min(46rem,100%);padding:2rem;border:1px solid #34363f;border-radius:1rem;background:#23252b;box-shadow:0 1rem 3rem #0005}h1{margin:0 0 1rem;font-size:1.6rem}h2{font-size:1.15rem;margin:.2rem 0}#state{padding:1rem;border-radius:.7rem;background:#30333c}.ready,.success{color:#78e08f}.waiting{color:#ffd36a}.denied{color:#ff7675}small,.help{color:#b8bbc6;line-height:1.7}.help{margin-top:1.25rem;padding-top:1rem;border-top:1px solid #3a3d46}code{color:#fff;background:#30333c;padding:.15rem .35rem;border-radius:.3rem}.invite,.button{display:block;width:100%;border:0;margin-top:1rem;padding:.85rem 1rem;border-radius:.65rem;background:#5865f2;color:white;text-align:center;text-decoration:none;font-weight:700;cursor:pointer}.secondary{background:#3a3d46}.danger{background:#b23b48}.invite:hover,.button:hover{filter:brightness(1.12)}.cards{display:grid;gap:.75rem;margin-top:1rem}.card,.table-card{display:block;padding:1rem;border:1px solid #3a3d46;border-radius:.7rem;background:#2b2e35;color:#fff;text-decoration:none}.card small{display:block;margin-top:.35rem}.table-card{margin-top:1rem}.table-card ol{padding-left:1.6rem;line-height:1.65}.actions{display:grid;grid-template-columns:1fr 1fr;gap:.75rem}.actions form{margin:0}.actions .button{margin-top:1rem}.back{color:#aeb8ff;text-decoration:none}@media(max-width:34rem){.actions{grid-template-columns:1fr}}`;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > 16_384) throw new Error("表單內容過大");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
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

function applySecurityHeaders(response: ServerResponse): void {
  response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://discord.com");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}
