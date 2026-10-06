import assert from "node:assert/strict";
import test from "node:test";
import { CocHelpIndex } from "../src/coc/help.ts";
import { CHARACTER_STEP_LABELS, FeatureInteractions, characterComponents, formatCharacterCandidateValues } from "../src/discord/feature-interactions.ts";

test("CoC 車卡候選值顯示完整乘法算式而非箭頭", () => {
  assert.deepEqual(formatCharacterCandidateValues([
    { value: 8, breakdown: "8[3+3+2]" },
    { value: 13, breakdown: "13[3+4+6]" },
  ]), [
    "1# 8[3+3+2]\\*5 = 40",
    "2# 13[3+4+6]\\*5 = 65",
  ]);
});

test("CoC 車卡三步標題標明五圍、三圍與幸運", () => {
  assert.deepEqual([...CHARACTER_STEP_LABELS], [
    "第一步｜五圍｜7 × 3D6",
    "第二步｜三圍｜4 × (2D6+6)",
    "第三步｜幸運｜2 × 3D6",
  ]);
});

test("CoC 車卡下拉選單下方提供獨立確定按鈕", () => {
  const candidate = { value: 8, breakdown: "8[3+3+2]" };
  const components = characterComponents({
    id: "sheet",
    userId: "user",
    mode: "sequential",
    step: 1,
    revision: 3,
    records: [[[candidate], [candidate]], [], []],
    chosen: [undefined, undefined, undefined],
    choosing: true,
    pendingRecordIndex: 1,
    done: false,
  }) as any[];

  assert.equal(components[0].components[0].options[1].default, true);
  assert.equal(components[1].components[0].type, 2);
  assert.equal(components[1].components[0].label, "確定");
  assert.match(components[1].components[0].custom_id, /:accept-selection:3$/u);
});

test("CoC 車卡已有骰值時先顯示重骰、再顯示確定", () => {
  const candidate = { value: 8, breakdown: "8[3+3+2]" };
  const components = characterComponents({
    id: "sheet",
    userId: "user",
    mode: "sequential",
    step: 1,
    revision: 1,
    records: [[[candidate]], [], []],
    chosen: [undefined, undefined, undefined],
    choosing: false,
    done: false,
  }) as any[];

  assert.deepEqual(components[0].components.map((button: any) => button.label), ["重骰", "確定"]);
});

test("公開規則按鈕以 interaction followup 立即公開並停用", async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; method: string; body?: any }> = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ url, method, body });
    if (url.endsWith("/interactions/interaction/interaction-token/callback")) {
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/webhooks/application/interaction-token") && method === "POST") {
      return Response.json({ id: "public-message" });
    }
    if (url.endsWith("/webhooks/application/interaction-token/messages/@original") && method === "PATCH") {
      return Response.json({ id: "private-message" });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  try {
    const csv = [
      "key,aliases,category,kind,public_text,kp_quick_reference,related,source_basis",
      "攀爬,,技能,rule,公開規則內容,,,規則書",
    ].join("\n");
    const help = CocHelpIndex.fromCsv(csv);
    const features = new FeatureInteractions("bot-token", "application", {} as any, help);
    const entry = help.get("攀爬")!;
    const components = features.helpComponents(entry, "user", "channel", false) as any[];
    const customId = components[0].components[0].custom_id;

    const handled = await features.handle({
      id: "interaction",
      token: "interaction-token",
      type: 3,
      channel_id: "channel",
      member: { user: { id: "user" } },
      data: { custom_id: customId },
      message: { id: "private-message", content: "私人規則內容" },
    });

    assert.equal(handled, true);
    const followup = requests.find((request) => request.url.endsWith("/webhooks/application/interaction-token") && request.method === "POST");
    assert.match(followup?.body.content ?? "", /公開規則內容/u);
    assert.equal(requests.some((request) => request.url.includes("/channels/channel/messages")), false);
    const update = requests.find((request) => request.url.endsWith("/messages/@original"));
    assert.equal(update?.body.components[0].components[0].label, "已公開");
    assert.equal(update?.body.components[0].components[0].disabled, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
