export const COC_GUIDE_PATH = "/commands/coc";

export const COC_PRACTICE = `<section id="coc-practice" aria-labelledby="practice-title">
  <h2 id="practice-title">互動範例｜從調查到戰鬥</h2>
  <p>跟著按鈕扮演玩家和 KP。每次都會擲出新骰值，結果只留在這個頁面。</p>
  <noscript><p>互動範例需要開啟 JavaScript。</p></noscript>
  <p class="practice-status" data-status role="status" aria-atomic="true"></p>
  <div class="practice-actions">
    <button type="button" data-action="check" hidden>擲偵查 60</button>
    <button type="button" data-action="mark" hidden>確認技能並標記成長</button>
    <button type="button" data-action="confirm" hidden>確認偵查 60</button>
    <button type="button" data-action="growth" hidden>開始成長</button>
    <button type="button" data-action="combat" hidden>開啟戰鬥面板</button>
    <button type="button" data-action="target" hidden>選擇攻擊目標：守衛</button>
    <button type="button" data-action="weapon" hidden>武器 1｜鬥毆</button>
    <button type="button" data-action="dodge" hidden>閃避 40</button>
    <button type="button" data-action="fight" hidden>反擊 50</button>
    <button type="button" data-action="done" hidden>完成一次行動</button>
    <button type="button" data-action="next" hidden>下一回合</button>
    <button type="button" data-action="reset" hidden>重新練習</button>
  </div>
  <div class="practice-results" data-results hidden>
    <h3>範例紀錄</h3>
    <ol reversed aria-label="範例擲骰紀錄，由新到舊"></ol>
  </div>
</section>
<script type="module" src="${COC_GUIDE_PATH}/practice.js"></script>`;

export const COC_GUIDE_CSS = `
  .guide-intro{color:#d4d6dc;line-height:1.55;margin:.45rem 0 1rem}
  .guide-instructions{color:#e5e6ea;line-height:1.65;padding:.15rem .2rem .4rem;overflow-wrap:anywhere}
  .guide-instructions ol,.guide-instructions ul{padding-inline-start:1.5rem}
  .guide-instructions li+li{margin-block-start:.7rem}
  .guide-instructions strong{color:#fff}
  .guide-instructions code{white-space:normal;box-decoration-break:clone;-webkit-box-decoration-break:clone}
  .guide-note{margin-block:.8rem;padding:.6rem .7rem;border-inline-start:3px solid #aeb8ff;background:#343741;border-radius:.25rem}
  #coc-practice{margin:0 0 1rem;padding:.95rem;background:#2b2e35;border:1px solid #3a4a62;border-radius:.65rem}
  #coc-practice p{color:#d4d6dc;line-height:1.5;margin:.45rem 0 .65rem}
  #coc-practice .practice-status{color:#f5f5f5;min-height:1.5em}
  .practice-actions{display:flex;flex-wrap:wrap;gap:.45rem}
  .practice-actions button{min-height:2.75rem;padding:.45rem .75rem;border:1px solid #828bff;border-radius:.5rem;background:#4655db;color:#fff;font:inherit;font-weight:650;cursor:pointer}
  .practice-actions button[data-action="reset"]{border-color:#515665;background:#343741}
  .practice-actions button:focus-visible{outline:2px solid #fff;outline-offset:2px}
  .practice-results{margin:.85rem 0 0;border-top:1px solid #454a58}
  .practice-results h3{margin:.7rem 0 .4rem;font-size:1rem}
  .practice-results ol{padding-inline-start:1.5rem;margin:.35rem 0}
  .practice-results li{white-space:pre-line;margin-block:.2rem .5rem;line-height:1.5;color:#d4d6dc}
  .practice-results li strong{color:#fff}
  @media(max-width:26rem){.practice-actions button{flex:1 1 auto}}
`;

