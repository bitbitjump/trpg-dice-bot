import { createServer } from "node:http";

const target = process.env.OAUTH_PROXY_TARGET?.trim()?.replace(/\/$/u, "");
if (!target) throw new Error("缺少 OAUTH_PROXY_TARGET");
const parsedTarget = new URL(target);
if (parsedTarget.protocol !== "https:") throw new Error("OAUTH_PROXY_TARGET 必須是 https 網址");

const port = Number(process.env.PORT || 10_000);
if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new Error("PORT 必須是有效連接埠");

const server = createServer((request, response) => {
  const requestUrl = new URL(request.url || "/", "http://localhost");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Referrer-Policy", "no-referrer");

  if (requestUrl.pathname === "/healthz") {
    response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    response.end('{"ok":true,"mode":"oauth-callback-proxy"}');
    return;
  }

  if (requestUrl.pathname === "/oauth/callback") {
    const destination = new URL("/oauth/callback", parsedTarget);
    destination.search = requestUrl.search;
    response.writeHead(302, { Location: destination.toString() });
    response.end();
    return;
  }

  response.writeHead(302, { Location: parsedTarget.toString() });
  response.end();
});

server.listen(port, "0.0.0.0", () => {
  console.log(`OAuth callback proxy listening on ${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close(() => { process.exitCode = 0; }));
}
