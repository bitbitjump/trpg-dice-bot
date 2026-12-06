import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { request } from "node:http";
import { runInNewContext } from "node:vm";
import { startWebServer } from "../src/web-server.ts";
import { COMMANDS } from "../src/discord/commands.ts";
import type { ApprovalManager } from "../src/approval-manager.ts";
import type { TableStore } from "../src/tables/table-store.ts";
import { CocHelpIndex } from "../src/coc/help.ts";
import { loadDndHelp } from "../src/dnd/help.ts";

test("喚醒頁與 healthz 反映 Gateway 狀態", async (context) => {
  let wakeRequests = 0;
  const server = startWebServer({
    port: 0,
    applicationId: "123456789",
    displayName: "測試機器人",
    getGatewayStatus: () => ({ gatewayReady: true, user: "Dice#0001" }),
    wakeGateway: () => { wakeRequests += 1; },
  });
  context.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /測試機器人｜TRPG Discord 機器人/u);
  assert.match(html, /client_id=123456789/u);
  assert.match(html, /home-actions\{display:grid;grid-template-columns:1fr/u);
  assert.match(html, /隨機指令介紹/u);
  assert.match(html, /dice-tower-command-tip/u);
  assert.match(html, /commandTips\.length-1/u);
  assert.match(html, />查看完整指令說明<\/a>/u);
  assert.doesNotMatch(html, /查看完整指令說明 →/u);
  assert.match(html, /@media\(max-width:40rem\)\{main\{transform:translateY\(-3vh\)\}\}/u);

  function navigate(method: "GET" | "HEAD", purpose?: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const headers = { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document", ...(purpose ? { "Sec-Purpose": purpose } : {}) };
      request(`${baseUrl}/`, { method, headers }, (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => { body += chunk; });
        response.on("end", () => resolve(body));
        response.on("error", reject);
      }).on("error", reject).end();
    });
  }
  await navigate("HEAD");
  await navigate("GET", "prefetch");
  assert.equal(wakeRequests, 0);
  assert.ok((await navigate("GET")).includes("wake(false)"));
  assert.equal(wakeRequests, 1);

  const calls: Array<[string, string]> = [];
  const state = { textContent: "", className: "" };
  let nextPolls = 0;
  const script = html.match(/<script>([\s\S]+)<\/script>/u)![1]!;
  runInNewContext(script, {
    document: { querySelector: (selector: string) => selector === "#state" ? state : { addEventListener() {} } },
    get sessionStorage() { throw new Error("In-app browser blocks storage"); },
    fetch: async (input: string, options: { method?: string }) => {
      calls.push([input, options.method ?? "GET"]);
      return { json: async () => ({ gateway_ready: true, user: "Dice#0001" }) };
    },
    AbortSignal,
    setTimeout: () => { nextPolls++; },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [["/api/wake", "POST"], ["/healthz", "GET"]]);
  assert.equal(state.className, "ready");
  assert.equal(state.textContent, "機器人已上線：Dice#0001");
  assert.equal(nextPolls, 0);

  // The page may have been served by the old process just before a deploy cutover.
  const states = [
    { ok: true, gateway_ready: false, revision: "old", uptime_seconds: 40 },
    { ok: true, gateway_ready: false, revision: "new", uptime_seconds: 1 },
    { ok: true, gateway_ready: true, revision: "new", uptime_seconds: 2, user: "Dice#0001" },
  ];
  const scheduled: Array<() => Promise<void>> = [];
  let wakePosts = 0;
  const restartedState = { textContent: "", className: "" };
  runInNewContext(script, {
    document: { querySelector: (selector: string) => selector === "#state" ? restartedState : { addEventListener() {} } },
    get sessionStorage() { throw new Error("Storage blocked"); },
    fetch: async (input: string) => input === "/api/wake"
      ? (wakePosts++, { status: 202 }) : { json: async () => states.shift() },
    AbortSignal, setTimeout: (callback: () => Promise<void>) => { scheduled.push(callback); },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(wakePosts, 1);
  await scheduled.shift()!();
  assert.equal(wakePosts, 2, "新進程不應只等待舊進程的喚醒請求");
  await scheduled.shift()!();
  assert.equal(restartedState.className, "ready");
  assert.equal(wakePosts, 2);

  const wake = await fetch(`${baseUrl}/api/wake`, { method: "POST" });
  assert.equal(wake.status, 202);
  assert.equal(wakeRequests, 2);

  const health = await fetch(`${baseUrl}/healthz`);
  assert.equal(health.status, 200);
  const healthBody = await health.json() as { gateway_ready: boolean; user: string };
  assert.equal(healthBody.gateway_ready, true);
  assert.equal(healthBody.user, "Dice#0001");
});

test("公開網站提供指令頁，伺服器成員可從網頁新增及修改骰表", async (context) => {
  const table = {
    id: "table-1",
    guildId: "100",
    displayName: "原骰表",
    normalizedName: "原骰表",
    diceExpression: "1d2",
    minResult: 1,
    maxResult: 2,
    entries: [{ start: 1, end: 1, content: "A" }, { start: 2, end: 2, content: "B" }],
  };
  const saved: string[] = [];
  const updated: Array<{ original: string; name: string }> = [];
  const approvals = {
    readManagementSession: () => ({ userId: "42", userName: "friend", guilds: [{ id: "100", name: "測試伺服器" }] }),
    isGuildApproved: async () => true,
    createTableSaveToken: (_session: unknown, _guildId: string, originalName?: string) => originalName ? "edit-token" : "new-token",
    verifyTableSave: (_session: unknown, token: string) => ({ guildId: "100", originalName: token === "edit-token" ? "原骰表" : undefined }),
    createTableActionToken: () => "delete-token",
  } as unknown as ApprovalManager;
  const tables = {
    list: async () => [table],
    get: async (_guildId: string, name: string) => name === "原骰表" ? table : undefined,
    save: async (_guildId: string, _userId: string, parsed: { displayName: string }) => {
      saved.push(parsed.displayName);
      return { table, replaced: false };
    },
    update: async (_guildId: string, _userId: string, original: string, parsed: { displayName: string }) => {
      updated.push({ original, name: parsed.displayName });
      return table;
    },
  } as unknown as TableStore;
  const server = startWebServer({
    port: 0,
    applicationId: "123456789",
    displayName: "骰塔",
    getGatewayStatus: () => ({ gatewayReady: false }),
    approvals,
    tables,
  });
  context.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const headers = { Cookie: "manage_session=signed-session" };

  const commands = await fetch(`${baseUrl}/commands`);
  assert.equal(commands.status, 200);
  const commandsHtml = await commands.text();
  assert.match(commandsHtml, /\/cc create/u);
  assert.match(commandsHtml, /<a href="\/">喚醒機器人<\/a>/u);
  assert.match(commandsHtml, /class="accordion-toggle"[^>]+>基本功能/u);
  assert.match(commandsHtml, /class="accordion-toggle"[^>]+>跨系統團務/u);
  assert.match(commandsHtml, /class="accordion-toggle"[^>]+>Call of Cthulhu 7版/u);
  assert.match(commandsHtml, /class="accordion-toggle"[^>]+>Double Cross 3rd/u);
  assert.match(commandsHtml, /\/dx check/u);
  assert.match(commandsHtml, /\/dx combat/u);
  assert.match(commandsHtml, /href="\/rules\?system=dx3">DX3 規則詞條<\/a>/u);
  assert.match(commandsHtml, /href="\/commands\/dx3">DX3 判定指南與練習<\/a>/u);
  assert.match(commandsHtml, /class="accordion-toggle"[^>]+>Dungeons &amp; Dragons 5e/u);
  assert.match(commandsHtml, /\/dd damage/u);
  assert.match(commandsHtml, /\/dd login/u);
  assert.match(commandsHtml, /\/dd spell/u);
  assert.match(commandsHtml, /\/dd choose/u);
  assert.match(commandsHtml, /href="\/commands\/dnd">D&D 5e 指南與練習<\/a>/u);
  assert.match(commandsHtml, /transition:grid-template-rows \.32s ease/u);
  assert.doesNotMatch(commandsHtml, /⌄/u);
  assert.doesNotMatch(commandsHtml, /command-category/u);
  assert.match(commandsHtml, /href="\/commands\/coc">CoC 7 版帶團指南/u);
  assert.match(commandsHtml, /href="\/commands">指令說明<\/a><a href="\/rules">詞條查詢<\/a>/u);

  const guide = await fetch(`${baseUrl}/commands/coc`);
  assert.equal(guide.status, 200);
  const guideHtml = await guide.text();
  assert.match(guideHtml, /今晚在 Discord 跑一場 CoC/u);
  assert.match(guideHtml, /第一次用骰塔，只學一個指令就能跑/u);
  assert.match(guideHtml, /HP 從 10\/12 改成 7\/12/u);
  for (const topic of ["start", "hp", "checks", "growth", "combat"]) {
    assert.ok(guideHtml.includes(`aria-expanded="false" aria-controls="${topic}"`));
    assert.ok(guideHtml.includes(`id="${topic}" inert`));
  }
  assert.match(guideHtml, /\/cc check 檢定值:60/u);
  assert.match(guideHtml, /\/cc growth 模式:處理已標記技能/u);
  assert.match(guideHtml, /\/cc combat 操作:下一回合/u);
  assert.match(guideHtml, /查看自己的詳細狀態.*初始化未知資源/u);
  assert.match(guideHtml, /\/cc hp 操作:傷害 數值:3/u);
  assert.match(guideHtml, /name="hp" value="10\/12"/u);
  assert.match(guideHtml, /href="#practice"[^>]*>練習<\/a>/u);
  assert.match(guideHtml, /href="#explain">講解<\/a>/u);
  assert.match(guideHtml, /<select data-perspective>[\s\S]+>雙視角<[\s\S]+>玩家<[\s\S]+>KP</u);
  assert.match(guideHtml, /\/cc combat 使用規則:Pulp（英雄規則）/u);
  assert.match(guideHtml, /戰鬥準備、攻防與增援/u);
  assert.match(guideHtml, /name="command" placeholder="例：\/cc status 或 cc 偵查 -50"/u);
  assert.match(guideHtml, /自動理智與手填確認/u);
  assert.match(guideHtml, /src="\/commands\/coc\/practice\.js"/u);
  assert.match(guide.headers.get("Content-Security-Policy") ?? "", /connect-src 'none'/u);
  for (const asset of ["practice.js", "check-rules.js", "weapon-presets.js"]) {
    const script = await fetch(`${baseUrl}/commands/coc/${asset}`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get("Content-Type") ?? "", /text\/javascript/u);
  }

  const dx3Guide = await fetch(`${baseUrl}/commands/dx3`);
  assert.equal(dx3Guide.status, 200);
  assert.match(dx3Guide.headers.get("Content-Security-Policy") ?? "", /connect-src 'none'/u);
  const dx3Html = await dx3Guide.text();
  assert.match(dx3Html, /data-command-suggestion>\/dx check<\/button>/u);
  assert.match(dx3Html, /href="#explain">講解<\/a>/u);
  assert.match(dx3Html, /10 \+ 7 \+ 3 = 20/u);
  assert.match(dx3Html, /src="\/commands\/dx3\/practice\.js"/u);
  for (const asset of ["practice.js", "check-rules.js"]) {
    const script = await fetch(`${baseUrl}/commands/dx3/${asset}`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get("Content-Type") ?? "", /text\/javascript/u);
  }

  const dndGuide = await fetch(`${baseUrl}/commands/dnd`);
  assert.equal(dndGuide.status, 200);
  assert.match(dndGuide.headers.get("Content-Security-Policy") ?? "", /connect-src 'none'/u);
  const dndHtml = await dndGuide.text();
  assert.match(dndHtml, /data-command-suggestion>\/dd check<\/button>/u);
  assert.match(dndHtml, /name="proficiency"/u);
  assert.match(dndHtml, /href="#explain">講解<\/a>/u);
  assert.match(dndHtml, /src="\/commands\/dnd\/practice\.js"/u);
  assert.match(dndHtml, /\/dd login/u);
  assert.match(dndHtml, /\/dd growth/u);
  assert.match(dndHtml, /本級新能力|這一級新取得/u);
  assert.match(dndHtml, /\/dd build/u);
  assert.match(dndHtml, /\/dd feat/u);
  assert.match(dndHtml, /\/dd choose/u);
  for (const asset of ["practice.js", "check-rules.js"]) {
    const script = await fetch(`${baseUrl}/commands/dnd/${asset}`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get("Content-Type") ?? "", /text\/javascript/u);
  }

  const globalPractice = await fetch(`${baseUrl}/commands/global`);
  assert.equal(globalPractice.status, 200);
  function commandNames(commands: readonly any[], prefix = ""): string[] {
    return commands.flatMap(({ name, options = [] }) => {
      const path = prefix ? prefix + " " + name : "/" + name;
      return options.some((option: any) => [1, 2].includes(option.type)) ? commandNames(options, path) : [path];
    });
  }
  const guidePages = [await globalPractice.text(), guideHtml, dx3Html, dndHtml];
  const stories = guidePages.map((html) => {
    assert.match(html, /data-exercise="scenario" aria-pressed="true"/u);
    assert.match(html, /<div id="exercise-commands" hidden>/u);
    const embedded = html.match(/<script type="application\/json" data-scenario-data>(.*?)<\/script>/u);
    assert.ok(embedded);
    const { catalog, stories } = JSON.parse(embedded[1]);
    assert.ok(stories.length >= 3);
    for (const { native, stages } of stories) {
      if (native) continue;
      assert.ok(stages.length >= 2);
      for (const stage of stages) assert.ok(catalog.some((entry: any) => entry.command === stage.command), stage.command);
    }
    return stories;
  });
  assert.ok(stories[1].some((entry: any) => entry.id === "buff" && entry.native));
  assert.ok(stories[1].some((entry: any) => entry.id === "buff-travel" && entry.native));
  assert.ok(stories[1].some((entry: any) => entry.id === "buff-standalone" && entry.native));
  assert.ok(stories[2].some((entry: any) => entry.id === "dx-combat"));
  assert.ok(stories[3].some((entry: any) => entry.id === "dd-encounter"));
  const exercises = guidePages.flatMap((html) => {
    const embedded = html.match(/<script type="application\/json" data-practice-data>(.*?)<\/script>/u);
    assert.ok(embedded);
    assert.match(html, /class="practice-room command-practice"/u);
    assert.match(html, /data-command-options hidden disabled/u);
    assert.match(html, /aria-label="模擬聊天室"/u);
    return JSON.parse(embedded[1]);
  });
  assert.deepEqual(exercises.map((exercise: any) => exercise.command).sort(), commandNames(COMMANDS).sort());
  for (const exercise of exercises) {
    assert.ok(exercise.prompt?.length && exercise.reply?.length);
    for (const option of exercise.options.filter((option: any) => option.required)) {
      assert.ok(exercise.sample[option.name], exercise.command + " 缺少 " + option.name + " 練習值");
    }
  }
  const sharedPractice = await fetch(`${baseUrl}/commands/practice-ui.js`);
  assert.equal(sharedPractice.status, 200);
  assert.match(await sharedPractice.text(), /bindPracticeCommand/u);
  const practiceJs = await fetch(`${baseUrl}/commands/command-practice.js`);
  assert.equal(practiceJs.status, 200);
  assert.match(await practiceJs.text(), /rollCocPercentile/u);

  const guild = await fetch(`${baseUrl}/manage/guild?guild=100`, { headers });
  const guildHtml = await guild.text();
  assert.match(guildHtml, /新增骰表/u);
  assert.match(guildHtml, /編輯骰表/u);

  const createPage = await fetch(`${baseUrl}/manage/table/edit?guild=100`, { headers });
  assert.match(await createPage.text(), /name="source"/u);
  const created = await fetch(`${baseUrl}/manage/table/save`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ action_token: "new-token", name: "新骰表", source: "@dice 1d2\n#1 A\n#2 B" }),
    redirect: "manual",
  });
  assert.equal(created.status, 303);
  assert.deepEqual(saved, ["新骰表"]);

  const editPage = await fetch(`${baseUrl}/manage/table/edit?guild=100&name=${encodeURIComponent("原骰表")}`, { headers });
  assert.match(await editPage.text(), /@dice 1d2/u);
  const edited = await fetch(`${baseUrl}/manage/table/save`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ action_token: "edit-token", name: "改名骰表", source: "@dice 1d2\n#1 C\n#2 D" }),
    redirect: "manual",
  });
  assert.equal(edited.status, 303);
  assert.deepEqual(updated, [{ original: "原骰表", name: "改名骰表" }]);
});

