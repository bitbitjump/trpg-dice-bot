import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalManager } from "../src/approval-manager.ts";

test("管理登入只授權 OAuth 回傳的可管理 guild", () => {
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
  assert.throws(() => approvals.createTableActionToken(session, "200", "別人的表"), /沒有管理/u);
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
  assert.throws(() => approvals.verifyTableAction(second, action), /沒有管理/u);
});
