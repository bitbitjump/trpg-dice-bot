import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { CocHelpIndex, formatPublicHelpEntry, normalizeHelpTerm } from "../src/coc/help.ts";
import { weaponPresetsFromEntries, findWeaponPreset, presetSkill } from "../src/coc/weapon-presets.js";
import { SceneInteractions } from "../src/discord/scene-interactions.ts";
import { CocScenes } from "../src/coc/scenes.ts";
import { TrpgService } from "../src/trpg/service.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { startWebServer } from "../src/web-server.ts";

const headers = ["key", "aliases", "category", "kind", "public_text", "kp_quick_reference", "related", "source_basis", "source_locator", "notes", "occupation_points", "occupation_skills", "credit_rating", "weapon_id", "weapon_type", "weapon_skill", "weapon_base", "weapon_damage", "weapon_capacity", "weapon_fault", "weapon_range", "weapon_uses", "weapon_impale", "weapon_note"];
const cell = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
function csv(overrides: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = { key: "測試弓", aliases: "test bow", category: "武器/弓弩", kind: "detail", public_text: "來源中的可編輯武器。", kp_quick_reference: "私密提示", source_basis: "測試來源", source_locator: "測試表A1:X1", weapon_id: "bow", weapon_type: "missile", weapon_skill: "測試射擊", weapon_base: 67, weapon_damage: "2D6+半DB", weapon_capacity: 3, weapon_fault: 90, weapon_range: "40 碼", weapon_uses: "1/2", weapon_impale: "是", ...overrides };
  return headers.join(",") + "\n" + headers.map((name) => cell(row[name])).join(",");
}

test("正式 CoC CSV 的武器欄位與既有範本都有可查條目，沒有別名歧義或失效連結", async () => {
  const help = await CocHelpIndex.load();
  const weapons = weaponPresetsFromEntries(help.allEntries());
  assert.equal(weapons.length, 46);
  const oldIds = ["fist", "knuckles", "small-club", "large-club", "small-knife", "machete", "sword", "axe", "whip", "spear", "bow", "crossbow", "rock", "thrown-spear", "handgun", "rifle", "shotgun", "smg", "machine-gun", "blast", "arcane", "custom"];
  for (const id of oldIds) assert.ok(findWeaponPreset(weapons, id), id);
  assert.equal(findWeaponPreset(weapons, "medium-knife")?.damage, "1D4+2+DB");
  assert.equal(findWeaponPreset(weapons, "rifle")?.capacity, 10);
  assert.equal(findWeaponPreset(weapons, "bow")?.impale, undefined);
  const allTerms = new Map<string, Set<string>>();
  for (const entry of help.allEntries()) for (const term of [entry.key, ...entry.aliases]) {
    const keys = allTerms.get(normalizeHelpTerm(term)) ?? new Set();
    keys.add(entry.key); allTerms.set(normalizeHelpTerm(term), keys);
  }
  for (const entry of help.entriesUnder("武器")) {
    assert.ok(entry.publicText.length > 65, entry.key);
    assert.ok(entry.sourceLocator, entry.key);
    for (const term of [entry.key, ...entry.aliases]) assert.equal(allTerms.get(normalizeHelpTerm(term))?.size, 1, term);
    for (const related of entry.related) assert.notEqual(help.search(related).type, "missing", `${entry.key} → ${related}`);
    if (entry.weapon) {
      assert.equal(help.get(entry.weapon.name)?.key, entry.key);
      assert.match(formatPublicHelpEntry(entry), /武器類型/u);
      assert.ok(!formatPublicHelpEntry(entry).includes("範本 ID"));
    }
  }
});

test("CSV 欄位錯位、重複 ID、缺少武器欄與不合法數值會拒絕載入", () => {
  for (const bad of [{ weapon_base: "abc" }, { weapon_fault: 101 }, { weapon_capacity: 0 }, { weapon_damage: "2D6+燃燒" }, { weapon_impale: "也許" }, { weapon_type: "guess" }, { weapon_skill: "" }, { weapon_id: "" }]) {
    assert.throws(() => CocHelpIndex.fromCsv(csv(bad)), /武器/u);
  }
  assert.throws(() => CocHelpIndex.fromCsv(csv() + ",多一欄"), /欄位數/u);
  assert.throws(() => CocHelpIndex.fromCsv(csv().replace("weapon_fault", "weapon_fault_typo")), /weapon_fault/u);
  const a = CocHelpIndex.fromCsv(csv()).allEntries()[0]!;
  assert.throws(() => CocHelpIndex.fromEntries([a, { ...a, key: "另一弓" }]), /ID 重複/u);
});

