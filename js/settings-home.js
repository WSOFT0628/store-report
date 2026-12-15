/*
 * 設定首頁 v8.9.0（位置：更多 → 系統設定）
 * --------------------------------------------------------------
 * 打開設定時先看到「帳號卡＋搜尋＋分組清單」（到店工具／勤務與門市／回報與外觀／帳號與資料／進階），
 * 每一列直接打開對應的那一張設定卡（shOpenCard），左上角「‹ 設定」回到首頁。
 * 到／離店條碼可直接在首頁或條碼畫面修改（shEditBarcode）。
 * 詳細設定沿用原本的卡片與函式，不改資料鍵。
 * 載入順序：js/duty-rules-editor.js 之後。
 */
'use strict';

const SH = { mode: 'home', single: null, query: '' };

function shEsc(text) { return String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
function shPanel() { return document.getElementById('more-settings-panel'); }

function shMember() { try { return storeV8Member; } catch { return null; } }
function shCloudVersion() { try { return storeV8CloudVersion; } catch { return null; } }

function shRow({ icon, title, value = '', action, sub = '' }) {
  return `<button type="button" class="sh-row" onclick="${action}">
    <span class="sh-icon" aria-hidden="true">${icon}</span>
    <span class="sh-row-text"><b>${shEsc(title)}</b>${sub ? `<small>${shEsc(sub)}</small>` : ''}</span>
    ${value ? `<span class="sh-value">${shEsc(value)}</span>` : ''}
    <span class="sh-chev" aria-hidden="true">›</span>
  </button>`;
}

function shAccountHtml() {
  const member = shMember();
  const trial = Boolean(window.IS_TRIAL_PROFILE);
  const pending = appStorage.getItem('shopee_cloud_pending') === 'true';
  const version = shCloudVersion();
  const roleText = { admin: '管理員', editor: '編輯者', viewer: '唯讀' }[member?.role] || member?.role || '';
  if (trial) return `<section class="sh-account"><div class="sh-avatar">試</div><div class="sh-account-text"><b>試用空間</b><small>資料只存在這個試用網址，不連接正式雲端</small></div></section>`;
  if (!member) return `<section class="sh-account">
    <div class="sh-avatar">?</div>
    <div class="sh-account-text"><b>尚未登入</b><small>登入後資料會在所有裝置同步</small></div>
    <button type="button" class="sh-account-btn" onclick="shOpenCard(['account','syncstatus'],'👥 帳號與雲端同步')">登入</button></section>`;
  return `<section class="sh-account">
    <div class="sh-avatar">${shEsc((member.email || '?')[0].toUpperCase())}</div>
    <div class="sh-account-text"><b>${shEsc(member.email || '')}</b>
      <small>${shEsc(roleText)} · ${member.approved ? '已核准' : '等待核准'}</small>
      <small class="sh-sync ${pending ? 'wait' : 'ok'}">${pending ? '● 等待同步' : '● 已同步'}${version !== null && version !== undefined ? ` · 雲端版本 ${shEsc(version)}` : ''}</small></div>
    ${member.role === 'viewer' ? '' : '<button type="button" class="sh-account-btn" onclick="syncScheduleToDrive({manual:true});setTimeout(renderSettingsHome,1500)">立即同步</button>'}
  </section>`;
}

// ---------- 每張設定卡的固定代號（首頁每一列直接打開對應的卡片） ----------
const SH_CARDS = [
  ['appearance', /介面外觀/], ['account', /Supabase 帳號與同步/], ['syncstatus', /Supabase 同步狀態與權限/],
  ['backup', /備份與資料/], ['reset', /測試空間與資料重置/], ['stores', 'store-master-card'],
  ['relations', 'store-relations-card'], ['arrival', 'arrival-tools-card'], ['quick', /手機快捷輸入/],
  ['support', /支援勤務管理/], ['system', /系統維護與狀態/], ['prefs', /進階偏好設定/], ['health', /資料健康檢查/]
];

function shTagCards() {
  const cards = [...document.querySelectorAll('#settings-tab .settings-section')];
  cards.forEach(card => {
    if (card.dataset.shKey) return;
    const title = card.querySelector('h3')?.textContent || '';
    const hit = SH_CARDS.find(([, test]) => typeof test === 'string' ? card.id === test : test.test(title));
    if (hit) card.dataset.shKey = hit[0];
  });
}

// 首頁清單：分組、每列打開什麼、搜尋用的關鍵字
function shGroups() {
  const arrival = typeof getArrivalSettings === 'function' ? getArrivalSettings().barcode : '';
  const qrCount = typeof getPaperQrGroups === 'function' ? getPaperQrGroups().filter(g => g.image).length : 0;
  let subjectCount = '';
  try { const v = DutyRules.versionForDate(formatDateISO(new Date())); if (v) subjectCount = `${v.subjects.filter(s => s.enabled !== false).length} 科`; } catch { /* 規範未載入 */ }
  const storeCount = (typeof storesData !== 'undefined' ? storesData : []).filter(s => s.status !== 'closed').length;
  const quick = typeof getQuickInputItems === 'function' ? getQuickInputItems().map(i => i.label).join('、') : '';
  const isAdmin = shMember()?.role === 'admin';
  return [
    { title: '到店工具', rows: [
      { icon: '▥', title: '到／離店條碼', value: arrival, action: 'shEditBarcode()', keys: '條碼 TO單 到店 離店 barcode SPX 工號' },
      { icon: '▣', title: '紙捲蓋 QR', value: `${qrCount} 組`, sub: '上傳 QR、綁定門市', action: "shOpenCard(['arrival'],'▣ 紙捲蓋 QR')", keys: 'QR 繳費機 紙捲 博辰 立保' },
      { icon: '🔐', title: '設備資料', sub: '設備帳號密碼', action: 'openDeviceVaultManager()', keys: '帳密 密碼 設備 寄件機 帳號' }
    ] },
    { title: '勤務與門市', rows: [
      { icon: '📋', title: '勤務規範與回報格式', value: subjectCount, action: 'openDutyRulesEditor()', keys: '科目 規範 回報格式 範本 複製格式 版本' },
      { icon: '🏪', title: '門市資料與標籤', value: `${storeCount} 家`, sub: '新增、編輯、Excel 匯入', action: "shOpenCard(['stores'],'🏪 門市資料與標籤')", keys: '門市 標籤 地址 匯入 Excel 停用 重點店' },
      { icon: '🔗', title: '門市與科目對照', sub: '每家店要做哪些科目', action: "shOpenCard(['relations'],'🔗 門市與科目對照')", keys: '連動 對照 科目 門市' },
      { icon: '🤝', title: '支援勤務', action: "shOpenCard(['support'],'🤝 支援勤務')", keys: '支援 臨時' }
    ] },
    { title: '回報與外觀', rows: [
      { icon: '⚡', title: '快捷輸入', value: quick, action: "shOpenCard(['quick'],'⚡ 快捷輸入')", keys: '快捷 按鈕 輸入' },
      { type: 'theme', keys: '主題 深色 淺色 暗色' },
      { icon: '🎨', title: '配色與班別顏色', action: "shOpenCard(['appearance'],'🎨 配色與班別顏色')", keys: '顏色 配色 外觀 狀態色' },
      { icon: '↕', title: '底部選單順序', action: 'openNavigationOrderManager()', keys: '選單 順序 導覽 底部' }
    ] },
    { title: '帳號與資料', rows: [
      { icon: '👥', title: isAdmin ? '帳號與權限' : '帳號與雲端同步', sub: '登入、同步' + (isAdmin ? '、成員權限' : ''), action: `shOpenCard(['account','syncstatus'],'👥 ${isAdmin ? '帳號與權限' : '帳號與雲端同步'}')`, keys: '登入 登出 帳號 密碼 Supabase 同步 成員 權限 核准' },
      { icon: '💾', title: '備份與還原', sub: '雲端快照、下載備份、Google Drive', action: "shOpenCard(['backup'],'💾 備份與還原')", keys: '備份 還原 快照 JSON Google Drive 匯出 匯入' }
    ] },
    { title: '進階', rows: [
      { type: 'unlock', keys: '解鎖 欄位 跨班別' },
      { icon: '🩺', title: '資料健康檢查', action: "shOpenCard(['health'],'🩺 資料健康檢查')", keys: '健康 檢查 修復' },
      { icon: '💻', title: '系統狀態與偏好', action: "shOpenCard(['system','prefs'],'💻 系統狀態與偏好')", keys: '版本 更新 快取 偏好 系統 儲存空間' },
      { icon: '🧪', title: '試用空間與清除資料', action: "shOpenCard(['reset'],'🧪 試用空間與清除資料')", keys: '試用 清除 重置 刪除' }
    ] }
  ];
}

function shSpecialRow(row) {
  if (row.type === 'theme') {
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    return `<div class="sh-row sh-row-static"><span class="sh-icon" aria-hidden="true">🌓</span><span class="sh-row-text"><b>主題</b></span>
      <span class="sh-seg" role="group" aria-label="主題"><button type="button" class="${dark ? '' : 'on'}" onclick="shTheme('light')">淺色</button><button type="button" class="${dark ? 'on' : ''}" onclick="shTheme('dark')">深色</button></span></div>`;
  }
  const unlock = document.getElementById('unlockOverride')?.checked;
  return `<label class="sh-row sh-row-static"><span class="sh-icon" aria-hidden="true">🔓</span><span class="sh-row-text"><b>解鎖所有欄位</b><small>允許跨班別臨時修改</small></span>
    <input type="checkbox" class="sh-toggle" ${unlock ? 'checked' : ''} onchange="shUnlock(this.checked)"></label>`;
}

function renderSettingsHome() {
  const panel = shPanel();
  if (!panel) return;
  let home = document.getElementById('sh-home');
  if (!home) {
    home = document.createElement('div');
    home.id = 'sh-home';
    home.className = 'sh-home';
    panel.prepend(home);
  }
  const q = (SH.query || '').trim().toLowerCase();
  const groups = shGroups().map(group => ({
    ...group,
    rows: group.rows.filter(row => !q || `${row.title || ''} ${row.sub || ''} ${row.keys || ''}`.toLowerCase().includes(q))
  })).filter(group => group.rows.length);
  const focused = document.activeElement?.id === 'sh-search';
  home.innerHTML = `
    ${shAccountHtml()}
    <div class="sh-search"><input id="sh-search" type="search" placeholder="搜尋設定，例如：條碼、QR、備份" value="${shEsc(SH.query || '')}" oninput="SH.query=this.value;renderSettingsHome()" aria-label="搜尋設定"></div>
    ${groups.map(group => `<h3 class="sh-group-title">${shEsc(group.title)}</h3>
      <div class="sh-group">${group.rows.map(row => row.type ? shSpecialRow(row) : shRow(row)).join('')}</div>`).join('') || '<p class="sh-empty">找不到相關設定。</p>'}
    <p class="sh-foot">智取店勤務助手 ${shEsc(window.APP_VERSION || (typeof APP_VERSION !== 'undefined' ? APP_VERSION : ''))}</p>`;
  if (focused) { const input = document.getElementById('sh-search'); input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}

// 只打開指定的設定卡
function shOpenCard(keys, title) {
  shTagCards();
  if (typeof selectV82SettingsCategory === 'function') selectV82SettingsCategory(document.querySelector(`#settings-tab .settings-section[data-sh-key="${keys[0]}"]`)?.dataset.v82SettingsCategory || 'appearance');
  SH.single = { keys, title };
  shSetMode('detail');
  shApplySingle();
  if (keys.includes('arrival') && typeof renderPaperQrSettings === 'function') renderPaperQrSettings();
  if (keys.includes('relations') && typeof renderStoreRelationOverview === 'function') renderStoreRelationOverview();
  window.scrollTo({ top: 0 });
}

function shApplySingle() {
  const single = SH.single;
  const panel = shPanel();
  panel?.classList.toggle('sh-single', Boolean(single));
  if (!single) return;
  document.querySelectorAll('#settings-tab .settings-section').forEach(card => {
    const show = single.keys.includes(card.dataset.shKey);
    card.hidden = !show;
    card.style.display = show ? '' : 'none';
  });
  const title = document.getElementById('v82-settings-detail-title');
  const note = document.getElementById('v82-settings-detail-note');
  if (title) title.textContent = single.title;
  if (note) note.textContent = '';
}

// 到／離店條碼：直接在這裡改，旁邊即時預覽
function shEditBarcode() {
  const current = (typeof getArrivalSettings === 'function' ? getArrivalSettings().barcode : '') || '';
  let sheet = document.getElementById('sh-barcode-sheet');
  if (!sheet) {
    sheet = document.createElement('div');
    sheet.id = 'sh-barcode-sheet';
    sheet.className = 'modal-overlay sh-sheet-wrap';
    sheet.addEventListener('click', event => { if (event.target === sheet) sheet.classList.remove('active'); });
    document.body.appendChild(sheet);
  }
  sheet.innerHTML = `<form class="modal-card sh-sheet" onsubmit="event.preventDefault();shSaveBarcode()">
    <h3>到／離店條碼</h3>
    <p class="sh-help">輸入 TO 單上的號碼，存檔後所有裝置同步。</p>
    <label for="sh-barcode-input" class="sh-label">條碼號碼</label>
    <input id="sh-barcode-input" value="${shEsc(current)}" autocomplete="off" autocapitalize="characters" spellcheck="false" oninput="shPreviewBarcode()">
    <div class="sh-barcode-preview"><svg id="sh-barcode-svg"></svg><div id="sh-barcode-msg"></div></div>
    <div class="sh-sheet-btns"><button type="button" onclick="document.getElementById('sh-barcode-sheet').classList.remove('active')">取消</button><button type="submit" class="sh-primary">儲存</button></div>
  </form>`;
  sheet.classList.add('active');
  shPreviewBarcode();
  setTimeout(() => document.getElementById('sh-barcode-input')?.select(), 60);
}

function shBarcodeProblem(value) {
  if (!value) return '請輸入條碼號碼';
  if (!/^[\x20-\x7E]+$/.test(value)) return '條碼只能有英文、數字和符號';
  return '';
}

function shPreviewBarcode() {
  const value = document.getElementById('sh-barcode-input')?.value.trim() || '';
  const svg = document.getElementById('sh-barcode-svg');
  const msg = document.getElementById('sh-barcode-msg');
  const problem = shBarcodeProblem(value);
  if (msg) msg.textContent = problem || value;
  msg?.classList.toggle('bad', Boolean(problem));
  if (!svg) return;
  if (problem || typeof JsBarcode !== 'function') { svg.innerHTML = ''; return; }
  try { JsBarcode(svg, value, { format: 'CODE128', displayValue: false, width: 2, height: 70, margin: 8 }); } catch { svg.innerHTML = ''; }
}

function shSaveBarcode() {
  const value = document.getElementById('sh-barcode-input')?.value.trim() || '';
  const problem = shBarcodeProblem(value);
  if (problem) return showToast(`⚠️ ${problem}`);
  const field = document.getElementById('personal-barcode-value');
  if (field) field.value = value;
  if (typeof saveArrivalToolSettings === 'function') saveArrivalToolSettings();
  document.getElementById('sh-barcode-sheet')?.classList.remove('active');
  if (document.getElementById('personal-barcode-modal')?.classList.contains('active') && typeof openPersonalBarcode === 'function') openPersonalBarcode();
  renderSettingsHome();
  showToast('✅ 到／離店條碼已更新，會同步到所有裝置。');
}

// 在用的地方就能改：條碼畫面加「修改條碼」，紙捲蓋 QR 畫面加「管理 QR」
function shAddInlineEditButtons() {
  const barcodeInner = document.querySelector('#personal-barcode-modal .tool-inner');
  if (barcodeInner && !barcodeInner.querySelector('.sh-inline-edit')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sh-inline-edit';
    button.textContent = '✏️ 修改條碼';
    button.onclick = event => { event.stopPropagation(); shEditBarcode(); };
    barcodeInner.appendChild(button);
  }
  const qrInner = document.querySelector('#paper-qr-modal .tool-inner');
  if (qrInner && !qrInner.querySelector('.sh-inline-edit')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sh-inline-edit';
    button.textContent = '✏️ 管理紙捲蓋 QR';
    button.onclick = event => {
      event.stopPropagation();
      document.getElementById('paper-qr-modal')?.classList.remove('active');
      if (typeof openMoreContext === 'function') openMoreContext('settings');
      shOpenCard(['arrival'], '▣ 紙捲蓋 QR');
    };
    qrInner.appendChild(button);
  }
}

function shSetMode(mode) {
  SH.mode = mode;
  const panel = shPanel();
  if (!panel) return;
  panel.classList.add('sh-ready');
  panel.classList.toggle('sh-mode-home', mode === 'home');
  panel.classList.toggle('sh-mode-detail', mode === 'detail');
  if (mode === 'home') renderSettingsHome();
  shEnsureBack();
}

function shEnsureBack() {
  const head = document.querySelector('#more-settings-panel .v82-settings-detail-head');
  if (!head || head.querySelector('.sh-back')) return;
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'sh-back';
  back.textContent = '‹ 設定';
  back.onclick = () => { SH.single = null; shPanel()?.classList.remove('sh-single'); shSetMode('home'); window.scrollTo({ top: 0 }); };
  head.prepend(back);
}

function shOpen(category, focus = '') {
  SH.single = null;
  if (typeof selectV82SettingsCategory === 'function') selectV82SettingsCategory(category);
  shSetMode('detail');
  window.scrollTo({ top: 0 });
  if (focus === 'reset') setTimeout(() => document.getElementById('clear-web-memory-btn')?.closest('.card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
}

function shTheme(theme) {
  appStorage.setItem('shopee_ui_theme', theme);
  applyTheme(theme);
  renderSettingsHome();
}

function shUnlock(checked) {
  const box = document.getElementById('unlockOverride');
  if (!box) return;
  box.checked = checked;
  if (typeof applyShiftLock === 'function') applyShiftLock();
  showToast(checked ? '🔓 已解鎖所有欄位' : '🔒 已恢復依班別鎖定');
}

(function hookSettingsHome() {
  const originalCategory = window.selectV82SettingsCategory;
  if (typeof originalCategory === 'function') {
    window.selectV82SettingsCategory = function () {
      SH.single = null;
      shPanel()?.classList.remove('sh-single');
      const result = originalCategory.apply(this, arguments);
      shSetMode('detail');
      return result;
    };
  }
  // 其他程式重新篩選設定卡時，維持「只看這一張」
  const originalFilter = window.filterSettingsCards;
  if (typeof originalFilter === 'function') {
    window.filterSettingsCards = function () { const result = originalFilter.apply(this, arguments); shApplySingle(); return result; };
  }
  const originalOpen = window.openMoreContext;
  if (typeof originalOpen === 'function') {
    window.openMoreContext = function (view) {
      const result = originalOpen.apply(this, arguments);
      if (view === 'settings') { SH.single = null; shPanel()?.classList.remove('sh-single'); shSetMode('home'); }
      return result;
    };
  }
})();

document.addEventListener('DOMContentLoaded', () => {
  try {
    // 「勤務規則」頁籤改名為「勤務規範」
    document.querySelectorAll('.context-tabs button').forEach(button => { if (button.textContent.trim() === '勤務規則') button.textContent = '勤務規範'; });
    const tile = document.querySelector('.more-tile[onclick="openDutyRuleCenter()"]');
    if (tile) tile.innerHTML = '📋<b>勤務規範</b><small>科目順序、門市範圍與回報格式</small>';
    shTagCards();
    shAddInlineEditButtons();
    shSetMode('home');
  } catch (error) { console.error('設定首頁載入失敗', error); }
});
