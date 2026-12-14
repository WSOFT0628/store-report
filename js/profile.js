// 版本號唯一來源（發版請用 tools/bump-version.py 一併更新 index.html、Service Worker 與 README）
var APP_VERSION = 'v8.8.1';
window.APP_VERSION = APP_VERSION;

/*
 * 儲存層與啟動器 v8.6.0
 * --------------------------------------------------------------
 * 為什麼改用 IndexedDB：
 *   wsoft0628.github.io 底下的所有專案共用同一份 localStorage（約 5 MB），
 *   其他專案的暫存一多，勤務助手就存不進去（QuotaExceededError）。
 *   IndexedDB 容量大得多，也不再跟其他專案搶空間。
 *
 * 運作方式：
 *   - appStorage 仍是同步介面（getItem／setItem），資料放在記憶體，寫入時立即排程存進 IndexedDB。
 *   - 第一次開新版時，把 localStorage 裡勤務助手的資料（shopee_、clock_format_、localonly_）搬到
 *     IndexedDB，確認寫入成功後才從 localStorage 刪除，把空間還給其他專案。
 *   - 主程式（app.js 等）要等資料載入完成才執行，所以 index.html 用 data-src 標記，由這裡依序載入。
 *   - 瀏覽器不支援 IndexedDB 時，自動退回原本的 localStorage。
 *   - 雲端（Supabase）仍是正本：任何裝置用帳號登入後，都會從雲端下載全部資料。
 */