test("只改 CSV 就更新公開詞條、網站與練習模組，KP 欄不會洩漏到模組", async (t) => {
  const original = CocHelpIndex.fromCsv(csv());
  const changed = CocHelpIndex.fromCsv(csv({ weapon_base: 72, weapon_damage: "3D6+半DB", weapon_capacity: 4, weapon_fault: 91 }));
  assert.equal(presetSkill(findWeaponPreset(weaponPresetsFromEntries(changed.allEntries()), "bow")), "測試射擊:72");
  assert.match(formatPublicHelpEntry(changed.get("測試弓")!), /3D6\+半DB/u);
  assert.doesNotMatch(formatPublicHelpEntry(changed.get("測試弓")!), /私密提示/u);
  assert.equal(original.get("測試弓")?.weapon?.base, 67);
  const server = startWebServer({ port: 0, applicationId: "test", displayName: "骰塔", getGatewayStatus: () => ({ gatewayReady: false }), ruleLibraries: [{ id: "coc", label: "CoC", index: changed, example: "測試弓" }] });
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const page = await fetch(`${base}/rules?system=coc&entry=${encodeURIComponent("測試弓")}`);
  const html = await page.text();
  assert.match(html, /3D6\+半DB/u); assert.match(html, /72%/u);
  const data = await fetch(`${base}/commands/coc/weapon-data.js`);
  assert.equal(data.status, 200); assert.equal(data.headers.get("cache-control"), "no-store");
  const moduleText = await data.text();
  assert.doesNotMatch(moduleText, /私密提示/u);
  const { WEAPON_PRESETS } = await import(`data:text/javascript;base64,${Buffer.from(moduleText).toString("base64")}`);
  assert.deepEqual(WEAPON_PRESETS, JSON.parse(JSON.stringify(weaponPresetsFromEntries(changed.allEntries()))));
  const practice = await fetch(`${base}/commands/coc/practice.js`);
  assert.match(await practice.text(), /from "\.\/weapon-data\.js"/u);
});

test("CSV 的武器預填和超過25項的分頁在同一個 Discord 私密面板更新", async () => {
  const trpg = new TrpgService(new MemoryGuildDataStore());
  await trpg.startSession("1", "2", "3", ["4"]);
  const scenes = new CocScenes(trpg);
  await scenes.open("1", "2", "3", "combat");
  await scenes.setCombatParticipation("1", "2", "4", true);
  const entry = CocHelpIndex.fromCsv(csv()).allEntries()[0]!;
  const many = CocHelpIndex.fromEntries(Array.from({ length: 30 }, (_, i) => ({ ...entry, key: `測試武器${i}`, aliases: [], weapon: { ...entry.weapon!, id: `weapon-${i}`, name: `測試武器${i}` } })));
  const controller = new SceneInteractions("fake", "bot", trpg, many);
  const session = (await trpg.getSession("1", "2"))!;
  const base = (controller as any).base("1", "2", session, "combat");
  const panel = (controller as any).personalPanel({ ...base, target: "4", owner: "4" }, session);
  const calls: any[] = [], originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) => { calls.push({ method: options?.method, url: String(_url), body: JSON.parse(String(options?.body ?? "{}")) }); return new Response("{}", { status: 200 }); };
  const interaction = { id: "weapon", token: "test", type: 3, guild_id: "1", channel_id: "2", member: { user: { id: "4" } }, message: { id: "personal", content: panel.content } };
  try {
    await controller.handle({ ...interaction, data: { custom_id: panel.components[0].components[1].custom_id } });
    const first = calls.at(-1)!.body;
    assert.equal(first.components[0].components[0].options.length, 25);
    const next = first.components.flatMap((r: any) => r.components).find((c: any) => c.label === "下一頁");
    assert.ok(next);
    await controller.handle({ ...interaction, data: { custom_id: next.custom_id } });
    const second = calls.at(-1)!.body.components[0].components[0];
    assert.equal(second.options.length, 5);
    assert.equal(second.options[0].value, "weapon-25");
    await controller.handle({ ...interaction, data: { custom_id: second.custom_id, values: ["weapon-29"] } });
    const modal = calls.at(-1)!.body.data;
    assert.equal(modal.components[1].component.value, "測試射擊:67");
    assert.equal(modal.components[2].component.value, "2D6+半DB");
    assert.equal(modal.components[4].component.value, "否/3/90");
    assert.equal(calls.filter((call) => call.method === "POST" && call.url.includes("/webhooks/")).length, 0);
  } finally { globalThis.fetch = originalFetch; }
});
