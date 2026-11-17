export const DX3_GUIDE_PATH = "/commands/dx3";

export const DX3_PRACTICE = `<section class="practice-room dx3-practice" aria-labelledby="dx3-practice-title">
  <h2 id="dx3-practice-title">練習｜#跑團</h2>
  <noscript><p>練習需要開啟 JavaScript。仍可切到「講解」看操作範例。</p></noscript>
  <div data-dx3-practice hidden>
    <div class="practice-results" data-scene-history hidden><ol aria-label="模擬聊天室" aria-live="polite"></ol></div>
    <p class="practice-status" data-scene-prompt>GM 說目標值是 20。你有 4 顆骰、Critical 8，達成值加 3。</p>
    <form id="dx3-command" class="practice-composer">
      <label class="practice-input">斜線指令 <input name="command" placeholder="例：/dx check" maxlength="40" autocomplete="off" spellcheck="false" required aria-describedby="dx3-command-hint"></label>
      <p id="dx3-command-hint" data-command-hint>現在練習 /dx check</p>
      <div class="practice-actions" data-suggestions><button type="button" data-command-suggestion>/dx check</button></div>
      <fieldset data-command-options hidden disabled>
        <div class="hp-fields">
          <label>expression（選填） <input name="expression" value="4DX+3@8>=20" maxlength="100" autocomplete="off" spellcheck="false" aria-describedby="dx3-expression-hint"></label>
        </div>
        <p id="dx3-expression-hint">這題在 <code>expression</code> 填 <code>4DX+3@8&gt;=20</code>。</p>
      </fieldset>
      <button type="submit">送出指令</button>
    </form>
    <section id="dx3-panel" class="table-card" aria-labelledby="dx3-panel-title" hidden>
      <h3 id="dx3-panel-title" tabindex="-1">骰塔｜DX3 判定面板</h3>
      <p id="dx3-panel-parameters"></p>
      <div id="dx3-result" role="status" aria-atomic="true"></div>
      <div class="practice-actions">
        <button class="button" type="button" data-roll>擲骰</button>
        <button class="button secondary" type="button" data-edit>調整數值</button>
        <button class="button secondary" type="button" data-reset>重新練習</button>
      </div>
    </section>
    <p id="dx3-practice-error" role="alert" hidden></p>
    <dialog id="dx3-edit" aria-labelledby="dx3-edit-title">
      <form>
        <h3 id="dx3-edit-title">調整 DX3 判定</h3>
        <div class="hp-fields">
          <label>骰數 <input name="dice" type="number" min="1" max="10000" step="1" required></label>
          <label>Critical <input name="critical" type="number" min="2" max="10" step="1" required></label>
          <label>達成值修正 <input name="modifier" type="number" step="1" required></label>
          <label>目標值（選填） <input name="target" type="number" step="1"></label>
        </div>
        <p id="dx3-edit-error" role="alert" hidden></p>
        <div class="practice-actions">
          <button class="button" type="submit">確定</button>
          <button class="button secondary" type="button" data-cancel>取消</button>
        </div>
      </form>
    </dialog>
  </div>
</section>
<script type="module" src="${DX3_GUIDE_PATH}/practice.js"></script>`;

export const DX3_EXPLANATION = `<section class="guide-instructions" aria-labelledby="dx3-how-title">
  <h2 id="dx3-how-title">在 Discord 怎麼用</h2>
  <ol>
    <li>輸入 <code>/dx check</code>。在 <code>expression</code> 填 <code>4DX+3@8&gt;=20</code>，表示擲 4 顆 D10、Critical 門檻 8、達成值加 3、目標值 20。也可以留空，在面板按「調整數值」分開填。</li>
    <li>送出會開一張判定面板。按「擲骰」結算，臨時要改數值就按「調整數值」。設定和新的擲骰結果會更新同一張面板。</li>
    <li>未開團也可用 <code>/dx combat</code>。GM 開啟戰鬥卡片，玩家自行加入並輸入 HP 和行動值。需要共用角色資料、Combo、Lois 和 Backtrack 時，用 <code>/trpg session start system:Double Cross 3rd</code> 開團。</li>
    <li>查規則可輸入 <code>/dx help term:Critical</code>，或直接到<a href="/rules?system=dx3">網頁查 DX3 詞條</a>。<code>/dx help term:robot</code> 會列出 DX3 指令。</li>
  </ol>
  <div class="guide-example">
    <h3>怎麼讀結算</h3>
    <p>第一輪如果擲到 2、4、8、9，兩顆骰達到 Critical 8。這輪計 10，下一輪只擲 2 顆。</p>
    <p>第二輪如果擲到 3、7，就取最高的 7，停止續擲。達成值是 <code>10 + 7 + 3 = 20</code>，剛好達到目標值 20，判定成功。</p>
    <p>第一輪全部擲出 1 是 Fumble，達成值固定為 0。沒填目標值時，骰塔只算達成值。</p>
  </div>
</section>`;

export const DX3_GUIDE_CSS = `
  .dx3-practice{margin-top:0}
  .dx3-practice [hidden]{display:none}
  .dx3-practice h2{margin-bottom:.5rem}
  .dx3-practice label+label{display:block;margin-top:.75rem}
  .dx3-practice .hp-fields label+label{margin-top:0}
  .dx3-practice .practice-actions .button{flex:1 1 7rem;width:auto;margin-top:.25rem}
  .dx3-practice button{min-height:2.75rem;font:inherit;font-weight:700}
  #dx3-panel-parameters,#dx3-result li{overflow-wrap:anywhere}
  #dx3-result ol{margin:0;padding:0;list-style:none;max-height:18rem;overflow:auto}
  #dx3-result li{margin:.2rem 0}
  .dx3-practice dialog{width:min(29rem,calc(100% - 2rem));max-height:calc(100% - 2rem);color:inherit;background:#23252b;border:1px solid #646a7d;border-radius:.75rem;padding:1rem}
  .dx3-practice dialog::backdrop{background:#0009}
  .dx3-practice [role="alert"]{color:#ffaaa7;margin:.45rem 0 0}
`;
