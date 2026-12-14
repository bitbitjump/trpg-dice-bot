import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalManager } from "../src/approval-manager.ts";

test("OAuth 可在主機搬遷期間沿用已登記的舊回呼網址", () => {
  const redirectUri = "https://old.example.test/oauth/callback";
  const approvals = new ApprovalManager(
    "token",
    "123",
    "secret",
    "owner",
    "https://new.example.test",
    redirectUri,
  );
  assert.equal(new URL(approvals.oauthStartUrl("manage")).searchParams.get("redirect_uri"), redirectUri);
});

test("管理登入 session 只授權 OAuth 回傳的 guild", () => {
  const approvals = new ApprovalManager("token", "123", "secret", "owner", "https://example.test");
  const token = approvals.createManagementSession(
    { id: "42", username: "friend", global_name: "朋朋" },
    [{ id: "100", name: "A 伺服器" }],
  );
  const session = approvals.readManagementSession(token);
  assert.equal(session.userId, "42");
  assert.deepEqual(session.guilds, [{ id: "100", name: "A 伺服器" }]);

  const action = approvals.createTableActionToken(session, "100", "狂野法表");
  assert.deepEqual(approvals.verifyTableAction(session, action), {
    guildId: "100",
    tableName: "狂野法表",
  });
  const create = approvals.createTableSaveToken(session, "100");
  assert.deepEqual(approvals.verifyTableSave(session, create), { guildId: "100", originalName: undefined });
  const edit = approvals.createTableSaveToken(session, "100", "狂野法表");
  assert.deepEqual(approvals.verifyTableSave(session, edit), { guildId: "100", originalName: "狂野法表" });
  assert.throws(() => approvals.createTableActionToken(session, "200", "別人的表"), /不是此伺服器成員/u);
});

test("其他登入者不能重用刪除 action token", () => {
  const approvals = new ApprovalManager("token", "123", "secret", "owner", "https://example.test");
  const first = approvals.readManagementSession(approvals.createManagementSession(
    { id: "42", username: "first" },
    [{ id: "100", name: "A" }],
  ));
  const second = approvals.readManagementSession(approvals.createManagementSession(
    { id: "43", username: "second" },
    [{ id: "100", name: "A" }],
  ));
  const action = approvals.createTableActionToken(first, "100", "測試表");
  assert.throws(() => approvals.verifyTableAction(second, action), /不是此伺服器成員/u);
  const save = approvals.createTableSaveToken(first, "100", "測試表");
  assert.throws(() => approvals.verifyTableSave(second, save), /不是此伺服器成員/u);
});

test("管理登入允許一般成員且標準限流會重試，安裝仍限管理員", async () => {
  const originalFetch = globalThis.fetch;
  let tokenCalls = 0;
  const userAgents: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    userAgents.push(new Headers(init?.headers).get("User-Agent") ?? "");
    if (url.endsWith("/oauth2/token")) {
      tokenCalls += 1;
      if (tokenCalls === 1) {
        return Response.json({ message: "rate limited", retry_after: 0 }, {
          status: 429,
          headers: { "Retry-After": "0" },
        });
      }
      return Response.json({ access_token: "oauth-token" });
    }
    if (url.endsWith("/users/@me")) return Response.json({ id: "42", username: "friend" });
    if (url.endsWith("/users/@me/guilds")) {
      return Response.json([{ id: "100", name: "A", permissions: "0" }]);
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  try {
    const approvals = new ApprovalManager("token", "123", "secret", "owner", "https://example.test");
    const state = new URL(approvals.oauthStartUrl("manage")).searchParams.get("state")!;
    const result = await approvals.exchangeOAuth("code", state);
    assert.equal(tokenCalls, 2);
    assert.equal(result.mode, "manage");
    assert.deepEqual(result.guilds.map((guild) => guild.id), ["100"]);

    const installState = new URL(approvals.oauthStartUrl("install")).searchParams.get("state")!;
    const installResult = await approvals.exchangeOAuth("code", installState);
    assert.equal(installResult.mode, "install");
    assert.deepEqual(installResult.guilds, []);
    assert.equal(userAgents.every((value) => value.startsWith("DiscordBot ")), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("五癮登入只要求身分並且不讀取 Discord 伺服器清單", async () => {
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith("/oauth2/token")) return Response.json({ access_token: "oauth-token" });
    if (url.endsWith("/users/@me")) return Response.json({ id: "42", username: "friend" });
    throw new Error(`Unexpected request: ${url}`);
  };

  try {
    const approvals = new ApprovalManager("token", "123", "secret", "owner", "https://example.test");
    const start = new URL(approvals.oauthStartUrl("profile"));
    assert.equal(start.searchParams.get("scope"), "identify");
    const result = await approvals.exchangeOAuth("code", start.searchParams.get("state")!);
    assert.equal(result.mode, "profile");
    assert.deepEqual(result.guilds, []);
    assert.equal(requests.some((url) => url.endsWith("/users/@me/guilds")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("核准紀錄載入失敗時不會把既有伺服器誤退出", async () => {
  const originalFetch = globalThis.fetch;
  const methods: string[] = [];
  globalThis.fetch = async (_input, init) => {
    methods.push(init?.method ?? "GET");
    return new Response("unauthorized", { status: 401 });
  };

  try {
    const approvals = new ApprovalManager("token", "123", "secret", "owner", "https://example.test");
    await approvals.initialize();
    assert.equal(await approvals.rejectUnauthorizedGuild("100"), false);
    assert.equal(methods.includes("DELETE"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
