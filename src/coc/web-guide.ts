export const COC_GUIDE_PATH = "/commands/coc";

export const COC_SESSION_EXAMPLE = `<section class="session-example" aria-labelledby="session-example-title">
  <h2 id="session-example-title">今晚在 Discord 跑一場 CoC</h2>
  <p>你是 KP，小雨和阿杰是玩家。大家到已經有骰塔的 <code>#跑團</code> 頻道。</p>
  <div class="guide-note">
    <h3>第一次用骰塔，只學一個指令就能跑</h3>
    <p>已登記並選好本頻道角卡時，直接在聊天室傳 <code>cc 偵查 -50</code>，骰塔會顯示 PC 名稱、原值減 50 的算式和結果。理智可傳 <code>sc 0/1d6</code> 自動讀目前值，也可傳 <code>sc 70 0/1d6</code> 手填 70。已記錄的剩餘理智不因同步角卡而重置；不一致時會先請你確認。普通骰式仍由常駐入口直接回覆，這兩種 CoC 簡寫會在需要時啟動主服務，冷啟動可能要等約一分鐘。</p>
    <p>你說「小雨，翻書桌擲偵查」，小雨輸入 <code>/cc check</code>，在 Discord 的 <code>target</code> 欄填角卡上的偵查值 <code>60</code>，再送出。骰塔會報骰值和成功等級。傷害骰可以直接在聊天傳 <code>1d3</code>，HP 和成長先照平常的方式記。</p>
  </div>
  <p>想讓骰塔也幫你記血量和成長，從下面的開團開始。</p>
  <ol>
    <li>
      <h3>開團 · 你說「今天小雨、阿杰一起跑」</h3>
      <p><strong>你（KP）</strong>送出 <code>/trpg session start</code>，讓小雨和阿杰在同一張面板按「加入團務」。需要預先登記玩家時，可填 <code>players</code>。</p>
    </li>
    <li>
      <h3>開場 · 小雨說「我現在 10 血，最大 12」</h3>
      <p><strong>小雨</strong>用 <code>/cc status</code> →「查看自己的詳細狀態」→「初始化未知資源」，在 HP 欄填 <code>10/12</code>。阿杰也用同樣方式填自己的數值。這場如果要記 SAN 或 Luck，可以一起填。</p>
    </li>
    <li>
      <h3>調查 · 你說「小雨，翻書桌請擲偵查」</h3>
      <p><strong>小雨</strong>選 <code>/cc check</code>，在 <code>target</code> 填 <code>60</code>，在 <code>skill</code> 填「偵查」，<code>note</code> 可填「翻書桌」。例如擲到 27，偵查 60 是困難成功。骰塔會把技能名稱、原數值、骰點和成功等級存進這場紀錄。</p>
    </li>
    <li>
      <h3>受傷 · 你說「抽屜的陷阱打了你 3 點」</h3>
      <p><strong>小雨</strong>選 <code>/cc hp</code>，<code>action</code> 選「傷害」，<code>amount</code> 填 <code>3</code>。骰塔把他的 HP 從 10/12 改成 7/12。也可以由<strong>你（KP）</strong>代填，在 <code>player</code> 選小雨；兩人只需要其中一人送出。</p>
    </li>
    <li>
      <h3>戰鬥 · 你說「守衛衝進來了」</h3>
      <p><strong>你（KP）</strong>用 <code>/cc combat</code> 開面板後按「KP 準備怪物」，手動新增守衛或搜尋範本。這場要出手的玩家先按「加入戰鬥」，再填目前／最大 HP 和 DEX，選好武器後按「準備完成」。KP 等名單上的角色都完成後才可開戰。輪到小雨時，他選守衛和武器，你替守衛選閃避並填技能值。骰塔會在原面板結算攻防和傷害。</p>
    </li>
    <li>
      <h3>收團 · 你說「今天到這裡，可以做成長」</h3>
      <p><strong>玩家</strong>用 <code>/cc growth</code> 就會看到本場的成功技能，例如「偵查 60｜1D100 = 27｜困難成功」。從清單選取並標記，再按「開始成長」。玩家結算完後，<strong>你（KP）</strong>才用 <code>/trpg session end</code> 並確認，避免清掉還沒用到的紀錄和標記。</p>
    </li>
  </ol>
</section>`;

