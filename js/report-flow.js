/*
 * 新版巡店回報介面 v8.7.0：一次只做一件事
 * --------------------------------------------------------------
 * 1. 本店總覽：門市、班別、進度、到店工具、科目清單（接下來／待填寫／已完成）。
 * 2. 填寫單一科目：只顯示一科，底部「上一科／確認，下一科」，快捷輸入固定在拇指旁。
 * 3. 預覽並完成：一鍵「複製回報並完成本店」。
 *
 * 不改資料：沿用原本的科目卡、欄位 ID、確認狀態、照片、封存流程，只改變顯示方式。
 * 右上角「⋯」可切回「完整清單」（舊版排列），偏好存在 shopee_report_view_mode。
 * 載入順序：js/duty-rules.js 之後。
 */
'use strict';

const RF_MODE_KEY = 'shopee_report_view_mode';
const RF = { focus: null, showBasic: false, renderQueued: false };

function rfMode() { return appStorage.getItem(RF_MODE_KEY) === 'classic' ? 'classic' : 'flow'; }
function rfEscape(text) { return String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
function rfReport() { return document.getElementById('report-tab'); }
function rfMain() { const r = rfReport(); return r?.querySelector('.report-main-column') || r; }

// ---------- 資料 ----------
function rfContext() {
  const data = readCurrentDraftObject();
  const shop = getCleanShopName();
  const shift = document.getElementById('shift')?.value || '早';
  const hasShop = Boolean(document.getElementById('shopName')?.value.trim());
  const ids = hasShop ? getApplicableSubjects(shop, shift, data).filter(id => document.getElementById(`card_${id}`)) : [];
  const date = typeof getStoreRuleDate === 'function' ? getStoreRuleDate(data) : '';
  const version = window.DutyRules ? DutyRules.versionForDate(date) : null;
  return { data, shop, shift, hasShop, ids, version };
}

function rfMeta(id, ctx) {
  const subject = ctx.version?.subjects.find(s => s.id === id);
  if (subject) return { no: subject.no, title: subject.title };
  const h3 = document.querySelector(`#card_${id} h3`);
  const text = (h3?.innerText || id).replace(/\s+/g, ' ').trim();
  const match = text.match(/^科目?\s*(\d+)\s*(.*)$/);
  return match ? { no: match[1], title: match[2].replace(/(早班專屬|晚班專屬|早晚通用|早＋晚|早班|晚班)$/, '').trim() } : { no: '', title: text };
}

function rfItemProgress(id, ctx) {
  const boxes = [...document.querySelectorAll(`#card_${id} .duty-items input[type="checkbox"]`)];
  return { done: boxes.filter(box => box.checked).length, total: boxes.length };
}

function rfStatus(id, ctx) {
  const ready = isSubjectReadyForArchive(id, ctx.data);
  const confirmed = isSubjectConfirmed(id, ctx.data);
  const items = rfItemProgress(id, ctx);
  if (ready) return { state: 'done', text: items.total ? `${items.total} 項已完成` : '已完成' };
  if (confirmed) return { state: 'warn', text: '已確認・尚缺照片' };
  if (items.done) return { state: 'doing', text: `已完成 ${items.done} / ${items.total} 項` };
  return { state: 'todo', text: items.total ? `${items.total} 個項目` : '尚未填寫' };
}

function rfRouteInfo() {
  try {
    const keys = getWorkingDraftKeys();
    const current = currentDraftKey.replace('shopee_report_', '');
    const named = keys.filter(key => { try { return JSON.parse(appStorage.getItem(`shopee_report_${key}`) || '{}').shopName; } catch { return false; } });
    const index = named.indexOf(current);
    return named.length > 1 && index >= 0 ? `今日第 ${index + 1} / ${named.length} 家` : '';
  } catch { return ''; }
}

// ---------- 版面標記 ----------
function rfMarkLayout() {
  const report = rfReport();
  const main = rfMain();
  if (!report || !main) return;
  const tag = (el, cls) => el && el.classList.add(cls);
  tag(main.querySelector(':scope > h2'), 'rf-hide-flow');
  tag(document.getElementById('report-quick-support-btn'), 'rf-hide-flow');
  tag(report.querySelector('.storage-btn-group'), 'rf-hide-flow');
  tag(document.getElementById('report-save-status'), 'rf-hide-flow');
  tag(document.getElementById('draft_status_bar')?.closest('.card'), 'rf-route-card');
  tag(document.getElementById('shopName')?.closest('.card'), 'rf-basic-card');

  if (!document.getElementById('rf-header')) {
    const anchor = main.querySelector(':scope > .context-tabs');
    const header = document.createElement('section');
    header.id = 'rf-header';
    header.className = 'rf-header';
    header.setAttribute('aria-label', '本店回報總覽');
    const list = document.createElement('section');
    list.id = 'rf-list';
    list.className = 'rf-list';
    list.setAttribute('aria-label', '科目清單');
    const focusbar = document.createElement('div');
    focusbar.id = 'rf-focusbar';
    focusbar.className = 'rf-focusbar';
    anchor ? anchor.insertAdjacentElement('afterend', header) : main.prepend(header);
    header.insertAdjacentElement('afterend', focusbar);
    const route = document.getElementById('draft_status_bar')?.closest('.card');
    (route || focusbar).insertAdjacentElement('afterend', list);
  }

  const bar = report.querySelector('.bottom-action-bar');
  if (bar && !bar.querySelector('.rf-actions')) {
    const actions = document.createElement('div');
    actions.className = 'rf-actions';
    bar.prepend(actions);
  }

  const modalButtons = document.querySelector('#formal-report-preview-modal .modal-card > div:last-child');
  if (modalButtons && !document.getElementById('rf-copy-finish-btn')) {
    const primary = document.createElement('button');
    primary.type = 'button';
    primary.id = 'rf-copy-finish-btn';
    primary.className = 'rf-copy-finish-btn';
    primary.textContent = '📋 複製回報並完成本店';
    primary.onclick = rfCopyAndFinish;
    modalButtons.prepend(primary);
  }
}

// 門市資訊（基本資訊卡）：一次一科模式放在上方工具列正下方；完整清單模式放回原位
function rfPlaceBasicCard(flow) {
  const card = document.querySelector('#report-tab .rf-basic-card');
  const header = document.getElementById('rf-header');
  if (!card || !header) return;
  let marker = document.getElementById('rf-basic-home');
  if (!marker) {
    marker = document.createElement('span');
    marker.id = 'rf-basic-home';
    marker.hidden = true;
    card.parentNode.insertBefore(marker, card);
  }
  if (flow) { if (header.nextElementSibling !== card) header.insertAdjacentElement('afterend', card); }
  else if (marker.nextElementSibling !== card) marker.insertAdjacentElement('afterend', card);
}

// ---------- 畫面 ----------
function rfRender() {
  RF.renderQueued = false;
  const report = rfReport();
  if (!report) return;
  rfMarkLayout();
  const flow = rfMode() === 'flow';
  const ctx = rfContext();
  if (RF.focus && !ctx.ids.includes(RF.focus)) RF.focus = null;
  report.classList.toggle('rf-mode', flow);
  report.classList.toggle('rf-focus', flow && Boolean(RF.focus));
  report.classList.toggle('rf-show-basic', flow && (RF.showBasic || !ctx.hasShop));
  report.classList.toggle('rf-no-shop', flow && !ctx.hasShop);
  document.querySelectorAll('#report-tab .rf-focused').forEach(el => el.classList.remove('rf-focused'));
  rfPlaceBasicCard(flow);
  if (!flow) return;

  const statuses = Object.fromEntries(ctx.ids.map(id => [id, rfStatus(id, ctx)]));
  const doneCount = ctx.ids.filter(id => statuses[id].state === 'done').length;
  rfRenderHeader(ctx, doneCount);
  rfRenderList(ctx, statuses);
  rfRenderFocus(ctx, statuses);
  rfRenderActions(ctx, statuses, doneCount);
}

function rfScheduleRender() {
  if (RF.renderQueued) return;
  RF.renderQueued = true;
  requestAnimationFrame(rfRender);
}

function rfIcon(name) {
  const paths = {
    nav: '<path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.5"/>',
    barcode: '<path d="M4 6v12M7 6v12M11 6v12M14 6v12M17 6v12M20 6v12"/>',
    qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    store: '<path d="M4 9 5.5 4h13L20 9M4 9h16v11H4zM9 20v-6h6v6"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    back: '<path d="m15 6-6 6 6 6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>'
  };
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ''}</svg>`;
}

function rfRenderHeader(ctx, doneCount) {
  const header = document.getElementById('rf-header');
  if (!header) return;
  const total = ctx.ids.length;
  const percent = total ? Math.round(doneCount / total * 100) : 0;
  const shopFull = document.getElementById('shopName')?.value.trim() || '';
  const dateText = document.getElementById('date')?.value || '';
  const saved = document.querySelector('#report-save-status .report-save-status-title')?.textContent.replace(/^[^\w一-鿿]+/u, '') || '';
  const sub = [dateText, `${ctx.shift}班`, rfRouteInfo()].filter(Boolean).join(' · ');
  const html = ctx.hasShop ? `
    <div class="rf-head-top">
      <button type="button" class="rf-store-btn" onclick="rfToggleBasic()" aria-expanded="${RF.showBasic}">
        <span class="rf-store-name">${rfEscape(shopFull)} <span class="rf-caret">${RF.showBasic ? '▴' : '▾'}</span></span>
        <span class="rf-store-sub">${rfEscape(sub)}</span>
      </button>
      <button type="button" class="rf-icon-btn" aria-label="本店更多操作" onclick="rfOpenMenu()">${rfIcon('more')}</button>
    </div>
    <div class="rf-progress-row"><span>已完成 <b>${doneCount}</b> / ${total} 科目</span><span class="rf-saved">${rfEscape(saved)}</span></div>
    <div class="rf-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${doneCount}"><i style="width:${percent}%"></i></div>
    <nav class="rf-tools" aria-label="到店工具">
      <button type="button" onclick="openNavigation()">${rfIcon('nav')}導航</button>
      <button type="button" onclick="openPersonalBarcode()">${rfIcon('barcode')}到店條碼</button>
      ${rfPaperChip()}
      <button type="button" onclick="openDeviceVault()">${rfIcon('lock')}設備資料</button>
      <button type="button" onclick="rfToggleBasic()" aria-expanded="${RF.showBasic}">${rfIcon('store')}門市資訊</button>
    </nav>` : `
    <div class="rf-head-top"><div><span class="rf-store-name">選擇今天要巡的門市</span><span class="rf-store-sub">從下方輸入店名，或點今日路線上的門市</span></div>
    <button type="button" class="rf-icon-btn" aria-label="更多操作" onclick="rfOpenMenu()">${rfIcon('more')}</button></div>`;
  if (header.dataset.html !== html) { header.innerHTML = html; header.dataset.html = html; }
}

function rfRow(id, ctx, status) {
  const meta = rfMeta(id, ctx);
  const mark = status.state === 'done'
    ? `<span class="rf-mark rf-mark-done">${rfIcon('check')}</span>`
    : `<span class="rf-mark rf-mark-${status.state}"></span>`;
  return `<button type="button" class="rf-row" onclick="rfOpen('${id}')">
    ${mark}<span class="rf-no">${rfEscape(meta.no)}</span>
    <span class="rf-row-text"><span class="rf-row-title">${rfEscape(meta.title)}</span><span class="rf-row-sub">${rfEscape(status.text)}</span></span>
    ${rfIcon('chevron')}</button>`;
}

function rfRenderList(ctx, statuses) {
  const list = document.getElementById('rf-list');
  if (!list) return;
  if (!ctx.hasShop) { list.innerHTML = ''; list.dataset.html = ''; return; }
  const pending = ctx.ids.filter(id => statuses[id].state !== 'done');
  const done = ctx.ids.filter(id => statuses[id].state === 'done');
  const next = pending[0];
  const rest = pending.slice(1);
  let html = '';
  if (next) {
    const meta = rfMeta(next, ctx);
    html += `<section class="rf-next">
      <div class="rf-next-top"><span class="rf-eyebrow">接下來</span><span class="rf-next-status">${rfEscape(statuses[next].text)}</span></div>
      <div class="rf-next-title"><span class="rf-no">${rfEscape(meta.no)}</span>${rfEscape(meta.title)}</div>
      <button type="button" class="rf-primary" onclick="rfOpen('${next}')">${statuses[next].state === 'todo' ? '開始填寫' : '繼續填寫'}${rfIcon('arrow')}</button>
    </section>`;
  } else if (ctx.ids.length) {
    html += `<section class="rf-next rf-all-done"><div class="rf-next-title">${rfIcon('check')}全部 ${ctx.ids.length} 科已完成</div>
      <button type="button" class="rf-primary" onclick="previewReport()">預覽並完成本店${rfIcon('arrow')}</button></section>`;
  }
  if (rest.length) html += `<h3 class="rf-group-title">待填寫 · ${rest.length}</h3><div class="rf-group">${rest.map(id => rfRow(id, ctx, statuses[id])).join('')}</div>`;
  if (done.length) html += `<h3 class="rf-group-title">已完成 · ${done.length}</h3><div class="rf-group">${done.map(id => rfRow(id, ctx, statuses[id])).join('')}</div>`;
  if (list.dataset.html !== html) { list.innerHTML = html; list.dataset.html = html; }
}

function rfRenderFocus(ctx, statuses) {
  const bar = document.getElementById('rf-focusbar');
  if (!bar) return;
  if (!RF.focus) { bar.innerHTML = ''; return; }
  const id = RF.focus;
  const card = document.getElementById(`card_${id}`);
  card?.classList.add('rf-focused');
  const owner = ctx.version?.subjects.find(s => s.id === id);
  (owner?.alsoShow || []).forEach(extra => document.getElementById(`card_${extra}`)?.classList.add('rf-focused'));
  const index = ctx.ids.indexOf(id);
  const status = statuses[id];
  const html = `<button type="button" class="rf-back" onclick="rfClose()">${rfIcon('back')}科目清單</button>
    <span class="rf-focus-pos">第 ${index + 1} / ${ctx.ids.length} 科</span>
    <span class="rf-focus-state rf-state-${status.state}">${rfEscape(status.state === 'done' ? '已完成' : status.state === 'warn' ? '尚缺照片' : '未確認')}</span>`;
  if (bar.dataset.html !== html) { bar.innerHTML = html; bar.dataset.html = html; }
}

function rfRenderActions(ctx, statuses, doneCount) {
  const actions = rfReport()?.querySelector('.rf-actions');
  if (!actions) return;
  let html;
  if (RF.focus) {
    const index = ctx.ids.indexOf(RF.focus);
    const confirmed = isSubjectConfirmed(RF.focus, ctx.data);
    const nextId = rfNextPending(ctx, statuses, RF.focus);
    const nextMeta = nextId ? rfMeta(nextId, ctx) : null;
    const label = nextId ? `${confirmed ? '下一科' : '確認，下一科'}：${nextMeta.no} ${nextMeta.title}` : (confirmed ? '預覽並完成本店' : '確認，預覽並完成');
    html = `<button type="button" class="rf-secondary" onclick="rfStep(-1)" ${index <= 0 ? 'disabled' : ''}>上一科</button>
      <button type="button" class="rf-primary" onclick="rfConfirmNext()"><span class="rf-btn-label">${rfEscape(label)}</span>${rfIcon('arrow')}</button>`;
  } else {
    const total = ctx.ids.length;
    const allDone = total && doneCount === total;
    html = `<button type="button" class="rf-secondary" onclick="previewReport()" ${ctx.hasShop ? '' : 'disabled'}>預覽回報</button>
      <button type="button" class="${allDone ? 'rf-primary' : 'rf-muted'}" onclick="finishReport()" ${ctx.hasShop ? '' : 'disabled'}>完成本店（${doneCount}/${total}）</button>`;
  }
  if (actions.dataset.html !== html) { actions.innerHTML = html; actions.dataset.html = html; }
}

function rfNextPending(ctx, statuses, fromId) {
  const start = ctx.ids.indexOf(fromId);
  const after = ctx.ids.slice(start + 1).find(id => statuses[id].state !== 'done' && id !== fromId);
  return after || ctx.ids.slice(0, Math.max(start, 0)).find(id => statuses[id].state !== 'done' && id !== fromId) || null;
}

// ---------- 紙捲蓋 QR ----------
function rfPaperGroups() {
  if (typeof getPaperQrGroups !== 'function') return [];
  const identity = getStoreNameIdentity(matchStoreName(document.getElementById('shopName')?.value || ''));
  if (!identity) return [];
  const dateKey = (typeof currentViewingReportDateKey !== 'undefined' && currentViewingReportDateKey) || new Date().toISOString().slice(0, 10);
  return getPaperQrGroups().map((group, index) => ({ ...group, index }))
    .filter(group => group.image && (group.stores || []).some(store => getStoreNameIdentity(store) === identity))
    .map(group => {
      const key = `shopee_paper_check_${dateKey}_${identity}_${group.id}`;
      return { ...group, key, checked: appStorage.getItem(key) === 'true' };
    });
}

function rfPaperChip() {
  const groups = rfPaperGroups();
  if (!groups.length) return '';
  const done = groups.every(group => group.checked);
  return `<button type="button" class="${done ? 'rf-tool-done' : ''}" onclick="rfPaperQr()" aria-label="紙捲蓋 QR${done ? '（已確認）' : ''}">${rfIcon('qr')}紙捲蓋${done ? ' ✓' : ''}</button>`;
}

function rfPaperQr() {
  const groups = rfPaperGroups();
  if (!groups.length) return showToast('本店尚未綁定紙捲蓋 QR。');
  if (groups.length === 1) return rfPaperOpen(groups[0].index);
  let menu = document.getElementById('rf-menu');
  if (!menu) { rfOpenMenu(); menu = document.getElementById('rf-menu'); }
  menu.innerHTML = `<div class="modal-card rf-sheet" role="dialog" aria-label="選擇紙捲蓋 QR">
    <div class="rf-sheet-handle"></div><h3>選擇紙捲蓋 QR</h3>
    ${groups.map(group => `<button type="button" onclick="rfCloseMenu();rfPaperOpen(${group.index})">${group.checked ? '✅' : '▣'} ${rfEscape(group.name)}</button>`).join('')}
    <button type="button" class="rf-sheet-cancel" onclick="rfCloseMenu()">取消</button></div>`;
  menu.classList.add('active');
}

function rfPaperOpen(index) {
  const group = rfPaperGroups().find(g => g.index === index);
  previewPaperQr(index);
  const inner = document.querySelector('#paper-qr-modal .tool-inner');
  if (!inner || !group) return;
  let box = document.getElementById('rf-paper-confirm');
  if (!box) {
    box = document.createElement('div');
    box.id = 'rf-paper-confirm';
    inner.insertBefore(box, inner.querySelector('button'));
  }
  box.innerHTML = group.checked
    ? '<div class="rf-paper-done">✅ 今天已確認過</div>'
    : `<button type="button" class="rf-paper-confirm-btn" onclick="rfPaperConfirm('${rfEscape(group.key)}')">✅ 已打開紙捲蓋並確認</button>`;
}

function rfPaperConfirm(key) {
  savePaperCheck(key, true);
  document.getElementById('paper-qr-modal')?.classList.remove('active');
  if (typeof renderPaperQrTools === 'function') renderPaperQrTools();
  rfRender();
}

// ---------- 操作 ----------
function rfOpen(id) {
  RF.focus = id;
  RF.showBasic = false;
  rfRender();
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  const first = document.querySelector(`#card_${id} input:not([type="checkbox"]):not([type="hidden"]):not([disabled]), #card_${id} select:not([disabled])`);
  if (first && window.matchMedia('(min-width: 901px)').matches) first.focus({ preventScroll: true });
}