test("網頁用同一份 CoC 索引搜尋及瀏覽，KP 參考可展開且保留內部欄位", async (context) => {
  const cocHelp = CocHelpIndex.fromCsv([
    "key,aliases,category,kind,public_text,kp_quick_reference,related,source_basis,source_locator,notes",
    '食屍鬼,Ghoul,克蘇魯神話/怪物,detail,<script>公開文字</script>,"【數值】\nSTR 80；HP 13；DB 1D4\n\n【SAN】\n<em>0/1D6</em>",,internal source,internal locator,SECRET_NOTES',
    '技能,skill,技能,skill,技能說明,"【村規】熟練度\n\n- 01–30 入門\n- 31–50 略懂",,source,,',
    "神祇與存在,神祇,克蘇魯神話,topic,神祇分類說明,SECRET_CATEGORY,,source,,",
    "外神,Outer Gods,克蘇魯神話/神祇與存在,topic,外神分類說明,,,source,,",
    "阿撒托斯,Azathoth,克蘇魯神話/神祇與存在/外神,detail,外神詞條,SECRET_STATS,,source,,",
    '角色創建,車卡,角色創建,topic,"建角導讀\n\n1. 輸入 /cc create\n2. 分配候選骰值",SECRET_CREATION,年齡調整,source,,',
    "年齡調整,年齡,角色創建/屬性與年齡,detail,創角時選一列,,角色創建,source,,",
  ].join("\n"));
  let wakes = 0;
  const server = startWebServer({
    port: 0, applicationId: "123", displayName: "骰塔",
    ruleLibraries: [
      { id: "coc", label: "CoC 7 版", example: "食屍鬼", index: cocHelp },
      { id: "pulp", label: "Pulp Cthulhu", example: "避免死亡",
        index: await CocHelpIndex.load(new URL("../data/PULP_規則詞條.csv", import.meta.url)) },
      { id: "dx3", label: "Double Cross 3rd", example: "Critical",
        index: await CocHelpIndex.load(new URL("../data/DX3_規則詞條.csv", import.meta.url)) },
      { id: "dnd", label: "D&D 5e", example: "優勢", index: await loadDndHelp() },
    ],
    getGatewayStatus: () => ({ gatewayReady: false }),
    wakeGateway: () => { wakes++; },
  });
  context.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;

  const result = await fetch(`${base}/rules?q=Ghoul`);
  assert.equal(result.status, 200);
  const html = await result.text();
  assert.match(html, /<h2>食屍鬼<\/h2>/u);
  assert.match(html, /&lt;script&gt;公開文字&lt;\/script&gt;/u);
  assert.match(html, /<details class="rule-kp"><summary>KP 快速參考<\/summary>/u);
  assert.match(html, /<h3>數值<\/h3><p>STR 80；HP 13\nDB 1D4<\/p>/u);
  assert.match(html, /<h3>SAN<\/h3><p>&lt;em&gt;0\/1D6&lt;\/em&gt;<\/p>/u);
  assert.doesNotMatch(html, /SECRET_NOTES|internal source|internal locator/u);
  const skills = await (await fetch(`${base}/rules?q=skill`)).text();
  assert.match(skills, /<h3>村規<\/h3><p>熟練度<\/p><ul class="rule-list"><li>01–30 入門<\/li><li>31–50 略懂<\/li><\/ul>/u);
  const category = encodeURIComponent("克蘇魯神話/怪物");
  assert.match(await (await fetch(`${base}/rules?category=${category}`)).text(), />食屍鬼<\/a>/u);
  const mythology = await (await fetch(`${base}/rules?category=${encodeURIComponent("克蘇魯神話")}`)).text();
  assert.equal([...mythology.matchAll(/>神祇與存在<\/a>/gu)].length, 1);
  const mythologySearch = await (await fetch(`${base}/rules?q=${encodeURIComponent("克蘇魯神話")}`)).text();
  assert.equal([...mythologySearch.matchAll(/>神祇與存在<\/a>/gu)].length, 1);
  const entities = await (await fetch(`${base}/rules?category=${encodeURIComponent("克蘇魯神話/神祇與存在")}`)).text();
  assert.match(entities, /神祇分類說明/u);
  assert.equal([...entities.matchAll(/>外神<\/a>/gu)].length, 1);
  assert.match(entities, /<details class="rule-kp">[\s\S]*SECRET_CATEGORY/u);
  assert.doesNotMatch(entities, /SECRET_STATS/u);
  const creation = await (await fetch(`${base}/rules?category=${encodeURIComponent("角色創建")}`)).text();
  assert.match(creation, /<ol class="rule-steps"><li>輸入 \/cc create<\/li><li>分配候選骰值<\/li><\/ol>/u);
  assert.match(creation, />屬性與年齡<\/a>/u);
  assert.match(creation, />年齡調整<\/a>/u);
  assert.match(creation, /<details class="rule-kp">[\s\S]*SECRET_CREATION/u);
  assert.doesNotMatch(creation, />角色創建<\/a>/u);
  assert.match(await (await fetch(`${base}/rules?q=gho`)).text(), />食屍鬼<\/a>/u);
  assert.match(html, /href="\/rules\?system=pulp&amp;q=Ghoul">Pulp Cthulhu<\/a>/u);
  assert.match(html, /href="\/rules\?system=dx3&amp;q=Ghoul">Double Cross 3rd<\/a>/u);
  const pulp = await (await fetch(`${base}/rules?system=pulp&q=Avoid+Certain+Death`)).text();
  assert.match(pulp, /<h2>避免死亡<\/h2>/u);
  assert.match(pulp, /name="system" value="pulp"/u);
  assert.match(pulp, /href="\/rules\?system=pulp&amp;q=[^"]+">保持清醒<\/a>/u);
  assert.match(pulp, /href="\/rules\?system=pulp">瀏覽所有分類<\/a>/u);
  assert.doesNotMatch(await (await fetch(`${base}/rules?system=pulp&q=Ghoul`)).text(), /食屍鬼|公開文字/u);
  const dx3 = await (await fetch(`${base}/rules?system=dx3&q=Critical`)).text();
  assert.match(dx3, /<h2>Critical<\/h2>/u);
  assert.match(dx3, /name="system" value="dx3"/u);
  assert.match(dx3, /href="\/rules\?system=dx3">瀏覽所有分類<\/a>/u);
  const dnd = await (await fetch(`${base}/rules?system=dnd&q=優勢`)).text();
  assert.match(dnd, /<h2>優勢與劣勢 <small>advantage<\/small><\/h2>/u);
  assert.match(dnd, /來源基準：BR14 \/ SRD5\.1；SRD 5\.2\.1/u);
  assert.match(dnd, /href="\/commands\/dnd">D&D 5e 指南與練習<\/a>/u);
  const dndSpell = await (await fetch(`${base}/rules?system=dnd&q=${encodeURIComponent("人類定身術")}`)).text();
  assert.match(dndSpell, /class="rule-entry dnd-rule-card"/u);
  assert.match(dndSpell, /<h2>人類定身術 <small>Hold Person<\/small><\/h2>/u);
  assert.match(dndSpell, /施法時間：[\s\S]*射程：[\s\S]*構材：[\s\S]*持續時間：[\s\S]*升環施法：[\s\S]*SRD 5\.1/u);
  const dndClass = await (await fetch(`${base}/rules?system=dnd&q=${encodeURIComponent("吟遊詩人")}`)).text();
  assert.doesNotMatch(dndClass, /KP 快速參考|DM 快速參考|提醒玩家分清楚技能專精/u);
  assert.equal(wakes, 0);
});