export const COC_HP_PRACTICE = `<form id="hp-practice" class="guide-example" hidden>
  <h3>試填 HP 指令</h3>
  <div class="hp-fields">
    <label>操作 <select name="action"><option value="init">登記血量</option><option value="damage">傷害</option><option value="heal">恢復</option></select></label>
    <label>目前／最大 HP <input name="hp" value="10/12" placeholder="10/12" maxlength="24" required></label>
    <label>變動量 <input type="number" name="amount" value="3" min="1" step="1" disabled required></label>
  </div>
  <label class="hp-first" hidden><input type="checkbox" name="first"> HP 尚未登記，這是第一次變動</label>
  <button type="submit">預覽 Discord 輸入</button>
  <p class="hp-preview" role="status" aria-atomic="true" hidden></p>
</form>`;

export const COC_PRACTICE_SCENARIOS = [
  { id: "start", title: "從開團到收團", host: "KP" },
  { id: "status", title: "HP 與扣血" },
  { id: "check", title: "檢定與成長" },
  { id: "short-check", title: "少打幾個字：技能與加減值" },
  { id: "short-san", title: "自動理智與手填確認" },
  { id: "utility", title: "戰鬥中的技能與急救" },
  { id: "combat", title: "戰鬥準備、攻防與增援", host: "KP" },
  { id: "buff", title: "戰鬥中毒：按回合扣 HP", host: "KP" },
  { id: "buff-travel", title: "探索時中毒：手動套用", host: "KP" },
  { id: "buff-standalone", title: "沒開團也能擲：中毒傷害試算" },
];

export const COC_PRACTICE = `<section id="coc-practice" class="practice-room" aria-labelledby="practice-title">
  <h2 id="practice-title">練習｜#跑團</h2>
  <p>像在 Discord 一樣送出指令。單一視角下，網頁會示範另一方的操作。</p>
  <noscript><p>指令模擬需要開啟 JavaScript。</p></noscript>
  <div data-practice-ui hidden>
    <div class="practice-selectors">
      <label>練習視角
        <span class="practice-select">
          <select data-perspective>
            <option value="both">雙視角</option>
            <option value="player">玩家</option>
            <option value="kp">KP</option>
          </select>
        </span>
      </label>
      <label>選擇練習
        <span class="practice-select">
          <select data-lesson>
            ${COC_PRACTICE_SCENARIOS.map(({ id, title }) => `<option value="${id}">${title}</option>`).join("")}
          </select>
        </span>
      </label>
    </div>
    <div class="practice-results" data-results hidden>
      <ol aria-label="模擬聊天室" aria-live="polite"></ol>
    </div>
    <p class="practice-status" data-status role="status" aria-atomic="true"></p>
    <form class="practice-composer" data-command-form>
      <label class="practice-input">輸入指令 <input name="command" placeholder="例：/cc status 或 cc 偵查 -50" maxlength="80" autocomplete="off" spellcheck="false" required aria-describedby="command-hint"></label>
      <p id="command-hint"></p>
      <div class="practice-actions" data-suggestions></div>
      <div class="hp-fields" data-fields></div>
      <button type="submit">送出指令</button>
    </form>
    <div class="practice-actions" data-buttons></div>
    <div class="practice-actions"><button type="button" data-reset>重新練習</button></div>
  </div>
</section>
<script type="module" src="${COC_GUIDE_PATH}/practice.js"></script>`;


