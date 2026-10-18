import assert from "node:assert/strict";
import test from "node:test";
import { FeatureInteractions, type FeatureInteraction } from "../src/discord/feature-interactions.ts";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { CocHelpIndex } from "../src/coc/help.ts";
import { GaslightTraitIndex } from "../src/coc/gaslight-traits.ts";

type RequestLog = { url: string; method: string; body: any };

async function withTraits(run: (h: Awaited<ReturnType<typeof harness>>) => Promise<void>) {
  const originalFetch = globalThis.fetch;
  const h = await harness();
  globalThis.fetch = async (input, init = {}) => {
    const request = { url: String(input), method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined };
    h.requests.push(request);
    assert.ok(request.url.startsWith("https://discord.com/api/v10/"));
    return request.url.endsWith("/callback") ? new Response(null, { status: 204 }) : Response.json({ id: "message" });
  };
  try { await run(h); } finally { globalThis.fetch = originalFetch; }
}

async function harness() {
  const traits = await GaslightTraitIndex.load();
  const help = CocHelpIndex.fromCsv("key,aliases,category,kind,public_text,kp_quick_reference,related,source_basis\n");
  const features = new FeatureInteractions("bot-token", "application", {} as any, help, traits);
  const requests: RequestLog[] = [];
  let sequence = 0;
  const interaction = (userId = "owner", overrides: Partial<FeatureInteraction> = {}): FeatureInteraction => ({
    id: `interaction-${++sequence}`, token: `token-${sequence}`, type: 3,
    guild_id: "guild", channel_id: "channel", member: { user: { id: userId } },
    message: { id: "public-panel", content: "public source" }, ...overrides,
  });
  const click = (customId: string, userId = "owner", values?: string[]) => features.handle(interaction(userId, {
    data: { custom_id: customId, values },
  }));
  const sheets = () => (features as any).traitSheets as Map<string, any>;
  const sheet = () => [...sheets().values()][0]!;
  const start = async () => { await features.startTraitSheet(interaction("owner", { type: 2 }), "owner", true); requests.length = 0; return sheet(); };
  const callback = () => requests.findLast((r) => r.url.endsWith("/callback"))!.body;
  const assertPrivateOnly = () => {
    assert.ok(requests.length > 0);
    for (const r of requests) {
      assert.ok(r.url.endsWith("/callback"), "viewing must not edit the shared panel or publish a followup");
      assert.equal(r.body.type, 4);
      assert.equal(r.body.data.flags, 64);
    }
  };
  return { features, help, requests, interaction, click, sheet, start, callback, assertPrivateOnly };
}

test("特徵列表及分頁只回給點擊者；其他讀者不消耗原分頁操作", async () => withTraits(async (h) => {
  await h.features.startTraitList(h.interaction("owner", { type: 2 }), "owner");
  const next = h.callback().data.components[0].components[1].custom_id;
  h.assertPrivateOnly();
  h.requests.length = 0;
  await h.click(next, "reader");
  h.assertPrivateOnly();
  assert.match(h.callback().data.content, /第 2\/6 頁/u);
  h.requests.length = 0;
  await h.click(next, "owner");
  h.assertPrivateOnly();
  assert.match(h.callback().data.content, /第 2\/6 頁/u);
}));

test("他人的特徵面板也能私人瀏覽，原抽取與採用狀態完全不變", async () => withTraits(async (h) => {
  const sheet = await h.start();
  const before = structuredClone(sheet);
  await h.click(`coctrait:${sheet.id}:browse:0`, "reader");
  h.assertPrivateOnly();
  assert.match(h.callback().data.content, /特徵一覽/u);
  assert.deepEqual(sheet, before);
}));

test("他人可開搜尋表單；原面板版本變更不會使唯讀搜尋失效", async () => withTraits(async (h) => {
  const sheet = await h.start();
  await h.click(`coctrait:${sheet.id}:search:0`, "reader");
  assert.equal(h.callback().type, 9);
  const modalId = h.callback().data.custom_id;
  await h.click(`coctrait:${sheet.id}:draw:0`);
  const before = structuredClone(sheet);
  h.requests.length = 0;
  await h.features.handle(h.interaction("reader", { type: 5, data: { custom_id: modalId,
    components: [{ components: [{ custom_id: "name", value: "高齡" }] }],
  } }));
  h.assertPrivateOnly();
  assert.match(h.callback().data.content, /高齡/u);
  assert.deepEqual(sheet, before);
}));

