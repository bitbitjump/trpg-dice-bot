import assert from "node:assert/strict";
import test from "node:test";
import { CocSheetBindingStore } from "../src/coc/sheet-binding-store.ts";
import { DndSheetBindingStore } from "../src/dnd/sheet-binding-store.ts";
import { SheetPicker } from "../src/characters/sheet-picker.ts";
import { sheetCardId } from "../src/characters/sheet-library.ts";
import type { CocSheetBinding } from "../src/coc/sheet-client.ts";

function card(id: string, name = id): CocSheetBinding {
  return { spreadsheetId: id, sourceUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`, syncedAt: "2026-11-22T00:00:00Z",
    character: { name, template: "coc7_auto_v3", values: [{ name: "圖書館使用", aliases: [], kind: "skill", value: 70 }], summary: {} } };
}
function discordFixture(context: any) {
  const messages = new Map<string, any[]>(), attachments = new Map<string, string>();
  let next = 0;
  let rejectWrite = false;
  context.mock.method(globalThis, "fetch", async (input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    if (url.endsWith("/users/@me/channels")) return Response.json({ id: `dm-${JSON.parse(String(init.body)).recipient_id}` });
    const list = /\/channels\/(dm-[^/]+)\/messages\?limit=100$/u.exec(url);
    if (list) return Response.json(messages.get(list[1]) ?? []);
    const send = /\/channels\/(dm-[^/]+)\/messages$/u.exec(url);
    if (send && init.body instanceof FormData) {
      if (rejectWrite) throw new TypeError("offline");
      const payload = JSON.parse(String(init.body.get("payload_json"))), blob = init.body.get("files[0]") as File;
      const id = String(++next), attachmentUrl = `https://cdn.test/${id}`;
      attachments.set(attachmentUrl, await blob.text());
      const message = { id, content: payload.content, attachments: [{ filename: blob.name, size: blob.size, url: attachmentUrl }] };
      messages.set(send[1], [message, ...(messages.get(send[1]) ?? [])]);
      return Response.json(message);
    }
    const remove = /\/channels\/(dm-[^/]+)\/messages\/(\d+)$/u.exec(url);
    if (remove && init.method === "DELETE") { messages.set(remove[1], (messages.get(remove[1]) ?? []).filter((m) => m.id !== remove[2])); return new Response(null, { status: 204 }); }
    if (attachments.has(url)) return new Response(attachments.get(url), { headers: { "Content-Type": "application/json" } });
    throw new Error("Unexpected mock URL");
  });
  return { messages, attachments, failWrite(value: boolean) { rejectWrite = value; } };
}

test("本頻道每張角卡的剩餘理智重啟後保留，同步來源不重置，CAS 拒絕舊值", async (context) => {
  discordFixture(context);
  const store = new CocSheetBindingStore("fake", "app");
  const a = card("a", "小雨"); a.character.summary.san = 70;
  await store.save("100", a, "guild:one");
  await store.setSan("100", "guild:one", sheetCardId(a), undefined, 65);
  await store.save("100", { ...a, syncedAt: "2026-12-06T00:00:00Z" });
  const restarted = new CocSheetBindingStore("fake", "app");
  assert.equal((await restarted.get("100", "guild:one"))?.character.summary.san, 65);
  assert.equal((await restarted.get("100", "guild:two"))?.character.summary.san, 70);
  await assert.rejects(restarted.setSan("100", "guild:one", sheetCardId(a), 70, 60), /更新/u);
  await restarted.setSan("100", "guild:one", sheetCardId(a), 65, 64);
  assert.equal((await restarted.get("100", "guild:one"))?.character.summary.san, 64);
});

test("兩團分別選角卡，重啟後仍隔離；同名卡依來源識別，不看最後登記時間", async (context) => {
  const fixture = discordFixture(context), store = new CocSheetBindingStore("fake", "app");
  const a = card("a", "同名角色"), b = card("b", "同名角色");
  await Promise.all([store.save("100", a, "guild:團一"), store.save("100", b, "guild:團二")]);
  const restarted = new CocSheetBindingStore("fake", "app");
  assert.equal((await restarted.get("100", "guild:團一"))?.spreadsheetId, "a");
  assert.equal((await restarted.get("100", "guild:團二"))?.spreadsheetId, "b");
  assert.equal(await restarted.get("100", "other-guild:團一"), undefined);
  assert.equal(await restarted.get("100", "guild:未選用"), undefined);
  assert.equal(await restarted.get("100"), undefined);
  assert.equal((await restarted.list("100")).length, 2);
  assert.equal((await restarted.list("200")).length, 0);
  assert.equal(fixture.messages.get("dm-100")?.length, 1, "只保留最新角卡庫快照");
  await restarted.select("100", "guild:團一", sheetCardId(b));
  assert.equal((await restarted.get("100", "guild:團二"))?.spreadsheetId, "b");
  await restarted.delete("100", "guild:團一");
  assert.equal(await restarted.get("100", "guild:團一"), undefined);
  assert.equal(await restarted.get("100", "guild:團二"), undefined, "移除角色後不默默換成另一張卡");
  assert.deepEqual((await restarted.list("100")).map((x) => x.binding.spreadsheetId), ["a"]);
});

