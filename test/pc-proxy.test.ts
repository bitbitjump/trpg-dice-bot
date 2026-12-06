import test from "node:test";
import assert from "node:assert/strict";
import { pcAlias, parsePcMessage } from "../src/characters/pc-types.ts";
import { sheetImages } from "../src/characters/sheet-images.ts";
import { PcProxy, channelPermissions } from "../src/characters/pc-proxy.ts";
import { PcProfileStore } from "../src/characters/pc-store.ts";
import { PcInteractions } from "../src/characters/pc-interactions.ts";
import { forwardShortcut, readShortcut, shortcutSignatureHeader } from "../src/coc/shortcut-bridge.ts";
import { TextRollReceiver } from "../text-roll-worker/src/receiver.ts";

test("僅辨識 pc 呼叫詞 發言，台詞保留格式，不把一般聊天或骰式轉成角色", () => {
  assert.deepEqual(parsePcMessage("pc rain 你好\n第二行 *動作*"), { alias: "rain", speech: "你好\n第二行 *動作*" });
  assert.deepEqual(parsePcMessage("PC 小雨 你好"), { alias: "小雨", speech: "你好" });
  assert.equal(pcAlias(" ＲＡＩＮ "), "rain");
  for (const text of ["你好", "2d6", "cc 偵查 -20", "sc 0/1d6", "說 pc rain 你好", "```pc rain 你好```", "    pc rain 你好", "pc rain", "/pc rain 你好"]) assert.equal(parsePcMessage(text), undefined);
  for (const alias of ["a b", "@everyone", "", "<@123>"]) assert.throws(() => pcAlias(alias));
});

test("角卡圖片依儲存格與浮動位置辨識；合併欄位、裝飾圖與不可信網址不誤當頭像", () => {
  const html = `<table><tr><th id="123R0">1</th><td rowspan="2"></td><td colspan="2"><img src="https://image.test/one.png?a=1&amp;b=2"></td></tr>
    <tr><th id="123R1">2</th><td><img src='https://image.test/two.png'></td><td><img src='javascript:alert(1)'></td></tr></table>
    <div id='embed_7'><img src='https://image.test/float.png'></div><script>posObj('123', 'embed_7', 2, 3, 0, 0);</script>`;
  const images = sheetImages(html);
  assert.deepEqual(images.map((i) => [i.id, i.cell, i.kind]), [["cell:B1:0", "B1", "cell"], ["cell:B2:0", "B2", "cell"], ["floating:embed_7", "D3", "floating"]]);
  assert.equal(images[0]!.url, "https://image.test/one.png?a=1&b=2");
  assert.equal(sheetImages(`<img src="https://image.test/logo.png">`).length, 0);
});

const FULL = (1n << 10n) | (1n << 11n) | (1n << 13n) | (1n << 29n) | (1n << 38n);
const message = { id: "source", guild_id: "guild", channel_id: "channel", content: "pc rain 你好", author: { id: "user" } };
const profile = { alias: "rain", name: "小雨", avatarUrl: "https://image.test/avatar.png" };
function proxyFixture(context: any, options: { permissions?: bigint; sendError?: boolean; deleteError?: boolean; originalGone?: boolean; noHook?: boolean } = {}) {
  const calls: any[] = []; let deleted = false;
  context.mock.method(globalThis, "fetch", async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input)), path = url.pathname.replace("/api/v10", ""), method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : undefined; calls.push({ path, method, body, query: url.searchParams });
    if (path === "/channels/channel/messages/source") {
      if (method === "DELETE") { if (options.deleteError) { deleted = true; return Response.json({ message: "missing permission" }, { status: 403 }); } return new Response(null, { status: 204 }); }
      if (deleted && options.originalGone) return Response.json({}, { status: 404 });
      return Response.json({ content: message.content, author: message.author, attachments: [] });
    }
    if (path === "/channels/channel") return Response.json({ id: "channel", guild_id: "guild", type: 0, permission_overwrites: [] });
    if (path === "/guilds/guild/members/bot") return Response.json({ roles: [] });
    if (path === "/guilds/guild/roles") return Response.json([{ id: "guild", permissions: String(options.permissions ?? FULL) }]);
    if (path === "/channels/channel/webhooks") return Response.json(method === "GET" ? options.noHook ? [] : [{ id: "hook", token: "secret", type: 1, user: { id: "bot" } }] : { id: "hook", token: "secret", type: 1 });
    if (path === "/webhooks/hook/secret" && method === "POST") { if (options.sendError) throw new TypeError("network lost"); return Response.json({ id: "role-message" }); }
    if (path === "/webhooks/hook/secret/messages/role-message" && method === "DELETE") return new Response(null, { status: 204 });
    throw new Error("Unexpected mocked Discord request");
  });
  return calls;
}