(() => {
  const nativeStorage = window.localStorage;
  const requested = new URLSearchParams(window.location.search).get('profile') || '';
  const safeProfile = /^[A-Za-z0-9_-]{3,40}$/.test(requested) ? requested : 'main';
  const isTrial = safeProfile !== 'main';
  const namespacePrefix = isTrial ? `shopee_profile_${safeProfile}__` : '';
  const allProfilePrefix = 'shopee_profile_';
  const APP_KEY_PATTERN = /^(shopee_|clock_format_|localonly_)/;
  const DB_NAME = 'store-report-app';
  const DB_STORE = 'kv';
  const MIGRATED_FLAG = '__migrated_from_localstorage_v1';
  const STORAGE_MARKER = 'store_report_storage_backend';

  // ---------- 後端：記憶體＋IndexedDB（失敗時退回 localStorage） ----------
  const memory = new Map();
  const pending = new Map();
  let db = null;
  let backend = 'loading';
  let flushTimer = null;

  const nativeBackend = {
    keys: () => { const keys = []; for (let i = 0; i < nativeStorage.length; i++) { const k = nativeStorage.key(i); if (k) keys.push(k); } return keys; },
    get: key => nativeStorage.getItem(key),
    set: (key, value) => nativeStorage.setItem(key, value),
    remove: key => nativeStorage.removeItem(key)
  };
  const memoryBackend = {
    keys: () => [...memory.keys()].filter(k => !k.startsWith('__')),
    get: key => (memory.has(key) ? memory.get(key) : null),
    set: (key, value) => { memory.set(key, value); pending.set(key, value); scheduleFlush(); },
    remove: key => { memory.delete(key); pending.set(key, null); scheduleFlush(); }
  };
  const active = () => (backend === 'indexeddb' ? memoryBackend : nativeBackend);

  function scheduleFlush() {
    if (flushTimer) return;
    flushTimer = setTimeout(flushPending, 0);
  }

  function flushPending() {
    flushTimer = null;
    if (!db || !pending.size) return Promise.resolve();
    const batch = [...pending.entries()];
    pending.clear();
    return new Promise(resolve => {
      let tx;
      try { tx = db.transaction(DB_STORE, 'readwrite'); }
      catch (error) { batch.forEach(([k, v]) => { if (!pending.has(k)) pending.set(k, v); }); console.error('IndexedDB 交易失敗', error); resolve(); return; }
      const store = tx.objectStore(DB_STORE);
      batch.forEach(([key, value]) => (value === null ? store.delete(key) : store.put(value, key)));
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => {
        console.error('IndexedDB 寫入失敗', tx.error);
        batch.forEach(([k, v]) => { if (!pending.has(k)) pending.set(k, v); });
        if (typeof window.showToast === 'function') window.showToast('⚠️ 本機儲存失敗，資料暫存在畫面中，請先同步到雲端。', 6000);
        resolve();
      };
    });
  }
  // 關閉或切走頁面前，把還沒寫完的資料寫進去
  window.addEventListener('pagehide', () => { flushPending(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPending(); });

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('此瀏覽器不支援 IndexedDB'));
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('IndexedDB 被其他分頁占用'));
    });
  }

  function loadAll(database) {
    return new Promise((resolve, reject) => {
      const request = database.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).openCursor();
      request.onsuccess = () => { const cursor = request.result; if (cursor) { memory.set(cursor.key, cursor.value); cursor.continue(); } else resolve(); };
      request.onerror = () => reject(request.error);
    });
  }

  // 第一次：把 localStorage 的勤務助手資料搬到 IndexedDB，寫入成功後才刪除
  async function migrateFromLocalStorage() {
    if (memory.has(MIGRATED_FLAG)) return 0;
    const keys = nativeBackend.keys().filter(k => APP_KEY_PATTERN.test(k));
    keys.forEach(key => { if (!memory.has(key)) { const value = nativeStorage.getItem(key); memory.set(key, value); pending.set(key, value); } });
    memory.set(MIGRATED_FLAG, new Date().toISOString());
    pending.set(MIGRATED_FLAG, memory.get(MIGRATED_FLAG));
    await flushPending();
    if (pending.size) throw new Error('搬移資料寫入 IndexedDB 失敗');
    keys.forEach(key => { try { nativeStorage.removeItem(key); } catch {} });
    return keys.length;
  }

  // ---------- appStorage：同步介面，與舊版相容 ----------
  const visibleKeys = () => {
    const keys = [];
    active().keys().forEach(rawKey => {
      if (isTrial) { if (rawKey.startsWith(namespacePrefix)) keys.push(rawKey.slice(namespacePrefix.length)); }
      else if (!rawKey.startsWith(allProfilePrefix)) keys.push(rawKey);
    });
    return keys;
  };
  const target = {
    get length() { return visibleKeys().length; },
    key(index) { return visibleKeys()[index] ?? null; },
    getItem(key) { return active().get(namespacePrefix + String(key)); },
    setItem(key, value) { active().set(namespacePrefix + String(key), String(value)); },
    removeItem(key) { active().remove(namespacePrefix + String(key)); },
    clear() { visibleKeys().forEach(key => active().remove(namespacePrefix + key)); }
  };
  window.APP_PROFILE = safeProfile;
  window.IS_TRIAL_PROFILE = isTrial;
  const legacyVaultKey = 'localonly_device_vault_v1';
  const cloudVaultKey = 'shopee_device_vault_v1';
  window.localDeviceVault = {
    getItem() {
      if (isTrial) return null;
      const current = active().get(cloudVaultKey);
      const legacy = active().get(legacyVaultKey);
      // v7.0.0 用途：首次開啟新版時搬移既有帳密，避免使用者重新輸入。
      if (current === null && legacy !== null) {
        active().set(cloudVaultKey, legacy);
        active().remove(legacyVaultKey);
        return legacy;
      }
      return current;
    },
    setItem(value) { if (!isTrial) active().set(cloudVaultKey, String(value)); },
    removeItem() { if (!isTrial) active().remove(cloudVaultKey); }
  };
  window.appStorage = new Proxy(target, {
    ownKeys: visibleKeys,
    getOwnPropertyDescriptor() { return { enumerable: true, configurable: true }; }
  });
  window.appStorageInfo = () => ({ backend, keys: visibleKeys().length, pending: pending.size, flush: flushPending });

  // ---------- 啟動器：資料就緒＋畫面就緒後，依序載入主程式 ----------
  let domReady = document.readyState !== 'loading';
  let loadFired = document.readyState === 'complete';
  document.addEventListener('DOMContentLoaded', () => { domReady = true; }, { once: true });
  window.addEventListener('load', () => { loadFired = true; }, { once: true });
  const whenDomReady = () => (domReady ? Promise.resolve() : new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true })));

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = false;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`無法載入 ${src}`));
      document.body.appendChild(script);
    });
  }

  async function prepareStorage() {
    try {
      db = await Promise.race([openDatabase(), new Promise((_, reject) => setTimeout(() => reject(new Error('IndexedDB 開啟逾時')), 5000))]);
      await loadAll(db);
      backend = 'indexeddb';
      const moved = await migrateFromLocalStorage();
      if (moved) console.info(`已將 ${moved} 筆資料從 localStorage 搬到 IndexedDB`);
      try { nativeStorage.setItem(STORAGE_MARKER, 'indexeddb-v1'); } catch {}
    } catch (error) {
      console.warn('改用 localStorage：', error);
      backend = 'localstorage';
      db = null;
      // 搬移中途失敗：記憶體裡的資料不採用，回到 localStorage 原樣
      memory.clear(); pending.clear();
    }
  }

  async function boot() {
    await Promise.all([prepareStorage(), whenDomReady()]);
    const deferred = [...document.querySelectorAll('script[data-src]')];
    for (const tag of deferred) await loadScript(tag.dataset.src);
    // 主程式是在 DOMContentLoaded 之後才載入，所以補發一次，讓它們的初始化照常執行
    document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
    if (loadFired) window.dispatchEvent(new Event('load'));
  }

  window.APP_BOOT = boot().catch(error => {
    console.error('啟動失敗', error);
    document.body.insertAdjacentHTML('afterbegin', `<div role="alert" style="padding:16px;background:#FDECEC;color:#7A1D15;font-weight:700">勤務助手啟動失敗：${String(error.message || error)}。請重新整理頁面。</div>`);
  });
})();