function rfClose() { RF.focus = null; rfRender(); window.scrollTo({ top: 0 }); }

function rfStep(delta) {
  const ctx = rfContext();
  const index = ctx.ids.indexOf(RF.focus);
  const target = ctx.ids[index + delta];
  if (target) rfOpen(target);
}

function rfConfirmNext() {
  const id = RF.focus;
  if (!id) return;
  autoSave();
  if (!isSubjectConfirmed(id)) toggleSubjectConfirmation(id);
  const ctx = rfContext();
  const statuses = Object.fromEntries(ctx.ids.map(x => [x, rfStatus(x, ctx)]));
  const next = rfNextPending(ctx, statuses, id);
  if (next) { rfOpen(next); return; }
  RF.focus = null;
  rfRender();
  previewReport();
}

function rfToggleBasic() {
  RF.showBasic = !RF.showBasic;
  rfRender();
  if (RF.showBasic) document.getElementById('rf-header')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function rfSetMode(mode) {
  appStorage.setItem(RF_MODE_KEY, mode);
  RF.focus = null;
  rfCloseMenu();
  rfRender();
  showToast(mode === 'flow' ? '已切換為「一次一科」' : '已切換為「完整清單」');
}

function rfCopyAndFinish() {
  copyFormalPreviewText();
  completeCurrentStoreFromPreview();
}

// 本店更多操作
function rfOpenMenu() {
  let menu = document.getElementById('rf-menu');
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'rf-menu';
    menu.className = 'modal-overlay rf-menu';
    menu.addEventListener('click', event => { if (event.target === menu) rfCloseMenu(); });
    document.body.appendChild(menu);
  }
  const flow = rfMode() === 'flow';
  menu.innerHTML = `<div class="modal-card rf-sheet" role="dialog" aria-label="本店更多操作">
    <div class="rf-sheet-handle"></div>
    <h3>本店操作</h3>
    <button type="button" onclick="rfCloseMenu();saveDataAndSyncToSchedule(true)">儲存並同步至班表</button>
    <button type="button" onclick="rfCloseMenu();addCurrentStoreToScheduleSupport()">追加至今日班表</button>
    <button type="button" onclick="rfCloseMenu();openQuickSupportDuty()">新增臨時支援</button>
    <button type="button" onclick="rfCloseMenu();restoreSavedDraft()">套回上次手動保存的紀錄</button>
    <button type="button" onclick="rfCloseMenu();openReportOverview()">查看本店所有項目總覽</button>
    <button type="button" onclick="rfSetMode('${flow ? 'classic' : 'flow'}')">${flow ? '改用「完整清單」顯示' : '改用「一次一科」顯示'}</button>
    <div class="rf-sheet-danger">
      <button type="button" onclick="rfCloseMenu();clearFormOnly()">清空畫面</button>
      <button type="button" class="rf-danger" onclick="rfCloseMenu();clearData()">刪除此店紀錄</button>
    </div>
    <button type="button" class="rf-sheet-cancel" onclick="rfCloseMenu()">取消</button>
  </div>`;
  menu.classList.add('active');
}
function rfCloseMenu() { document.getElementById('rf-menu')?.classList.remove('active'); }

