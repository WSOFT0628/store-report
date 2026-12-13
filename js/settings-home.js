/*
 * 設定首頁 v8.8.0（位置：更多 → 系統設定）
 * --------------------------------------------------------------
 * 打開設定時先看到「帳號卡＋分組清單」（工作／外觀／資料與安全／進階），
 * 點一列才進入該分類的詳細設定，左上角「‹ 設定」回到首頁。
 * 詳細設定沿用原本的卡片與函式，不改資料鍵。
 * 載入順序：js/duty-rules-editor.js 之後。
 */
'use strict';

const SH = { mode: 'home' };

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
    <button type="button" class="sh-account-btn" onclick="shOpen('sync')">登入</button></section>`;
  return `<section class="sh-account">
    <div class="sh-avatar">${shEsc((member.email || '?')[0].toUpperCase())}</div>
    <div class="sh-account-text"><b>${shEsc(member.email || '')}</b>
      <small>${shEsc(roleText)} · ${member.approved ? '已核准' : '等待核准'}</small>
      <small class="sh-sync ${pending ? 'wait' : 'ok'}">${pending ? '● 等待同步' : '● 已同步'}${version !== null && version !== undefined ? ` · 雲端版本 ${shEsc(version)}` : ''}</small></div>
    ${member.role === 'viewer' ? '' : '<button type="button" class="sh-account-btn" onclick="syncScheduleToDrive({manual:true});setTimeout(renderSettingsHome,1500)">立即同步</button>'}
  </section>`;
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
  let subjectCount = '';
  try { const v = DutyRules.versionForDate(formatDateISO(new Date())); if (v) subjectCount = `${v.subjects.filter(s => s.enabled !== false).length} 科`; } catch { /* 規範未載入 */ }
  const storeCount = (typeof storesData !== 'undefined' ? storesData : []).filter(s => s.status !== 'closed').length;
  const quick = typeof getQuickInputItems === 'function' ? getQuickInputItems().map(i => i.label).join('、') : '';
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const unlock = document.getElementById('unlockOverride')?.checked;
  const isAdmin = shMember()?.role === 'admin';
  home.innerHTML = `
    ${shAccountHtml()}
    <h3 class="sh-group-title">工作</h3>
    <div class="sh-group">
      ${shRow({ icon: '📋', title: '勤務規範與回報格式', value: subjectCount, action: 'openDutyRulesEditor()' })}
      ${shRow({ icon: '🏪', title: '門市管理', value: `${storeCount} 家`, sub: '門市資料、Excel 匯入、到店工具', action: "shOpen('stores')" })}
      ${shRow({ icon: '⚡', title: '快捷輸入', value: quick, action: "shOpen('tools')" })}
      ${shRow({ icon: '🤝', title: '支援勤務', action: "shOpen('support')" })}
      ${shRow({ icon: '↕', title: '底部選單順序', action: 'openNavigationOrderManager()' })}
    </div>
    <h3 class="sh-group-title">外觀</h3>
    <div class="sh-group">
      <div class="sh-row sh-row-static"><span class="sh-icon" aria-hidden="true">🌓</span><span class="sh-row-text"><b>主題</b></span>
        <span class="sh-seg" role="group" aria-label="主題"><button type="button" class="${dark ? '' : 'on'}" onclick="shTheme('light')">淺色</button><button type="button" class="${dark ? 'on' : ''}" onclick="shTheme('dark')">深色</button></span></div>
      ${shRow({ icon: '🎨', title: '工作區配色與班別顏色', action: "shOpen('appearance')" })}
    </div>
    <h3 class="sh-group-title">資料與安全</h3>
    <div class="sh-group">
      ${shRow({ icon: '💾', title: '備份與還原', sub: '雲端快照、下載備份、Google Drive', action: "shOpen('backup')" })}
      ${shRow({ icon: '👥', title: isAdmin ? '帳號與權限' : '帳號與雲端同步', sub: '登入、同步狀態' + (isAdmin ? '、成員權限' : ''), action: "shOpen('sync')" })}
      ${shRow({ icon: '🩺', title: '資料健康檢查與系統狀態', action: "shOpen('safety')" })}
    </div>
    <h3 class="sh-group-title">進階</h3>
    <div class="sh-group">
      <label class="sh-row sh-row-static"><span class="sh-icon" aria-hidden="true">🔓</span><span class="sh-row-text"><b>解鎖所有欄位</b><small>允許跨班別臨時修改</small></span>
        <input type="checkbox" class="sh-toggle" ${unlock ? 'checked' : ''} onchange="shUnlock(this.checked)"></label>
      ${shRow({ icon: '🧪', title: '試用空間與清除資料', action: "shOpen('safety','reset')" })}
    </div>
    <p class="sh-foot">智取店勤務助手 ${shEsc(window.APP_VERSION || (typeof APP_VERSION !== 'undefined' ? APP_VERSION : ''))}</p>`;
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
  back.onclick = () => { shSetMode('home'); window.scrollTo({ top: 0 }); };
  head.prepend(back);
}

function shOpen(category, focus = '') {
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
      const result = originalCategory.apply(this, arguments);
      shSetMode('detail');
      return result;
    };
  }
  const originalOpen = window.openMoreContext;
  if (typeof originalOpen === 'function') {
    window.openMoreContext = function (view) {
      const result = originalOpen.apply(this, arguments);
      if (view === 'settings') shSetMode('home');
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
    shSetMode('home');
  } catch (error) { console.error('設定首頁載入失敗', error); }
});
