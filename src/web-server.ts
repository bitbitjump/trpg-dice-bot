import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { ApprovalManager } from "./approval-manager.ts";

type GatewayStatus = { gatewayReady: boolean; user?: string };

export type WebServerOptions = {
  port: number;
  applicationId: string;
  displayName: string;
  getGatewayStatus: () => GatewayStatus;
  approvals?: ApprovalManager;
};

export function startWebServer(options: WebServerOptions) {
  const startedAt = Date.now();
  const server = createServer((request, response) => {
    void handleRequest(request, response, options, startedAt).catch((error) => {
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
        const location = options.approvals.oauthStartUrl();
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
    code{color:#fff;background:#30333c;padding:.15rem .35rem;border-radius:.3rem}.invite{display:block;margin-top:1rem;padding:.85rem 1rem;border-radius:.65rem;background:#5865f2;color:white;text-align:center;text-decoration:none;font-weight:700}.invite:hover{background:#4752c4}
  </style>
</head>
<body>
  <main>
    <h1>${title}喚醒器</h1>
    <p id="state" class="waiting">主機醒了，正在登入 Discord……</p>
    <small>看到「已上線」後就能回到 Discord 使用指令。免費主機閒置後會再次休眠；下次開啟這個網址即可喚醒。</small>
    <p class="help"><strong>骰子指令</strong><br>
      使用 <code>/r</code> 公開擲骰、<code>/sr</code> 暗骰，或用 <code>/table import</code> 匯入自訂骰表。每個伺服器的骰表只保存在該伺服器自己的隱藏資料頻道。
      <a class="invite" href="${inviteUrl}">申請加入我的伺服器</a>
    </p>
  </main>
  <script>
    const state = document.querySelector('#state');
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

function renderNotice(title: string, message: string): string {
  return page(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><a class="invite" href="/">返回首頁</a>`);
}

function page(title: string, content: string): string {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title><style>${sharedCss()}</style></head><body><main>${content}</main></body></html>`;
}

function sharedCss(): string {
  return `:root{color-scheme:dark;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1rem;background:#17181c;color:#f5f5f5}main{width:min(36rem,100%);padding:2rem;border:1px solid #34363f;border-radius:1rem;background:#23252b;box-shadow:0 1rem 3rem #0005}h1{margin:0 0 1rem;font-size:1.6rem}#state{padding:1rem;border-radius:.7rem;background:#30333c}.ready{color:#78e08f}.waiting{color:#ffd36a}.denied{color:#ff7675}small,.help{color:#b8bbc6;line-height:1.7}.help{margin-top:1.25rem;padding-top:1rem;border-top:1px solid #3a3d46}code{color:#fff;background:#30333c;padding:.15rem .35rem;border-radius:.3rem}.invite{display:block;width:100%;border:0;margin-top:1rem;padding:.85rem 1rem;border-radius:.65rem;background:#5865f2;color:white;text-align:center;text-decoration:none;font-weight:700;cursor:pointer}.invite:hover{background:#4752c4}`;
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
