import assert from "node:assert/strict";
import test from "node:test";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { TrpgService } from "../src/trpg/service.ts";

test("團務狀態依 guild 與 scope 隔離，未知資源顯示破折號", async () => {
  const service = new TrpgService(new MemoryGuildDataStore());
  await service.startSession("100", "200", "300", ["400"]);
  assert.match(await service.formatStatus("100", "200"), /HP —\/—｜MP —\/—｜SAN —｜Luck —/u);
  await assert.rejects(() => service.formatStatus("100", "201"), /沒有進行中的團務/u);
  await assert.rejects(() => service.formatStatus("101", "200"), /沒有進行中的團務/u);
});

test("HP 單次傷害判斷重傷並只保留最近五筆資源紀錄", async () => {
  const store = new MemoryGuildDataStore();
  const service = new TrpgService(store);
  await service.startSession("100", "200", "300", ["400"]);
  const result = await service.damageHp("100", "200", "400", "400", 8, { current: 12, max: 12 });
  assert.match(result, /重傷/u);
  for (let index = 0; index < 6; index += 1) await service.healHp("100", "200", "400", "400", 1);
  const data = await store.read("100");
  assert.equal(data.sessions[0]!.players[0]!.recentResourceEvents?.length, 5);
});

test("recap 與持有物會覆寫且在 session end 後保留", async () => {
  const store = new MemoryGuildDataStore();
  const service = new TrpgService(store);
  await service.startSession("100", "200", "300", ["400"]);
  await service.saveNote("100", { scopeId: "200", authorUserId: "400", title: "第一次", lastSessionTime: "昨天", body: "A" });
  await service.saveNote("100", { scopeId: "200", authorUserId: "400", title: "第二次", lastSessionTime: "今天", body: "B" });
  await service.saveItem("100", "200", "400", "鑰匙", "舊宅");
  await service.endSession("100", "200", "300");
  const data = await store.read("100");
  assert.equal(data.sessions.length, 0);
  assert.equal(data.notes.length, 1);
  assert.equal(data.notes[0]!.body, "B");
  assert.equal(data.inventories[0]!.items[0]!.name, "鑰匙");
});

test("一般玩家不能修改其他玩家狀態", async () => {
  const service = new TrpgService(new MemoryGuildDataStore());
  await service.startSession("100", "200", "300", ["400", "500"]);
  await assert.rejects(
    () => service.damageHp("100", "200", "400", "500", 1, { current: 10, max: 10 }),
    /只能修改自己的狀態/u,
  );
});