export const COC_GUIDE_CSS = `
  .session-example{margin:0 0 1.1rem;padding:1rem;background:#2b2e35;border:1px solid #454a58;border-radius:.65rem;line-height:1.6;overflow-wrap:anywhere}
  .session-example ol{margin:.7rem 0 0;padding-inline-start:1.5rem}
  .session-example li+li{margin-top:.8rem}
  .session-example h3{font-size:1rem;margin:0;color:#fff}
  .session-example p{margin:.3rem 0;color:#d4d6dc}
  .session-example strong{color:#fff}
  .guide-instructions{color:#e5e6ea;line-height:1.65;padding:.15rem .2rem .4rem;overflow-wrap:anywhere}
  .guide-instructions ol,.guide-instructions ul{padding-inline-start:1.5rem}
  .guide-instructions li+li{margin-block-start:.7rem}
  .guide-instructions strong{color:#fff}
  .guide-instructions code{white-space:normal;box-decoration-break:clone;-webkit-box-decoration-break:clone}
  .guide-note{margin-block:.8rem;padding:.6rem .7rem;border-inline-start:3px solid #aeb8ff;background:#343741;border-radius:.25rem}
  .guide-example{margin:.85rem 0;padding:.75rem;background:#252830;border:1px solid #454a58;border-radius:.55rem}
  .guide-example h3{font-size:1rem;margin:0 0 .45rem}
  .guide-example p{margin:.25rem 0 .65rem}
  .guide-example ul{margin:.4rem 0 0}
  .hp-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr));gap:.55rem;margin:.5rem 0 .75rem}
  .hp-fields label{font-size:.92rem}
  .hp-fields input,.hp-fields select{display:block;width:100%;min-height:2.5rem;margin-top:.2rem;padding:.4rem .55rem;border:1px solid #646a7d;border-radius:.4rem;background:#1b1e25;color:#fff;font:inherit}
  .hp-fields input:disabled{opacity:.55}
  .hp-first{display:block;margin:0 0 .7rem}
  .hp-first[hidden]{display:none}
  #hp-practice .hp-preview{white-space:pre-line;overflow-wrap:anywhere;margin:.65rem 0 0}
  .guide-tabs{display:flex;flex-wrap:wrap;gap:.5rem;margin:0 0 .8rem}
  .guide-tabs a{background:#30333c;border:1px solid #515665;border-radius:.45rem;color:#f5f5f5;text-decoration:none;padding:.55rem 1rem}
  .guide-tabs a[aria-current]{background:#4655db;border-color:#828bff;font-weight:700}
  .practice-room{padding:.95rem;background:#2b2e35;border:1px solid #3a4a62;border-radius:.65rem}
  .practice-room p{color:#d4d6dc;line-height:1.5;margin:.45rem 0 .65rem}
  .practice-room .practice-status{color:#f5f5f5;min-height:1.5em}
  .practice-actions{display:flex;flex-wrap:wrap;gap:.45rem}
  .practice-room button,#hp-practice button{min-height:2.75rem;padding:.45rem .75rem;border:1px solid #828bff;border-radius:.5rem;background:#4655db;color:#fff;font:inherit;font-weight:650;cursor:pointer}
  .practice-room button[data-reset],.practice-room [data-suggestions] button,.practice-room .practice-secondary{border-color:#626a86;background:#343741}
  .practice-room button:focus-visible,#hp-practice button:focus-visible{outline:2px solid #fff;outline-offset:2px}
  .practice-room [data-buttons],.practice-room [data-reset]{margin-top:.6rem}
  .practice-composer{border:1px solid #515665;background:#20232b;padding:.7rem;border-radius:.6rem}
  .practice-selectors{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:clamp(.75rem,4vw,1.25rem);margin:.75rem 0;padding:.1rem .25rem .75rem;border-bottom:1px solid #454a58}
  .practice-selectors label{min-width:0;color:#c6cad9;font-size:.85rem;font-weight:600}
  .practice-selectors select,.practice-input input{display:block;width:100%;min-width:0;min-height:2.65rem;margin-top:.3rem;padding:.4rem .5rem;border:1px solid #646a7d;border-radius:.4rem;background:#191c22;color:#fff;font:inherit}
  .practice-select{position:relative;display:block}
  .practice-select::after{content:"";position:absolute;top:50%;right:1rem;width:.42rem;height:.42rem;border:solid #d4d8ea;border-width:0 1.5px 1.5px 0;transform:translateY(-65%) rotate(45deg);pointer-events:none}
  .practice-selectors select{appearance:none;min-height:2.75rem;padding-inline:.55rem 1.9rem;background:#252830;font-size:clamp(.875rem,3.8vw,1rem);font-weight:400;text-overflow:ellipsis}
  @media(forced-colors:active){.practice-select::after{display:none}.practice-selectors select{appearance:auto;padding-inline-end:.5rem}}
  .practice-room [data-suggestions]:has(button:not([hidden])){margin-bottom:.65rem}
  .practice-room [data-suggestions] button{width:100%;overflow-wrap:anywhere}
  .practice-room fieldset{min-width:0;margin:0;padding:0;border:0}
  .practice-room [hidden]{display:none}
  .practice-results{margin:.85rem 0 0;border-top:1px solid #454a58}
  .practice-results h3{margin:.7rem 0 .4rem;font-size:1rem}
  .practice-results ol{list-style:none;padding:0 .4rem;margin:.35rem 0;max-height:15rem;overflow:auto}
  .practice-results li{overflow-wrap:anywhere;white-space:pre-line;margin-block:.3rem .65rem;line-height:1.5;color:#d4d6dc}
  .practice-results li strong{color:#b9c2ff}
  @media(max-width:26rem){.practice-actions button{flex:1 1 auto}}
`;