test("角色發言先用指定名字頭像送成功，才刪原文；關閉所有提及通知", async (context) => {
  const calls = proxyFixture(context), proxy = new PcProxy("fake", "bot");
  await proxy.send(message, profile, "你好");
  const send = calls.find((c) => c.path === "/webhooks/hook/secret" && c.method === "POST");
  assert.deepEqual(send.body, { content: "你好", username: "小雨", avatar_url: profile.avatarUrl, allowed_mentions: { parse: [] } });
  assert.equal(send.query.get("wait"), "true");
  assert.equal(calls.at(-1).method, "DELETE");
  assert.equal(calls.at(-1).path, "/channels/channel/messages/source");
  assert.equal(calls.filter((c) => c.method === "POST").length, 1);
});

test("頻道覆寫會限制角色發言，缺管理訊息或 Webhook 權限時不發副本、不刪原文", async (context) => {
  const calls = proxyFixture(context, { permissions: 1n << 11n });
  await assert.rejects(new PcProxy("fake", "bot").send(message, profile, "你好"), /管理 Webhook/u);
  assert.ok(calls.every((c) => c.method === "GET"));
  const channel = { id: "c", guild_id: "g", type: 0, permission_overwrites: [{ id: "g", type: 0, deny: String(1n << 13n), allow: "0" }] };
  assert.equal(channelPermissions("g", { roles: [] }, [{ id: "g", permissions: String(FULL) }], channel, "bot") & (1n << 13n), 0n);
});

test("角色送出結果不明不重送、不刪原文；刪原文失敗只在確認原文存在後撤回副本", async (context) => {
  const calls = proxyFixture(context, { sendError: true });
  await assert.rejects(new PcProxy("fake", "bot").send(message, profile, "你好"), /未確認送達/u);
  assert.equal(calls.filter((c) => c.method === "POST").length, 1);
  assert.equal(calls.filter((c) => c.method === "DELETE").length, 0);
  const second = proxyFixture(context, { deleteError: true });
  await assert.rejects(new PcProxy("fake", "bot").send(message, profile, "你好"), /已撤回角色副本/u);
  assert.equal(second.at(-1).path, "/webhooks/hook/secret/messages/role-message");
  const third = proxyFixture(context, { deleteError: true, originalGone: true });
  await new PcProxy("fake", "bot").send(message, profile, "你好");
  assert.equal(third.filter((c) => c.path.endsWith("/role-message")).length, 0);
});

test("明確 pc 指令可跨文字骰關閉狀態送至簽署入口，不代言普通聊天", async () => {
  const now = Date.now(), id = ((BigInt(now) - 1420070400000n) << 22n).toString();
  const m = { id, guild_id: "1444374687290495100", channel_id: "1444380239982497956", author: { id: "1556983102121844776" }, content: "pc rain 你好\n第二行", type: 0 as const };
  let forwards = 0;
  const receiver = new TextRollReceiver("fake", () => true, async () => {}, () => now, { isEnabled: async () => false, setEnabled: async () => {} }, undefined, async (job) => {
    await forwardShortcut("https://render.test", "secret", job, async (_url, init) => {
      if (!init?.body) return Response.json({ ok: true });
      const verified = await readShortcut(String(init.body), (init.headers as Record<string, string>)[shortcutSignatureHeader]!, "secret", now);
      assert.deepEqual(verified, m); forwards++; return new Response(null, { status: 202 });
    }, async () => {}, () => now);
  });
  await Promise.all([receiver.handle(m), receiver.handle(m)]);
  await receiver.handle({ ...m, id: String(BigInt(id) + 1n), content: "你好" });
  assert.equal(forwards, 1);
});

