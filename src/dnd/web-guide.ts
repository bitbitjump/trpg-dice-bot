export const DND_GUIDE_PATH = "/commands/dnd";

export const DND_PRACTICE = `<section class="practice-room dnd-practice" aria-labelledby="dnd-practice-title">
  <h2 id="dnd-practice-title">練習｜#跑團</h2>
  <noscript><p>練習需要開啟 JavaScript。仍可切到「講解」查看欄位說明。</p></noscript>
  <div data-dnd-practice hidden>
    <div class="practice-results" data-scene-history hidden><ol aria-label="模擬聊天室" aria-live="polite"></ol></div>
    <p class="practice-status" data-scene-prompt>你要調查書桌。GM 說 DC 是 15，你的智力修正 +3、熟練 +2。</p>
    <form id="dnd-command" class="practice-composer">
      <label class="practice-input">斜線指令 <input name="command" placeholder="例：/dd check" maxlength="40" autocomplete="off" spellcheck="false" required aria-describedby="dnd-command-hint"></label>
      <p id="dnd-command-hint" data-command-hint>現在練習 /dd check</p>
      <div class="practice-actions" data-suggestions><button type="button" data-command-suggestion>/dd check</button></div>
      <fieldset data-command-options hidden disabled>
      <div class="hp-fields">
        <label>kind <select name="kind"><option value="check">能力／技能檢定</option><option value="save">豁免檢定</option><option value="attack">攻擊檢定</option><option value="initiative">先攻</option></select></label>
        <label>mode <select name="mode"><option value="normal">普通</option><option value="advantage">優勢</option><option value="disadvantage">劣勢</option></select></label>
        <label>ability <input name="ability" type="number" value="3" step="1" required></label>
        <label>proficiency <input name="proficiency" type="number" value="2" step="1" required></label>
        <label>other <input name="other" type="number" value="0" step="1" required></label>
        <label>dc <input name="dc" type="number" value="15" min="0" step="1"></label>
      </div>
      <p><code>ability</code> 是屬性修正；<code>proficiency</code> 是這次實際加入的熟練加值；其他加減放進 <code>other</code>。</p>
      </fieldset>
      <button type="submit">送出指令</button>
    </form>
    <section id="dnd-panel" class="table-card" aria-labelledby="dnd-panel-title" hidden>
      <h3 id="dnd-panel-title" tabindex="-1">骰塔｜D&D 判定面板</h3>
      <p id="dnd-panel-parameters"></p>
      <div id="dnd-result" role="status" aria-atomic="true"></div>
      <div class="practice-actions"><button class="button" type="button" data-roll>擲骰</button><button class="button secondary practice-secondary" type="button" data-edit>調整數值</button><button class="button secondary practice-secondary" type="button" data-mode>切換優劣勢</button><button class="button secondary" type="button" data-reset>重新練習</button></div>
    </section>
    <p id="dnd-practice-error" role="alert" hidden></p>
    <dialog id="dnd-edit"><form>
      <h3>調整 D&D 判定</h3>
      <div class="hp-fields"><label>屬性修正 <input name="ability" type="number" step="1" required></label><label>熟練加值 <input name="proficiency" type="number" step="1" required></label><label>其他修正 <input name="other" type="number" step="1" required></label><label>DC／AC <input name="dc" type="number" min="0" step="1"></label></div>
      <p id="dnd-edit-error" role="alert" hidden></p>
      <div class="practice-actions"><button class="button" type="submit">確定</button><button class="button secondary" type="button" data-cancel>取消</button></div>
    </form></dialog>
  </div>
</section>
<script type="module" src="${DND_GUIDE_PATH}/practice.js"></script>`;

