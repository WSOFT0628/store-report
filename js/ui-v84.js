/*
 * v8.4.0 介面行為
 * 1. 手機底部導覽：依使用者排序只顯示前 4 個主頁＋「更多」，其餘頁面放到「更多」頁最上方。
 * 2. 目前所在頁被收進「更多」時，「更多」按鈕維持亮起，讓使用者知道自己在哪裡。
 * 3. 快速上下按鈕只在捲動時顯示，停止捲動約 2 秒後淡出。
 * 載入順序：js/cloud-sync.js 之後。
 */
'use strict';

const V84_MOBILE_NAV_SLOTS = 4;
const V84_MOBILE_QUERY = window.matchMedia('(max-width: 700px)');

function v84MarkNavOverflow() {
  const nav = document.querySelector('.main-nav');
  if (!nav) return;
  const settingsButton = navButtonFor('settings-tab');
  if (settingsButton) nav.appendChild(settingsButton); // 「更多」固定在最後
  const buttons = Array.from(nav.querySelectorAll('.nav-btn')).filter(button => button !== settingsButton);
  buttons.forEach((button, index) => button.classList.toggle('nav-overflow', index >= V84_MOBILE_NAV_SLOTS));
  v84RenderMorePages();
  v84SyncProxyActive();
}

function v84RenderMorePages() {
  const panel = document.getElementById('more-overview-panel');
  if (!panel) return;
  let box = document.getElementById('v84-more-pages');
  if (!box) {
    box = document.createElement('div');
    box.id = 'v84-more-pages';
    box.setAttribute('aria-label', '其他頁面');
    panel.prepend(box);
  }
  const hidden = Array.from(document.querySelectorAll('.main-nav .nav-btn.nav-overflow'));
  box.innerHTML = '';
  hidden.forEach(navButton => {
    const tile = document.createElement('button');
    tile.type = 'button';
    const [icon, label] = (V82_NAV_META && V82_NAV_META[navButton.dataset.navTab]) || ['•', navButton.textContent.trim()];
    tile.innerHTML = `<span aria-hidden="true">${icon}</span>${label}`;
    tile.addEventListener('click', () => navButton.click());
    box.appendChild(tile);
  });
}

function v84SyncProxyActive() {
  const settingsButton = navButtonFor('settings-tab');
  if (!settingsButton) return;
  const active = document.querySelector('.main-nav .nav-btn.active');
  settingsButton.classList.toggle('v84-proxy-active', Boolean(active && active.classList.contains('nav-overflow')));
}

// 包裝既有函式：導覽排序變更、切換主頁後同步手機導覽狀態。
(function wrapNavigationFunctions() {
  const originalApply = window.applyNavigationOrder;
  if (typeof originalApply === 'function') {
    window.applyNavigationOrder = function () { originalApply.apply(this, arguments); v84MarkNavOverflow(); };
  }
  const originalSwitch = window.switchMainTab;
  if (typeof originalSwitch === 'function') {
    window.switchMainTab = function () { const result = originalSwitch.apply(this, arguments); v84SyncProxyActive(); return result; };
  }
})();

// 快速上下按鈕
(function setupJumpControls() {
  const controls = document.querySelector('.report-jump-controls');
  if (!controls) return;
  let hideTimer = null;
  const update = () => {
    const scroller = document.scrollingElement || document.documentElement;
    const top = scroller.scrollTop;
    const remaining = scroller.scrollHeight - scroller.clientHeight - top;
    const longPage = scroller.scrollHeight > scroller.clientHeight * 1.6;
    controls.classList.toggle('at-top', top < 200);
    controls.classList.toggle('at-bottom', remaining < 200);
    if (!longPage) { controls.classList.remove('is-visible'); return; }
    controls.classList.add('is-visible');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!controls.matches(':hover') && !controls.contains(document.activeElement)) controls.classList.remove('is-visible');
    }, 2000);
  };
  window.addEventListener('scroll', update, { passive: true });
  controls.addEventListener('focusin', () => controls.classList.add('is-visible'));
})();

document.addEventListener('DOMContentLoaded', v84MarkNavOverflow);
V84_MOBILE_QUERY.addEventListener?.('change', v84SyncProxyActive);
