/*
 * 核心功能維護地圖
 * 1679–2013：回報日期、每日草稿、檢查點與跨日救援。
 * 2014–2653：門市、主畫面、科目判定、跨店時效、今日項目、到離店與首頁 QR。
 * 2654–3302：日報、科目確認、正式預覽及門市管理。
 * 3303–4215：週／日／月班表、Excel 同步、草稿頁籤與拖曳路線。
 * 4216–5337：保存、計算、文字複製、Excel 匯入、系統狀態及 JSON 備份。
 * 5338 起：到店工具箱、QR 預設／綁定、本機設備資料及勤務資料庫。
 */

let currentDraftKey = 'shopee_report_draft_1';
let currentSelectedDayKey = formatDateISO(new Date());
let is12HourFormat = appStorage.getItem('clock_format_12h') === 'true';
let currentViewingReportDateKey = formatDateISO(new Date());
let isViewingHistoricalReport = false;
const REPORT_CHECKPOINTS_KEY = 'shopee_report_checkpoints_v1';
const REPORT_CHECKPOINT_LIMIT_PER_STORE = 10;

// 功能：正式／試用網址與巡店保存。試用網址隔離資料；檢查點按日期＋門市保留可回復版本。

function buildProfileUrl(profileId) {
  const url = new URL(window.location.href);
  url.search = '';
  if (profileId && profileId !== 'main') url.searchParams.set('profile', profileId);
  return url.toString();
}

function createTrialProfileLink() {
  const randomPart = (window.crypto?.getRandomValues)
    ? Array.from(window.crypto.getRandomValues(new Uint8Array(5)), value => value.toString(36)).join('').slice(0, 9)
    : Math.random().toString(36).slice(2, 11);
  const profileId = `trial-${Date.now().toString(36)}-${randomPart}`;
  copyText(buildProfileUrl(profileId), '獨立試用網址');
  showToast('🧪 已建立並複製獨立試用網址；對方的資料不會進入你的正式空間。', 5000);
}

function copyCurrentProfileLink() {
  if (!window.IS_TRIAL_PROFILE) {
    createTrialProfileLink();
    return;
  }
  copyText(buildProfileUrl(window.APP_PROFILE), '目前試用網址');
}

function exitTrialProfile() {
  window.location.href = buildProfileUrl('main');
}

function initProfileUI() {
  if (!window.IS_TRIAL_PROFILE) return;
  document.documentElement.dataset.profileMode = 'trial';
  const banner = document.getElementById('trial-profile-banner');
  if (banner) {
    banner.classList.add('active');
    banner.textContent = `🧪 試用資料空間：${window.APP_PROFILE}｜與正式資料隔離・雲端同步已停用`;
  }
  ['copy-current-profile-btn','exit-trial-profile-btn'].forEach(id => {
    const button = document.getElementById(id);
    if (button) button.style.display = 'block';
  });
  const loginBtn = document.getElementById('gdrive-login-btn');
  const syncBtn = document.getElementById('gdrive-sync-btn');
  [loginBtn, syncBtn].forEach(button => {
    if (!button) return;
    button.disabled = true;
    button.style.opacity = '.55';
  });
  if (loginBtn) loginBtn.textContent = '試用模式不連接雲端';
  if (syncBtn) syncBtn.textContent = '試用模式不寫入雲端';
  const clearBtn = document.getElementById('clear-web-memory-btn');
  if (clearBtn) clearBtn.textContent = '🧹 清除此試用空間資料';
}

function getReportCheckpoints() {
  try {
    const parsed = JSON.parse(appStorage.getItem(REPORT_CHECKPOINTS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function getCheckpointDateKey(data) {
  return getDraftDateKey(data, currentViewingReportDateKey) || currentViewingReportDateKey;
}

function saveReportCheckpoint(data, label = '手動保存') {
  const storeName = String(data?.shopName || '').trim();
  if (!storeName) return null;
  const dateKey = getCheckpointDateKey(data);
  const storeIdentity = getStoreNameIdentity(storeName);
  const savedAt = new Date().toISOString();
  const checkpoint = {
    id: `checkpoint_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    dateKey,
    storeIdentity,
    storeName,
    shift: String(data.shift || ''),
    savedAt,
    label,
    data: JSON.parse(JSON.stringify(data))
  };
  const all = [checkpoint, ...getReportCheckpoints()];
  const groupCounts = {};
  const kept = all.filter(item => {
    const group = `${item.dateKey}|${item.storeIdentity}`;
    groupCounts[group] = (groupCounts[group] || 0) + 1;
    return groupCounts[group] <= REPORT_CHECKPOINT_LIMIT_PER_STORE;
  }).slice(0, 120);
  appStorage.setItem(REPORT_CHECKPOINTS_KEY, JSON.stringify(kept));
  appStorage.setItem('shopee_cloud_pending', 'true');
  return checkpoint;
}

function formatCheckpointTime(iso, includeDate = false) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '時間不明';
  const time = date.toLocaleTimeString('zh-TW', { hour12:false, hour:'2-digit', minute:'2-digit', second:'2-digit' });
  return includeDate ? `${date.toLocaleDateString('zh-TW')} ${time}` : time;
}

function getCheckpointStats(data) {
  const confirmed = Object.values(data?._confirmedSubjects || {}).filter(Boolean).length;
  const filled = Object.entries(data || {}).filter(([key, value]) => /^c\d+_/.test(key) && String(value ?? '').trim() !== '').length;
  return { confirmed, filled };
}

function updateReportSaveStatus() {
  const panel = document.getElementById('report-save-status');
  if (!panel) return;
  let data = {};
  try { data = JSON.parse(appStorage.getItem(currentDraftKey) || '{}'); } catch (_) {}
  const storeName = String(data.shopName || document.getElementById('shopName')?.value || '').trim();
  if (!storeName) {
    panel.innerHTML = `<div class="report-save-status-main"><div class="report-save-status-title">💾 尚未選擇門市</div><div class="report-save-status-detail">選擇門市並儲存後，這裡會顯示明確的保存位置與時間。</div></div><span class="report-save-status-badge">本機暫存</span>`;
    return;
  }
  const identity = getStoreNameIdentity(storeName);
  const checkpoints = getReportCheckpoints().filter(item => item.dateKey === currentViewingReportDateKey && item.storeIdentity === identity);
  const latest = checkpoints[0];
  const autoSavedAt = data._lastAutoSavedAt || data._lastManualSavedAt;
  const slotName = getDraftName(currentDraftKey.replace('shopee_report_', ''));
  const cloudConfirmedAt=appStorage.getItem('shopee_last_cloud_sync');
  const cloudState = window.IS_TRIAL_PROFILE ? '試用空間・不連接雲端' : (!window.STORE_V8_CONNECTED ? '尚未連接雲端' : (appStorage.getItem('shopee_cloud_pending') === 'true' ? '雲端待同步' : (cloudConfirmedAt ? `雲端最近確認：${formatCheckpointTime(cloudConfirmedAt)}` : '雲端尚未確認')));
  const detail = latest
    ? `${currentViewingReportDateKey}・${getShortStoreName(storeName)}・${data.shift || '未選班別'}班｜位置：${slotName}｜最後手動保存 ${formatCheckpointTime(latest.savedAt)}｜共 ${checkpoints.length} 個檢查點｜${cloudState}`
    : `${currentViewingReportDateKey}・${getShortStoreName(storeName)}｜位置：${slotName}｜目前只有自動暫存${autoSavedAt ? `（${formatCheckpointTime(autoSavedAt)}）` : ''}｜${cloudState}`;
  panel.innerHTML = `<div class="report-save-status-main"><div class="report-save-status-title">${latest ? '✅ 手動檢查點已保存' : '🟠 自動暫存中'}</div><div class="report-save-status-detail">${escapeStoreHTML(detail)}</div></div><span class="report-save-status-badge">${latest ? `${checkpoints.length} 筆版本` : '本機暫存'}</span>`;
}

// 功能：歷史日期與跨日草稿救援，避免切換日期或午夜換日時把資料寫到錯誤日期。
function reportDateDisplay(dateKey) {
  const parts = String(dateKey || '').split('-').map(Number);
  return parts.length === 3 && parts.every(Number.isFinite) ? `${parts[1]}/${parts[2]}` : '';
}

function parseReportDateText(value) {
  const text = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})[\/-](\d{1,2})$/);
  if (!match) return '';
  const month = Number(match[1]);
  const day = Number(match[2]);
  const today = new Date();
  let year = today.getFullYear();
  if (today.getMonth() === 0 && month === 12) year--;
  const candidate = new Date(year, month - 1, day, 12);
  if (candidate.getMonth() !== month - 1 || candidate.getDate() !== day) return '';
  return formatDateISO(candidate);
}

function getDraftDateKey(draft, fallbackDateKey = formatDateISO(new Date())) {
  const value = String(draft?.date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const match = value.match(/^(\d{1,2})[\/-](\d{1,2})$/);
  if (!match) return '';
  const fallbackYear = Number(String(fallbackDateKey).slice(0, 4)) || new Date().getFullYear();
  return `${fallbackYear}-${String(Number(match[1])).padStart(2, '0')}-${String(Number(match[2])).padStart(2, '0')}`;
}

function rescueMisplacedDrafts(drafts, expectedDateKey) {
  const misplaced = drafts.filter(draft => getDraftDateKey(draft, expectedDateKey) !== expectedDateKey);
  const groups = {};
  misplaced.forEach(draft => {
    const actualDate = getDraftDateKey(draft, expectedDateKey);
    if (!actualDate) return;
    (groups[actualDate] ||= []).push(draft);
  });
  Object.entries(groups).forEach(([actualDate, items]) => {
    let existing = [];
    try {
      const parsed = JSON.parse(appStorage.getItem(`shopee_report_daily_${actualDate}`) || '[]');
      if (Array.isArray(parsed)) existing = parsed;
    } catch (_) {}
    items.forEach(item => {
      const identity = getStoreNameIdentity(item.shopName);
      const index = existing.findIndex(saved => getStoreNameIdentity(saved.shopName) === identity);
      if (index >= 0) existing[index] = item;
      else existing.push(item);
    });
    appStorage.setItem(`shopee_report_daily_${actualDate}`, JSON.stringify(existing));
  });
  return misplaced.length;
}

function setReportDateFeedback(message, type = 'info') {
  const feedback = document.getElementById('report-date-feedback');
  if (!feedback) return;
  feedback.textContent = message;
  feedback.style.color = type === 'success' ? 'var(--ops-success)' : (type === 'error' ? 'var(--ops-danger)' : 'var(--ops-muted)');
  feedback.style.fontWeight = type === 'info' ? 'normal' : 'bold';
}

// v7.1.8：回報工作區改為動態清單，不再預建 5 個空槽；數量隨班表與臨時追加增減。
const DRAFT_COUNT_KEY = 'shopee_report_draft_count';
function getWorkingDraftCount() {
  const saved = Number(appStorage.getItem(DRAFT_COUNT_KEY) || 0);
  if (saved > 0) return saved;
  let legacy = 0;
  for (let index = 1; index <= 100; index++) {
    if (appStorage.getItem(`shopee_report_draft_${index}`) !== null) legacy = index;
  }
  return legacy;
}
function getWorkingDraftKeys() {
  return Array.from({length:getWorkingDraftCount()}, (_, index) => `draft_${index + 1}`);
}
function replaceWorkingDrafts(drafts) {
  const oldCount = getWorkingDraftCount();
  const cleanupCount = Math.max(oldCount, drafts.length);
  for (let index = 1; index <= cleanupCount; index++) {
    const data = drafts[index - 1];
    const key = `shopee_report_draft_${index}`;
    if (data?.shopName) appStorage.setItem(key, JSON.stringify(data));
    else appStorage.removeItem(key);
  }
  appStorage.setItem(DRAFT_COUNT_KEY, String(drafts.length));
}

function buildDraftsFromScheduleDate(dateKey) {
  let schedule = {};
  try { schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}'); } catch (_) {}
  const dayData = schedule[dateKey];
  if (!dayData || dayData.isOff || String(dayData.loc || '').trim().toUpperCase() === 'X') return [];
  const stores = getScheduleLocationsWithoutRouteOrder(dayData);
  return stores.map(store => {
    const parsed = getScheduleStoreDetails(store);
    return {
      date: reportDateDisplay(dateKey),
      shopName: parsed.canonicalName,
      shift: determineShiftFromTime(dayData.t1),
      _scheduleOriginal: parsed.original,
      _scheduleTags: parsed.tags,
      _scheduleReminders: parsed.reminders,
      _schedulePriority: parsed.priority,
      _confirmedSubjects: {},
      _confirmedAt: {}
    };
  });
}

function loadReportDate(dateKey, options = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ''))) {
    setReportDateFeedback('⚠️ 日期格式無效，請輸入例如 8/3 或使用月曆。', 'error');
    return false;
  }

  // 只有真正切換到不同日期時才封存目前畫面；重選同一天不可把錯置畫面覆寫進該日。
  if (dateKey !== currentViewingReportDateKey) {
    saveDailyDraftSnapshot(currentViewingReportDateKey, currentViewingReportDateKey === formatDateISO(new Date()));
  }
  const storedDrafts = getDailyReportDrafts(dateKey);
  rescueMisplacedDrafts(storedDrafts, dateKey);
  let drafts = storedDrafts.filter(draft => getDraftDateKey(draft, dateKey) === dateKey);
  let source = drafts.some(hasFilledReportData) ? '已填寫的巡店紀錄' : '班表門市（尚未填寫）';
  if (!drafts.length) {
    drafts = buildDraftsFromScheduleDate(dateKey);
    source = drafts.length ? '班表門市（尚未填寫）' : '無資料';
  }

  // 用校驗後的正確內容覆蓋被污染的日期快照。
  appStorage.setItem(`shopee_report_daily_${dateKey}`, JSON.stringify(drafts));

  replaceWorkingDrafts(drafts);
  currentViewingReportDateKey = dateKey;
  isViewingHistoricalReport = dateKey !== formatDateISO(new Date());
  currentDraftKey = 'shopee_report_draft_1';

  loadData(false);
  // loadData 會重設巡店欄位，日期控制器必須最後寫入，避免舊草稿日期覆蓋使用者選擇。
  const textInput = document.getElementById('date');
  const picker = document.getElementById('report-date-picker');
  if (textInput) textInput.value = reportDateDisplay(dateKey);
  if (picker) picker.value = dateKey;
  updateDraftLabels();
  updateReportProgress();
  if (!isViewingHistoricalReport) renderTodayDashboard();

  if (drafts.length) {
    setReportDateFeedback(`✅ 已載入 ${dateKey}：${drafts.map(item => getShortStoreName(item.shopName)).join('、')}（來源：${source}）`, 'success');
  } else {
    setReportDateFeedback(`ℹ️ ${dateKey} 沒有巡店紀錄或班表門市。`, 'info');
  }
  if (!options.silent) showToast(drafts.length ? `📅 已載入 ${dateKey} 的 ${drafts.length} 家門市` : `📅 ${dateKey} 無可載入資料`, 3200);
  return drafts.length > 0;
}

function handleReportDateTextChange(value) {
  const dateKey = parseReportDateText(value);
  if (!dateKey) {
    setReportDateFeedback('⚠️ 請輸入有效日期，例如 8/3。', 'error');
    return;
  }
  loadReportDate(dateKey);
}

function collectCurrentDrafts() {
  const drafts = [];
  for (let index = 1; index <= getWorkingDraftCount(); index++) {
    try {
      const data = JSON.parse(appStorage.getItem(`shopee_report_draft_${index}`) || '{}');
      if (data.shopName) drafts.push(data);
    } catch (_) {}
  }
  return drafts;
}

function inferDraftDateKey(drafts, fallbackDateKey) {
  const value = drafts.find(draft => /^\d{1,2}\/\d{1,2}$/.test(String(draft.date || '').trim()))?.date;
  if (!value) return fallbackDateKey;
  const [month, day] = value.split('/').map(Number);
  const fallback = new Date(`${fallbackDateKey}T12:00:00`);
  let year = fallback.getFullYear();
  if (fallback.getMonth() === 0 && month === 12) year--;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function saveDailyDraftSnapshot(dateKey = formatDateISO(new Date()), setActiveDate = true) {
  const drafts = collectCurrentDrafts();
  appStorage.setItem(`shopee_report_daily_${dateKey}`, JSON.stringify(drafts));
  if (setActiveDate) appStorage.setItem('shopee_active_report_date', dateKey);
  appStorage.setItem('shopee_last_local_save', new Date().toISOString());
  appStorage.setItem('shopee_cloud_pending', 'true');
}

function handleDailyRollover() {
  const todayKey = formatDateISO(new Date());
  const drafts = collectCurrentDrafts();
  let activeDate = appStorage.getItem('shopee_active_report_date');
  if (!activeDate && drafts.length) activeDate = inferDraftDateKey(drafts, todayKey);
  if (!activeDate) activeDate = todayKey;

  if (activeDate !== todayKey) {
    if (drafts.length) appStorage.setItem(`shopee_report_daily_${activeDate}`, JSON.stringify(drafts));
    replaceWorkingDrafts([]);
    currentViewingReportDateKey = todayKey;
    isViewingHistoricalReport = false;
    currentDraftKey = 'shopee_report_draft_1';
    appStorage.setItem('shopee_active_report_date', todayKey);
    return true;
  }
  appStorage.setItem('shopee_active_report_date', todayKey);
  return false;
}

// 功能：門市資料來源。保存名稱、地址、標籤與注意事項，並相容舊版欄位。
let storesData = JSON.parse(appStorage.getItem('shopee_custom_stores_data') || 'null') || [
  {"name": "中正台大店", "address": "台北市中正區羅斯福路三段304號", "tags": ["👤有人店", "NDD打包", "FBS打包", "中正速配倉"], "notes": "中正速配倉"},
  {"name": "大安溫州店", "address": "台北市大安區溫州街8號1樓", "tags": ["👤有人店", "NDD打包", "FBS打包"], "notes": ""},
  {"name": "文山興隆-智取店", "address": "台北市文山區興隆路一段86號", "tags": ["⭐重點店", "SCS HD打包", "HD上架"], "notes": "HD滯留放 隔壁小房間"},
  {"name": "文山景興-智取店", "address": "台北市文山區景興路87號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包", "包裹重新分配", "夜間上架"], "notes": "特選離店放後場"},
  {"name": "文山仙岩-智取店", "address": "台北市文山區仙岩路28號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包"], "notes": ""},
  {"name": "文山萬隆-智取店", "address": "台北市文山區羅斯福路五段218巷7號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包", "包裹重新分配", "夜間上架"], "notes": ""},
  {"name": "文山興業-智取店", "address": "台北市文山區興隆路二段220巷3號1樓", "tags": ["⭐重點店", "SCS HD打包", "HD上架", "包裹重新分配"], "notes": "HD滯留放後場"},
  {"name": "文山興豐-智取店", "address": "台北市文山區興隆路一段157號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包"], "notes": ""},
  {"name": "文山福興-智取店", "address": "台北市文山區福興路32號1樓", "tags": [], "notes": ""},
  {"name": "文山隆德-智取店", "address": "台北市文山區汀州路四段265號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包"], "notes": ""},
  {"name": "文山興泰-智取店", "address": "台北市文山區辛亥路四段234號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包"], "notes": ""},
  {"name": "文山景仁-智取店", "address": "台北市文山區羅斯福路六段44號1樓", "tags": [], "notes": ""},
  {"name": "文山羅斯-智取店", "address": "台北市文山區羅斯福路五段241號", "tags": ["純取店"], "notes": ""},
  {"name": "文山隆市-智取店", "address": "台北市文山區興隆路二段81號1樓", "tags": ["純取店"], "notes": "特選離店放後場"},
  {"name": "文山興隆二-智取店", "address": "台北市文山區興隆路二段195號1樓", "tags": ["⭐重點店", "純取店"], "notes": ""},
  {"name": "文山萬福-智取店", "address": "台北市文山區羅斯福路五段170巷2號1樓", "tags": ["SCS HD打包", "HD上架", "包裹重新分配", "夜間上架"], "notes": ""},
  {"name": "大安台大-智取店", "address": "台北市大安區復興南路二段360號1樓", "tags": ["⭐重點店", "SCS HD打包", "HD上架", "包裹重新分配"], "notes": "HD滯留放後場"},
  {"name": "大安市圖-智取店", "address": "台北市大安區建國南路二段151巷22號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包", "包裹重新分配", "夜間上架"], "notes": ""},
  {"name": "大安瑞安-智取店", "address": "台北市大安區瑞安街146號", "tags": ["⭐重點店", "SCS HD打包", "HD上架"], "notes": "HD滯留放後場"},
  {"name": "大安附中-智取店", "address": "台北市大安區復興南路一段342之2號1樓", "tags": ["純取店"], "notes": ""},
  {"name": "大安高工-智取店", "address": "台北市大安區復興南路二段47號1樓", "tags": ["⭐重點店", "SCS HD打包", "HD上架"], "notes": "HD滯留放後場、 特選離店放後場"},
  {"name": "大安龍門-智取店", "address": "台北市大安區和平東路二段30號1樓", "tags": ["純取店"], "notes": ""},
  {"name": "大安龍陣-智取店", "address": "台北市大安區和平東路二段107巷25號1樓", "tags": ["純取店"], "notes": ""},
  {"name": "大安德安-智取店", "address": "台北市大安區敦化南路一段320號1樓", "tags": ["純取店"], "notes": ""},
  {"name": "大安中山醫-智取店", "address": "台北市大安區仁愛路四段112巷9弄3號1樓", "tags": [], "notes": ""},
  {"name": "大安國中-智取店", "address": "台北市大安區大安路二段51號1樓", "tags": [], "notes": ""},
  {"name": "大安群賢-智取店", "address": "台北市大安區和平東路二段265巷60號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包"], "notes": ""},
  {"name": "大安科技-智取店", "address": "台北市大安區和平東路二段157之1號1樓", "tags": ["包裹重新分配", "夜間上架"], "notes": "特選離店放後場"},
  {"name": "大安成功-智取店", "address": "台北市大安區四維路192巷10號1樓", "tags": [], "notes": ""},
  {"name": "大安建安-智取店", "address": "台北市大安區大安路二段170號1樓", "tags": ["純取店"], "notes": ""},
  {"name": "大安福華-智取店", "address": "台北市大安區復興南路一段251號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包", "包裹重新分配"], "notes": ""},
  {"name": "大安潮州-智取店", "address": "台北市大安區潮州街90號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包"], "notes": "特選離店放後場"},
  {"name": "大安新生南-智取店", "address": "台北市大安區新生南路3段60巷2之1號1樓", "tags": ["⭐重點店", "SCS HD打包", "HD上架"], "notes": "HD滯留放後場"},
  {"name": "大安永康-智取店", "address": "台北市大安區永康街41巷23號1樓", "tags": [], "notes": ""},
  {"name": "大安泰順-智取店", "address": "台北市大安區泰順街42之1號1樓", "tags": ["⭐重點店", "SCS HD打包", "HD上架", "包裹重新分配"], "notes": "HD滯留放後場"},
  {"name": "大安麗水-智取店", "address": "台北市大安區永康街10巷7號1樓", "tags": [], "notes": ""},
  {"name": "大安師大-智取店", "address": "台北市大安區羅斯福路三段135號1樓", "tags": ["包裹重新分配", "夜間上架"], "notes": ""},
  {"name": "大安錦安-智取店", "address": "台北市大安區潮州街114號1樓", "tags": ["中正速配倉"], "notes": "中正速配倉"},
  {"name": "中正公館-智取店", "address": "台北市中正區汀州路三段122號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包", "HD上架", "包裹重新分配", "中正速配倉"], "notes": "HD滯留放後場、 中正速配倉"},
  {"name": "中正軍總-智取店", "address": "台北市中正區汀州路三段52號1樓", "tags": ["中正速配倉"], "notes": "中正速配倉、 掃騎樓"},
  {"name": "中正東門-智取店", "address": "台北市中正區臨沂街56之1號1樓", "tags": ["中正速配倉"], "notes": "中正速配倉"},
  {"name": "信義景聯-智取店", "address": "台北市信義區吳興街50巷17號1樓", "tags": ["⭐重點店", "SCS HD打包", "HD上架"], "notes": "HD滯留放後場"},
  {"name": "信義三興-智取店", "address": "台北市信義區吳興街156巷24號1樓", "tags": ["純取店"], "notes": ""},
  {"name": "松菸旗艦店", "address": "台北市信義區忠孝東路四段553巷24號1樓", "tags": ["⭐重點店", "NDD打包", "FBS打包", "HD上架"], "notes": "0930開門&拍貼機 2130關門&拍貼機"},
  {"name": "信義逸仙-智取店", "address": "台北市信義區逸仙路42巷12之1號1樓", "tags": ["純取店"], "notes": ""},
  {"name": "信義松信-智取店", "address": "台北市信義區松信路101號1樓", "tags": ["⭐重點店", "SCS HD打包", "HD上架"], "notes": ""}
];

function normalizeStoresData(data) {
  if (!Array.isArray(data)) return [];
  return data.filter(store => store && typeof store === 'object' && String(store.name || '').trim()).map(store => {
    const notes = String(store.notes || '').trim();
    const tags = Array.isArray(store.tags)
      ? [...new Set(store.tags.map(tag => String(tag || '').trim()).filter(Boolean))]
      : [];
    // 相容舊版：過去「中正速配倉」可能只寫在備註，6.1.0 將其補回任務標籤。
    if (notes.includes('中正速配倉') && !tags.includes('中正速配倉')) tags.push('中正速配倉');
    return {
      name: String(store.name).trim(),
      address: String(store.address || '').trim(),
      tags,
      notes,
      status: store.status === 'closed' ? 'closed' : 'active',
      storeType: store.storeType === 'staffed' || tags.includes('👤有人店') ? 'staffed' : 'pickup',
      openDate: String(store.openDate || '').trim(),
      closeDate: String(store.closeDate || '').trim(),
      isPrimaryStore: store.isPrimaryStore !== false,
      recycleLocation: String(store.recycleLocation || '').trim(),
      hasChecklist: Boolean(store.hasChecklist),
      providesWater: Boolean(store.providesWater),
      coolingHours: String(store.coolingHours || '').trim(),
      hdShelf: String(store.hdShelf || '').trim(),
      taskEffectiveDates: store.taskEffectiveDates && typeof store.taskEffectiveDates === 'object' ? {...store.taskEffectiveDates} : {},
      routeNote: String(store.routeNote || '').trim(),
      sourceNotes: String(store.sourceNotes || '').trim(),
      sourceUpdatedAt: String(store.sourceUpdatedAt || '').trim(),
      sourceLabel: String(store.sourceLabel || '').trim()
    };
  });
}

function reloadStoresDataFromStorage() {
  try {
    const saved = JSON.parse(appStorage.getItem('shopee_custom_stores_data') || 'null');
    if (Array.isArray(saved)) storesData = normalizeStoresData(saved);
  } catch (error) {
    console.warn('門市資料格式異常，沿用目前資料：', error);
  }
  applyBundledStoreMasterUpdate();
  populateShopOptions();
  populateReportStoreDatalist();
  renderStoreManageList();
  updateStoreInfo();
  applyShiftLock();
  renderTodayDashboard();
}

storesData = normalizeStoresData(storesData);
appStorage.setItem('shopee_custom_stores_data', JSON.stringify(storesData));

// 功能：切換首頁、回報、班表、勤務資料庫與設定，並同步更新導覽狀態。
function switchMainTab(tabId, btn) {
  if (tabId === 'today-tab' && isViewingHistoricalReport) {
    loadReportDate(formatDateISO(new Date()), { silent:true });
  }
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));
  document.getElementById(tabId).classList.add('active');
  if (btn) btn.classList.add('active');
  if (tabId === 'today-tab') renderTodayDashboard();
  /* v7.1.19：回報頁每次開啟都主動建立快速輸入，避免首次載入或資料還原後維持空白。 */
  if (tabId === 'report-tab') { renderQuickInputButtons(); initQuickInputDockLayout(); renderV82ReportPhotos(); updateSubjectConfirmationUI(); updateReportProgress(); refreshV82PhotoIndexFromSupabase?.(); }
  if (tabId === 'knowledge-tab') renderKnowledgeBase();
  if (tabId === 'tools-tab') calculateToolSeconds();
  if (tabId === 'reports-tab') { populateReportStoreDatalist(); initReportCenter(); renderSupportDutyList(); }
  if (tabId === 'settings-tab') {
    populateReportStoreDatalist();
    renderQuickInputButtons();
    initArrivalTools();
    renderQuickInputSettings();
    renderStoreManageList();
    renderSupportDutyList();
    initV82SettingsWorkbench();
    selectSettingsGroup(appStorage.getItem('shopee_v7_settings_group') || 'global');
    runDataHealthCheck();
  }
}

const V82_SETTINGS_CATEGORIES=[
  {id:'appearance',icon:'🎨',title:'外觀與導覽',note:'主題、狀態色與顯示方式'},
  {id:'sync',icon:'☁️',title:'帳號與同步',note:'Supabase、備份與權限'},
  {id:'stores',icon:'🏪',title:'門市管理',note:'門市資料、勤務標籤與到店工具綁定'},
  {id:'tools',icon:'⚡',title:'快捷輸入',note:'管理回報欄位的快速輸入按鈕'},
  {id:'support',icon:'🤝',title:'支援勤務',note:'臨時支援新增與維護'},
  {id:'backup',icon:'💾',title:'備份與資料',note:'安全快照、JSON 與 Google Drive'},
  {id:'safety',icon:'🛡️',title:'系統維護',note:'狀態、進階與資料健康'}
];
function classifyV82SettingsCard(card){
  const text=card.textContent||'';
  if(['store-management-subnav','store-master-card','store-relations-card','arrival-tools-card'].includes(card.id))return'stores';
  if(/介面外觀|勤務狀態色/.test(text))return'appearance';
  if(/門市資料與回報任務|到店工具箱/.test(text))return'stores';
  if(/手機快捷輸入/.test(text))return'tools';
  if(/Supabase 帳號|Supabase 同步|同步與資料安全/.test(text))return'sync';
  if(/支援勤務管理/.test(text))return'support';
  if(/備份與資料/.test(text))return'backup';
  return'safety';
}
function initV82SettingsWorkbench(){
  const tab=document.getElementById('settings-tab');if(!tab)return;
  /* RC22：工作台已直接寫入靜態 HTML，不在載入後搬動任何既有設定節點。 */
  tab.querySelectorAll('.settings-section').forEach(card=>{card.dataset.v82SettingsCategory=classifyV82SettingsCard(card);});
}
function selectV82SettingsCategory(category='appearance'){
  initV82SettingsWorkbench();if(!V82_SETTINGS_CATEGORIES.some(item=>item.id===category))category='appearance';
  appStorage.setItem('shopee_v82_settings_category',category);
  document.querySelectorAll('.v82-settings-category').forEach(button=>button.classList.toggle('active',button.dataset.settingsCategory===category));
  const meta=V82_SETTINGS_CATEGORIES.find(item=>item.id===category),title=document.getElementById('v82-settings-detail-title'),note=document.getElementById('v82-settings-detail-note');if(title)title.textContent=`${meta.icon} ${meta.title}`;if(note)note.textContent=meta.note;
  filterSettingsCards();
  if(category==='stores')renderStoreRelationOverview();
}
function selectStoreManagementTab(tab='data'){
  if(!['data','relations','toolbox'].includes(tab))tab='data';
  appStorage.setItem('shopee_store_management_tab',tab);
  document.querySelectorAll('[data-store-management-tab]').forEach(button=>button.classList.toggle('active',button.dataset.storeManagementTab===tab));
  filterSettingsCards();
  if(tab==='relations')renderStoreRelationOverview();
  if(tab==='toolbox')renderPaperQrSettings();
}
/* RC20 相容入口：舊的 global／feature 捷徑導向新的工作台分類，原控制項與資料鍵不變。 */
function selectSettingsGroup(group = 'global') {
  appStorage.setItem('shopee_v7_settings_group', group);
  initV82SettingsWorkbench();
  setMorePanelView('settings');
  document.getElementById('settings-global-btn')?.classList.toggle('active', group === 'global');
  document.getElementById('settings-feature-btn')?.classList.toggle('active', group === 'feature');
  const saved=appStorage.getItem('shopee_v82_settings_category'),allowed=V82_SETTINGS_CATEGORIES.some(item=>item.id===saved);selectV82SettingsCategory(allowed?saved:(group==='feature'?'stores':'appearance'));
}
function filterSettingsCards() {
  const q = (document.getElementById('settings-search')?.value || '').trim().toLowerCase();
  const category=appStorage.getItem('shopee_v82_settings_category')||'appearance';
  const storeTab=appStorage.getItem('shopee_store_management_tab')||'data';
  document.querySelectorAll('.settings-section').forEach(card => {
    const storePanelMatches=!card.dataset.storePanel||card.dataset.storePanel===storeTab;
    const visible = card.dataset.v82SettingsCategory === category && storePanelMatches && (!q || card.id==='store-management-subnav' || card.textContent.toLowerCase().includes(q));
    card.hidden = !visible; card.style.display = visible ? '' : 'none';
  });
  if(category==='stores')document.querySelectorAll('[data-store-management-tab]').forEach(button=>button.classList.toggle('active',button.dataset.storeManagementTab===storeTab));
}
function focusMoreSection(id) { openMoreContext('settings');selectV82SettingsCategory('stores');if(id==='arrival-tools-card')selectStoreManagementTab('toolbox');setTimeout(() => document.getElementById(id)?.scrollIntoView({behavior:'smooth',block:'start'}),80); }
function openBackupVersionManager(){openMoreContext('settings');selectV82SettingsCategory('backup');setTimeout(()=>{document.getElementById('backup-version-manager')?.scrollIntoView({behavior:'smooth',block:'start'});refreshCloudSnapshots()},100)}

function navButtonFor(tabId) {
  return Array.from(document.querySelectorAll('.nav-btn')).find(btn => btn.dataset.navTab===tabId) ||
    Array.from(document.querySelectorAll('.nav-btn')).find(btn => btn.getAttribute('onclick')?.includes(`'${tabId}'`));
}

function initLiveClock() {
  function updateClock() {
    const now = new Date();
    let hours = now.getHours();
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    
    let timeStr = "";
    let periodStr = "";
    
    if (is12HourFormat) {
      const ampm = hours >= 12 ? 'PM' : 'AM';
      periodStr = hours >= 12 ? '下午' : '上午';
      let h12 = hours % 12;
      h12 = h12 ? h12 : 12;
      timeStr = `${String(h12).padStart(2, '0')}:${minutes}:${seconds} ${ampm}`;
    } else {
      periodStr = (hours >= 6 && hours < 18) ? '日間' : '夜間';
      timeStr = `${String(hours).padStart(2, '0')}:${minutes}:${seconds}`;
    }

    const timeEl = document.getElementById('live-clock-time');
    const ampmEl = document.getElementById('live-clock-ampm');
    const modeEl = document.getElementById('live-clock-mode');
    
    if (timeEl) timeEl.textContent = timeStr;
    if (ampmEl) ampmEl.textContent = periodStr;
    if (modeEl) modeEl.textContent = is12HourFormat ? '12H' : '24H';
  }
  updateClock();
  setInterval(updateClock, 1000);
}

function toggleClockFormat(event) {
  is12HourFormat = !is12HourFormat;
  appStorage.setItem('clock_format_12h', is12HourFormat);
  const clockBox=event?.currentTarget;
  if(clockBox){clockBox.style.background='#11233d';requestAnimationFrame(()=>clockBox.blur?.());}
  const now=new Date(),hours=now.getHours(),minutes=String(now.getMinutes()).padStart(2,'0'),seconds=String(now.getSeconds()).padStart(2,'0');
  const timeEl=document.getElementById('live-clock-time'),ampmEl=document.getElementById('live-clock-ampm'),modeEl=document.getElementById('live-clock-mode');
  if(timeEl)timeEl.textContent=is12HourFormat?`${String(hours%12||12).padStart(2,'0')}:${minutes}:${seconds} ${hours>=12?'PM':'AM'}`:`${String(hours).padStart(2,'0')}:${minutes}:${seconds}`;
  if(ampmEl)ampmEl.textContent=is12HourFormat?(hours>=12?'下午':'上午'):((hours>=6&&hours<18)?'日間':'夜間');
  if(modeEl)modeEl.textContent=is12HourFormat?'12H':'24H';
  showToast(`⏰ 已切換為 ${is12HourFormat ? '12 小時制' : '24 小時制'}`);
}

function applyTheme(theme) {
  const resolved = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', resolved);
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) btn.textContent = resolved === 'dark' ? '切換淺色' : '切換深色';
}

function toggleTheme() {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  appStorage.setItem('shopee_ui_theme', next);
  applyTheme(next);
  showToast(next === 'dark' ? '🌙 已切換深色模式' : '☀️ 已切換淺色模式');
}

/**
 * 📍 智慧判定本店適用的科目清單 (基於 storesData 的 tags 動態過濾)
 */
// 功能：依門市任務標籤與班別決定適用科目，避免顯示不屬於該店的回報項目。
function getApplicableSubjects(shopName, shift, reportData = null) {
  // v7.1.11：單筆支援可解鎖全部科目；未解鎖時只顯示建立支援時複選的科目。
  if (reportData?._supportDutyId && reportData?._supportUnlockAll) {
    return ['c3','c4','c5','c6','c8','c9','c10','c11','c12','c14','c15'];
  }
  if (reportData?._supportDutyId && Array.isArray(reportData?._supportSubjects)) {
    return [...new Set(reportData._supportSubjects)].filter(id => ['c3','c4','c5','c6','c8','c9','c10','c11','c12','c14','c15'].includes(id));
  }
  // 科目判定與地址查詢共用同一套班表附註解析，避免「公館(含NDD打包)」被視為未知門市。
  const details = getScheduleStoreDetails(shopName);
  const tags = details.tags;
  
  const isScsHdStore = tags.some(t => t.includes('SCS HD打包'));
  const isHdUploadStore = tags.some(t => t.includes('HD上架'));
  const isWarehouseStore = tags.some(t => t.includes('中正速配倉'));

  let base = shift === '晚'
    ? ['c4','c5','c6','c8','c11','c12','c14','c15']
    : ['c3','c4','c5','c6','c8','c9','c10','c12','c15'];

  return base.filter(id => {
    if (['c9','c10','c11'].includes(id) && !isScsHdStore) return false;
    if (id === 'c14' && !isHdUploadStore) return false;
    if (id === 'c12' && !isWarehouseStore) return false;
    return true;
  });
}

function getDraftCompletion(index) {
  try {
    const draft = JSON.parse(appStorage.getItem(`shopee_report_draft_${index + 1}`) || '{}');
    if (!draft.shopName) return { exists: false, percent: 0, total: 0, confirmed: 0 };
    
    const subjects = getApplicableSubjects(draft.shopName, draft.shift || '早', draft);
    const confirmed = subjects.filter(id => draft._confirmedSubjects?.[id] === true).length;
    return { 
      exists: true, 
      percent: subjects.length ? Math.round(confirmed / subjects.length * 100) : 100,
      total: subjects.length,
      confirmed
    };
  } catch(e) { return { exists:false, percent:0, total:0, confirmed:0 }; }
}

function openDutyStop(index) {
  currentDraftKey = `shopee_report_draft_${index + 1}`;
  switchMainTab('report-tab', navButtonFor('report-tab'));
  loadData(false);
  updateDraftLabels();
  updateReportProgress();
}

function splitStoreLocationText(value) {
  return String(value || '').split(/(?:\/|\n|→|➡|、|，|,)+/).map(s => s.trim()).filter(Boolean);
}

const scheduleAnnotationRules = [
  { pattern:/SCS\s*HD\s*打包/iu, tag:'SCS HD打包' },
  { pattern:/WH\s*NDD/iu, tag:'WH NDD' },
  { pattern:/NDD\s*打包|\bNDD\b/iu, tag:'NDD打包' },
  { pattern:/FBS\s*打包|\bFBS\b/iu, tag:'FBS打包' },
  { pattern:/HD\s*上架/iu, tag:'HD上架' },
  { pattern:/夜間\s*上架/iu, tag:'夜間上架' },
  { pattern:/包裹\s*重新分配|重新分配/iu, tag:'包裹重新分配' },
  { pattern:/中正\s*速配倉|速配倉/iu, tag:'中正速配倉' },
  { pattern:/指定\s*門市勤務/iu, tag:'指定門市勤務' },
  { pattern:/純取店|純取/iu, tag:'純取店' },
  { pattern:/支援/iu, tag:'支援' },
  { pattern:/優先|先去|先巡/iu, tag:'優先巡店' }
];

function parseScheduleStoreToken(value) {
  const original = String(value || '').trim();
  const tags = [];
  const reminders = [];
  let baseName = original.replace(/\s*[（(]([^（）()]*)[）)]\s*/gu, (whole, content) => {
    const matchedTags = scheduleAnnotationRules.filter(rule => rule.pattern.test(content)).map(rule => rule.tag);
    if (!matchedTags.length) return whole;
    matchedTags.forEach(tag => { if (!tags.includes(tag)) tags.push(tag); });
    reminders.push(String(content).trim());
    return '';
  }).trim();
  if (!baseName) baseName = original;
  const priority = tags.includes('優先巡店') || tags.includes('NDD打包');
  return { original, baseName, tags, reminders, priority };
}

function getStoreRecordByName(value) {
  const canonicalName = matchStoreName(value);
  return storesData.find(store => store.name === canonicalName) || null;
}

function getScheduleStoreDetails(value) {
  const parsed = parseScheduleStoreToken(value);
  const canonicalName = matchStoreName(parsed.baseName);
  const store = storesData.find(item => item.name === canonicalName) || null;
  const tags = [...new Set([...(store?.tags || []), ...parsed.tags])];
  return { ...parsed, canonicalName, store, tags };
}

function getStoreDisplayBadges(value) {
  const details = getScheduleStoreDetails(value);
  const badges = [];
  if (details.tags.includes('純取店')) badges.push('<span class="shift-tag" style="background:#e8f4ff;color:#1769aa;margin-left:4px;">純取店</span>');
  if (details.store?.status === 'closed') badges.push('<span class="shift-tag" style="background:#eceff1;color:#546e7a;margin-left:4px;">已閉店</span>');
  return badges.join('');
}

function renderStoreNameWithBadges(value) {
  return `${escapeStoreHTML(String(value || '').trim())}${getStoreDisplayBadges(value)}`;
}

function normalizeDraftStoreMetadata(data) {
  if (!data || typeof data !== 'object' || !String(data.shopName || '').trim()) return data;
  const source = data._scheduleOriginal || data.shopName;
  const details = getScheduleStoreDetails(source);
  if (!details.store) return data;
  if (source !== details.canonicalName && !data._scheduleOriginal) data._scheduleOriginal = source;
  data.shopName = details.canonicalName;
  data._scheduleTags = [...new Set([...(data._scheduleTags || []), ...details.tags])];
  data._scheduleReminders = [...new Set([...(data._scheduleReminders || []), ...details.reminders])];
  data._schedulePriority = Boolean(data._schedulePriority || details.priority);
  return data;
}

function getShortStoreName(value) {
  let name = parseScheduleStoreToken(value).baseName.replace(/-?智取店$/u, '');
  name = name.replace(/^(文山|大安|中正|信義)/u, '');
  return name || String(value || '').trim();
}

function simplifyScheduleStoreName(value) {
  const text = String(value || '').trim();
  const noteMatch = text.match(/(\([^)]*\)|（[^）]*）)$/u);
  const note = noteMatch ? noteMatch[0] : '';
  const base = note ? text.slice(0, -note.length).trim() : text;
  return `${getShortStoreName(base)}${note}`;
}

function scheduleStoreIdentity(value) {
  return simplifyScheduleStoreName(value)
    .replace(/\([^)]*\)|（[^）]*）/gu, '')
    .replace(/\s+/g, '')
    .toLocaleLowerCase('zh-TW');
}

function repairScheduleStoreNamesAndDuplicates() {
  let schedule;
  try { schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}'); }
  catch (_) { return false; }
  let changed = false;

  Object.values(schedule).forEach(dayData => {
    if (!dayData || dayData.isOff || String(dayData.loc || '').trim().toUpperCase() === 'X') return;
    const primary = splitStoreLocationText(dayData.loc).map(simplifyScheduleStoreName);
    const primaryIds = new Set(primary.map(scheduleStoreIdentity));
    const support = [];
    const supportValues = Array.isArray(dayData.supportLocs) ? dayData.supportLocs : (dayData.supportLocs ? [dayData.supportLocs] : []);
    supportValues.forEach(value => {
      splitStoreLocationText(value).map(simplifyScheduleStoreName).forEach(name => {
        const identity = scheduleStoreIdentity(name);
        if (!identity || primaryIds.has(identity) || support.some(item => scheduleStoreIdentity(item) === identity)) return;
        support.push(name);
      });
    });

    const validStores = [...primary, ...support];
    const route = [];
    const oldRoute = Array.isArray(dayData.routeOrder) ? dayData.routeOrder : [];
    oldRoute.map(simplifyScheduleStoreName).forEach(oldName => {
      const match = validStores.find(name => scheduleStoreIdentity(name) === scheduleStoreIdentity(oldName));
      if (match && !route.some(name => scheduleStoreIdentity(name) === scheduleStoreIdentity(match))) route.push(match);
    });
    validStores.forEach(name => {
      if (!route.some(item => scheduleStoreIdentity(item) === scheduleStoreIdentity(name))) route.push(name);
    });

    const nextLoc = primary.join('/');
    if (dayData.loc !== nextLoc || JSON.stringify(dayData.supportLocs || []) !== JSON.stringify(support) || JSON.stringify(dayData.routeOrder || []) !== JSON.stringify(route)) changed = true;
    dayData.loc = nextLoc;
    dayData.supportLocs = support;
    dayData.routeOrder = route;
  });

  if (changed) {
    appStorage.setItem('shopee_user_schedule', JSON.stringify(schedule));
  }
  return changed;
}

// 功能：建立完整今日門市清單；loc／supportLocs 決定成員，routeOrder 只能調整先後。
function getParsedLocations(dayData) {
  if (!dayData) return [];
  let locs = [];
  if (dayData.loc && dayData.loc.trim().toUpperCase() !== 'X' && !dayData.isOff) {
    locs = locs.concat(splitStoreLocationText(dayData.loc));
  }
  if (dayData.supportLocs && dayData.supportLocs.length > 0) {
    dayData.supportLocs.forEach(value => { locs = locs.concat(splitStoreLocationText(value)); });
  }
  // routeOrder 只負責順序，不能成為當日門市清單的唯一來源。
  // 拖曳寫入期間即使排序暫時少一筆，也必須從 loc/supportLocs 補回，避免首頁少店。
  const validLocations = [];
  locs.map(s => String(s).trim()).filter(Boolean).forEach(name => {
    if (!validLocations.some(item => scheduleStoreIdentity(item) === scheduleStoreIdentity(name))) validLocations.push(name);
  });
  const ordered = [];
  (Array.isArray(dayData.routeOrder) ? dayData.routeOrder : []).map(s => String(s).trim()).filter(Boolean).forEach(routeName => {
    const match = validLocations.find(name => scheduleStoreIdentity(name) === scheduleStoreIdentity(routeName));
    if (match && !ordered.some(item => scheduleStoreIdentity(item) === scheduleStoreIdentity(match))) ordered.push(match);
  });
  validLocations.forEach(name => {
    if (!ordered.some(item => scheduleStoreIdentity(item) === scheduleStoreIdentity(name))) ordered.push(name);
  });
  return ordered;
}

function getTodayShift(dayData, locations) {
  const text = String(dayData?.t1 || '');
  if (/晚|夜/.test(text)) return '晚';
  if (/早|日/.test(text)) return '早';
  const hour = Number((text.match(/(?:^|\D)(\d{1,2})[:：]/) || [])[1]);
  if (Number.isFinite(hour)) return hour >= 15 ? '晚' : '早';
  for (let i = 0; i < Math.min(5, locations.length); i++) {
    try {
      const draft = JSON.parse(appStorage.getItem(`shopee_report_draft_${i+1}`) || '{}');
      if (draft.shift === '晚' || draft.shift === '早') return draft.shift;
    } catch (_) {}
  }
  return '早';
}

// 功能：保存當日 SCS、FBS、NDD、HD 貨況覆寫，不修改門市永久任務標籤。
function getDailyTaskOverrides(dateKey, storeName) {
  try { return JSON.parse(appStorage.getItem(`shopee_daily_tasks_${dateKey}_${scheduleStoreIdentity(storeName)}`) || 'null'); }
  catch (_) { return null; }
}

function getPriorityTasksForStore(details, shift, storeIndex, dateKey = formatDateISO(new Date())) {
  const override = getDailyTaskOverrides(dateKey, details.canonicalName || details.original);
  const tags = [...(details.tags || [])];
  if (override) {
    const mapping = {scs:'SCS HD打包',fbs:'FBS打包',ndd:'NDD打包',hd:'HD上架'};
    Object.entries(mapping).forEach(([key,tag]) => {
      const pos = tags.findIndex(item => item.includes(tag));
      if (override[key] && pos < 0) tags.push(tag);
      if (!override[key] && pos >= 0) tags.splice(pos,1);
    });
  }
  const has = value => tags.some(tag => tag.includes(value));
  const tasks = [];
  const add = (id, title, deadline, order) => tasks.push({id,title,deadline,order,storeIndex,storeName:getShortStoreName(details.canonicalName || details.original)});
  if (shift === '早') {
    if (has('SCS HD打包')) {
      add('scs-pack-am','SCS HD 打包','10:00 前',1000);
      add('scs-shelf-am','SCS HD 上架 HD 櫃','11:00–12:00',1200);
    }
  } else {
    if (has('NDD打包') || has('FBS打包')) add('ndd-fbs-pack','NDD／FBS 打包','19:00–20:00',2000);
    if (has('SCS HD打包')) add('scs-pack-pm','SCS HD 打包','21:00 前',2100);
    if (has('NDD打包')) add('ndd-shelf','NDD 上架','21:30 前',2130);
    if (has('HD上架')) add('hd-shelf-pm','一般 HD 上架 HD 櫃','21:00–23:00',2300);
  }
  return tasks;
}

function priorityTaskKey(dateKey, task) {
  const identity = scheduleStoreIdentity(task.storeName);
  return `shopee_priority_task_${dateKey}_${identity}_${task.id}`;
}

function togglePriorityTask(dateKey, storeIndex, taskId, checked) {
  const schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const dayData = schedule[dateKey];
  const locations = getParsedLocations(dayData);
  const details = getScheduleStoreDetails(locations[storeIndex] || '');
  const task = getPriorityTasksForStore(details, getTodayShift(dayData, locations), storeIndex, dateKey).find(item => item.id === taskId);
  if (!task) return;
  appStorage.setItem(priorityTaskKey(dateKey, task), checked ? 'true' : 'false');
  markCloudPending();
  renderTodayDashboard();
}

let editingDailyTaskStoreIndex = -1;
function openDailyTaskEditor(storeIndex) {
  const dateKey = formatDateISO(new Date()), schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const locations = getParsedLocations(schedule[dateKey]), storeName = locations[storeIndex];
  if (!storeName) return;
  editingDailyTaskStoreIndex = storeIndex;
  const details = getScheduleStoreDetails(storeName), tags = details.tags || [], saved = getDailyTaskOverrides(dateKey, storeName);
  const state = saved || {scs:tags.some(x=>x.includes('SCS HD打包')),fbs:tags.some(x=>x.includes('FBS打包')),ndd:tags.some(x=>x.includes('NDD打包')),hd:tags.some(x=>x.includes('HD上架'))};
  document.getElementById('daily-task-modal-title').textContent = `${getShortStoreName(storeName)}・今日時效項目`;
  ['scs','fbs','ndd','hd'].forEach(key => document.getElementById(`daily-task-${key}`).checked = Boolean(state[key]));
  document.getElementById('daily-task-modal')?.classList.add('active');
}
function closeDailyTaskEditor(){document.getElementById('daily-task-modal')?.classList.remove('active');editingDailyTaskStoreIndex=-1;}
function saveDailyTaskEditor(){
  const dateKey=formatDateISO(new Date()),schedule=JSON.parse(appStorage.getItem('shopee_user_schedule')||'{}'),locations=getParsedLocations(schedule[dateKey]),storeName=locations[editingDailyTaskStoreIndex];
  if(!storeName)return closeDailyTaskEditor();
  const data={};['scs','fbs','ndd','hd'].forEach(key=>data[key]=document.getElementById(`daily-task-${key}`).checked);
  appStorage.setItem(`shopee_daily_tasks_${dateKey}_${scheduleStoreIdentity(storeName)}`,JSON.stringify(data));markCloudPending();closeDailyTaskEditor();renderTodayDashboard();showToast(`✅ 已更新 ${getShortStoreName(storeName)} 今天的時效項目`);
}

// 功能：記錄多店並行的到店、離店與待回訪；離店不代表整間門市完成。
function getVisitLog(dateKey) {
  try { return JSON.parse(appStorage.getItem(`shopee_visit_log_${dateKey}`) || '{}'); }
  catch (_) { return {}; }
}

function getVisitState(dateKey, storeName) {
  if (isDutyStoreArchived(dateKey, storeName)) return '已完成・已離店';
  const events = getVisitLog(dateKey)[scheduleStoreIdentity(storeName)] || [];
  if (!events.length) return '尚未到店';
  return events[events.length - 1].type === 'arrive' ? '店內處理中' : '已離店・可再回訪';
}

// v7.1.5：封存是可逆的當日勤務狀態，不刪除草稿；解除後回到待前往。
function dutyArchiveKey(dateKey){return `shopee_duty_archived_${dateKey}`;}
function getDutyArchived(dateKey){try{return JSON.parse(appStorage.getItem(dutyArchiveKey(dateKey))||'{}');}catch(_){return{};}}
function isDutyStoreArchived(dateKey,storeName){return Boolean(getDutyArchived(dateKey)[scheduleStoreIdentity(storeName)]);}
function setDutyStoreArchived(dateKey,storeName,archived){const map=getDutyArchived(dateKey),id=scheduleStoreIdentity(storeName);if(archived)map[id]={at:new Date().toISOString(),storeName};else delete map[id];appStorage.setItem(dutyArchiveKey(dateKey),JSON.stringify(map));markCloudPending();}
function findNextPendingStoreIndex(locations,currentIndex=-1){if(!locations.length)return-1;for(let offset=1;offset<=locations.length;offset++){const i=(currentIndex+offset+locations.length)%locations.length;if(!isDutyStoreArchived(formatDateISO(new Date()),locations[i]))return i;}return-1;}
function restoreArchivedStore(index){const locations=getTodayLocationsForV7(),store=locations[index];if(!store)return;setDutyStoreArchived(formatDateISO(new Date()),store,false);updateDraftLabels();renderTodayDashboard();showToast(`↩️ ${getShortStoreName(store)} 已解除封存，回到待前往`);}

function markHomeVisit(storeIndex, type) {
  const dateKey = formatDateISO(new Date());
  const schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const locations = getParsedLocations(schedule[dateKey]);
  const storeName = locations[storeIndex];
  if (!storeName) return;
  const log = getVisitLog(dateKey), identity = scheduleStoreIdentity(storeName);
  if (!Array.isArray(log[identity])) log[identity] = [];
  log[identity].push({type,at:new Date().toISOString()});
  appStorage.setItem(`shopee_visit_log_${dateKey}`, JSON.stringify(log));
  markCloudPending();
  renderTodayDashboard();
  showToast(type === 'arrive' ? `📍 已記錄到店：${getShortStoreName(storeName)}` : `🚶 已記錄離店：${getShortStoreName(storeName)}；未完成工作仍保留待回訪`, 3200);
}

function getActiveDutyStoreIndex(locations) {
  const dateKey = formatDateISO(new Date());
  // v7.1.7：使用者在回報區指定的「正要進行」優先於到店歷程，確保首頁所有區塊一致。
  const draftIndex = Number(String(currentDraftKey || '').match(/(\d+)$/)?.[1]) - 1;
  if(Number.isInteger(draftIndex)&&draftIndex>=0&&!isDutyStoreArchived(dateKey,locations[draftIndex]))return draftIndex;
  const log = getVisitLog(dateKey);
  for (let i = locations.length - 1; i >= 0; i--) {
    const events = log[scheduleStoreIdentity(locations[i])] || [];
    if (events.length && events[events.length - 1].type === 'arrive' && !isDutyStoreArchived(dateKey,locations[i])) return i;
  }
  const pending=findNextPendingStoreIndex(locations,-1);return pending>=0?pending:0;
}

function openCurrentDutyStore() {
  const dateKey = formatDateISO(new Date());
  const schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const locations = getParsedLocations(schedule[dateKey]);
  if (!locations.length) return showToast('今天尚未安排門市。');
  openDutyStop(getActiveDutyStoreIndex(locations));
}

function openHomeQrChooser() {
  const dateKey = formatDateISO(new Date());
  const schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const locations = getParsedLocations(schedule[dateKey]);
  if (!locations.length) return showToast('今天尚未安排門市。');
  const index = getActiveDutyStoreIndex(locations), identity = getStoreNameIdentity(matchStoreName(locations[index] || ''));
  const groups = getPaperQrGroups().map((group, groupIndex) => ({...group,groupIndex})).filter(group => group.image && (group.stores || []).some(store => getStoreNameIdentity(store) === identity));
  if (!groups.length) return showToast(`${getShortStoreName(locations[index])} 尚未綁定繳費機 QR。`, 3000);
  if (groups.length === 1) return previewPaperQr(groups[0].groupIndex);
  const names = groups.map((group, n) => `${n+1}. ${group.name}`).join('\n');
  const choice = Number(prompt(`${getShortStoreName(locations[index])} 有多組繳費機 QR：\n${names}\n\n請輸入編號`, '1')) - 1;
  if (groups[choice]) previewPaperQr(groups[choice].groupIndex);
}

// 功能：彙整所有門市的時效任務並依截止時間排序，讓使用者先完成急迫工作。
function renderPriorityWorkbench(dayData, locations, locationDetails) {
  const panel = document.getElementById('priority-workbench'), list = document.getElementById('priority-task-list');
  if (!panel || !list) return;
  const dateKey = formatDateISO(new Date()), shift = getTodayShift(dayData, locations);
  const tasks = locationDetails.flatMap((details, index) => getPriorityTasksForStore(details, shift, index, dateKey)).sort((a,b) => a.order - b.order || a.storeIndex - b.storeIndex);
  panel.style.display = 'block';
  list.innerHTML = tasks.length ? tasks.map(task => {
    const done = appStorage.getItem(priorityTaskKey(dateKey, task)) === 'true';
    return `<div class="priority-task ${done?'done':''}"><input type="checkbox" ${done?'checked':''} onchange="togglePriorityTask('${dateKey}',${task.storeIndex},'${task.id}',this.checked)"><div class="priority-main" onclick="openDutyStop(${task.storeIndex})"><div class="priority-title">${escapeStoreHTML(task.storeName)}・${escapeStoreHTML(task.title)}</div><div class="priority-meta">${escapeStoreHTML(getVisitState(dateKey, task.storeName))}・點此進入該店回報</div></div><span class="deadline-badge">${escapeStoreHTML(task.deadline)}</span></div>`;
  }).join('') : '<div style="padding:8px 0;color:var(--ops-muted);font-size:12px;">今天沒有依門市標籤判定的限時項目；可照各店一般工作清單處理。</div>';
}

// v7.0.0 用途：把門市、完成度、時效與提醒彙整為首頁智慧摘要；僅讀取當日班表與巡店草稿，不新增資料副本。
function renderSmartDashboard(locations = [], locationDetails = []) {
  const panel = document.getElementById('smart-dashboard');
  if (!panel) return;
  if (!locations.length) { panel.style.display = 'none'; panel.innerHTML = ''; return; }
  const draftStats = locations.map((_, i) => getDraftCompletion(i));
  const completedStores = draftStats.filter(x => x.exists && x.total && x.confirmed === x.total).length;
  const specialCount = locationDetails.filter(x => x.tags.length || x.reminders.length || x.store?.notes).length;
  const pendingDeadline = document.querySelectorAll('#priority-task-list .priority-task:not(.done)').length;
  panel.style.display = 'grid';
  panel.innerHTML = [
    ['今日門市', `${locations.length} 家`, false],
    ['完整回報', `${completedStores}/${locations.length}`, completedStores < locations.length],
    ['待處理時效', `${pendingDeadline} 項`, pendingDeadline > 0],
    ['特殊提醒', `${specialCount} 店`, specialCount > 0]
  ].map(([label,value,alert]) => `<div class="smart-metric ${alert?'alert':''}"><span>${label}</span><b>${value}</b></div>`).join('');
}

/* v7.0.0 勤務模式：狀態只描述操作階段；門市、班表與回報仍由既有資料來源決定，避免建立第二份勤務資料。 */
const DUTY_STATE_KEY = 'shopee_v7_duty_state';
function getDutyState() { try { return JSON.parse(appStorage.getItem(DUTY_STATE_KEY) || '{}'); } catch(e) { return {}; } }
function saveDutyState(state) { appStorage.setItem(DUTY_STATE_KEY, JSON.stringify({...state,updatedAt:new Date().toISOString()})); markCloudPending?.(); renderDutyCommand(); }
async function advanceDutyState() {
  const state = getDutyState(), today = formatDateISO(new Date());
  if (state.date !== today || !state.status || state.status === 'completed') saveDutyState({date:today,status:'active',paused:false,startedAt:new Date().toISOString()});
  else if (state.paused) saveDutyState({...state,paused:false});
  else if (await showAppConfirm({title:'結束今日勤務',message:'未排除的異常仍會保留在交接紀錄。',confirmText:'確定結束',danger:true,icon:'✓'})) saveDutyState({...state,status:'completed',paused:false,completedAt:new Date().toISOString()});
}
function toggleDutyPause() { const state=getDutyState(),today=formatDateISO(new Date()); if(state.date!==today||state.status!=='active')return showToast('請先開始今日勤務。'); saveDutyState({...state,paused:!state.paused}); }
function renderDutyCommand(locations = []) {
  const state=getDutyState(),today=formatDateISO(new Date()),active=state.date===today&&state.status==='active',paused=active&&state.paused,completed=state.date===today&&state.status==='completed';
  const title=document.getElementById('duty-command-title'),meta=document.getElementById('duty-command-meta'),badge=document.getElementById('duty-command-state'),button=document.getElementById('duty-primary-btn'),next=document.getElementById('next-action-card'); if(!title||!next)return;
  title.textContent=completed?'今日勤務已完成':paused?'勤務已暫停':active?'勤務進行中':'尚未開始勤務'; badge.textContent=completed?'完成':paused?'暫停':active?'執勤中':'待命';
  button.textContent=completed?'↻ 重新開始勤務':paused?'▶ 繼續勤務':active?'✓ 結束今日勤務':'▶ 開始今日勤務';
  const index=locations.length?getActiveDutyStoreIndex(locations):0,store=locations[index]||'',pending=document.querySelector('#priority-task-list .priority-task:not(.done) .priority-title')?.textContent;
  meta.textContent=store?`目前門市：${getShortStoreName(store)}・${getVisitState(today,store)}`:'請先在班表安排今日門市';
  if (!locations.length) {
    next.innerHTML=`<div><small style="color:var(--ops-muted);font-weight:800;">現在應該處理</small><strong>建立今日班表或匯入資料</strong><span style="font-size:11px;color:var(--ops-muted);">班表是首頁與回報區的勤務來源</span></div><div class="next-action-buttons"><button class="btn-primary" onclick="openTodaySchedule()">去班表 ›</button><button class="btn-secondary" onclick="importBackupData()">匯入資料</button></div>`;
    return;
  }
  const action=pending||`開啟 ${getShortStoreName(store)} 回報`;
  next.innerHTML=`<div><small style="color:var(--ops-muted);font-weight:800;">現在應該處理</small><strong>${escapeStoreHTML(action)}</strong><span style="font-size:11px;color:var(--ops-muted);">依時效、目前門市與完成狀態排序</span></div><button onclick="openDutyStop(${index})">開啟 ›</button>`;
}

function renderTodayDashboard() {
  const now = new Date();
  const todayKey = formatDateISO(now);
  const weekNames = ['日','一','二','三','四','五','六'];
  const schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const dayData = schedule[todayKey];
  // v8.2.0 RC2：休假日切換為精簡休息模式，不顯示無意義的勤務操作區。
  const isRestDay=Boolean(dayData&&(dayData.isOff||String(dayData.loc||'').toUpperCase()==='X'));
  document.body.classList.toggle('v82-rest-day',isRestDay);document.body.classList.toggle('v82-work-day',Boolean(dayData&&!isRestDay));
  applyV82Appearance();
  const dateLabel = document.getElementById('today-date-label');
  const locLabel = document.getElementById('today-location-label');
  const shiftLabel = document.getElementById('today-shift-label');
  const progressLabel = document.getElementById('today-progress-label');
  const reminderBox = document.getElementById('today-reminders');
  const homePanel = document.getElementById('home-overview-panel');
  renderPinnedKnowledgeHome();
  // v7.1.13：固定勤務獨立於是否有巡店班表；有符合日期的資料就顯示，避免休假／未排班時漏看全天任務。
  renderRecurringDutyHome(now, dayData);
  
  const statusDot = document.getElementById('today-status-dot');
  const syncText = document.getElementById('today-sync-text');

  if (dateLabel) {
    dateLabel.textContent = `${now.getFullYear()}年${now.getMonth()+1}月${now.getDate()}日・星期${weekNames[now.getDay()]}`;
  }
  
  if (statusDot && syncText) {
    const cloudPending = appStorage.getItem('shopee_cloud_pending') === 'true';
    const hasCloudToken = window.STORE_V8_CONNECTED === true;
    if (window.IS_TRIAL_PROFILE) {
      statusDot.className = 'status-dot online';
      syncText.textContent = '試用空間・資料與正式版隔離';
    } else if (!navigator.onLine) {
      statusDot.className = 'status-dot offline';
      syncText.textContent = '離線模式・資料已存於本機';
    } else if (cloudPending) {
      statusDot.className = 'status-dot offline';
      syncText.textContent = '本機已儲存・等待雲端同步';
    } else if (hasCloudToken) {
      statusDot.className = 'status-dot online';
      syncText.textContent = '連線正常・Supabase 與本機同步';
    } else {
      statusDot.className = 'status-dot online';
      syncText.textContent = '瀏覽器本機保存模式';
    }
  }

  if (!dayData || (!dayData.loc && !(dayData.supportLocs || []).length)) {
    renderDutyCommand([]);
    renderSmartDashboard();
    if (locLabel) locLabel.textContent = '今日尚未排班';
    if (shiftLabel) shiftLabel.textContent = '尚未設定班別';
    if (progressLabel) progressLabel.textContent = '可以先前往班表新增今日勤務。';
    if (reminderBox) reminderBox.innerHTML = '<div style="color:var(--ops-muted);">完成排班後，系統會在這裡整理今日門市與勤務提醒。</div>';
    if (homePanel) homePanel.style.display = 'none';
    const priorityPanel = document.getElementById('priority-workbench'); if (priorityPanel) priorityPanel.style.display = 'none';
    return;
  }

  if (dayData.isOff || String(dayData.loc || '').toUpperCase() === 'X') {
    renderDutyCommand([]);
    renderSmartDashboard();
    if (locLabel) locLabel.textContent = '今天休假';
    if (shiftLabel) shiftLabel.textContent = '無勤務安排';
    if (progressLabel) progressLabel.textContent = '好好休息，明天再繼續。';
    if (reminderBox) reminderBox.innerHTML = '<div style="color:var(--ops-muted);">今日沒有巡店任務。</div>';
    if (homePanel) homePanel.style.display = 'none';
    const priorityPanel = document.getElementById('priority-workbench'); if (priorityPanel) priorityPanel.style.display = 'none';
    return;
  }

  const locations = getParsedLocations(dayData);
  const locationDetails = locations.map(getScheduleStoreDetails);
  // v7.0.1 修正：核心門市資訊必須先由今日班表完成更新；時效、勤務卡等附屬模組
  // 即使遇到單筆舊資料格式異常，也不能讓首頁停留在前一次顯示的門市。
  if (locLabel) locLabel.innerHTML = locations.map(loc => renderStoreNameWithBadges(getScheduleStoreDetails(loc).canonicalName || loc)).join(' → ');
  if (shiftLabel) shiftLabel.textContent = dayData.t1 ? `勤務時間／班別：${dayData.t1}` : '勤務時間尚未設定';
  try { renderPriorityWorkbench(dayData, locations, locationDetails); }
  catch (error) { console.error('首頁時效工作台更新失敗：', error); }
  try { renderDutyCommand(locations); }
  catch (error) { console.error('首頁勤務指揮卡更新失敗：', error); }
  const draftCount = locations.slice(0,5).filter((_, i) => {
    try { return Boolean(JSON.parse(appStorage.getItem(`shopee_report_draft_${i+1}`) || '{}').shopName); }
    catch(e) { return false; }
  }).length;

  if (progressLabel) {
    const specialCount = locationDetails.filter(item => item.tags.length || item.reminders.length || item.store?.notes).length;
    progressLabel.innerHTML = `共 ${locations.length} 家門市・${specialCount} 家有特殊任務／注意事項・巡店資料 ${draftCount}/${locations.length}<div class="ops-progress"><div class="ops-progress-head"><span>今日準備進度</span><b>${draftCount}/${locations.length}</b></div><div class="ops-progress-track"><div class="ops-progress-fill" style="width:${locations.length ? draftCount/locations.length*100 : 0}%"></div></div></div>`;
  }
  try { renderSmartDashboard(locations, locationDetails); }
  catch (error) { console.error('首頁智慧摘要更新失敗：', error); }

  if (reminderBox) {
    reminderBox.innerHTML = `<div class="duty-timeline">${locations.map((loc, i) => {
      const details = locationDetails[i];
      const draft = getDraftCompletion(i);
      const active = currentDraftKey === `shopee_report_draft_${i+1}`;
      const stateClass = active ? 'active' : (draft.exists ? 'ready' : '');
      const meta = active ? '目前使用中的巡店資料' : (draft.exists ? `完成度 ${draft.confirmed}/${draft.total} 項` : '尚未建立資料');
      const visibleTags = details.tags.filter(tag => !tag.includes('重點店') && !tag.includes('有人店')).slice(0, 6);
      const tagHtml = visibleTags.length ? `<div class="stop-tags">${visibleTags.map(tag => `<span class="stop-tag ${details.priority || tag === 'NDD打包' ? 'priority' : ''}">${escapeStoreHTML(tag)}</span>`).join('')}</div>` : '';
      const reminderText = details.reminders.length ? `班表提醒：${details.reminders.join('、')}` : '';
      const detailParts = [details.store?.address, reminderText, details.store?.notes ? `注意：${details.store.notes}` : ''].filter(Boolean);
      const visitState = getVisitState(todayKey, details.canonicalName || loc);
      return `<div class="duty-stop ${stateClass}" onclick="openDutyStop(${i})"><span class="stop-dot">${i+1}</span><div><div class="stop-name">${details.priority ? '⚠️ ' : ''}${escapeStoreHTML(getShortStoreName(details.canonicalName || loc))}<span class="visit-state">${escapeStoreHTML(visitState)}</span></div><div class="stop-meta">${meta}</div>${tagHtml}${detailParts.length ? `<div class="stop-detail">${detailParts.map(escapeStoreHTML).join('<br>')}</div>` : ''}<div class="visit-actions"><button class="arrive" onclick="event.stopPropagation();markHomeVisit(${i},'arrive')">📍 到店</button><button class="leave" onclick="event.stopPropagation();markHomeVisit(${i},'leave')">🚶 離店／待回訪</button><button onclick="event.stopPropagation();openDailyTaskEditor(${i})">⏱ 今日項目</button><button onclick="event.stopPropagation();openDutyStop(${i})">填寫回報</button></div></div><span class="stop-action">開啟 ›</span></div>`;
    }).join('')}</div>`;
  }

  if (homePanel) {
    homePanel.style.display = 'block';
    const chipsContainer = document.getElementById('home-overview-chips');
    if (chipsContainer) {
      chipsContainer.innerHTML = locations.map((loc, i) => {
        const comp = getDraftCompletion(i);
        const isDone = comp.exists && comp.confirmed === comp.total;
        return `<div class="home-overview-chip ${isDone ? 'confirmed' : ''}" onclick="openDutyStop(${i})"><span>${escapeStoreHTML(getShortStoreName(loc))}${getStoreDisplayBadges(loc)}</span><span>${isDone ? '✓完成' : (comp.exists ? `${comp.confirmed}/${comp.total}` : '未填')}</span></div>`;
      }).join('');
    }
  }
}

function openTodaySchedule() {
  currentSelectedDayKey = formatDateISO(new Date());
  switchMainTab('schedule-tab', navButtonFor('schedule-tab'));
  switchScheduleView('day');
}

function startTodayReport() {
  currentSelectedDayKey = formatDateISO(new Date());
  const schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const dayData = schedule[currentSelectedDayKey];
  if (dayData && (dayData.loc || (dayData.supportLocs || []).length)) {
    syncCurrentDayScheduleToReportDraft();
  } else {
    switchMainTab('report-tab', navButtonFor('report-tab'));
  }
}

function populateReportStoreDatalist() {
  const datalist = document.getElementById('reportStoreList');
  if (!datalist) return;
  // v7.1.1：報表選單只顯示門市主檔 canonical 名稱。班表簡稱、任務附註、X 與休假不再污染選單。
  const canonicalStores = new Map();
  storesData.filter(store => store.status !== 'closed').forEach(store => {
    const name = String(store?.name || '').trim();
    const identity = getStoreNameIdentity(name);
    if (name && identity && name.toUpperCase() !== 'X') canonicalStores.set(identity, name);
  });
  datalist.innerHTML = '';
  Array.from(canonicalStores.values()).sort((a,b)=>a.localeCompare(b,'zh-Hant')).forEach(storeName => {
    const opt = document.createElement('option');
    opt.value = storeName;
    datalist.appendChild(opt);
  });
}

function setReportRange(type) {
  const startInput = document.getElementById('report-start-date');
  const endInput = document.getElementById('report-end-date');
  if (!startInput || !endInput) return;

  const today = new Date();
  let start = new Date();
  let end = new Date();

  if (type === 'yesterday') {
    start.setDate(today.getDate() - 1);
    end = new Date(start);
  } else if (type === 'today') {
    // 保持今天
  } else if (type === 'week') {
    start = getSunday(today);
  } else if (type === 'lastWeek') {
    let sun = getSunday(today);
    sun.setDate(sun.getDate() - 7);
    start = sun;
    end = new Date(sun);
    end.setDate(end.getDate() + 6);
  } else if (type === 'month') {
    start = new Date(today.getFullYear(), today.getMonth(), 1);
    end = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  } else if (type === 'lastMonth') {
    start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    end = new Date(today.getFullYear(), today.getMonth(), 0);
  }

  startInput.value = formatDateISO(start);
  endInput.value = formatDateISO(end);
}

function toggleScopeInput(isSpecific) {
  const inputEl = document.getElementById('report-specific-store');
  if (!inputEl) return;
  inputEl.style.display = isSpecific ? 'inline-block' : 'none';
  if (isSpecific) {
    populateReportStoreDatalist();
  }
}

const dailyReportSubjects = {
  c3: { title:'科目3 逾期包裹', fields:{c3_overdue:'一般逾期',c3_scs:'SCS逾期',c3_fbs:'FBS逾期'} },
  c4: { title:'科目4 配送數據', fields:{c4_delivery:'配送數',c4_boxes:'箱數',c4_stay:'滯留',c4_ndd:'NDD',c4_whndd:'WH NDD',c4_as:'AS',c4_not_left:'未離店'} },
  c5: { title:'科目5 驗收／上架', fields:{c5_count:'驗收件數',c5_startTime:'第一顆上架',c5_endTime:'完成驗收',c5_b1_count:'批次1件數',c5_b1_start:'批次1開始',c5_b1_end:'批次1完成',c5_b2_count:'批次2件數',c5_b2_start:'批次2開始',c5_b2_end:'批次2完成',c5_b3_count:'批次3件數',c5_b3_start:'批次3開始',c5_b3_end:'批次3完成',c5_avg:'平均時間',c5_ndd_time:'NDD完成時間',c5_whndd_time:'WH NDD完成時間',c5_stay_box:'滯留箱數',c5_seats:'剩餘櫃位',c5_to_in:'到店TO單',c5_to_out:'離店TO單'} },
  c6: { title:'科目6 異常包裹', fields:{c6_wrong:'錯誤包裹',c6_damaged:'破損',c6_wet:'濕損',c6_soc:'SOC異常'} },
  c8: { title:'科目8 離店／空箱盤點', fields:{c8_ndd_alert:'NDD提醒',c8_fbs_alert:'FBS提醒',c8_normal_north:'一般北區',c8_normal_south:'一般南區',c8_ndd_north:'NDD北區',c8_ndd_south:'NDD南區',c8_fbs_north:'FBS北區',c8_fbs_south:'FBS南區',c8_reverse:'逆物流',c8_wrong:'錯分',c8_abnormal:'異常',c8_lock_type:'鎖櫃類型',c8_lock_count:'鎖櫃數',c8_wh_empty:'WH空箱',c8_orange_empty:'橘袋空箱',c8_empty_as:'AS空箱'} },
  c9: { title:'科目9 早班打包SCS HD', fields:{c9_pack:'本日打包',c9_last_night:'昨晚留件',c9_total:'合計'} },
  c10:{ title:'科目10 早班上架SCS HD', fields:{c10_success:'成功上架',c10_stay:'滯留'} },
  c11:{ title:'科目11 晚班打包SCS HD', fields:{c11_pack:'打包數'} },
  c12:{ title:'科目12 中正速配倉', fields:{c12_bags:'進貨袋數'} },
  c14:{ title:'科目14 晚班HD上架', fields:{c14_sys:'系統需上架',c14_real:'實際上架',c14_no_need:'不需上架'} },
  c15:{ title:'科目15 AMS入庫／維修', fields:{c15_in:'入庫狀況',c15_repair:'維修狀況'} }
};

// v7.0.0 用途：相容舊草稿中可能出現的布林或字串值，避免字串 "false" 被誤判成已啟用分次。
function isC5MultiMode(data) {
  return data?.c5_multi_mode === true || ['true','1','on','yes'].includes(String(data?.c5_multi_mode || '').toLowerCase());
}

function formatDailySubject(subjectId, data) {
  const config = dailyReportSubjects[subjectId];
  if (!config) return '';
  const confirmed = data._confirmedSubjects?.[subjectId] === true ? '✅ 已確認' : '⚠️ 未確認';
  // v7.0.0 科目5模式隔離：報表只輸出目前勾選模式的欄位，切換前殘留資料不會外洩到報表。
  const isC5Multi = isC5MultiMode(data);
  const batchKeys = /^c5_b[123]_(count|start|end)$/;
  const singleKeys = new Set(['c5_count','c5_startTime','c5_endTime']);
  const reportFields = Object.entries(config.fields).filter(([key]) => {
    if (subjectId !== 'c5') return true;
    if (isC5Multi) return !singleKeys.has(key);
    return !batchKeys.test(key);
  });
  const values = reportFields.map(([key, label]) => {
    let value = data[key];
    if (typeof value === 'boolean') value = value ? '是' : '否';
    if (value === undefined || value === null || String(value).trim() === '') value = '未填';
    return `  ・${label}：${value}`;
  });
  return [`【${config.title}】${confirmed}`, ...values].join('\n');
}

function getDailyReportDrafts(dateKey) {
  const candidates = [];
  try {
    const daily = JSON.parse(appStorage.getItem(`shopee_report_daily_${dateKey}`) || 'null');
    if (Array.isArray(daily)) candidates.push(...daily.filter(item => item?.shopName));
  } catch (_) {}
  try {
    const legacy = JSON.parse(appStorage.getItem(`shopee_report_history_${dateKey}`) || 'null');
    if (legacy?.shopName) candidates.push(legacy);
  } catch (_) {}
  const score = data => {
    const confirmed = Object.values(data?._confirmedSubjects || {}).filter(Boolean).length * 100;
    const filled = Object.entries(data || {}).filter(([key, value]) => /^c\d+_/.test(key) && value !== '' && value !== null && value !== undefined).length;
    return confirmed + filled;
  };
  const merged = [];
  candidates.forEach(item => {
    const identity = getStoreNameIdentity(item.shopName);
    const index = merged.findIndex(saved => getStoreNameIdentity(saved.shopName) === identity);
    if (index < 0) merged.push(item);
    else if (score(item) > score(merged[index])) merged[index] = item;
  });
  return merged;
}

function hasFilledReportData(data) {
  if (Object.values(data?._confirmedSubjects || {}).some(Boolean)) return true;
  return Object.entries(data || {}).some(([key, value]) => /^c\d+_/.test(key) && value !== '' && value !== null && value !== undefined);
}

function generateAdvancedTextReport() {
  const startStr = document.getElementById('report-start-date').value;
  const endStr = document.getElementById('report-end-date').value;
  const scopeRadio = document.querySelector('input[name="reportScope"]:checked');
  const scopeType = scopeRadio ? scopeRadio.value : 'all';
  const specificStore = document.getElementById('report-specific-store') ? document.getElementById('report-specific-store').value.trim() : '';

  if (!startStr || !endStr) {
    showToast('⚠️ 請完整選擇統計區間的起訖日期！');
    return;
  }

  if (scopeType === 'specific' && !specificStore) {
    showToast('⚠️ 請輸入或選擇要篩選的指定門市！');
    return;
  }

  saveDailyDraftSnapshot(currentViewingReportDateKey, !isViewingHistoricalReport);
  const startDate = new Date(`${startStr}T12:00:00`);
  const endDate = new Date(`${endStr}T12:00:00`);

  let reportLines = [`📦 蝦皮智取店－巡店工作日報表`, `統計期間：${startStr} 至 ${endStr}`];
  let recordCount = 0;

  let cur = new Date(startDate);
  while (cur <= endDate) {
    let dateKey = formatDateISO(cur);
    const drafts = getDailyReportDrafts(dateKey);
    drafts.forEach(data => {
      if (scopeType === 'specific') {
        const a = getStoreNameIdentity(data.shopName);
        const b = getStoreNameIdentity(specificStore);
        if (!a.includes(b) && !b.includes(a)) return;
      }
      const shift = data.shift || '未填';
      const applicable = getApplicableSubjects(data.shopName, shift, data);
      reportLines.push('', `━━━━━━━━━━━━━━━━━━`, `📅 ${dateKey}`, `🏪 ${getShortStoreName(data.shopName)}｜${shift}班`);
      applicable.forEach(subjectId => {
        const block = formatDailySubject(subjectId, data);
        if (block) reportLines.push('', block);
      });
      recordCount++;
    });
    cur.setDate(cur.getDate() + 1);
  }

  if (recordCount === 0) {
    showToast('⚠️ 在此條件區間內找不到任何巡店科目紀錄！');
    return;
  }

  const fullText = reportLines.join('\n');
  copyText(fullText, '自訂工作日報表');
}

/**
 * 📍 標準編號順序排列 (科目 3 ➡️ 15)
 */
function buildReportGroups() {
  const report = document.getElementById('report-tab');
  if (!report) return;

  let layout = report.querySelector(':scope > .report-workspace-layout');
  let flow = layout?.querySelector(':scope > .report-main-column') || report;

  const oldAnchor = document.getElementById('report-groups-anchor');
  if (oldAnchor) oldAnchor.remove();

  const standardOrder = ['card_c3','card_c4','card_c5','card_c6','card_c8','card_c9','card_c10','card_c11','card_c12','card_c14','card_c15'];
  const supportCopyCard = document.getElementById('support-report-copy-card');

  // v7.1.13：每次重繪都重新鎖定回報 DOM 順序。舊版只移動科目卡，既有完成列可能留在
  // 科目卡之前；手機上再受到黏附列影響，會誤以為全部表單消失。
  standardOrder.forEach(id => {
    const card = document.getElementById(id);
    if (card) flow.appendChild(card);
  });
  if (supportCopyCard) flow.appendChild(supportCopyCard);

  setupSubjectConfirmationControls();

  let bar = report.querySelector('.bottom-action-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'bottom-action-bar';
    bar.innerHTML = `<div class="bottom-action-main"><span class="progress-label" id="report-progress-label">檢查中</span><button class="btn-preview" onclick="previewReport()">預覽完整回報</button><button class="btn-finish" onclick="finishReport()">完成本店並封存</button></div>`;
  } else if (!bar.querySelector('.bottom-action-main')) {
    // 將舊結構的進度與按鈕包成上排，避免升級後殘留兩套停靠邏輯。
    const main = document.createElement('div');
    main.className = 'bottom-action-main';
    Array.from(bar.children).forEach(child => main.appendChild(child));
    bar.appendChild(main);
  }
  // v7.1.19：快速輸入成為同一停靠區的下排，不再獨立 fixed／sticky。
  const quickDock = report.querySelector('.quick-input-dock');
  if (quickDock) bar.appendChild(quickDock);

  // RC17：表單與操作拆成兩欄。桌面顯示右側操作欄，手機由 CSS 將同一操作欄固定於底部。
  if (!layout) {
    layout = document.createElement('div');
    layout.className = 'report-workspace-layout';
    flow = document.createElement('div');
    flow.className = 'report-main-column';
    const rail = document.createElement('aside');
    rail.className = 'report-action-column';
    rail.setAttribute('aria-label', '回報操作');
    Array.from(report.children).filter(child => child !== bar).forEach(child => flow.appendChild(child));
    rail.appendChild(bar);
    layout.append(flow, rail);
    report.appendChild(layout);
  } else {
    const rail = layout.querySelector(':scope > .report-action-column');
    if (rail && bar.parentElement !== rail) rail.appendChild(bar);
  }

  report.addEventListener('input', handleSubjectMutation);
  report.addEventListener('change', handleSubjectMutation);
  updateReportProgress();
}

function isReportFieldApplicable(el) {
  if (el.disabled) return false;
  const conditional = el.closest('#c5_multi_box, #c5_single_box, #lock_count_box');
  return !conditional || conditional.style.display !== 'none';
}

const subjectConfirmLabels = {
  c3:'確認逾期資料', c4:'確認配送資料', c5:'確認驗收資料',
  c6:'確認異常資料', c8:'確認離店盤點', c9:'確認打包資料',
  c10:'確認上架資料', c11:'確認打包資料', c12:'確認進貨資料',
  c14:'確認上架資料', c15:'確認入庫／維修'
};

function readCurrentDraftObject() {
  try { return JSON.parse(appStorage.getItem(currentDraftKey) || '{}'); }
  catch(e) { return {}; }
}

// 功能：建立科目確認控制；已確認欄位若再變動，會自動取消確認以避免誤報。
function setupSubjectConfirmationControls() {
  document.querySelectorAll('#report-tab .card[data-shift]').forEach(card => {
    if (card.querySelector('.subject-confirm-row')) return;
    const subjectId = card.id.replace('card_', '');
    const copyButton = card.querySelector('.copy-btn');
    const row = document.createElement('div');
    row.className = 'subject-confirm-row';
    row.dataset.subject = subjectId;
    row.innerHTML = `<span class="subject-confirm-state">尚未確認</span><button type="button" class="subject-confirm-btn" onclick="toggleSubjectConfirmation('${subjectId}')">${subjectConfirmLabels[subjectId] || '確認本項資料'}</button>`;
    if (copyButton) card.insertBefore(row, copyButton);
    else card.appendChild(row);
  });
  updateSubjectConfirmationUI();
}

function isSubjectConfirmed(subjectId, data = readCurrentDraftObject()) {
  return data._confirmedSubjects?.[subjectId] === true;
}

function toggleSubjectConfirmation(subjectId) {
  autoSave();
  const data = readCurrentDraftObject();
  data._confirmedSubjects ||= {};
  const willConfirm = data._confirmedSubjects[subjectId] !== true;
  data._confirmedSubjects[subjectId] = willConfirm;
  data._confirmedAt ||= {};
  if (willConfirm) data._confirmedAt[subjectId] = new Date().toISOString();
  else delete data._confirmedAt[subjectId];
  appStorage.setItem(currentDraftKey, JSON.stringify(data));
  saveDailyDraftSnapshot(currentViewingReportDateKey, !isViewingHistoricalReport);
  updateSubjectConfirmationUI();
  updateReportProgress();
  updateDraftLabels();
  renderTodayDashboard();
  showToast(willConfirm ? `✅ ${subjectConfirmLabels[subjectId] || '本項資料'}已完成` : '↩️ 已取消本項確認');
}

function markSubjectUnconfirmed(subjectId) {
  const data = readCurrentDraftObject();
  if (!data._confirmedSubjects?.[subjectId]) return;
  data._confirmedSubjects[subjectId] = false;
  if (data._confirmedAt) delete data._confirmedAt[subjectId];
  appStorage.setItem(currentDraftKey, JSON.stringify(data));
  saveDailyDraftSnapshot(currentViewingReportDateKey, !isViewingHistoricalReport);
  updateSubjectConfirmationUI();
  renderTodayDashboard();
}

function handleSubjectMutation(event) {
  // RC18：切換門市、班別或回報日期後，照片群組鍵也會跟著改變。
  // 必須立即重繪照片區，否則索引雖已存在，畫面仍會停在前一個群組的 0 張，
  // 直到下一次上傳才因上傳流程重繪而「突然」把舊照片帶回來。
  if (window.V82_PHOTO_MODULE_READY && ['shopName', 'shift', 'report-date-picker'].includes(event.target?.id)) {
    renderV82ReportPhotos?.();
    renderV82OptionalDuties?.();
  }
  const card = event.target.closest?.('.card[data-shift]');
  if (card) markSubjectUnconfirmed(card.id.replace('card_', ''));
  updateSubjectConfirmationUI();
  updateReportProgress();
}

function updateSubjectConfirmationUI() {
  const data = readCurrentDraftObject();
  const currentShop = getCleanShopName();
  const shift = document.getElementById('shift')?.value || '早';
  const applicable = getApplicableSubjects(currentShop, shift, data);
  const override = document.getElementById('unlockOverride') ? document.getElementById('unlockOverride').checked : false;

  document.querySelectorAll('#report-tab .card[data-shift]').forEach(card => {
    const subjectId = card.id.replace('card_', '');
    const cardShift = card.getAttribute('data-shift');
    const isShiftMatched = (cardShift === '雙' || cardShift === shift || override);
    const isApplicable = override ? true : applicable.includes(subjectId);
    
    if (!isShiftMatched || !isApplicable) {
      card.style.display = 'none';
    } else {
      card.style.display = 'block';
    }

    const confirmed = isSubjectConfirmed(subjectId, data);
    const photosReady = hasRequiredSubjectPhotos(subjectId, data);
    const row = card.querySelector('.subject-confirm-row');
    if (!row) return;
    row.classList.toggle('confirmed', confirmed);
    row.classList.toggle('missing-photo', confirmed && !photosReady);
    card.classList.toggle('subject-confirmed', confirmed && photosReady);
    const state = row.querySelector('.subject-confirm-state');
    const button = row.querySelector('.subject-confirm-btn');
    if (state) state.textContent = confirmed ? (photosReady ? '本項已確認' : '本項已確認・尚缺照片') : '尚未確認';
    if (button) button.textContent = confirmed ? '取消確認' : (subjectConfirmLabels[subjectId] || '確認本項資料');
  });
}

const subjectOverviewNames = {
  c3:'科目3・逾期包裹', c4:'科目4・配送數據', c5:'科目5・上架與滯留',
  c6:'科目6・異常包裹', c8:'科目8・離店與空箱', c9:'科目9・早班打包',
  c10:'科目10・早班上架', c11:'科目11・晚班打包', c12:'科目12・中正速配倉',
  c14:'科目14・晚班HD上架', c15:'科目15・AMS入庫／維修'
};

function escapeOverviewHTML(value) {
  return String(value ?? '').replace(/[&<>'"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
}

function getSubjectOverviewSummary(subjectId, data) {
  const v = (key, fallback='—') => escapeOverviewHTML(String(data[key] ?? '').trim() || fallback);
  const c5Count = isC5MultiMode(data)
    ? [data.c5_b1_count, data.c5_b2_count, data.c5_b3_count].map(value => String(value ?? '').trim()).filter(Boolean).join('/') || '—'
    : String(data.c5_count ?? '').trim() || '—';
  const summaries = {
    c3:`逾期 ${v('c3_overdue','0')}・SCS ${v('c3_scs','0')}・FBS ${v('c3_fbs','0')}`,
    c4:`配送 ${v('c4_delivery')}・箱數 ${v('c4_boxes','0')}・滯留 ${v('c4_stay','0')}・NDD ${v('c4_ndd','0')}`,
    c5:`驗收 ${escapeOverviewHTML(c5Count)}・${v('c5_startTime')}～${v('c5_endTime')}・平均 ${v('c5_avg')}・滯留 ${v('c5_stay_box','0')}`,
    c6:`錯店 ${v('c6_wrong','0')}・破損 ${v('c6_damaged','0')}・濕損 ${v('c6_wet','0')}・SOC ${v('c6_soc','0')}`,
    c8:`逆物流 ${v('c8_reverse','0')}・異常 ${v('c8_abnormal','0')}・WH空箱 ${v('c8_wh_empty','0')}・橘箱 ${v('c8_orange_empty','0')}`,
    c9:`本次打包 ${v('c9_pack','0')}・昨晚 ${v('c9_last_night','0')}・合計 ${v('c9_total','0')}`,
    c10:`成功上架 ${v('c10_success','0')}・滯留 ${v('c10_stay','0')}`,
    c11:`SCS HD打包 ${v('c11_pack','0')}`,
    c12:`進貨 ${v('c12_bags','0')} 袋`,
    c14:`系統 ${v('c14_sys','0')}・實際 ${v('c14_real','0')}・不需上架 ${v('c14_no_need','無')}`,
    c15:`入庫 ${v('c15_in','無')}・維修 ${v('c15_repair','無')}`
  };
  return summaries[subjectId] || '尚無摘要';
}

// 功能：開啟回報總覽，集中檢查科目完成度與內容後再產生正式回報文字。
function openReportOverview() {
  autoSave();
  const data = readCurrentDraftObject();
  const currentShop = getCleanShopName();
  const shift = document.getElementById('shift')?.value || '早';
  const applicable = getApplicableSubjects(currentShop, shift, data);
  const override = document.getElementById('unlockOverride') ? document.getElementById('unlockOverride').checked : false;

  const cards = Array.from(document.querySelectorAll('#report-tab .card[data-shift]'))
    .filter(card => card.style.display !== 'none')
    .filter(card => override || applicable.includes(card.id.replace('card_', '')));

  const confirmedCount = cards.filter(card => isSubjectReadyForArchive(card.id.replace('card_', ''), data)).length;
  let modal = document.getElementById('report-overview-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'report-overview-modal';
    modal.className = 'modal-overlay';
    document.body.appendChild(modal);
  }
  const inner = document.getElementById('overview-modal-inner') || modal;
  inner.innerHTML = `<div class="overview-head"><div><h3>${escapeOverviewHTML(data.shopName || '本店')}・回報總覽</h3><div style="font-size:12px;color:var(--ops-muted);margin-top:5px;">已確認 ${confirmedCount}/${cards.length} 個適用科目</div></div><button class="overview-close" onclick="closeReportOverview()">×</button></div><div class="overview-list">${cards.map(card => {
    const id = card.id.replace('card_', '');
    const confirmed = isSubjectConfirmed(id, data), ready = isSubjectReadyForArchive(id, data), missingPhoto = !hasRequiredSubjectPhotos(id, data);
    return `<div class="overview-item ${ready ? 'confirmed' : ''}"><div><div class="overview-title"><span class="overview-dot"></span>${subjectOverviewNames[id] || id}</div><div class="overview-summary">${getSubjectOverviewSummary(id, data)}</div><div class="overview-status">${ready ? (missingPhoto ? '✓ 可封存・未附照片' : '✓ 可封存') : '○ 尚未確認'}</div></div><button class="overview-go" onclick="focusSubjectFromOverview('${id}')">${ready ? (missingPhoto ? '補照片（非必要）' : '查看') : '前往確認'}</button></div>`;
  }).join('')}</div>`;
  modal.classList.add('active');
}

function closeReportOverview() {
  document.getElementById('report-overview-modal')?.classList.remove('active');
}

function focusSubjectFromOverview(subjectId) {
  closeReportOverview();
  switchMainTab('report-tab', navButtonFor('report-tab'));
  const card = document.getElementById('card_' + subjectId);
  setTimeout(() => card?.scrollIntoView({behavior:'smooth', block:'center'}), 80);
}

function updateReportProgress() {
  const data = readCurrentDraftObject();
  const currentShop = getCleanShopName();
  const shift = document.getElementById('shift')?.value || '早';
  const applicable = getApplicableSubjects(currentShop, shift, data);
  const override = document.getElementById('unlockOverride') ? document.getElementById('unlockOverride').checked : false;

  const cards = Array.from(document.querySelectorAll('#report-tab .card[data-shift]'))
    .filter(card => card.style.display !== 'none')
    .filter(card => override || applicable.includes(card.id.replace('card_', '')));

  const complete = cards.filter(card => isSubjectReadyForArchive(card.id.replace('card_', ''), data)).length;
  const label = document.getElementById('report-progress-label');
  if (label) label.textContent = `完成 ${complete}/${cards.length}`;
}

function previewReport() {
  if (!document.getElementById('shopName')?.value.trim()) {
    showToast('⚠️ 請先選擇巡店門市');
    return;
  }
  autoSave();
  const text = buildFormalSupportReport();
  const data = readCurrentDraftObject();
  const applicable = getApplicableSubjects(data.shopName || getCleanShopName(), data.shift || document.getElementById('shift')?.value || '早', data);
  const pending = applicable.filter(id => !isSubjectReadyForArchive(id, data));
  const missingPhotos = applicable.filter(id => !hasRequiredSubjectPhotos(id, data));
  const unconfirmed = pending.filter(id => !isSubjectConfirmed(id, data));
  const modal = document.getElementById('formal-report-preview-modal');
  const textarea = document.getElementById('formal-report-preview-text');
  const status = document.getElementById('formal-preview-status');
  if (textarea) textarea.value = text;
  if (status) {
    status.textContent = pending.length ? `⚠️ ${unconfirmed.length} 個科目尚未確認；${missingPhotos.length ? `${missingPhotos.length} 個科目未附照片，但照片不影響封存。` : '已附齊照片。'}` : `✅ ${applicable.length} 個適用科目皆可封存${missingPhotos.length ? `；${missingPhotos.length} 個科目未附照片（不影響封存）` : ''}。`;
    status.style.color = pending.length || missingPhotos.length ? 'var(--ops-orange)' : 'var(--ops-success)';
  }
  modal?.classList.add('active');
}

function closeFormalReportPreview() {
  document.getElementById('formal-report-preview-modal')?.classList.remove('active');
}

function copyFormalPreviewText() {
  const text = document.getElementById('formal-report-preview-text')?.value || buildFormalSupportReport();
  copyText(text, '支援群完整回報');
}

function completeCurrentStoreFromPreview() {
  if (finishReport()) closeFormalReportPreview();
}

function finishReport() {
  if (!document.getElementById('shopName').value.trim()) {
    showToast('⚠️ 請先選擇巡店門市');
    return false;
  }
  const data = readCurrentDraftObject();
  const currentShop = getCleanShopName();
  const shift = document.getElementById('shift')?.value || '早';
  const applicable = getApplicableSubjects(currentShop, shift, data);
  const override = document.getElementById('unlockOverride') ? document.getElementById('unlockOverride').checked : false;

  const pendingCards = Array.from(document.querySelectorAll('#report-tab .card[data-shift]'))
    .filter(card => card.style.display !== 'none')
    .filter(card => override || applicable.includes(card.id.replace('card_', '')))
    .filter(card => !isSubjectReadyForArchive(card.id.replace('card_', ''), data));

  if (pendingCards.length) {
    pendingCards[0].scrollIntoView({ behavior:'smooth', block:'center' });
    const pendingIds = pendingCards.map(card => card.id.replace('card_', ''));
    const unconfirmed = pendingIds.filter(id => !isSubjectConfirmed(id, data));
    const missingPhotos = pendingIds.filter(id => isSubjectConfirmed(id, data) && !hasRequiredSubjectPhotos(id, data));
    const parts = [];
    if (unconfirmed.length) parts.push(`${unconfirmed.length} 個科目尚未確認`);
    if (missingPhotos.length) parts.push(`${missingPhotos.map(id => subjectOverviewNames[id] || id).join('、')}尚缺照片`);
    showToast(`⚠️ ${parts.join('；')}`, 5200);
    return false;
  }
  saveDataAndSyncToSchedule(false);
  saveDailyDraftSnapshot(currentViewingReportDateKey, !isViewingHistoricalReport);
  // 完成本店後封存並自動切到下一間未完成門市；所有草稿仍保留，可由「已離店」解除。
  if(!isViewingHistoricalReport){
    const today=formatDateISO(new Date()),locations=getTodayLocationsForV7(),currentIndex=Math.max(0,Number(String(currentDraftKey).match(/(\d+)$/)?.[1]||1)-1),store=locations[currentIndex]||currentShop;
    setDutyStoreArchived(today,store,true);
    const nextIndex=findNextPendingStoreIndex(locations,currentIndex);
    if(nextIndex>=0){currentDraftKey=`shopee_report_draft_${nextIndex+1}`;loadData(false);}
  }
  updateDraftLabels();
  renderTodayDashboard();
  showToast('✅ 本店已完成並移到「已離店」；回報區已切換到下一間未完成門市。', 4200);
  return true;
}

/**
 * 📍 門市與任務標籤動態管理中心邏輯
 */
function escapeStoreHTML(value) {
  return String(value ?? '').replace(/[&<>'"]/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  })[char]);
}

function getStoreNameIdentity(name) {
  // v8.5.0：公司門市一覽的店名可能寫成「文山興隆 - 智取店」，比對時忽略空白與各種橫線。
  return String(name || '').replace(/\s+/g, '').replace(/[－–—]/g, '-').replace(/-?智取店$/u, '').toLocaleLowerCase('zh-TW');
}

// 功能：把公司門市一覽的店名整理成系統慣用寫法（文山興隆-智取店）。
function normalizeStoreMasterName(name) {
  return cleanStoreMasterCell(name).replace(/\s*[-－–—]\s*/g, '-').replace(/\s+/g, '');
}

function migrateStoreNameReferences(oldName, newName) {
  const oldIdentity = getStoreNameIdentity(oldName);
  if (!oldIdentity || oldName === newName) return;

  const renameValue = value => {
    if (typeof value !== 'string') return value;
    return value.split(/([\/\n])/).map(part => {
      if (part === '/' || part === '\n') return part;
      return getStoreNameIdentity(part) === oldIdentity ? newName : part;
    }).join('');
  };

  const migrateObject = value => {
    if (Array.isArray(value)) return value.map(migrateObject);
    if (!value || typeof value !== 'object') return value;
    Object.keys(value).forEach(key => {
      if (['loc', 'supportLocs', 'routeOrder', 'shopName'].includes(key)) {
        value[key] = Array.isArray(value[key]) ? value[key].map(renameValue) : renameValue(value[key]);
      } else if (value[key] && typeof value[key] === 'object') {
        migrateObject(value[key]);
      }
    });
    return value;
  };

  Object.keys(appStorage).filter(key => key.startsWith('shopee_')).forEach(key => {
    try {
      const parsed = JSON.parse(appStorage.getItem(key));
      appStorage.setItem(key, JSON.stringify(migrateObject(parsed)));
    } catch (_) {
      // 非 JSON 的設定值保持原狀。
    }
  });

  const currentInput = document.getElementById('shopName');
  if (currentInput && getStoreNameIdentity(currentInput.value) === oldIdentity) currentInput.value = newName;
}

// 功能：門市管理清單；門市改名時同步遷移班表、草稿與其他名稱參照。
function renderStoreManageList() {
  const container = document.getElementById('settings-store-list-container');
  const searchInput = document.getElementById('settings-store-search');
  if (!container) return;

  const keyword = searchInput ? searchInput.value.trim().toLowerCase() : '';
  const filtered = storesData.filter(s => String(s.name || '').toLowerCase().includes(keyword) || String(s.address || '').toLowerCase().includes(keyword));

  if (filtered.length === 0) {
    container.innerHTML = '<div style="text-align:center; padding:15px; color:var(--ops-muted); font-size:13px;">找不到符合的門市</div>';
    return;
  }

  container.innerHTML = filtered.map((store) => {
    const originalIndex = storesData.indexOf(store);
    const safeName = escapeStoreHTML(store.name);
    const safeAddress = escapeStoreHTML(store.address || '無地址');
    const safeTags = escapeStoreHTML((store.tags || []).join(', ') || '無');
    const closed = store.status === 'closed';
    return `<div style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; border-bottom:1px solid var(--ops-border); background:var(--ops-surface); border-radius:6px; margin-bottom:4px;${closed?'opacity:.65;':''}">
      <div>
        <div style="font-weight:bold; font-size:13px; color:var(--ops-text);">${safeName}${getStoreDisplayBadges(store.name)}${store.storeType==='staffed'?'<span class="store-status-badge staffed">👤 有人店</span>':''}</div>
        <div style="font-size:11px; color:var(--ops-muted);">${safeAddress} | 標籤: ${safeTags}</div>
      </div>
      <div style="display:flex; gap:4px;">
        <button class="badge-btn" style="padding:4px 8px; font-size:11px; background:var(--ops-info);" onclick="openStoreEditModal(${originalIndex})">編輯</button>
        <button class="badge-btn" style="padding:4px 8px; font-size:11px; background:var(--ops-danger);" onclick="deleteStoreItem(${originalIndex})">刪除</button>
      </div>
    </div>`;
  }).join('');
}

function openStoreEditModal(index = -1) {
  const modal = document.getElementById('store-edit-modal');
  const title = document.getElementById('store-modal-title');
  const idxInput = document.getElementById('store-modal-index');
  const nameInput = document.getElementById('store-modal-name');
  const addrInput = document.getElementById('store-modal-address');
  const notesInput = document.getElementById('store-modal-notes');
  const statusInput = document.getElementById('store-modal-status');
  const typeInput = document.getElementById('store-modal-type');
  const checkboxes = document.querySelectorAll('.store-tag-cb');
  
  idxInput.value = index;
  checkboxes.forEach(cb => cb.checked = false);

  if (index >= 0 && storesData[index]) {
    const store = storesData[index];
    title.innerText = `編輯門市：${store.name}`;
    nameInput.value = store.name;
    addrInput.value = store.address || '';
    notesInput.value = store.notes || '';
    statusInput.value = store.status === 'closed' ? 'closed' : 'active';
    typeInput.value = store.storeType === 'staffed' ? 'staffed' : 'pickup';
    const storeTags = store.tags || [];
    checkboxes.forEach(cb => {
      if (storeTags.includes(cb.value)) cb.checked = true;
    });
  } else {
    title.innerText = '新增門市';
    nameInput.value = '';
    addrInput.value = '';
    notesInput.value = '';
    statusInput.value = 'active';
    typeInput.value = 'pickup';
  }
  const modalCard = modal?.querySelector('.modal-card');
  if (modalCard) modalCard.scrollTop = 0;
  modal.classList.add('active');
}

function closeStoreEditModal() {
  document.getElementById('store-edit-modal')?.classList.remove('active');
}

function saveStoreModalData() {
  const index = parseInt(document.getElementById('store-modal-index').value, 10);
  const name = document.getElementById('store-modal-name').value.trim();
  const address = document.getElementById('store-modal-address').value.trim();
  const notes = document.getElementById('store-modal-notes').value.trim();
  const status = document.getElementById('store-modal-status').value === 'closed' ? 'closed' : 'active';
  const storeType = document.getElementById('store-modal-type').value === 'staffed' ? 'staffed' : 'pickup';

  if (!name) {
    showToast('⚠️ 門市名稱不可為空！');
    return;
  }

  const duplicateIndex = storesData.findIndex((store, storeIndex) =>
    storeIndex !== index && getStoreNameIdentity(store.name) === getStoreNameIdentity(name)
  );
  if (duplicateIndex >= 0) {
    showToast(`⚠️ 門市名稱重複：${storesData[duplicateIndex].name}`);
    return;
  }

  const tags = [];
  document.querySelectorAll('.store-tag-cb').forEach(cb => {
    if (cb.checked) tags.push(cb.value);
  });
  if (storeType === 'staffed' && !tags.includes('👤有人店')) tags.push('👤有人店');
  if (storeType !== 'staffed') {
    const staffedIndex = tags.indexOf('👤有人店');
    if (staffedIndex >= 0) tags.splice(staffedIndex, 1);
  }

  const previous = index >= 0 ? storesData[index] : {};
  const storeObj = normalizeStoresData([{ ...previous, name, address, tags, notes, status, storeType }])[0];

  if (index >= 0) {
    const oldName = storesData[index]?.name || '';
    if (oldName && oldName !== name) migrateStoreNameReferences(oldName, name);
    storesData[index] = storeObj;
    showToast(`💾 已成功更新門市：${name}`);
  } else {
    storesData.push(storeObj);
    showToast(`+ 已成功新增門市：${name}`);
  }

  appStorage.setItem('shopee_custom_stores_data', JSON.stringify(storesData));
  if(readStoreMasterHistory().length)saveStoreMasterHistoryVersion({effectiveDate:formatDateISO(new Date()),sourceLabel:'手動調整',afterStores:storesData});
  closeStoreEditModal();
  renderStoreManageList();
  renderStoreRelationOverview();
  populateShopOptions();
  populateReportStoreDatalist();
  // v7.1.3：門市主檔變更後立即重建到店工具箱綁定清單，避免新增門市必須重開頁面才出現。
  renderPaperQrSettings();
  renderPaperQrTools();
  updateStoreInfo();
  applyShiftLock();
  renderTodayDashboard();
  syncScheduleToDrive();
}

/* v8.3.2 公司門市主檔匯入：與班表匯入分離，套用後保存勤務關聯版本。 */
const STORE_MASTER_SNAPSHOT_KEY = 'shopee_store_master_last_snapshot';
const STORE_MASTER_HISTORY_KEY = 'shopee_store_master_history_v1';
const STORE_MASTER_MANAGED_TAGS = ['⭐重點店','NDD打包','FBS打包','SCS HD打包','HD上架','純取店','包裹重新分配','夜間上架','中正速配倉','👤有人店','冷凍櫃服務店','騎樓清潔','拍貼機'];
let pendingStoreMasterImport = null;

function readStoreMasterHistory() {
  try { const data=JSON.parse(appStorage.getItem(STORE_MASTER_HISTORY_KEY)||'[]');return Array.isArray(data)?data:[]; } catch (_) { return []; }
}

function buildStoreMasterHistoryStates(stores) {
  return (stores||[]).map(store=>({
    identity:getStoreNameIdentity(store.name),
    name:store.name,
    tags:(store.tags||[]).filter(tag=>STORE_MASTER_MANAGED_TAGS.includes(tag)),
    status:store.status==='closed'?'closed':'active',
    storeType:store.storeType==='staffed'?'staffed':'pickup',taskEffectiveDates:{...(store.taskEffectiveDates||{})}
  }));
}

function saveStoreMasterHistoryVersion({effectiveDate,sourceLabel,beforeStores,afterStores}) {
  const history=readStoreMasterHistory();
  if(!history.length&&beforeStores?.length)history.push({id:`baseline-${Date.now()}`,effectiveDate:'0000-01-01',sourceLabel:'首次匯入前基準',createdAt:new Date().toISOString(),states:buildStoreMasterHistoryStates(beforeStores)});
  const entry={id:`${effectiveDate}-${Date.now()}`,effectiveDate,sourceLabel,createdAt:new Date().toISOString(),states:buildStoreMasterHistoryStates(afterStores)};
  const sameIndex=history.findIndex(item=>item.effectiveDate===effectiveDate&&item.sourceLabel===sourceLabel);
  if(sameIndex>=0)history[sameIndex]=entry;else history.push(entry);
  history.sort((a,b)=>String(a.effectiveDate).localeCompare(String(b.effectiveDate)));
  appStorage.setItem(STORE_MASTER_HISTORY_KEY,JSON.stringify(history.slice(-24)));
}

function getStoreRuleDate(reportData=null) {
  const candidates=[reportData?._storeRuleDate,reportData?.reportDate,reportData?.date,document.getElementById('report-date-picker')?.value,currentViewingReportDateKey];
  const value=candidates.find(item=>/^\d{4}-\d{2}-\d{2}$/.test(String(item||'')));
  return value||formatDateISO(new Date());
}

function getStoreTagsForDate(shopName,date,currentTags=[]) {
  const history=readStoreMasterHistory();
  if(!history.length)return currentTags;
  const version=[...history].filter(item=>String(item.effectiveDate||'')<=date).sort((a,b)=>String(a.effectiveDate).localeCompare(String(b.effectiveDate))).pop();
  const state=version?.states?.find(item=>item.identity===getStoreNameIdentity(shopName));
  if(!state)return currentTags;
  const manual=(currentTags||[]).filter(tag=>!STORE_MASTER_MANAGED_TAGS.includes(tag));
  return [...new Set([...manual,...(state.tags||[])])].filter(tag=>!state.taskEffectiveDates?.[tag]||date>=state.taskEffectiveDates[tag]);
}

function describeStoreSubjectLinks(tags=[]) {
  const links=[];
  if(tags.includes('夜間上架'))links.push('科目7 夜間上架');
  if(tags.includes('SCS HD打包'))links.push('科目9–11 SCS HD');
  if(tags.includes('中正速配倉'))links.push('科目12 中正速配倉');
  if(tags.includes('包裹重新分配'))links.push('科目13 包裹重新整理');
  if(tags.includes('HD上架'))links.push('科目14 HD上架');
  if(tags.includes('指定門市勤務'))links.push('科目18 指定勤務');
  return links;
}

function renderStoreRelationOverview() {
  const list=document.getElementById('store-relation-list'),summary=document.getElementById('store-master-history-summary');
  if(!list||!summary)return;
  const history=readStoreMasterHistory(),latest=history.filter(item=>item.effectiveDate!=='0000-01-01').at(-1);
  summary.innerHTML=latest?`目前依據：<b>${escapeStoreHTML(latest.sourceLabel)}</b>（${escapeStoreHTML(latest.effectiveDate)}）｜已保存 ${history.length} 個門市一覽版本`:'尚未建立門市一覽版本；首次套用 Excel 後會自動保存匯入前基準與新版本。';
  const keyword=(document.getElementById('store-relation-search')?.value||'').trim().toLowerCase();
  const rows=storesData.map((store,index)=>({store,index,links:describeStoreSubjectLinks(store.tags||[])})).filter(item=>!keyword||`${item.store.name} ${(item.store.tags||[]).join(' ')} ${item.links.join(' ')}`.toLowerCase().includes(keyword));
  list.innerHTML=rows.length?rows.map(({store,index,links})=>`<div class="store-relation-row"><b>${escapeStoreHTML(store.name)}</b><span class="store-relation-tags">${escapeStoreHTML(links.join('、')||'沒有額外科目連動')}</span><button onclick="openStoreEditModal(${index})">編輯</button></div>`).join(''):'<div style="padding:18px;text-align:center;color:var(--ops-muted);">找不到符合的門市或科目。</div>';
}

function cleanStoreMasterCell(value) {
  return String(value ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, ' ').trim();
}

function hasStoreMasterMark(value) {
  const text = cleanStoreMasterCell(value);
  return Boolean(text) && !/^(?:0|無|否|不適用|n\/?a|x|[-－—–]+)$/i.test(text);
}

function hasStoreMasterFlag(value) {
  return /^(?:v|✓|✔|1|是|有)$/i.test(cleanStoreMasterCell(value));
}

function normalizeStoreMasterText(value) {
  return cleanStoreMasterCell(value).replace(/\s+/g, '').replace(/3段/g, '三段').replace(/2段/g, '二段').replace(/1段/g, '一段');
}

function parseStoreMasterEvent(text, sourceDate) {
  const value = cleanStoreMasterCell(text);
  const match = value.match(/(\d{1,2})\s*[\/.月]\s*(\d{1,2}).*?(開幕|撤店|閉店)/);
  if (!match) return null;
  const year = Number(String(sourceDate || '').slice(0, 4)) || new Date().getFullYear();
  return { action: match[3] === '開幕' ? 'open' : 'close', date: `${year}-${String(match[1]).padStart(2,'0')}-${String(match[2]).padStart(2,'0')}` };
}

function inferStoreMasterSourceDate(fileName, rows) {
  const lead = cleanStoreMasterCell(rows?.[0]?.[0]);
  const match = `${fileName || ''} ${lead}`.match(/(\d{1,2})[.\/-](\d{1,2})/);
  const year = new Date().getFullYear();
  return match ? `${year}-${String(match[1]).padStart(2,'0')}-${String(match[2]).padStart(2,'0')}` : new Date().toISOString().slice(0,10);
}

function buildStoreMasterRecord(row, kind, sourceDate, sourceLabel, header) {
  const staffed=kind==='staffed';
  const key=value=>cleanStoreMasterCell(value).replace(/\s+/g,'');
  const columns=header.map(key);
  const indexOf=pattern=>columns.findIndex(value=>pattern.test(value));
  const nameIndex=indexOf(staffed?/^有人店$/:/^智取店$/);
  const name=normalizeStoreMasterName(row[nameIndex]);
  if(!name||/^(智取店|有人店)$/.test(name))return null;
  const fields=[['NDD打包',/^NDD打包/],['FBS打包',/^FBS打包/],['SCS HD打包',/^SCSHD打包/],['HD上架',/^HD上架/],['純取店',/^純取店/],['包裹重新分配',/^包裹重新分配/],['夜間上架',/^夜間上架/],['冷凍櫃服務店',/^冷凍櫃/]];
  const tags=[],managedTags=['👤有人店','中正速配倉','騎樓清潔','拍貼機'],taskEffectiveDates={};
  for(const [tag,pattern] of fields){
    const index=indexOf(pattern);if(index<0)continue;
    managedTags.push(tag);
    if(hasStoreMasterMark(row[index])){
      tags.push(tag);
      const start=cleanStoreMasterCell(row[index]).match(/(\d{1,2})\s*[\/月.]\s*(\d{1,2})\s*日?\s*起/);
      if(start)taskEffectiveDates[tag]=`${sourceDate.slice(0,4)}-${start[1].padStart(2,'0')}-${start[2].padStart(2,'0')}`;
    }
  }
  const priority=indexOf(/^重點店$/);
  if(priority>=0){managedTags.push('⭐重點店');if(hasStoreMasterFlag(row[priority]))tags.unshift('⭐重點店')}
  if(staffed)tags.push('👤有人店');
  const notes=indexOf(/^其他事項$/),address=indexOf(/^門市地址$/);
  const sourceNotes=cleanStoreMasterCell(row[notes]);
  if(sourceNotes.includes('中正速配倉'))tags.push('中正速配倉');
  if(/騎樓/.test(sourceNotes))tags.push('騎樓清潔');
  if(/拍貼機/.test(sourceNotes))tags.push('拍貼機');
  const record={name,address:cleanStoreMasterCell(row[address]),tags:[...new Set(tags)],managedTags,taskEffectiveDates,storeType:staffed?'staffed':'pickup',statusEvent:parseStoreMasterEvent([row[priority],sourceNotes].join(' '),sourceDate),sourceNotes,sourceUpdatedAt:sourceDate,sourceLabel};
  const primary=indexOf(/主要門市/);if(primary>=0)record.isPrimaryStore=hasStoreMasterMark(row[primary]);
  for(const [field,pattern,flag] of [['hdShelf',/^SCSHD上架櫃位$/,false],['recycleLocation',/^垃圾回收地址$/,false],['hasChecklist',/^有檢核表門市$/,true],['providesWater',/^提供飲用水$/,true],['coolingHours',/^冷氣延長時段$/,false],['routeNote',/^路線/,false]]){
    const index=indexOf(pattern);if(index>=0)record[field]=flag?hasStoreMasterFlag(row[index]):hasStoreMasterMark(row[index])?cleanStoreMasterCell(row[index]):'';
  }
  return record;
}

function parseStoreMasterWorkbookRows(rows, fileName) {
  const main=rows.findIndex(row=>row.some(cell=>cleanStoreMasterCell(cell)==='智取店')&&row.some(cell=>cleanStoreMasterCell(cell)==='門市地址'));
  if(main<0)throw new Error('找不到「智取店／門市地址」欄位');
  const staffed=rows.findIndex((row,i)=>i>main&&row.slice(0,3).some(cell=>cleanStoreMasterCell(cell)==='有人店'));
  const sourceDate=inferStoreMasterSourceDate(fileName,rows),records=[];
  for(const row of rows.slice(main+1,staffed<0?rows.length:staffed)){const record=buildStoreMasterRecord(row,'pickup',sourceDate,fileName,rows[main]);if(record)records.push(record)}
  if(staffed>=0)for(const row of rows.slice(staffed+1)){const record=buildStoreMasterRecord(row,'staffed',sourceDate,fileName,rows[staffed]);if(record)records.push(record)}
  if(!records.length)throw new Error('表格中沒有可匯入的門市資料');
  const identities=records.map(record=>getStoreNameIdentity(record.name));
  if(new Set(identities).size!==identities.length)throw new Error('門市一覽有重複店名，請先確認來源');
  return {records,sourceDate,sourceLabel:fileName};
}

function mergeStoreMasterRecord(current,source){
  const managed=source.managedTags||STORE_MASTER_MANAGED_TAGS;
  const manual=(current?.tags||[]).filter(tag=>!managed.includes(tag));
  const status=source.statusEvent?(source.statusEvent.action==='close'?'closed':'active'):(current?.status||'active');
  return normalizeStoresData([{...(current||{}),...source,notes:current?.notes||(current?'':source.sourceNotes),tags:[...new Set([...manual,...source.tags])],status,openDate:source.statusEvent?.action==='open'?source.statusEvent.date:(current?.openDate||''),closeDate:source.statusEvent?.action==='close'?source.statusEvent.date:(source.statusEvent?.action==='open'?'':(current?.closeDate||''))}])[0];
}

function describeStoreMasterDiff(current, next) {
  const labels = {name:'名稱',address:'地址',tags:'勤務標籤',status:'狀態',storeType:'店型',isPrimaryStore:'主要門市',recycleLocation:'垃圾回收',hasChecklist:'檢核表',providesWater:'飲用水',coolingHours:'冷氣時段',routeNote:'路線',sourceNotes:'公司備註',hdShelf:'SCS HD櫃位',taskEffectiveDates:'勤務生效日'};
  return Object.keys(labels).filter(key => {
    const left = Array.isArray(current?.[key]) ? [...current[key]].sort().join('|') : normalizeStoreMasterText(current?.[key]);
    const right = Array.isArray(next?.[key]) ? [...next[key]].sort().join('|') : normalizeStoreMasterText(next?.[key]);
    return key==='taskEffectiveDates'?JSON.stringify(current?.[key]||{})!==JSON.stringify(next?.[key]||{}):left !== right;
  }).map(key => labels[key]);
}

function buildStoreMasterChanges(parsed) {
  const listed = new Set(parsed.records.map(source => getStoreNameIdentity(source.name)));
  // v8.5.0：公司門市一覽以本轄區營運門市為準；表上沒有的門市改為停用（保留歷史紀錄）。
  const missing = storesData.map((store, index) => ({store, index}))
    .filter(({store}) => store.status !== 'closed' && !listed.has(getStoreNameIdentity(store.name)))
    .map(({store, index}) => {
      const note = `非本轄區（未列於 ${parsed.sourceLabel || '最新門市資訊'}）`;
      const next = normalizeStoresData([{...store, status:'closed', closeDate:parsed.sourceDate, routeNote:note}])[0];
      return { type:'close', reason:'outOfArea', index, current:store, next, fields:['狀態：停用（非本轄區）'], selected:true };
    });
  return parsed.records.map(source => {
    const index = storesData.findIndex(store => getStoreNameIdentity(store.name) === getStoreNameIdentity(source.name));
    const current = index >= 0 ? storesData[index] : null;
    const next = mergeStoreMasterRecord(current, source);
    const fields = current ? describeStoreMasterDiff(current, next) : ['新增門市'];
    if (current && !fields.length) return null;
    let type = current ? 'update' : 'add';
    if (source.statusEvent?.action === 'close') type = 'close';
    if (source.statusEvent?.action === 'open') type = 'open';
    return { type, index, current, next, fields, selected:true };
  }).filter(Boolean).concat(missing);
}

function handleStoreMasterImport(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  if (typeof XLSX === 'undefined') return showToast('Excel 元件尚未載入，請重新整理後再試。', 4200);
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const workbook = XLSX.read(reader.result, {type:'array'});
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet, {header:1, raw:false, defval:''});
      const parsed = parseStoreMasterWorkbookRows(rows, file.name);
      const changes = buildStoreMasterChanges(parsed);
      pendingStoreMasterImport = {...parsed, changes};
      renderStoreMasterPreview();
    } catch (error) {
      console.error('門市資料匯入失敗：', error);
      showToast(`門市資料讀取失敗：${error.message}`, 5200);
    }
  };
  reader.onerror = () => showToast('無法讀取門市資料檔。', 4200);
  reader.readAsArrayBuffer(file);
}

function renderStoreMasterPreview() {
  const modal = document.getElementById('store-master-preview-modal');
  const list = document.getElementById('store-master-preview-list');
  const summary = document.getElementById('store-master-preview-summary');
  const data = pendingStoreMasterImport;
  if (!modal || !list || !summary || !data) return;
  document.getElementById('store-master-apply-error')?.remove();
  const counts = {add:0,update:0,open:0,close:0,outOfArea:0};
  data.changes.forEach(change => counts[change.reason === 'outOfArea' ? 'outOfArea' : change.type]++);
  const unchanged = data.records.length - data.changes.filter(change => change.reason !== 'outOfArea').length;
  summary.textContent = `${data.sourceLabel}｜來源 ${data.records.length} 店｜新增 ${counts.add}、資料異動 ${counts.update}、開幕 ${counts.open}、撤店 ${counts.close}、停用（非本轄區）${counts.outOfArea}、無異動 ${unchanged}`;
  list.innerHTML = data.changes.length ? data.changes.map((change,index) => {
    const badge = change.reason === 'outOfArea' ? '停用' : {add:'新增',update:'異動',open:'開幕',close:'撤店'}[change.type];
    const color = change.reason === 'outOfArea' ? '#5b6676' : {add:'#2878d0',update:'#b45309',open:'#2ea44f',close:'#c62828'}[change.type];
    return `<label style="display:flex;gap:9px;align-items:flex-start;padding:9px;border-bottom:1px solid var(--ops-border);cursor:pointer;">
      <input type="checkbox" class="store-master-change-cb" data-index="${index}" ${change.selected?'checked':''} style="width:auto;margin-top:3px;">
      <span style="background:${color};color:#fff;border-radius:999px;padding:2px 7px;font-size:11px;">${badge}</span>
      <span><b>${escapeStoreHTML(change.next.name)}</b><br><small style="color:var(--ops-muted);">${escapeStoreHTML(change.fields.join('、'))}</small></span>
    </label>`;
  }).join('') : '<div style="padding:18px;text-align:center;color:var(--ops-muted);">門市資料已是最新，沒有需要套用的異動。</div>';
  modal.classList.add('active');
}

function toggleStoreMasterChanges(checked) {
  document.querySelectorAll('.store-master-change-cb').forEach(input => { input.checked = checked; });
}

function closeStoreMasterPreview() {
  document.getElementById('store-master-preview-modal')?.classList.remove('active');
  pendingStoreMasterImport = null;
}

function updateStoreMasterImportStatus(message) {
  const box = document.getElementById('store-master-import-status');
  if (!box) return;
  box.style.display = 'block';
  box.textContent = message;
}

// 功能：計算本機儲存空間用量（KB），供錯誤訊息顯示。
function getLocalStorageUsageKB() {
  try {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) || '';
      total += key.length + (localStorage.getItem(key) || '').length;
    }
    return Math.round(total * 2 / 1024);
  } catch { return null; }
}

// 列出本機最佔空間的資料，空間不足時顯示給使用者
function getLocalStorageTopKeys(limit = 5) {
  try {
    const rows = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) || '';
      rows.push([key.replace(/^.*?(shopee_|store_v8_|localonly_)/, '$1'), Math.round((key.length + (localStorage.getItem(key) || '').length) * 2 / 1024)]);
    }
    return rows.sort((x, y) => y[1] - x[1]).slice(0, limit).map(([key, kb]) => `${key}（${kb} KB）`);
  } catch { return []; }
}

function isStorageQuotaError(error) {
  return error && (error.name === 'QuotaExceededError' || error.code === 22 || error.code === 1014 || /quota/i.test(String(error.message || '')));
}

// v8.5.1：套用前快照存不下時改存精簡版（不含歷史），再不行就略過；雲端每次存檔仍會自動保留快照。
function saveStoreMasterSnapshotSafely(snapshot) {
  try { appStorage.setItem(STORE_MASTER_SNAPSHOT_KEY, JSON.stringify(snapshot)); return 'full'; }
  catch (error) { if (!isStorageQuotaError(error)) throw error; }
  try { appStorage.setItem(STORE_MASTER_SNAPSHOT_KEY, JSON.stringify({ ...snapshot, history: [] })); return 'compact'; }
  catch (error) { if (!isStorageQuotaError(error)) throw error; }
  try { appStorage.removeItem(STORE_MASTER_SNAPSHOT_KEY); } catch {}
  return 'skipped';
}

function applySelectedStoreMasterChanges() {
  if (!pendingStoreMasterImport) {
    showToast('⚠️ 找不到待套用的門市資料，請重新選擇 Excel 檔。', 4200);
    closeStoreMasterPreview();
    return;
  }
  const selectedIndexes = [...document.querySelectorAll('.store-master-change-cb:checked')].map(input => Number(input.dataset.index));
  if (!selectedIndexes.length) return showToast('請至少勾選一筆門市異動。');
  const beforeStores = JSON.parse(JSON.stringify(storesData));
  const sourceLabel = pendingStoreMasterImport.sourceLabel;
  const sourceDate = pendingStoreMasterImport.sourceDate;
  let step = '保存套用前快照';
  try {
    const snapshotMode = saveStoreMasterSnapshotSafely({createdAt:new Date().toISOString(),source:sourceLabel,stores:beforeStores,history:readStoreMasterHistory()});
    step = '更新門市資料';
    const selected = selectedIndexes.map(index => pendingStoreMasterImport.changes[index]).filter(Boolean);
    selected.forEach(change => {
      const currentIndex = storesData.findIndex(store => getStoreNameIdentity(store.name) === getStoreNameIdentity(change.next.name));
      if (currentIndex >= 0) storesData[currentIndex] = change.next;
      else storesData.push(change.next);
    });
    appStorage.setItem('shopee_custom_stores_data', JSON.stringify(normalizeStoresData(storesData)));
    step = '記錄門市資料版本';
    let historySaved = true;
    try { saveStoreMasterHistoryVersion({effectiveDate:sourceDate,sourceLabel,beforeStores,afterStores:storesData}); }
    catch (error) { if (!isStorageQuotaError(error)) throw error; historySaved = false; }
    document.getElementById('store-master-preview-modal')?.classList.remove('active');
    pendingStoreMasterImport = null;
    step = '重新整理畫面';
    reloadStoresDataFromStorage();
    renderPaperQrSettings();
    renderPaperQrTools();
    renderStoreRelationOverview();
    const notes = [];
    if (snapshotMode === 'compact') notes.push('本機空間不足，套用前快照改存精簡版');
    if (snapshotMode === 'skipped') notes.push('本機空間不足，未保存本機快照（雲端仍有自動快照）');
    if (!historySaved) notes.push('本機空間不足，未記錄門市版本歷史');
    updateStoreMasterImportStatus(`已套用 ${sourceLabel} 的 ${selected.length} 筆門市異動。${notes.length ? notes.join('；') + '。' : '更新前資料已保存，可使用「復原上次門市更新」。'}`);
    syncScheduleToDrive();
    showToast(`✅ 已套用 ${selected.length} 筆門市異動${notes.length ? '（' + notes[0] + '）' : ''}`, 5200);
  } catch (error) {
    console.error('門市資料套用失敗：', step, error);
    const usage = getLocalStorageUsageKB();
    const quota = isStorageQuotaError(error);
    const message = quota
      ? `⚠️ 套用失敗：這台裝置的瀏覽器儲存空間已滿（已用約 ${usage} KB）。最佔空間的資料：${getLocalStorageTopKeys(5).join('、')}`
      : `⚠️ 套用失敗（${step}）：${error?.message || error}`;
    updateStoreMasterImportStatus(message);
    showToast(message, 9000);
    alertStoreMasterApplyError(message);
  }
}

// 套用失敗時在預覽視窗內顯示原因，避免使用者以為按鈕沒反應。
function alertStoreMasterApplyError(message) {
  const list = document.getElementById('store-master-preview-list');
  if (!list) return;
  let box = document.getElementById('store-master-apply-error');
  if (!box) {
    box = document.createElement('div');
    box.id = 'store-master-apply-error';
    box.setAttribute('role', 'alert');
    box.style.cssText = 'margin:10px 0 0;padding:10px 12px;border-radius:10px;background:#FDECEC;border:1px solid #F5B5B0;color:#7A1D15;font-size:13px;font-weight:700;line-height:1.6;';
    list.insertAdjacentElement('afterend', box);
  }
  box.textContent = message;
}

async function restoreLastStoreMasterUpdate() {
  let snapshot = null;
  try { snapshot = JSON.parse(appStorage.getItem(STORE_MASTER_SNAPSHOT_KEY) || 'null'); } catch (_) {}
  if (!snapshot?.stores?.length) return showToast('目前沒有可復原的門市更新快照。');
  if (!await showAppConfirm({title:'復原上次門市更新',message:`將門市主檔恢復到 ${new Date(snapshot.createdAt).toLocaleString('zh-TW',{hour12:false})} 更新前；班表與歷史回報不受影響。`,confirmText:'確定復原',danger:true,icon:'↩'})) return;
  storesData = normalizeStoresData(snapshot.stores);
  appStorage.setItem('shopee_custom_stores_data', JSON.stringify(storesData));
  appStorage.setItem(STORE_MASTER_HISTORY_KEY,JSON.stringify(Array.isArray(snapshot.history)?snapshot.history:[]));
  appStorage.removeItem(STORE_MASTER_SNAPSHOT_KEY);
  reloadStoresDataFromStorage();
  renderPaperQrSettings();
  renderPaperQrTools();
  renderStoreRelationOverview();
  updateStoreMasterImportStatus('已復原上次門市資料更新；班表及歷史回報均保留。');
  syncScheduleToDrive();
  showToast('↩ 已復原上次門市更新', 4200);
}

let pendingStoreDeleteIndex = -1;
let pendingStoreDeleteTimer = null;

// 功能：判斷門市是否屬於今天班表的主店或支援店。
// 資料來源：shopee_user_schedule；只讀取今日 loc／supportLocs，不修改班表或巡店草稿。
// 安全邊界：以門市標準化身分比對，避免班表中的任務標籤或名稱格式差異繞過刪除警告。
function isStoreScheduledToday(storeName) {
  try {
    const todayKey = formatDateISO(new Date());
    const schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
    const dayData = schedule[todayKey];
    if (!dayData || dayData.isOff || String(dayData.loc || '').toUpperCase() === 'X') return false;
    const targetIdentity = getStoreNameIdentity(storeName);
    return getParsedLocations(dayData).some(location =>
      getStoreNameIdentity(getScheduleStoreDetails(location).canonicalName || location) === targetIdentity
    );
  } catch (error) {
    console.error('今日班表門市比對失敗：', error);
    return false;
  }
}

async function deleteStoreItem(index) {
  if (index < 0 || index >= storesData.length) return;
  const storeName = storesData[index].name;

  // 功能：今日勤務門市使用阻斷式具名警告，避免操作過快或尚未存檔時誤刪。
  // 關鍵行為：按取消立即中止且不寫入任何資料；按確定後才沿用既有刪除與雲端同步流程。
  if (isStoreScheduledToday(storeName)) {
    const confirmed = await showAppConfirm({
      title: '刪除當日勤務門市',
      message: `此筆資料為當日任務智取店「${storeName}」。\n刪除後可能影響今天的班表、回報與尚未存檔資料。`,
      confirmText: '確定刪除', danger: true, icon: '⚠️'
    });
    if (!confirmed) {
      pendingStoreDeleteIndex = -1;
      clearTimeout(pendingStoreDeleteTimer);
      showToast(`已取消刪除「${storeName}」，資料未變更`);
      return;
    }
    clearTimeout(pendingStoreDeleteTimer);
    pendingStoreDeleteIndex = index;
  }

  if (pendingStoreDeleteIndex !== index) {
    pendingStoreDeleteIndex = index;
    clearTimeout(pendingStoreDeleteTimer);
    pendingStoreDeleteTimer = setTimeout(() => { pendingStoreDeleteIndex = -1; }, 4000);
    showToast(`⚠️ 確定刪除「${storeName}」？請在 4 秒內再按一次刪除`);
    return;
  }

  clearTimeout(pendingStoreDeleteTimer);
  pendingStoreDeleteIndex = -1;
  storesData.splice(index, 1);
  appStorage.setItem('shopee_custom_stores_data', JSON.stringify(storesData));
  showToast(`🗑️ 已刪除門市：${storeName}`);
  renderStoreManageList();
  populateShopOptions();
  populateReportStoreDatalist();
  renderPaperQrSettings();
  renderPaperQrTools();
  updateStoreInfo();
  renderTodayDashboard();
  syncScheduleToDrive();
}

// 功能：切換週、日、月班表；三種畫面共用 shopee_user_schedule 資料。
function switchScheduleView(view) {
  const btnMap = { 'day': 0, 'week': 1, 'month': 2 };
  document.querySelectorAll('.sub-tab-btn').forEach((el, idx) => {
    el.classList.toggle('active', idx === btnMap[view]);
  });

  const dayC = document.getElementById('day-view-container');
  const weekC = document.getElementById('week-view-container');
  const monthC = document.getElementById('month-view-container');
  if (dayC) dayC.style.display = view === 'day' ? 'block' : 'none';
  if (weekC) weekC.style.display = view === 'week' ? 'block' : 'none';
  if (monthC) monthC.style.display = view === 'month' ? 'block' : 'none';
  
  const wBox = document.getElementById('week-control-box');
  const dBox = document.getElementById('day-control-box');
  const mBox = document.getElementById('month-control-box');
  if (dBox) dBox.style.display = view === 'day' ? 'block' : 'none';
  if (wBox) wBox.style.display = view === 'week' ? 'block' : 'none';
  if (mBox) mBox.style.display = view === 'month' ? 'block' : 'none';

  if (view === 'day') {
    currentSelectedDayKey = formatDateISO(new Date());
    const dayPicker = document.getElementById('day-picker');
    if (dayPicker) dayPicker.value = currentSelectedDayKey;
    renderDayView();
  }
  if (view === 'week') loadWeekSchedule();
  if (view === 'month') renderMonthView();
}

function getSunday(d) {
  d = new Date(d);
  var day = d.getDay(), diff = d.getDate() - day;
  return new Date(d.setDate(diff));
}

function initWeekPicker() {
  const wp = document.getElementById('week-picker');
  if (wp) wp.value = formatDateISO(getSunday(new Date()));
  const dp = document.getElementById('day-picker');
  if (dp) dp.value = formatDateISO(new Date());
  
  const today = new Date();
  const mp = document.getElementById('month-picker');
  if (mp) mp.value = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');

  updateHistoryDropdown();
  loadWeekSchedule();
  setReportRange('week');
}

function onDayPickerChange(selectedVal) {
  if (!selectedVal) return;
  currentSelectedDayKey = selectedVal;
  renderDayView();
  const feedback = document.getElementById('day-picker-feedback');
  if (feedback) feedback.textContent = selectedVal === formatDateISO(new Date()) ? '✅ 正在顯示今天' : `📅 正在查看 ${selectedVal}`;
}

function onWeekPickerChange(selectedVal) {
  if (!selectedVal) return;
  currentSelectedDayKey = selectedVal;
  loadWeekSchedule();
  renderDayView();
}

function updateHistoryDropdown() {
  const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const historyPicker = document.getElementById('history-picker');
  if (!historyPicker) return;
  historyPicker.innerHTML = '<option value="">-- 選擇歷史週次 --</option>';

  const sundaySet = new Set();
  Object.keys(savedSchedule).forEach(dateStr => {
    const sunday = getSunday(new Date(`${dateStr}T12:00:00`));
    sundaySet.add(formatDateISO(sunday));
  });

  const sortedSundays = Array.from(sundaySet).sort().reverse();
  sortedSundays.forEach(sun => {
    const opt = document.createElement('option');
    opt.value = sun;
    opt.innerText = `週次：${sun} 起（星期日）`;
    historyPicker.appendChild(opt);
  });
}

function loadHistoryWeek(sundayStr) {
  if (!sundayStr) return;
  const wp = document.getElementById('week-picker');
  if (wp) wp.value = sundayStr;
  currentSelectedDayKey = sundayStr;
  loadWeekSchedule();
  renderDayView();
  showToast(`📜 已載入歷史週次：${sundayStr}`);
}

function formatDateISO(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const date = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${date}`;
}

function renderStoreLocationHtml(dayData) {
  if (!dayData) return '<span style="color:#bbb;font-weight:normal;">(點擊排班)</span>';
  
  const isOff = (dayData.loc && dayData.loc.trim().toUpperCase() === 'X') || dayData.isOff;
  if (isOff) return '休假 (X)';

  let baseLoc = dayData.loc || '';
  let supportList = dayData.supportLocs || [];

  let htmlParts = [];
  if (baseLoc && baseLoc.trim() !== '') {
    splitStoreLocationText(baseLoc).forEach(loc => htmlParts.push(`<span>${renderStoreNameWithBadges(loc)}</span>`));
  }

  if (supportList.length > 0) {
    supportList.forEach(sLoc => {
      if (sLoc && sLoc.trim() !== '') {
        htmlParts.push(`<span class="support-store-text">${renderStoreNameWithBadges(sLoc.trim())}</span>`);
      }
    });
  }

  return htmlParts.length > 0 ? htmlParts.join('/') : '<span style="color:#bbb;font-weight:normal;">(點擊排班)</span>';
}

function loadWeekSchedule() {
  const wp = document.getElementById('week-picker');
  if (!wp || !wp.value) return;
  const sundayStr = wp.value;

  const parts = sundayStr.split('-').map(Number);
  const sunday = new Date(parts[0], parts[1] - 1, parts[2]);

  const container = document.getElementById('week-cards-container');
  if (!container) return;
  container.innerHTML = '';

  const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');

  for (let i = 0; i < 7; i++) {
    let curDate = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + i);
    let month = curDate.getMonth() + 1;
    let date = curDate.getDate();
    let dateKey = formatDateISO(curDate);
    let dayData = savedSchedule[dateKey] || { loc: '', supportLocs: [], t1: '', isOff: false };

    let isOff = (dayData.loc && dayData.loc.trim().toUpperCase() === 'X') || dayData.isOff;
    let cardClass = 'week-card';
    
    if (dayData.loc || (dayData.supportLocs && dayData.supportLocs.length > 0)) {
      if (isOff) cardClass += ' is-off';
      else cardClass += ' has-work';
    }

    let locDisplayHtml = renderStoreLocationHtml(dayData);

    container.innerHTML += `
      <div class="${cardClass}" onclick="openModal('${dateKey}')">
        <div class="date-lbl">${month}月${date}日</div>
        <div class="loc-lbl">${locDisplayHtml}</div>
        <div class="time-lbl">${dayData.t1 || '-'}</div>
      </div>`;
  }
}

// v8.4.0：破壞性操作改用確認視窗（原為 3 秒內連按兩次），並明確列出影響範圍。
async function deleteCurrentWeekSchedule() {
  const wp = document.getElementById('week-picker');
  const sundayStr = wp ? wp.value : '';
  if (!sundayStr) { showToast('⚠️ 請先選擇要刪除的週次！'); return; }

  const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const parts = sundayStr.split('-').map(Number);
  const sunday = new Date(parts[0], parts[1] - 1, parts[2]);
  const keys = [];
  for (let i = 0; i < 7; i++) {
    const dateKey = formatDateISO(new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + i));
    if (savedSchedule[dateKey]) keys.push(dateKey);
  }
  if (!keys.length) { showToast(`${sundayStr} 當週沒有班表可刪除。`); return; }

  const ok = await showAppConfirm({
    title: '刪除這一週的班表？',
    message: `將刪除 ${sundayStr} 起當週共 ${keys.length} 天的班表，並同步到雲端。此操作無法復原。`,
    confirmText: `刪除 ${keys.length} 天班表`, danger: true, icon: '🗑️'
  });
  if (!ok) return;

  keys.forEach(key => delete savedSchedule[key]);
  appStorage.setItem('shopee_user_schedule', JSON.stringify(savedSchedule));
  showToast(`🗑️ 已刪除 ${sundayStr} 週次 (${keys.length} 天) 的班表。`);
  updateHistoryDropdown();
  loadWeekSchedule();
  renderMonthView();
  renderDayView();
  syncScheduleToDrive();
}

async function clearAllScheduleData() {
  const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const total = Object.keys(savedSchedule).length;
  if (!total) { showToast('目前沒有任何班表資料。'); return; }
  const ok = await showAppConfirm({
    title: '清空所有歷史班表？',
    message: `將刪除全部 ${total} 天的班表紀錄，並同步到雲端，其他裝置也會一併清空。此操作無法復原，建議先到「更多 → 系統設定 → 備份與資料」匯出備份。`,
    confirmText: `清空全部 ${total} 天`, danger: true, icon: '⚠️'
  });
  if (!ok) return;
  appStorage.removeItem('shopee_user_schedule');
  showToast('🗑️ 已清空所有班表歷史資料。');
  initWeekPicker();
  syncScheduleToDrive();
}

function changeDayOffset(offset) {
  const parts = currentSelectedDayKey.split('-').map(Number);
  const cur = new Date(parts[0], parts[1] - 1, parts[2] + offset);
  currentSelectedDayKey = formatDateISO(cur);
  const dayPicker = document.getElementById('day-picker');
  if (dayPicker) dayPicker.value = currentSelectedDayKey;
  renderDayView();
}

function renderDayView() {
  const dayPicker = document.getElementById('day-picker');
  if (dayPicker && dayPicker.value !== currentSelectedDayKey) dayPicker.value = currentSelectedDayKey;
  const feedback = document.getElementById('day-picker-feedback');
  if (feedback) feedback.textContent = currentSelectedDayKey === formatDateISO(new Date()) ? '✅ 正在顯示今天' : `📅 正在查看 ${currentSelectedDayKey}`;
  const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const todayData = savedSchedule[currentSelectedDayKey];

  const container = document.getElementById('day-schedule-info');
  const restoreBtn = document.getElementById('btn-load-report-data');
  if (!container) return;

  if (todayData && (todayData.loc || (todayData.supportLocs && todayData.supportLocs.length > 0))) {
    if (todayData.isOff || (todayData.loc && todayData.loc.toUpperCase() === 'X')) {
      container.innerHTML = `<p style="color: #7f8c8d; font-weight:bold; margin:0;">日期：${currentSelectedDayKey}<br>狀態：休假 (X) 🎉</p>`;
    } else {
      let locHtml = renderStoreLocationHtml(todayData);
      container.innerHTML = `
        <p style="color: #e65100; font-weight:bold; margin-top:0; margin-bottom:8px;">日期：${currentSelectedDayKey}</p>
        <p style="margin:4px 0;">📍 <b>地點/任務：</b>${locHtml}</p>
        <p style="margin:4px 0;">⏰ <b>班次時間：</b>${todayData.t1 || '無'}</p>
      `;
    }
  } else {
    container.innerHTML = `<p style="color:var(--ops-muted); margin:0;">日期：${currentSelectedDayKey}<br>尚無輸入的班表資訊。<br><span style="font-size:12px; color:#2196f3;">(點擊此處即可新增排班)</span></p>`;
  }

  const historyKey = 'shopee_report_history_' + currentSelectedDayKey;
  if (restoreBtn) {
    if (appStorage.getItem(historyKey)) {
      restoreBtn.style.display = 'block';
    } else {
      restoreBtn.style.display = 'none';
    }
  }
}

function matchStoreName(inputName) {
  const raw = String(inputName || '').trim();
  if (!raw) return '';
  const lookupName = parseScheduleStoreToken(raw).baseName;
  const normalize = value => String(value || '').replace(/\s+/g, '').replace(/-?智取店$/u, '');
  const target = normalize(lookupName);
  const exact = storesData.find(store => normalize(store.name) === target);
  if (exact) return exact.name;
  const suffixMatches = storesData.filter(store => {
    const name = normalize(store.name);
    return name.endsWith(target) || target.endsWith(name);
  });
  return suffixMatches.length === 1 ? suffixMatches[0].name : lookupName;
}

function determineShiftFromTime(timeText) {
  const text = String(timeText || '').trim();
  if (text.includes('晚')) return '晚';
  if (text.includes('早')) return '早';
  const match = text.match(/(?:^|\s)(\d{1,2})(?::|：)\d{2}/);
  if (!match) return '早';
  const startHour = parseInt(match[1], 10);
  return startHour >= 15 || startHour < 5 ? '晚' : '早';
}

function setScheduleSyncStatus(message, type = 'success') {
  const status = document.getElementById('schedule-sync-status');
  if (!status) return;
  status.style.display = 'block';
  status.style.color = type === 'success' ? '#08783e' : '#b42318';
  status.style.background = type === 'success' ? '#e8f7ee' : '#fff0ee';
  status.style.border = `1px solid ${type === 'success' ? '#91d5ad' : '#f4aaa1'}`;
  status.textContent = message;
}

// 功能：把今日主店與支援店同步成巡店草稿，保留已填資料並清除多餘舊店草稿。
function syncCurrentDayScheduleToReportDraft(options = {}) {
  const silent = options.silent === true;
  const stayOnCurrentTab = options.stayOnCurrentTab === true;
  const hadPendingBeforeDerivedSync = appStorage.getItem('shopee_cloud_pending') === 'true';
  try {
    const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
    const dayData = savedSchedule[currentSelectedDayKey];

    if (!dayData || (!dayData.loc && (!dayData.supportLocs || dayData.supportLocs.length === 0)) || dayData.isOff || (dayData.loc && dayData.loc.toUpperCase() === 'X')) {
      const message = `⚠️ ${currentSelectedDayKey} 無班表或為休假，無法同步至巡店回報！`;
      if (!silent) {
        setScheduleSyncStatus(message, 'error');
        showToast(message, 3500);
      }
      return false;
    }

    // 班表同步必須以 loc/supportLocs 為唯一來源；routeOrder 可能是舊版留下的過期排序。
    // 若此處讀 routeOrder，就會出現班表只有 2 家、回報區卻仍保留 5 家，直到拖曳才刷新。
    let allStores = getScheduleLocationsWithoutRouteOrder(dayData);

    if (allStores.length === 0) {
      const message = '⚠️ 無法解析有效的門市名稱！';
      if (!silent) {
        setScheduleSyncStatus(message, 'error');
        showToast(message, 3500);
      }
      return false;
    }

    let dateStr = getTodayString();
    const parts = currentSelectedDayKey.split('-');
    if (parts.length === 3) dateStr = `${parseInt(parts[1], 10)}/${parseInt(parts[2], 10)}`;

    const shiftVal = determineShiftFromTime(dayData.t1);
    const existingReports = getReportsForScheduleDate(currentSelectedDayKey);
    const reportsByStore = new Map(existingReports.map(report => [scheduleStoreIdentity(report._scheduleOriginal || report.shopName), report]));

    let matchedCount = 0;
    const matchedStores = [];
    allStores.forEach((token, index) => {
      const draftKey = `shopee_report_draft_${index + 1}`;
      const parsedStore = getScheduleStoreDetails(token);
      const matchedShopName = parsedStore.canonicalName;

      // v7.0.4：依固定門市身分搬移既有回報；路線換序時資料跟著門市走，不跟著位置走。
      let draftData = reportsByStore.get(scheduleStoreIdentity(token)) || {};
      draftData = JSON.parse(JSON.stringify(draftData));
      draftData.date = dateStr;
      draftData.shopName = matchedShopName;
      draftData.shift = shiftVal;
      draftData._scheduleOriginal = parsedStore.original;
      draftData._scheduleTags = parsedStore.tags;
      draftData._scheduleReminders = parsedStore.reminders;
      draftData._schedulePriority = parsedStore.priority;

      appStorage.setItem(draftKey, JSON.stringify(draftData));
      matchedStores.push(matchedShopName);
      matchedCount++;
    });

    // 動態清除超出本次實際店數的舊草稿，不保留固定空槽。
    const previousCount = getWorkingDraftCount();
    for (let index = matchedCount; index < previousCount; index++) {
      appStorage.removeItem(`shopee_report_draft_${index + 1}`);
    }
    appStorage.setItem(DRAFT_COUNT_KEY, String(matchedCount));
    saveDailyDraftSnapshot(currentSelectedDayKey, currentSelectedDayKey === formatDateISO(new Date()));

    // 回報草稿使用完整門市名稱；班表仍保留使用者輸入的短店名及原本的主店／支援店分類。
    dayData.routeOrder = allStores.slice();
    savedSchedule[currentSelectedDayKey] = dayData;
    appStorage.setItem('shopee_user_schedule', JSON.stringify(savedSchedule));
    // v8.3.4：啟動時依既有班表產生的空白回報只是衍生資料，不算使用者在本機修改。
    if (silent && !hadPendingBeforeDerivedSync) appStorage.removeItem('shopee_cloud_pending');

    currentViewingReportDateKey = currentSelectedDayKey;
    isViewingHistoricalReport = currentViewingReportDateKey !== formatDateISO(new Date());
    currentDraftKey = 'shopee_report_draft_1';
    const reportDateInput = document.getElementById('date');
    const reportDatePicker = document.getElementById('report-date-picker');
    if (reportDateInput) reportDateInput.value = reportDateDisplay(currentViewingReportDateKey);
    if (reportDatePicker) reportDatePicker.value = currentViewingReportDateKey;
    if (!stayOnCurrentTab) switchMainTab('report-tab', navButtonFor('report-tab'));
    loadData(false);
    updateDraftLabels();
    renderTodayDashboard();
    renderActiveSupportDuty();
    loadWeekSchedule();
    renderMonthView();
    renderDayView();

    // 等草稿與頁籤 DOM 都完成更新後再重繪一次，首頁不再需要靠拖曳才刷新。
    requestAnimationFrame(() => {
      updateDraftLabels();
      renderTodayDashboard();
      requestAnimationFrame(renderTodayDashboard);
    });

    const message = `✅ ${currentSelectedDayKey} 已同步 ${matchedCount} 家門市至巡店回報：${allStores.join(' → ')}`;
    if (!silent) {
      setScheduleSyncStatus(message, 'success');
      showToast(message, 4500);
      syncScheduleToDrive();
    }
    return true;
  } catch (error) {
    console.error('班表同步至巡店回報失敗：', error);
    const message = '❌ 班表同步失敗，請重新整理後再試一次！';
    if (!silent) {
      setScheduleSyncStatus(message, 'error');
      showToast(message, 4000);
    }
    return false;
  }
}

function ensureTodayDraftsFromSchedule() {
  const todayKey = formatDateISO(new Date());
  const workingDrafts = collectCurrentDrafts();
  const validTodayDrafts = workingDrafts.filter(draft => getDraftDateKey(draft, todayKey) === todayKey);
  let schedule = {};
  try { schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}'); } catch (_) {}
  const dayData = schedule[todayKey];
  const scheduledLocations = getParsedLocations(dayData);
  const scheduledIds = scheduledLocations.map(scheduleStoreIdentity);
  const draftIds = validTodayDrafts.map(draft => scheduleStoreIdentity(draft._scheduleOriginal || draft.shopName));
  // v7.0.1 修正：日期相同不代表草稿就是今日班表。必須連門市數量與身分都一致，
  // 才可沿用工作區；例如今日是興隆、興豐時，殘留的軍總草稿不能阻止自動同步。
  const draftsMatchSchedule = workingDrafts.length === validTodayDrafts.length
    && scheduledIds.length === draftIds.length
    && scheduledIds.every((identity, index) => identity === draftIds[index]);
  if (workingDrafts.length && draftsMatchSchedule) return false;

  const savedReports=getDailyReportDrafts(todayKey);
  if(savedReports.length){
    const restored=[...savedReports];
    for(const draft of buildDraftsFromScheduleDate(todayKey))if(!restored.some(item=>scheduleStoreIdentity(item.shopName)===scheduleStoreIdentity(draft.shopName)))restored.push(draft);
    if(workingDrafts.length)rescueMisplacedDrafts(workingDrafts,todayKey);
    replaceWorkingDrafts(restored);
    appStorage.setItem('shopee_active_report_date',todayKey);
    currentViewingReportDateKey=todayKey;isViewingHistoricalReport=false;currentDraftKey='shopee_report_draft_1';
    return true;
  }

  // 工作區若殘留昨日資料，先救回正確日期，再以今日班表重建。
  if (workingDrafts.length) {
    rescueMisplacedDrafts(workingDrafts, todayKey);
    replaceWorkingDrafts([]);
    appStorage.setItem(`shopee_report_daily_${todayKey}`, '[]');
  }
  if (!dayData || dayData.isOff || String(dayData.loc || '').trim().toUpperCase() === 'X' || (!dayData.loc && !(dayData.supportLocs || []).length)) return false;
  currentSelectedDayKey = todayKey;
  return syncCurrentDayScheduleToReportDraft({ silent:true, stayOnCurrentTab:true });
}

async function addCurrentStoreToScheduleSupport() {
  const shopNameInput = document.getElementById('shopName');
  if (!shopNameInput || !shopNameInput.value.trim()) {
    showToast('⚠️ 請先選擇或輸入要追加的門市名稱！');
    return;
  }

  const cleanShop = getCleanShopName();
  const todayKey = formatDateISO(new Date());
  const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');

  let dayData = savedSchedule[todayKey] || { loc: '', supportLocs: [], t1: '', isOff: false };

  if (!dayData.supportLocs) dayData.supportLocs = [];

  if (dayData.loc && dayData.loc.includes(cleanShop)) {
    showToast(`💡 「${cleanShop}」已存在於今日原排定班表中！`);
    return;
  }
  if (dayData.supportLocs.includes(cleanShop)) {
    showToast(`💡 「${cleanShop}」已追加過至今日支援班表中！`);
    return;
  }

  if (!await showAppConfirm({title:'追加今日門市',message:`「${cleanShop}」將追加至今日班表，並同步顯示在首頁與回報區。`,confirmText:'確定追加',icon:'＋'})) return;

  dayData.supportLocs.push(cleanShop);
  dayData.isOff = false;
  savedSchedule[todayKey] = dayData;

  appStorage.setItem('shopee_user_schedule', JSON.stringify(savedSchedule));
  
  loadWeekSchedule();
  renderMonthView();
  renderDayView();
  currentSelectedDayKey = todayKey;
  syncCurrentDayScheduleToReportDraft({silent:true,stayOnCurrentTab:true});
  renderTodayDashboard();
  syncScheduleToDrive();

  showToast(`+ 已成功將「${cleanShop}」追加至今日支援班表！`);
}

// v7.1.8：從動態門市卡移出今日勤務；已有內容時沿用班表的保留／永久刪除選擇。
async function removeDutyStoreByIndex(index) {
  saveDataOnly(false);
  const todayKey=formatDateISO(new Date());
  const schedule=JSON.parse(appStorage.getItem('shopee_user_schedule')||'{}');
  const dayData=schedule[todayKey];
  const locations=getParsedLocations(dayData),storeName=locations[index];
  if(!dayData||!storeName)return;
  const identity=scheduleStoreIdentity(storeName);
  const removeFromText=value=>splitStoreLocationText(value||'').filter(name=>scheduleStoreIdentity(name)!==identity);
  const mainStores=removeFromText(dayData.loc);
  const supportStores=(dayData.supportLocs||[]).flatMap(removeFromText);
  const nextDayData={...dayData,loc:mainStores.join('/'),supportLocs:supportStores,routeOrder:(dayData.routeOrder||[]).filter(name=>scheduleStoreIdentity(name)!==identity)};
  if(!mainStores.length&&!supportStores.length){nextDayData.loc='';nextDayData.isOff=false;}
  const removedReports=getReportsForScheduleDate(todayKey).filter(report=>scheduleStoreIdentity(report.shopName)===identity&&hasFilledReportData(report));
  if(removedReports.length){
    pendingScheduleRemoval={dateKey:todayKey,nextDayData,removedReports,removedNames:[getShortStoreName(storeName)]};
    const info=document.getElementById('schedule-removal-choice-info');
    if(info)info.textContent=`${getShortStoreName(storeName)} 已有回報內容。移出今日勤務後，可保留為歷史回報，或連同回報一起刪除。`;
    document.getElementById('schedule-removal-choice-modal')?.classList.add('active');
    return;
  }
  if(!await showAppConfirm({title:'移出今日勤務',message:`將「${getShortStoreName(storeName)}」從今日班表、首頁與回報區移除。`,confirmText:'確定移除',danger:true,icon:'−'}))return;
  commitScheduleDay(todayKey,nextDayData);
}

function restoreReportDataToForm() {
  const historyKey = 'shopee_report_history_' + currentSelectedDayKey;
  const rawData = appStorage.getItem(historyKey);
  if (!rawData) {
    showToast('⚠️ 找不到該日期的巡店紀錄！');
    return;
  }

  switchMainTab('report-tab', navButtonFor('report-tab'));
  appStorage.setItem(currentDraftKey, rawData);
  loadData(false);
  showToast(`📦 已成功帶入並還原 ${currentSelectedDayKey} 的巡店填表內容！`);
}

function renderMonthView() {
  const mp = document.getElementById('month-picker');
  if (!mp || !mp.value) return;
  const monthVal = mp.value;

  const [year, month] = monthVal.split('-').map(Number);
  const container = document.getElementById('calendar-days-container');
  if (!container) return;
  container.innerHTML = '';

  const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const firstDay = new Date(year, month - 1, 1);
  const lastDay = new Date(year, month, 0);

  let dayOfWeek = firstDay.getDay(); 
  let padLeft = dayOfWeek;

  const prevMonthLastDate = new Date(year, month - 1, 0).getDate();
  const prevYear = (month === 1) ? year - 1 : year;
  const prevMonth = (month === 1) ? 12 : month - 1;

  for (let i = padLeft; i > 0; i--) {
    const pDay = prevMonthLastDate - i + 1;
    const dateKey = `${prevYear}-${String(prevMonth).padStart(2, '0')}-${String(pDay).padStart(2, '0')}`;
    const dayData = savedSchedule[dateKey];

    let cellClass = 'calendar-cell other-month';
    let locTextHtml = renderStoreLocationHtml(dayData);
    if (dayData && (dayData.loc || (dayData.supportLocs && dayData.supportLocs.length > 0))) {
      if (dayData.isOff || (dayData.loc && dayData.loc.toUpperCase() === 'X')) { cellClass += ' is-off'; }
      else { cellClass += ' has-work'; }
    }
    container.innerHTML += `<div class="${cellClass}" onclick="openModal('${dateKey}')"><span class="day-num">${pDay}</span><span class="day-loc">${locTextHtml}</span></div>`;
  }

  for (let d = 1; d <= lastDay.getDate(); d++) {
    const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dayData = savedSchedule[dateKey];

    let cellClass = 'calendar-cell';
    let locTextHtml = renderStoreLocationHtml(dayData);
    if (dayData && (dayData.loc || (dayData.supportLocs && dayData.supportLocs.length > 0))) {
      if (dayData.isOff || (dayData.loc && dayData.loc.toUpperCase() === 'X')) { cellClass += ' is-off'; }
      else { cellClass += ' has-work'; }
    }
    container.innerHTML += `<div class="${cellClass}" onclick="openModal('${dateKey}')"><span class="day-num">${d}</span><span class="day-loc">${locTextHtml}</span></div>`;
  }

  const totalCells = padLeft + lastDay.getDate();
  const nextDays = (7 - (totalCells % 7)) % 7;
  const nextYear = (month === 12) ? year + 1 : year;
  const nextMonth = (month === 12) ? 1 : month + 1;

  for (let d = 1; d <= nextDays; d++) {
    const dateKey = `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dayData = savedSchedule[dateKey];

    let cellClass = 'calendar-cell other-month';
    let locTextHtml = renderStoreLocationHtml(dayData);
    if (dayData && (dayData.loc || (dayData.supportLocs && dayData.supportLocs.length > 0))) {
      if (dayData.isOff || (dayData.loc && dayData.loc.toUpperCase() === 'X')) { cellClass += ' is-off'; }
      else { cellClass += ' has-work'; }
    }
    container.innerHTML += `<div class="${cellClass}" onclick="openModal('${dateKey}')"><span class="day-num">${d}</span><span class="day-loc">${locTextHtml}</span></div>`;
  }
}

function openModal(dateKey) {
  const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const dayData = savedSchedule[dateKey] || { loc: '', supportLocs: [], t1: '' };

  const mKey = document.getElementById('modal-date-key');
  const mTitle = document.getElementById('modal-date-title');
  const mLoc = document.getElementById('modal-loc-input');
  const mSup = document.getElementById('modal-support-input');
  const mTime = document.getElementById('modal-time-input');

  if (mKey) mKey.value = dateKey;
  if (mTitle) mTitle.innerText = `📅 編輯 ${dateKey} 排班`;
  // v7.0.4：主店與支援店分欄，避免開啟後再次儲存時把支援店複製進主店欄位。
  if (mLoc) mLoc.value = dayData.loc || '';
  if (mSup) mSup.value = (dayData.supportLocs && dayData.supportLocs.length > 0) ? dayData.supportLocs.join('/') : '';
  if (mTime) mTime.value = dayData.t1 || '';

  const modalEl = document.getElementById('edit-day-modal');
  if (modalEl) modalEl.classList.add('active');
}

function closeModal() {
  const modalEl = document.getElementById('edit-day-modal');
  if (modalEl) modalEl.classList.remove('active');
}

let pendingScheduleRemoval = null;

// v7.0.4：取得指定日期的回報，門市以固定的標準化身分比對，不受簡稱或班表附註影響。
function getReportsForScheduleDate(dateKey) {
  let reports = getDailyReportDrafts(dateKey);
  if (dateKey === formatDateISO(new Date())) {
    const working = [];
    for (let index = 1; index <= getWorkingDraftCount(); index++) {
      try {
        const draft = JSON.parse(appStorage.getItem(`shopee_report_draft_${index}`) || '{}');
        if (draft?.shopName && getDraftDateKey(draft, dateKey) === dateKey) working.push(draft);
      } catch (_) {}
    }
    if (working.length) reports = working;
  }
  return reports.filter(item => item?.shopName);
}

function commitScheduleDay(dateKey, nextDayData, removedReports = [], removalMode = 'none') {
  const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  if (nextDayData) savedSchedule[dateKey] = nextDayData;
  else delete savedSchedule[dateKey];
  appStorage.setItem('shopee_user_schedule', JSON.stringify(savedSchedule));

  if (removalMode === 'keep' && removedReports.length) {
    const archiveKey = `shopee_removed_reports_${dateKey}`;
    let archived = [];
    try { archived = JSON.parse(appStorage.getItem(archiveKey) || '[]'); } catch (_) {}
    removedReports.forEach(report => {
      const identity = scheduleStoreIdentity(report.shopName);
      const index = archived.findIndex(item => scheduleStoreIdentity(item.shopName) === identity);
      if (index >= 0) archived[index] = report; else archived.push(report);
    });
    appStorage.setItem(archiveKey, JSON.stringify(archived));
  }

  // 班表是唯一勤務來源：班表提交後，由同一入口重建該日回報工作區與首頁。
  currentSelectedDayKey = dateKey;
  if (nextDayData && !nextDayData.isOff && getScheduleLocationsWithoutRouteOrder(nextDayData).length) {
    syncCurrentDayScheduleToReportDraft({silent:true,stayOnCurrentTab:true});
  } else if (dateKey === formatDateISO(new Date())) {
    replaceWorkingDrafts([]);
    appStorage.setItem(`shopee_report_daily_${dateKey}`, '[]');
  }
  markCloudPending();
  loadWeekSchedule(); renderMonthView(); renderDayView(); updateHistoryDropdown(); updateDraftLabels(); renderTodayDashboard();
  syncScheduleToDrive();
  closeModal();
  showToast(`💾 已更新 ${dateKey} 班表，首頁與回報區已同步！`, 4000);
}

async function finishScheduleRemoval(mode) {
  document.getElementById('schedule-removal-choice-modal')?.classList.remove('active');
  const pending = pendingScheduleRemoval;
  pendingScheduleRemoval = null;
  if (!pending || mode === 'cancel') return;
  if (mode === 'delete' && !await showAppConfirm({title:'永久刪除回報',message:`將永久刪除「${pending.removedNames.join('、')}」在 ${pending.dateKey} 的回報內容。此操作無法從今日勤務畫面復原。`,confirmText:'永久刪除',danger:true,icon:'⚠️'})) return;
  commitScheduleDay(pending.dateKey, pending.nextDayData, pending.removedReports, mode);
}

function saveModalDay() {
  const mKey = document.getElementById('modal-date-key');
  const mLoc = document.getElementById('modal-loc-input');
  const mSup = document.getElementById('modal-support-input');
  const mTime = document.getElementById('modal-time-input');
  
  if (!mKey) return;
  const dateKey = mKey.value;
  const locVal = mLoc ? mLoc.value.trim() : '';
  const supportVal = mSup ? mSup.value.trim() : '';
  const timeVal = mTime ? mTime.value.trim() : '';

  const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const supportArr = supportVal ? supportVal.split(/[\/\n]/).map(s => s.trim()).filter(Boolean) : [];

  const nextDayData = (locVal || supportArr.length > 0 || timeVal) ? {
      loc: locVal,
      supportLocs: supportArr,
      t1: timeVal,
      isOff: locVal.toUpperCase() === 'X',
      routeOrder: []
    } : null;
  const oldIds = new Set(getScheduleLocationsWithoutRouteOrder(savedSchedule[dateKey]).map(scheduleStoreIdentity));
  const nextIds = new Set(getScheduleLocationsWithoutRouteOrder(nextDayData).map(scheduleStoreIdentity));
  const removedIds = [...oldIds].filter(identity => !nextIds.has(identity));
  const reports = getReportsForScheduleDate(dateKey);
  const removedReports = reports.filter(report => removedIds.includes(scheduleStoreIdentity(report.shopName)) && hasFilledReportData(report));

  if (removedReports.length) {
    const removedNames = removedReports.map(report => getShortStoreName(report.shopName));
    pendingScheduleRemoval = {dateKey,nextDayData,removedReports,removedNames};
    const info = document.getElementById('schedule-removal-choice-info');
    if (info) info.textContent = `${removedNames.join('、')} 已有回報內容。從 ${dateKey} 班表移除後，可保留為歷史回報，或連同回報一起刪除。`;
    document.getElementById('schedule-removal-choice-modal')?.classList.add('active');
    return;
  }
  commitScheduleDay(dateKey, nextDayData);
}

function deleteModalDay() {
  const mKey = document.getElementById('modal-date-key');
  if (!mKey) return;
  // v7.0.4：清空整日班表也必須走與編輯相同的回報保留／刪除防護。
  ['modal-loc-input','modal-support-input','modal-time-input'].forEach(id => {
    const input = document.getElementById(id); if (input) input.value = '';
  });
  saveModalDay();
}

function getDraftName(key) {
  try {
    const data=JSON.parse(appStorage.getItem('shopee_report_'+key)||'{}');
    return getShortStoreName(data.shopName||'門市');
  } catch (_) { return '門市'; }
}

function switchDraft(newKey) {
  saveDataOnly(false);
  currentDraftKey = 'shopee_report_' + newKey;
  loadData(false);
  updateDraftLabels();
  updateReportSaveStatus();
  // v7.1.7：切換正要進行門市後，首頁動線、勤務指揮與快捷入口立即同步。
  renderTodayDashboard();
  showToast(`📂 已切換至【${getDraftName(newKey)}】`);
}

function updateDraftLabels() {
  const statusBar = document.getElementById('draft_status_bar');
  if (!statusBar) return;

  const currentKeyShort = currentDraftKey.replace('shopee_report_', '');
  const today=formatDateISO(new Date()),groups={active:[],pending:[],archived:[]},pendingEntries=[];

  getWorkingDraftKeys().forEach((key, index) => {
    const rawData = appStorage.getItem('shopee_report_' + key);
    let storeName = '未填';

    if (rawData) {
      try {
        const parsed = JSON.parse(rawData);
        if (parsed.shopName && parsed.shopName.trim() !== '') {
          storeName = parsed.shopName;
        }
      } catch (e) {}
    }

    const isCurrent = key === currentKeyShort;
    const archived=storeName!=='未填'&&isDutyStoreArchived(today,storeName);
    const activeClass = isCurrent&&!archived ? 'draft-badge active' : `draft-badge${archived?' archived':''}`;
    const statusText = getShortStoreName(storeName);
    const html=`<div class="${activeClass}" draggable="false" data-index="${index}" data-key="${key}" onclick="${archived?'':'handleDraftBadgeClick(\''+key+'\')'}"><span>${escapeStoreHTML(statusText)}${getStoreDisplayBadges(storeName)}</span>${archived?`<button class="undo-archive" onclick="event.stopPropagation();restoreArchivedStore(${index})">解除封存</button>`:`<button class="undo-archive" title="移出今日勤務" onclick="event.stopPropagation();removeDutyStoreByIndex(${index})">移除</button>`}</div>`;
    if(archived)groups.archived.push(html);else if(isCurrent)groups.active.push(html);else pendingEntries.push({index,key,html});
  });
  groups.pending=pendingEntries.map(entry=>`<div class="pending-route-item" draggable="true" data-index="${entry.index}" title="拖曳可排序；拖到正要進行可立即切換">${entry.html}</div>`);
  statusBar.innerHTML=`<div class="draft-status-section"><div class="draft-status-title"><span>▶ 正要進行</span><span>可拖入門市切換</span></div><div class="draft-status-row active-duty-drop" data-active-index="${Number(String(currentDraftKey||'').match(/(\d+)$/)?.[1])-1}">${groups.active.join('')||'<span style="font-size:11px;color:var(--ops-muted);">尚未指定</span>'}</div></div><div class="draft-status-section"><div class="draft-status-title"><span>○ 待前往</span><span>${groups.pending.length} 間・拖曳排序</span></div><div class="draft-status-row">${groups.pending.join('')||'<span style="font-size:11px;color:var(--ops-muted);">沒有待前往門市</span>'}</div></div>${groups.archived.length?`<details class="draft-status-section"><summary class="draft-status-title" style="cursor:pointer;"><span>✓ 已離店</span><span>${groups.archived.length} 間・可解除</span></summary><div class="draft-status-row">${groups.archived.join('')}</div></details>`:''}`;
  initDraftDragAndDrop();
}

let suppressDraftClickUntil = 0;

function handleDraftBadgeClick(key) {
  if (Date.now() < suppressDraftClickUntil) return;
  const index=Number(String(key).match(/(\d+)$/)?.[1])-1;
  activateDutyStoreByIndex(index);
}

// 功能：拖曳調整今日路線與草稿順序；排序不得移除任何當日門市。
function initDraftDragAndDrop() {
  const container = document.getElementById('draft_status_bar');
  if (!container) return;
  const badges = container.querySelectorAll('.pending-route-item');
  const activeDrop = container.querySelector('.active-duty-drop');

  let draggedItem = null;
  let dragSourceIndex = -1;

  const commitDrop = targetIndex => {
    if (dragSourceIndex < 0 || targetIndex < 0 || dragSourceIndex === targetIndex) return;
    const fromIndex = dragSourceIndex;
    dragSourceIndex = -1;
    moveDraftData(fromIndex, targetIndex);
  };

  // 即使放在標籤間的空隙，也會交給最近一個店名處理，不必再點其他項目才刷新。
  container.addEventListener('dragover', e => e.preventDefault());
  container.addEventListener('drop', e => {
    e.preventDefault();
    const targetBadge = e.target.closest('.pending-route-item');
    if (targetBadge) {
      commitDrop(parseInt(targetBadge.getAttribute('data-index'), 10));
      return;
    }
    const allBadges = Array.from(container.querySelectorAll('.pending-route-item'));
    if (!allBadges.length) return;
    const nearest = allBadges.reduce((best, badge) => {
      const rect = badge.getBoundingClientRect();
      const distance = Math.abs(e.clientX - (rect.left + rect.width / 2));
      return !best || distance < best.distance ? { badge, distance } : best;
    }, null);
    if (nearest) commitDrop(parseInt(nearest.badge.getAttribute('data-index'), 10));
  });

  // v7.1.7：把待前往門市拖入正要進行區，等同點擊該門市；兩店位置互換並同步整體路線。
  if (activeDrop) {
    activeDrop.addEventListener('dragenter', e => { e.preventDefault(); activeDrop.classList.add('drag-over'); });
    activeDrop.addEventListener('dragover', e => { e.preventDefault(); activeDrop.classList.add('drag-over'); });
    activeDrop.addEventListener('dragleave', e => { if (!activeDrop.contains(e.relatedTarget)) activeDrop.classList.remove('drag-over'); });
    activeDrop.addEventListener('drop', e => {
      e.preventDefault(); e.stopPropagation(); activeDrop.classList.remove('drag-over');
      const source = Number(e.dataTransfer.getData('text/plain'));
      if (Number.isInteger(source) && source >= 0) activateDutyStoreByIndex(source);
    });
  }

  badges.forEach(badge => {
    badge.addEventListener('dragstart', function(e) {
      draggedItem = this;
      dragSourceIndex = parseInt(this.getAttribute('data-index'), 10);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(dragSourceIndex));
      setTimeout(() => this.classList.add('dragging'), 0);
    });

    badge.addEventListener('dragend', function(e) {
      this.classList.remove('dragging');
      draggedItem = null;
    });

    badge.addEventListener('dragover', function(e) {
      e.preventDefault();
    });

    badge.addEventListener('drop', function(e) {
      e.preventDefault();
      e.stopPropagation();
      if (draggedItem && draggedItem !== this) commitDrop(parseInt(this.getAttribute('data-index'), 10));
    });

    let touchSrcEl = null;
    badge.addEventListener('touchstart', function(e) {
      touchSrcEl = this;
    }, {passive: true});

    badge.addEventListener('touchend', function(e) {
      const touch = e.changedTouches[0];
      const target = document.elementFromPoint(touch.clientX, touch.clientY);
      const targetBadge = target ? target.closest('.pending-route-item') : null;
      const targetActive = target ? target.closest('.active-duty-drop') : null;
      if (touchSrcEl && targetActive) {
        activateDutyStoreByIndex(parseInt(touchSrcEl.getAttribute('data-index'),10));
        return;
      }
      if (touchSrcEl && targetBadge && touchSrcEl !== targetBadge) {
        const fromIdx = parseInt(touchSrcEl.getAttribute('data-index'));
        const toIdx = parseInt(targetBadge.getAttribute('data-index'));
        moveDraftData(fromIdx, toIdx);
      }
    });
  });
}

function activateDutyStoreByIndex(index) {
  index=Number(index);
  if (!Number.isInteger(index) || index<0 || index>=getWorkingDraftCount()) return;
  const activeIndex=Number(String(currentDraftKey||'').match(/(\d+)$/)?.[1])-1;
  if (index===activeIndex) return;
  // 真正互換兩個草稿的位置：新店進入目前位置，舊店回到新店原本的待前往位置。
  saveDataOnly(false);
  const activeKey=`shopee_report_draft_${activeIndex+1}`,targetKey=`shopee_report_draft_${index+1}`;
  const activeData=appStorage.getItem(activeKey),targetData=appStorage.getItem(targetKey);
  if(targetData===null)return;
  appStorage.setItem(activeKey,targetData);
  if(activeData===null)appStorage.removeItem(targetKey);else appStorage.setItem(targetKey,activeData);
  suppressDraftClickUntil=Date.now()+450;
  if (!isViewingHistoricalReport) syncTodayRouteOrderFromDrafts();
  saveDailyDraftSnapshot(currentViewingReportDateKey,!isViewingHistoricalReport);
  loadData(false);
  updateDraftLabels();
  updateReportSaveStatus();
  renderTodayDashboard();
  showToast('🔄 已互換正要進行與待前往門市');
}

function moveDraftData(fromIdx, toIdx) {
  const count=getWorkingDraftCount();
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= count || toIdx >= count) return;
  // 拖曳前先把畫面上尚未失焦的輸入內容寫入目前草稿，避免讀到舊店名。
  saveDataOnly(false);
  const keys = getWorkingDraftKeys();
  const currentIndex = keys.findIndex(key => currentDraftKey === 'shopee_report_' + key);
  const items = keys.map((key, originalIndex) => ({
    originalIndex,
    data: appStorage.getItem('shopee_report_' + key)
  }));
  const [moved] = items.splice(fromIdx, 1);
  items.splice(toIdx, 0, moved);

  items.forEach((item, index) => {
    const targetKey = 'shopee_report_' + keys[index];
    if (item.data !== null) appStorage.setItem(targetKey, item.data);
    else appStorage.removeItem(targetKey);
  });
  const newCurrentIndex = items.findIndex(item => item.originalIndex === currentIndex);
  if (newCurrentIndex >= 0) currentDraftKey = 'shopee_report_' + keys[newCurrentIndex];

  suppressDraftClickUntil = Date.now() + 450;
  if (!isViewingHistoricalReport) syncTodayRouteOrderFromDrafts();
  saveDailyDraftSnapshot(currentViewingReportDateKey, !isViewingHistoricalReport);
  updateDraftLabels();
  loadData(false);
  renderTodayDashboard();
  showToast(`🔄 已成功調整巡店順序！`);
}

function getScheduleLocationsWithoutRouteOrder(dayData) {
  if (!dayData) return [];
  const result = [];
  if (dayData.loc && String(dayData.loc).trim().toUpperCase() !== 'X' && !dayData.isOff) {
    result.push(...splitStoreLocationText(dayData.loc));
  }
  (dayData.supportLocs || []).forEach(value => {
    result.push(...splitStoreLocationText(value));
  });
  return result;
}

function syncTodayRouteOrderFromDrafts() {
  const todayKey = formatDateISO(new Date());
  const schedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
  const dayData = schedule[todayKey];
  if (!dayData) return;

  const originalNames = getScheduleLocationsWithoutRouteOrder(dayData);
  const validIdentities = new Set(originalNames.map(scheduleStoreIdentity));
  const draftNames = getWorkingDraftKeys().map(key => {
    try { return JSON.parse(appStorage.getItem('shopee_report_' + key) || '{}').shopName || ''; }
    catch(e) { return ''; }
  }).map(name => name.trim()).filter(name => name && validIdentities.has(scheduleStoreIdentity(name)));
  const normalize = name => matchStoreName(name).replace(/-智取店$|智取店$/g, '').trim();
  const orderedDraftNames = draftNames.map(draftName => {
    // 排序時沿用班表原本的顯示文字，例如「新生南」，不強迫改成「大安新生南-智取店」。
    return originalNames.find(originalName => normalize(originalName) === normalize(draftName)) || draftName;
  });
  const ordered = [];
  [...orderedDraftNames, ...originalNames].forEach(name => {
    if (!ordered.some(existing => normalize(existing) === normalize(name))) ordered.push(name);
  });
  dayData.routeOrder = ordered;
  schedule[todayKey] = dayData;
  appStorage.setItem('shopee_user_schedule', JSON.stringify(schedule));
  loadWeekSchedule();
  renderMonthView();
  syncScheduleToDrive();
}

function openNavigation() {
  const addrEl = document.getElementById('storeAddressText');
  if (!addrEl || !addrEl.innerText.trim()) {
    showToast('⚠️ 目前尚無門市地址可供導航！');
    return;
  }
  const address = encodeURIComponent(addrEl.innerText.trim());
  const navUrl = `https://www.google.com/maps/search/?api=1&query=${address}`;
  window.open(navUrl, '_blank');
}

function getTodayString() {
  const today = new Date();
  return (today.getMonth() + 1) + '/' + today.getDate();
}

window.onload = function() {
  try {
    initProfileUI();applyBundledStoreMasterUpdate();
    const scheduleRepaired = repairScheduleStoreNamesAndDuplicates();
    const rolledOver = handleDailyRollover();
    applyTheme(appStorage.getItem('shopee_ui_theme') || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    populateShopOptions();
    loadData(false);
    updateDraftLabels();
    initWeekPicker();
    buildReportGroups();
    initLiveClock();
    populateReportStoreDatalist();
    /* v7.1.19：快速輸入屬回報頁啟動必要元件，不再等待使用者先進入更多設定。 */
    renderQuickInputButtons();
    initQuickInputDockLayout();
    
    const dateInput = document.getElementById('date');
    if (dateInput && (!dateInput.value || dateInput.value.trim() === '')) {
      dateInput.value = reportDateDisplay(currentViewingReportDateKey);
    }
    const reportDatePicker = document.getElementById('report-date-picker');
    if (reportDatePicker) reportDatePicker.value = currentViewingReportDateKey;
    
    updateStoreInfo();
    const detail = document.getElementById('storeDetailCard');
    if (detail) detail.classList.add('store-task-card');
    applyShiftLock();
    document.querySelectorAll('#report-tab input[type="text"]').forEach(input => input.setAttribute('inputmode', 'text'));
    document.getElementById('report-tab')?.addEventListener('focusin', event => {
      if (event.target.matches('input[type="text"], textarea')) lastReportTextInput = event.target;
    });
    const draftsCreated = ensureTodayDraftsFromSchedule();
    renderTodayDashboard();
    updateReportProgress();
    updateSystemStatus();
    if (rolledOver || draftsCreated || scheduleRepaired) {
      const messages = [];
      if (rolledOver) messages.push('昨日巡店資料已封存');
      if (draftsCreated) messages.push('今日班表門市已建立至回報區');
      if (scheduleRepaired) messages.push('班表簡稱與重複支援門市已修復');
      showToast(`✅ ${messages.join('；')}`, 5000);
    }
    setInterval(() => {
      renderActiveSupportDuty();
      if (!isViewingHistoricalReport && handleDailyRollover()) {
        ensureTodayDraftsFromSchedule();
        loadData(false);
        updateDraftLabels();
        renderTodayDashboard();
        showToast('🌙 日期已更新，昨日巡店資料已自動封存。', 4500);
      }
    }, 60000);
  } catch (err) {
    console.error("Window load error:", err);
  }
};

let lastReportTextInput = null;
const QUICK_INPUT_SETTINGS_KEY='shopee_quick_input_items_v1';
function getQuickInputItems(){
  try{const items=JSON.parse(appStorage.getItem(QUICK_INPUT_SETTINGS_KEY)||'null');if(Array.isArray(items)&&items.length)return items;}
  catch(_){}
  return [{label:'0',value:'0'},{label:'無',value:'無'},{label:'異常',value:'異常'},{label:'＋',value:'+'}];
}
function saveQuickInputItems(items){appStorage.setItem(QUICK_INPUT_SETTINGS_KEY,JSON.stringify(items));markCloudPending();renderQuickInputButtons();}
function renderQuickInputButtons(){
  const box=document.getElementById('quick-input-buttons');if(!box)return;
  box.innerHTML=getQuickInputItems().map(item=>`<button type="button" class="badge-btn" onclick="insertQuickValue(decodeURIComponent('${encodeURIComponent(item.value)}'))">${escapeStoreHTML(item.label)}</button>`).join(' ');
  requestAnimationFrame(syncQuickInputDockHeight);
}
/* v7.1.19：量測合併後的整個回報操作停靠區，頁尾只避讓這一個實際高度。 */
function syncQuickInputDockHeight(){
  const dock=document.querySelector('#report-tab .bottom-action-bar');
  if(!dock)return;
  const height=Math.ceil(dock.getBoundingClientRect().height||112);
  document.documentElement.style.setProperty('--report-action-dock-height',`${height}px`);
}
function initQuickInputDockLayout(){
  const dock=document.querySelector('#report-tab .bottom-action-bar');
  if(!dock)return;
  syncQuickInputDockHeight();
  if(window.ResizeObserver&&!dock._quickInputObserver){
    dock._quickInputObserver=new ResizeObserver(syncQuickInputDockHeight);
    dock._quickInputObserver.observe(dock);
  }
  if(!dock._quickInputResizeBound){
    window.addEventListener('resize',syncQuickInputDockHeight,{passive:true});
    dock._quickInputResizeBound=true;
  }
}
function renderQuickInputSettings(){
  const list=document.getElementById('quick-input-settings-list');if(!list)return;
  list.innerHTML=getQuickInputItems().map((item,index)=>`<div class="quick-setting-row"><input aria-label="快捷名稱" value="${escapeStoreHTML(item.label)}" oninput="updateQuickInputSetting(${index},'label',this.value)"><input aria-label="插入內容" value="${escapeStoreHTML(item.value)}" oninput="updateQuickInputSetting(${index},'value',this.value)"><button onclick="deleteQuickInputSetting(${index})" title="刪除">🗑️</button></div>`).join('');
}
function updateQuickInputSetting(index,field,value){const items=getQuickInputItems();if(!items[index])return;items[index][field]=value;saveQuickInputItems(items);}
function addQuickInputSetting(){const items=getQuickInputItems();items.push({label:'新增',value:''});saveQuickInputItems(items);renderQuickInputSettings();}
async function deleteQuickInputSetting(index){const items=getQuickInputItems();if(items.length<=1){showToast('⚠️ 至少保留一個快捷項目');return;}if(!(await appConfirm('刪除這個快捷項目？',{title:'快捷輸入管理',confirmText:'刪除',danger:true})))return;items.splice(index,1);saveQuickInputItems(items);renderQuickInputSettings();}
function insertQuickValue(value) {
  const input = lastReportTextInput;
  if (!input || !document.getElementById('report-tab')?.contains(input) || input.readOnly || input.disabled) {
    showToast('⚠️ 請先點選要輸入的回報欄位');
    return;
  }
  const start = Number.isFinite(input.selectionStart) ? input.selectionStart : input.value.length;
  const end = Number.isFinite(input.selectionEnd) ? input.selectionEnd : input.value.length;
  input.value = input.value.slice(0, start) + value + input.value.slice(end);
  const nextPos = start + value.length;
  input.focus();
  input.setSelectionRange?.(nextPos, nextPos);
  input.dispatchEvent(new Event('input', { bubbles:true }));
}

// v7.1.7 基本計算機：僅允許數字、括號與四則運算符號。
let calculatorExpression='';
function updateCalculatorDisplay(value){const el=document.getElementById('basic-calculator-display');if(el)el.value=value||'0';}
function calculatorInput(value){calculatorExpression+=value;updateCalculatorDisplay(calculatorExpression);}
function calculatorClear(){calculatorExpression='';updateCalculatorDisplay('0');}
function calculatorBackspace(){calculatorExpression=calculatorExpression.slice(0,-1);updateCalculatorDisplay(calculatorExpression);}
function calculatorEvaluate(){
  if(!calculatorExpression||!/^[0-9+\-*/().\s]+$/.test(calculatorExpression)){updateCalculatorDisplay('輸入錯誤');return;}
  // v7.1.19：對齊手機原生計算機的容錯。按等號時忽略尾端尚未完成的運算符與小數點，
  // 例如 3+3+8+8+15+20+ 會以 3+3+8+8+15+20 計算為 57；算式中間的錯誤仍會阻擋。
  const evaluableExpression=calculatorExpression.replace(/[+\-*/.\s]+$/,'');
  if(!evaluableExpression){calculatorExpression='';updateCalculatorDisplay('計算錯誤');return;}
  try{const result=Function(`"use strict";return (${evaluableExpression})`)();if(!Number.isFinite(result))throw new Error();calculatorExpression=String(Math.round((result+Number.EPSILON)*1e10)/1e10);updateCalculatorDisplay(calculatorExpression);}catch(_){calculatorExpression='';updateCalculatorDisplay('計算錯誤');}
}
function parseToolTime(value){const parts=String(value||'').trim().split(':').map(Number);if(parts.length<2||parts.length>3||parts.some(Number.isNaN))return null;const [h,m,s=0]=parts;if(h<0||h>23||m<0||m>59||s<0||s>59)return null;return h*3600+m*60+s;}
function calculateToolSeconds(){
  const count=Number(document.getElementById('tool-seconds-count')?.value),start=parseToolTime(document.getElementById('tool-seconds-start')?.value),end=parseToolTime(document.getElementById('tool-seconds-end')?.value),out=document.getElementById('tool-seconds-result');if(!out)return;
  if(!(count>0)||start===null||end===null){out.textContent='請輸入件數與時間';out.dataset.copy='';return;}
  let elapsed=end-start;if(elapsed<0)elapsed+=86400;const average=elapsed/count;
  out.textContent=`共 ${elapsed} 秒｜平均 ${average.toFixed(1)} 秒／件`;out.dataset.copy=out.textContent;
}
function copyToolSecondsResult(){const out=document.getElementById('tool-seconds-result');if(!out?.dataset.copy){showToast('⚠️ 請先完成計算');return;}copyText(out.dataset.copy,'秒數計算結果');}
function clearToolSeconds(){['tool-seconds-count','tool-seconds-start','tool-seconds-end'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});calculateToolSeconds();}

// v7.0.0 用途：所有頁籤共用快速上下，不再綁定回報頁位置；浮動按鈕由頁籤外層常駐呼叫。
function scrollPageTo(position) {
  const scroller = document.scrollingElement || document.documentElement;
  if (position === 'bottom') {
    scroller.scrollTo({ top:scroller.scrollHeight - scroller.clientHeight, behavior:'smooth' });
    return;
  }
  scroller.scrollTo({ top:0, behavior:'smooth' });
}
function scrollReportTo(position) { scrollPageTo(position); }

function getAllData() {
  const elements = document.querySelectorAll('#report-tab input, #report-tab select');
  const previous = readCurrentDraftObject();
  const data = {
    _confirmedSubjects: previous._confirmedSubjects || {},
    _confirmedAt: previous._confirmedAt || {}
  };
  elements.forEach(el => {
    if (el.id && el.id !== 'report-date-picker') {
      if (el.type === 'checkbox') data[el.id] = el.checked;
      else data[el.id] = el.value;
    }
  });
  return JSON.stringify(data);
}

// 功能：輸入變動時自動保存目前草稿並更新保存時間；重要節點另由檢查點保留版本。
function autoSave() {
  if (!isViewingHistoricalReport) handleDailyRollover();
  const previous = readCurrentDraftObject();
  const next = JSON.parse(getAllData());
  if (previous.shopName && next.shopName !== previous.shopName) {
    next._confirmedSubjects = {};
    next._confirmedAt = {};
  }
  next._lastAutoSavedAt = new Date().toISOString();
  appStorage.setItem(currentDraftKey, JSON.stringify(next));
  saveDailyDraftSnapshot(currentViewingReportDateKey, !isViewingHistoricalReport);
  renderTodayDashboard();
  applyShiftLock();
  updateReportSaveStatus();
}

function saveDataOnly(showAlert) {
  if (!isViewingHistoricalReport) handleDailyRollover();
  const data = JSON.parse(getAllData());
  if (showAlert && !String(data.shopName || '').trim()) {
    showToast('⚠️ 請先選擇巡店門市，才能建立安全的保存檢查點。', 3500);
    return false;
  }
  const savedAt = new Date().toISOString();
  data._lastAutoSavedAt = savedAt;
  if (showAlert) data._lastManualSavedAt = savedAt;
  const dataStr = JSON.stringify(data);
  appStorage.setItem(currentDraftKey, dataStr);
  saveDailyDraftSnapshot(currentViewingReportDateKey, !isViewingHistoricalReport);
  const checkpoint = showAlert ? saveReportCheckpoint(data, '手動保存') : null;
  updateDraftLabels();
  renderTodayDashboard();
  updateReportSaveStatus();

  if (showAlert) {
    const count = getReportCheckpoints().filter(item => item.dateKey === checkpoint.dateKey && item.storeIdentity === checkpoint.storeIdentity).length;
    showToast(`✅ 已建立保存檢查點\n${checkpoint.dateKey}・${getShortStoreName(checkpoint.storeName)}・${formatCheckpointTime(checkpoint.savedAt)}（第 ${count} 筆）`, 4200);
  }
  return true;
}

function restoreSavedDraft() {
  const checkpoints = getReportCheckpoints();
  if (!checkpoints.length) {
    showToast('⚠️ 目前沒有任何手動保存檢查點！', 3000);
    return;
  }
  openCheckpointRestoreModal();
}

let pendingCheckpointDeleteId = '';
let pendingCheckpointDeleteAllGroup = '';
let checkpointDeleteTimer = null;

function resetCheckpointDeleteConfirm() {
  pendingCheckpointDeleteId = '';
  pendingCheckpointDeleteAllGroup = '';
  if (checkpointDeleteTimer) clearTimeout(checkpointDeleteTimer);
  checkpointDeleteTimer = null;
}

function openCheckpointRestoreModal(selectedId = '') {
  const checkpoints = getReportCheckpoints();
  let modal = document.getElementById('checkpoint-restore-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'checkpoint-restore-modal';
    modal.className = 'modal-overlay';
    document.body.appendChild(modal);
  }
  const selected = checkpoints.find(item => item.id === selectedId);
  let current = {};
  try { current = JSON.parse(getAllData()); } catch (_) {}
  const currentIdentity = getStoreNameIdentity(current.shopName);
  const warning = selected && currentIdentity && currentIdentity !== selected.storeIdentity
    ? `⚠️ 目前畫面是「${getShortStoreName(current.shopName)}」，你選擇的是「${getShortStoreName(selected.storeName)}」。系統會套回到該門市自己的位置，不會覆蓋目前門市。`
    : '';
  const selectedStats = selected ? getCheckpointStats(selected.data) : null;
  modal.innerHTML = `<div class="modal-card checkpoint-modal-card">
    <div class="overview-head"><div><h3>📂 選擇要套回的巡店紀錄</h3><div style="font-size:11px;color:var(--ops-muted);margin-top:4px;">依日期、門市與保存時間辨識，不會直接套用最近一筆。</div></div><button class="overview-close" onclick="closeCheckpointRestoreModal()">×</button></div>
    ${selected ? `<div class="checkpoint-preview"><div class="checkpoint-name">準備套回：${escapeStoreHTML(selected.dateKey)}・${escapeStoreHTML(getShortStoreName(selected.storeName))}・${escapeStoreHTML(selected.shift || '未選')}班</div><div class="checkpoint-meta">保存時間：${escapeStoreHTML(formatCheckpointTime(selected.savedAt, true))}<br>保存類型：${escapeStoreHTML(selected.label || '手動保存')}｜已確認 ${selectedStats.confirmed} 項｜已填欄位 ${selectedStats.filled} 個</div>${warning ? `<div class="checkpoint-warning">${escapeStoreHTML(warning)}</div>` : ''}<button class="checkpoint-confirm" onclick="applyReportCheckpoint('${selected.id}')">確認套回這筆紀錄</button><button class="checkpoint-delete-all ${pendingCheckpointDeleteAllGroup === `${selected.dateKey}|${selected.storeIdentity}` ? 'confirming' : ''}" onclick="requestDeleteStoreCheckpoints('${selected.id}')">${pendingCheckpointDeleteAllGroup === `${selected.dateKey}|${selected.storeIdentity}` ? '⚠️ 再按一次，刪除此門市全部檢查點' : '清除此日期／門市的全部檢查點'}</button></div>` : ''}
    <div class="checkpoint-list">${checkpoints.map(item => {
      const stats = getCheckpointStats(item.data);
      return `<div class="checkpoint-item ${item.id === selectedId ? 'selected' : ''}"><div><div class="checkpoint-name">${escapeStoreHTML(item.dateKey)}・${escapeStoreHTML(getShortStoreName(item.storeName))}・${escapeStoreHTML(item.shift || '未選')}班</div><div class="checkpoint-meta">${escapeStoreHTML(formatCheckpointTime(item.savedAt, true))}｜${escapeStoreHTML(item.label || '手動保存')}｜確認 ${stats.confirmed} 項・填寫 ${stats.filled} 欄</div></div><div class="checkpoint-actions"><button class="checkpoint-select" onclick="openCheckpointRestoreModal('${item.id}')">${item.id === selectedId ? '已選擇' : '預覽'}</button><button class="checkpoint-delete ${pendingCheckpointDeleteId === item.id ? 'confirming' : ''}" onclick="requestDeleteCheckpoint('${item.id}', '${selectedId}')">${pendingCheckpointDeleteId === item.id ? '再按一次刪除' : '刪除'}</button></div></div>`;
    }).join('')}</div>
  </div>`;
  modal.classList.add('active');
}

function closeCheckpointRestoreModal() {
  resetCheckpointDeleteConfirm();
  document.getElementById('checkpoint-restore-modal')?.classList.remove('active');
}

function requestDeleteCheckpoint(checkpointId, selectedId = '') {
  const checkpoint = getReportCheckpoints().find(item => item.id === checkpointId);
  if (!checkpoint) {
    showToast('⚠️ 這筆檢查點已不存在。');
    openCheckpointRestoreModal();
    return;
  }
  if (pendingCheckpointDeleteId !== checkpointId) {
    resetCheckpointDeleteConfirm();
    pendingCheckpointDeleteId = checkpointId;
    checkpointDeleteTimer = setTimeout(() => {
      resetCheckpointDeleteConfirm();
      if (document.getElementById('checkpoint-restore-modal')?.classList.contains('active')) openCheckpointRestoreModal(selectedId);
    }, 4500);
    openCheckpointRestoreModal(selectedId);
    showToast(`⚠️ 將刪除 ${checkpoint.dateKey}・${getShortStoreName(checkpoint.storeName)}・${formatCheckpointTime(checkpoint.savedAt)}，請再按一次刪除。`, 4200);
    return;
  }
  const remaining = getReportCheckpoints().filter(item => item.id !== checkpointId);
  appStorage.setItem(REPORT_CHECKPOINTS_KEY, JSON.stringify(remaining));
  resetCheckpointDeleteConfirm();
  updateReportSaveStatus();
  if (remaining.length) openCheckpointRestoreModal(selectedId === checkpointId ? '' : selectedId);
  else closeCheckpointRestoreModal();
  showToast(`🗑️ 已刪除 ${checkpoint.dateKey}・${getShortStoreName(checkpoint.storeName)} 的單筆檢查點；目前巡店畫面未受影響。`, 3800);
}

function requestDeleteStoreCheckpoints(checkpointId) {
  const checkpoint = getReportCheckpoints().find(item => item.id === checkpointId);
  if (!checkpoint) {
    showToast('⚠️ 這組門市檢查點已不存在。');
    openCheckpointRestoreModal();
    return;
  }
  const group = `${checkpoint.dateKey}|${checkpoint.storeIdentity}`;
  const count = getReportCheckpoints().filter(item => `${item.dateKey}|${item.storeIdentity}` === group).length;
  if (pendingCheckpointDeleteAllGroup !== group) {
    resetCheckpointDeleteConfirm();
    pendingCheckpointDeleteAllGroup = group;
    checkpointDeleteTimer = setTimeout(() => {
      resetCheckpointDeleteConfirm();
      if (document.getElementById('checkpoint-restore-modal')?.classList.contains('active')) openCheckpointRestoreModal(checkpointId);
    }, 5000);
    openCheckpointRestoreModal(checkpointId);
    showToast(`⚠️ 將刪除 ${checkpoint.dateKey}・${getShortStoreName(checkpoint.storeName)} 的全部 ${count} 筆檢查點，請再按一次確認。`, 4700);
    return;
  }
  const remaining = getReportCheckpoints().filter(item => `${item.dateKey}|${item.storeIdentity}` !== group);
  appStorage.setItem(REPORT_CHECKPOINTS_KEY, JSON.stringify(remaining));
  resetCheckpointDeleteConfirm();
  updateReportSaveStatus();
  if (remaining.length) openCheckpointRestoreModal();
  else closeCheckpointRestoreModal();
  showToast(`🗑️ 已刪除 ${checkpoint.dateKey}・${getShortStoreName(checkpoint.storeName)} 的 ${count} 筆檢查點；目前巡店畫面未受影響。`, 4200);
}

function findDraftSlotForCheckpoint(checkpoint) {
  let firstEmpty = '';
  const count=getWorkingDraftCount();
  for (let index = 1; index <= count; index++) {
    const key = `shopee_report_draft_${index}`;
    const raw = appStorage.getItem(key);
    if (!raw && !firstEmpty) firstEmpty = key;
    try {
      const data = JSON.parse(raw || '{}');
      if (getStoreNameIdentity(data.shopName) === checkpoint.storeIdentity) return key;
    } catch (_) {}
  }
  if(firstEmpty)return firstEmpty;
  appStorage.setItem(DRAFT_COUNT_KEY,String(count+1));
  return `shopee_report_draft_${count+1}`;
}

function applyReportCheckpoint(checkpointId) {
  const checkpoint = getReportCheckpoints().find(item => item.id === checkpointId);
  if (!checkpoint) {
    showToast('⚠️ 找不到這筆保存檢查點，可能已被清除。', 3200);
    closeCheckpointRestoreModal();
    return;
  }

  let current = {};
  try { current = JSON.parse(getAllData()); } catch (_) {}
  if (String(current.shopName || '').trim() && hasFilledReportData(current)) {
    saveReportCheckpoint(current, '套回前自動備份');
  }

  if (checkpoint.dateKey !== currentViewingReportDateKey) {
    loadReportDate(checkpoint.dateKey, { silent:true });
  }
  const targetKey = findDraftSlotForCheckpoint(checkpoint);
  if (!targetKey) {
    showToast('⚠️ 當日五個巡店位置都已有其他門市，為避免覆蓋已停止套回。', 4200);
    return;
  }

  const restored = JSON.parse(JSON.stringify(checkpoint.data));
  restored._lastAutoSavedAt = new Date().toISOString();
  appStorage.setItem(targetKey, JSON.stringify(restored));
  currentDraftKey = targetKey;
  saveDailyDraftSnapshot(checkpoint.dateKey, checkpoint.dateKey === formatDateISO(new Date()));
  loadData(false);
  updateDraftLabels();
  updateReportSaveStatus();
  renderTodayDashboard();
  closeCheckpointRestoreModal();
  showToast(`📂 已套回 ${checkpoint.dateKey}・${getShortStoreName(checkpoint.storeName)}・${formatCheckpointTime(checkpoint.savedAt)} 的紀錄`, 4500);
}

function saveDataAndSyncToSchedule(showAlert) {
  if (!isViewingHistoricalReport) handleDailyRollover();
  const dataStr = getAllData();
  appStorage.setItem(currentDraftKey, dataStr);
  saveDailyDraftSnapshot(currentViewingReportDateKey, !isViewingHistoricalReport);
  updateDraftLabels();
  renderTodayDashboard();

  try {
    const parsed = JSON.parse(dataStr);
    if (!isViewingHistoricalReport && parsed.shopName && parsed.shopName.trim() !== '') {
      const todayKey = formatDateISO(new Date());
      const savedSchedule = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
      
      const shiftStr = parsed.shift ? `${parsed.shift}班` : '';
      let dayData = savedSchedule[todayKey] || { loc: '', supportLocs: [], t1: '', isOff: false };

      // v7.0.4：回報區新增門市的本質是「追加今日班表」，不可覆蓋既有主店或其他支援店。
      // 若資料來自 Excel 班表，保留店長原始附註文字，不把「公館(含NDD打包)」改寫掉。
      const reportStore = parsed._scheduleOriginal || parsed.shopName;
      const scheduledStores = getScheduleLocationsWithoutRouteOrder(dayData);
      if (!scheduledStores.some(name => scheduleStoreIdentity(name) === scheduleStoreIdentity(reportStore))) {
        if (!dayData.loc || String(dayData.loc).toUpperCase() === 'X') dayData.loc = reportStore;
        else {
          dayData.supportLocs = Array.isArray(dayData.supportLocs) ? dayData.supportLocs : [];
          dayData.supportLocs.push(reportStore);
        }
      }
      if (!dayData.t1 && shiftStr) dayData.t1 = shiftStr;
      dayData.isOff = false;

      savedSchedule[todayKey] = dayData;
      appStorage.setItem('shopee_user_schedule', JSON.stringify(savedSchedule));
      appStorage.setItem('shopee_report_history_' + todayKey, dataStr);

      loadWeekSchedule();
      renderMonthView();
      renderDayView();
      renderTodayDashboard();
    }
  } catch (e) {}

  syncScheduleToDrive();

  if (showAlert) {
    showToast(isViewingHistoricalReport ? '💾 歷史日期巡店資料已保存；未改動今日班表。' : `🔄 已成功儲存巡店資料，並同步寫入班表與雲端！`);
  }
}

function resetFormFields() {
  const elements = document.querySelectorAll('#report-tab input, #report-tab select');
  elements.forEach(el => {
    if (el.id) {
      if (el.id === 'report-date-picker') return;
      if (el.type === 'checkbox') el.checked = false;
      else if (el.tagName === 'SELECT') el.selectedIndex = 0;
      else if (el.id === 'c3_overdue' || el.id === 'c3_scs' || el.id === 'c3_fbs' || 
               el.id === 'c4_boxes' || el.id === 'c4_stay' || el.id === 'c4_ndd' || el.id === 'c4_whndd' || el.id === 'c4_as' || el.id === 'c4_not_left' ||
               el.id === 'c6_wrong' || el.id === 'c6_damaged' || el.id === 'c6_wet' || el.id === 'c6_soc' || el.id === 'c6_ndd' || el.id === 'c6_scs' || el.id === 'c6_fbs' ||
               el.id === 'c8_reverse' || el.id === 'c8_wrong' || el.id === 'c8_abnormal' || el.id === 'c8_wh_empty' || el.id === 'c8_orange_empty' || el.id === 'c8_empty_as' ||
               el.id === 'c9_pack' || el.id === 'c9_last_night' || el.id === 'c9_total' ||
               el.id === 'c10_success' || el.id === 'c10_stay' || el.id === 'c11_pack' || el.id === 'c12_bags' || el.id === 'c14_sys' || el.id === 'c14_real') {
        el.value = '0';
      } else {
        el.value = '';
      }
    }
  });
  
  const omitZero = document.getElementById('c6_omit_zero');
  if (omitZero) omitZero.checked = true;
  const dateEl = document.getElementById('date');
  if (dateEl) dateEl.value = reportDateDisplay(currentViewingReportDateKey);
  
  toggleBatchMode();
  calcAvgTime();
  calcC9Total();
  toggleLockInput();
  updateStoreInfo();
  applyShiftLock();
}

function loadData(showAlert) {
  const saved = appStorage.getItem(currentDraftKey); 
  resetFormFields();

  if (saved) {
    try {
      const data = normalizeDraftStoreMetadata(JSON.parse(saved));
      appStorage.setItem(currentDraftKey, JSON.stringify(data));
      for (let id in data) {
        const el = document.getElementById(id);
        if (el) {
          if (el.type === 'checkbox') el.checked = data[id];
          else el.value = data[id];
        }
      }
      const unlockOverrideEl = document.getElementById('unlockOverride');
      if (unlockOverrideEl) unlockOverrideEl.checked = Boolean(data._supportDutyId && data._supportUnlockAll);
    } catch (e) {}

    toggleBatchMode();
    calcAvgTime();
    calcC9Total();
    toggleLockInput();
    updateStoreInfo();
    applyShiftLock();
    if (showAlert) showToast(`📂 已載入【${getDraftName(currentDraftKey.replace('shopee_report_', ''))}】巡店資料`);
  } else {
    if (showAlert) showToast('此巡店位置尚無儲存紀錄！');
  }
  renderPaperQrTools();
  // RC18：loadData 會在照片索引載入之後才把門市／班別寫回表單。
  // 寫入完成後需再依正確的「日期｜門市」群組重繪，避免進入草稿仍顯示 0 張。
  // 首次啟動時 loadData 早於照片模組常數初始化；延後至整段腳本完成，
  // 避免觸發 temporal dead zone 而讓後續按鈕事件全部失效。
  setTimeout(() => {
    if (!window.V82_PHOTO_MODULE_READY) return;
    renderV82ReportPhotos?.();
    renderV82OptionalDuties?.();
  }, 0);
  updateSubjectConfirmationUI();
  updateReportProgress();
  updateReportSaveStatus();
}

// v7.0.3 功能：清空目前門市的回報內容，但保留門市、日期、班別與班表來源資訊。
// 資料來源：currentDraftKey 的巡店草稿；只重建該草稿的回報欄位，不刪門市主檔、班表或勤務狀態。
// 安全邊界：執行前使用具名確認；取消時不重設畫面、不寫入儲存；確認後才清除數值與科目確認狀態。
async function clearFormOnly() {
  const previous = readCurrentDraftObject();
  const currentShop = String(document.getElementById('shopName')?.value || previous.shopName || '').trim();
  const displayName = getShortStoreName(matchStoreName(currentShop) || currentShop) || '目前門市';
  const confirmed = await showAppConfirm({
    title: '清空回報內容',
    message: `即將清空「${displayName}」已填寫的數值、勾選、備註及科目確認狀態。\n門市、今日班表與勤務狀態會保留。`,
    confirmText: '確定清空', danger: true, icon: '⚠️'
  });
  if (!confirmed) {
    showToast(`已取消清空「${displayName}」，資料未變更`);
    return;
  }

  const preserved = {
    shopName: currentShop,
    date: document.getElementById('date')?.value || previous.date || reportDateDisplay(currentViewingReportDateKey),
    shift: document.getElementById('shift')?.value || previous.shift || '早',
    _scheduleOriginal: previous._scheduleOriginal,
    _scheduleTags: previous._scheduleTags,
    _scheduleReminders: previous._scheduleReminders,
    _schedulePriority: previous._schedulePriority
  };

  resetFormFields();
  const shopEl = document.getElementById('shopName');
  const dateEl = document.getElementById('date');
  const shiftEl = document.getElementById('shift');
  if (shopEl) shopEl.value = preserved.shopName;
  if (dateEl) dateEl.value = preserved.date;
  if (shiftEl) shiftEl.value = preserved.shift;

  const cleared = JSON.parse(getAllData());
  Object.entries(preserved).forEach(([key, value]) => {
    if (value !== undefined) cleared[key] = value;
  });
  cleared._confirmedSubjects = {};
  cleared._confirmedAt = {};
  cleared._lastAutoSavedAt = new Date().toISOString();
  appStorage.setItem(currentDraftKey, JSON.stringify(cleared));
  saveDailyDraftSnapshot(currentViewingReportDateKey, !isViewingHistoricalReport);

  updateStoreInfo();
  applyShiftLock();
  updateDraftLabels();
  updateSubjectConfirmationUI();
  updateReportProgress();
  updateReportSaveStatus();
  renderTodayDashboard();
  showToast(`🧹 已清空「${displayName}」的回報內容；門市與班表已保留`);
}

async function clearData() {
  const currentShop = String(document.getElementById('shopName')?.value || readCurrentDraftObject().shopName || '').trim();
  const displayName = getShortStoreName(matchStoreName(currentShop) || currentShop) || '目前門市';
  const confirmed = await showAppConfirm({
    title: '刪除此店回報',
    message: `即將刪除「${displayName}」目前這一筆巡店回報。\n若它是今日班表門市，班表與門市本身仍會保留。`,
    confirmText: '確定刪除', danger: true, icon: '⚠️'
  });
  if (!confirmed) return showToast(`已取消刪除「${displayName}」，資料未變更`);
  appStorage.removeItem(currentDraftKey);
  saveDailyDraftSnapshot(currentViewingReportDateKey, !isViewingHistoricalReport);
  showToast(`🗑️ 已刪除「${displayName}」巡店回報；門市與班表已保留`);
  setTimeout(() => { resetFormFields(); updateDraftLabels(); updateSubjectConfirmationUI(); updateReportProgress(); renderTodayDashboard(); }, 400);
}

function toggleBatchMode() {
  const isMulti = document.getElementById('c5_multi_mode')?.checked;
  const sBox = document.getElementById('c5_single_box');
  const mBox = document.getElementById('c5_multi_box');
  if (sBox) sBox.style.display = isMulti ? 'none' : 'block';
  if (mBox) mBox.style.display = isMulti ? 'block' : 'none';
  calcAvgTime();
}

function applyShiftLock() {
  const shiftEl = document.getElementById('shift');
  if (!shiftEl) return;
  const currentShift = shiftEl.value;
  const override = document.getElementById('unlockOverride') ? document.getElementById('unlockOverride').checked : false;
  
  const cards = document.querySelectorAll('#report-tab .card[data-shift]');
  cards.forEach(card => {
    const cardShift = card.getAttribute('data-shift');
    const isMatched = (cardShift === '雙' || cardShift === currentShift || override);
    
    if (isMatched) card.classList.remove('disabled-card');
    else card.classList.add('disabled-card');
    
    const inputs = card.querySelectorAll('input, select');
    inputs.forEach(input => {
      if (input.id !== 'c5_avg' && input.id !== 'c9_total') {
        input.disabled = !isMatched;
      }
    });

    const btn = card.querySelector('.copy-btn');
    if (btn) btn.disabled = !isMatched;
    const confirmBtn = card.querySelector('.subject-confirm-btn');
    if (confirmBtn) confirmBtn.disabled = !isMatched;
  });
  updateSubjectConfirmationUI();
  updateReportProgress();
}

function populateShopOptions() {
  const datalist = document.getElementById('shopList');
  if (!datalist) return;
  datalist.innerHTML = '';
  storesData.filter(store => store.status !== 'closed').forEach(store => {
    const opt = document.createElement('option');
    opt.value = store.name;
    datalist.appendChild(opt);
  });
}

function getCleanShopName() {
  const shopEl = document.getElementById('shopName');
  if (!shopEl) return '';
  const rawName = matchStoreName(shopEl.value.trim());
  return rawName.replace(/-智取店$/, '').replace(/智取店$/, '');
}

function updateStoreInfo() {
  const shopEl = document.getElementById('shopName');
  if (!shopEl) return;
  const selectedName = shopEl.value.trim();
  const matchedName = matchStoreName(selectedName);
  const store = storesData.find(s => s.name === matchedName || s.name.replace(/-智取店$/, '') === matchedName);
  const detailCard = document.getElementById('storeDetailCard');
  if (!detailCard) return;
  
  if (store) {
    document.getElementById('storeAddressText').innerText = store.address;
    const tagListDiv = document.getElementById('storeTagList');
    tagListDiv.innerHTML = '';
    let draftData = {};
    try { draftData = JSON.parse(appStorage.getItem(currentDraftKey) || '{}'); } catch (_) {}
    const mergedTags = [...new Set([...(store.tags || []), ...(draftData._scheduleTags || [])])];
    if (mergedTags.length > 0) {
      mergedTags.forEach(t => {
        const span = document.createElement('span');
        span.className = (t.includes('重點店') || t.includes('有人店')) ? 'tag tag-key' : 'tag';
        span.innerText = t;
        tagListDiv.appendChild(span);
      });
    } else {
      tagListDiv.innerHTML = '<span style="font-size:12px; color:var(--ops-muted);">無特殊打包標籤</span>';
    }

    const reminderBox = document.getElementById('scheduleReminderBox');
    const reminders = Array.isArray(draftData._scheduleReminders) ? draftData._scheduleReminders.filter(Boolean) : [];
    if (reminderBox) {
      if (reminders.length) {
        reminderBox.style.display = 'block';
        reminderBox.innerText = `📌 班表提醒：${reminders.join('、')}${draftData._schedulePriority ? '（優先注意）' : ''}`;
      } else {
        reminderBox.style.display = 'none';
      }
    }

    const notesBox = document.getElementById('storeNotesBox');
    const notes=[...new Set([store.notes,store.sourceNotes].filter(Boolean))];
    if(store.hdShelf)notes.push('SCS HD上架櫃位：'+store.hdShelf);
    if(store.recycleLocation)notes.push('垃圾回收：'+store.recycleLocation);
    if(store.hasChecklist)notes.push('檢核表：有');
    if(store.providesWater)notes.push('飲用水：有');
    if(store.coolingHours)notes.push('冷氣延長：'+store.coolingHours);
    notesBox.style.display=notes.length?'block':'none';notesBox.innerText=notes.join('\n');
    detailCard.style.display = 'block';
  } else {
    detailCard.style.display = 'none';
  }
  updateSubjectConfirmationUI();
  updateReportProgress();
}

function copyAddress() {
  const addr = document.getElementById('storeAddressText').innerText;
  if (addr) {
    navigator.clipboard.writeText(addr).then(() => {
      showToast('📍 已複製門市地址！');
    });
  }
}

function toggleLockInput() {
  const lockTypeEl = document.getElementById('c8_lock_type');
  const lockBox = document.getElementById('lock_count_box');
  if (!lockTypeEl || !lockBox) return;
  const type = lockTypeEl.value;
  lockBox.style.display = (type === 'has') ? 'block' : 'none';
}

function calcC9Total() {
  const p = parseFloat(document.getElementById('c9_pack')?.value) || 0;
  const l = parseFloat(document.getElementById('c9_last_night')?.value) || 0;
  const totalEl = document.getElementById('c9_total');
  if (totalEl) totalEl.value = p + l;
}

function calcAvgTime() {
  const isMulti = document.getElementById('c5_multi_mode')?.checked;
  let totalCount = 0;
  let totalDiffSec = 0;

  if (!isMulti) {
    const count = parseFloat(document.getElementById('c5_count')?.value) || 0;
    const start = document.getElementById('c5_startTime')?.value.trim();
    const end = document.getElementById('c5_endTime')?.value.trim();
    
    if (count > 0 && start && end) {
      const diff = getTimeDiff(start, end);
      if (diff > 0) { totalCount = count; totalDiffSec = diff; }
    }
  } else {
    for (let i = 1; i <= 3; i++) {
      const c = parseFloat(document.getElementById(`c5_b${i}_count`)?.value) || 0;
      const s = document.getElementById(`c5_b${i}_start`)?.value.trim();
      const e = document.getElementById(`c5_b${i}_end`)?.value.trim();
      if (c > 0 && s && e) {
        const diff = getTimeDiff(s, e);
        if (diff > 0) { totalCount += c; totalDiffSec += diff; }
      }
    }
  }

  const avgEl = document.getElementById('c5_avg');
  if (avgEl) {
    if (totalCount > 0 && totalDiffSec > 0) {
      avgEl.value = (totalDiffSec / totalCount).toFixed(1);
    } else {
      avgEl.value = "";
    }
  }
}

function getTimeDiff(startStr, endStr) {
  const sSec = parseStrToSeconds(startStr);
  const eSec = parseStrToSeconds(endStr);
  if (sSec === null || eSec === null) return 0;
  let diff = eSec - sSec;
  if (diff < 0) diff += 86400;
  return diff;
}

function parseStrToSeconds(tStr) {
  if (!tStr) return null;
  const p = tStr.split(':');
  if (p.length === 3) return (+p[0])*3600 + (+p[1])*60 + (+p[2]);
  if (p.length === 2) return (+p[0])*3600 + (+p[1])*60;
  return null;
}

function getHeader() {
  const d = document.getElementById('date')?.value || '';
  const s = getCleanShopName() || "未填門市";
  const sh = document.getElementById('shift')?.value || '早';
  return `${d} ${s}${sh}班`;
}

function copyText(text, label = '') {
  if (!text || text.trim() === '' || text.includes('undefined')) {
    showToast('⚠️ 複製失敗：欄位資料異常或為空！');
    return;
  }

  const displayTag = label ? label : '已複製內容';
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      showToast(`📋 已複製【${displayTag}】`);
    }).catch(err => { fallbackCopyText(text, displayTag); });
  } else {
    fallbackCopyText(text, displayTag);
  }
}

function fallbackCopyText(text, displayTag) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.top = '0'; textarea.style.left = '0'; textarea.style.position = 'fixed'; textarea.style.visibility = 'hidden';
  document.body.appendChild(textarea);
  textarea.focus(); textarea.select(); textarea.setSelectionRange(0, 99999);

  try {
    const successful = document.execCommand('copy');
    if (successful) showToast(`📋 已複製【${displayTag}】(相容模式)`);
    else showToast('❌ 複製失敗，請手動複製！');
  } catch (err) {
    showToast('❌ 複製失敗，瀏覽器不支援！');
  }
  document.body.removeChild(textarea);
}

function copyC3() {
  const txt = `⬆️${getHeader()}\n逾期:${document.getElementById('c3_overdue')?.value || 0}\nSCS:${document.getElementById('c3_scs')?.value || 0}\nFBS:${document.getElementById('c3_fbs')?.value || 0}`;
  copyText(txt, '科目3 逾期包裹');
}

function copyC4() {
  const txt = `${getHeader()}\n⭕️物流是否配送：${document.getElementById('c4_delivery')?.value || '是'}\n⭕️配送箱數：${document.getElementById('c4_boxes')?.value || 0}\n⭕️前日滯留箱數：${document.getElementById('c4_stay')?.value || 0}\n⭕️NDD配送箱數：${document.getElementById('c4_ndd')?.value || 0}\n⭕️WHNDD：${document.getElementById('c4_whndd')?.value || 0}\n⭕️管制品（需回報AS）：${document.getElementById('c4_as')?.value || 0}\n⭕️前日未離店箱數：${document.getElementById('c4_not_left')?.value || 0}`;
  copyText(txt, '科目4 配送數據');
}

function copyC5() {
  const shopName = getCleanShopName() || "未填門市";
  const shift = document.getElementById('shift')?.value || '早';
  const isMulti = document.getElementById('c5_multi_mode')?.checked;

  let countStr = "", startStr = "", endStr = "";
  if (!isMulti) {
    countStr = document.getElementById('c5_count')?.value || '';
    startStr = document.getElementById('c5_startTime')?.value || '';
    endStr = document.getElementById('c5_endTime')?.value || '';
  } else {
    const counts = [], starts = [], ends = [];
    for (let i = 1; i <= 3; i++) {
      const c = document.getElementById(`c5_b${i}_count`)?.value.trim() || '';
      const s = document.getElementById(`c5_b${i}_start`)?.value.trim() || '';
      const e = document.getElementById(`c5_b${i}_end`)?.value.trim() || '';
      if (c || s || e) { counts.push(c); starts.push(s); ends.push(e); }
    }
    countStr = counts.join('/'); startStr = starts.join('/'); endStr = ends.join('/');
  }

  const avgVal = document.getElementById('c5_avg')?.value || '';
  const nddVal = document.getElementById('c5_ndd_time')?.value || '';
  const whnddVal = document.getElementById('c5_whndd_time')?.value || '';
  const stayVal = document.getElementById('c5_stay_box')?.value || '0';
  const seatsVal = document.getElementById('c5_seats')?.value || '';
  const toInVal = document.getElementById('c5_to_in')?.value || '';
  const toOutVal = document.getElementById('c5_to_out')?.value || '';

  const txt = `${shopName} ${shift}班\n驗收完畢回報\n\n驗收包裹數量：${countStr}\n第一顆上架時間：${startStr}\n完成驗收時間：${endStr}\n平均驗收時間：${avgVal}\nNDD完成驗收時間：${nddVal}\nWH NDD完成驗收時間：${whnddVal}\n\n————————————-\n⭕️滯留：${stayVal}\n⭕️剩餘櫃位：${seatsVal}\n‼️產生滯留且有剩餘櫃位時，需通報值班幹部以利立刻進行人員調度\n————————————-\n到店TO單：${toInVal}\n離店TO單：${toOutOutStr(toOutVal)}`;
  copyText(txt, '科目5 驗收回報');
}

function toOutOutStr(val) { return val ? val : ""; }

function copyC6() {
  const ids = ['c6_wrong','c6_damaged','c6_wet','c6_soc','c6_ndd','c6_scs','c6_fbs','c6_omit_zero'];
  const data = Object.fromEntries(ids.map(id => { const el=document.getElementById(id); return [id,el?.type==='checkbox'?el.checked:el?.value]; }));
  const txt = `⬆️${getHeader()}\n${buildC6Lines(data)}`;
  copyText(txt, '科目6 異常包裹');
}

function buildC6Lines(data = {}) {
  const omitZero = data.c6_omit_zero === true || data.c6_omit_zero === 'true';
  const rows = [
    ['單顆錯店：',data.c6_wrong],
    ['單顆錯店：隔日 ',data.c6_ndd],
    ['SCS特選異常：',data.c6_scs],
    ['FBS環保無包裝異常：',data.c6_fbs],
    ['破損：',data.c6_damaged],
    ['濕損：',data.c6_wet],
    ['打X往SOC：',data.c6_soc]
  ].map(([label,value]) => [label, value === undefined || value === null || String(value).trim()==='' ? '0' : String(value).trim()]);
  const selected = omitZero ? rows.filter(([,value]) => !['0','無'].includes(value)) : rows;
  return (selected.length ? selected : rows.slice(4)).map(([label,value]) => `${label}${value}`).join('\n');
}

function formatShipText(northId, southId) {
  const north = document.getElementById(northId)?.value.trim() || '';
  const south = document.getElementById(southId)?.value.trim() || '';
  let result = "";
  if (north && north !== "0" && north !== "無") result += `${north}北`;
  if (south && south !== "0" && south !== "無") result += `${south}南`;
  return result || "無";
}

function copyC8() {
  const lockType = document.getElementById('c8_lock_type')?.value || 'has';
  const lockCount = document.getElementById('c8_lock_count')?.value || '4';
  const lockStr = (lockType === 'has') ? `‼️寄件櫃共${lockCount}個鑰匙孔已確認上鎖` : `‼️無寄件櫃`;

  const normalShip = formatShipText('c8_normal_north', 'c8_normal_south');
  const nddShip = formatShipText('c8_ndd_north', 'c8_ndd_south');
  const fbsShip = formatShipText('c8_fbs_north', 'c8_fbs_south');

  const txt = `⬆️${getHeader()}\n⭕️NDD警示條消除${document.getElementById('c8_ndd_alert')?.value || '✅'}\n⭕️FBS警示條消除${document.getElementById('c8_fbs_alert')?.value || '✅'}\n⭕️正物流寄件離店：${normalShip}\n⭕️NDD寄件離店：${nddShip}\n⭕️FBS寄件離店：${fbsShip}\n⭕️逆物流離店：${document.getElementById('c8_reverse')?.value || 0}\n⭕️單顆錯店：${document.getElementById('c8_wrong')?.value || 0}\n⭕️異常包裹：${document.getElementById('c8_abnormal')?.value || 0}\n${lockStr}\n⭕️WH空箱在店數：${document.getElementById('c8_wh_empty')?.value || 0}\n⭕️橘箱空箱在店數：${document.getElementById('c8_orange_empty')?.value || 0}\n⭕️空箱收/補：${document.getElementById('c8_empty_as')?.value || 0}（AS回報）`;
  copyText(txt, '科目8 離店盤點');
}

function copyC9() {
  const txt = `⬆️${getHeader()}\n⭕️SCS HD打包：${document.getElementById('c9_pack')?.value || 0}\n⭕️昨晚打包：${document.getElementById('c9_last_night')?.value || 0}\n⭕️合計：${document.getElementById('c9_total')?.value || 0}`;
  copyText(txt, '科目9 早班打包HD');
}

function copyC10() {
  const txt = `⬆️${getHeader()}\n⭕️SCS HD成功上架：${document.getElementById('c10_success')?.value || 0}\n⭕️SCS HD滯留：${document.getElementById('c10_stay')?.value || 0}`;
  copyText(txt, '科目10 早班上架HD');
}

function copyC11() {
  const txt = `${getHeader()}\n⭕️SCS HD 打包：${document.getElementById('c11_pack')?.value || 0}`;
  copyText(txt, '科目11 晚班打包HD');
}

function copyC12() {
  const txt = `⬆️${getHeader()}\n中正速配倉進貨${document.getElementById('c12_bags')?.value || 0}袋已上架`;
  copyText(txt, '科目12 速配倉進貨');
}

function copyC14() {
  const txt = `⬆️${getHeader()}\n⭕️系統需上架數：${document.getElementById('c14_sys')?.value || 0}\n⭕️實際上架包裹數 ：${document.getElementById('c14_real')?.value || 0}\n⭕️不需上架包裹數：${document.getElementById('c14_no_need')?.value || 0}`;
  copyText(txt, '科目14 晚班HD上架');
}

function copyC15() {
  const inVal = document.getElementById('c15_in')?.value || '無';
  const repairVal = document.getElementById('c15_repair')?.value || '無';
  const txt = `⬆️${getHeader()}\n⭕️入庫：${inVal}\n⭕️維修：${repairVal}`;
  copyText(txt, '科目15 AMS維修');
}

function reportValue(data, key, fallback = '') {
  const value = data?.[key];
  return value === undefined || value === null || String(value).trim() === '' ? fallback : String(value).trim();
}

function formatShipTextFromData(data, northKey, southKey) {
  const north = reportValue(data, northKey, '');
  const south = reportValue(data, southKey, '');
  let result = '';
  if (north && north !== '0' && north !== '無') result += `${north}北`;
  if (south && south !== '0' && south !== '無') result += `${south}南`;
  return result || '無';
}

function compactSlashValues(values) {
  return values.map(value => String(value || '').trim()).filter(Boolean).join('/');
}

// 功能：依回報欄位組成標準支援報表，供一鍵複製至工作群組。
function buildFormalSupportReport() {
  const data = JSON.parse(getAllData());
  const date = reportValue(data, 'date', getTodayString());
  const fullShop = reportValue(data, 'shopName', document.getElementById('shopName')?.value || '未填門市').replace(/-?智取店$/u, '');
  const shift = reportValue(data, 'shift', '早');
  const applicable = getApplicableSubjects(fullShop, shift, data);
  const blocks = [];

  const add = (subjectId, text) => { if (applicable.includes(subjectId)) blocks.push(text); };

  add('c3', `逾期：${reportValue(data,'c3_overdue','0')}\nSCS：${reportValue(data,'c3_scs','0')}\nFBS：${reportValue(data,'c3_fbs','0')}`);

  add('c4', `⭕️物流是否配送：${reportValue(data,'c4_delivery','是')}\n⭕️配送箱數：${reportValue(data,'c4_boxes','0')}\n⭕️前日滯留箱數：${reportValue(data,'c4_stay','0')}\n⭕️NDD配送箱數：${reportValue(data,'c4_ndd','0')}\n⭕️WHNDD：${reportValue(data,'c4_whndd','0')}\n⭕️管制品（需回報AS）：${reportValue(data,'c4_as','0')}\n⭕️前日未離店箱數：${reportValue(data,'c4_not_left','0')}`);

  let countText, startText, endText;
  if (isC5MultiMode(data)) {
    countText = compactSlashValues([data.c5_b1_count,data.c5_b2_count,data.c5_b3_count]);
    startText = compactSlashValues([data.c5_b1_start,data.c5_b2_start,data.c5_b3_start]);
    endText = compactSlashValues([data.c5_b1_end,data.c5_b2_end,data.c5_b3_end]);
  } else {
    countText = reportValue(data,'c5_count','');
    startText = reportValue(data,'c5_startTime','');
    endText = reportValue(data,'c5_endTime','');
  }
  add('c5', `驗收完畢回報\n\n驗收包裹數量：${countText}\n第一顆上架時間：${startText}\n完成驗收時間：${endText}\n平均驗收時間：${reportValue(data,'c5_avg','')}\nNDD完成驗收時間：${reportValue(data,'c5_ndd_time','')}\nWH NDD完成驗收時間：${reportValue(data,'c5_whndd_time','')}\n\n————————————-\n⭕️滯留：${reportValue(data,'c5_stay_box','0')}\n⭕️剩餘櫃位：${reportValue(data,'c5_seats','')}\n‼️產生滯留且有剩餘櫃位時，需通報值班幹部以利立刻進行人員調度\n————————————-\n到店TO單：${reportValue(data,'c5_to_in','')}\n離店TO單：${reportValue(data,'c5_to_out','')}`);

  add('c6', buildC6Lines(data));

  const lockText = reportValue(data,'c8_lock_type','has') === 'has'
    ? `‼️寄件櫃共${reportValue(data,'c8_lock_count','4')}個鑰匙孔已確認上鎖`
    : '‼️無寄件櫃';
  add('c8', `⭕️NDD警示條消除${reportValue(data,'c8_ndd_alert','✅')}\n⭕️FBS警示條消除${reportValue(data,'c8_fbs_alert','✅')}\n⭕️正物流寄件離店：${formatShipTextFromData(data,'c8_normal_north','c8_normal_south')}\n⭕️NDD寄件離店：${formatShipTextFromData(data,'c8_ndd_north','c8_ndd_south')}\n⭕️FBS寄件離店：${formatShipTextFromData(data,'c8_fbs_north','c8_fbs_south')}\n⭕️逆物流離店：${reportValue(data,'c8_reverse','0')}\n⭕️單顆錯店：${reportValue(data,'c8_wrong','0')}\n⭕️異常包裹：${reportValue(data,'c8_abnormal','0')}\n${lockText}\n⭕️WH空箱在店數：${reportValue(data,'c8_wh_empty','0')}\n⭕️橘箱空箱在店數：${reportValue(data,'c8_orange_empty','0')}\n⭕️空箱收/補：${reportValue(data,'c8_empty_as','0')}（AS回報）`);

  add('c9', `⭕️SCS HD打包：${reportValue(data,'c9_pack','0')}\n⭕️昨晚打包：${reportValue(data,'c9_last_night','0')}\n⭕️合計：${reportValue(data,'c9_total','0')}`);
  add('c10', `⭕️SCS HD成功上架：${reportValue(data,'c10_success','0')}\n⭕️SCS HD滯留：${reportValue(data,'c10_stay','0')}`);
  add('c11', `⭕️SCS HD 打包：${reportValue(data,'c11_pack','0')}`);
  add('c12', `中正速配倉進貨${reportValue(data,'c12_bags','0')}袋已上架`);
  add('c14', `⭕️系統需上架數：${reportValue(data,'c14_sys','0')}\n⭕️實際上架包裹數 ：${reportValue(data,'c14_real','0')}\n⭕️不需上架包裹數：${reportValue(data,'c14_no_need','無')}`);
  add('c15', `⭕️入庫：${reportValue(data,'c15_in','無')}\n⭕️維修：${reportValue(data,'c15_repair','無')}`);

  return `${date} ${fullShop}${shift}班\n\n${blocks.join('\n\n')}`.trim();
}

function copySupportReport() {
  if (!document.getElementById('shopName')?.value.trim()) {
    showToast('⚠️ 請先選擇巡店門市');
    return;
  }
  autoSave();
  copyText(buildFormalSupportReport(), '支援群完整回報');
}

// 功能：解析 Excel 班表中的日期、時段、主店與支援店，匯入後可同步今日草稿。
function handleExcelImport(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const data = new Uint8Array(e.target.result);
      const workbook = XLSX.read(data, { type: 'array', cellDates: true });
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      const rawData = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: true });

      if (!rawData || rawData.length < 3) {
        showToast('⚠️ Excel 格式不符或無資料！');
        return;
      }

      let scheduleData = JSON.parse(appStorage.getItem('shopee_user_schedule') || '{}');
      let importedCount = 0;
      let firstImportedSunday = null;

      for (let r = 0; r < rawData.length; r += 3) {
        const dateRow = rawData[r];
        const contentRow = rawData[r + 2];
        if (!dateRow || !contentRow) continue;

        for (let col = 0; col < dateRow.length; col++) {
          let rawDateVal = dateRow[col];
          let content = contentRow[col] ? contentRow[col].toString().trim() : '';

          if (!rawDateVal) continue;
          let dateStr = parseExcelDateToISO(rawDateVal);

          if (dateStr && dateStr.match(/^\d{4}-\d{2}-\d{2}$/)) {
            if (!firstImportedSunday) {
              firstImportedSunday = formatDateISO(getSunday(new Date(`${dateStr}T12:00:00`)));
            }

            if (content.toUpperCase() === 'X' || content === '') {
              scheduleData[dateStr] = { loc: 'X', supportLocs: [], t1: '', isOff: true };
            } else {
              const lines = content.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
              const location = lines[0] || '';
              const times = lines.slice(1).join(' / ');
              scheduleData[dateStr] = { loc: location, supportLocs: [], t1: times, isOff: false };
            }
            importedCount++;
          }
        }
      }

      if (importedCount === 0) {
        showToast('⚠️ 未能成功讀取任何日期，請確認 Excel 日期格式！');
        return;
      }

      appStorage.setItem('shopee_user_schedule', JSON.stringify(scheduleData));
      syncScheduleToDrive();

      if (firstImportedSunday) {
        const wp = document.getElementById('week-picker');
        if (wp) wp.value = firstImportedSunday;
      }
      updateHistoryDropdown();
      loadWeekSchedule();
      renderMonthView();
      renderDayView();

      const todayKey = formatDateISO(new Date());
      const todaySchedule = scheduleData[todayKey];
      const msgEl = document.getElementById('import-sync-msg');
      if (msgEl) {
        if (todaySchedule && todaySchedule.loc && !todaySchedule.isOff) {
          msgEl.innerText = `已匯入 ${importedCount} 天班表！檢測到今日 (${todayKey}) 排班門市為：\n「${todaySchedule.loc}」\n\n是否立即自動精準拆分並帶入巡店回報？`;
        } else {
          msgEl.innerText = `已成功匯入 ${importedCount} 天班表！\n是否要將今日班表資料同步至巡店回報？`;
        }
      }
      openImportSyncModal();

    } catch (err) {
      console.error('Excel 解析失敗:', err);
      showToast('❌ 檔案解析失敗，請確認是否為標準 Excel 格式！');
    } finally {
      event.target.value = '';
    }
  };

  reader.readAsArrayBuffer(file);
}

function openImportSyncModal() {
  const modalEl = document.getElementById('import-sync-modal');
  if (modalEl) modalEl.classList.add('active');
}

function closeImportSyncModal(showImportedToast = true) {
  const modalEl = document.getElementById('import-sync-modal');
  if (modalEl) modalEl.classList.remove('active');
  if (showImportedToast) showToast('📊 Excel 班表已成功匯入！', 3000);
}

function confirmImportSync() {
  closeImportSyncModal(false);
  // 匯入完成視窗詢問的是「今日」，不可沿用使用者先前停留的其他日期。
  currentSelectedDayKey = formatDateISO(new Date());
  syncCurrentDayScheduleToReportDraft();
}

function parseExcelDateToISO(val) {
  if (!val) return '';
  if (val instanceof Date) {
    if (!isNaN(val.getTime())) {
      const year = val.getFullYear();
      const month = String(val.getMonth() + 1).padStart(2, '0');
      const day = String(val.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
  }
  if (typeof val === 'number') {
    const d = XLSX.SSF.parse_date_code(val);
    if (d) {
      const year = d.y;
      const month = String(d.m).padStart(2, '0');
      const day = String(d.d).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
  }
  const str = String(val).trim();
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return '';
}

// v7.0.0 用途：將瀏覽器回報的儲存位元組轉成易讀單位。
function formatBytes(bytes){
  const value=Number(bytes)||0;
  if(value<1024)return `${value} B`;
  if(value<1048576)return `${(value/1024).toFixed(1)} KB`;
  if(value<1073741824)return `${(value/1048576).toFixed(1)} MB`;
  return `${(value/1073741824).toFixed(2)} GB`;
}

function updateSystemStatus() {
  const statusEl = document.getElementById('system-status-text');
  const setStatusEl = document.getElementById('settings-system-status');

  const isOnline = navigator.onLine;
  const cloudPending = appStorage.getItem('shopee_cloud_pending') === 'true';
  const hasCloudToken = window.STORE_V8_CONNECTED === true;
  let isStorageOk = true;

  try {
    const testKey = '__storage_test__';
    appStorage.setItem(testKey, testKey);
    appStorage.removeItem(testKey);
  } catch (e) {
    isStorageOk = false;
  }

  let statusHtml = '';
  if (!isStorageOk) {
    statusHtml = '系統狀態：<span style="color:#d32f2f; font-weight:bold;">● 儲存空間已滿/受限</span>';
  } else if (window.IS_TRIAL_PROFILE) {
    statusHtml = '系統狀態：<span style="color:#6f42c1; font-weight:bold;">● 獨立試用空間・僅保存於本機</span>';
  } else if (!isOnline) {
    statusHtml = '系統狀態：<span style="color:#ff9800; font-weight:bold;">● 離線，本機資料安全</span>';
  } else if (cloudPending) {
    statusHtml = '系統狀態：<span style="color:#ff9800; font-weight:bold;">● 本機已存，待雲端同步</span>';
  } else if (hasCloudToken) {
    statusHtml = '系統狀態：<span style="color:#2ea44f; font-weight:bold;">● 本機與 Supabase 已同步</span>';
  } else {
    statusHtml = '系統狀態：<span style="color:#2e7d32; font-weight:bold;">● 瀏覽器本機保存模式</span>';
  }

  if (statusEl) statusEl.innerHTML = statusHtml;
  if (setStatusEl) setStatusEl.innerHTML = `<b>系統連線狀態：</b> ${statusHtml.replace('系統狀態：', '')}`;

  updateStorageUsage();
  if (typeof renderTodayDashboard === 'function') renderTodayDashboard();
}

window.addEventListener('online', updateSystemStatus);
window.addEventListener('offline', updateSystemStatus);

async function updateStorageUsage() {
  const usageEl = document.getElementById('storage-usage-text');
  const setStorageEl = document.getElementById('settings-storage-usage');

  let totalChar = 0;
  for (let index = 0; index < appStorage.length; index++) {
    const key = appStorage.key(index);
    const value = key ? appStorage.getItem(key) : '';
    totalChar += String(value || '').length + String(key || '').length;
  }

  // v7.0.0 用途：不再假設固定 5 MB；優先使用瀏覽器回報的實際用量與配額。
  const appBytes = totalChar * 2;
  let browserUsage = appBytes, quota = 0;
  try {
    const estimate = await navigator.storage?.estimate?.();
    browserUsage = Number(estimate?.usage) || appBytes;
    quota = Number(estimate?.quota) || 0;
  } catch (_) {}
  const appKB = (appBytes / 1024).toFixed(1);
  const percent = quota ? Math.min(100, browserUsage / quota * 100).toFixed(2) : null;
  const usageText = quota
    ? `應用資料 ${appKB} KB｜瀏覽器 ${formatBytes(browserUsage)}／${formatBytes(quota)}（${percent}%）`
    : `應用資料 ${appKB} KB｜瀏覽器未提供實際配額`;
  if (usageEl) usageEl.innerText = `容量：${usageText}`;
  if (setStorageEl) setStorageEl.innerHTML = `<b>本機儲存空間：</b> ${usageText}`;
}

let clearWebsiteMemoryTimer = null;
function clearWebsiteMemory() {
  const button = document.getElementById('clear-web-memory-btn');
  if (!clearWebsiteMemoryTimer) {
    if (button) button.textContent = window.IS_TRIAL_PROFILE ? '⚠️ 再按一次，確認清除此試用空間' : '⚠️ 5 秒內再按一次，確認清除全部本機資料';
    showToast(window.IS_TRIAL_PROFILE ? '⚠️ 只會清除此試用空間的班表、巡店紀錄與設定；正式資料不受影響。請再按一次確認。' : '⚠️ 將清除此瀏覽器內的應用資料；Supabase 雲端資料仍會保留。請再按一次確認。', 5000);
    clearWebsiteMemoryTimer = setTimeout(() => {
      clearWebsiteMemoryTimer = null;
      if (button) button.textContent = window.IS_TRIAL_PROFILE ? '🧹 清除此試用空間資料' : '🧹 清除本應用網頁記憶';
    }, 5000);
    return;
  }

  clearTimeout(clearWebsiteMemoryTimer);
  clearWebsiteMemoryTimer = null;
  const keys = [];
  for (let index = 0; index < appStorage.length; index++) {
    const key = appStorage.key(index);
    if (key?.startsWith('shopee_') || key === 'clock_format_12h') keys.push(key);
  }
  keys.forEach(key => appStorage.removeItem(key));
  try {
    Object.keys(sessionStorage).filter(key => key.startsWith('shopee_')).forEach(key => sessionStorage.removeItem(key));
  } catch (_) {}
  showToast(`🧹 已清除 ${keys.length} 筆${window.IS_TRIAL_PROFILE ? '此試用空間' : '本應用'}資料，正在重新載入…`, 1800);
  setTimeout(() => window.location.reload(), 900);
}

// 功能：匯出一般勤務 JSON 備份；v7.0.0 起設備帳密也會納入，請妥善保管匯出檔。
function exportBackupData() {
  // 匯出前同樣執行一次舊設備帳密遷移，讓備份內容完整。
  if (!window.IS_TRIAL_PROFILE && typeof getDeviceVaultData === 'function') getDeviceVaultData();
  const backupData = {};
  for (let i = 0; i < appStorage.length; i++) {
    const key = appStorage.key(i);
    if (key.startsWith('shopee_')) { backupData[key] = appStorage.getItem(key); }
  }

  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(backupData, null, 2));
  const downloadAnchor = document.createElement('a');
  const todayStr = new Date().toISOString().split('T')[0];
  
  downloadAnchor.setAttribute("href", dataStr);
  downloadAnchor.setAttribute("download", `蝦皮智取店系統備份_${todayStr}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
  
  showToast('📦 已成功下載系統資料備份檔！');
}

function importBackupData() {
  const bfi = document.getElementById('backup-file-input');
  if (bfi) bfi.click();
}

// v7.0.4：還原的是資料，不是備份當時停留的日期；歷史草稿先歸回原日期，再以裝置今天重建畫面。
function resetActiveViewsToTodayAfterRestore() {
  const todayKey = formatDateISO(new Date());
  const importedWorkingDrafts = collectCurrentDrafts();
  if (importedWorkingDrafts.length) rescueMisplacedDrafts(importedWorkingDrafts, todayKey);
  replaceWorkingDrafts([]);
  currentSelectedDayKey = todayKey;
  currentViewingReportDateKey = todayKey;
  isViewingHistoricalReport = false;
  currentDraftKey = 'shopee_report_draft_1';
  const reportDateInput = document.getElementById('date');
  const reportDatePicker = document.getElementById('report-date-picker');
  const dayPicker = document.getElementById('day-date-picker');
  if (reportDateInput) reportDateInput.value = reportDateDisplay(todayKey);
  if (reportDatePicker) reportDatePicker.value = todayKey;
  if (dayPicker) dayPicker.value = todayKey;
  loadReportDate(todayKey, {silent:true});
}

function handleFileImport(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const importedData = JSON.parse(e.target.result);
      if (!importedData || Array.isArray(importedData) || typeof importedData !== 'object') throw new Error('invalid backup');
      const recovery = {};
      for (let index = 0; index < appStorage.length; index++) {
        const existingKey = appStorage.key(index);
        if (existingKey?.startsWith('shopee_')) recovery[existingKey] = appStorage.getItem(existingKey);
      }
      sessionStorage.setItem('shopee_before_json_import', JSON.stringify(recovery));
      let count = 0;
      for (let key in importedData) {
        if (key.startsWith('shopee_')) {
          appStorage.setItem(key, importedData[key]);
          count++;
        }
      }
      if (count === 0) throw new Error('empty backup');
      markCloudPending();
      handleDailyRollover(); reloadStoresDataFromStorage(); resetActiveViewsToTodayAfterRestore(); updateHistoryDropdown();
      loadWeekSchedule(); renderMonthView(); renderDayView(); loadData(false); updateDraftLabels(); updateSystemStatus();
      const connected = !window.IS_TRIAL_PROFILE && window.STORE_V8_CONNECTED === true;
      const info = document.getElementById('backup-import-choice-info');
      if (info) info.textContent = `已從「${file.name}」匯入 ${count} 筆資料到${window.IS_TRIAL_PROFILE ? '目前試用空間' : '正式本機空間'}。匯入前的資料已建立復原快照；系統不會重新整理，也不會讓雲端舊資料自動蓋回來。`;
      ['import-overwrite-cloud-btn','import-use-cloud-btn'].forEach(id => {
        const button = document.getElementById(id);
        if (button) { button.disabled = !connected; button.style.opacity = connected ? '1' : '.45'; }
      });
      document.getElementById('backup-import-choice-modal')?.classList.add('active');
      showToast(`📂 成功匯入 ${count} 筆紀錄，請選擇保存方式。`, 3500);
    } catch (err) {
      showToast('❌ 還原失敗：無效或沒有勤務助手資料的備份檔！');
    } finally {
      event.target.value = '';
    }
  };
  reader.readAsText(file);
}

function closeBackupImportChoiceModal() {
  document.getElementById('backup-import-choice-modal')?.classList.remove('active');
}

function finishImportedBackupLocal() {
  closeBackupImportChoiceModal();
  resetActiveViewsToTodayAfterRestore();
  markCloudPending();
  showToast('💾 已保留匯入後的本機資料；雲端未被更動。', 3500);
}

function restoreLastSafetySnapshot() {
  const importSnapshot = sessionStorage.getItem('shopee_before_json_import');
  const cloudSnapshot = sessionStorage.getItem('shopee_before_cloud_restore');
  const raw = cloudSnapshot || importSnapshot;
  if (!raw) {
    showToast('目前沒有可還原的安全快照。', 3000);
    return;
  }
  try {
    const snapshot = JSON.parse(raw);
    const keys = [];
    for (let index = 0; index < appStorage.length; index++) {
      const key = appStorage.key(index);
      if (key?.startsWith('shopee_')) keys.push(key);
    }
    keys.forEach(key => appStorage.removeItem(key));
    Object.keys(snapshot).forEach(key => {
      if (key.startsWith('shopee_')) appStorage.setItem(key, snapshot[key]);
    });
    sessionStorage.removeItem('shopee_before_json_import');
    sessionStorage.removeItem('shopee_before_cloud_restore');
    markCloudPending();
    handleDailyRollover(); reloadStoresDataFromStorage(); resetActiveViewsToTodayAfterRestore(); updateHistoryDropdown();
    loadWeekSchedule(); renderMonthView(); renderDayView(); loadData(false); updateDraftLabels(); updateSystemStatus();
    showToast('↩️ 已還原最近一次匯入／雲端套用前的本機資料。', 4000);
  } catch (err) {
    showToast('❌ 安全快照損壞，無法還原。', 3500);
  }
}

async function finishImportedBackupCloud() {
  closeBackupImportChoiceModal();
  await syncScheduleToDrive({ manual:true });
}

async function finishImportedBackupUseCloud() {
  closeBackupImportChoiceModal();
  await loadSupabaseCloud({ manual:true });
}

/*
 * 到店工具箱
 * 用途：提供個人到／離店條碼、繳費機紙捲 QR、每日開蓋確認與設備資料快速查閱。
 * 儲存：QR、確認紀錄與設備資料均使用 shopee_ 鍵；設備資料可進正式雲端與 JSON 備份，試用空間仍不可讀取。
 * 規則：大安永康預設立保原始圖片，其他門市預設博辰；綁定可搜尋、全選及手動覆寫。
 */
const PAPER_QR_KEY = 'shopee_paper_qr_groups_v1';
const ARRIVAL_SETTINGS_KEY = 'shopee_arrival_tool_settings_v1';
const GLOBAL_VAULT_STORE = '__all_stores__';
const SYSTEM_BOCHEN_QR_IMAGE = 'assets/img/qr-paper-bochen.jpg';
const SYSTEM_LIBAO_QR_IMAGE = 'assets/img/qr-paper-libao.jpg';
const DEFAULT_PAPER_QR_GROUPS = [
  {id:'paper-a',name:'博辰・紙捲蓋 QR（系統預設）',image:SYSTEM_BOCHEN_QR_IMAGE,stores:[]},
  {id:'paper-b',name:'立保・大安永康紙捲蓋 QR（原始格式）',image:SYSTEM_LIBAO_QR_IMAGE,stores:['大安永康-智取店']},
  {id:'paper-beiyi',name:'北醫・紙捲蓋 QR',image:'assets/img/qr-paper-beiyi.png',stores:['北醫']},
  {id:'paper-wanhe',name:'萬和・紙捲蓋 QR',image:'assets/img/qr-paper-wanhe.png',stores:['萬和']},
  {id:'paper-muzha3',name:'文山木柵三店・紙捲蓋 QR',image:'assets/img/qr-paper-muzha3.png',stores:['文山木柵三店','文山木柵三']},
  {id:'paper-jingzhuan',name:'警專・紙捲蓋 QR',image:'assets/img/qr-paper-jingzhuan.png',stores:['警專']}
];
// v7.0.0 用途：系統內建圖片只保留在 HTML；localStorage 僅保存設定與使用者自訂圖片，避免同一張圖占兩份空間。
function getSystemPaperQrImage(id){return DEFAULT_PAPER_QR_GROUPS.find(group=>group.id===id)?.image||'';}
function savePaperQrGroups(groups){
  const compact=groups.map(group=>{
    const next={...group,stores:Array.isArray(group.stores)?group.stores:[]};
    if(next.image&&next.image===getSystemPaperQrImage(next.id)){delete next.image;next.systemImage=true;}
    return next;
  });
  appStorage.setItem(PAPER_QR_KEY,JSON.stringify(compact));
}
let pendingPaperQrIndex = -1;
let activeVaultStore = '';
let revealedVaultEntries = new Set();

function getArrivalSettings() { try { return { barcode:'SPX62504', ...JSON.parse(appStorage.getItem(ARRIVAL_SETTINGS_KEY) || '{}') }; } catch (_) { return { barcode:'SPX62504' }; } }
function getPaperQrGroups() {
  let saved=[];
  try { const v=JSON.parse(appStorage.getItem(PAPER_QR_KEY)||'null'); if(Array.isArray(v))saved=v; } catch (_) {}
  const merged=saved.map(group=>({...group,stores:Array.isArray(group.stores)?group.stores:[],image:group.image||getSystemPaperQrImage(group.id)}));
  DEFAULT_PAPER_QR_GROUPS.forEach(defaultGroup=>{if(!merged.some(group=>group.id===defaultGroup.id))merged.push({...defaultGroup,stores:[...defaultGroup.stores]});});
  const bochen=merged.find(group=>group.id==='paper-a'),libao=merged.find(group=>group.id==='paper-b');
  if(bochen){bochen.name=bochen.name.includes('順興')?'博辰・紙捲蓋 QR（系統預設）':bochen.name;bochen.image=bochen.image||SYSTEM_BOCHEN_QR_IMAGE;if(!bochen.stores.length)bochen.stores=storesData.filter(s=>getStoreNameIdentity(s.name)!==getStoreNameIdentity('大安永康-智取店')).map(s=>s.name);}
  if(libao){libao.image=libao.image||SYSTEM_LIBAO_QR_IMAGE;if(!libao.stores.length)libao.stores=['大安永康-智取店'];}
  // 每次讀取都以精簡格式回寫，會自動清除舊版曾重複保存的系統 Base64 圖片。
  savePaperQrGroups(merged);
  return merged;
}
function initArrivalTools(){const i=document.getElementById('personal-barcode-value');if(i)i.value=getArrivalSettings().barcode||'SPX62504';renderPaperQrSettings();renderPaperQrTools();if(window.IS_TRIAL_PROFILE){const b=document.getElementById('device-vault-open-btn');if(b){b.disabled=true;b.textContent='🔒 試用空間不顯示設備資料';b.style.opacity='.55';}}}
function saveArrivalToolSettings(){const barcode=document.getElementById('personal-barcode-value')?.value.trim()||'SPX62504';appStorage.setItem(ARRIVAL_SETTINGS_KEY,JSON.stringify({barcode}));markCloudPending();}
function openPersonalBarcode(){const value=document.getElementById('personal-barcode-value')?.value.trim()||getArrivalSettings().barcode||'SPX62504';document.getElementById('personal-barcode-text').textContent=value;const svg=document.getElementById('personal-barcode-svg');try{if(typeof JsBarcode!=='function')throw 0;JsBarcode(svg,value,{format:'CODE128',displayValue:false,width:3,height:150,margin:16});}catch(_){svg.innerHTML='';showToast('條碼元件尚未載入，請確認網路後再試。',3500);}document.getElementById('personal-barcode-modal')?.classList.add('active');}
function closePersonalBarcode(event,force=false){if(force||event.target.id==='personal-barcode-modal')document.getElementById('personal-barcode-modal')?.classList.remove('active');}

function renderPaperQrSettings(){const c=document.getElementById('paper-qr-settings');if(!c)return;const groups=getPaperQrGroups();c.innerHTML=groups.map((g,n)=>{const selected=(g.stores||[]).map(getStoreNameIdentity),opts=storesData.map(s=>`<label data-store="${escapeStoreHTML(s.name.toLowerCase())}"><input type="checkbox" value="${escapeStoreHTML(s.name)}" ${selected.includes(getStoreNameIdentity(s.name))?'checked':''} onchange="savePaperQrGroup(${n})"> ${escapeStoreHTML(s.name)}</label>`).join('');return `<div class="qr-setting-card"><label>共用 QR 名稱</label><input id="paper-qr-name-${n}" value="${escapeStoreHTML(g.name)}" oninput="savePaperQrGroup(${n})"><label>綁定門市（可複選）</label><div class="multi-picker"><div class="multi-actions"><button onclick="setPaperQrSelection(${n},true)">全選</button><button onclick="setPaperQrSelection(${n},false)">取消全選</button><input id="paper-qr-search-${n}" placeholder="搜尋門市" oninput="filterPaperQrStores(${n})" style="flex:1;min-width:100px;margin:0;padding:5px;"><span class="count" id="paper-qr-count-${n}"></span></div><div class="multi-options" id="paper-qr-stores-${n}">${opts}</div></div><div style="display:flex;gap:7px;margin-top:8px;"><button onclick="choosePaperQrImage(${n})" style="flex:1;">${g.image?'更換 QR 圖片':'上傳 QR 圖片'}</button>${g.image?`<button onclick="previewPaperQr(${n})" style="flex:1;background:#7c3aed;color:#fff;">預覽</button><button onclick="restorePaperQrDefault(${n})" style="background:#667085;color:#fff;">還原預設</button>`:''}</div></div>`;}).join('');groups.forEach((_,n)=>updatePaperQrCount(n));}
function savePaperQrGroup(n){const groups=getPaperQrGroups(),box=document.getElementById(`paper-qr-stores-${n}`);groups[n].name=document.getElementById(`paper-qr-name-${n}`)?.value.trim()||`紙捲蓋 QR ${n+1}`;groups[n].stores=box?Array.from(box.querySelectorAll('input:checked')).map(o=>o.value):groups[n].stores;savePaperQrGroups(groups);markCloudPending();updatePaperQrCount(n);renderPaperQrTools();}
function updatePaperQrCount(n){const box=document.getElementById(`paper-qr-stores-${n}`),out=document.getElementById(`paper-qr-count-${n}`);if(box&&out)out.textContent=`已選 ${box.querySelectorAll('input:checked').length}／${box.querySelectorAll('input').length} 間`;}
function setPaperQrSelection(n,checked){document.querySelectorAll(`#paper-qr-stores-${n} input`).forEach(input=>{if(input.closest('label').style.display!=='none')input.checked=checked;});savePaperQrGroup(n);}
function filterPaperQrStores(n){const q=(document.getElementById(`paper-qr-search-${n}`)?.value||'').trim().toLowerCase();document.querySelectorAll(`#paper-qr-stores-${n} label`).forEach(label=>label.style.display=!q||label.dataset.store.includes(q)?'flex':'none');}
function restorePaperQrDefault(n){const groups=getPaperQrGroups(),g=groups[n],d=DEFAULT_PAPER_QR_GROUPS.find(x=>x.id===g.id);if(!d)return showToast('此項目沒有系統預設。');g.name=d.name;g.image=d.image;g.stores=g.id==='paper-a'?storesData.filter(s=>getStoreNameIdentity(s.name)!==getStoreNameIdentity('大安永康-智取店')).map(s=>s.name):[...d.stores];savePaperQrGroups(groups);markCloudPending();renderPaperQrSettings();renderPaperQrTools();showToast('✅ 已還原系統預設 QR 與門市綁定。');}
function choosePaperQrImage(n){pendingPaperQrIndex=n;document.getElementById('paper-qr-file-input')?.click();}
function handlePaperQrUpload(event){const file=event.target.files?.[0],n=pendingPaperQrIndex;event.target.value='';if(!file||n<0)return;const reader=new FileReader();reader.onload=()=>{const img=new Image();img.onload=()=>{const scale=Math.min(1,1100/Math.max(img.width,img.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);const groups=getPaperQrGroups();groups[n].image=canvas.toDataURL('image/jpeg',.88);try{savePaperQrGroups(groups);markCloudPending();renderPaperQrSettings();renderPaperQrTools();showToast('✅ QR 圖片已儲存，請選擇共用門市。',3200);}catch(_){showToast('❌ 圖片太大，請先裁切後再上傳。',3500);}};img.src=reader.result;};reader.readAsDataURL(file);}
function clearPaperQrImage(n){const groups=getPaperQrGroups();groups[n].image='';savePaperQrGroups(groups);markCloudPending();renderPaperQrSettings();renderPaperQrTools();}
function previewPaperQr(n){const g=getPaperQrGroups()[n];if(!g?.image)return showToast('請先上傳 QR 圖片。');document.getElementById('paper-qr-modal-title').textContent=g.name;document.getElementById('paper-qr-modal-image').src=g.image;document.getElementById('paper-qr-modal')?.classList.add('active');}
function closePaperQr(event,force=false){if(force||event.target.id==='paper-qr-modal')document.getElementById('paper-qr-modal')?.classList.remove('active');}
function renderPaperQrTools(){const c=document.getElementById('paper-qr-tools');if(!c)return;const identity=getStoreNameIdentity(matchStoreName(document.getElementById('shopName')?.value||'')),groups=getPaperQrGroups().map((g,index)=>({...g,index})).filter(g=>g.image&&(g.stores||[]).some(x=>getStoreNameIdentity(x)===identity)),dateKey=currentViewingReportDateKey||new Date().toISOString().slice(0,10);c.innerHTML=groups.length?groups.map(g=>{const key=`shopee_paper_check_${dateKey}_${identity}_${g.id}`,checked=appStorage.getItem(key)==='true';return `<div class="paper-check-row"><button onclick="previewPaperQr(${g.index})">▣ ${escapeStoreHTML(g.name)}</button><label><input type="checkbox" ${checked?'checked':''} onchange="savePaperCheck('${escapeStoreHTML(key)}',this.checked)"> 已打開紙捲蓋並確認</label></div>`;}).join(''):'<div style="font-size:11px;color:var(--ops-muted);margin-top:7px;">本店尚未綁定紙捲蓋 QR</div>';}
function savePaperCheck(key,checked){appStorage.setItem(key,checked?'true':'false');markCloudPending();showToast(checked?'✅ 已記錄紙捲蓋檢查':'已取消紙捲蓋檢查');}

function getDeviceVaultData(){if(window.IS_TRIAL_PROFILE)return{};try{return JSON.parse(window.localDeviceVault.getItem()||'{}');}catch(_){return{};}}
function saveDeviceVaultData(data){window.localDeviceVault.setItem(JSON.stringify(data));markCloudPending();}
let deviceVaultManageMode=false;
// v7.0.0 快速查看：回報區只顯示適用設備並允許複製；不顯示維護表單或刪除操作。
function openDeviceVault(){if(window.IS_TRIAL_PROFILE)return showToast('試用空間不能讀取設備資料。',3200);deviceVaultManageMode=false;const raw=document.getElementById('shopName')?.value.trim()||'',matched=matchStoreName(raw);if(!matched)return showToast('請先選擇門市。');activeVaultStore=getStoreNameIdentity(matched);revealedVaultEntries.clear();document.getElementById('device-vault-title').textContent=`🔐 ${getShortStoreName(matched)}・設備資料`;document.getElementById('device-vault-editor').style.display='none';renderDeviceVaultEntries();document.getElementById('device-vault-modal')?.classList.add('active');}
// v7.0.0 完整維護：僅從更多頁開啟；沿用既有 shopee_device_vault_data，確保雲端與 JSON 備份相容。
function openDeviceVaultManager(){if(window.IS_TRIAL_PROFILE)return showToast('試用空間不能讀取設備資料。',3200);deviceVaultManageMode=true;const first=storesData[0]?.name||'';activeVaultStore=getStoreNameIdentity(matchStoreName(document.getElementById('shopName')?.value||first)||first);revealedVaultEntries.clear();document.getElementById('device-vault-title').textContent='🔐 設備資料維護';document.getElementById('device-vault-editor').style.display='block';renderDeviceVaultEntries();document.getElementById('device-vault-modal')?.classList.add('active');}
function closeDeviceVault(){['vault-device-name','vault-account','vault-password','vault-note'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';});const all=document.getElementById('vault-all-stores');if(all)all.checked=false;document.getElementById('device-vault-modal')?.classList.remove('active');}
function getVisibleVaultEntries(){const data=getDeviceVaultData();return [...(data[GLOBAL_VAULT_STORE]||[]).map((entry,index)=>({entry,index,scope:GLOBAL_VAULT_STORE})),...(data[activeVaultStore]||[]).map((entry,index)=>({entry,index,scope:activeVaultStore}))];}
function renderDeviceVaultEntries(){const list=document.getElementById('device-vault-list'),items=getVisibleVaultEntries();list.innerHTML=items.length?items.map(({entry:e,index,scope})=>{const key=`${scope}:${index}`,shown=revealedVaultEntries.has(key),password=shown?escapeStoreHTML(e.password||''):'••••••••',badge=scope===GLOBAL_VAULT_STORE?'<span style="font-size:10px;color:#7c3aed;">（所有門市）</span>':'';return `<div class="vault-entry"><b>${escapeStoreHTML(e.name||'未命名設備')}</b>${badge}<br>帳號：${escapeStoreHTML(e.account||'—')}<br>密碼：${password}${e.note?`<br>備註：${escapeStoreHTML(e.note)}`:''}<div class="vault-actions"><button onclick="toggleVaultReveal('${scope}',${index})">${shown?'遮蔽':'查看'}</button><button onclick="copyVaultValue('${scope}',${index},'account')">複製帳號</button><button onclick="copyVaultValue('${scope}',${index},'password')">複製密碼</button>${deviceVaultManageMode?`<button onclick="deleteVaultEntry('${scope}',${index})" style="background:#c62828;color:#fff;">刪除</button>`:''}</div></div>`;}).join(''):'<div style="font-size:12px;color:var(--ops-muted);">尚未建立本店或所有門市共用的設備資料。</div>';}
function addDeviceVaultEntry(){const name=document.getElementById('vault-device-name')?.value.trim(),account=document.getElementById('vault-account')?.value||'',password=document.getElementById('vault-password')?.value||'',note=document.getElementById('vault-note')?.value.trim()||'',scope=document.getElementById('vault-all-stores')?.checked?GLOBAL_VAULT_STORE:activeVaultStore;if(!name||(!account&&!password))return showToast('請填寫設備名稱，以及帳號或密碼。',3200);const data=getDeviceVaultData();if(!Array.isArray(data[scope]))data[scope]=[];data[scope].push({name,account,password,note,updatedAt:new Date().toISOString()});saveDeviceVaultData(data);['vault-device-name','vault-account','vault-password','vault-note'].forEach(id=>document.getElementById(id).value='');const all=document.getElementById('vault-all-stores');if(all)all.checked=false;renderDeviceVaultEntries();showToast(scope===GLOBAL_VAULT_STORE?'🔐 已存為所有門市共用，等待雲端同步。':'🔐 已儲存，等待雲端同步。',3200);}
function toggleVaultReveal(scope,n){const key=`${scope}:${n}`;revealedVaultEntries.has(key)?revealedVaultEntries.delete(key):revealedVaultEntries.add(key);renderDeviceVaultEntries();}
function copyVaultValue(scope,n,field){const value=getDeviceVaultData()[scope]?.[n]?.[field]||'';if(!value)return showToast('此欄位沒有內容。');navigator.clipboard.writeText(value).then(()=>showToast(field==='password'?'已複製密碼。':'已複製帳號。'));}
function deleteVaultEntry(scope,n){const data=getDeviceVaultData();if(!data[scope]?.[n])return;data[scope].splice(n,1);saveDeviceVaultData(data);revealedVaultEntries.clear();renderDeviceVaultEntries();showToast('🗑️ 已刪除設備資料。');}

const KNOWLEDGE_KEY='shopee_knowledge_base_v1';
const DEFAULT_SOP_IMAGE='assets/img/sop-default.webp';
/*
 * 勤務資料庫／SOP
 * 用途：將公告照片整理成可搜尋、可編輯、可逐步勾選的結構化勤務知識。
 * 欄位：分類、班別、門市、重要程度、版本日、關鍵字、步驟、時效與原始照片。
 * 行為：支援首頁釘選、複製、編輯、刪除；步驟勾選依日期保存，不改動 SOP 本體。
 * 圖片：上傳後縮放壓縮以節省容量，原圖只作附件，主要內容仍以文字步驟呈現。
 */
const DEFAULT_KNOWLEDGE_CATEGORIES=['SOP 作業流程','門市注意事項','設備操作','異常排除','圖片與文件','個人備忘'];
const KNOWLEDGE_CATEGORY_KEY='shopee_knowledge_categories_v1';
let activeKnowledgeCategory='全部',editingKnowledgeImage='',editingKnowledgeImageRef='',editingKnowledgeContentType='steps',knowledgeStepDraft=[];
const DEFAULT_KNOWLEDGE_ENTRY={id:'default-priority-sop',title:'上架／打包優先順序',category:'SOP 作業流程',shift:'全天',stores:[],priority:'重要',versionDate:'2026-02-02',keywords:['SCS','NDD','FBS','HD','上架','打包'],note:'依現場公告整理；早、晚班請依標示時效優先處理。',pinned:true,image:'',imageRef:'default-sop',steps:[
  {text:'黑箱上架',timing:'早班 12:00 前／晚班 21:00 前'},{text:'SCS HD 包裝',timing:'早班 10:00 前／晚班 21:00 前'},{text:'SCS HD 上架 HD 櫃',timing:'早班 11:00–12:00'},{text:'NDD 上架',timing:'晚班 21:30 前'},{text:'標準配送上架',timing:'依當日到貨'},{text:'NDD／FBS 打包',timing:'晚班 19:00–20:00'},{text:'標準配送打包',timing:'依現場作業'},{text:'一般 HD 上架 HD 櫃',timing:'晚班 21:00–23:00'},{text:'包裹重新分配',timing:'早晚班皆適用'},{text:'標準配送上架',timing:'上架至滿櫃'}]};
// v7.0.0 用途：內建 SOP 公告以代號引用 HTML 圖片；舊版重複保存的同圖 Base64 會自動移除。
const V82_PHOTO_BUCKET='store-app-photos',V82_PHOTO_URL_CACHE=new Map(),V82_PHOTO_SIGNING=new Set();
function resolveKnowledgeImage(entry){if(entry?.image)return entry.image;if(entry?.imageRef==='default-sop')return DEFAULT_SOP_IMAGE;if(String(entry?.imageRef||'').startsWith('storage:')){const path=entry.imageRef.slice(8),cached=V82_PHOTO_URL_CACHE.get(path);if(cached)return cached;hydrateV82PhotoUrl(path,()=>renderKnowledgeBase());}return'';}
function getKnowledgeEntries(){let items=[];try{items=JSON.parse(appStorage.getItem(KNOWLEDGE_KEY)||'[]');}catch(_){}if(!Array.isArray(items))items=[];const oldDefault=items.find(x=>x.id===DEFAULT_KNOWLEDGE_ENTRY.id);if(oldDefault&&oldDefault.image===DEFAULT_SOP_IMAGE){oldDefault.image='';oldDefault.imageRef='default-sop';saveKnowledgeEntries(items);}if(!oldDefault){items.unshift({...DEFAULT_KNOWLEDGE_ENTRY,stores:[],keywords:[...DEFAULT_KNOWLEDGE_ENTRY.keywords],steps:DEFAULT_KNOWLEDGE_ENTRY.steps.map(x=>({...x}))});saveKnowledgeEntries(items);}return items;}
function saveKnowledgeEntries(items){appStorage.setItem(KNOWLEDGE_KEY,JSON.stringify(items));markCloudPending();}
// v7.0.0 分類設定：使用 shopee_ 前綴跟隨一般備份；首次使用以內建分類初始化，之後完全依使用者清單呈現。
function getKnowledgeCategories(){let categories=[];try{categories=JSON.parse(appStorage.getItem(KNOWLEDGE_CATEGORY_KEY)||'[]');}catch(_){}if(!Array.isArray(categories)||!categories.length){categories=[...DEFAULT_KNOWLEDGE_CATEGORIES];appStorage.setItem(KNOWLEDGE_CATEGORY_KEY,JSON.stringify(categories));}return [...new Set(categories.map(x=>String(x).trim()).filter(x=>x&&x!=='全部'))];}
function saveKnowledgeCategories(categories){appStorage.setItem(KNOWLEDGE_CATEGORY_KEY,JSON.stringify([...new Set(categories)]));markCloudPending();}
function renderKnowledgeFilters(){const c=document.getElementById('knowledge-filters');if(!c)return;const categories=['全部',...getKnowledgeCategories()];if(!categories.includes(activeKnowledgeCategory))activeKnowledgeCategory='全部';c.innerHTML=categories.map(x=>`<button class="${x===activeKnowledgeCategory?'active':''}" onclick="setKnowledgeCategory(decodeURIComponent('${encodeURIComponent(x)}'))">${escapeStoreHTML(x)}</button>`).join('');}
function setKnowledgeCategory(category){activeKnowledgeCategory=category;renderKnowledgeBase();}
function knowledgeMatchesStore(entry,storeName){if(!entry.stores?.length)return true;const id=getStoreNameIdentity(storeName||'');return entry.stores.some(x=>getStoreNameIdentity(x)===id);}
function renderKnowledgeBase(){renderKnowledgeFilters();const q=(document.getElementById('knowledge-search')?.value||'').trim().toLowerCase(),items=getKnowledgeEntries().filter(e=>(activeKnowledgeCategory==='全部'||e.category===activeKnowledgeCategory)&&(!q||[e.title,e.note,e.category,e.shift,...(e.keywords||[]),...(e.points||[]),...(e.steps||[]).flatMap(s=>[s.text,s.timing])].join(' ').toLowerCase().includes(q)));const pinned=items.filter(e=>e.pinned),others=items.filter(e=>!e.pinned);const p=document.getElementById('knowledge-pinned'),list=document.getElementById('knowledge-list');if(p)p.innerHTML=pinned.length?`<div class="card"><h3>📌 已釘選</h3>${pinned.map(renderKnowledgeCard).join('')}</div>`:'';if(list)list.innerHTML=others.length?`<div class="card"><h3>勤務資料</h3>${others.map(renderKnowledgeCard).join('')}</div>`:'<div class="card" style="color:var(--ops-muted);">找不到符合條件的資料。</div>';renderPinnedKnowledgeHome();renderRecurringDutyHome();}
function renderKnowledgeCard(e){const stores=e.stores?.length?e.stores.map(getShortStoreName).join('、'):'所有門市',isLayout=e.contentType==='layout-map',steps=!isLayout?(e.steps||[]).map((s,i)=>{const key=`shopee_sop_check_${formatDateISO(new Date())}_${e.id}_${i}`,checked=appStorage.getItem(key)==='true';return `<li><label><input type="checkbox" ${checked?'checked':''} onchange="saveKnowledgeStepCheck('${key}',this.checked)"><span>${escapeStoreHTML(s.text)}${s.timing?`<br><small style="color:var(--ops-muted);">⏱ ${escapeStoreHTML(s.timing)}</small>`:''}</span></label></li>`;}).join(''):'',image=resolveKnowledgeImage(e),points=(e.points||[]).map(x=>`<li>${escapeStoreHTML(x)}</li>`).join('');const visual=isLayout?(image?`<div class="knowledge-layout-preview"><img src="${image}" alt="${escapeStoreHTML(e.title)}配置圖" onclick="openKnowledgeImageViewer('${e.id}')"><div class="knowledge-layout-caption"><span>▧ 位置配置圖</span><button onclick="openKnowledgeImageViewer('${e.id}')">全螢幕查看</button></div></div>`:'<div style="margin-top:9px;color:#b45309;font-size:12px;">⚠ 尚未附加配置圖</div>'):(image?`<details style="margin-top:9px;"><summary style="cursor:pointer;font-size:12px;font-weight:800;">查看原始公告</summary><img src="${image}" alt="${escapeStoreHTML(e.title)}原始公告" style="width:100%;max-height:520px;object-fit:contain;margin-top:8px;border-radius:8px;"></details>`:'');return `<article class="knowledge-item"><h4>${e.pinned?'📌 ':''}${escapeStoreHTML(e.title)}</h4><div class="knowledge-meta"><span>${escapeStoreHTML(e.category)}</span><span>${escapeStoreHTML(e.shift)}</span><span>${escapeStoreHTML(stores)}</span><span>${escapeStoreHTML(e.priority)}</span>${isLayout?'<span>位置配置圖</span>':''}<span>版本 ${escapeStoreHTML(e.versionDate||'未註記')}</span></div>${e.note?`<div style="font-size:12px;line-height:1.6;">${escapeStoreHTML(e.note)}</div>`:''}${visual}${points?`<ul class="knowledge-points">${points}</ul>`:''}${steps?`<ul class="knowledge-steps">${steps}</ul>`:''}<div class="knowledge-actions"><button onclick="toggleKnowledgePin('${e.id}')">${e.pinned?'取消釘選':'釘選首頁'}</button><button onclick="openKnowledgeEditor('${e.id}')">編輯</button><button onclick="duplicateKnowledgeEntry('${e.id}')">複製</button><button onclick="deleteKnowledgeEntry('${e.id}')" style="background:#c62828;color:#fff;">刪除</button></div></article>`;}
function saveKnowledgeStepCheck(key,checked){appStorage.setItem(key,checked?'true':'false');markCloudPending();}
function renderPinnedKnowledgeHome(){const panel=document.getElementById('home-knowledge-panel'),list=document.getElementById('home-knowledge-list');if(!panel||!list)return;const schedule=JSON.parse(appStorage.getItem('shopee_user_schedule')||'{}'),day=schedule[formatDateISO(new Date())],stores=day?getParsedLocations(day):[],items=getKnowledgeEntries().filter(e=>e.pinned&&(!e.stores?.length||stores.some(s=>knowledgeMatchesStore(e,s))));panel.style.display=items.length?'block':'none';list.innerHTML=items.map(e=>`<button class="home-sop-link" onclick="switchMainTab('knowledge-tab',navButtonFor('knowledge-tab'));setTimeout(()=>document.getElementById('knowledge-search').value=decodeURIComponent('${encodeURIComponent(e.title)}'),0);setTimeout(renderKnowledgeBase,0)"><span>📄 ${escapeStoreHTML(e.title)}</span><small>${escapeStoreHTML(e.shift)} ›</small></button>`).join('');}

// v7.1.13 固定勤務判定：週規則比對星期；月規則比對「當月第 N 個指定星期」，例如第二週週一即第二個星期一。
const RECURRING_WEEKDAY_MAP={日:0,一:1,二:2,三:3,四:4,五:5,六:6};
const RECURRING_ORDINAL_MAP={一:1,二:2,三:3,四:4,五:5,'1':1,'2':2,'3':3,'4':4,'5':5};
function getKnowledgeCycle(entry){return [entry.note,...(entry.keywords||[]),...(entry.steps||[]).map(x=>x.timing)].filter(Boolean).join('｜');}
function recurringDutyMatchesDate(entry,date){
  const cycle=getKnowledgeCycle(entry),weekday=date.getDay();
  const monthly=cycle.match(/每月第([一二三四五12345])週(?:週|星期)([一二三四五六日])/);
  if(monthly)return RECURRING_ORDINAL_MAP[monthly[1]]===Math.ceil(date.getDate()/7)&&RECURRING_WEEKDAY_MAP[monthly[2]]===weekday;
  const weekly=cycle.match(/每週(?:週|星期)?([一二三四五六日])/);
  return Boolean(weekly&&RECURRING_WEEKDAY_MAP[weekly[1]]===weekday);
}
function getTodayShiftForRecurring(dayData){const text=[dayData?.shift,dayData?.t1,dayData?.note].filter(Boolean).join(' ');if(/早班/.test(text))return'早班';if(/晚班/.test(text))return'晚班';return'';}
function recurringDutyCompletionKey(dateKey,id){return `shopee_recurring_duty_done_${dateKey}_${id}`;}
function getTodayRecurringDuties(date=new Date(),dayData){const shift=getTodayShiftForRecurring(dayData);return getKnowledgeEntries().filter(entry=>recurringDutyMatchesDate(entry,date)&&(!shift||entry.shift==='全天'||entry.shift===shift));}
function renderRecurringDutyHome(date=new Date(),providedDayData){
  const panel=document.getElementById('home-recurring-duty-panel'),list=document.getElementById('home-recurring-duty-list'),summary=document.getElementById('home-recurring-duty-summary');if(!panel||!list)return;
  const dateKey=formatDateISO(date),schedule=JSON.parse(appStorage.getItem('shopee_user_schedule')||'{}'),dayData=providedDayData===undefined?schedule[dateKey]:providedDayData,items=getTodayRecurringDuties(date,dayData),doneCount=items.filter(x=>appStorage.getItem(recurringDutyCompletionKey(dateKey,x.id))==='true').length;
  panel.style.display=items.length?'block':'none';if(!items.length){list.innerHTML='';if(summary)summary.textContent='';return;}
  if(summary)summary.textContent=`${doneCount}/${items.length} 已完成`;
  list.innerHTML=items.map(entry=>{const done=appStorage.getItem(recurringDutyCompletionKey(dateKey,entry.id))==='true',cycle=getKnowledgeCycle(entry).match(/每(?:週|月)[^｜；;]*/)?.[0]||'固定勤務';return `<div class="recurring-duty-item ${done?'done':''}"><input type="checkbox" ${done?'checked':''} aria-label="${escapeStoreHTML(entry.title)}完成狀態" onchange="toggleRecurringDuty('${entry.id}',this.checked)"><div class="recurring-duty-main"><b>${done?'✓ ':''}${escapeStoreHTML(entry.title)}</b><small>${escapeStoreHTML(cycle)}・${escapeStoreHTML(entry.shift||'全天')}${entry.stores?.length?`・${escapeStoreHTML(entry.stores.map(getShortStoreName).join('、'))}`:''}</small></div><button class="recurring-duty-open" onclick="openRecurringDuty('${entry.id}')">查看內容</button></div>`;}).join('');
}
function toggleRecurringDuty(id,checked){const key=recurringDutyCompletionKey(formatDateISO(new Date()),id);appStorage.setItem(key,checked?'true':'false');markCloudPending();renderRecurringDutyHome();showToast(checked?'✅ 已完成今日固定勤務。':'↩️ 已恢復為待處理。');}
function openRecurringDuty(id){const entry=getKnowledgeEntries().find(x=>x.id===id);if(!entry)return;activeKnowledgeCategory='全部';switchMainTab('knowledge-tab',navButtonFor('knowledge-tab'));const search=document.getElementById('knowledge-search');if(search)search.value=entry.title;renderKnowledgeBase();setTimeout(()=>document.getElementById('knowledge-list')?.scrollIntoView({behavior:'smooth',block:'start'}),50);}
function populateKnowledgeCategorySelect(selected=''){const select=document.getElementById('knowledge-category');if(!select)return;let categories=getKnowledgeCategories();if(selected&&!categories.includes(selected))categories=[selected,...categories];select.innerHTML=categories.map(x=>`<option value="${escapeStoreHTML(x)}">${escapeStoreHTML(x)}</option>`).join('');select.value=selected||categories[0]||'未分類';}
function openKnowledgeEditor(id=''){const e=getKnowledgeEntries().find(x=>x.id===id);document.getElementById('knowledge-edit-id').value=e?.id||'';document.getElementById('knowledge-editor-title').textContent=e?'編輯勤務資料':'新增勤務資料';document.getElementById('knowledge-title').value=e?.title||'';populateKnowledgeCategorySelect(e?.category||'SOP 作業流程');document.getElementById('knowledge-shift').value=e?.shift||'全天';document.getElementById('knowledge-priority').value=e?.priority||'一般';document.getElementById('knowledge-version-date').value=e?.versionDate||formatDateISO(new Date());document.getElementById('knowledge-keywords').value=(e?.keywords||[]).join(', ');document.getElementById('knowledge-note').value=e?.note||'';document.getElementById('knowledge-layout-points').value=(e?.points||[]).join('\n');editingKnowledgeImage=e?.image||'';editingKnowledgeImageRef=e?.imageRef||'';editingKnowledgeContentType=e?.contentType||'steps';knowledgeStepDraft=(e?.steps||[{text:'',timing:''}]).map(x=>({...x}));renderKnowledgeStorePicker(e?.stores||[]);renderKnowledgeStepEditor();setKnowledgeContentType(editingKnowledgeContentType);updateKnowledgeImageStatus();document.getElementById('knowledge-editor-modal').classList.add('active');}
function setKnowledgeContentType(type){editingKnowledgeContentType=type==='layout-map'?'layout-map':'steps';document.getElementById('knowledge-steps-fields').hidden=editingKnowledgeContentType!=='steps';document.getElementById('knowledge-layout-fields').hidden=editingKnowledgeContentType!=='layout-map';document.getElementById('knowledge-mode-steps').classList.toggle('active',editingKnowledgeContentType==='steps');document.getElementById('knowledge-mode-layout').classList.toggle('active',editingKnowledgeContentType==='layout-map');document.getElementById('knowledge-image-label').textContent=editingKnowledgeContentType==='layout-map'?'位置配置圖（必要）':'原始照片（選填，收合保存)';updateKnowledgeImageStatus();}
function closeKnowledgeEditor(){document.getElementById('knowledge-editor-modal')?.classList.remove('active');document.getElementById('knowledge-image-file').value='';}
function renderKnowledgeStorePicker(selected=[]){const c=document.getElementById('knowledge-store-picker'),ids=selected.map(getStoreNameIdentity);c.innerHTML=`<div class="multi-actions"><button onclick="setKnowledgeStores(true)">全選</button><button onclick="setKnowledgeStores(false)">取消全選</button><label style="display:flex;align-items:center;gap:5px;margin:0;"><input id="knowledge-all-stores" type="checkbox" style="width:auto;margin:0;" ${selected.length?'':'checked'} onchange="toggleKnowledgeAllStores()"> 所有門市</label><input id="knowledge-store-search" placeholder="搜尋門市" oninput="filterKnowledgeStores()" style="flex:1;min-width:100px;margin:0;padding:5px;"><span class="count" id="knowledge-store-count"></span></div><div class="multi-options" id="knowledge-store-options">${storesData.map(s=>`<label data-store="${escapeStoreHTML(s.name.toLowerCase())}"><input type="checkbox" value="${escapeStoreHTML(s.name)}" ${ids.includes(getStoreNameIdentity(s.name))?'checked':''} onchange="updateKnowledgeStoreCount()"> ${escapeStoreHTML(s.name)}</label>`).join('')}</div>`;updateKnowledgeStoreCount();}
function setKnowledgeStores(checked){document.querySelectorAll('#knowledge-store-options input').forEach(x=>{if(x.closest('label').style.display!=='none')x.checked=checked;});document.getElementById('knowledge-all-stores').checked=false;updateKnowledgeStoreCount();}
function toggleKnowledgeAllStores(){if(document.getElementById('knowledge-all-stores').checked)document.querySelectorAll('#knowledge-store-options input').forEach(x=>x.checked=false);updateKnowledgeStoreCount();}
function updateKnowledgeStoreCount(){const inputs=[...document.querySelectorAll('#knowledge-store-options input')],count=inputs.filter(x=>x.checked).length,out=document.getElementById('knowledge-store-count');if(count)document.getElementById('knowledge-all-stores').checked=false;if(out)out.textContent=count?`已選 ${count}／${inputs.length} 間`:'所有門市';}
function filterKnowledgeStores(){const q=(document.getElementById('knowledge-store-search')?.value||'').toLowerCase();document.querySelectorAll('#knowledge-store-options label').forEach(x=>x.style.display=!q||x.dataset.store.includes(q)?'flex':'none');}
function renderKnowledgeStepEditor(){document.getElementById('knowledge-step-editor').innerHTML=knowledgeStepDraft.map((s,i)=>`<div class="sop-step-editor"><b>${i+1}</b><div><input value="${escapeStoreHTML(s.text)}" placeholder="步驟內容" oninput="knowledgeStepDraft[${i}].text=this.value"><input value="${escapeStoreHTML(s.timing||'')}" placeholder="時效（選填）" oninput="knowledgeStepDraft[${i}].timing=this.value" style="margin-top:4px;"></div><button onclick="removeKnowledgeStep(${i})">✕</button></div>`).join('');}
function addKnowledgeStep(){knowledgeStepDraft.push({text:'',timing:''});renderKnowledgeStepEditor();}
function removeKnowledgeStep(i){knowledgeStepDraft.splice(i,1);if(!knowledgeStepDraft.length)knowledgeStepDraft.push({text:'',timing:''});renderKnowledgeStepEditor();}
function handleKnowledgeImage(event){const f=event.target.files?.[0];if(!f)return;const status=document.getElementById('knowledge-image-status');if(status)status.textContent=isV82HeicFile(f)?'HEIC 轉換 JPEG 中…':'圖片壓縮中…';compressV82Photo(f,1400,.82).then(async({blob,preview})=>{editingKnowledgeImage=preview;editingKnowledgeImageRef='';updateKnowledgeImageStatus('uploading');try{const path=await uploadV82PhotoBlob(blob,'sop');V82_PHOTO_URL_CACHE.set(path,preview);editingKnowledgeImage='';editingKnowledgeImageRef=`storage:${path}`;updateKnowledgeImageStatus('cloud')}catch(error){console.warn(error);const message=formatV82PhotoError(error);updateKnowledgeImageStatus('local',message);showToast('⚠️ 雲端上傳失敗，已保留本機 JPEG。',5000)}}).catch(error=>{if(status)status.textContent='照片處理失敗：'+error.message;showToast('無法處理這張圖片：'+error.message,5000)});}
function updateKnowledgeImageStatus(mode='',detail=''){const e=document.getElementById('knowledge-image-status'),has=editingKnowledgeImage||editingKnowledgeImageRef;if(!e)return;const cloud=String(editingKnowledgeImageRef).startsWith('storage:'),errorHtml=detail?`<details class="v82-upload-error" open><summary>雲端上傳失敗，照片目前只在本機</summary><code>${escapeStoreHTML(detail)}</code></details>`:'';e.innerHTML=has?`${mode==='uploading'?'JPEG 上傳私有雲端中…':cloud?'☁️ 已轉為 JPEG 並存入私有雲端':'💾 已轉為 JPEG，暫存本機'} <button onclick="editingKnowledgeImage='';editingKnowledgeImageRef='';updateKnowledgeImageStatus()">移除照片</button>${errorHtml}`:`尚未附加${editingKnowledgeContentType==='layout-map'?'配置圖':'照片'}`;}
function saveKnowledgeEntry(){const title=document.getElementById('knowledge-title').value.trim();if(!title)return showToast('請輸入標題。');if(editingKnowledgeContentType==='layout-map'&&!editingKnowledgeImage&&!editingKnowledgeImageRef)return showToast('位置配置圖模式必須附加圖片。');const id=document.getElementById('knowledge-edit-id').value||`kb-${Date.now()}`,items=getKnowledgeEntries(),old=items.find(x=>x.id===id),entry={id,title,contentType:editingKnowledgeContentType,category:document.getElementById('knowledge-category').value,shift:document.getElementById('knowledge-shift').value,stores:[...document.querySelectorAll('#knowledge-store-options input:checked')].map(x=>x.value),priority:document.getElementById('knowledge-priority').value,versionDate:document.getElementById('knowledge-version-date').value,keywords:document.getElementById('knowledge-keywords').value.split(/[,，]/).map(x=>x.trim()).filter(Boolean),note:document.getElementById('knowledge-note').value.trim(),points:document.getElementById('knowledge-layout-points').value.split(/\n/).map(x=>x.trim()).filter(Boolean),pinned:old?.pinned||false,image:editingKnowledgeImage,imageRef:editingKnowledgeImageRef,steps:knowledgeStepDraft.map(x=>({text:x.text.trim(),timing:(x.timing||'').trim()})).filter(x=>x.text),updatedAt:new Date().toISOString()};const index=items.findIndex(x=>x.id===id);index>=0?items.splice(index,1,entry):items.unshift(entry);try{saveKnowledgeEntries(items);}catch(_){return showToast('圖片容量過大，請移除或改用較小圖片。',3500);}closeKnowledgeEditor();renderKnowledgeBase();showToast('✅ 勤務資料已儲存。');}
let knowledgeViewerState={scale:1,x:0,y:0,startX:0,startY:0,dragging:false,pinchDistance:0,pinchScale:1};
function applyKnowledgeViewerTransform(){const img=document.getElementById('knowledge-viewer-image'),s=knowledgeViewerState;if(img)img.style.transform=`translate(calc(-50% + ${s.x}px),calc(-50% + ${s.y}px)) scale(${s.scale})`;}
function resetKnowledgeViewer(){knowledgeViewerState={...knowledgeViewerState,scale:1,x:0,y:0,dragging:false,pinchDistance:0,pinchScale:1};applyKnowledgeViewerTransform();}
function changeKnowledgeViewerZoom(delta){knowledgeViewerState.scale=Math.max(.5,Math.min(5,knowledgeViewerState.scale+delta));applyKnowledgeViewerTransform();}
function openKnowledgeImageViewer(id){const e=getKnowledgeEntries().find(x=>x.id===id),image=resolveKnowledgeImage(e);if(!image)return showToast('這筆資料尚未附加配置圖。');document.getElementById('knowledge-viewer-title').textContent=e.title;document.getElementById('knowledge-viewer-image').src=image;document.getElementById('knowledge-image-viewer').classList.add('active');resetKnowledgeViewer();}
function closeKnowledgeImageViewer(){document.getElementById('knowledge-image-viewer').classList.remove('active');}
(()=>{const stage=document.getElementById('knowledge-viewer-stage');if(!stage)return;stage.addEventListener('wheel',e=>{e.preventDefault();changeKnowledgeViewerZoom(e.deltaY<0?.2:-.2);},{passive:false});stage.addEventListener('pointerdown',e=>{knowledgeViewerState.dragging=true;knowledgeViewerState.startX=e.clientX-knowledgeViewerState.x;knowledgeViewerState.startY=e.clientY-knowledgeViewerState.y;stage.setPointerCapture(e.pointerId);stage.classList.add('dragging');});stage.addEventListener('pointermove',e=>{if(!knowledgeViewerState.dragging)return;knowledgeViewerState.x=e.clientX-knowledgeViewerState.startX;knowledgeViewerState.y=e.clientY-knowledgeViewerState.startY;applyKnowledgeViewerTransform();});stage.addEventListener('pointerup',()=>{knowledgeViewerState.dragging=false;stage.classList.remove('dragging');});stage.addEventListener('touchstart',e=>{if(e.touches.length===2){knowledgeViewerState.pinchDistance=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);knowledgeViewerState.pinchScale=knowledgeViewerState.scale;}},{passive:true});stage.addEventListener('touchmove',e=>{if(e.touches.length===2&&knowledgeViewerState.pinchDistance){const d=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);knowledgeViewerState.scale=Math.max(.5,Math.min(5,knowledgeViewerState.pinchScale*d/knowledgeViewerState.pinchDistance));applyKnowledgeViewerTransform();}},{passive:true});})();
function toggleKnowledgePin(id){const items=getKnowledgeEntries(),e=items.find(x=>x.id===id);if(!e)return;e.pinned=!e.pinned;saveKnowledgeEntries(items);renderKnowledgeBase();}
function duplicateKnowledgeEntry(id){const items=getKnowledgeEntries(),e=items.find(x=>x.id===id);if(!e)return;items.unshift({...e,id:`kb-${Date.now()}`,title:`${e.title}（副本）`,pinned:false,steps:(e.steps||[]).map(x=>({...x}))});saveKnowledgeEntries(items);renderKnowledgeBase();showToast('已建立 SOP 副本。');}
async function deleteKnowledgeEntry(id){const items=getKnowledgeEntries(),entry=items.find(x=>x.id===id);if(!await showAppConfirm({title:'刪除勤務資料',message:'此筆勤務資料及其私有雲端照片將被刪除。',confirmText:'確定刪除',danger:true,icon:'⚠️'}))return;const ref=String(entry?.imageRef||'');if(ref.startsWith('storage:')){try{await deleteV82PhotoObject(ref.slice(8))}catch(error){return showToast('雲端照片刪除失敗，已停止刪除資料：'+error.message,4500)}}saveKnowledgeEntries(items.filter(x=>x.id!==id));renderKnowledgeBase();showToast('已刪除勤務資料。');}

// v7.1.5：批次貼上固定任務，支援全形／半形分隔符；有錯誤列時不允許建立。
let knowledgeBulkDraft=[];
function openKnowledgeBulkImport(){knowledgeBulkDraft=[];document.getElementById('knowledge-bulk-text').value='';document.getElementById('knowledge-bulk-stores').value='';document.getElementById('knowledge-bulk-preview').innerHTML='';document.getElementById('knowledge-bulk-summary').textContent='';document.getElementById('knowledge-bulk-confirm').style.display='none';document.getElementById('knowledge-bulk-modal').classList.add('active');}
function closeKnowledgeBulkImport(){document.getElementById('knowledge-bulk-modal')?.classList.remove('active');}
function normalizeBulkShift(value){const v=String(value||'').trim();if(/^早(?:班)?$/.test(v))return'早班';if(/^晚(?:班)?$/.test(v))return'晚班';if(v==='全天'||v==='全日')return'全天';return'';}
function previewKnowledgeBulkImport(){const lines=document.getElementById('knowledge-bulk-text').value.split(/\n/).map(x=>x.trim()).filter(Boolean);knowledgeBulkDraft=lines.map((line,index)=>{const parts=line.split(/[｜|]/).map(x=>x.trim());const title=parts[0]||'',cycle=parts[1]||'',shift=normalizeBulkShift(parts[2]);return{index:index+1,line,title,cycle,shift,valid:Boolean(title&&cycle&&shift),error:!title?'缺少項目':!cycle?'缺少週期':!shift?'班別須為早班、晚班或全天':''};});const invalid=knowledgeBulkDraft.filter(x=>!x.valid).length;document.getElementById('knowledge-bulk-summary').textContent=`解析 ${knowledgeBulkDraft.length} 筆${invalid?`・${invalid} 筆需修正`:'・全部可建立'}`;document.getElementById('knowledge-bulk-preview').innerHTML=knowledgeBulkDraft.map(x=>`<div class="bulk-preview-item ${x.valid?'':'invalid'}"><b>${x.index}. ${escapeStoreHTML(x.title||'未填項目')}</b><br>${escapeStoreHTML(x.cycle||'未填週期')}・${escapeStoreHTML(x.shift||x.error)}</div>`).join('');document.getElementById('knowledge-bulk-confirm').style.display=knowledgeBulkDraft.length&&!invalid?'block':'none';}
function confirmKnowledgeBulkImport(){if(!knowledgeBulkDraft.length||knowledgeBulkDraft.some(x=>!x.valid))return showToast('請先修正解析錯誤。');const category=(document.getElementById('knowledge-bulk-category').value||'週／月固定任務').trim(),stores=document.getElementById('knowledge-bulk-stores').value.split(/[／/、,，\n]/).map(x=>x.trim()).filter(Boolean).map(matchStoreName),items=getKnowledgeEntries(),now=Date.now(),versionDate=formatDateISO(new Date());knowledgeBulkDraft.slice().reverse().forEach((x,n)=>items.unshift({id:`kb-bulk-${now}-${n}`,title:x.title,contentType:'steps',category,shift:x.shift,stores,priority:'一般',versionDate,keywords:[x.cycle,x.shift,x.title,/每週/.test(x.cycle)?'週執行':'月執行'],note:`${x.cycle}執行`,points:[],pinned:false,image:'',imageRef:'',steps:[{text:`執行${x.title}`,timing:x.cycle},{text:'確認完成並記錄異常',timing:''}],updatedAt:new Date().toISOString()}));saveKnowledgeEntries(items);const categories=getKnowledgeCategories();if(!categories.includes(category)){categories.push(category);saveKnowledgeCategories(categories);}closeKnowledgeBulkImport();renderKnowledgeBase();showToast(`✅ 已批次建立 ${knowledgeBulkDraft.length} 筆固定任務 SOP。`,3800);}

// v7.0.0 用途：提供分類新增與刪除；刪除仍在使用的分類時，資料改列「未分類」而不會被刪除。
function openKnowledgeCategoryManager(){renderKnowledgeCategoryManager();document.getElementById('knowledge-category-modal')?.classList.add('active');}
function closeKnowledgeCategoryManager(){document.getElementById('knowledge-category-modal')?.classList.remove('active');renderKnowledgeBase();}
function renderKnowledgeCategoryManager(){const box=document.getElementById('knowledge-category-list');if(!box)return;const entries=getKnowledgeEntries(),categories=getKnowledgeCategories();box.innerHTML=categories.map(name=>{const count=entries.filter(x=>x.category===name).length;return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 2px;border-bottom:1px solid var(--ops-border);"><span style="font-weight:800;">${escapeStoreHTML(name)} <small style="color:var(--ops-muted);">${count} 筆</small></span><button onclick="deleteKnowledgeCategory(decodeURIComponent('${encodeURIComponent(name)}'))" style="background:#c62828;color:#fff;">刪除</button></div>`;}).join('');}
function addKnowledgeCategory(){const input=document.getElementById('knowledge-new-category'),name=(input?.value||'').trim();if(!name)return showToast('請輸入分類名稱。');if(name==='全部')return showToast('「全部」是系統篩選名稱，不能作為分類。');const categories=getKnowledgeCategories();if(categories.includes(name))return showToast('此分類已存在。');categories.push(name);saveKnowledgeCategories(categories);input.value='';renderKnowledgeCategoryManager();renderKnowledgeFilters();showToast('已新增分類。');}
async function deleteKnowledgeCategory(name){const categories=getKnowledgeCategories();if(categories.length<=1)return showToast('至少需要保留一個分類。');const used=getKnowledgeEntries().filter(x=>x.category===name).length;if(!await showAppConfirm({title:'刪除勤務分類',message:used?`「${name}」目前有 ${used} 筆資料。刪除分類後，資料會移到「未分類」。`:`即將刪除分類「${name}」。`,confirmText:'確定刪除',danger:true,icon:'⚠️'}))return;let next=categories.filter(x=>x!==name);const entries=getKnowledgeEntries();if(used){entries.forEach(x=>{if(x.category===name)x.category='未分類';});saveKnowledgeEntries(entries);if(!next.includes('未分類'))next.push('未分類');}saveKnowledgeCategories(next);if(activeKnowledgeCategory===name)activeKnowledgeCategory='全部';renderKnowledgeCategoryManager();renderKnowledgeBase();showToast('分類已刪除，勤務資料仍保留。');}

/* v7.0.0 異常與交接：保存最小必要欄位；未排除事件會在首頁與健康檢查提示，正式空間可進既有雲端／JSON 備份。 */
const INCIDENT_KEY='shopee_v7_incidents';
function getIncidents(){try{return JSON.parse(appStorage.getItem(INCIDENT_KEY)||'[]');}catch(e){return[];}}
function saveIncidents(items){appStorage.setItem(INCIDENT_KEY,JSON.stringify(items));markCloudPending();renderDutyCommand(getTodayLocationsForV7());}
function getTodayLocationsForV7(){const s=JSON.parse(appStorage.getItem('shopee_user_schedule')||'{}');return getParsedLocations(s[formatDateISO(new Date())]);}
function openIncidentEditor(){const locations=getTodayLocationsForV7(),index=locations.length?getActiveDutyStoreIndex(locations):0;document.getElementById('incident-store').value=locations[index]||document.getElementById('shopName')?.value||'';renderIncidentList();document.getElementById('incident-editor').style.display='block';document.getElementById('incident-modal').classList.add('active');}
function openIncidentList(){renderIncidentList();document.getElementById('incident-editor').style.display='none';document.getElementById('incident-modal').classList.add('active');}
function closeIncidentModal(){document.getElementById('incident-modal')?.classList.remove('active');}
function saveIncident(){const store=document.getElementById('incident-store').value.trim(),note=document.getElementById('incident-note').value.trim();if(!store||!note)return showToast('請填寫門市與異常說明。');const items=getIncidents();items.unshift({id:`incident-${Date.now()}`,store,type:document.getElementById('incident-type').value,note,handover:document.getElementById('incident-handover').checked,resolved:false,createdAt:new Date().toISOString()});saveIncidents(items);document.getElementById('incident-note').value='';renderIncidentList();showToast('✅ 異常已記錄。');}
function toggleIncidentResolved(id){saveIncidents(getIncidents().map(x=>x.id===id?{...x,resolved:!x.resolved,resolvedAt:!x.resolved?new Date().toISOString():null}:x));renderIncidentList();}
async function deleteIncident(id){if(!await showAppConfirm({title:'刪除異常紀錄',message:'此筆異常與交接紀錄將被刪除。',confirmText:'確定刪除',danger:true,icon:'⚠️'}))return;saveIncidents(getIncidents().filter(x=>x.id!==id));renderIncidentList();}
function renderIncidentList(){const box=document.getElementById('incident-list');if(!box)return;const items=getIncidents();box.innerHTML=items.length?items.map(x=>`<div class="incident-item ${x.resolved?'':'open'}"><b>${x.resolved?'✅':'⚠️'} ${escapeStoreHTML(x.store)}・${escapeStoreHTML(x.type)}</b><div style="font-size:12px;line-height:1.6;margin:5px 0;">${escapeStoreHTML(x.note)}</div><small style="color:var(--ops-muted);">${new Date(x.createdAt).toLocaleString('zh-TW')}${x.handover?'・需交接':''}</small><div style="display:flex;gap:6px;margin-top:7px;"><button onclick="toggleIncidentResolved('${x.id}')">${x.resolved?'恢復未處理':'標記已排除'}</button><button onclick="deleteIncident('${x.id}')" style="background:#c62828;color:#fff;">刪除</button></div></div>`).join(''):'<div style="color:var(--ops-muted);font-size:12px;padding:10px 0;">目前沒有異常紀錄。</div>';}

/* v7.0.0 資料健康檢查：只讀取現有資料並提出可理解提示，不自動刪除或覆寫任何使用者資料。 */
function runDataHealthCheck(){const box=document.getElementById('health-check-list');if(!box)return;const issues=[],schedule=JSON.parse(appStorage.getItem('shopee_user_schedule')||'{}'),known=new Set(storesData.map(x=>getStoreNameIdentity(x.name)));Object.entries(schedule).forEach(([date,day])=>{if(!day||day.isOff)return;getParsedLocations(day).forEach(loc=>{if(!known.has(getStoreNameIdentity(matchStoreName(loc))))issues.push(`班表 ${date} 引用了未建檔門市：${getShortStoreName(loc)}`);});});const qr=getPaperQrGroups();if(qr.some(x=>!(x.stores||[]).length))issues.push('有 QR 尚未綁定任何門市。');const vault=getDeviceVaultData();if(Object.keys(vault).some(k=>k!==GLOBAL_VAULT_STORE&&!known.has(k)))issues.push('設備資料包含已不存在的門市綁定。');const open=getIncidents().filter(x=>!x.resolved);if(open.length)issues.push(`尚有 ${open.length} 件異常未排除。`);if(appStorage.getItem('shopee_cloud_pending')==='true')issues.push('本機有尚未同步到雲端的變更。');box.innerHTML=(issues.length?issues:['資料關聯、同步狀態與異常紀錄目前正常。']).map((x,i)=>`<div class="health-row"><span>${issues.length?'⚠️':'✅'}</span><span>${escapeStoreHTML(x)}</span></div>`).join('');}

let appConfirmResolver = null;
function closeAppConfirm(result) {
  const modal = document.getElementById('app-confirm-modal');
  if (!modal || !appConfirmResolver) return;
  const resolve = appConfirmResolver;
  appConfirmResolver = null;
  modal.classList.remove('active');
  document.removeEventListener('keydown', handleAppConfirmKeydown);
  resolve(Boolean(result));
}
function handleAppConfirmKeydown(event) {
  if (event.key === 'Escape') closeAppConfirm(false);
}
function showAppConfirm({title='請確認操作', message='', confirmText='確定', cancelText='取消', danger=false, icon='?' } = {}) {
  const modal = document.getElementById('app-confirm-modal');
  if (!modal) return Promise.resolve(false);
  if (appConfirmResolver) closeAppConfirm(false);
  document.getElementById('app-confirm-title').textContent = title;
  document.getElementById('app-confirm-message').textContent = message;
  document.getElementById('app-confirm-icon').textContent = icon;
  document.getElementById('app-confirm-ok').textContent = confirmText;
  document.getElementById('app-confirm-cancel').textContent = cancelText;
  document.getElementById('app-confirm-card').classList.toggle('danger', Boolean(danger));
  modal.classList.add('active');
  document.addEventListener('keydown', handleAppConfirmKeydown);
  return new Promise(resolve => {
    appConfirmResolver = resolve;
    const ok = document.getElementById('app-confirm-ok');
    const cancel = document.getElementById('app-confirm-cancel');
    ok.onclick = () => closeAppConfirm(true);
    cancel.onclick = () => closeAppConfirm(false);
    modal.onclick = event => { if (event.target === modal) closeAppConfirm(false); };
    setTimeout(() => cancel.focus(), 0);
  });
}

/* v7.1.11 臨時支援資料：新增只選科目；unlockAll 僅能在支援勤務管理的編輯模式事後調整。 */
const SUPPORT_DUTY_KEY='shopee_v71_support_duties';
function getSupportDuties(){try{const rows=JSON.parse(appStorage.getItem(SUPPORT_DUTY_KEY)||'[]');return Array.isArray(rows)?rows:[];}catch(_){return[];}}
function saveSupportDuties(rows){appStorage.setItem(SUPPORT_DUTY_KEY,JSON.stringify(rows));markCloudPending();renderSupportDutyList();renderActiveSupportDuty();}
function getCurrentDutyStore(){const locations=getTodayLocationsForV7(),index=locations.length?getActiveDutyStoreIndex(locations):0;return locations[index]||document.getElementById('shopName')?.value||'';}
function openQuickSupportDuty(){openSupportDutyEditor('');}
function supportTasksToSubjects(tasks){const map={'上架正物流':['c5'],'打包正物流':['c8'],'HD上架':['c14'],'NDD打包':['c5','c8'],'FBS打包':['c8'],'其他':[]};return [...new Set((tasks||[]).flatMap(task=>map[task]||[]))];}
function getSupportDutySubjects(row){return row?.unlockAll?['c3','c4','c5','c6','c8','c9','c10','c11','c12','c14','c15']:[...new Set(row?.subjects||supportTasksToSubjects(row?.tasks||[]))];}
function toggleSupportOtherInput(){const checked=[...document.querySelectorAll('#support-duty-tasks input:checked')].some(x=>x.value==='其他'),wrap=document.getElementById('support-duty-other-wrap'),input=document.getElementById('support-duty-other');if(wrap)wrap.style.display=checked?'block':'none';if(!checked&&input)input.value='';}
function openSupportDutyEditor(id=''){
  const row=getSupportDuties().find(x=>x.id===id)||{};
  document.getElementById('support-duty-id').value=row.id||'';
  document.getElementById('support-duty-date').value=row.date||formatDateISO(new Date());
  document.getElementById('support-duty-store').value=row.store||'';
  document.getElementById('support-duty-other').value=row.other||'';
  const selectedSubjects=new Set(Array.isArray(row.subjects)&&row.subjects.length?row.subjects:supportTasksToSubjects(row.tasks||[]));
  const hasOther=(row.tasks||[]).includes('其他')||Boolean(row.other);
  document.querySelectorAll('#support-duty-tasks input').forEach(x=>x.checked=x.value==='其他'?hasOther:selectedSubjects.has(x.value));
  const isEditing=Boolean(id),unlockWrap=document.getElementById('support-duty-unlock-wrap'),unlockInput=document.getElementById('support-duty-unlock-all');
  if(unlockWrap)unlockWrap.style.display=isEditing?'flex':'none';
  if(unlockInput)unlockInput.checked=isEditing&&Boolean(row.unlockAll);
  toggleSupportOtherInput();
  document.getElementById('support-duty-modal-title').textContent=id?'🤝 編輯臨時支援':'🤝 新增臨時支援';
  document.getElementById('support-duty-save-btn').textContent=id?'儲存並同步回報':'加入勤務並前往回報';
  document.getElementById('support-duty-modal').classList.add('active');
}
function closeSupportDutyEditor(){document.getElementById('support-duty-modal')?.classList.remove('active');}
function saveSupportDuty(){
  const id=document.getElementById('support-duty-id').value||`support-${Date.now()}`,date=document.getElementById('support-duty-date').value,store=document.getElementById('support-duty-store').value.trim();
  const checked=[...document.querySelectorAll('#support-duty-tasks input:checked')];
  const subjects=checked.filter(x=>x.value!=='其他').map(x=>x.value);
  const tasks=checked.map(x=>x.dataset.label||x.value);
  // 新增模式不得把「選取全部科目」誤當成跨班別解鎖；只有既有管理紀錄可切換解鎖。
  const isEditing=Boolean(document.getElementById('support-duty-id').value),unlockAll=isEditing&&Boolean(document.getElementById('support-duty-unlock-all')?.checked);
  if(!date||!store||(!subjects.length&&!unlockAll&&!tasks.includes('其他')))return showToast('⚠️ 請填寫日期、支援門市並至少選一個科目，或解鎖全部表單。');
  const other=document.getElementById('support-duty-other').value.trim();
  if(tasks.includes('其他')&&!other)return showToast('⚠️ 已勾選「其他」，請填寫支援內容。');
  const old=getSupportDuties().find(x=>x.id===id)||{};
  const canonicalStore=matchStoreName(store)||store;
  const row={id,date,store:canonicalStore,sourceStore:old.sourceStore||getCurrentDutyStore(),tasks,other,subjects,unlockAll,status:'待回報',updatedAt:new Date().toISOString()};
  const rows=getSupportDuties(),index=rows.findIndex(x=>x.id===id); if(index>=0)rows[index]=row;else rows.unshift(row); saveSupportDuties(rows);closeSupportDutyEditor();showToast('✅ 支援勤務已儲存。');
  addSupportDutyToScheduleAndReport(row, old);
}
function addSupportDutyToScheduleAndReport(row, old={}){
  const schedule=JSON.parse(appStorage.getItem('shopee_user_schedule')||'{}'),day=schedule[row.date]||{loc:'',supportLocs:[],t1:'',isOff:false};
  day.supportLocs=Array.isArray(day.supportLocs)?day.supportLocs:[];
  const oldIdentity=scheduleStoreIdentity(old.store||''),identity=scheduleStoreIdentity(row.store);
  if(old.date&&old.date!==row.date){const oldDay=schedule[old.date];if(oldDay){oldDay.supportLocs=(oldDay.supportLocs||[]).filter(x=>scheduleStoreIdentity(x)!==oldIdentity);schedule[old.date]=oldDay;}}
  day.supportLocs=day.supportLocs.filter(x=>!oldIdentity||scheduleStoreIdentity(x)!==oldIdentity);
  const exists=getScheduleLocationsWithoutRouteOrder(day).some(x=>scheduleStoreIdentity(x)===identity);
  if(!exists)day.supportLocs.push(row.store);
  day.isOff=false;schedule[row.date]=day;appStorage.setItem('shopee_user_schedule',JSON.stringify(schedule));
  if(row.date===formatDateISO(new Date())){
    currentSelectedDayKey=row.date;syncCurrentDayScheduleToReportDraft({silent:true,stayOnCurrentTab:true});
    const keys=getWorkingDraftKeys();let targetIndex=-1;
    keys.forEach((key,i)=>{try{const draft=JSON.parse(appStorage.getItem('shopee_report_'+key)||'{}');if(scheduleStoreIdentity(draft.shopName)===identity)targetIndex=i;}catch(_){}});
    if(targetIndex>=0){const key=`shopee_report_draft_${targetIndex+1}`,draft=JSON.parse(appStorage.getItem(key)||'{}');draft._supportDutyId=row.id;draft._supportTasks=row.tasks;draft._supportSubjects=row.subjects;draft._supportOther=row.other;draft._supportUnlockAll=Boolean(row.unlockAll);appStorage.setItem(key,JSON.stringify(draft));currentDraftKey=key;saveDailyDraftSnapshot(row.date,true);switchMainTab('report-tab',navButtonFor('report-tab'));loadData(false);updateDraftLabels();renderTodayDashboard();}
  } else {loadWeekSchedule();renderMonthView();renderDayView();}
  syncScheduleToDrive();showToast(`✅ ${getShortStoreName(row.store)} 已加入 ${row.date} 班表與回報區。`,4200);
}
async function deleteSupportDuty(id){if(!await showAppConfirm({title:'刪除支援管理紀錄',message:'將刪除此筆管理紀錄；已加入班表或已填寫的正式回報不會被誤刪，可另由門市卡的「移除」處理。',confirmText:'刪除管理紀錄',danger:true,icon:'⚠️'}))return;saveSupportDuties(getSupportDuties().filter(x=>x.id!==id));showToast('🗑️ 支援管理紀錄已刪除，班表與正式回報保留。');}
function renderSupportDutyList(){const box=document.getElementById('support-duty-list');if(!box)return;const rows=getSupportDuties().slice().sort((a,b)=>String(b.date).localeCompare(String(a.date)));box.innerHTML=rows.length?rows.map(x=>`<div class="support-record"><b>🤝 ${escapeStoreHTML(x.date)}｜${escapeStoreHTML(matchStoreName(x.store)||x.store)}</b><div style="font-size:12px;line-height:1.6;"><b>${x.unlockAll?'🔓 已臨時解鎖全部欄位':'指定科目'}</b>｜${escapeStoreHTML((x.tasks||[]).join('、')||'尚未指定')}</div>${x.other?`<small>其他：${escapeStoreHTML(x.other)}</small>`:''}<div style="margin-top:6px;display:flex;gap:6px;"><button onclick="openSupportReport('${x.id}')">前往回報</button><button onclick="openSupportDutyEditor('${x.id}')">編輯科目／解鎖</button><button onclick="deleteSupportDuty('${x.id}')" style="background:#c62828;color:#fff;">刪除</button></div></div>`).join(''):'<div style="color:var(--ops-muted);font-size:12px;padding:12px 0;">尚無臨時支援勤務。</div>';}
function openSupportReport(id){const row=getSupportDuties().find(x=>x.id===id);if(!row)return;if(row.date!==formatDateISO(new Date())){loadReportDate(row.date);showToast('📅 已切換到支援日期，請選擇該門市回報。');return;}addSupportDutyToScheduleAndReport(row,row);}
function renderActiveSupportDuty(){
  const card=document.getElementById('support-live-card'),reportBtn=document.getElementById('report-quick-support-btn');
  if(card){card.classList.remove('active');card.innerHTML='';}
  if(reportBtn)reportBtn.textContent='🤝 新增臨時支援';
}

/* v7.1.3 報表資料層：畫面、Excel、PDF 共用「基本資料＋逐筆明細」正式版型。 */
function getReportFilters(){const start=document.getElementById('report-start-date')?.value,end=document.getElementById('report-end-date')?.value,kind=document.getElementById('report-kind')?.value||'daily',scope=document.querySelector('input[name="reportScope"]:checked')?.value||'all',store=(document.getElementById('report-specific-store')?.value||'').trim(),shift=document.getElementById('report-shift')?.value||'',role=document.getElementById('report-role')?.value||'',state=document.getElementById('report-state')?.value||'',remainingOnly=Boolean(document.getElementById('report-remaining-only')?.checked),handoverOnly=Boolean(document.getElementById('report-handover-only')?.checked);return{start,end,kind,scope,store,shift,role,state,remainingOnly,handoverOnly};}
function reportStoreMatches(name,f){if(f.scope!=='specific')return true;const a=getStoreNameIdentity(name||''),b=getStoreNameIdentity(f.store||'');return Boolean(a&&b&&(a.includes(b)||b.includes(a)));}
function dateInReportRange(date,f){return Boolean(date&&f.start&&f.end&&date>=f.start&&date<=f.end);}
// RC19：報表引用照片索引與統計，不把私有影像本體直接塞入主資料表。
function getReportPhotoItems(date,store,shift=''){
  if(!window.V82_PHOTO_MODULE_READY)return[];
  const group=`${date}|${getStoreNameIdentity(store||'')}`,items=readV82ReportPhotos()[group]||[];
  return items.filter(item=>!shift||!item.shift||item.shift===shift);
}
function getReportPhotoFields(date,store,shift='',applicable=[]){
  const items=getReportPhotoItems(date,store,shift),counts={};
  items.forEach(item=>{const id=item.subjectId||'legacy';counts[id]=(counts[id]||0)+1;});
  const subjects=Object.entries(counts).map(([id,count])=>`${V82_SUBJECT_PHOTO_CONFIG[id]?.title||items.find(x=>(x.subjectId||'legacy')===id)?.subjectLabel||id}（${count}張）`);
  const required=(applicable||[]).filter(id=>V82_PHOTO_REQUIRED_SUBJECTS.has(id)),missing=required.filter(id=>(counts[id]||0)<v82RequiredPhotoCount(id,store));
  return {'照片狀態':items.length?'已附照片':'未附照片','照片張數':items.length,'照片科目':subjects.join('、')||'—','純拍照科目':required.length?(missing.length?`未完成：${missing.map(id=>V82_SUBJECT_PHOTO_CONFIG[id]?.title||id).join('、')}`:'已完成'):'不適用'};
}
function collectReportPhotoRows(f){
  if(!window.V82_PHOTO_MODULE_READY)return[];
  const rows=[];
  Object.entries(readV82ReportPhotos()).forEach(([group,items])=>{const split=group.indexOf('|'),date=split>=0?group.slice(0,split):'',storeId=split>=0?group.slice(split+1):'';if(!dateInReportRange(date,f))return;(items||[]).forEach(item=>{const store=matchStoreName(item.storeName||storeId)||item.storeName||storeId;if(!reportStoreMatches(store,f)||f.shift&&(item.shift||'')!==f.shift)return;rows.push({日期:item.date||date,門市:store,班別:item.shift||'',科目:item.subjectLabel||V82_SUBJECT_PHOTO_CONFIG[item.subjectId]?.title||item.subjectId||'舊版未分類',拍攝時間:item.createdAt?new Date(item.createdAt).toLocaleString('zh-TW',{hour12:false}):'',上傳者:item.by||''});});});
  return rows.sort((a,b)=>`${a.日期}${a.拍攝時間}`.localeCompare(`${b.日期}${b.拍攝時間}`));
}
function collectReportRows(f=getReportFilters()){
  const rows=[];
  if(f.kind==='support')getSupportDuties().filter(x=>dateInReportRange(x.date,f)&&reportStoreMatches(x.store,f)).forEach(x=>{const report=getDailyReportDrafts(x.date).find(d=>scheduleStoreIdentity(d.shopName)===scheduleStoreIdentity(x.store))||{},subjects=getSupportDutySubjects(x);rows.push({日期:x.date,門市:matchStoreName(x.store)||x.store,門市角色:'支援門市',工作:x.unlockAll?'全部科目（跨班別解鎖）':(x.tasks||[]).join('、'),其他內容:x.other||'',已確認科目:subjects.filter(id=>report._confirmedSubjects?.[id]).map(id=>dailyReportSubjects[id]?.title||id).join('、'),科目內容:subjects.map(id=>formatDailySubject(id,report)).filter(Boolean).join('\n')});});
  else if(f.kind==='schedule'){const schedule=JSON.parse(appStorage.getItem('shopee_user_schedule')||'{}');Object.entries(schedule).filter(([date])=>dateInReportRange(date,f)).forEach(([date,day])=>{const stores=getParsedLocations(day),supportIds=new Set((day.supportLocs||[]).flatMap(splitStoreLocationText).map(scheduleStoreIdentity));if(!stores.length&&day?.isOff)rows.push({日期:date,班別:'休假',勤務時間:'',門市:'休假',門市角色:'',路線:'',備註:day.note||''});stores.filter(x=>reportStoreMatches(x,f)).forEach(store=>rows.push({日期:date,班別:day.shift||'',勤務時間:[day.startTime,day.endTime].filter(Boolean).join('–'),門市:matchStoreName(store)||store,門市角色:supportIds.has(scheduleStoreIdentity(store))?'支援門市':'主要門市',路線:(day.routeOrder||[]).map(x=>getShortStoreName(matchStoreName(x)||x)).join(' → '),備註:day.note||''}));});}
  else if(f.kind==='incident')getIncidents().filter(x=>dateInReportRange((x.createdAt||'').slice(0,10),f)&&reportStoreMatches(x.store,f)).forEach(x=>rows.push({日期:(x.createdAt||'').slice(0,10),門市:matchStoreName(x.store)||x.store,類型:x.type,狀態:x.resolved?'已排除':'未排除',需交接:x.handover?'是':'否',說明:x.note||''}));
  else {let cur=new Date(`${f.start}T12:00:00`),end=new Date(`${f.end}T12:00:00`);while(cur<=end){const date=formatDateISO(cur);getDailyReportDrafts(date).filter(x=>reportStoreMatches(x.shopName,f)).forEach(data=>{const applicable=getApplicableSubjects(data.shopName,data.shift||'',{...data,_storeRuleDate:date});rows.push({日期:date,門市:matchStoreName(data.shopName)||data.shopName,門市角色:data._supportDutyId?'支援門市':'主要門市',班別:data.shift||'',類型:data._supportDutyId?'臨時支援':'完整巡店',支援工作:(data._supportTasks||[]).join('、'),其他內容:data._supportOther||'',已確認科目:applicable.filter(id=>data._confirmedSubjects?.[id]).map(id=>dailyReportSubjects[id]?.title||id).join('、'),科目內容:applicable.map(id=>formatDailySubject(id,data)).filter(Boolean).join('\n'),備註:data.note||data.remark||''});});cur.setDate(cur.getDate()+1);}}
  const filtered=rows.filter(row=>(!f.shift||String(row.班別||'').includes(f.shift))&&(!f.role||row.門市角色===f.role)&&(!f.state||row.狀態===f.state)&&(!f.remainingOnly||Boolean(String(row.剩餘滯留||'').trim()))&&(!f.handoverOnly||row.需交接==='是'));
  if(!['daily','support'].includes(f.kind))return filtered;
  return filtered.map(row=>{const draft=getDailyReportDrafts(row.日期).find(data=>scheduleStoreIdentity(data.shopName)===scheduleStoreIdentity(row.門市))||{},applicable=getApplicableSubjects(row.門市,row.班別||draft.shift||'',{...draft,_storeRuleDate:row.日期});return{...row,...getReportPhotoFields(row.日期,row.門市,row.班別||draft.shift||'',applicable)};});
}
function reportKindTitle(kind){return({daily:'每日工作日報',support:'支援勤務報表',schedule:'班表報表',incident:'異常與交接'})[kind]||'勤務報表';}
function buildAdvancedReportText(f=getReportFilters(),rows=collectReportRows(f)){const title=`蝦皮智取店勤務助手｜${reportKindTitle(f.kind)}`,head=[title,`統計期間：${f.start} 至 ${f.end}`,f.scope==='specific'?`指定門市：${f.store}`:'門市範圍：全部',''];if(!rows.length)return head.concat('此條件沒有資料。').join('\n');return head.concat(rows.map((row,i)=>[`【${i+1}】`,...Object.entries(row).map(([k,v])=>`${k}：${v||'—'}`)].join('\n')).join('\n\n')).join('\n');}
function getFormalReportColumns(rows){const keys=[];rows.forEach(row=>Object.keys(row).forEach(key=>{if(!keys.includes(key))keys.push(key);}));return keys;}
function getFormalReportModel(f,rows){
  const stores=new Set(rows.map(x=>x.門市).filter(x=>x&&x!=='休假'));
  return {title:`蝦皮智取店勤務助手－${reportKindTitle(f.kind)}`,scope:f.scope==='specific'?(matchStoreName(f.store)||f.store):'全部門市',stores:stores.size,generated:new Date().toLocaleString('zh-TW',{hour12:false}),records:rows.map((row,index)=>({title:`第 ${index+1} 筆｜${row.日期||'未註記日期'}${row.門市?`｜${row.門市}`:''}`,pairs:Object.entries(row)}))};
}
function getScheduleCalendarModels(f,rows){
  const schedule=JSON.parse(appStorage.getItem('shopee_user_schedule')||'{}'),byDate=new Map();
  rows.forEach(row=>{if(!byDate.has(row.日期))byDate.set(row.日期,[]);byDate.get(row.日期).push(row);});
  const models=[];let cursor=new Date(`${f.start.slice(0,7)}-01T12:00:00`),last=new Date(`${f.end.slice(0,7)}-01T12:00:00`);
  while(cursor<=last){
    const year=cursor.getFullYear(),month=cursor.getMonth(),monthKey=`${year}-${String(month+1).padStart(2,'0')}`;
    const first=new Date(year,month,1,12),gridStart=new Date(first),weekday=first.getDay();gridStart.setDate(first.getDate()-weekday);
    const weeks=[],legend=new Map();
    for(let w=0;w<6;w++){
      const days=[];
      for(let d=0;d<7;d++){
        const dt=new Date(gridStart);dt.setDate(gridStart.getDate()+w*7+d);const date=formatDateISO(dt),inside=dt.getMonth()===month,inRange=date>=f.start&&date<=f.end;
        const entries=(inside&&inRange?byDate.get(date):[])||[],raw=schedule[date]||{},rawText=JSON.stringify(raw),tags=[...new Set((rawText.match(/NDD|FBS|HD|SCS|AS|速配倉/g)||[]))];
        entries.forEach(entry=>{const full=entry.門市;if(full&&full!=='休假')legend.set(getShortStoreName(full),full);});
        days.push({date,day:dt.getDate(),inside,inRange,weekend:d===0||d===6,off:entries.some(x=>x.門市==='休假'||x.班別==='休假'),entries,tags,weekNo:w+1});
      }
      weeks.push(days);
      if(weeks.flat().some(x=>x.inside&&x.inRange)&&w>=4){const nextWeekStart=new Date(gridStart);nextWeekStart.setDate(gridStart.getDate()+(w+1)*7);if(nextWeekStart.getMonth()!==month)break;}
    }
    models.push({year,month:month+1,monthKey,weeks,legend:[...legend.entries()]});cursor=new Date(year,month+1,1,12);
  }
  return models;
}
function scheduleDayText(day){
  if(!day.inside)return '';
  const lines=[`${day.day}日`];
  if(!day.inRange)return lines.join('\n');
  if(day.off)return lines.concat('休假').join('\n');
  day.entries.forEach(entry=>{if(entry.班別)lines.push(`${entry.班別}${entry.勤務時間?`｜${entry.勤務時間}`:''}`);if(entry.門市&&entry.門市!=='休假')lines.push(`${entry.門市角色==='支援門市'?'支援':'主要'}｜${getShortStoreName(entry.門市)}`);});
  if(day.tags.length)lines.push(day.tags.join('・'));
  return lines.join('\n');
}
function buildScheduleCalendarHtml(f,rows){
  const weekdays=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
  return getScheduleCalendarModels(f,rows).map(model=>{
    const grid=weekdays.map(x=>`<div class="schedule-weekday">${x}</div>`).join('')+model.weeks.flatMap((week,w)=>week.map((day,d)=>{
      const classes=['schedule-day',day.weekend?'weekend':'',!day.inside?'outside':'',day.off?'off':''].filter(Boolean).join(' ');
      const entries=day.inRange?day.entries.filter(x=>x.門市!=='休假').map(entry=>`<div class="schedule-shift">${escapeStoreHTML(entry.班別||'勤務')}</div>${entry.勤務時間?`<div class="schedule-time">${escapeStoreHTML(entry.勤務時間)}</div>`:''}<div class="schedule-store ${entry.門市角色==='支援門市'?'support':''}">${entry.門市角色==='支援門市'?'支援':'主要'}｜${escapeStoreHTML(getShortStoreName(entry.門市))}</div>`).join(''):'';
      return `<div class="${classes}"><div class="schedule-date"><span>${day.day}</span>${d===0&&day.inside?`<span class="schedule-week-badge">第 ${w+1} 週</span>`:''}</div>${day.off?'<div class="schedule-off-label">休假</div>':entries}${day.inRange?day.tags.map(tag=>`<span class="schedule-tag">${tag}</span>`).join(''):''}</div>`;
    })).join('');
    const legend=model.legend.length?`<div class="schedule-legend"><b>門市圖例</b>${model.legend.map(([short,full])=>`<span>${escapeStoreHTML(short)}＝${escapeStoreHTML(full)}</span>`).join('')}</div>`:'';
    return `<section class="schedule-report-month"><div class="schedule-month-head"><div><div class="schedule-month-title">${model.year} 年 ${model.month} 月｜個人勤務班表</div><div class="schedule-month-subtitle">每週一列・主要門市與支援勤務分色呈現</div></div><div class="schedule-month-subtitle">統計範圍：${escapeStoreHTML(f.start)} 至 ${escapeStoreHTML(f.end)}</div></div><div class="schedule-calendar">${grid}</div>${legend}</section>`;
  }).join('');
}
function buildFormalReportHtml(f,rows){
  if(f.kind==='schedule')return `<article class="formal-report-sheet">${buildScheduleCalendarHtml(f,rows)}<div class="formal-report-footer"><span>產製時間：${escapeStoreHTML(new Date().toLocaleString('zh-TW',{hour12:false}))}</span><span>蝦皮智取店勤務助手 ${APP_VERSION}</span></div></article>`;
  const model=getFormalReportModel(f,rows);
  const records=model.records.map(record=>{const cells=[];for(let i=0;i<record.pairs.length;i+=2){const a=record.pairs[i],b=record.pairs[i+1];cells.push(`<b>${escapeStoreHTML(a[0])}</b><span>${escapeStoreHTML(String(a[1]??'—'))}</span>${b?`<b>${escapeStoreHTML(b[0])}</b><span>${escapeStoreHTML(String(b[1]??'—'))}</span>`:'<b></b><span></span>'}`);}return `<section><div class="formal-report-record-title">${escapeStoreHTML(record.title)}</div><div class="formal-report-detail-grid">${cells.join('')}</div></section>`;}).join('');
  return `<article class="formal-report-sheet"><div class="formal-report-title">${escapeStoreHTML(model.title)}</div><table class="formal-report-meta"><tr><th>統計期間</th><td>${escapeStoreHTML(f.start)} 至 ${escapeStoreHTML(f.end)}</td><th>門市範圍</th><td>${escapeStoreHTML(model.scope)}</td></tr><tr><th>資料筆數</th><td>${rows.length}</td><th>涉及門市</th><td>${escapeStoreHTML(model.stores)}</td></tr></table><div class="formal-report-section">勤務明細</div>${records||'<div class="formal-report-empty">此條件沒有資料。</div>'}<div class="formal-report-footer"><span>產製時間：${escapeStoreHTML(model.generated)}</span><span>蝦皮智取店勤務助手 ${APP_VERSION}｜第 1 頁</span></div></article>`;
}
function initReportCenter(){const f=getReportFilters();if(!f.start||!f.end)setReportRange('today');previewAdvancedReport();}
// v7.1.4 報表預覽可收合：只改變畫面顯示，不清除預覽或勤務資料。
function setReportPreviewCollapsed(collapsed){const preview=document.getElementById('report-center-preview'),button=document.getElementById('report-preview-toggle');if(preview)preview.hidden=collapsed;if(button){button.textContent=collapsed?'▾ 展開預覽':'▴ 收合預覽';button.setAttribute('aria-expanded',String(!collapsed));}}
function toggleReportPreview(){const preview=document.getElementById('report-center-preview');if(preview)setReportPreviewCollapsed(!preview.hidden);}
function previewAdvancedReport(expandPreview=false){const f=getReportFilters();if(!f.start||!f.end)return showToast('⚠️ 請選擇完整日期區間。');if(f.start>f.end)return showToast('⚠️ 起始日期不可晚於結束日期。');if(f.scope==='specific'&&!f.store)return showToast('⚠️ 請選擇指定門市。');saveDailyDraftSnapshot(currentViewingReportDateKey,!isViewingHistoricalReport);const rows=collectReportRows(f),text=buildAdvancedReportText(f,rows),html=buildFormalReportHtml(f,rows),preview=document.getElementById('report-center-preview');if(preview)preview.innerHTML=html;if(expandPreview)setReportPreviewCollapsed(false);const stores=new Set(rows.map(x=>x.門市).filter(Boolean));document.getElementById('report-center-stats').innerHTML=`<div class="report-center-stat"><b>${rows.length}</b><span>資料筆數</span></div><div class="report-center-stat"><b>${stores.size}</b><span>涉及門市</span></div><div class="report-center-stat"><b>${getSupportDuties().filter(x=>dateInReportRange(x.date,f)).length}</b><span>區間支援</span></div>`;return{text,html,rows,f};}
function copyAdvancedReport(){const result=previewAdvancedReport();if(result)copyText(result.text,reportKindTitle(result.f.kind));}
function appendFormalExcelSheet(wb,name,rows,f){
  const model=getFormalReportModel(f,rows),aoa=[[model.title],['統計期間',`${f.start} 至 ${f.end}`,'門市範圍',model.scope],['資料筆數',rows.length,'涉及門市',model.stores],['勤務明細']],merges=[{s:{r:0,c:0},e:{r:0,c:3}},{s:{r:3,c:0},e:{r:3,c:3}}];
  if(!model.records.length)aoa.push(['此條件沒有資料。']);
  model.records.forEach(record=>{const titleRow=aoa.length;aoa.push([record.title]);merges.push({s:{r:titleRow,c:0},e:{r:titleRow,c:3}});for(let i=0;i<record.pairs.length;i+=2){const a=record.pairs[i],b=record.pairs[i+1];aoa.push([a[0],a[1]??'',b?.[0]||'',b?.[1]??'']);}});
  const footerRow=aoa.length;aoa.push([`產製時間：${model.generated}`,'','','蝦皮智取店勤務助手 '+APP_VERSION]);
  const ws=XLSX.utils.aoa_to_sheet(aoa);ws['!merges']=merges;ws['!cols']=[{wch:16},{wch:46},{wch:16},{wch:46}];ws['!rows']=aoa.map((_,r)=>({hpt:r===0?30:Math.max(22,18+String(aoa[r][1]||'').split('\n').length*12)}));ws['!freeze']={xSplit:0,ySplit:4};ws['!autofilter']=undefined;ws['!margins']={left:.35,right:.35,top:.5,bottom:.5,header:.2,footer:.2};ws['!pageSetup']={paperSize:9,orientation:'portrait',fitToWidth:1,fitToHeight:0};
  const border={top:{style:'thin',color:{rgb:'7F8FA6'}},bottom:{style:'thin',color:{rgb:'7F8FA6'}},left:{style:'thin',color:{rgb:'7F8FA6'}},right:{style:'thin',color:{rgb:'7F8FA6'}}};
  for(let r=0;r<aoa.length;r++)for(let c=0;c<4;c++){const ref=XLSX.utils.encode_cell({r,c}),cell=ws[ref]||(ws[ref]={t:'s',v:''});cell.s={font:{name:'Microsoft JhengHei',sz:r===0?16:10,bold:r===0},alignment:{vertical:'top',wrapText:true,horizontal:r===0?'center':'left'},border};if(r===0)cell.s.font={name:'Microsoft JhengHei',sz:16,bold:true,color:{rgb:'17365D'}};else if(r===3||model.records.some(record=>aoa[r]?.[0]===record.title)){cell.s.fill={fgColor:{rgb:r===3?'D9EAF7':'2F75B5'}};cell.s.font={name:'Microsoft JhengHei',sz:10,bold:true,color:{rgb:r===3?'17365D':'FFFFFF'}};}else if(r===1||r===2||((r>3)&&(c===0||c===2))){cell.s.fill={fgColor:{rgb:'EDF4FB'}};cell.s.font={name:'Microsoft JhengHei',sz:10,bold:true,color:{rgb:'17365D'}};}}
  XLSX.utils.book_append_sheet(wb,ws,name.slice(0,31));
}
function appendReportPhotoSheet(wb,f){
  const rows=collectReportPhotoRows(f);if(!rows.length)return;
  const headers=['日期','門市','班別','科目','拍攝時間','上傳者'],aoa=[headers,...rows.map(row=>headers.map(key=>row[key]||''))],ws=XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols']=[{wch:12},{wch:28},{wch:10},{wch:28},{wch:22},{wch:28}];ws['!freeze']={xSplit:0,ySplit:1};ws['!autofilter']={ref:`A1:F${aoa.length}`};
  headers.forEach((_,c)=>{const cell=ws[XLSX.utils.encode_cell({r:0,c})];cell.s={font:{name:'Microsoft JhengHei',bold:true,color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'2F75B5'}},alignment:{horizontal:'center'},border:{top:{style:'thin'},bottom:{style:'thin'},left:{style:'thin'},right:{style:'thin'}}};});
  XLSX.utils.book_append_sheet(wb,ws,'照片明細');
}
function appendScheduleCalendarSheets(wb,f,rows){
  const weekdays=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'],border={top:{style:'thin',color:{rgb:'CBD5E1'}},bottom:{style:'thin',color:{rgb:'CBD5E1'}},left:{style:'thin',color:{rgb:'CBD5E1'}},right:{style:'thin',color:{rgb:'CBD5E1'}}};
  getScheduleCalendarModels(f,rows).forEach(model=>{
    const aoa=[[`${model.year} 年 ${model.month} 月｜個人勤務班表`],[`統計範圍：${f.start} 至 ${f.end}`],weekdays];
    model.weeks.forEach(week=>aoa.push(week.map(scheduleDayText)));
    if(model.legend.length){aoa.push(['門市圖例',...model.legend.map(([short,full])=>`${short}＝${full}`)]);}
    aoa.push([`產製時間：${new Date().toLocaleString('zh-TW',{hour12:false})}`,'','','','','','蝦皮智取店勤務助手 '+APP_VERSION]);
    const ws=XLSX.utils.aoa_to_sheet(aoa);ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:6}},{s:{r:1,c:0},e:{r:1,c:6}}];ws['!cols']=weekdays.map(()=>({wch:22}));ws['!rows']=aoa.map((_,r)=>({hpt:r===0?30:r===1||r===2?22:(r>=3&&r<3+model.weeks.length?88:26)}));ws['!margins']={left:.25,right:.25,top:.4,bottom:.4,header:.15,footer:.15};ws['!pageSetup']={paperSize:9,orientation:'landscape',fitToWidth:1,fitToHeight:1};ws['!freeze']={xSplit:0,ySplit:3};
    for(let r=0;r<aoa.length;r++)for(let c=0;c<7;c++){const ref=XLSX.utils.encode_cell({r,c}),cell=ws[ref]||(ws[ref]={t:'s',v:''});cell.s={font:{name:'Microsoft JhengHei',sz:r===0?16:r===2?10:9,bold:r===0||r===2},alignment:{vertical:'top',wrapText:true,horizontal:r<=2?'center':'left'},border};if(r===0){cell.s.fill={fgColor:{rgb:'EEF2FF'}};cell.s.font={name:'Microsoft JhengHei',sz:16,bold:true,color:{rgb:'312E81'}};}else if(r===2){cell.s.fill={fgColor:{rgb:'4338CA'}};cell.s.font={name:'Microsoft JhengHei',sz:10,bold:true,color:{rgb:'FFFFFF'}};}else if(r>=3&&r<3+model.weeks.length){cell.s.fill={fgColor:{rgb:c===0||c===6?'FAF7FF':'FFFFFF'}};}}
    XLSX.utils.book_append_sheet(wb,ws,`${model.year}-${String(model.month).padStart(2,'0')}班表`);
  });
}
function exportReportExcel(){const result=previewAdvancedReport();if(!result)return;if(typeof XLSX==='undefined')return showToast('⚠️ Excel 元件尚未載入，請確認網路後重試。');const wb=XLSX.utils.book_new();if(result.f.kind==='schedule'){appendScheduleCalendarSheets(wb,result.f,result.rows);}else{appendFormalExcelSheet(wb,reportKindTitle(result.f.kind),result.rows,result.f);appendReportPhotoSheet(wb,result.f);const supports=getSupportDuties().filter(x=>dateInReportRange(x.date,result.f));if(supports.length)appendFormalExcelSheet(wb,'支援勤務',supports.map(x=>{const report=getDailyReportDrafts(x.date).find(d=>scheduleStoreIdentity(d.shopName)===scheduleStoreIdentity(x.store))||{};return{日期:x.date,門市:matchStoreName(x.store)||x.store,工作:x.unlockAll?'全部科目（跨班別解鎖）':(x.tasks||[]).join('、'),其他內容:x.other||'',科目內容:getSupportDutySubjects(x).map(id=>formatDailySubject(id,report)).filter(Boolean).join('\n')};}),result.f);}XLSX.writeFile(wb,`勤務助手_${reportKindTitle(result.f.kind)}_${result.f.start}_${result.f.end}.xlsx`);showToast('✅ Excel 已匯出。');}
function exportReportPdf(){
  const result=previewAdvancedReport();if(!result)return;const win=window.open('','_blank');if(!win)return showToast('⚠️ 瀏覽器阻擋了 PDF 預覽視窗。');const landscape=result.f.kind==='schedule';
  win.document.write(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${reportKindTitle(result.f.kind)}</title><style>@page{size:A4 ${landscape?'landscape':'portrait'};margin:${landscape?'8mm':'12mm'}}*{box-sizing:border-box}body{font-family:"Noto Sans TC","Microsoft JhengHei",sans-serif;margin:0;color:#172b4d}.print-actions{margin:0 0 10px}.formal-report-sheet{width:100%;background:#fff;border:1px solid #7f8fa6}.formal-report-title{padding:14px;text-align:center;font-size:20px;font-weight:900;color:#17365d;border-bottom:2px solid #17365d}.formal-report-meta{width:100%;border-collapse:collapse;table-layout:fixed}.formal-report-meta th,.formal-report-meta td{border:1px solid #7f8fa6;padding:6px;font-size:10px;vertical-align:top;white-space:pre-wrap;word-break:break-word}.formal-report-meta th{width:90px;color:#fff;background:#2f75b5}.formal-report-section{padding:7px 9px;color:#17365d;background:#d9eaf7;border-top:2px solid #2f75b5;font-weight:900}.formal-report-record-title{padding:6px 8px;color:#fff;background:#2f75b5;border-top:2px solid #17365d;font-size:10px;font-weight:900}.formal-report-detail-grid{display:grid;grid-template-columns:90px minmax(0,1fr) 90px minmax(0,1fr);border-top:1px solid #7f8fa6}.formal-report-detail-grid b,.formal-report-detail-grid span{padding:5px 6px;border-right:1px solid #7f8fa6;border-bottom:1px solid #7f8fa6;font-size:9px;white-space:pre-wrap;word-break:break-word}.formal-report-detail-grid b{color:#17365d;background:#edf4fb}.formal-report-footer{display:flex;justify-content:space-between;padding:7px 9px;color:#667085;font-size:8px}.formal-report-empty{padding:22px;text-align:center}.schedule-report-month{padding:8px;background:#fff;color:#24324a;break-after:page}.schedule-report-month:last-child{break-after:auto}.schedule-month-head{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:7px}.schedule-month-title{color:#312e81;font-size:16px;font-weight:900}.schedule-month-subtitle{color:#667085;font-size:8px}.schedule-calendar{display:grid;grid-template-columns:repeat(7,1fr);border-top:1px solid #cbd5e1;border-left:1px solid #cbd5e1}.schedule-weekday{padding:5px;background:#4338ca;color:#fff;border-right:1px solid #cbd5e1;border-bottom:1px solid #cbd5e1;text-align:center;font-size:8px;font-weight:900}.schedule-day{position:relative;min-height:82px;padding:5px;border-right:1px solid #cbd5e1;border-bottom:1px solid #cbd5e1;background:#fff}.schedule-day.weekend{background:#faf7ff}.schedule-day.outside{background:#f8fafc;color:#a0aec0}.schedule-day.off{background:#f1f5f9}.schedule-date{display:flex;justify-content:space-between;margin-bottom:3px;font-size:8px;font-weight:900}.schedule-week-badge{padding:1px 4px;border-radius:99px;background:#eef2ff;color:#4338ca;font-size:6px}.schedule-shift{color:#4338ca;font-size:7px;font-weight:900}.schedule-time{color:#64748b;font-size:6px;margin:1px 0 2px}.schedule-store{font-size:7px;font-weight:800;line-height:1.25}.schedule-store.support{color:#7c3aed}.schedule-tag{display:inline-block;margin:2px 2px 0 0;padding:1px 4px;border-radius:99px;background:#fff1ed;color:#c2410c;font-size:6px;font-weight:900}.schedule-off-label{color:#64748b;font-size:8px;font-weight:800}.schedule-legend{display:flex;flex-wrap:wrap;gap:3px 8px;padding:5px 1px;color:#64748b;font-size:6px}@media print{.print-actions{display:none}section:not(.schedule-report-month){break-inside:avoid}}</style></head><body><button class="print-actions" onclick="print()">列印／另存 PDF</button>${result.html}<script>setTimeout(()=>print(),300)<\/script></body></html>`);win.document.close();
}

function showToast(message, duration = 2000) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerText = message;
  container.appendChild(toast);

  setTimeout(() => toast.classList.add('show'), 10);
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, duration);
}

const BUNDLED_STORE_MASTER_UPDATE={"id":"20260918-header-v1","records":[{"name":"文山興隆-智取店","address":"台北市文山區興隆路一段86號","tags":["⭐重點店","SCS HD打包","HD上架"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"HD滯留放 隔壁小房間","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":true,"hdShelf":"HD-51 HD-52","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":true,"providesWater":true,"coolingHours":""},{"name":"文山景興-智取店","address":"台北市文山區景興路87號1樓","tags":["⭐重點店","NDD打包","FBS打包","包裹重新分配"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"特選離店放後場","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":true,"providesWater":true,"coolingHours":"電扇 請自行開啟"},{"name":"文山仙岩-智取店","address":"台北市文山區仙岩路28號1樓","tags":["⭐重點店","NDD打包","FBS打包"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":true,"providesWater":true,"coolingHours":"8:30-15:00 17:30-22:30"},{"name":"文山萬隆-智取店","address":"台北市文山區羅斯福路五段218巷7號1樓","tags":["⭐重點店","NDD打包","FBS打包","包裹重新分配"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":true,"providesWater":true,"coolingHours":"17:30-03:00"},{"name":"文山興業-智取店","address":"台北市文山區興隆路二段220巷3號1樓","tags":["⭐重點店","SCS HD打包","HD上架"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"HD滯留放後場","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"HD-51 HD-52","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":true,"providesWater":true,"coolingHours":"電扇 請自行開啟"},{"name":"文山興豐-智取店","address":"台北市文山區興隆路一段157號1樓","tags":["⭐重點店","NDD打包","FBS打包"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":true,"providesWater":false,"coolingHours":""},{"name":"文山福興-智取店","address":"台北市文山區福興路32號1樓","tags":["包裹重新分配"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":false,"providesWater":true,"coolingHours":""},{"name":"文山隆德-智取店","address":"台北市文山區汀州路四段265號1樓","tags":["⭐重點店","NDD打包","FBS打包"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"文山興泰-智取店","address":"台北市文山區辛亥路四段234號1樓","tags":["⭐重點店","NDD打包","FBS打包"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":false,"providesWater":true,"coolingHours":""},{"name":"文山景仁-智取店","address":"台北市文山區羅斯福路六段44號1樓","tags":[],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"文山羅斯-智取店","address":"台北市文山區羅斯福路五段241號","tags":["純取店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":false,"providesWater":true,"coolingHours":""},{"name":"文山隆市-智取店","address":"台北市文山區興隆路二段81號1樓","tags":["純取店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"特選離店放後場","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"文山興隆二-智取店","address":"台北市文山區興隆路二段195號1樓","tags":["純取店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"(暫停)文山興隆二店11:30後(周三X周日X) 116臺北市文山區興隆路二段195號1樓","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"文山萬福-智取店","address":"台北市文山區羅斯福路五段170巷2號1樓","tags":["SCS HD打包","HD上架","包裹重新分配"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"HD-51 HD-52","recycleLocation":"文山區景美分隊 116臺北市文山區溪洲街220號","hasChecklist":true,"providesWater":false,"coolingHours":"17:30-03:00"},{"name":"大安台大-智取店","address":"台北市大安區復興南路二段360號1樓","tags":["⭐重點店","SCS HD打包","HD上架"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"HD滯留放後場","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":true,"hdShelf":"HD-07 HD-08","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":true,"providesWater":true,"coolingHours":""},{"name":"大安市圖-智取店","address":"台北市大安區建國南路二段151巷22號1樓","tags":["⭐重點店","NDD打包","FBS打包","包裹重新分配"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":true,"providesWater":false,"coolingHours":"處理中 請稍後"},{"name":"大安瑞安-智取店","address":"台北市大安區瑞安街146號","tags":["⭐重點店","SCS HD打包","HD上架"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"HD滯留放後場","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"HD-07 HD-08","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":true,"providesWater":true,"coolingHours":""},{"name":"大安附中-智取店","address":"台北市大安區復興南路一段342之2號1樓","tags":["純取店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":false,"providesWater":true,"coolingHours":""},{"name":"大安高工-智取店","address":"台北市大安區復興南路二段47號1樓","tags":["⭐重點店","SCS HD打包","HD上架"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"HD滯留放後場、 特選離店放後場","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"HD-07 HD-08","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":true,"providesWater":true,"coolingHours":"電扇 請自行開啟"},{"name":"大安龍門-智取店","address":"台北市大安區和平東路二段30號1樓","tags":["純取店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"大安龍陣-智取店","address":"台北市大安區和平東路二段107巷25號1樓","tags":["純取店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"大安德安-智取店","address":"台北市大安區敦化南路一段320號1樓","tags":["純取店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"大安中山醫-智取店","address":"台北市大安區仁愛路四段112巷9弄3號1樓","tags":[],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"大安國中-智取店","address":"台北市大安區大安路二段51號1樓","tags":[],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"大安群賢-智取店","address":"台北市大安區和平東路二段265巷60號1樓","tags":["⭐重點店","NDD打包","FBS打包"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":true,"providesWater":true,"coolingHours":"8:30-15:00"},{"name":"大安科技-智取店","address":"台北市大安區和平東路二段157之1號1樓","tags":["包裹重新分配"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"特選離店放後場","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":false,"providesWater":false,"coolingHours":"電扇 請自行開啟"},{"name":"大安成功-智取店","address":"台北市大安區四維路192巷10號1樓","tags":[],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":false,"providesWater":true,"coolingHours":""},{"name":"大安建安-智取店","address":"台北市大安區大安路二段170號1樓","tags":["純取店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"大安福華-智取店","address":"台北市大安區復興南路一段251號1樓","tags":["⭐重點店","NDD打包","FBS打包","包裹重新分配"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區瑞安分隊 106臺北市大安區建國南路二段263號","hasChecklist":true,"providesWater":false,"coolingHours":""},{"name":"大安潮州-智取店","address":"台北市大安區潮州街90號1樓","tags":["⭐重點店","NDD打包","FBS打包"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"特選離店放後場","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":true,"hdShelf":"","recycleLocation":"大安區和平分隊 106臺北市大安區辛亥路一段臨143號","hasChecklist":true,"providesWater":true,"coolingHours":"電扇 請自行開啟"},{"name":"大安新生南-智取店","address":"台北市大安區新生南路三段60巷2之1號1樓","tags":["⭐重點店","SCS HD打包","HD上架"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"HD滯留放後場","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"HD-51 HD-52","recycleLocation":"大安區台大分隊 106臺北市大安區辛亥路一段138號","hasChecklist":true,"providesWater":true,"coolingHours":"電扇 請自行開啟"},{"name":"大安泰順-智取店","address":"台北市大安區泰順街42之1號1樓","tags":["⭐重點店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區和平分隊 106臺北市大安區辛亥路一段臨143號","hasChecklist":true,"providesWater":true,"coolingHours":"8:30-15:00"},{"name":"大安麗水-智取店","address":"台北市大安區永康街10巷7號1樓","tags":[],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區和平分隊 106臺北市大安區辛亥路一段臨143號","hasChecklist":false,"providesWater":true,"coolingHours":""},{"name":"大安師大-智取店","address":"台北市大安區羅斯福路三段135號1樓","tags":["包裹重新分配"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區和平分隊 106臺北市大安區辛亥路一段臨143號","hasChecklist":false,"providesWater":false,"coolingHours":"17:30-03:00"},{"name":"大安民榮-智取店","address":"台北市大安區信義路三段31巷18號1樓","tags":["包裹重新分配"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"中正公館-智取店","address":"台北市中正區汀州路三段122號1樓","tags":["⭐重點店","NDD打包","FBS打包","HD上架","中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"HD滯留放後場、 中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區台大分隊 106臺北市大安區辛亥路一段138號","hasChecklist":true,"providesWater":true,"coolingHours":"電扇 請自行開啟"},{"name":"中正軍總-智取店","address":"台北市中正區汀州路三段52號1樓","tags":["中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"中正速配倉、 掃騎樓","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區台大分隊 106臺北市大安區辛亥路一段138號","hasChecklist":false,"providesWater":true,"coolingHours":""},{"name":"中正東門-智取店","address":"台北市中正區臨沂街56之1號1樓","tags":["中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"大安區和平分隊 106臺北市大安區辛亥路一段臨143號","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"中正臨沂-智取店","address":"台北市中正區臨沂街19巷3號1樓","tags":["⭐重點店","NDD打包","FBS打包","中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":true,"hdShelf":"","recycleLocation":"","hasChecklist":true,"providesWater":true,"coolingHours":""},{"name":"中正紹興南-智取店","address":"台北市中正區紹興南街15之2號1樓","tags":["中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"","hasChecklist":false,"providesWater":true,"coolingHours":""},{"name":"中正連雲-智取店","address":"台北市中正區新生南路一段144之9號1樓","tags":["純取店","中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"中正華山-智取店","address":"台北市中正區忠孝東路二段38號1樓","tags":["中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"中正八德-智取店","address":"台北市中正區八德路一段74號1樓","tags":["中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"","hasChecklist":false,"providesWater":true,"coolingHours":""},{"name":"中正北平東-智取店","address":"台北市中正區北平東路26號1樓","tags":["NDD打包","FBS打包","中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{"NDD打包":"2026-10-20","FBS打包":"2026-10-20"},"storeType":"pickup","statusEvent":null,"sourceNotes":"中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"","hasChecklist":false,"providesWater":true,"coolingHours":""},{"name":"信義景聯-智取店","address":"台北市信義區吳興街50巷17號1樓","tags":["⭐重點店","SCS HD打包","HD上架"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"HD滯留放後場","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":true,"hdShelf":"HD-07 HD-08","recycleLocation":"信義吳興店11:30後(周三周X日X) 110臺北市信義區吳興街125號1樓","hasChecklist":false,"providesWater":true,"coolingHours":"17:30-03:00"},{"name":"信義三興-智取店","address":"台北市信義區吳興街156巷24號1樓","tags":["純取店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"信義吳興店11:30後(周三周X日X) 110臺北市信義區吳興街125號1樓","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"松菸旗艦店","address":"台北市信義區忠孝東路四段553巷24號1樓","tags":["⭐重點店","NDD打包","FBS打包","HD上架"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"0930開門&拍貼機 2130關門&拍貼機","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"松菸旗艦店(周三X周日X) 110臺北市信義區忠孝東路四段553巷24號1樓","hasChecklist":true,"providesWater":true,"coolingHours":""},{"name":"信義逸仙-智取店","address":"台北市信義區逸仙路42巷12之1號1樓","tags":["純取店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"松菸旗艦店(周三X周日X) 110臺北市信義區忠孝東路四段553巷24號1樓","hasChecklist":false,"providesWater":false,"coolingHours":""},{"name":"信義松信-智取店","address":"台北市信義區松信路101號1樓","tags":["⭐重點店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配","⭐重點店"],"taskEffectiveDates":{},"storeType":"pickup","statusEvent":null,"sourceNotes":"","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx","isPrimaryStore":false,"hdShelf":"","recycleLocation":"松菸旗艦店(周三X周日X) 110臺北市信義區忠孝東路四段553巷24號1樓","hasChecklist":true,"providesWater":true,"coolingHours":""},{"name":"大安溫州店","address":"台北市大安區溫州街8號1樓","tags":["NDD打包","FBS打包","👤有人店"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配"],"taskEffectiveDates":{},"storeType":"staffed","statusEvent":null,"sourceNotes":"-","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx"},{"name":"中正台大店","address":"台北市中正區羅斯福路三段304號","tags":["NDD打包","FBS打包","👤有人店","中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配"],"taskEffectiveDates":{},"storeType":"staffed","statusEvent":null,"sourceNotes":"中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx"},{"name":"中正廈門店","address":"台北市中正區廈門街88號","tags":["NDD打包","FBS打包","👤有人店","中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配"],"taskEffectiveDates":{},"storeType":"staffed","statusEvent":null,"sourceNotes":"中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx"},{"name":"中正杭州店","address":"台北市中正區杭州南路一段63-1號1樓","tags":["NDD打包","FBS打包","👤有人店","中正速配倉"],"managedTags":["👤有人店","中正速配倉","NDD打包","FBS打包","SCS HD打包","HD上架","純取店","包裹重新分配"],"taskEffectiveDates":{},"storeType":"staffed","statusEvent":null,"sourceNotes":"中正速配倉","sourceUpdatedAt":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx"}],"sourceDate":"2026-09-18","sourceLabel":"門市資訊918更新.xlsx"};
function applyBundledStoreMasterUpdate(){
  const patch=BUNDLED_STORE_MASTER_UPDATE,key='shopee_store_master_bundle_'+patch.id;
  if(appStorage.getItem(key)==='true')return false;
  const before=JSON.parse(JSON.stringify(storesData));let changes=0;
  for(const source of patch.records){
    const index=storesData.findIndex(store=>getStoreNameIdentity(store.name)===getStoreNameIdentity(source.name));
    const current=index>=0?storesData[index]:null;
    if(current?.sourceUpdatedAt&&current.sourceUpdatedAt>patch.sourceDate)continue;
    const next=mergeStoreMasterRecord(current,source);
    if(!current||JSON.stringify(current)!==JSON.stringify(next)){if(index<0)storesData.push(next);else storesData[index]=next;changes++}
  }
  if(changes){
    appStorage.setItem(STORE_MASTER_SNAPSHOT_KEY,JSON.stringify({createdAt:new Date().toISOString(),source:patch.sourceLabel,stores:before,history:readStoreMasterHistory()}));
    appStorage.setItem('shopee_custom_stores_data',JSON.stringify(storesData));
    saveStoreMasterHistoryVersion({effectiveDate:patch.sourceDate,sourceLabel:patch.sourceLabel,beforeStores:before,afterStores:storesData});
    markCloudPending();
  }
  appStorage.setItem(key,'true');
  return Boolean(changes);
}