test("呼叫詞設定只存本人私訊，兩個伺服器共用同帳號；重啟可讀且舊面板不可覆寫", async (context) => {
  const files = new Map<string, string>(), messages = new Map<string, any[]>(); let next = 0;
  context.mock.method(globalThis, "fetch", async (input: unknown, init: RequestInit = {}) => {
    const path = String(input);
    if (path.endsWith("/users/@me/channels")) return Response.json({ id: `dm-${JSON.parse(String(init.body)).recipient_id}` });
    const read = /\/channels\/(dm-\w+)\/messages\?limit=100$/u.exec(path);
    if (read) return Response.json(messages.get(read[1]!) ?? []);
    const save = /\/channels\/(dm-\w+)\/messages$/u.exec(path);
    if (save && init.body instanceof FormData) {
      const payload = JSON.parse(String(init.body.get("payload_json"))), file = init.body.get("files[0]") as File, url = `https://files.test/${++next}`;
      files.set(url, await file.text()); const message = { id: String(next), content: payload.content, attachments: [{ filename: file.name, size: file.size, url }] };
      messages.set(save[1]!, [message, ...(messages.get(save[1]!) ?? [])]); return Response.json(message);
    }
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    if (files.has(path)) return new Response(files.get(path));
    throw new Error("Unexpected storage request");
  });
  const store = new PcProfileStore("fake", "bot");
  await store.put("alice", profile);
  await store.put("bob", { ...profile, name: "阿杰" });
  const restart = new PcProfileStore("fake", "bot");
  assert.equal((await restart.get("alice", "RAIN"))!.name, "小雨");
  assert.equal((await restart.get("bob", "rain"))!.name, "阿杰");
  const old = (await restart.get("alice", "rain"))!;
  await restart.put("alice", { ...old, name: "新版小雨" }, old);
  await assert.rejects(restart.put("alice", { ...old, name: "舊面板覆寫" }, old), /已更新/u);
  assert.ok([...messages.keys()].every((key) => key.startsWith("dm-")));
});

test("/pc 私密面板讀角卡、預覽圖片再確認；他人不能操作、原地更新不刷公開訊息", async (context) => {
  const calls: any[] = [], profiles: any[] = [];
  context.mock.method(globalThis, "fetch", async (_url, init) => { calls.push(JSON.parse(String(init?.body))); return Response.json({ id: "panel" }); });
  const store = { list: async () => structuredClone(profiles), get: async (_u: string, alias: string) => structuredClone(profiles.find((p) => p.alias === alias)), put: async (_u: string, p: any, old: any) => { if (old) profiles.splice(profiles.findIndex((p) => p.alias === old.alias), 1, p); else profiles.push(p); } };
  const source = { source: { system: "coc" as const, cardId: "a".repeat(24) }, name: "小雨", images: [{ id: "cell:AH3:0", cell: "AH3", kind: "cell" as const, url: "https://image.test/portrait.png" }] };
  let sourceReads = 0;
  const pc = new PcInteractions("bot", store as never, async () => { sourceReads++; return source; });
  const base = { id: "i", token: "token", type: 2, guild_id: "g", channel_id: "c", member: { user: { id: "alice" } } };
  await pc.open(base);
  assert.equal(calls[0].data.flags, 64);
  const importButton = calls.at(-1).components.flatMap((r: any) => r.components).find((b: any) => b.label === "讀目前 CoC 角卡");
  const readsBeforeModal = sourceReads;
  await pc.handle({ ...base, type: 3, data: { custom_id: importButton.custom_id } });
  assert.equal(sourceReads, readsBeforeModal, "開 Modal 前不得再等角卡 I/O 耗掉 Discord 回應期限");
  const modal = calls.at(-1).data;
  assert.equal(modal.components[1].component.value, "小雨");
  await pc.handle({ ...base, type: 5, data: { custom_id: modal.custom_id, components: [
    { component: { custom_id: "alias", value: "rain" } }, { component: { custom_id: "name", value: "小雨" } }, { component: { custom_id: "avatar", value: "" } },
  ] } });
  const button = calls.at(-1).components.flatMap((r: any) => r.components).find((b: any) => b.label === "角卡頭像");
  await pc.handle({ ...base, type: 3, member: { user: { id: "bob" } }, data: { custom_id: button.custom_id } });
  assert.equal(calls.at(-1).data.flags, 64); assert.equal(profiles[0].avatarUrl, undefined);
  await pc.handle({ ...base, type: 3, data: { custom_id: button.custom_id } });
  assert.equal(calls.at(-1).embeds[0].image.url, source.images[0]!.url);
  assert.equal(profiles[0].avatarUrl, undefined, "預覽不直接套用");
  const use = calls.at(-1).components.flatMap((r: any) => r.components).find((b: any) => b.label === "使用此頭像");
  await pc.handle({ ...base, type: 3, data: { custom_id: use.custom_id } });
  assert.equal(profiles[0].source.imageId, "cell:AH3:0"); assert.equal(profiles[0].avatarUrl, source.images[0]!.url);
});
