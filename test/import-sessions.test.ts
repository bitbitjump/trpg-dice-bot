import assert from "node:assert/strict";
import test from "node:test";
import { ImportSessionStore } from "../src/tables/import-sessions.ts";

test("匯入 session 依 guild、頻道與使用者隔離", () => {
  const sessions = new ImportSessionStore(10_000);
  sessions.create({ guildId: "g1", channelId: "c1", userId: "u1", name: "表", replace: false });
  assert.equal(sessions.get("g1", "c1", "u1")?.name, "表");
  assert.equal(sessions.get("g1", "c2", "u1"), undefined);
  assert.equal(sessions.get("g1", "c1", "u2"), undefined);
  assert.equal(sessions.cancel("g1", "c1", "u1"), true);
  assert.equal(sessions.get("g1", "c1", "u1"), undefined);
});

test("新 session 會取代相同識別鍵的舊 session", () => {
  const sessions = new ImportSessionStore(10_000);
  sessions.create({ guildId: "g", channelId: "c", userId: "u", name: "舊", replace: false });
  sessions.create({ guildId: "g", channelId: "c", userId: "u", name: "新", replace: true });
  assert.deepEqual(
    { name: sessions.get("g", "c", "u")?.name, replace: sessions.get("g", "c", "u")?.replace },
    { name: "新", replace: true },
  );
});
