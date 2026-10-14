import assert from "node:assert/strict";
import test from "node:test";
import { CocSheetPanel, renderSheetPanel } from "../src/coc/sheet-panel.ts";
import type { CocSheetBinding } from "../src/coc/sheet-client.ts";

function binding(): CocSheetBinding {
  return {
    discordUserId: "100", spreadsheetId: "example-id", sourceUrl: "https://docs.google.com/private-example",
    syncedAt: "2026-10-14T00:00:00.000Z",
    character: { name: "調查員", template: "coc7_auto_v3", summary: {}, values: [
      { kind: "attribute", name: "力量", aliases: ["STR"], value: 60 },
      ...Array.from({ length: 45 }, (_, i) => ({ kind: "skill" as const, name: `技能${i}`, aliases: [], value: i + 35 })),
    ] },
  };
}

test("角卡查詢選單分頁、顯示本人數值門檻且不公開連結", () => {
  const data = binding();
  const panel = renderSheetPanel(data, "100", "skill", 1, 22);
  assert.match(panel.content, /第 2\/3 頁/u);
  assert.match(panel.content, /技能22 57/u);
  assert.match(panel.content, /一般：57｜困難：28｜極難：11/u);
  assert.equal(panel.content.includes(data.sourceUrl), false);
  const select = (panel.components[1] as any).components[0];
  assert.equal(select.options.length, 20);
  assert.equal(select.options[0].value, "20");
  assert.equal(select.options[2].default, true);
  const revoked = renderSheetPanel({ ...data, accessRevokedAt: "now" }, "100", "skill", 0, 0);
  assert.equal(revoked.components.length, 0);
  assert.equal(revoked.content.includes("技能0"), false);
});

test("角卡選單先 ACK；拒絕其他玩家、跨頁選項與同步後舊選單", async () => {
  const originalFetch = globalThis.fetch;
  const replies: any[] = [];
  let data = binding();
  const readUsers: string[] = [];
  const store = { get: async (userId: string) => { readUsers.push(userId); return data; } };
  const panel = new CocSheetPanel("app", store as never);
  const select = (renderSheetPanel(data, "100", "skill").components[1] as any).components[0];
  const interaction = { id: "1", token: "test", type: 3, user: { id: "100" }, data: { custom_id: select.custom_id, values: ["3"] } };
  globalThis.fetch = async (_url, init) => {
    replies.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 204 });
  };
  try {
    await panel.handle(interaction);
    assert.equal(replies[0].type, 6);
    assert.match(replies[1].content, /技能3 38/u);
    assert.deepEqual(readUsers, ["100"]);
    replies.length = 0;
    await panel.handle({ ...interaction, user: { id: "200" } });
    assert.equal(readUsers.length, 1);
    assert.equal(replies[0].type, 4);
    assert.equal(replies[0].data.flags, 64);
    assert.equal(replies.length, 1);
    replies.length = 0;
    await panel.handle({ ...interaction, data: { ...interaction.data, values: ["22"] } });
    assert.match(replies[1].content, /無效/u);
    replies.length = 0;
    data = { ...data, syncedAt: "2026-10-14T01:00:00.000Z" };
    await panel.handle(interaction);
    assert.match(replies[1].content, /已更新/u);
    assert.deepEqual(replies[1].components, []);
  } finally { globalThis.fetch = originalFetch; }
});
