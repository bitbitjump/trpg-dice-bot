import assert from "node:assert/strict";
import test from "node:test";
import { CocHelpIndex } from "../src/coc/help.ts";
import { CHARACTER_STEP_LABELS, FeatureInteractions, characterComponents, formatCharacterCandidateValues, growthComponents, renderCharacterSheet, renderGrowthSheet, renderTraitFinal, renderTraitSheet, traitComponents, type GrowthSheet } from "../src/discord/feature-interactions.ts";
import { GaslightTraitIndex } from "../src/coc/gaslight-traits.ts";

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

test("CoC 成長面板保留十筆一頁、篩選與獨立操作按鈕", () => {
  const sheet: GrowthSheet = {
    id: "growth", userId: "user", guildId: "guild", scopeId: "scope", revision: 2,
    filter: "all", page: 1, items: [], done: false,
  };
  const events = Array.from({ length: 12 }, (_, index) => ({
    id: `event-${index}`,
    userId: "user",
    occurredAt: `2026-10-14T12:${String(index).padStart(2, "0")}:00.000Z`,
    targetValue: 50 + index,
    roll: index + 1,
    level: index === 0 ? "失敗" : "成功",
    source: "manual" as const,
    growthEligible: false,
    growthMarked: false,
  }));
  const components = growthComponents(sheet, events, []) as any[];
  assert.equal(components[0].components[0].options.length, 10);
  assert.deepEqual(components[1].components.map((button: any) => button.label), ["全部", "成功", "失敗"]);
  assert.deepEqual(components[2].components.map((button: any) => button.label), ["上一頁", "下一頁"]);
  assert.deepEqual(components[3].components.map((button: any) => button.label), ["手動新增", "標記選定紀錄", "開始成長", "取消"]);
  assert.match(renderGrowthSheet(sheet, events, [], true), /第 1\/2 頁/u);
  sheet.filter = "success";
  const panel = renderGrowthSheet(sheet, [
    { ...events[1]!, skillName: "偵查", level: "困難成功" },
    { ...events[2]!, attributeName: "力量" },
    { ...events[3]!, skillName: "聆聽", luckSpent: 2 },
    { ...events[4]!, skillName: "克蘇魯神話" },
    events[0]!,
  ], [], true);
  assert.match(panel, /本場成功技能紀錄.*\n偵查 51｜1D100=02｜困難成功/u);
  assert.doesNotMatch(panel, /力量|聆聽|克蘇魯神話|失敗/u);
});

test("沒有進行中團務仍可從成長面板手動新增技能", () => {
  const sheet: GrowthSheet = {
    id: "growth", userId: "user", guildId: "guild", scopeId: "scope", revision: 0,
    filter: "all", page: 1, items: [], done: false,
  };
  const output = renderGrowthSheet(sheet, [], [], false);
  assert.match(output, /目前沒有進行中的跑團紀錄/u);
  const components = growthComponents(sheet, [], []) as any[];
  assert.equal(components.at(-1).components[0].label, "手動新增");
});