export const DND_EXPLANATION = `<section class="guide-instructions" aria-labelledby="dnd-how-title">
  <h2 id="dnd-how-title">在 Discord 怎麼填</h2>
  <ol>
    <li>輸入 <code>/dd check</code>。<code>kind</code> 選能力／技能、豁免、攻擊或先攻；沒有選時是能力／技能檢定。</li>
    <li><code>ability</code> 填角色卡上的屬性修正。熟練時把實際熟練加值填入 <code>proficiency</code>；專精時填雙倍後的數字。祝福術、掩護、力竭等其他加減合計放在 <code>other</code>。</li>
    <li><code>mode</code> 選普通、優勢或劣勢。<code>dc</code> 填目標值；攻擊時代表 AC；先攻不需要填。</li>
    <li>送出後按「擲骰」。臨時修改數值或切換優劣勢都會更新原面板，不另刷一則訊息。</li>
  </ol>
  <div class="guide-example"><h3>其他常用指令</h3>
    <p><code>/dd login url:&lt;Google 試算表網址&gt;</code> 綁定「DND 5E 冒險者世界」角卡；接著用 <code>/dd sheet</code> 私密瀏覽能力、豁免、技能、特性與熟練。試算表必須開啟「知道連結的任何人可檢視」。</p>
    <p><code>/dd growth class:法師 level:5 subclass:塑能學派 species:人類 version:2014</code> 會開啟升級面板，只列升到 5 級時新取得的能力、法術位變化與需要選擇的項目。按「調整角色」可修改五個角色欄位，並能原地查看法術、專長與分支。若已綁角卡，省略的欄位會自動預填；<code>species</code> 是可自由輸入的文字欄位，不受內建種族清單限制，<code>/dd build</code> 亦同。</p>
    <p><code>/dd build</code> 保留給既有使用者，用來查看從 1 級累積到指定等級的能力；新的逐級升級流程以 <code>/dd growth</code> 為主。</p>
    <p><code>/dd spell class:法師 level:3 school:塑能</code> 依職業、環級、學派與版次列出法術；<code>/dd spell term:人類定身術</code> 會展開施法時間、射程、構材、持續時間、效果、升環、職業及來源。</p>
    <p><code>/dd feat term:擒抱者</code> 查 2014 SRD 專長；<code>/dd feat category:起源 version:2024</code> 瀏覽新版起源專長。</p>
    <p><code>/dd class term:法師</code>、<code>/dd class term:塑能學派</code>、<code>/dd species term:人類</code>、<code>/dd background term:侍僧</code> 會先顯示精簡卡，再從選單一次查看一個等級或一項特性，避免一次貼出整篇資料。</p>
    <p><code>/dd choose kind:法術 name:火球術</code> 把選擇保存到 Discord 角色設定；也能保存專長、技能、特性／Buff 與職業分支，<code>action</code> 可改成移除。</p>
    <p><code>/dd damage dice:1d8 ability:3</code> 會列出每顆傷害骰與各修正來源。重擊時把 <code>critical</code> 選為是。</p>
    <p><code>/dd death</code> 開啟死亡豁免面板；每次擲骰都在同一則訊息累積成功與失敗。</p>
    <p><code>/dd help term:優勢</code> 查規則。查「種族」「職業」「技能」「法術」等大分類時會先列常見選項；再輸入具體詞條即可開啟精簡卡，世界觀限定內容需主動搜尋。所有種族與長詞條都先顯示短摘要，再從私密面板一次展開一項並返回摘要。生物與玩家物種都能由 DM 開啟私密怪物 HP 面板，選 1–20 級、體魄基準後再按鈕微調或手填；公開按鈕只送出摘要，不會公開血量。預設是 2014 舊版；需要新版時在有 <code>version</code> 的指令選 2024，或在詞條名稱加「2024／新版」。</p>
    <p><a href="/rules?system=dnd">前往 D&D 詞條查詢</a></p>
    <p>角卡只做匿名唯讀匯入；Discord 內的角色選擇保存在你與 Bot 的私訊附件，不會回寫 Google Sheet。</p>
  </div>
</section>`;

export const DND_GUIDE_CSS = `
  .dnd-practice{margin-top:0}.dnd-practice [hidden]{display:none}.dnd-practice label+label{display:block;margin-top:.75rem}
  .dnd-practice .hp-fields label+label{margin-top:0}.dnd-practice .practice-actions .button{flex:1 1 7rem;width:auto;margin-top:.25rem}
  .dnd-practice button,.dnd-practice select{min-height:2.75rem;font:inherit}.dnd-practice select{width:100%;background:#191c22;color:#fff;border:1px solid #646a7d;border-radius:.4rem;padding:.4rem}
  .dnd-practice dialog{width:min(29rem,calc(100% - 2rem));color:inherit;background:#23252b;border:1px solid #646a7d;border-radius:.75rem;padding:1rem}.dnd-practice dialog::backdrop{background:#0009}
  .dnd-practice [role="alert"]{color:#ffaaa7}.dnd-practice #dnd-result{white-space:pre-line;line-height:1.55}
`;
