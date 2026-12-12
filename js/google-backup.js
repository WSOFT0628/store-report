  // 用途：處理 Google 驗證、AppData 備份上傳／下載，以及本機與雲端版本選擇。
  // 資料：收集 shopee_ 勤務資料與設備帳密；試用空間仍完全停用雲端同步。
  const CLIENT_ID = '879549181954-r1eai9agafnkp69o0cgbfcttegh39vju.apps.googleusercontent.com';
  const DISCOVERY_DOC = 'https://www.googleapis.com/discovery/v1/apis/drive/v3/rest';
  const SCOPES = 'https://www.googleapis.com/auth/drive.appdata';

  let tokenClient;
  let gapiInited = false;
  let gsisInited = false;
  const CLOUD_BACKUP_NAME = 'shopee_system_backup.json';
  const GOOGLE_TOKEN_KEY = 'gdrive_access_token';
  const GOOGLE_TOKEN_EXPIRY_KEY = 'gdrive_access_token_expiry';
  const GOOGLE_CONNECTED_KEY = 'shopee_google_connected';
  const GOOGLE_TOKEN_EXPIRY_MARGIN_MS = 60 * 1000;
  let pendingCloudDownload = null;
  let tokenRequestPromise = null;

  // v7.0.6：保存權杖與到期時間，讓重新開啟分頁時可恢復連線；到期後再由 GIS 嘗試續權。
  function saveGoogleToken(resp) {
      if (!resp?.access_token) return;
      const expiresInMs = Math.max(0, Number(resp.expires_in || 3600)) * 1000;
      localStorage.setItem(GOOGLE_TOKEN_KEY, resp.access_token);
      localStorage.setItem(GOOGLE_TOKEN_EXPIRY_KEY, String(Date.now() + expiresInMs));
      localStorage.setItem(GOOGLE_CONNECTED_KEY, 'true');
      gapi.client.setToken({ access_token: resp.access_token });
  }

  function restoreGoogleToken() {
      const accessToken = localStorage.getItem(GOOGLE_TOKEN_KEY);
      const expiresAt = Number(localStorage.getItem(GOOGLE_TOKEN_EXPIRY_KEY) || 0);
      if (!accessToken || expiresAt <= Date.now() + GOOGLE_TOKEN_EXPIRY_MARGIN_MS) {
          localStorage.removeItem(GOOGLE_TOKEN_KEY);
          localStorage.removeItem(GOOGLE_TOKEN_EXPIRY_KEY);
          return false;
      }
      gapi.client.setToken({ access_token: accessToken });
      return true;
  }

  function clearGoogleToken() {
      localStorage.removeItem(GOOGLE_TOKEN_KEY);
      localStorage.removeItem(GOOGLE_TOKEN_EXPIRY_KEY);
      try { gapi.client.setToken(null); } catch (e) {}
  }

  function isGoogleAuthError(err) {
      const status = Number(err?.status || err?.result?.error?.code || 0);
      const message = String(err?.result?.error?.message || err?.message || '').toLowerCase();
      return status === 401 || message.includes('invalid credentials') || message.includes('login required');
  }

  // v7.0.6：統一請求權杖。曾連線過時先使用 prompt:''，只有 Google 無法靜默續權才提示使用者操作。
  function requestGoogleToken(options = {}) {
      if (!gsisInited || !tokenClient) return Promise.reject(new Error('Google Identity Services 尚未完成載入'));
      if (tokenRequestPromise) return tokenRequestPromise;
      const interactive = options.interactive === true;
      tokenRequestPromise = new Promise((resolve, reject) => {
          tokenClient.callback = (resp) => {
              tokenRequestPromise = null;
              if (resp?.error) {
                  reject(resp);
                  return;
              }
              saveGoogleToken(resp);
              updateSyncUIConnected();
              resolve(resp);
          };
          tokenClient.requestAccessToken({ prompt: interactive ? 'select_account' : '' });
      });
      return tokenRequestPromise;
  }

  // v8.0.0：Google 只在使用者主動操作人工備份時要求登入；不再背景靜默續權。
  async function withGoogleAuthRetry(operation) {
      try {
          return await operation();
      } catch (err) {
          if (!isGoogleAuthError(err)) throw err;
          clearGoogleToken();
          await requestGoogleToken({ interactive:true });
          return operation();
      }
  }

  // v8.4.0：Google 備份元件不再於每次開啟時載入；使用者進入系統設定或按下備份時才載入。
  let googleLibsRequested = false;
  function ensureGoogleBackupLibs() {
      if (googleLibsRequested || window.IS_TRIAL_PROFILE || window.location.protocol === 'file:') return;
      googleLibsRequested = true;
      [['https://apis.google.com/js/api.js', gapiLoaded], ['https://accounts.google.com/gsi/client', gisLoaded]].forEach(([src, onload]) => {
          const script = document.createElement('script');
          script.src = src; script.async = true; script.onload = onload;
          script.onerror = () => { googleLibsRequested = false; };
          document.head.appendChild(script);
      });
  }
  window.ensureGoogleBackupLibs = ensureGoogleBackupLibs;

  function gapiLoaded() {
      try { gapi.load('client', initializeGapiClient); } catch(e) {}
  }

  async function initializeGapiClient() {
      try {
          await gapi.client.init({ discoveryDocs: [DISCOVERY_DOC] });
          gapiInited = true;
          // v8.0.0：刻意不還原權杖、不檢查 Drive，也不觸發帳號選擇視窗。
          clearGoogleToken();
          maybeEnableSyncUI();
      } catch (err) {
          console.error("GAPI 初始化失敗:", err);
      }
  }

  function gisLoaded() {
      try {
          tokenClient = google.accounts.oauth2.initTokenClient({
              client_id: CLIENT_ID,
              scope: SCOPES,
              callback: async (resp) => {
                  if (resp.error !== undefined) return;
                  saveGoogleToken(resp);
                  updateSyncUIConnected();
                  showToast("☁️ Google 雲端連線成功！");
                  inspectCloudBackup({ source: 'login' });
              },
          });
          gsisInited = true;
          maybeEnableSyncUI();
          // v8.0.0：載入 GIS 只準備人工備份按鈕，不在背景要求或恢復 Google 帳號。
      } catch (err) {
          console.error("GIS 初始化失敗:", err);
      }
  }

  function updateSyncUIConnected() {
      if (window.IS_TRIAL_PROFILE) return;
      const loginBtn = document.getElementById('gdrive-login-btn');
      if (loginBtn) {
        loginBtn.innerText = "✅ Google 備份已連線";
          loginBtn.style.background = "#2ea44f";
          loginBtn.style.opacity = '1';
      }
  }

  function maybeEnableSyncUI() {
      if (window.IS_TRIAL_PROFILE) {
          const loginBtn = document.getElementById('gdrive-login-btn');
          if (loginBtn) { loginBtn.textContent = '試用模式不連接雲端'; loginBtn.disabled = true; loginBtn.style.opacity = '.55'; }
          return;
      }
      if (gapiInited && gsisInited) {
          const loginBtn = document.getElementById('gdrive-login-btn');
          if (loginBtn) { loginBtn.style.opacity = '1'; loginBtn.disabled = false; }
      }
  }

  function handleAuthClick() {
      if (window.IS_TRIAL_PROFILE) {
          showToast('🧪 試用資料空間已停用 Google 雲端同步，不會影響正式資料。', 4000);
          return;
      }
      if (window.location.protocol === 'file:') {
          showToast("⚠️ 本地檔案 (file://) 開啟無法使用 Google 雲端登入！\n請將網頁託管於 GitHub Pages 或使用 Live Server 開啟。");
          return;
      }

      if (!gsisInited || !tokenClient) {
          ensureGoogleBackupLibs();
          showToast("⏳ Google 服務載入中，請約 2 秒後再按一次。");
          return;
      }

      const hasToken = Boolean(gapi.client?.getToken()?.access_token);
      if (hasToken) {
          updateSyncUIConnected();
          inspectCloudBackup({ source:'manual' });
          return;
      }
      requestGoogleToken({ interactive:true })
          .then(() => {
              showToast("☁️ Google 雲端連線成功！");
              inspectCloudBackup({ source:'login' });
          })
          .catch(() => showToast('⚠️ Google 登入未完成，請再試一次。', 3500));
  }

  function markCloudPending(options = {}) {
    if (window.IS_TRIAL_PROFILE) {
      appStorage.removeItem('shopee_cloud_pending');
      appStorage.setItem('shopee_last_local_save', new Date().toISOString());
      if (typeof updateSystemStatus === 'function') updateSystemStatus();
      if (typeof updateReportSaveStatus === 'function') updateReportSaveStatus();
      return;
    }
    appStorage.setItem('shopee_cloud_pending', 'true');
    appStorage.setItem('shopee_last_local_save', new Date().toISOString());
    if (typeof updateSystemStatus === 'function') updateSystemStatus();
    if (typeof updateReportSaveStatus === 'function') updateReportSaveStatus();
    // v8.0.0：所有既有功能只要標記本機已變更，就一併排入 Supabase 自動同步。
    // 錯誤處理可傳入 schedule:false，避免失敗後形成無限重試。
    if (options.schedule !== false && typeof window.scheduleSupabaseSyncFromLocalChange === 'function') {
      window.scheduleSupabaseSyncFromLocalChange();
    }
  }

  function markCloudSynced() {
    appStorage.removeItem('shopee_cloud_pending');
    appStorage.setItem('shopee_last_cloud_sync', new Date().toISOString());
    if (typeof updateSystemStatus === 'function') updateSystemStatus();
    if (typeof updateReportSaveStatus === 'function') updateReportSaveStatus();
  }

  function escapeDriveQueryValue(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }

  async function findCloudBackupFile() {
    const response = await withGoogleAuthRetry(() => gapi.client.drive.files.list({
      spaces: 'appDataFolder',
      q: `name = '${escapeDriveQueryValue(CLOUD_BACKUP_NAME)}' and trashed = false`,
      fields: 'files(id,name,modifiedTime,size)',
      orderBy: 'modifiedTime desc',
      pageSize: 10
    }));
    const files = response.result.files || [];
    return files.find(file => file.name === CLOUD_BACKUP_NAME) || null;
  }

  function updateCloudLocationUI(file = null, state = '') {
    const el = document.getElementById('cloud-location-info');
    if (!el) return;
    const modified = file?.modifiedTime ? new Date(file.modifiedTime).toLocaleString('zh-TW', { hour12:false }) : '尚無雲端檔案';
    const fileId = file?.id || appStorage.getItem('shopee_cloud_file_id') || '尚未建立';
    el.innerHTML = `<b>雲端位置：</b>Google Drive › 應用程式隱藏資料區<br><b>檔名：</b>${CLOUD_BACKUP_NAME}<br><b>檔案 ID：</b><span style="word-break:break-all">${fileId}</span><br><b>雲端最後更新：</b>${modified}${state ? `<br><b>狀態：</b>${state}` : ''}`;
  }

  async function inspectCloudBackup(options = {}) {
    if (window.IS_TRIAL_PROFILE) {
      if (options.source === 'manual') showToast('🧪 試用空間不連接 Google 雲端。', 3000);
      return;
    }
    if (!gapiInited || !gapi.client?.getToken?.()) {
      if (options.source === 'manual') showToast('請先連接 Google 雲端，再檢查備份位置。', 3500);
      return;
    }
    try {
      const file = await findCloudBackupFile();
      if (!file) {
        updateCloudLocationUI(null, '已連線；雲端尚未建立備份');
        return;
      }
      appStorage.setItem('shopee_cloud_file_id', file.id);
      const source = options.source || 'inspect';
      const knownModifiedTime = appStorage.getItem('shopee_cloud_modified_time') || '';
      const remoteModifiedTime = file.modifiedTime || '';
      const localPending = appStorage.getItem('shopee_cloud_pending') === 'true';
      const snoozedVersion = sessionStorage.getItem('shopee_cloud_choice_snoozed_version') || '';

      // v7.1.19：重新開啟頁面時不再無條件彈出雲端選擇。
      // 同一雲端版本、本機尚有未同步填寫資料，或本次使用已選擇「稍後」時，均不阻擋操作。
      const sameKnownVersion = Boolean(remoteModifiedTime && knownModifiedTime && remoteModifiedTime === knownModifiedTime);
      const snoozedThisVersion = Boolean(remoteModifiedTime && remoteModifiedTime === snoozedVersion);
      const manualInspection = source === 'manual';
      if (!manualInspection && (sameKnownVersion || localPending || snoozedThisVersion)) {
        const state = localPending
          ? '已連線；本機有未同步資料，先保留本機並等待同步'
          : '已連線；雲端資料無新版本';
        updateCloudLocationUI(file, state);
        return;
      }
      updateCloudLocationUI(file, '偵測到新的雲端備份，等待你決定是否套用');
      await pullScheduleFromDrive({ file, requireConfirmation:true, source:options.source || 'inspect' });
    } catch (err) {
      console.error('檢查雲端備份失敗:', err);
      updateCloudLocationUI(null, '無法讀取雲端備份資訊');
    }
  }

  async function syncScheduleToDrive(options = {}) {
    const manual = options.manual === true;
    if (window.IS_TRIAL_PROFILE) {
      if (manual) showToast('🧪 試用資料只保存於此試用空間，不會寫入 Google 雲端。', 4000);
      return false;
    }
    if (!gapiInited || !gapi.client || !gapi.client.getToken()) {
      if (manual) ensureGoogleBackupLibs();
      markCloudPending();
      if (manual) showToast('💾 資料已安全暫存於瀏覽器；連接 Google 後可再同步雲端。', 4000);
      return false;
    }

    try {
      if (manual) showToast("☁️ 正在準備打包資料並寫入 Google 雲端...");
      // v7.0.0 用途：同步前觸發舊設備帳密遷移，確保未曾開啟設備視窗也不會漏備份。
      if (typeof getDeviceVaultData === 'function') getDeviceVaultData();
      const allData = {};
      for (let i = 0; i < appStorage.length; i++) {
        const key = appStorage.key(i);
        if (key.startsWith('shopee_') && key !== 'shopee_cloud_pending') {
          allData[key] = appStorage.getItem(key);
        }
      }
      const fileContent = JSON.stringify(allData);
      
      const cloudFile = await findCloudBackupFile();
      let fileId = cloudFile?.id || null;

      const metadata = {
        name: CLOUD_BACKUP_NAME,
        mimeType: 'application/json',
        parents: fileId ? [] : ['appDataFolder']
      };

      let savedFile = cloudFile;
      if (fileId) {
        await withGoogleAuthRetry(() => gapi.client.request({
          path: `/upload/drive/v3/files/${fileId}`,
          method: 'PATCH',
          params: { uploadType: 'media' },
          body: fileContent
        }));
      } else {
        const boundary = '314159265358979323846';
        const delimiter = "\r\n--" + boundary + "\r\n";
        const close_delim = "\r\n--" + boundary + "--";

        const multipartResponseBody =
          delimiter +
          'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
          JSON.stringify(metadata) +
          delimiter +
          'Content-Type: application/json\r\n\r\n' +
          fileContent +
          close_delim;

        const created = await withGoogleAuthRetry(() => gapi.client.request({
          path: '/upload/drive/v3/files',
          method: 'POST',
          params: { uploadType: 'multipart' },
          headers: {
            'Content-Type': 'multipart/related; boundary="' + boundary + '"'
          },
          body: multipartResponseBody
        }));
        savedFile = created.result || null;
      }

      if (manual) showToast("✅ 雲端同步完成！所有巡店與班表資料已安全備份。");
      markCloudSynced();
      const refreshedFile = await findCloudBackupFile();
      if (refreshedFile) {
        appStorage.setItem('shopee_cloud_file_id', refreshedFile.id);
        appStorage.setItem('shopee_cloud_modified_time', refreshedFile.modifiedTime || '');
      }
      updateCloudLocationUI(refreshedFile || savedFile, '同步完成');
      updateSystemStatus();
      return true;
    } catch (err) {
      console.error("雲端同步失敗:", err);
      markCloudPending();
      if (manual) showToast("💾 雲端暫時異常，資料已保留在瀏覽器，可稍後重試。", 4500);
      return false;
    }
  }

  async function pullScheduleFromDrive(options = {}) {
    if (window.IS_TRIAL_PROFILE) return;
    if (!gapiInited || !gapi.client || !gapi.client.getToken()) return;

    try {
      const file = options.file || await findCloudBackupFile();
      if (file) {
        const fileId = file.id;
        const fileRes = await withGoogleAuthRetry(() => gapi.client.drive.files.get({
          fileId: fileId,
          alt: 'media'
        }));

        if (fileRes.body) {
          try {
            const remoteData = JSON.parse(fileRes.body);
            if (options.requireConfirmation !== false) {
              pendingCloudDownload = { remoteData, file };
              openCloudChoiceModal(file);
              return;
            }
            applyCloudData(remoteData, file);
          } catch(e) {
            appStorage.setItem('shopee_user_schedule', fileRes.body);
            loadWeekSchedule();
          }
        }
      }
    } catch (err) {
      console.error("拉取雲端資料失敗:", err);
    }
  }

  function applyCloudData(remoteData, file = null) {
    const recovery = {};
    for (let i = 0; i < appStorage.length; i++) {
      const key = appStorage.key(i);
      if (key?.startsWith('shopee_')) recovery[key] = appStorage.getItem(key);
    }
    sessionStorage.setItem('shopee_before_cloud_restore', JSON.stringify(recovery));
    Object.keys(remoteData).forEach(key => {
      if (key.startsWith('shopee_')) appStorage.setItem(key, remoteData[key]);
    });
    if (file?.id) appStorage.setItem('shopee_cloud_file_id', file.id);
    if (file?.modifiedTime) appStorage.setItem('shopee_cloud_modified_time', file.modifiedTime);
    markCloudSynced();
    handleDailyRollover(); reloadStoresDataFromStorage(); resetActiveViewsToTodayAfterRestore(); updateHistoryDropdown();
    loadWeekSchedule(); renderMonthView(); renderDayView(); loadData(false); updateDraftLabels(); renderTodayDashboard(); renderV82ReportPhotos(); updateSubjectConfirmationUI(); updateReportProgress();
    updateCloudLocationUI(file, '已套用雲端資料；套用前本機資料已建立復原快照');
    showToast('☁️ 已依你的選擇套用雲端備份。', 3500);
  }

  function openCloudChoiceModal(file) {
    const modal = document.getElementById('cloud-choice-modal');
    const info = document.getElementById('cloud-choice-info');
    if (info) info.textContent = `雲端檔案：${file.name}｜更新：${file.modifiedTime ? new Date(file.modifiedTime).toLocaleString('zh-TW', {hour12:false}) : '未知'}。系統不會自動覆蓋，請選擇要保留哪份資料。`;
    modal?.classList.add('active');
  }

  function closeCloudChoiceModal() {
    const remoteVersion = pendingCloudDownload?.file?.modifiedTime || '';
    if (remoteVersion) sessionStorage.setItem('shopee_cloud_choice_snoozed_version', remoteVersion);
    pendingCloudDownload = null;
    document.getElementById('cloud-choice-modal')?.classList.remove('active');
  }

  function keepLocalCloudChoice() {
    pendingCloudDownload = null;
    document.getElementById('cloud-choice-modal')?.classList.remove('active');
    markCloudPending();
    showToast('💾 已保留目前本機資料；雲端資料未套用。', 3500);
  }

  function useCloudCloudChoice() {
    if (!pendingCloudDownload) return;
    const selected = pendingCloudDownload;
    pendingCloudDownload = null;
    sessionStorage.removeItem('shopee_cloud_choice_snoozed_version');
    document.getElementById('cloud-choice-modal')?.classList.remove('active');
    applyCloudData(selected.remoteData, selected.file);
  }

  async function overwriteCloudWithLocalChoice() {
    pendingCloudDownload = null;
    sessionStorage.removeItem('shopee_cloud_choice_snoozed_version');
    document.getElementById('cloud-choice-modal')?.classList.remove('active');
    await syncScheduleToDrive({ manual:true });
  }
