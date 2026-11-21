import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import test from "node:test";
import { CocHelpIndex, formatPublicHelpEntry, normalizeHelpTerm } from "../src/coc/help.ts";
import { composePulpHelp, loadPulpHelp } from "../src/coc/pulp-help.ts";
import { weaponPresetsFromEntries } from "../src/coc/weapon-presets.js";
import { startWebServer } from "../src/web-server.ts";

test("Pulp 共用完整武器分類，保留擴充規則，不複製武器資料或混入 CoC 神話與傷勢", async () => {
  const coc = await CocHelpIndex.load();
  const pulp = await loadPulpHelp(coc);
  const local = await CocHelpIndex.load(new URL("../data/PULP_規則詞條.csv", import.meta.url));
  assert.equal(local.entriesUnder("武器").some((entry) => entry.weapon), false);
  assert.deepEqual(weaponPresetsFromEntries(pulp.allEntries()), weaponPresetsFromEntries(coc.allEntries()));
  for (const query of ["小型刀具", "中型刀具", "handgun", "武器故障", "Pulp武器", "英雄傷勢", "快速攻擊"]) {
    // Handgun is a category alias in the base, not a new copied Pulp weapon.
    const term = query === "handgun" ? "手槍" : query;
    assert.equal(pulp.search(term).type, "entry", term);
  }
  assert.equal(pulp.search("武器故障").type === "entry" && (pulp.search("武器故障") as any).entry.key, "武器故障");
  assert.equal(pulp.search("避免武器故障").type === "entry" && (pulp.search("避免武器故障") as any).entry.key, "避免故障或近戰大失敗");
  assert.equal(pulp.get("食屍鬼"), undefined);
  assert.equal(pulp.get("重傷"), undefined);
  assert.match(pulp.get("英雄傷勢")!.publicText, /英雄不記重傷/u);
  const terms = new Map<string, Set<string>>();
  for (const entry of pulp.allEntries()) for (const term of [entry.key, ...entry.aliases]) {
    const keys = terms.get(normalizeHelpTerm(term)) ?? new Set(); keys.add(entry.key); terms.set(normalizeHelpTerm(term), keys);
  }
  assert.deepEqual([...terms].filter(([, keys]) => keys.size > 1), []);
  for (const entry of pulp.allEntries()) for (const related of entry.related) {
    const result = pulp.search(related), fallback = coc.search(related);
    assert.ok(result.type === "entry" || result.type === "category" || fallback.type === "entry" || fallback.type === "category", `${entry.key} → ${related}`);
  }
});

test("只改 CoC CSV 武器欄位，Pulp 查詢與武器預設也一起改", async () => {
  const text = await readFile(new URL("../data/COC_規則詞條.csv", import.meta.url), "utf8");
  const pulpOnly = await CocHelpIndex.load(new URL("../data/PULP_規則詞條.csv", import.meta.url));
  const changed = CocHelpIndex.fromCsv(text.replace("1D4+2+DB", "2D4+DB"));
  assert.equal(changed.get("中型刀具")!.weapon?.damage, "2D4+DB");
  const pulp = composePulpHelp(changed, pulpOnly);
  assert.equal(pulp.get("中型刀具")!.weapon?.damage, "2D4+DB");
  assert.match(formatPublicHelpEntry(pulp.get("中型刀具")!), /2D4\+DB/u);
  assert.equal(weaponPresetsFromEntries(pulp.allEntries()).find((weapon) => weapon.id === "medium-knife")?.damage, "2D4+DB");
  assert.ok(pulp.get("中型刀具")!.related.includes("Pulp武器與戰鬥"));
  assert.ok(!changed.get("中型刀具")!.related.includes("Pulp武器與戰鬥"));
});

test("Pulp 網頁可查武器數值，Pulp 差異留在原分頁，基礎規則連結標明 CoC", async (t) => {
  const coc = await CocHelpIndex.load(), pulp = await loadPulpHelp(coc);
  const server = startWebServer({ port: 0, applicationId: "test", displayName: "骰塔", getGatewayStatus: () => ({ gatewayReady: false }), ruleLibraries: [
    { id: "coc", label: "CoC 7 版", index: coc, example: "武器" },
    { id: "pulp", label: "Pulp Cthulhu", index: pulp, example: "武器", relatedSystems: ["coc"] },
  ] });
  t.after(() => server.close()); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const category = await (await fetch(`${base}/rules?system=pulp&category=${encodeURIComponent("武器")}`)).text();
  assert.match(category, /Pulp武器與戰鬥/u); assert.match(category, /近戰武器/u);
  const knife = await (await fetch(`${base}/rules?system=pulp&entry=${encodeURIComponent("中型刀具")}`)).text();
  assert.match(knife, /1D4\+2\+DB/u);
  assert.match(knife, /href="\/rules\?system=pulp&amp;q=[^"]+">Pulp武器與戰鬥<\/a>/u);
  const melee = await (await fetch(`${base}/rules?system=pulp&entry=${encodeURIComponent("近戰武器")}`)).text();
  assert.match(melee, /href="\/rules\?q=[^"]+">近戰（CoC 7 版）<\/a>/u);
  const failure = await (await fetch(`${base}/rules?system=pulp&q=${encodeURIComponent("避免武器故障")}`)).text();
  assert.match(failure, /<h2>避免故障或近戰大失敗<\/h2>/u);
});