test("安裝申請用一個選單送出指定伺服器，畫面不顯示登入 ID", async (context) => {
  const submitted: string[] = [];
  const approvals = {
    exchangeOAuth: async (code: string) => ({
      mode: "install" as const,
      user: { id: "987654321012345678", username: "friend", global_name: "迷霧 & 旅人" },
      guilds: code === "empty" ? [] : [
        { id: "100", name: "七號桌" },
        { id: "200", name: "月光 <倉庫>" },
      ].slice(0, code === "single" ? 1 : 2),
    }),
    requestToken: (_user: unknown, guild: { id: string }) => `signed-${guild.id}`,
    createRequest: async (token: string) => { submitted.push(token); return "request-status"; },
  } as unknown as ApprovalManager;
  const server = startWebServer({
    port: 0, applicationId: "123456789", displayName: "骰塔",
    getGatewayStatus: () => ({ gatewayReady: false }), approvals,
  });
  context.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const callback = async (code: string) => {
    const response = await fetch(`${base}/oauth/callback?code=${code}&state=signed-state`, {
      headers: { Cookie: "oauth_state=signed-state" },
    });
    assert.equal(response.status, 200);
    return response.text();
  };

  const html = await callback("multiple");
  assert.match(html, /<h1>申請安裝骰塔<\/h1>/u);
  assert.match(html, /迷霧 &amp; 旅人/u);
  assert.doesNotMatch(html, /987654321012345678/u);
  assert.equal(html.match(/action="\/request-access"/gu)?.length, 1);
  assert.match(html, /<select id="install-guild" name="request_token" required>/u);
  assert.match(html, /<option value="" disabled selected>/u);
  assert.match(html, /<option value="signed-200">月光 &lt;倉庫&gt;<\/option>/u);
  assert.doesNotMatch(await callback("single"), /<option value="" disabled selected>/u);
  const empty = await callback("empty");
  assert.doesNotMatch(empty, /action="\/request-access"/u);
  assert.match(empty, /找不到你有「管理伺服器」權限的伺服器/u);
  assert.deepEqual(submitted, []);

  const response = await fetch(`${base}/request-access`, {
    method: "POST", body: new URLSearchParams({ request_token: "signed-200" }), redirect: "manual",
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/status?request=request-status");
  assert.deepEqual(submitted, ["signed-200"]);
  const statusPage = await fetch(`${base}${response.headers.get("location")}`);
  assert.equal(statusPage.status, 200);
  const statusHtml = await statusPage.text();
  assert.match(statusHtml, /可以先關掉這頁/u);
  assert.match(statusHtml, /完成安裝機器人/u);
  assert.match(statusHtml, /href="\/oauth\/start\?mode=install">返回安裝申請/u);
});

test("管理 OAuth 回呼使用 Lax Cookie 與短效代碼，手機不收 Cookie 仍可進入管理頁", async (context) => {
  const approvals = {
    oauthStartUrl: () => "https://discord.test/oauth?state=signed-state",
    exchangeOAuth: async () => ({
      mode: "manage" as const,
      user: { id: "42", username: "friend" },
      guilds: [],
    }),
    createManagementSession: () => "signed-session",
    readManagementSession: () => ({ userId: "42", userName: "friend", guilds: [] }),
  } as unknown as ApprovalManager;
  const server = startWebServer({
    port: 0,
    applicationId: "123456789",
    displayName: "測試機器人",
    getGatewayStatus: () => ({ gatewayReady: true }),
    approvals,
    tables: {} as TableStore,
  });
  context.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const response = await fetch(
    `http://127.0.0.1:${address.port}/oauth/callback?code=code&state=signed-state`,
    {
      redirect: "manual",
      headers: { Cookie: "oauth_state=signed-state" },
    },
  );
  assert.equal(response.status, 303);
  const location = response.headers.get("location") ?? "";
  assert.match(location, /^\/manage\?sid=[A-Za-z0-9_-]+$/u);
  const cookies = response.headers.get("set-cookie") ?? "";
  assert.match(cookies, /manage_session=signed-session/u);
  assert.match(cookies, /SameSite=Lax/u);
  assert.doesNotMatch(cookies, /SameSite=Strict/u);

  const management = await fetch(`http://127.0.0.1:${address.port}${location}`);
  assert.equal(management.status, 200);
  assert.match(await management.text(), /管理伺服器骰表/u);
});
