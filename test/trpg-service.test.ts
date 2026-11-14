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

test("本場 cc check 事件只記錄已登記玩家並保留每筆結果", async () => {
  const store = new MemoryGuildDataStore();
  const service = new TrpgService(store);
  assert.equal(await service.recordCocCheck("100", "200", {
    userId: "400", targetValue: 60, roll: 20, level: "困難成功", source: "manual", growthEligible: false,
  }), false);
  await service.startSession("100", "200", "300", ["400"]);
  assert.equal(await service.recordCocCheck("100", "200", {
    userId: "400", targetValue: 60, roll: 20, level: "困難成功", source: "sheet", skillName: "搜查", growthEligible: true,
  }), true);
  assert.equal(await service.recordCocCheck("100", "200", {
    userId: "500", targetValue: 40, roll: 80, level: "失敗", source: "manual", growthEligible: false,
  }), false);
  const data = await store.read("100");
  assert.equal(data.sessions[0]!.checkEvents?.length, 1);
  assert.equal(data.sessions[0]!.checkEvents?.[0]?.skillName, "搜查");
  assert.equal(data.sessions[0]!.checkEvents?.[0]?.growthMarked, false);
});

test("成長面板只讀取自己的場次紀錄並以技能名防止重複標記", async () => {
  const store = new MemoryGuildDataStore();
  const service = new TrpgService(store);
  assert.deepEqual(await service.getCocGrowthData("100", "200", "400"), { active: false, events: [], marks: [] });
  await service.startSession("100", "200", "300", ["400", "500"]);
  await service.recordCocCheck("100", "200", {
    userId: "400", targetValue: 55, roll: 30, level: "成功", source: "manual", note: "玩家說是搜查", growthEligible: false,
  });
  await service.recordCocCheck("100", "200", {
    userId: "400", targetValue: 60, roll: 80, level: "失敗", source: "manual", growthEligible: false,
  });
  await service.recordCocCheck("100", "200", {
    userId: "500", targetValue: 70, roll: 10, level: "極難成功", source: "sheet", skillName: "聆聽", growthEligible: true,
  });
  const growth = await service.getCocGrowthData("100", "200", "400");
  assert.equal(growth.active, true);
  assert.equal(growth.events.length, 2);
  const successful = growth.events.find((event) => event.level === "成功")!;
  const failed = growth.events.find((event) => event.level === "失敗")!;
  await assert.rejects(() => service.markGrowthEvent("100", "200", "400", successful.id, "搜查", 60), /不能改成 60/u);
  assert.deepEqual(await service.markGrowthEvent("100", "200", "400", successful.id, "搜查"), {
    added: true, skillName: "搜查", skillValue: 55,
  });
  assert.equal((await service.markGrowthEvent("100", "200", "400", successful.id, "搜查", 55)).added, false);
  await assert.rejects(() => service.markGrowthEvent("100", "200", "400", failed.id, "潛行", 60), /不符合成長標記/u);
  assert.deepEqual(await service.getGrowthMarks("100", "200", "400"), [{ skillName: "搜查", skillValue: 55 }]);
  await service.clearGrowthMarks("100", "200", "400", ["搜查"]);
  assert.deepEqual(await service.getGrowthMarks("100", "200", "400"), []);
  assert.equal((await service.markGrowthEvent("100", "200", "400", successful.id)).added, false);
});

test("角卡來源的成長標記不能竄改已確認的技能名稱與技能值", async () => {
  const service = new TrpgService(new MemoryGuildDataStore());
  await service.startSession("100", "200", "300", ["400"]);
  await service.recordCocCheck("100", "200", {
    userId: "400", targetValue: 65, roll: 20, level: "困難成功", source: "sheet", skillName: "圖書館使用", growthEligible: true,
  });
  const event = (await service.getCocGrowthData("100", "200", "400")).events[0]!;
  await assert.rejects(() => service.markGrowthEvent("100", "200", "400", event.id, "搜查", 65), /不能改成其他技能/u);
  await assert.rejects(() => service.markGrowthEvent("100", "200", "400", event.id, "圖書館使用", 60), /不能改成 60/u);
  assert.deepEqual(await service.markGrowthEvent("100", "200", "400", event.id), {
    added: true, skillName: "圖書館使用", skillValue: 65,
  });
  assert.equal((await service.getCocGrowthData("100", "200", "400")).events[0]!.growthMarked, true);
});
