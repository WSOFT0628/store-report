/*
 * 勤務規範編輯器 v8.8.0（位置：更多 → 勤務規範）
 * --------------------------------------------------------------
 * 在畫面上修改「勤務規範」：科目順序、編號、班別、哪些門市要做、哪幾天做、
 * 要回報的項目、現場提醒、自訂欄位、複製格式、版本與生效日。
 *
 * - 修改先放在編輯中的副本，按「儲存並同步」才寫入 shopee_duty_rules_v1，
 *   並跟著 Supabase 同步到所有裝置。
 * - 只有管理員（或未登入的本機／試用空間）可以修改；其他帳號只能查看與試算。
 * - 規範資料格式與 js/duty-rules.js 相同；新增的科目會標記 custom:true，
 *   回報頁會自動產生該科目的卡片。
 * 載入順序：js/duty-rules.js 之後。
 */
'use strict';

const RE = {
  rules: null,        // 編輯中的副本
  dirty: false,
  versionId: '',
  view: 'list',       // list | edit
  subjectId: '',
  trial: { store: '', shift: '早', date: '' },
  storeSearch: ''
};

const RE_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const RE_BUILTIN_TOKENS = ['店名', '門市全名', '班別', '日期', '編號', '科目', '項目清單', 'HD櫃位'];

function reEsc(text) { return String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
function reClone(value) { return JSON.parse(JSON.stringify(value)); }
function reToday() { return typeof formatDateISO === 'function' ? formatDateISO(new Date()) : new Date().toISOString().slice(0, 10); }
function reRandom() { return Math.random().toString(36).slice(2, 7); }

function reCanEdit() {
  if (window.IS_TRIAL_PROFILE) return true;
  try { return !storeV8Member || storeV8Member.role === 'admin'; } catch { return true; }
}

function reLoad() {
  RE.rules = reClone(DutyRules.read());
  RE.dirty = false;
  const active = DutyRules.versionForDate(reToday());
  const latest = [...RE.rules.versions].sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom))).pop();
  if (!RE.rules.versions.some(v => v.id === RE.versionId)) RE.versionId = (active || latest).id;
}

function reVersion() { return RE.rules.versions.find(v => v.id === RE.versionId) || RE.rules.versions[0]; }
function reSubject() { return reVersion().subjects.find(s => s.id === RE.subjectId) || null; }
function reMark() { RE.dirty = true; reRenderSaveBar(); }

function reVersionStatus(version) {
  const active = DutyRules.versionForDate(reToday());
  if (active && active.id === version.id) return { text: '使用中', cls: 'on' };
  if (String(version.effectiveFrom) > reToday()) return { text: '已排程', cls: 'next' };
  return { text: '舊版', cls: 'old' };
}