test("任何人查看抽取紀錄都只得到私人副本，不更動共用選取與 revision", async () => withTraits(async (h) => {
  const sheet = await h.start();
  await h.click(`coctrait:${sheet.id}:draw:0`);
  const before = structuredClone(sheet);
  h.requests.length = 0;
  await h.click(`coctrait:${sheet.id}:view:0`, "reader", ["1"]);
  h.assertPrivateOnly();
  assert.match(h.callback().data.content, /目前查看：第 1 次/u);
  assert.deepEqual(h.callback().data.components, []);
  assert.deepEqual(sheet, before);
}));

test("原玩家可從私人查看明確採用指定紀錄；他人不能採用，重複點擊不重複切換", async () => withTraits(async (h) => {
  const sheet = await h.start();
  await h.click(`coctrait:${sheet.id}:draw:0`);
  const before = structuredClone(sheet);
  h.requests.length = 0;
  await h.click(`coctrait:${sheet.id}:view:0`, "owner", ["1"]);
  h.assertPrivateOnly();
  const adopt = h.callback().data.components[0].components[0].custom_id;
  assert.deepEqual(sheet, before);
  h.requests.length = 0;
  await h.click(adopt, "reader");
  h.assertPrivateOnly();
  assert.match(h.callback().data.content, /只有原本/u);
  assert.deepEqual(sheet, before);
  h.requests.length = 0;
  await h.click(adopt);
  assert.deepEqual(sheet.acceptedDrawIds, [1]);
  assert.equal(sheet.viewedDrawId, 1);
  assert.equal(h.callback().type, 5);
  assert.equal(h.callback().data.flags, 64);
  const edit = h.requests.find((r) => r.url.endsWith("/channels/channel/messages/public-panel"));
  assert.equal(edit?.method, "PATCH");
  assert.match(edit?.body.content, /已採用：1/u);
  const accepted = structuredClone(sheet);
  h.requests.length = 0;
  await h.click(adopt);
  h.assertPrivateOnly();
  assert.deepEqual(sheet, accepted);
}));

test("查看的開放不放寬他人的抽取、採用、確定權限，也不允許偽造抽取紀錄", async () => withTraits(async (h) => {
  const sheet = await h.start();
  const before = structuredClone(sheet);
  for (const action of ["draw", "toggle", "finish"]) {
    h.requests.length = 0;
    await h.click(`coctrait:${sheet.id}:${action}:0`, "reader");
    h.assertPrivateOnly();
    assert.match(h.callback().data.content, /只有啟動/u);
    assert.deepEqual(sheet, before);
  }
  h.requests.length = 0;
  await h.click(`coctrait:${sheet.id}:view:0`, "reader", ["999"]);
  h.assertPrivateOnly();
  assert.match(h.callback().data.content, /紀錄無效/u);
  assert.deepEqual(sheet, before);
}));

test("私人採用預覽在公開面板更新後失效，不會使用過期選取修改結果", async () => withTraits(async (h) => {
  const sheet = await h.start();
  await h.click(`coctrait:${sheet.id}:view:0`, "owner", ["1"]);
  const adopt = h.callback().data.components[0].components[0].custom_id;
  await h.click(`coctrait:${sheet.id}:draw:0`);
  const before = structuredClone(sheet);
  h.requests.length = 0;
  await h.click(adopt);
  h.assertPrivateOnly();
  assert.match(h.callback().data.content, /已失效/u);
  assert.deepEqual(sheet, before);
}));

test("真正的 /cc trait 搜尋與列表路由皆只回覆自己，含既有連字號相容路由", async () => withTraits(async (h) => {
  const handlers = new DiscordHandlers("bot-token", "application", {} as any, {} as any, h.help, h.features);
  for (const route of ["trait", "trait-search", "trait-list"]) {
    const actions = route === "trait" ? ["search", "list"] : [route === "trait-search" ? "search" : "list"];
    for (const action of actions) {
      h.requests.length = 0;
      const options = [{ name: "name", type: 3, value: "高齡" }];
      if (route === "trait") options.unshift({ name: "action", type: 3, value: action });
      await handlers.dispatch("INTERACTION_CREATE", { ...h.interaction("reader", { type: 2 }),
        data: { name: "cc", options: [{ name: route, type: 1, options }] },
      });
      h.assertPrivateOnly();
      assert.match(h.callback().data.content, action === "search" ? /高齡/u : /特徵一覽/u);
    }
  }
}));