export const COC_GUIDE_SECTIONS = [
  {
    id: "start",
    title: "開團｜KP 和玩家先做什麼",
    open: true,
    content: `<ol>
      <li><strong>KP 在跑團頻道開團。</strong> 輸入 <code>/trpg session start</code>，在 <code>players</code> 欄填玩家的 Discord @提及或 ID，多人用空格隔開。下指令的人就是這團的 KP。</li>
      <li><strong>玩家可以綁定角卡。</strong> 用 <code>/cc login url:</code> 貼入可公開檢視的支援模板連結。<code>/cc sheet</code> 可私下查自己的技能和屬性。試算表有改過時，用 <code>/cc sheet-sync</code> 重新讀取。</li>
      <li><strong>要用到 HP、SAN 或 Luck 時再補。</strong> 玩家用 <code>/cc status</code> 查看團務狀態，按「初始化未知資源」填本團要追蹤的數值。技能擲骰可以直接填數值，角卡隨時再綁。</li>
    </ol>`,
  },
  {
    id: "checks",
    title: "擲骰｜技能、難度和 SAN",
    content: `<p>在 Discord 選 <code>/cc check</code>，在 <code>target</code> 填技能名稱或數字。<code>note</code> 可填這次在做什麼。</p>
    <ul>
      <li><strong>已綁角卡：</strong> <code>/cc check target:偵查 note:翻書桌</code>。技能名稱要對應自己的角卡；忘記名稱可以先用 <code>/cc sheet</code> 查。</li>
      <li><strong>手動輸入：</strong> <code>/cc check target:60 note:偵查，翻書桌</code>。骰塔會擲 1D100，列出成功等級和門檻。技能 60 的一般／困難／極難門檻是 60／30／12。KP 說這次要困難成功時，就用 30 判斷。</li>
      <li><strong>SAN 檢定：</strong> <code>/cc sc san:55 loss:0/1d6</code>。填目前 SAN，以及成功、失敗各會損失多少。骰塔會擲並顯示剩餘 SAN。</li>
      <li><strong>只要骰點數：</strong> 聊天室直接打 <code>2d6</code>，或用 <code>/r expression:1d100</code>。這兩種只回骰值；要留下 CoC 技能檢定紀錄，請用 <code>/cc check</code>。</li>
    </ul>`,
  },
  {
    id: "growth",
    title: "技能成長｜怎麼記、怎麼結算",
    content: `<p class="guide-note"><strong>自動記檢定，手動標記成長。</strong> 已開團時，登記玩家在該團頻道使用 <code>/cc check</code>，成功和失敗都會留下本場紀錄。戰鬥面板的攻防骰不會自動列入這份清單。</p>
    <ol>
      <li><strong>成功後先標記。</strong> 在結果按「標記技能成長」；手填數值擲骰時是「確認技能並標記成長」。填寫本次實際使用的技能名稱與數值。同一技能在同一場只需標一次。</li>
      <li><strong>漏標可以補。</strong> 用 <code>/cc growth</code>，從「本場檢定」選成功紀錄，再按「標記選定紀錄」。失敗、大失敗、花 Luck 改成成功、屬性檢定、克蘇魯神話及信用評級都不能靠這條流程取得標記。</li>
      <li><strong>KP 宣布可以成長時再結算。</strong> 玩家開 <code>/cc growth</code> 按「開始成長」，或用 <code>/cc growth mode:marked</code> 處理自己的標記。若 KP 允許結算面板以外的技能（例如戰鬥中使用過的格鬥），可在面板按「手動新增」。</li>
      <li><strong>把新數值填回角卡。</strong> 成長檢定擲 1D100，高於目前技能值或擲出 96–100 時加 1D10。骰塔顯示新值，玩家自行更新 Google 試算表，再用 <code>/cc sheet-sync</code>。處理過的標記會清除。</li>
    </ol>
    <p><strong>收團順序：</strong> 如果這次要結算成長，先讓玩家做完，再由 KP 確認 <code>/trpg session end</code>。結束團務會清除這場的檢定紀錄與成長標記。</p>`,
  },
  {
    id: "combat",
    title: "戰鬥輪｜準備、攻防、下一輪",
    content: `<ol>
      <li><strong>KP 開面板。</strong> 在已開團的頻道用 <code>/cc combat</code>。要加入臨時敵人時，KP 可用 <code>/cc npc name:守衛</code>，在表單填 HP、DEX 等，再從戰鬥面板的「KP：設定臨時 NPC」替敵人準備。</li>
      <li><strong>每人填 DEX 並準備。</strong> 按「設定自己的準備」→「DEX／同值技能」。相同 DEX 的角色需要填相關戰鬥技能值才能排序。要用快捷攻擊時，按「新增武器資料」，例如技能填 <code>格鬥(鬥毆):60</code>、傷害填 <code>1d3</code>、類型填 <code>melee</code>，再選到武器欄。按「準備完成」後，由 KP 按「全員準備後開始」。</li>
      <li><strong>輪到誰，就由誰選攻擊。</strong> 看公開面板的「目前行動」，選攻擊目標和「武器 1／2／3」，送出表單。獎懲骰填 <code>-2</code> 到 <code>2</code>，<code>0</code> 表示無修正。槍械表單要填發數／該武器故障值，例如 <code>1/96</code>。</li>
      <li><strong>由目標回應，再由骰塔結算。</strong> 近戰目標選「反擊」或「閃避／俯衝躲避」並填技能值；槍械目標可以選俯衝躲避，或按「不躲避」後在表單輸入「確認」。玩家操作自己的角色，NPC 由 KP 操作。骰塔結算攻防、傷害及 HP；一般攻擊的目標須先填好目前與最大 HP，傷害式含 <code>DB</code> 時也須先填傷害加值。</li>
      <li><strong>每輪全員做完，由 KP 推進。</strong> 自行擲骰或做其他行動後，按「完成一次行動」。快捷攻防結算已消耗一次攻擊。面板顯示「全員完成」後，由 KP 按「下一回合」（也可用 <code>/cc combat action:next</code>）；打完按「結束場景」或用 <code>/cc combat action:end</code>。</li>
    </ol>
    <p class="guide-note"><strong>一輪範例：</strong> 玩家在面板選守衛 → 選放在「武器 1」的鬥毆 → KP 替守衛選閃避並填 <code>40</code> → 骰塔擲雙方骰並結算 → 看面板下一位是誰。快捷武器沒設定時，仍可手動用 <code>/cc check</code> 擲攻擊、<code>/r</code> 擲傷害，由有權修改目標的人用 <code>/cc hp action:damage</code> 扣 HP，再按「完成一次行動」。</p>`,
  },
] as const;