test("舊單卡可讀，新增第二張不刪舊卡；寫入失敗保留舊綁定及選擇", async (context) => {
  const fixture = discordFixture(context);
  const legacy = { ...card("legacy"), discordUserId: "100" };
  fixture.attachments.set("https://cdn.test/legacy", JSON.stringify(legacy));
  fixture.messages.set("dm-100", [{ id: "0", content: "trpg-dice-bot:app:coc-sheet:100:v1", attachments: [{ filename: "coc-sheet-binding.json", size: 500, url: "https://cdn.test/legacy" }] }]);
  const store = new CocSheetBindingStore("fake", "app");
  assert.equal((await store.get("100", "g:a"))?.character.name, "legacy");
  await store.select("100", "g:a", sheetCardId(legacy));
  fixture.failWrite(true);
  await assert.rejects(store.save("100", card("second"), "g:b"));
  assert.equal((await store.get("100", "g:a"))?.spreadsheetId, "legacy");
  assert.equal((await store.list("100")).length, 1);
  fixture.failWrite(false);
  await store.save("100", card("second"), "g:b");
  const restarted = new CocSheetBindingStore("fake", "app");
  assert.equal((await restarted.list("100")).length, 2);
  assert.equal((await restarted.get("100", "g:a"))?.spreadsheetId, "legacy");
});

test("同張卡同步不重複新增或更改選擇；CoC 與 D&D 各自保存", async (context) => {
  discordFixture(context);
  const coc = new CocSheetBindingStore("fake", "app"), dnd = new DndSheetBindingStore("fake", "app");
  await coc.save("100", card("a"), "g:a");
  await coc.save("100", card("b"), "g:b");
  await coc.save("100", { ...card("a", "新名字"), syncedAt: "later" });
  assert.equal((await coc.list("100")).length, 2);
  assert.equal((await coc.get("100", "g:a"))?.character.name, "新名字");
  assert.equal((await coc.get("100", "g:b"))?.spreadsheetId, "b");
  const wizard = { ...card("a"), selections: { spells: ["護盾術"] }, character: { name: "法師", template: "adventurers_guild_v2" as const, level: 1, classes: [], fields: [], summary: {} } };
  await dnd.save("100", wizard, "g:a");
  const { selections, ...fromSource } = wizard;
  await dnd.save("100", fromSource, "g:a");
  assert.deepEqual((await dnd.get("100", "g:a"))?.selections, { spells: ["護盾術"] });
  assert.equal((await new DndSheetBindingStore("fake", "app").get("100", "g:a"))?.character.name, "法師");
  assert.equal((await new CocSheetBindingStore("fake", "app").get("100", "g:a"))?.character.name, "新名字");
});

test("角色選單分頁、拒絕跨使用者及跨頻道操作，原地更新且不公布連結", async (context) => {
  const cards = Array.from({ length: 26 }, (_, index) => ({ id: sheetCardId(card(String(index))), binding: card(String(index)) }));
  const selected: any[] = [], replies: any[] = [];
  const store = { list: async () => cards, get: async () => undefined, select: async (...args: any[]) => { selected.push(args); return cards.find((c) => c.id === args[2])!.binding; } };
  context.mock.method(globalThis, "fetch", async (_url, init) => { replies.push(JSON.parse(String(init?.body))); return Response.json({}); });
  const picker = new SheetPicker("app", "cc", store as never, (binding) => ({ content: binding.character.name, components: [] }));
  const interaction = { id: "1", token: "fake", type: 3, guild_id: "g", channel_id: "a", user: { id: "100" } };
  const panel = await picker.render("100", interaction, 1);
  assert.equal((panel.components[0] as any).components[0].options.length, 6);
  assert.equal(panel.content.includes("https:"), false);
  const id = (panel.components[0] as any).components[0].custom_id;
  const choose = { ...interaction, data: { custom_id: id, values: [cards[20].id] } };
  await picker.handle({ ...choose, user: { id: "200" } });
  await picker.handle({ ...choose, channel_id: "b" });
  assert.equal(selected.length, 0);
  await picker.handle({ ...choose, data: { ...choose.data, values: [cards[0].id] } });
  assert.equal(selected.length, 0, "不能提交不在目前頁的角色");
  await picker.handle(choose);
  assert.deepEqual(selected, [["100", "g:a", cards[20].id]]);
  assert.equal(replies.at(-1).content.includes("已選用"), true);
  assert.equal(replies.some((reply) => reply.data?.flags === 64), true);
});