function reDateText(date) { return /^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? String(date).replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1/$2/$3') : '未設定'; }

// ---------- 門市 ----------
function reActiveStores() {
  return (typeof storesData !== 'undefined' ? storesData : []).filter(store => store.status !== 'closed');
}

function reAllTags() {
  const tags = new Set();
  reActiveStores().forEach(store => (store.tags || []).forEach(tag => tags.add(tag)));
  reVersion().subjects.forEach(s => (s.scope?.tags || []).forEach(tag => tags.add(tag)));
  return [...tags].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
}

// 只看「門市範圍」的符合門市（不看班別與星期）
function reScopeStores(subject) {
  const probe = { ...subject, shifts: null, days: null, enabled: true };
  const date = reToday();
  return reActiveStores().filter(store => {
    try {
      const shift = (subject.shifts || ['早'])[0];
      const ctx = DutyRules.context(store.name, shift, { _storeRuleDate: date });
      if (probe.scope?.mode === 'items') return ['早', '晚'].some(sh => DutyRules.applies(probe, DutyRules.context(store.name, sh, { _storeRuleDate: date })));
      return DutyRules.applies(probe, ctx);
    } catch { return false; }
  });
}

function reShortName(name) { return String(name || '').replace(/-?智取店$/u, ''); }

// ---------- 摘要文字 ----------
function reShiftText(subject) {
  const shifts = subject.shifts || ['早', '晚'];
  return shifts.length === 1 ? `${shifts[0]}班` : '早＋晚';
}

function reWhenText(when) {
  if (!when) return '';
  const parts = [];
  if (when.tags?.length) parts.push(`有「${when.tags.join('／')}」`);
  if (when.notTags?.length) parts.push(`「${when.notTags.join('／')}」不顯示`);
  if (when.shifts?.length) parts.push(`${when.shifts.join('／')}班`);
  if (when.days?.length) parts.push(`週${when.days.map(d => RE_WEEKDAYS[d]).join('、')}`);
  if (when.positive?.length) parts.push('數值大於 0 時');
  return parts.join('・');
}

function reScopeText(subject) {
  const scope = subject.scope || { mode: 'all' };
  const count = reScopeStores(subject).length;
  let text = '全部門市';
  if (scope.mode === 'tags') text = `標籤「${(scope.tags || []).join('／') || '未選'}」· ${count} 家`;
  if (scope.mode === 'stores') text = `指定 ${count} 家`;
  if (scope.mode === 'items') text = `依項目條件 · ${count} 家`;
  if (scope.excludeTags?.length) text += `（排除 ${scope.excludeTags.join('／')}）`;
  const extras = [];
  if (subject.days?.length) extras.push(`週${subject.days.map(d => RE_WEEKDAYS[d]).join('、')}`);
  const items = (subject.items || []).length;
  if (items) extras.push(`${items} 項`);
  if (subject.auto?.length) extras.push('有自動帶值');
  return [text, ...extras].join(' · ');
}

// ---------- 畫面 ----------
function reRoot() { return document.getElementById('duty-rules-editor'); }

function renderDutyRulesEditor() {
  const root = reRoot();
  if (!root || !window.DutyRules) return;
  if (!RE.rules) reLoad();
  if (RE.view === 'edit' && !reSubject()) RE.view = 'list';
  root.innerHTML = RE.view === 'edit' ? reEditHtml() : reListHtml();
  root.dataset.view = RE.view;
  reRenderSaveBar();
  if (RE.view === 'list') reRenderTrial();
  if (RE.view === 'edit') rePreview();
}

function reListHtml() {
  const version = reVersion();
  const status = reVersionStatus(version);
  const canEdit = reCanEdit();
  const versions = [...RE.rules.versions].sort((a, b) => String(b.effectiveFrom).localeCompare(String(a.effectiveFrom)));
  const storeOptions = reActiveStores().map(store => `<option value="${reEsc(store.name)}">`).join('');
  return `
  <p class="re-intro">科目順序、要拍的項目、哪些門市要做、複製出去的格式，都在這裡改。存檔後所有裝置會同步。</p>
  ${canEdit ? '' : '<div class="re-readonly">🔒 只有管理員可以修改勤務規範，你可以查看和試算。</div>'}
  <section class="re-card re-version">
    <div class="re-version-top">
      <div><span class="re-eyebrow">正在檢視的版本</span>
        <div class="re-version-name">${reEsc(version.name || version.id)}</div>
        <div class="re-version-sub">生效日 ${reDateText(version.effectiveFrom)} · ${version.subjects.length} 個科目</div></div>
      <span class="re-pill re-pill-${status.cls}">${status.text}</span>
    </div>
    ${versions.length > 1 ? `<label class="re-label" for="re-version-select">切換版本</label>
      <select id="re-version-select" onchange="reSelectVersion(this.value)">${versions.map(v => `<option value="${reEsc(v.id)}"${v.id === version.id ? ' selected' : ''}>${reEsc(v.name || v.id)}（${reDateText(v.effectiveFrom)}・${reVersionStatus(v).text}）</option>`).join('')}</select>` : ''}
    ${canEdit ? `<div class="re-btn-row">
      <button type="button" onclick="reOpenVersionSheet('copy')">複製成新版本</button>
      <button type="button" onclick="reOpenVersionSheet('edit')">版本名稱與生效日</button>
    </div>` : ''}
  </section>

  <section class="re-card re-trial">
    <h3 class="re-h">試算：這家店這一班要做什麼？</h3>
    <div class="re-trial-grid">
      <div><label class="re-label" for="re-trial-store">門市</label><input id="re-trial-store" list="re-store-list" value="${reEsc(RE.trial.store)}" placeholder="輸入店名" oninput="RE.trial.store=this.value;reRenderTrial()"><datalist id="re-store-list">${storeOptions}</datalist></div>
      <div><label class="re-label" for="re-trial-date">日期</label><input id="re-trial-date" type="date" value="${reEsc(RE.trial.date || reToday())}" onchange="RE.trial.date=this.value;reRenderTrial()"></div>
    </div>
    <div class="re-seg" role="group" aria-label="班別">${['早', '晚'].map(sh => `<button type="button" class="${RE.trial.shift === sh ? 'on' : ''}" onclick="RE.trial.shift='${sh}';renderDutyRulesEditor()">${sh}班</button>`).join('')}</div>
    <div id="re-trial-result" class="re-trial-result" aria-live="polite"></div>
  </section>

  <div class="re-list-head"><h3 class="re-h">科目順序</h3><span>${version.subjects.length} 科</span></div>
  <div class="re-subjects">
    ${version.subjects.map((subject, index) => `
      <div class="re-subject${subject.enabled === false ? ' off' : ''}">
        <button type="button" class="re-subject-main" onclick="reOpenSubject('${reEsc(subject.id)}')">
          <span class="re-no">${reEsc(subject.no)}</span>
          <span class="re-subject-text"><b>${reEsc(subject.title)}</b>
            <small>${reShiftText(subject)}${subject.enabled === false ? ' · 已停用' : ''} · ${reEsc(reScopeText(subject))}</small></span>
          <span class="re-chev" aria-hidden="true">›</span>
        </button>
        ${canEdit ? `<div class="re-move">
          <button type="button" aria-label="往上移" onclick="reMove(${index},-1)" ${index === 0 ? 'disabled' : ''}>▲</button>
          <button type="button" aria-label="往下移" onclick="reMove(${index},1)" ${index === version.subjects.length - 1 ? 'disabled' : ''}>▼</button>
        </div>` : ''}
      </div>`).join('')}
  </div>
  ${canEdit ? `<button type="button" class="re-add" onclick="reAddSubject()">＋ 新增科目</button>
  <details class="re-danger-zone"><summary>進階</summary>
    <p>把正在檢視的版本恢復成 2026/12 公司公告的內容（科目、項目、格式全部重設）。</p>
    <button type="button" class="re-danger" onclick="reResetVersion()">恢復成公司公告內容</button>
    ${RE.rules.versions.length > 1 ? '<button type="button" class="re-danger" onclick="reDeleteVersion()">刪除這個版本</button>' : ''}
  </details>` : ''}`;
}

function reRenderTrial() {
  const box = document.getElementById('re-trial-result');
  if (!box) return;
  const name = RE.trial.store.trim();
  const store = reActiveStores().find(s => getStoreNameIdentity(s.name) === getStoreNameIdentity(name)) ||
    (name ? reActiveStores().find(s => s.name.includes(name)) : null);
  if (!store) { box.innerHTML = name ? '<span class="re-muted">找不到這家門市（或已停用）。</span>' : '<span class="re-muted">輸入店名，馬上看到要做哪些科目。</span>'; return; }
  const date = RE.trial.date || reToday();
  const ctx = DutyRules.context(store.name, RE.trial.shift, { _storeRuleDate: date });
  const version = reVersion();
  const effective = DutyRules.versionForDate(date);
  const subjects = version.subjects.filter(subject => DutyRules.applies(subject, ctx));
  const skipped = version.subjects.filter(subject => !subjects.includes(subject) && subject.enabled !== false && (!subject.shifts || subject.shifts.includes(RE.trial.shift)));
  const note = effective && effective.id !== version.id ? `<div class="re-note">⚠️ ${reDateText(date)} 實際套用的是「${reEsc(effective.name || effective.id)}」，下面是正在檢視版本的結果。</div>` : '';
  box.innerHTML = `${note}<div class="re-trial-head"><b>${reEsc(reShortName(store.name))}${RE.trial.shift}班</b> 共 ${subjects.length} 科</div>
    <div class="re-trial-chips">${subjects.map(s => `<span><b>${reEsc(s.no)}</b>${reEsc(s.title)}</span>`).join('')}</div>
    ${skipped.length ? `<div class="re-muted">不用做：${skipped.map(s => `${reEsc(s.no)} ${reEsc(s.title)}`).join('、')}</div>` : ''}
    <div class="re-muted">門市標籤：${(ctx.tags || []).map(reEsc).join('、') || '無'}</div>`;
}

// ---------- 編輯單一科目 ----------
function reEditHtml() {
  const subject = reSubject();
  const canEdit = reCanEdit();
  const dis = canEdit ? '' : ' disabled';
  const scope = subject.scope || { mode: 'all' };
  const shifts = subject.shifts || ['早', '晚'];
  const shiftKey = shifts.length === 1 ? shifts[0] : 'both';
  const matched = reScopeStores(subject);
  const tags = reAllTags();
  const fields = Object.entries(subject.fields || {});
  const tokens = [...RE_BUILTIN_TOKENS, ...fields.map(([name]) => name)];
  const isRetiredCard = !subject.custom && !document.getElementById(`card_${subject.id}`);
  return `
  <div class="re-edit-bar">
    <button type="button" class="re-back" onclick="reBackToList()">‹ 勤務規範</button>
    <span class="re-edit-id">${subject.custom ? '自訂科目' : `系統科目 ${reEsc(subject.id)}`}</span>
  </div>
  ${canEdit ? '' : '<div class="re-readonly">🔒 只有管理員可以修改。</div>'}
  ${isRetiredCard ? '<div class="re-note">⚠️ 回報頁找不到這個科目的卡片，可能不會顯示。</div>' : ''}

  <section class="re-card">
    <div class="re-title-grid">
      <div><label class="re-label" for="re-no">編號</label><input id="re-no" value="${reEsc(subject.no)}" oninput="reSet('no',this.value)"${dis}></div>
      <div><label class="re-label" for="re-title">科目名稱</label><input id="re-title" value="${reEsc(subject.title)}" oninput="reSet('title',this.value)"${dis}></div>
    </div>
    <label class="re-label">班別</label>
    <div class="re-seg" role="group" aria-label="班別">
      ${[['早', '早班'], ['晚', '晚班'], ['both', '早＋晚']].map(([key, label]) => `<button type="button" class="${shiftKey === key ? 'on' : ''}" onclick="reSetShift('${key}')"${dis}>${label}</button>`).join('')}
    </div>
    <label class="re-switch"><input type="checkbox" ${subject.enabled === false ? '' : 'checked'} onchange="reSet('enabled',this.checked)"${dis}><span>啟用這個科目</span></label>
    <label class="re-switch"><input type="checkbox" ${subject.photoOnly ? 'checked' : ''} onchange="reSet('photoOnly',this.checked)"${dis}><span>只拍照（不放進完整回報，單獨複製）</span></label>
  </section>

  <section class="re-card">
    <h3 class="re-h">哪些門市要做</h3>
    <div class="re-seg re-seg-wrap" role="group" aria-label="門市範圍">
      ${[['all', '全部門市'], ['tags', '依門市標籤'], ['stores', '手動指定'], ...(scope.mode === 'items' ? [['items', '依項目條件']] : [])].map(([mode, label]) => `<button type="button" class="${scope.mode === mode ? 'on' : ''}" onclick="reSetScopeMode('${mode}')"${dis}>${label}</button>`).join('')}
    </div>
    ${scope.mode === 'tags' ? `<p class="re-help">門市資料裡有這些標籤的店要做（任一個符合即可）：</p>
      <div class="re-chips">${tags.map(tag => `<button type="button" class="re-chip${(scope.tags || []).includes(tag) ? ' on' : ''}" onclick="reToggleList('scope.tags','${reEsc(tag)}')"${dis}>${reEsc(tag)}</button>`).join('')}</div>` : ''}
    ${scope.mode === 'stores' ? `<input class="re-search" placeholder="搜尋門市" value="${reEsc(RE.storeSearch)}" oninput="RE.storeSearch=this.value;reRenderStorePicker()">
      <div id="re-store-picker" class="re-store-picker">${reStorePickerHtml(subject, dis)}</div>` : ''}
    ${scope.mode === 'items' ? '<p class="re-help">有任一項目符合條件的門市才會出現這一科（例：單店作業）。條件在下方每個項目設定。</p>' : ''}
    ${scope.mode !== 'stores' ? `<details class="re-sub"><summary>排除標籤${scope.excludeTags?.length ? `（${scope.excludeTags.length}）` : ''}</summary>
      <div class="re-chips">${tags.map(tag => `<button type="button" class="re-chip re-chip-x${(scope.excludeTags || []).includes(tag) ? ' on' : ''}" onclick="reToggleList('scope.excludeTags','${reEsc(tag)}')"${dis}>${reEsc(tag)}</button>`).join('')}</div></details>` : ''}
    <div class="re-matched"><b>目前符合 ${matched.length} 家</b> <span class="re-muted">（依最新門市資料）</span>
      <div class="re-matched-list">${matched.map(s => reEsc(reShortName(s.name))).join('、') || '—'}</div></div>
  </section>

  <section class="re-card">
    <h3 class="re-h">哪幾天要做</h3>
    <div class="re-seg" role="group" aria-label="星期">
      <button type="button" class="${subject.days?.length ? '' : 'on'}" onclick="reSetDays(null)"${dis}>每天</button>
      <button type="button" class="${subject.days?.length ? 'on' : ''}" onclick="reSetDays([0])"${dis}>指定星期</button>
    </div>
    ${subject.days?.length ? `<div class="re-chips re-days">${RE_WEEKDAYS.map((d, i) => `<button type="button" class="re-chip${subject.days.includes(i) ? ' on' : ''}" onclick="reToggleDay(${i})"${dis}>週${d}</button>`).join('')}</div>` : ''}
  </section>

  <section class="re-card">
    <h3 class="re-h">要回報的項目</h3>
    <div class="re-items">${(subject.items || []).map((it, i) => `
      <div class="re-item">
        <span class="re-item-no">（${i + 1}）</span>
        <input value="${reEsc(it.label)}" aria-label="項目名稱" oninput="reSetItem(${i},'label',this.value)"${dis}>
        <select aria-label="項目類型" onchange="reSetItem(${i},'type',this.value)"${dis}><option value="photo"${it.type !== 'check' ? ' selected' : ''}>照片</option><option value="check"${it.type === 'check' ? ' selected' : ''}>勾選</option></select>
        <button type="button" class="re-flag${it.important ? ' on' : ''}" title="重要（前面加 ‼️）" aria-label="重要" onclick="reSetItem(${i},'important',${!it.important})"${dis}>‼️</button>
        ${canEdit ? `<button type="button" class="re-x" aria-label="刪除項目" onclick="reRemove('items',${i})">✕</button>` : ''}
        ${it.when ? `<div class="re-cond">條件：${reEsc(reWhenText(it.when))}</div>` : ''}
      </div>`).join('') || '<p class="re-muted">沒有項目。</p>'}</div>
    ${canEdit ? '<button type="button" class="re-add-sm" onclick="reAddItem()">＋ 新增項目</button>' : ''}
  </section>

  <section class="re-card">
    <h3 class="re-h">現場提醒</h3>
    <p class="re-help">顯示在科目上方，不會複製到回報內容。可以用 {HD櫃位} 這類欄位。</p>
    ${(subject.warnings || []).map((w, i) => `<div class="re-item re-item-warn">
      <input value="${reEsc(w.text)}" aria-label="提醒內容" oninput="reSetWarning(${i},this.value)"${dis}>
      ${canEdit ? `<button type="button" class="re-x" aria-label="刪除提醒" onclick="reRemove('warnings',${i})">✕</button>` : ''}
      ${w.when ? `<div class="re-cond">顯示時機：${reEsc(reWhenText(w.when))}</div>` : ''}</div>`).join('')}
    ${canEdit ? '<button type="button" class="re-add-sm" onclick="reAddWarning()">＋ 新增提醒</button>' : ''}
  </section>

  <section class="re-card">
    <h3 class="re-h">要填的欄位</h3>
    <div class="re-fields">${fields.map(([name, f]) => f.custom ? `
      <div class="re-item re-field">
        <input value="${reEsc(name)}" aria-label="欄位名稱" onchange="reRenameField('${reEsc(name)}',this.value)"${dis}>
        <select aria-label="欄位類型" onchange="reSetField('${reEsc(name)}','kind',this.value)"${dis}>${[['number', '數字'], ['text', '文字'], ['time', '時間']].map(([k, l]) => `<option value="${k}"${(f.kind || 'text') === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <input class="re-def" value="${reEsc(f.def ?? '')}" placeholder="預設值" aria-label="預設值" oninput="reSetField('${reEsc(name)}','def',this.value)"${dis}>
        ${canEdit ? `<button type="button" class="re-x" aria-label="刪除欄位" onclick="reRemoveField('${reEsc(name)}')">✕</button>` : ''}
      </div>` : `<span class="re-sysfield" title="${f.calc ? '自動計算' : `回報頁欄位 ${reEsc(f.id)}`}">${reEsc(name)}${f.calc ? ' · 自動計算' : ''}</span>`).join('')}</div>
    ${canEdit ? '<button type="button" class="re-add-sm" onclick="reAddField()">＋ 新增欄位（顯示在這一科的卡片上）</button>' : ''}
  </section>

  ${reCardInputsHtml(subject, dis)}

  <section class="re-card">
    <h3 class="re-h">複製格式</h3>
    <p class="re-help">{欄位} 會換成填的值。</p>
    <label class="re-label" for="re-header">開頭（單科複製時用）</label>
    <input id="re-header" value="${reEsc(subject.header || '{店名}{班別}班')}" oninput="reSet('header',this.value);rePreview()" onfocus="RE.lastTpl=this"${dis}>
    <label class="re-label" for="re-template">內容</label>
    <textarea id="re-template" rows="8" oninput="reSet('template',this.value);rePreview()" onfocus="RE.lastTpl=this"${dis}>${reEsc(subject.template || '')}</textarea>
    ${canEdit ? `<div class="re-tokens"><span>插入：</span>${tokens.map(t => `<button type="button" onclick="reInsertToken('${reEsc(t)}')">${reEsc(t)}</button>`).join('')}</div>` : ''}
    <div class="re-preview-head"><b>預覽</b><span id="re-preview-src" class="re-muted"></span></div>
    <pre id="re-preview" class="re-preview"></pre>
  </section>

  ${subject.auto?.length ? `<section class="re-card"><h3 class="re-h">自動帶值</h3>${subject.auto.map(a => `<p class="re-muted">${reEsc(reWhenText(a.when))}：自動帶入${a.set?.c8_lock_type === 'none' ? '「無寄件櫃」' : '固定值'}${a.lock ? '並鎖定' : ''}</p>`).join('')}</section>` : ''}

  ${canEdit ? `<div class="re-edit-danger">${subject.custom
    ? '<button type="button" class="re-danger" onclick="reDeleteSubject()">刪除這個科目</button>'
    : `<button type="button" class="re-danger" onclick="reSet('enabled',${subject.enabled === false});renderDutyRulesEditor()">${subject.enabled === false ? '重新啟用這個科目' : '停用這個科目'}</button><p class="re-muted">系統科目不能刪除，以免舊報表讀不到；不用時請停用。</p>`}</div>` : ''}`;
}

// 回報卡片上原有的輸入欄位：可以設定這個版本要不要顯示（資料保留）
function reCardInputs(subject) {
  const card = document.getElementById(`card_${subject.id}`);
  if (!card || subject.custom) return [];
  return [...card.querySelectorAll('input[id], select[id], textarea[id]')]
    .filter(el => !el.closest('.duty-rule-panel, .subject-confirm-row') && el.type !== 'hidden' && el.type !== 'file')
    .map(el => {
      let label = el.closest('.row > div')?.querySelector('label')?.textContent || '';
      if (!label && el.previousElementSibling?.tagName === 'LABEL') label = el.previousElementSibling.textContent;
      if (!label && el.type === 'checkbox') label = el.parentElement?.querySelector(`label[for="${el.id}"]`)?.textContent || '';
      const td = el.closest('td');
      if (!label && td) {
        const tr = td.parentElement;
        const head = td.closest('table')?.querySelectorAll('th')[[...tr.children].indexOf(td)]?.textContent || '';
        label = `${tr.children[0]?.textContent || ''} ${head}`;
      }
      label = (label || el.placeholder || el.id).replace(/\s+/g, ' ').replace(/[🚚]/gu, '').trim();
      const hiddenBy = (subject.hideInputs || []).filter(id => id === el.id || document.getElementById(id)?.contains(el));
      return { id: el.id, label, hidden: hiddenBy.length > 0, hiddenBy };
    });
}

function reCardInputsHtml(subject, dis) {
  const inputs = reCardInputs(subject);
  if (!inputs.length) return '';
  const shown = inputs.filter(i => !i.hidden).length;
  return `<section class="re-card">
    <h3 class="re-h">卡片上的輸入欄位</h3>
    <p class="re-help">公司暫時不用的欄位可以關掉，已填的資料會保留；舊版本的日期照樣顯示。目前顯示 ${shown} / ${inputs.length} 個。</p>
    <div class="re-inputs">${inputs.map(i => `<label class="re-switch re-input-row${i.hidden ? ' off' : ''}"><input type="checkbox" ${i.hidden ? '' : 'checked'} onchange="reToggleInput('${reEsc(i.id)}',this.checked)"${dis}><span>${reEsc(i.label)}</span></label>`).join('')}</div>
  </section>`;
}

function reToggleInput(id, show) {
  if (!reGuard()) return;
  const subject = reSubject();
  const input = reCardInputs(subject).find(i => i.id === id);
  let list = subject.hideInputs || [];
  if (show) list = list.filter(x => !(input?.hiddenBy || []).includes(x));
  else list = [...new Set([...list, id])];
  if (list.length) subject.hideInputs = list; else delete subject.hideInputs;
  reMark(); renderDutyRulesEditor();
}

function reStorePickerHtml(subject, dis = '') {
  const picked = new Set((subject.scope?.stores || []).map(name => getStoreNameIdentity(name)));
  const q = RE.storeSearch.trim();
  const list = reActiveStores().filter(store => !q || store.name.includes(q));
  return list.map(store => `<label class="re-store"><input type="checkbox" ${picked.has(getStoreNameIdentity(store.name)) ? 'checked' : ''} onchange="reToggleStore('${reEsc(store.name)}',this.checked)"${dis}><span>${reEsc(reShortName(store.name))}</span></label>`).join('') || '<p class="re-muted">找不到門市。</p>';
}
function reRenderStorePicker() { const box = document.getElementById('re-store-picker'); if (box) box.innerHTML = reStorePickerHtml(reSubject(), reCanEdit() ? '' : ' disabled'); }

function rePreview() {
  const subject = reSubject();
  const out = document.getElementById('re-preview');
  if (!subject || !out) return;
  let shop = '', shift = (subject.shifts || ['早'])[0], data = {}, source = '空白範例資料';
  try {
    const draft = readCurrentDraftObject();
    if (draft.shopName) { shop = draft.shopName; shift = draft.shift || shift; data = draft; source = `使用回報頁目前資料：${reShortName(shop)}${shift}班`; }
  } catch { /* 沒有草稿 */ }
  if (!shop) {
    const store = reScopeStores(subject)[0] || reActiveStores()[0];
    shop = store?.name || '';
    data = { shopName: shop, shift };
    source = `以 ${reShortName(shop)}${shift}班、空白欄位示範`;
  }
  try {
    const ctx = DutyRules.context(shop, shift, { ...data, shopName: shop, shift, _storeRuleDate: reToday() });
    const header = DutyRules.render(subject.header || '{店名}{班別}班', subject, ctx);
    const body = DutyRules.render(subject.template || '', subject, ctx);
    out.textContent = `${header}\n${body}`.trim();
  } catch (error) { out.textContent = `預覽失敗：${error.message}`; }
  const src = document.getElementById('re-preview-src');
  if (src) src.textContent = source;
}

// ---------- 儲存列 ----------
function reRenderSaveBar() {
  let bar = document.getElementById('re-savebar');
  const root = reRoot();
  if (!root) return;
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 're-savebar';
    bar.className = 're-savebar';
    root.insertAdjacentElement('afterend', bar);
  }
  bar.hidden = !RE.dirty;
  bar.innerHTML = RE.dirty ? `<span>有尚未儲存的修改</span><button type="button" onclick="reDiscard()">放棄</button><button type="button" class="re-primary" onclick="reSave()">儲存並同步</button>` : '';
}

function reValidate() {
  const problems = [];
  RE.rules.versions.forEach(version => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(version.effectiveFrom))) problems.push(`版本「${version.name}」沒有生效日`);
    version.subjects.forEach(s => {
      if (!String(s.title || '').trim()) problems.push(`版本「${version.name}」有科目沒有名稱`);
      if (!(s.shifts || []).length) problems.push(`科目「${s.title}」沒有選班別`);
    });
  });
  const dates = RE.rules.versions.map(v => v.effectiveFrom);
  if (new Set(dates).size !== dates.length) problems.push('有兩個版本的生效日相同');
  return problems;
}

function reSave() {
  if (!reCanEdit()) return showToast('🔒 只有管理員可以修改勤務規範。');
  const problems = reValidate();
  if (problems.length) return showToast(`⚠️ ${problems[0]}`, 4500);
  DutyRules.save(reClone(RE.rules));
  RE.dirty = false;
  DutyRules.refresh();
  if (typeof syncSupabaseNow === 'function' && window.STORE_V8_CONNECTED) syncSupabaseNow({}).catch(() => {});
  reRenderSaveBar();
  if (RE.view === 'list') renderDutyRulesEditor();
  showToast('✅ 勤務規範已儲存，會同步到所有裝置。');
}

async function reDiscard() {
  if (!await showAppConfirm({ title: '放棄修改', message: '還沒儲存的修改都會還原。', confirmText: '放棄修改', danger: true, icon: '↩' })) return;
  reLoad();
  RE.view = 'list';
  renderDutyRulesEditor();
}

// ---------- 修改動作 ----------
function reGuard() { if (!reCanEdit()) { showToast('🔒 只有管理員可以修改勤務規範。'); return false; } return true; }

function reSet(key, value) {
  if (!reGuard()) return;
  const subject = reSubject();
  if (key === 'enabled') { if (value) delete subject.enabled; else subject.enabled = false; }
  else if (key === 'photoOnly') { if (value) subject.photoOnly = true; else delete subject.photoOnly; }
  else subject[key] = value;
  reMark();
}

function reSetShift(key) {
  if (!reGuard()) return;
  reSubject().shifts = key === 'both' ? ['早', '晚'] : [key];
  reMark(); renderDutyRulesEditor();
}

function reSetScopeMode(mode) {
  if (!reGuard()) return;
  const subject = reSubject();
  const old = subject.scope || {};
  subject.scope = { mode };
  if (mode === 'tags') subject.scope.tags = old.tags || [];
  if (mode === 'stores') subject.scope.stores = old.stores || reScopeStores({ ...subject, scope: old }).map(s => s.name);
  if (old.excludeTags?.length && mode !== 'stores') subject.scope.excludeTags = old.excludeTags;
  reMark(); renderDutyRulesEditor();
}

function reToggleList(path, value) {
  if (!reGuard()) return;
  const subject = reSubject();
  const key = path.split('.')[1];
  subject.scope ||= { mode: 'all' };
  const list = new Set(subject.scope[key] || []);
  list.has(value) ? list.delete(value) : list.add(value);
  subject.scope[key] = [...list];
  if (!subject.scope[key].length && key === 'excludeTags') delete subject.scope.excludeTags;
  reMark(); renderDutyRulesEditor();
}

function reToggleStore(name, checked) {
  if (!reGuard()) return;
  const subject = reSubject();
  const id = getStoreNameIdentity(name);
  const list = (subject.scope.stores || []).filter(n => getStoreNameIdentity(n) !== id);
  if (checked) list.push(name);
  subject.scope.stores = list;
  reMark();
  const matched = document.querySelector('#duty-rules-editor .re-matched');
  if (matched) { const m = reScopeStores(subject); matched.innerHTML = `<b>目前符合 ${m.length} 家</b> <span class="re-muted">（依最新門市資料）</span><div class="re-matched-list">${m.map(s => reEsc(reShortName(s.name))).join('、') || '—'}</div>`; }
}

function reSetDays(days) {
  if (!reGuard()) return;
  const subject = reSubject();
  if (days) subject.days = days; else delete subject.days;
  reMark(); renderDutyRulesEditor();
}

function reToggleDay(day) {
  if (!reGuard()) return;
  const subject = reSubject();
  const set = new Set(subject.days || []);
  set.has(day) ? set.delete(day) : set.add(day);
  subject.days = [...set].sort();
  if (!subject.days.length) delete subject.days;
  reMark(); renderDutyRulesEditor();
}

function reSetItem(index, key, value) {
  if (!reGuard()) return;
  const it = reSubject().items[index];
  if (key === 'important') { if (value) it.important = true; else delete it.important; reMark(); renderDutyRulesEditor(); return; }
  it[key] = value;
  reMark();
}

function reAddItem() {
  if (!reGuard()) return;
  const subject = reSubject();
  subject.items ||= [];
  subject.items.push({ key: `i${Date.now().toString(36)}`, label: '新項目', type: 'photo' });
  reMark(); renderDutyRulesEditor();
  const inputs = document.querySelectorAll('#duty-rules-editor .re-items .re-item input');
  inputs[inputs.length - 1]?.select();
}

function reRemove(list, index) {
  if (!reGuard()) return;
  reSubject()[list].splice(index, 1);
  reMark(); renderDutyRulesEditor();
}

function reSetWarning(index, text) { if (!reGuard()) return; reSubject().warnings[index].text = text; reMark(); }
function reAddWarning() { if (!reGuard()) return; const s = reSubject(); s.warnings ||= []; s.warnings.push({ text: '‼️' }); reMark(); renderDutyRulesEditor(); }

function reAddField() {
  if (!reGuard()) return;
  const subject = reSubject();
  subject.fields ||= {};
  let n = 1;
  while (subject.fields[`新欄位${n}`]) n++;
  subject.fields[`新欄位${n}`] = { id: `dx_${subject.id}_${reRandom()}`, def: '', custom: true, kind: 'number' };
  reMark(); renderDutyRulesEditor();
}

function reRenameField(oldName, newName) {
  if (!reGuard()) return;
  const subject = reSubject();
  newName = String(newName || '').trim().replace(/[{}|]/g, '');
  if (!subject.fields?.[oldName]) return;
  if (!newName || newName === oldName) return renderDutyRulesEditor();
  if (subject.fields[newName] || RE_BUILTIN_TOKENS.includes(newName)) { showToast('⚠️ 欄位名稱重複了。'); return renderDutyRulesEditor(); }
  subject.fields = Object.fromEntries(Object.entries(subject.fields).map(([k, v]) => [k === oldName ? newName : k, v]));
  const swap = text => String(text || '').split(`{${oldName}}`).join(`{${newName}}`);
  subject.template = swap(subject.template);
  subject.header = swap(subject.header);
  reMark(); renderDutyRulesEditor();
}

function reSetField(name, key, value) { if (!reGuard()) return; reSubject().fields[name][key] = value; reMark(); if (key === 'def') rePreview(); }

async function reRemoveField(name) {
  if (!reGuard()) return;
  if (!await showAppConfirm({ title: '刪除欄位', message: `刪除「${name}」後，格式裡的 {${name}} 會變成原樣文字，已填的舊資料不受影響。`, confirmText: '刪除', danger: true, icon: '🗑️' })) return;
  delete reSubject().fields[name];
  reMark(); renderDutyRulesEditor();
}

function reInsertToken(token) {
  if (!reGuard()) return;
  const target = RE.lastTpl && document.body.contains(RE.lastTpl) ? RE.lastTpl : document.getElementById('re-template');
  if (!target) return;
  const text = `{${token}}`;
  const start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  target.value = target.value.slice(0, start) + text + target.value.slice(end);
  target.focus();
  target.setSelectionRange(start + text.length, start + text.length);
  reSet(target.id === 're-header' ? 'header' : 'template', target.value);
  rePreview();
}

function reMove(index, delta) {
  if (!reGuard()) return;
  const list = reVersion().subjects;
  const target = index + delta;
  if (target < 0 || target >= list.length) return;
  [list[index], list[target]] = [list[target], list[index]];
  reMark(); renderDutyRulesEditor();
}

function reAddSubject() {
  if (!reGuard()) return;
  const version = reVersion();
  const numbers = version.subjects.map(s => parseInt(s.no, 10)).filter(Number.isFinite);
  const subject = {
    id: `x${Date.now().toString(36)}`, custom: true, no: String((numbers.length ? Math.max(...numbers) : 0) + 1), title: '新科目',
    shifts: ['早', '晚'], scope: { mode: 'all' }, items: [], fields: {},
    header: '⬆️{店名}{班別}班', template: '{編號}{科目}\n{項目清單}'
  };
  version.subjects.push(subject);
  reMark();
  reOpenSubject(subject.id);
  document.getElementById('re-title')?.select();
}

async function reDeleteSubject() {
  if (!reGuard()) return;
  const subject = reSubject();
  if (!await showAppConfirm({ title: '刪除科目', message: `刪除「${subject.no} ${subject.title}」？按「儲存並同步」後才會生效。`, confirmText: '刪除', danger: true, icon: '🗑️' })) return;
  const version = reVersion();
  version.subjects = version.subjects.filter(s => s.id !== subject.id);
  reMark();
  reBackToList();
}

function reOpenSubject(id) {
  RE.subjectId = id;
  RE.view = 'edit';
  RE.storeSearch = '';
  renderDutyRulesEditor();
  document.getElementById('rules-tab')?.scrollIntoView({ block: 'start' });
  window.scrollTo({ top: 0 });
}

function reBackToList() { RE.view = 'list'; renderDutyRulesEditor(); window.scrollTo({ top: 0 }); }

function reSelectVersion(id) { RE.versionId = id; renderDutyRulesEditor(); }

// ---------- 版本 ----------
function reOpenVersionSheet(mode) {
  if (!reGuard()) return;
  const version = reVersion();
  let sheet = document.getElementById('re-version-sheet');
  if (!sheet) {
    sheet = document.createElement('div');
    sheet.id = 're-version-sheet';
    sheet.className = 'modal-overlay re-sheet-wrap';
    sheet.addEventListener('click', event => { if (event.target === sheet) sheet.classList.remove('active'); });
    document.body.appendChild(sheet);
  }
  const copy = mode === 'copy';
  const tomorrow = new Date(Date.now() + 86400000);
  const defDate = copy ? formatDateISO(tomorrow) : version.effectiveFrom;
  sheet.innerHTML = `<form class="modal-card re-sheet" onsubmit="event.preventDefault();reSubmitVersion('${mode}')">
    <h3>${copy ? '複製成新版本' : '版本名稱與生效日'}</h3>
    <p class="re-muted">${copy ? '公司公告新的回報規定時，先複製一份再修改。生效日之前的回報照舊版，當天起自動換新版。' : '回報日期在生效日（含）之後，才會使用這個版本。'}</p>
    <label class="re-label" for="re-v-name">版本名稱</label>
    <input id="re-v-name" required value="${reEsc(copy ? `${version.name}（新版）` : version.name)}">
    <label class="re-label" for="re-v-date">生效日</label>
    <input id="re-v-date" type="date" required value="${reEsc(defDate)}">
    <div class="re-btn-row"><button type="button" onclick="this.closest('.modal-overlay').classList.remove('active')">取消</button><button type="submit" class="re-primary">${copy ? '建立新版本' : '套用'}</button></div>
  </form>`;
  sheet.classList.add('active');
  setTimeout(() => document.getElementById('re-v-name')?.focus(), 50);
}

function reSubmitVersion(mode) {
  const name = document.getElementById('re-v-name')?.value.trim();
  const date = document.getElementById('re-v-date')?.value;
  if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return showToast('請填版本名稱與生效日。');
  const current = reVersion();
  if (RE.rules.versions.some(v => v.effectiveFrom === date && (mode === 'copy' || v.id !== current.id))) return showToast('⚠️ 已經有版本在這天生效，請換一天。', 4000);
  if (mode === 'copy') {
    const next = reClone(current);
    next.id = `v${date.replace(/-/g, '')}-${reRandom()}`;
    next.name = name;
    next.effectiveFrom = date;
    RE.rules.versions.push(next);
    RE.versionId = next.id;
  } else {
    current.name = name;
    current.effectiveFrom = date;
  }
  document.getElementById('re-version-sheet')?.classList.remove('active');
  reMark(); renderDutyRulesEditor();
  showToast(mode === 'copy' ? '已建立新版本，修改後記得按「儲存並同步」。' : '已更新版本設定。');
}

async function reResetVersion() {
  if (!reGuard()) return;
  if (!await showAppConfirm({ title: '恢復成公司公告內容', message: '正在檢視的版本會換回 2026/12 公告的 15 個科目與格式，版本名稱與生效日保留。按「儲存並同步」後才會生效。', confirmText: '恢復', danger: true, icon: '↺' })) return;
  const current = reVersion();
  const fresh = DutyRules.defaultVersion();
  current.subjects = fresh.subjects;
  reMark(); renderDutyRulesEditor();
}

async function reDeleteVersion() {
  if (!reGuard()) return;
  const current = reVersion();
  if (RE.rules.versions.length < 2) return;
  if (!await showAppConfirm({ title: '刪除版本', message: `刪除「${current.name}」？這段期間的回報會改用前一個版本判斷。按「儲存並同步」後才會生效。`, confirmText: '刪除', danger: true, icon: '🗑️' })) return;
  RE.rules.versions = RE.rules.versions.filter(v => v.id !== current.id);
  RE.versionId = '';
  const active = DutyRules.versionForDate(reToday());
  RE.versionId = (RE.rules.versions.find(v => v.id === active?.id) || RE.rules.versions[0]).id;
  reMark(); renderDutyRulesEditor();
}

// ---------- 入口 ----------
function openDutyRulesEditor(subjectId = '') {
  if (!RE.dirty) reLoad();
  RE.view = subjectId ? 'edit' : 'list';
  RE.subjectId = subjectId;
  if (typeof openMoreContext === 'function') openMoreContext('rules');
  else renderDutyRulesEditor();
}

(function hookDutyRulesEditor() {
  const originalOpen = window.openMoreContext;
  if (typeof originalOpen === 'function') {
    window.openMoreContext = function (view) {
      const result = originalOpen.apply(this, arguments);
      if (view === 'rules') { if (!RE.dirty) reLoad(); renderDutyRulesEditor(); window.scrollTo({ top: 0 }); }
      return result;
    };
  }
  // 舊入口「勤務規則中心」改開新的編輯器
  window.openDutyRuleCenter = () => openDutyRulesEditor();
  // 雲端拉下新規範時，沒有未儲存修改就重新整理畫面
  window.addEventListener('storage-sync-applied', () => { if (!RE.dirty) { RE.rules = null; renderDutyRulesEditor(); } });
  window.addEventListener('beforeunload', event => { if (RE.dirty) { event.preventDefault(); event.returnValue = ''; } });
})();

document.addEventListener('DOMContentLoaded', () => { try { renderDutyRulesEditor(); } catch (error) { console.error('勤務規範編輯器載入失敗', error); } });
