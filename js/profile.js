// 版本號唯一來源（發版請用 tools/bump-version.py 一併更新 index.html、Service Worker 與 README）
var APP_VERSION = 'v8.5.0';
window.APP_VERSION = APP_VERSION;

  (() => {
    // 用途：代理 localStorage，讓試用網址只看到自己的資料命名空間。
    // 安全：試用空間仍不可讀取設備資料；正式空間會把舊 localonly_ 資料遷移到可同步的 shopee_ 鍵。
    const nativeStorage = window.localStorage;
    const requested = new URLSearchParams(window.location.search).get('profile') || '';
    const safeProfile = /^[A-Za-z0-9_-]{3,40}$/.test(requested) ? requested : 'main';
    const isTrial = safeProfile !== 'main';
    const namespacePrefix = isTrial ? `shopee_profile_${safeProfile}__` : '';
    const allProfilePrefix = 'shopee_profile_';
    const visibleKeys = () => {
      const keys = [];
      for (let index = 0; index < nativeStorage.length; index++) {
        const rawKey = nativeStorage.key(index);
        if (!rawKey) continue;
        if (isTrial) {
          if (rawKey.startsWith(namespacePrefix)) keys.push(rawKey.slice(namespacePrefix.length));
        } else if (!rawKey.startsWith(allProfilePrefix)) {
          keys.push(rawKey);
        }
      }
      return keys;
    };
    const target = {
      get length() { return visibleKeys().length; },
      key(index) { return visibleKeys()[index] ?? null; },
      getItem(key) { return nativeStorage.getItem(namespacePrefix + String(key)); },
      setItem(key, value) { nativeStorage.setItem(namespacePrefix + String(key), String(value)); },
      removeItem(key) { nativeStorage.removeItem(namespacePrefix + String(key)); },
      clear() { visibleKeys().forEach(key => nativeStorage.removeItem(namespacePrefix + key)); }
    };
    window.APP_PROFILE = safeProfile;
    window.IS_TRIAL_PROFILE = isTrial;
    const legacyVaultKey = 'localonly_device_vault_v1';
    const cloudVaultKey = 'shopee_device_vault_v1';
    window.localDeviceVault = {
      getItem() {
        if (isTrial) return null;
        const current = nativeStorage.getItem(cloudVaultKey);
        const legacy = nativeStorage.getItem(legacyVaultKey);
        // v7.0.0 用途：首次開啟新版時搬移既有帳密，避免使用者重新輸入。
        if (current === null && legacy !== null) {
          nativeStorage.setItem(cloudVaultKey, legacy);
          nativeStorage.removeItem(legacyVaultKey);
          return legacy;
        }
        return current;
      },
      setItem(value) { if (!isTrial) nativeStorage.setItem(cloudVaultKey, String(value)); },
      removeItem() { if (!isTrial) nativeStorage.removeItem(cloudVaultKey); }
    };
    window.appStorage = new Proxy(target, {
      ownKeys: visibleKeys,
      getOwnPropertyDescriptor() { return { enumerable:true, configurable:true }; }
    });
  })();
