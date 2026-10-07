import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseDiceTable } from "../src/tables/table-parser.ts";
import { DiceTableStore } from "../src/tables/table-store.ts";

test("骰表依 guild 隔離、拒絕未授權覆寫並可刪除", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "trpg-dice-test-"));
  context.after(async () => rm(directory, { recursive: true, force: true }));
  const store = new DiceTableStore(directory);
  const parsed = parseDiceTable("@dice 1d2\n#1 A\n#2 B", { commandName: "測試表" });

  const created = await store.save("guild-a", "user-a", parsed, false);
  assert.equal(created.replaced, false);
  assert.equal((await store.list("guild-a")).length, 1);
  assert.equal((await store.list("guild-b")).length, 0);
  await assert.rejects(() => store.save("guild-a", "user-b", parsed, false), /已存在/u);

  const replaced = await store.save("guild-a", "user-b", parsed, true);
  assert.equal(replaced.replaced, true);
  assert.equal("createdBy" in replaced.table, false);
  assert.equal("updatedBy" in replaced.table, false);
  assert.equal("sourceLine" in replaced.table.entries[0]!, false);

  const renamed = parseDiceTable("@dice 1d2\n#1 C\n#2 D", { commandName: "新名稱" });
  const updated = await store.update("guild-a", "user-c", "測試表", renamed);
  assert.equal(updated.id, created.table.id);
  assert.equal(updated.displayName, "新名稱");
  assert.equal(await store.get("guild-a", "測試表"), undefined);
  assert.equal((await store.get("guild-a", "新名稱"))?.entries[0]?.content, "C");

  const persisted = JSON.parse(await readFile(join(directory, "dice-tables.json"), "utf8"));
  assert.equal(persisted.tables.length, 1);
  assert.equal(await store.delete("guild-a", "新名稱"), true);
  assert.equal(await store.delete("guild-a", "新名稱"), false);
});
