import assert from "node:assert/strict";
import test from "node:test";
import { TableValidationError } from "../src/errors.ts";
import { parseDiceTable } from "../src/tables/table-parser.ts";

test("解析單值與範圍骰表", () => {
  const table = parseDiceTable(`
@name 狂野法表
@dice 1d10
#1 效果 A
#2-5 效果 B
#6-10 效果 C
`);
  assert.equal(table.displayName, "狂野法表");
  assert.equal(table.minResult, 1);
  assert.equal(table.maxResult, 10);
  assert.equal(table.entries.length, 3);
});

test("指令名稱優先於 @name", () => {
  const table = parseDiceTable("@name 舊名\n@dice 1d2\n#1 A\n#2 B", { commandName: "新名" });
  assert.equal(table.displayName, "新名");
});

test("拒絕範圍重疊並報告行號", () => {
  assert.throws(
    () => parseDiceTable("@name X\n@dice 1d6\n#1-4 A\n#4-6 B"),
    (error) => error instanceof TableValidationError && error.line === 4,
  );
});

test("拒絕範圍缺口", () => {
  assert.throws(
    () => parseDiceTable("@name X\n@dice 1d6\n#1-2 A\n#4-6 B"),
    /缺少結果 3-3/u,
  );
});
