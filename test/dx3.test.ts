import assert from "node:assert/strict";
import test from "node:test";
import { dx3Request, formatDx3Result, parseDx3Expression, runDx3Check } from "../src/dx3/checks.ts";
import { Dx3Interactions } from "../src/dx3/interactions.ts";
import type { FeatureInteraction } from "../src/discord/feature-interactions.ts";
import { SequenceRandomSource } from "../src/rng.ts";

test("DX3 接受兩種常見骰式並讓個別欄位覆蓋", () => {
  const expected = { dice: 10, critical: 8, modifier: 5, target: 20 };
  assert.deepEqual(parseDx3Expression("10DX+5@8>=20"), expected);
  assert.deepEqual(parseDx3Expression("10dx8+5>=20"), expected);
  assert.deepEqual(dx3Request({ ...parseDx3Expression("10DX+5@8>=20"), dice: 12 }), { ...expected, dice: 12 });
  assert.throws(() => parseDx3Expression("DX badly"), /格式錯誤/u);
  assert.throws(() => dx3Request({ dice: 0 }), /骰數/u);
  assert.throws(() => dx3Request({ critical: 1 }), /Critical/u);
});

test("DX3 列出每顆骰、每輪 Critical 與完整正負修正算式", () => {
  const result = runDx3Check(
    { dice: 4, critical: 8, modifier: 3, target: 39 },
    new SequenceRandomSource([2, 8, 9, 10, 4, 7, 8, 10, 6]),
  );
  assert.deepEqual(result.rounds, [
    { values: [2, 8, 9, 10], criticals: 3, value: 10 },
    { values: [4, 7, 8], criticals: 1, value: 10 },
    { values: [10], criticals: 1, value: 10 },
    { values: [6], criticals: 0, value: 6 },
  ]);
  assert.equal(result.achieved, 39);
  assert.equal(result.success, true);
  const text = formatDx3Result(result, "攻擊");
  assert.match(text, /第 1 輪：2、8、9、10 → 10｜Critical × 3/u);
  assert.match(text, /第 4 輪：6 → 6/u);
  assert.match(text, /達成值：10 \+ 10 \+ 10 \+ 6 \+ 3 = 39/u);
  assert.match(text, /目標值：39｜\*\*成功\*\*/u);

  const penalty = runDx3Check({ dice: 1, critical: 10, modifier: -4 }, new SequenceRandomSource([7]));
  assert.match(formatDx3Result(penalty), /達成值：7 − 4 = 3/u);
});

test("DX3 第一輪全 1 時固定 Fumble 0 並忽略正修正", () => {
  const result = runDx3Check(
    { dice: 3, critical: 8, modifier: 99, target: 1 },
    new SequenceRandomSource([1, 1, 1]),
  );
  assert.equal(result.fumble, true);
  assert.equal(result.achieved, 0);
  assert.equal(result.success, false);
  assert.match(formatDx3Result(result), /Fumble（自動失敗；不套用修正）/u);
});

test("DX3 調整 Modal 預填現值，送出與擲骰都更新同一面板", async () => {
  const calls: Array<{ url: string; method: string; body: any }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({
      url: String(input),
      method: init.method ?? "GET",
      body: typeof init.body === "string" ? JSON.parse(init.body) : init.body,
    });
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const controller = new Dx3Interactions("bot-token", "app", undefined, new SequenceRandomSource([8, 4, 7]));
    const base = { guild_id: "guild", channel_id: "channel", member: { user: { id: "user" } } };
    await controller.open(interaction("open", 2, base), { dice: 2, critical: 8, modifier: 5, target: 20 }, "攻擊");
    const opened = calls.at(-1)!.body;
    assert.equal(opened.type, 4);
    assert.match(opened.data.content, /2DX\+5@8>=20/u);
    const editId = componentId(opened.data.components, "調整數值");

    await controller.handle(interaction("edit", 3, { ...base, data: { custom_id: editId } }));
    const modal = calls.at(-1)!.body;
    assert.equal(modal.type, 9);
    assert.deepEqual(modal.data.components.map((row: any) => row.components[0].value), ["2", "8", "5", "20", "攻擊"]);

    await controller.handle(interaction("submit", 5, {
      ...base,
      data: {
        custom_id: modal.data.custom_id,
        components: modalValues({ dice: "2", critical: "8", modifier: "-1", target: "12", note: "閃避" }),
      },
    }));
    assert.equal(calls.at(-2)!.body.type, 6);
    const adjusted = calls.at(-1)!;
    assert.equal(adjusted.method, "PATCH");
    assert.match(adjusted.url, /\/webhooks\/app\/token-submit\/messages\/@original$/u);
    assert.match(adjusted.body.content, /2DX-1@8>=12/u);
    const rollId = componentId(adjusted.body.components, "擲骰");

    await controller.handle(interaction("roll", 3, { ...base, data: { custom_id: rollId } }));
    assert.equal(calls.at(-2)!.body.type, 6);
    const rolled = calls.at(-1)!;
    assert.equal(rolled.method, "PATCH");
    assert.match(rolled.url, /\/webhooks\/app\/token-roll\/messages\/@original$/u);
    assert.match(rolled.body.content, /第 1 輪：4、8 → 10｜Critical × 1/u);
    assert.match(rolled.body.content, /第 2 輪：7 → 7/u);
    assert.match(rolled.body.content, /達成值：10 \+ 7 − 1 = 16/u);
    assert.match(rolled.body.content, /目標值：12｜\*\*成功\*\*/u);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function interaction(id: string, type: number, extra: Partial<FeatureInteraction>): FeatureInteraction {
  return { id, token: `token-${id}`, type, ...extra };
}

function componentId(rows: any[], label: string): string {
  for (const row of rows) for (const component of row.components ?? []) if (component.label === label) return component.custom_id;
  throw new Error(`找不到按鈕 ${label}`);
}

function modalValues(values: Record<string, string>): any[] {
  return Object.entries(values).map(([custom_id, value]) => ({ type: 1, components: [{ type: 4, custom_id, value }] }));
}