// ---------- 掛勾：原本的畫面更新後同步重繪 ----------
(function wrapForReportFlow() {
  ['updateSubjectConfirmationUI', 'updateDraftLabels', 'updateReportSaveStatus', 'updateReportProgress'].forEach(name => {
    const original = window[name];
    if (typeof original !== 'function') return;
    window[name] = function () {
      const result = original.apply(this, arguments);
      rfScheduleRender();
      return result;
    };
  });
  const originalSwitch = window.switchDraft;
  if (typeof originalSwitch === 'function') {
    window.switchDraft = function () { RF.focus = null; RF.showBasic = false; return originalSwitch.apply(this, arguments); };
  }
  const originalTab = window.switchMainTab;
  if (typeof originalTab === 'function') {
    window.switchMainTab = function (tabId) { const result = originalTab.apply(this, arguments); if (tabId === 'report-tab') rfScheduleRender(); return result; };
  }
})();

document.addEventListener('change', event => { if (event.target.closest?.('#report-tab')) rfScheduleRender(); });
// 從其他入口打開紙捲蓋 QR 時，不顯示上一次的確認按鈕
(function wrapPaperPreview() {
  const original = window.previewPaperQr;
  if (typeof original !== 'function') return;
  window.previewPaperQr = function () { document.getElementById('rf-paper-confirm')?.replaceChildren(); return original.apply(this, arguments); };
})();
document.addEventListener('input', event => { if (event.target.id === 'shopName') { RF.focus = null; rfScheduleRender(); } });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && document.getElementById('rf-menu')?.classList.contains('active')) rfCloseMenu(); });
document.addEventListener('DOMContentLoaded', () => { setTimeout(rfRender, 0); });