test("CoC 車卡下拉選單下方提供獨立確定按鈕", () => {
  const candidate = { value: 8, breakdown: "8[3+3+2]" };
  const components = characterComponents({
    id: "sheet",
    userId: "user",
    display: "verbose",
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

test("CoC 車卡已有骰值時顯示重骰、標記與確定", () => {
  const candidate = { value: 8, breakdown: "8[3+3+2]" };
  const components = characterComponents({
    id: "sheet",
    userId: "user",
    display: "verbose",
    mode: "sequential",
    step: 1,
    revision: 1,
    records: [[[candidate]], [], []],
    chosen: [undefined, undefined, undefined],
    choosing: false,
    done: false,
  }) as any[];

  assert.deepEqual(components[0].components.map((button: any) => button.label), ["重骰", "☆ 標記", "確定"]);
});

test("CoC 車卡進行中精簡已採用步驟並分隔每次擲骰", () => {
  const output = renderCharacterSheet({
    id: "sheet",
    userId: "user",
    display: "verbose",
    mode: "sequential",
    step: 2,
    revision: 1,
    records: [[], [
      [
        { value: 10, breakdown: "10[1+3+6]" },
        { value: 11, breakdown: "11[1+4+6]" },
      ],
      [
        { value: 11, breakdown: "11[4+1+6]" },
        { value: 12, breakdown: "12[5+1+6]" },
      ],
    ], []],
    chosen: [[
      { value: 12, breakdown: "12[4+3+5]" },
      { value: 8, breakdown: "8[2+3+3]" },
      { value: 11, breakdown: "11[3+4+4]" },
    ], undefined, undefined],
    choosing: false,
    done: false,
  });

  assert.equal(output, [
    "第 1 步已採用：",
    "12|8|11",
    "本步共擲 2 次｜已標記 0/10 組",
    "",
    "**【第二步｜三圍｜4 × (2D6+6)】**",
    "第 2 次：",
    "1# 11[4+1+6]\\*5 = 55",
    "2# 12[5+1+6]\\*5 = 60",
  ].join("\n"));
});

test("CoC 車卡精簡 display 只同行顯示原始合計", () => {
  assert.deepEqual(formatCharacterCandidateValues([
    { value: 10, breakdown: "10[1+3+6]" },
    { value: 11, breakdown: "11[1+4+6]" },
  ], "compact"), ["10｜11"]);
});

test("CoC 車卡超過十次時採用選單只列已標記骰組", () => {
  const record = [{ value: 8, breakdown: "8[3+3+2]" }];
  const components = characterComponents({
    id: "sheet", userId: "user", display: "compact", mode: "sequential", step: 1, revision: 4,
    records: [Array.from({ length: 12 }, () => record), [], []],
    chosen: [undefined, undefined, undefined], choosing: true, pendingRecordIndex: 9,
    markedRecordIndexes: [[2, 9], [], []], done: false,
  }) as any[];
  assert.deepEqual(components[0].components[0].options.map((option: any) => option.value), ["2", "9"]);
});

test("煤氣燈特徵資料完整且面板區分查看與採用", async () => {
  const traits = await GaslightTraitIndex.load();
  assert.equal(traits.count(), 120);
  assert.equal(traits.get(1, 1).name, "任意");
  assert.equal(traits.get(1, 2).name, "高齡(D)");
  assert.match(traits.get(1, 18).description, /失去腳/u);

  const draw = { id: 1, d6: 1, d20: 2, trait: traits.get(1, 2) };
  const sheet = { id: "traits", userId: "user", revision: 0, draws: [draw], viewedDrawId: 1, acceptedDrawIds: [], done: false };
  assert.match(renderTraitSheet(sheet), /已抽取：1\/20｜已採用：0/u);
  assert.deepEqual((traitComponents(sheet) as any[])[1].components.map((button: any) => button.label), ["抽取特徵", "採用此特徵", "確定"]);
  sheet.acceptedDrawIds.push(1);
  assert.match(renderTraitFinal(sheet), /高齡\(D\)/u);
});

test("CoC 車卡最終精簡結果使用三步單行摘要", () => {
  const values = (...items: number[]) => items.map((value) => ({ value, breakdown: `${value}[骰值]` }));
  const output = renderCharacterSheet({
    id: "sheet",
    userId: "user",
    display: "compact",
    mode: "sequential",
    step: 3,
    revision: 1,
    records: [[], [], []],
    chosen: [
      values(8, 11, 15, 9, 15, 10, 12),
      values(9, 15, 9, 14),
      values(11, 7),
    ],
    choosing: false,
    done: true,
  });

  assert.equal(output, [
    "**【CoC 7版｜最終候選骰組】**",
    "",
    "**【第一步｜五圍｜7 × 3D6】**",
    "結果：8→40｜11→55｜15→75｜9→45｜15→75｜10→50｜12→60",
    "",
    "**【第二步｜三圍｜4 × (2D6+6)】**",
    "結果：9→45｜15→75｜9→45｜14→70",
    "",
    "**【第三步｜幸運｜2 × 3D6】**",
    "結果：11→55｜7→35",
    "",
    "請自行從三步候選值中依規格取 5／3／1 個填入角色卡；骰塔不替你分配屬性。",
  ].join("\n"));
});

test("CoC 車卡最終完整結果逐行顯示每顆骰值", () => {
  const output = renderCharacterSheet({
    id: "sheet",
    userId: "user",
    display: "verbose",
    mode: "once",
    step: 3,
    revision: 1,
    records: [[], [], []],
    chosen: [
      [{ value: 13, breakdown: "13[4+4+5]" }, { value: 8, breakdown: "8[4+3+1]" }],
      [{ value: 14, breakdown: "14[6+2+6]" }],
      [{ value: 7, breakdown: "7[2+2+3]" }],
    ],
    choosing: false,
    done: true,
  });

  assert.equal(output, [
    "**【CoC 7版｜最終候選骰組】**",
    "",
    "**【第一步｜五圍｜7 × 3D6】**",
    "1# 13[4+4+5]\\*5 = 65",
    "2# 8[4+3+1]\\*5 = 40",
    "",
    "**【第二步｜三圍｜4 × (2D6+6)】**",
    "1# 14[6+2+6]\\*5 = 70",
    "",
    "**【第三步｜幸運｜2 × 3D6】**",
    "1# 7[2+2+3]\\*5 = 35",
    "",
    "請自行從三步候選值中依規格取 5／3／1 個填入角色卡；骰塔不替你分配屬性。",
  ].join("\n"));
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
