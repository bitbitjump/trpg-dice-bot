import assert from "node:assert/strict";
import test from "node:test";
import { COMMANDS } from "../src/discord/commands.ts";
import { chineseInstruction, chineseInstructionHtml, fieldLabel, isCommandOverview } from "../src/discord/command-language.js";
import { ensureCommandsRegistered } from "../src/discord/rest.ts";
import { commandPractices } from "../src/web-command-practice.ts";

test("全系統保留指令名稱，每個欄位均有唯一合法的繁體中文顯示名稱", () => {
  const walk = (nodes: any[]) => {
    for (const node of nodes) {
      if (node.options) {
        const names = node.options.filter((n: any) => n.type > 2).map((n: any) => n.name_localizations?.["zh-TW"]);
        assert.equal(new Set(names).size, names.length, node.name);
        for (const name of names) assert.match(name, /^[\p{Script=Han}]{1,32}$/u);
        walk(node.options);
      }
      if (!node.type || node.type < 3) assert.equal(node.name_localizations, undefined);
    }
  };
  walk(COMMANDS);
  const check = COMMANDS.find((c) => c.name === "cc").options.find((c) => c.name === "check");
  assert.deepEqual(check.options.map((o) => o.name_localizations["zh-TW"]), ["檢定值", "備註", "技能名稱", "加減值", "獎懲骰"]);
  assert.equal(fieldLabel("level", "/dd spell"), "法術環級");
  for (const group of ["global", "cc", "dx", "dd"] as const) for (const practice of commandPractices(group)) {
    for (const option of practice.options) assert.ok(option.name_localizations?.["zh-TW"], practice.command);
  }
});

test("使用者範例翻譯欄位與選項，保留斜線指令及樣板變數", () => {
  assert.equal(chineseInstruction("/cc check target:60 skill:偵查 modifier:-20 bonus:1"), "/cc check 檢定值:60 技能名稱:偵查 加減值:-20 獎懲骰:1");
  assert.equal(chineseInstruction("/cc growth mode:marked"), "/cc growth 模式:處理已標記技能");
  assert.equal(chineseInstruction("/dd class term:法師"), "/dd class 詞條:法師");
  assert.equal(chineseInstruction("/dd spell level:3"), "/dd spell 法術環級:3");
  assert.equal(chineseInstruction("/dd help term:robot"), "/dd help 詞條:指令總覽");
  assert.equal(chineseInstruction("/cc trait action:roll"), "/cc trait 操作:立即抽一次");
  assert.equal(chineseInstruction(".roll close server"), ".roll close server");
  assert.equal(chineseInstruction("{name} 的 target 欄"), "{name} 的 檢定值 欄");
  assert.ok(isCommandOverview("指令總覽"));
  assert.ok(isCommandOverview("robot"));
  const html = '<label class="target">target</label><script>{"name":"value"}</script><code>/cc check modifier:-20</code>';
  assert.equal(chineseInstructionHtml(html), '<label class="target">檢定值</label><script>{"name":"value"}</script><code>/cc check 加減值:-20</code>');
});

test("註冊比對取得完整語系資料，最新中文欄位不會重複註冊", async (context) => {
  const requests: string[] = [];
  context.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push(String(url));
    assert.equal(init?.method, "GET");
    return Response.json(COMMANDS);
  });
  assert.equal(await ensureCommandsRegistered("fake", "app", COMMANDS), false);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /commands\?with_localizations=true$/u);
});