export const COC_GUIDE_SECTIONS = [
  {
    id: "start",
    title: "開團｜KP 和玩家先做什麼",
    content: `<p class="guide-note">在 Discord 輸入 <code>/</code>，從選單選骰塔的指令，再填出現的欄位。下方的 <code>欄位:值</code> 是填寫範例，像 <code>target:60</code> 就是在 <code>target</code> 欄填 <code>60</code>。看到選單時點中文選項，例如 <code>damage</code> 對應「傷害」。</p>
    <ol>
      <li><strong>KP 在跑團頻道開團。</strong> 送出 <code>/trpg session start</code>，玩家在同一張面板按「加入團務」或「退出團務」，名單直接更新。也可在選填的 <code>players</code> 欄預先登記玩家的 Discord @提及或 ID，多人用空格隔開。</li>
      <li><strong>玩家可以綁定角卡。</strong> 用 <code>/cc login url:</code> 貼入可公開檢視的支援模板連結。<code>/cc sheet</code> 可私下查自己的技能和屬性。試算表有改過時，用 <code>/cc sheet-sync</code> 重新讀取。</li>
      <li><strong>玩家登記這場用的血量。</strong> 在 <code>/cc status</code> 面板按「查看自己的詳細狀態」→「初始化未知資源」。下方有實際填法。</li>
    </ol>`,
  },
  {
    id: "hp",
    title: "血量與狀態｜HP 怎麼填、怎麼扣",
    content: `<div class="guide-example">
      <h3>只登記數值</h3>
      <p><code>/cc status</code> →「查看自己的詳細狀態」→「初始化未知資源」。</p>
      <ul>
        <li>HP 欄填 <code>10/12</code>，代表目前 10、最大 12。若劇情或效果讓目前 HP 超過最大值，也可登記 <code>15/10</code>。回血以最大值為上限，已超出的 HP 保留。</li>
        <li>MP 同樣填目前／最大，例如 <code>8/10</code>。SAN、Luck 各填一個數字，例如 <code>55</code>、<code>45</code>。其他欄位可留空；已登記的欄位也請留空。</li>
      </ul>
    </div>
    <div class="guide-example">
      <h3>受到 3 點傷害</h3>
      <p><code>/cc hp action:damage amount:3</code></p>
      <ul>
        <li><code>action</code> 選「傷害」，<code>amount</code> 填正數 <code>3</code>。已登記 HP 10/12 時，結果是 7/12。</li>
        <li>首次就要扣血時，一起填 <code>current:10 max:12</code>，填的是<strong>扣血前</strong>數值。已登記後只填變動量，會沿用團務裡這名角色的 HP。</li>
        <li>玩家自己扣血時，<code>player</code> 留空。KP 要替已登記的玩家扣血，就在 <code>player</code> 選那位玩家。</li>
      </ul>
    </div>
    <div class="guide-example">
      <h3>恢復與急救怎麼選</h3>
      <ul>
        <li><strong>KP 已判定恢復 2 點：</strong> <code>/cc hp action:heal amount:2</code>，在 <code>action</code> 選「恢復」。HP 7/12 會變成 9/12。</li>
        <li><strong>需要擲急救：</strong> <code>/cc heal firstaid value:50</code>，<code>value</code> 填施治者的急救技能值。HP 已登記時直接沿用，缺資料時只補需要的欄位。KP 替團務玩家執行時，可用 <code>player</code> 選對象。</li>
      </ul>
    </div>
    ${COC_HP_PRACTICE}
    <div class="guide-example">
      <h3>MP、SAN 和 Luck</h3>
      <ul>
        <li><code>/cc mp action:spend amount:2</code>：<code>action</code> 選「消耗」。首次扣 MP 可再填扣除前的 <code>current:8 max:10</code>。</li>
        <li><code>sc 0/1d6</code> 或 <code>/cc sc loss:0/1d6</code>：自動讀目前 SAN；<code>sc 70 0/1d6</code> 可手填。損失式先填成功損失，再填失敗損失。</li>
        <li><code>/cc luck action:spend amount:3</code>：<code>action</code> 選「花費」。若 Luck 尚未登記，可再填花費前的 <code>current:45</code>。</li>
      </ul>
    </div>`,
  },
  {
    id: "checks",
    title: "擲骰｜技能、難度和 SAN",
    content: `<p>在 Discord 選 <code>/cc check</code>，在 <code>target</code> 填技能名稱或數字。<code>note</code> 可填這次在做什麼。</p>
    <ul>
      <li><strong>已綁角卡：</strong> <code>/cc check target:偵查 note:翻書桌</code>。技能名稱要對應自己的角卡；忘記名稱可以先用 <code>/cc sheet</code> 查。</li>
      <li><strong>同時跑兩團：</strong> 分別登記角卡後，在各團頻道用 <code>/cc sheet</code> →「切換角色」。檢定會顯示「小雨｜圖書館使用 70 − 20 = 50」；另一團可選阿青，兩邊不互相切換。多張卡但這個頻道尚未選用時，先選角色再按技能名稱檢定。新增卡不會刪掉其他卡。</li>
      <li><strong>手動輸入：</strong> <code>/cc check target:60 skill:偵查 note:翻書桌</code>。骰塔會擲 1D100，列出成功等級和門檻。技能 60 的一般／困難／極難門檻是 60／30／12，困難用技能 ÷ 2，極難用技能 ÷ 5，都捨去小數。KP 說這次要困難成功時，就用 30 判斷。</li>
      <li><strong>數值加減：</strong> <code>/cc check target:60 skill:偵查 modifier:-20</code>，或已綁角卡時 <code>/cc check target:偵查 modifier:-20</code>。<code>modifier</code> 接受 <code>+20</code>、<code>-20</code> 或 <code>20</code>，純數字視為正數，不填為 0。結果列出「60 − 20 = 40」，一般／困難／極難門檻變成 40／20／8。這是本次檢定的操作選項，是否使用由 KP 決定；不會改寫角卡，成長仍用原技能 60。</li>
      <li><strong>獎勵骰／懲罰骰：</strong> KP 說「加一顆獎勵骰」時，把 <code>bonus</code> 選「獎勵骰 1 顆」。獎懲骰共用同一顆個位骰，只多擲十位骰。獎勵採較低結果，懲罰採較高結果。<code>bonus</code> 可和 <code>modifier</code> 同時使用；數值加減不會自動變成獎懲骰。</li>
      <li><strong>SAN 檢定：</strong> <code>sc 0/1d6</code>，或選 <code>/cc sc</code> 只填損失式。先讀本頻道此 PC 的追蹤值，再讀已記住的剩餘理智，最後才讀來源角卡。無值時才請你填；未開團也能擲。手填 <code>sc 70 0/1d6</code> 與目前值不同時，確認前不擲骰。Google 來源保持唯讀。</li>
      <li><strong>只要骰點數：</strong> 聊天室直接打 <code>2d6</code>，或用 <code>/r expression:1d100</code>。這兩種只回骰值；要留下 CoC 技能檢定紀錄，請用 <code>/cc check</code>。</li>
    </ul>`,
  },
  {
    id: "growth",
    title: "技能成長｜怎麼記、怎麼結算",
    content: `<p class="guide-note"><strong>自動記檢定，手動標記成長。</strong> 已開團時，登記玩家在該團頻道使用 <code>/cc check</code>，成功和失敗都會留下本場紀錄。戰鬥面板的攻防骰不會自動列入這份清單。</p>
    <ol>
      <li><strong>打開就看到成功紀錄。</strong> 用 <code>/cc growth</code>，預設直接列出本場成功技能。選中一筆後按「標記選定紀錄」，骰塔會沿用擲骰時記下的技能名稱和數值。同一技能在同一場只需標一次。</li>
      <li><strong>只有無名檢定需要補名。</strong> 若擲骰時只填了數字，清單會顯示原骰值和技能值，選中後只要補技能名稱。失敗、大失敗、用獎勵骰成功、花 Luck 改成成功、屬性檢定、克蘇魯神話及信用評級都不能取得標記。</li>
      <li><strong>KP 宣布可以成長時再結算。</strong> 玩家開 <code>/cc growth</code> 按「開始成長」，或用 <code>/cc growth mode:marked</code> 處理自己的標記。若 KP 允許結算面板以外的技能（例如戰鬥中使用過的格鬥），可在面板按「手動新增」。</li>
      <li><strong>把新數值填回角卡。</strong> 成長檢定擲 1D100，高於目前技能值或擲出 96–100 時加 1D10。骰塔顯示新值，玩家自行更新 Google 試算表，再用 <code>/cc sheet-sync</code>。處理過的標記會清除。</li>
    </ol>
    <p><strong>收團順序：</strong> 如果這次要結算成長，先讓玩家做完，再由 KP 確認 <code>/trpg session end</code>。結束團務會清除這場的檢定紀錄與成長標記。</p>`,
  },
  {
    id: "chase",
    title: "追逐｜速度、障礙和行動點",
    content: `<ol>
      <li>開團後用 <code>/cc chase</code>。KP 按「設定地點」，每行輸入一個地點，再選雙方起始間距。玩家按「設定自己的準備」，選追逐者或逃離者。團務已登記的 MOV、DEX 和 CON 會先帶入。若是開車，選駕駛並填載具 MOV 和駕駛技能值。</li>
      <li>速度檢定送出後擲一次，結果列出基礎 MOV ＋ 檢定修正。開始追逐後，每輪 AP 是 <code>1 + 自己的調整後 MOV − 場上最低 MOV</code>。例如自己的 MOV 是 9，最低是 7，每輪有 3 AP。</li>
      <li>輪到自己就在同一面板按「移動」或「處理障礙」。普通移動花 1 AP，處理障礙花 1 AP，可再花 0～2 AP 換獎勵骰。骰值、AP 和位置會更新在同一則追逐面板。</li>
    </ol>`,
  },
  {
    id: "buff",
    title: "持續效果｜中毒、流血與秘密效果",
    content: `<p>在 CoC 團務或獨立戰鬥中，輸入 <code>/cc buff</code>，按「新增效果」。例如中毒填 <code>-1D4</code>、資源選 HP、每 2 輪。進入第 2、4、6…輪，各擲一次並扣 HP。正值加、負值扣，選「無」只提示。</p><p>未開團時可以用 <code>/cc buff</code> 試算，手填骰式與角色目前值。在已追蹤角色狀態的探索場景，回合頻率填 0。到劇情指定時間，從效果清單選擇中毒，按「套用一次」，骰塔會結算並更新已登記的 HP。KP 的 <code>/cc hbuff</code> 走同樣流程，效果名稱和來源只給 KP 看。清單可修改或刪除已登記效果。</p>`,
  },
  {
    id: "combat",
    title: "戰鬥輪｜準備、攻防、下一輪",
    content: `<ol>
      <li><strong>用 <code>/cc combat</code> 開面板。</strong> 已開團時由團務 KP 操作。未開團時，發出指令的人是本場 KP，玩家直接按「加入戰鬥」。整場預設要用 Pulp 時用 <code>/cc combat rules:pulp</code>。開戰前按「KP 準備怪物」，可搜尋中英文範本並修改預填值，也可手動新增。誤加時在同一面板選「從本場移除怪物／NPC」。</li>
      <li><strong>玩家在開戰前新增武器。</strong> 按「設定自己的準備」→「武器管理」→選範本。骰塔會預填名稱、基礎技能值、傷害、類型及可用的容量與故障值。請按角卡修改技能值，其餘欄位也可編輯。送出後在「武器欄 1」選放入的武器。誤加武器可在「武器管理」選「移除已登記的武器」，對應快捷欄會清空。準備期間若已鎖定，先按「修改」。</li>
      <li><strong>這場要出手的人按「加入戰鬥」。</strong> 在個人面板按「填寫 HP／DEX」，例如 HP 填 10/12，再按「準備完成」。已有團務 HP、準備 DEX 或同值技能時，先核對預填值。相同 DEX 的角色需要填相關戰鬥技能值才能排序。公開面板顯示準備進度，等已入列的角色都完成後才會開放「開始戰鬥」。開打前可按「退出戰鬥」。</li>
      <li><strong>輪到誰，就由誰選攻擊。</strong> 在固定的公開面板選目標，同一則訊息就會顯示已設定的武器按鈕。直接按武器即可沿用登記的技能值、傷害和故障值，槍械預設 1 發。霰彈槍等多段傷害會請你選距離；第一次用到角卡的傷害加值（DB）才會請你補填。需要改獎懲骰、發數或其他參數時，使用「調整本次攻擊」。表單預填手動獎懲骰 0、武器傷害，以及槍械的 1 發／故障值，皆可改。多段傷害預填第一段，請按距離選擇。</li>
      <li><strong>等目標在同一面板回應。</strong> 近戰目標選「反擊」或「閃避」。反擊帶入近戰快捷武器技能，閃避預填基礎 DEX ÷ 2（捨去小數），都能改。遠程目標可選躲避，或按「不躲避，直接結算」。玩家操作自己的角色，NPC 由 KP 操作。攻防骰值、傷害與 HP 會更新到面板。一般攻擊的目標須先填好目前與最大 HP，傷害式含 <code>DB</code> 時也須先填傷害加值。例如 <code>1D3+DB</code> 是武器骰加上角色傷害加值。DB 和體格（Build）都用力量 STR ＋ 體型 SIZ 查表。結算會顯示骰值和各項修正。</li>
      <li><strong>每輪全員做完，由 KP 推進。</strong> 自行擲骰或做其他行動後，按「完成一次行動」。按「下一回合」或用 <code>/cc combat action:next</code> 後，KP 可以直接開始，也可先搜尋範本或手動登記增援。如果只有其中一隻加錯，先用「移除待加入的怪物」。確認後，其餘增援依 DEX 加入下一輪。打完按「結束場景」或用 <code>/cc combat action:end</code>。</li>
    </ol>
    <div class="guide-example">
      <h3>練習一輪時，各欄可這樣填</h3>
      <ul>
        <li><strong>KP 建守衛：</strong> <code>/cc npc name:守衛</code>，表單的 HP 欄填 <code>8/8</code>，DEX／MOV／Build 欄填 <code>50/8/0</code>。</li>
        <li><strong>玩家準備。</strong> DEX 填 <code>70</code>，選「空手／拳頭」範本，技能按角卡改成 <code>格鬥（鬥毆）:60</code>，傷害沿用 <code>1D3+DB</code>。把拳頭放進武器欄 1。第一次攻擊需用到 DB 時，請填角卡上的傷害加值。練習中 DB 為 0。</li>
        <li><strong>玩家攻擊。</strong> 在同一面板選「守衛」→「1｜拳頭」。直接按武器，沿用原本的傷害和擲骰設定。KP 在同一面板替守衛按「閃避」，技能值填 <code>40</code>。結算後看面板的「最近結果」和下一位行動者。</li>
      </ul>
    </div>
    <p class="guide-note">手動跑戰鬥時，可用 <code>/cc check target:60 note:格鬥</code> 擲攻擊，再用 <code>/r expression:1d3</code> 擲傷害。若命中的是團務玩家，由本人或 KP 用 <code>/cc hp action:damage amount:2</code> 登記這次的傷害（以擲出 2 為例）。</p>
    <p class="guide-note"><strong>單次攻防可另選傷勢規則。</strong> 從「調整本次攻擊」選武器或戰技，再選「沿用戰鬥設定」「CoC 7 版」或「Pulp Cthulhu」。指定規則只影響本次攻防與反擊的傷勢。整場預設由 KP 開場時選。英雄依 Pulp 判定死亡時，KP 可用 <code>/cc luck action:avoid-death player:@玩家</code> 處理。其他特殊幸運用途與天賦由 KP 裁定。 <a href="/rules?system=pulp">查 Pulp 規則</a></p>`,
  },
] as const;
