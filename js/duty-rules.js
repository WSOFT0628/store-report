/*
 * 勤務規範引擎 v8.8.0
 * --------------------------------------------------------------
 * 科目順序、編號、早晚班、哪些門市要做、要拍的項目、現場提醒與複製格式，
 * 全部由「勤務規範」資料決定，不再寫死在程式裡。
 *
 * - 規範存在 appStorage「shopee_duty_rules_v1」，會跟著 Supabase 同步給所有人。
 * - 規範有版本與生效日：回報日期早於新版生效日時，沿用舊版判斷（舊報表不會少科目）。
 * - 科目沿用舊的科目 ID（c1～c18）與欄位 ID，歷史紀錄與報表中心可以繼續讀取。
 *
 * 範本語法：{欄位名稱}，例如 {店名}{班別}班、{配送箱數}。
 *   - 每一科的 fields 定義「欄位名稱 → 草稿欄位 ID 與預設值」。
 *   - 內建欄位：店名、班別、日期、編號、科目、項目清單、HD櫃位。
 *   - calc 欄位由程式計算（例如分次驗收的數量會用 / 隔開）。
 * 載入順序：js/cloud-sync.js 之後、js/ui-v84.js 之前。
 */
'use strict';

const DUTY_RULES_KEY = 'shopee_duty_rules_v1';
const DUTY_RULES_DEFAULT_ID = '2026-12';

// 舊版（生效日之前）沿用原本的判斷與複製格式
const DUTY_LEGACY = {
  getApplicableSubjects: window.getApplicableSubjects,
  buildFormalSupportReport: window.buildFormalSupportReport,
  getHeader: window.getHeader,
  copy: Object.fromEntries(['copyC3', 'copyC4', 'copyC5', 'copyC6', 'copyC8', 'copyC9', 'copyC10', 'copyC11', 'copyC12', 'copyC14', 'copyC15'].map(name => [name, window[name]]))
};

const DUTY_CHECK = { type: 'check' };
const item = (key, label, extra = {}) => ({ key, label, type: 'photo', ...extra });

// ---- 2026/12 新版回報順序（公司公告內容）----
function dutyDefaultVersion() {
  return {
    id: DUTY_RULES_DEFAULT_ID,
    name: '2026/12 新版回報順序',
    effectiveFrom: '2026-12-13',
    subjects: [
      {
        id: 'c1', no: '1', title: '進店', shifts: ['早', '晚'], scope: { mode: 'all' }, photoOnly: true,
        items: [item('to', '到店TO單'), item('uniform', '制服+口袋放音響照')],
        header: '{店名}{班別}班', template: '{編號}{科目}\n{項目清單}'
      },
      {
        id: 'c2', no: '2', title: '設備檢查', shifts: ['早', '晚'], scope: { mode: 'all' }, photoOnly: true,
        items: [item('pay', '繳費機紙捲（需拍到紅線）'), item('receipt', '收據機紙捲（需拍到紅線）'), item('label', '面單機紙捲（需拍到紅線）'),
          item('print', '測試列印面單*2'), item('box', '收據盒清空', DUTY_CHECK), item('bin', '寄件機垃圾桶清空', DUTY_CHECK)],
        header: '{店名}{班別}班', template: '{編號}{科目}\n{項目清單}'
      },
      {
        id: 'c3', no: '3', title: '逾期包裹', shifts: ['早'], scope: { mode: 'all' },
        items: [item('spread', '包裹攤開每個面單都要拍到'), item('pda', 'PDA清空畫面')],
        fields: { 逾期: { id: 'c3_overdue', def: '0' }, SCS: { id: 'c3_scs', def: '0' }, FBS: { id: 'c3_fbs', def: '0' } },
        header: '⬆️{店名}{班別}班', template: '逾期：{逾期}\nSCS：{SCS}\nFBS：{FBS}'
      },
      {
        id: 'c4', no: '4', title: '配送數據', shifts: ['早', '晚'], scope: { mode: 'all' },
        fields: { 物流是否配送: { id: 'c4_delivery', def: '是' }, 配送箱數: { id: 'c4_boxes', def: '0' }, 前日滯留箱數: { id: 'c4_stay', def: '0' },
          NDD配送箱數: { id: 'c4_ndd', def: '0' }, WHNDD: { id: 'c4_whndd', def: '0' }, 管制品: { id: 'c4_as', def: '0' }, 前日未離店箱數: { id: 'c4_not_left', def: '0' } },
        header: '{店名}{班別}班',
        template: '⭕️物流是否配送：{物流是否配送}\n⭕️配送箱數：{配送箱數}\n⭕️前日滯留箱數：{前日滯留箱數}\n⭕️NDD配送箱數：{NDD配送箱數}\n⭕️WHNDD：{WHNDD}\n⭕️管制品（需回報AS）：{管制品}\n⭕️前日未離店箱數：{前日未離店箱數}'
      },
      {
        id: 'c6', no: '5', title: '異常包裹', shifts: ['早', '晚'], scope: { mode: 'all' },
        items: [item('scs', 'SCS（特選）➡️回報AS', DUTY_CHECK), item('damaged', '異常包裹／濕損／破損 ➡️回報AS', DUTY_CHECK), item('soc', '打叉往SOC／錯店包裹', DUTY_CHECK)],
        fields: { 異常明細: { calc: 'c6Lines' } },
        header: '⬆️{店名}{班別}班', template: '{異常明細}'
      },
      {
        id: 'c8', no: '6', title: '寄件／離店包裹＋空箱盤點', shifts: ['早', '晚'], scope: { mode: 'all' },
        items: [item('ndd_pack', 'NDD打包照'), item('pack', '正（逆）物流打包照'), item('machine', '寄件機清空照', { when: { notTags: ['純取店'] } }),
          item('ndd_alert', 'NDD警示條消除', DUTY_CHECK), item('fbs_alert', 'FBS警示條消除', DUTY_CHECK),
          item('locker', '寄件櫃正面全景回拍', { important: true, when: { notTags: ['純取店'] } }),
          item('empty', '空箱收補➡️AS回報', DUTY_CHECK), item('orange', '剩餘橘箱', DUTY_CHECK)],
        auto: [{ when: { tags: ['純取店'] }, set: { c8_lock_type: 'none' }, lock: true }],
        fields: { NDD警示條消除: { id: 'c8_ndd_alert', def: '✅' }, FBS警示條消除: { id: 'c8_fbs_alert', def: '✅' },
          正物流寄件離店: { calc: 'shipNormal' }, NDD寄件離店: { calc: 'shipNdd' }, FBS寄件離店: { calc: 'shipFbs' },
          逆物流離店: { id: 'c8_reverse', def: '0' }, 單顆錯店: { id: 'c8_wrong', def: '0' }, 異常包裹: { id: 'c8_abnormal', def: '0' },
          寄件櫃: { calc: 'lockText' }, WH空箱在店數: { id: 'c8_wh_empty', def: '0' }, 橘箱空箱在店數: { id: 'c8_orange_empty', def: '0' }, 空箱收補: { id: 'c8_empty_as', def: '0' } },
        header: '⬆️{店名}{班別}班',
        template: '⭕️NDD警示條消除{NDD警示條消除}\n⭕️FBS警示條消除{FBS警示條消除}\n⭕️正物流寄件離店：{正物流寄件離店}\n⭕️NDD寄件離店：{NDD寄件離店}\n⭕️FBS寄件離店：{FBS寄件離店}\n⭕️逆物流離店：{逆物流離店}\n⭕️單顆錯店：{單顆錯店}\n⭕️異常包裹：{異常包裹}\n{寄件櫃}\n⭕️WH空箱在店數：{WH空箱在店數}\n⭕️橘箱空箱在店數：{橘箱空箱在店數}\n⭕️空箱收/補：{空箱收補}（AS回報）'
      },
      {
        id: 'c5', no: '7', title: '滯留箱數・驗收完畢回報', shifts: ['早', '晚'], scope: { mode: 'all' },
        items: [item('stay_photo', '滯留照片（有滯留才需回拍，需貼上上架順序海報）'), item('seat_photo', '剩餘格口數照片')],
        warnings: [{ text: '‼️有滯留且有剩餘格口《請另外通報值班幹部》，以利立刻執行人員調度', when: { positive: ['c5_stay_box', 'c5_seats'] } }],
        hideInputs: ['c5_ndd_time', 'c5_whndd_time'],
        fields: { 驗收包裹數量: { calc: 'c5Count' }, 第一顆上架時間: { calc: 'c5Start' }, 完成驗收時間: { calc: 'c5End' }, 平均驗收時間: { id: 'c5_avg', def: '' },
          滯留: { id: 'c5_stay_box', def: '0' }, 剩餘櫃位: { id: 'c5_seats', def: '0' }, 到店TO單: { id: 'c5_to_in', def: '' }, 離店TO單: { id: 'c5_to_out', def: '' } },
        header: '{店名}{班別}班',
        template: '驗收完畢回報\n\n驗收包裹數量：{驗收包裹數量}\n第一顆上架時間：{第一顆上架時間}\n完成驗收時間：{完成驗收時間}\n平均驗收時間：{平均驗收時間}\n————————————-\n⭕️滯留：{滯留}\n⭕️剩餘櫃位：{剩餘櫃位}\n————————————-\n到店TO單：{到店TO單}\n離店TO單：{離店TO單}'
      },
      {
        id: 'c13', no: '8', title: '包裹重新整理（無滯留也要執行）', shifts: ['早', '晚'], scope: { mode: 'tags', tags: ['包裹重新分配'] }, photoOnly: true,
        items: [item('pda', 'PDA畫面')],
        header: '{店名}{班別}班', template: '{編號}{科目}\n{項目清單}'
      },
      {
        id: 'c9', no: '9', title: '12:00「前」打包＋上架 SCS HD', shifts: ['早'], scope: { mode: 'tags', tags: ['SCS HD打包'] },
        items: [item('pda_clear', 'PDA任務清空照'), item('black', '黑包住宅配櫃照'), item('pda', 'PDA畫面照')],
        warnings: [{ text: '‼️請手動上架在 {HD櫃位}' }],
        fields: { SCSHD打包: { id: 'c9_pack', def: '0' }, 昨晚打包: { id: 'c9_last_night', def: '0' }, 合計: { id: 'c9_total', def: '0' },
          SCSHD成功上架: { id: 'c10_success', def: '0' }, SCSHD滯留: { id: 'c10_stay', def: '0' } },
        alsoShow: ['c10'],
        header: '⬆️{店名}{班別}班',
        template: '⭕️SCS HD打包：{SCSHD打包}\n⭕️昨晚打包：{昨晚打包}\n⭕️合計：{合計}\n⭕️SCS HD成功上架：{SCSHD成功上架}\n⭕️SCS HD滯留：{SCSHD滯留}'
      },
      {
        id: 'c11', no: '9', title: '21:00「前」打包 SCS HD', shifts: ['晚'], scope: { mode: 'tags', tags: ['SCS HD打包'] },
        items: [item('pda_clear', 'PDA任務清空照'), item('black', '黑包放置後場滯留區'), item('pda', 'PDA畫面照')],
        fields: { SCSHD打包: { id: 'c11_pack', def: '0' } },
        header: '{店名}{班別}班', template: '⭕️SCS HD 打包：{SCSHD打包}'
      },
      {
        id: 'c14', no: '10', title: '21:00「後」HD上架', shifts: ['晚'], scope: { mode: 'tags', tags: ['HD上架'] },
        items: [item('shelf', '宅配櫃上架完成照'), item('no_need', '現場無需上架滯留照片'), item('rate', 'PDA畫面回傳：宅配》智取店上架率&回傳'),
          item('smart', 'PDA畫面回傳：宅配智能上架'), item('form', '宅配google表單照')],
        fields: { 系統需上架數: { id: 'c14_sys', def: '0' }, 實際上架包裹數: { id: 'c14_real', def: '0' }, 不需上架包裹數: { id: 'c14_no_need', def: '無' } },
        header: '⬆️{店名}{班別}班',
        template: '⭕️系統需上架數：{系統需上架數}\n⭕️實際上架包裹數 ：{實際上架包裹數}\n⭕️不需上架包裹數：{不需上架包裹數}'
      },
      {
        id: 'c12', no: '11', title: '中正速配倉', shifts: ['早', '晚'], scope: { mode: 'tags', tags: ['中正速配倉'] },
        items: [item('clear', '速配倉箱清空照')],
        fields: { 進貨袋數: { id: 'c12_bags', def: '0' } },
        header: '⬆️{店名}{班別}班', template: '中正速配倉進貨{進貨袋數}袋已上架'
      },
      {
        id: 'c15', no: '12', title: 'AMS入庫／維修', shifts: ['早', '晚'], scope: { mode: 'all' },
        fields: { 入庫: { id: 'c15_in', def: '無' }, 維修: { id: 'c15_repair', def: '無' } },
        header: '⬆️{店名}{班別}班', template: '⭕️入庫：{入庫}\n⭕️維修：{維修}'
      },
      {
        id: 'c16', no: '13', title: '離店', shifts: ['早', '晚'], scope: { mode: 'all' }, photoOnly: true,
        items: [item('key', '鑰匙歸位照'), item('pda', 'PDA充電照（需亮紅燈）'), item('keyboard', '鍵盤充電照'), item('speaker', '喇叭充電照'),
          item('to', '離店TO單+PDA格口照'), item('aisle', '全場走道（確認無層板及明顯垃圾）', { important: true })],
        header: '{店名}{班別}班', template: '{編號}{科目}\n{項目清單}'
      },
      {
        id: 'c17', no: '14', title: '關門照', shifts: ['早', '晚'], scope: { mode: 'all' }, photoOnly: true,
        items: [item('close', '關門照')],
        warnings: [{ text: '‼️需檢附TO單' }],
        header: '{店名}{班別}班', template: '{編號}{科目}\n{項目清單}'
      },
      {
        id: 'c18', no: '15', title: '單店作業', shifts: ['早', '晚'], scope: { mode: 'items' }, photoOnly: true,
        items: [
          item('open', '開門照', { when: { tags: ['拍貼機'], shifts: ['早'] } }),
          item('booth_on', '拍貼機開機照', { when: { tags: ['拍貼機'], shifts: ['早'] } }),
          item('freezer_out', '《每日早》冷凍櫃智取櫃《外部》清潔', { when: { tags: ['冷凍櫃服務店'], shifts: ['早'] } }),
          item('freezer_in', '《週日早》冷凍櫃智取櫃《內部》清潔', { when: { tags: ['冷凍櫃服務店'], shifts: ['早'], days: [0] } }),
          item('booth_off', '拍貼機關機照', { when: { tags: ['拍貼機'], shifts: ['晚'] } }),
          item('close', '關門照', { when: { tags: ['拍貼機'], shifts: ['晚'] } }),
          item('arcade', '騎樓清潔照', { when: { tags: ['騎樓清潔'] } })
        ],
        header: '{店名}{班別}班', template: '{編號}{科目}\n{項目清單}'
      }
    ]
  };
}

// 不在新版裡的舊科目：c7 夜間上架異常、c10（併入 9 早班）
const DUTY_RETIRED_SUBJECTS = ['c7', 'c10'];

// ---------------- 規範讀寫 ----------------
// ---------------- 公司公告的規範更新（自動加入，只加一次） ----------------
// 每筆會在規範裡新增一個版本，舊版本完整保留，回報日期決定用哪一版。
// 已套用的代號記在 rules.migrations；管理員刪掉該版本後不會再被加回來。
const DUTY_MIGRATIONS = [
  {
    id: '2026-12-17-c7-stay-only',
    effectiveFrom: '2026-12-17',
    name: '2026/12/17 第7科只回報滯留',
    apply(version) {
      const c5 = version.subjects.find(s => s.id === 'c5');
      if (!c5) return false;
      c5.title = '滯留箱數・剩餘櫃位';
      c5.header = '{店名}{班別}班';
      c5.template = '⭕️滯留：{滯留}\n⭕️剩餘櫃位：{剩餘櫃位}';
      // 包裹件數、上架時間、分次驗收、平均秒數、TO 單：欄位保留，只是不顯示
      c5.hideInputs = [...new Set([...(c5.hideInputs || []), 'c5_multi_mode', 'c5_single_box', 'c5_multi_box', 'c5_avg', 'c5_to_in', 'c5_to_out'])];
      return true;
    }
  }
];

function dutyApplyMigrations(rules) {
  rules.migrations = Array.isArray(rules.migrations) ? rules.migrations : [];
  DUTY_MIGRATIONS.forEach(migration => {
    if (rules.migrations.includes(migration.id)) return;
    rules.migrations.push(migration.id);
    // 已經有同一天或更新的版本（管理員自己建過），就不再自動加
    if (rules.versions.some(v => String(v.effectiveFrom) >= migration.effectiveFrom)) return;
    const base = [...rules.versions].filter(v => String(v.effectiveFrom) < migration.effectiveFrom)
      .sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom))).pop();
    if (!base) return;
    const next = JSON.parse(JSON.stringify(base));
    next.id = migration.effectiveFrom;
    next.name = migration.name;
    next.effectiveFrom = migration.effectiveFrom;
    if (migration.apply(next)) rules.versions.push(next);
  });
  return rules;
}

function readDutyRules() {
  try {
    const stored = JSON.parse(appStorage.getItem(DUTY_RULES_KEY) || 'null');
    if (stored && Array.isArray(stored.versions) && stored.versions.length) return dutyApplyMigrations(stored);
  } catch (error) { console.warn('勤務規範讀取失敗，改用預設值', error); }
  return dutyApplyMigrations({ versions: [dutyDefaultVersion()] });
}

function dutyRulesSave(rules) {
  appStorage.setItem(DUTY_RULES_KEY, JSON.stringify(rules));
  if (typeof markCloudPending === 'function') markCloudPending();
}

// 回報日期適用的版本；早於所有版本生效日時回傳 null（沿用舊版）
function getDutyVersionForDate(date) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : formatDateISO(new Date());
  const versions = readDutyRules().versions.filter(v => String(v.effectiveFrom || '') <= day);
  versions.sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)));
  return versions.pop() || null;
}

// ---------------- 條件判斷 ----------------
function dutyStoreContext(shopName, shift, reportData) {
  const date = getStoreRuleDate(reportData);
  const details = getScheduleStoreDetails(shopName) || {};
  const tags = getStoreTagsForDate(shopName, date, details.tags || []) || [];
  const store = (typeof storesData !== 'undefined' ? storesData : []).find(s => getStoreNameIdentity(s.name) === getStoreNameIdentity(shopName)) || {};
  const weekday = new Date(`${date}T12:00:00`).getDay();
  return { date, shift: shift || '早', tags, weekday, store, data: reportData || {} };
}

function dutyHasTag(ctx, tag) { return ctx.tags.some(t => String(t).includes(tag)); }

function dutyMatches(when, ctx) {
  if (!when) return true;
  if (when.shifts && !when.shifts.includes(ctx.shift)) return false;
  if (when.days && !when.days.includes(ctx.weekday)) return false;
  if (when.tags && !when.tags.some(tag => dutyHasTag(ctx, tag))) return false;
  if (when.notTags && when.notTags.some(tag => dutyHasTag(ctx, tag))) return false;
  if (when.positive && !when.positive.every(id => (parseFloat(String(ctx.data[id] ?? '').replace(/[^\d.]/g, '')) || 0) > 0)) return false;
  return true;
}

function dutyApplicableItems(subject, ctx) {
  return (subject.items || []).filter(it => dutyMatches(it.when, ctx));
}

function dutySubjectApplies(subject, ctx) {
  if (subject.enabled === false) return false;
  if (subject.shifts && !subject.shifts.includes(ctx.shift)) return false;
  if (subject.days && !subject.days.includes(ctx.weekday)) return false;
  const scope = subject.scope || { mode: 'all' };
  if (scope.mode === 'tags' && !(scope.tags || []).some(tag => dutyHasTag(ctx, tag))) return false;
  if (scope.mode === 'stores') {
    const id = getStoreNameIdentity(ctx.store.name || '');
    if (!(scope.stores || []).some(name => getStoreNameIdentity(name) === id)) return false;
  }
  if (scope.mode === 'items' && !dutyApplicableItems(subject, ctx).length) return false;
  if ((scope.excludeTags || []).some(tag => dutyHasTag(ctx, tag))) return false;
  return true;
}

// ---------------- 取代：哪些科目要做 ----------------
window.getApplicableSubjects = function (shopName, shift, reportData = null) {
  const version = getDutyVersionForDate(getStoreRuleDate(reportData));
  if (!version) return DUTY_LEGACY.getApplicableSubjects(shopName, shift, reportData);
  const order = version.subjects.map(s => s.id);
  const byOrder = ids => [...new Set(ids)].filter(id => order.includes(id)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  if (reportData?._supportDutyId && reportData?._supportUnlockAll) return [...order];
  if (reportData?._supportDutyId && Array.isArray(reportData?._supportSubjects)) return byOrder(reportData._supportSubjects);
  const ctx = dutyStoreContext(shopName, shift, reportData);
  return version.subjects.filter(subject => dutySubjectApplies(subject, ctx)).map(s => s.id);
};

// ---------------- 範本 ----------------
const DUTY_NUMBER_EMOJI = ['0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];
function dutyNumberEmoji(no) {
  const text = String(no || '');
  if (text === '10') return '🔟';
  return [...text].map(ch => DUTY_NUMBER_EMOJI[Number(ch)] || ch).join('');
}

function dutyItemFieldId(subjectId, key) { return `duty_${subjectId}_${key}`; }

function dutyCalc(name, data) {
  switch (name) {
    case 'c6Lines': return buildC6Lines(data);
    case 'shipNormal': return formatShipTextFromData(data, 'c8_normal_north', 'c8_normal_south');
    case 'shipNdd': return formatShipTextFromData(data, 'c8_ndd_north', 'c8_ndd_south');
    case 'shipFbs': return formatShipTextFromData(data, 'c8_fbs_north', 'c8_fbs_south');
    case 'lockText': return reportValue(data, 'c8_lock_type', 'has') === 'has' ? `‼️寄件櫃共${reportValue(data, 'c8_lock_count', '4')}個鑰匙孔已確認上鎖` : '‼️無寄件櫃';
    case 'c5Count': case 'c5Start': case 'c5End': {
      const part = { c5Count: 'count', c5Start: 'start', c5End: 'end' }[name];
      if (isC5MultiMode(data)) return compactSlashValues([1, 2, 3].map(i => data[`c5_b${i}_${part}`]));
      return reportValue(data, { count: 'c5_count', start: 'c5_startTime', end: 'c5_endTime' }[part], '');
    }
    default: return '';
  }
}

function renderDutyTemplate(template, subject, ctx) {
  const data = ctx.data;
  const shopFull = String(data.shopName || ctx.store.name || '');
  const builtins = {
    店名: shopFull.replace(/-?智取店$/u, '') || '未填門市',
    門市全名: shopFull,
    班別: ctx.shift,
    日期: data.date || '',
    編號: dutyNumberEmoji(subject.no),
    科目: subject.title,
    HD櫃位: String(ctx.store.hdShelf || '').replace(/\s+/g, '/') || 'HD-51/HD-52 或 HD-07/HD-08',
    項目清單: dutyApplicableItems(subject, ctx).map((it, i) => `（${i + 1}）${it.important ? '‼️' : ''}${it.label}${data[dutyItemFieldId(subject.id, it.key)] === true ? ' ✅' : ''}`).join('\n')
  };
  return String(template || '').replace(/\{([^{}|]+)(?:\|([^{}]*))?\}/g, (whole, name, fallback) => {
    const key = name.trim();
    if (key in builtins) return builtins[key];
    const field = subject.fields?.[key];
    if (!field) return fallback ?? whole;
    if (field.calc) return dutyCalc(field.calc, data);
    return reportValue(data, field.id, fallback ?? field.def ?? '');
  });
}

function getDutySubject(subjectId, date) {
  return getDutyVersionForDate(date)?.subjects.find(s => s.id === subjectId) || null;
}

function buildDutySubjectText(subjectId, data = readCurrentDraftObject()) {
  const shop = data.shopName || getCleanShopName();
  const shift = data.shift || document.getElementById('shift')?.value || '早';
  const ctx = dutyStoreContext(shop, shift, data);
  const subject = getDutySubject(subjectId, ctx.date);
  if (!subject) return '';
  const header = renderDutyTemplate(subject.header || '{店名}{班別}班', subject, ctx);
  const body = renderDutyTemplate(subject.template || '', subject, ctx);
  return `${header}\n${body}`.trim();
}

function copyDutySubject(subjectId) {
  autoSave();
  const data = readCurrentDraftObject();
  const ctx = dutyStoreContext(data.shopName || getCleanShopName(), data.shift || document.getElementById('shift')?.value || '早', data);
  const subject = getDutySubject(subjectId, ctx.date);
  if (!subject) return;
  copyText(buildDutySubjectText(subjectId, data), `${subject.no} ${subject.title}`);
}

// 單科複製：新版生效後改用範本，生效前沿用舊格式
['c3', 'c4', 'c5', 'c6', 'c8', 'c9', 'c10', 'c11', 'c12', 'c14', 'c15'].forEach(id => {
  const name = `copy${id.toUpperCase()}`;
  window[name] = function () {
    const date = getStoreRuleDate(readCurrentDraftObject());
    const version = getDutyVersionForDate(date);
    if (!version) return DUTY_LEGACY.copy[name]?.();
    const owner = id === 'c10' ? 'c9' : id;
    return copyDutySubject(owner);
  };
});

// 完整回報（支援群組格式）：依新版順序組成，開頭不再放日期
window.buildFormalSupportReport = function () {
  const data = JSON.parse(getAllData());
  const date = reportValue(data, 'date', getTodayString());
  const version = getDutyVersionForDate(getStoreRuleDate(data));
  if (!version) return DUTY_LEGACY.buildFormalSupportReport();
  const fullShop = reportValue(data, 'shopName', document.getElementById('shopName')?.value || '未填門市');
  const shift = reportValue(data, 'shift', '早');
  const ctx = dutyStoreContext(fullShop, shift, { ...data, date });
  const applicable = getApplicableSubjects(fullShop, shift, data);
  const blocks = version.subjects
    .filter(subject => applicable.includes(subject.id) && !subject.photoOnly && subject.template)
    .map(subject => renderDutyTemplate(subject.template, subject, ctx))
    .filter(text => text.trim());
  const head = renderDutyTemplate('{店名}{班別}班', { no: '', title: '' }, ctx);
  return `${head}\n\n${blocks.join('\n\n')}`.trim();
};

// ---------------- 自訂科目：規範裡新增的科目沒有寫死的卡片，自動產生 ----------------
function ensureDutyCustomCards() {
  const report = document.getElementById('report-tab');
  const flow = report?.querySelector('.report-main-column') || report;
  if (!flow) return;
  const ids = new Set();
  readDutyRules().versions.forEach(v => v.subjects.forEach(s => { if (s.custom) ids.add(s.id); }));
  let created = false;
  ids.forEach(id => {
    if (document.getElementById(`card_${id}`)) return;
    const card = document.createElement('div');
    card.className = 'card duty-custom-card';
    card.id = `card_${id}`;
    card.setAttribute('data-shift', '雙');
    card.innerHTML = '<h3></h3>';
    flow.appendChild(card);
    created = true;
  });
  if (created && typeof setupSubjectConfirmationControls === 'function') setupSubjectConfirmationControls();
}

// 欄位或區塊的隱藏：輸入框連同標籤一起藏；整排都藏了就把那一排也藏
function dutyHideTarget(el) {
  if (!el) return [];
  if (!['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) return [el];
  const cell = el.closest('.row > div');
  if (cell) return [cell];
  const targets = [el];
  const label = el.previousElementSibling;
  if (label?.tagName === 'LABEL') targets.push(label);
  if (el.type === 'checkbox' && el.parentElement && el.parentElement.children.length <= 2) return [el.parentElement];
  return targets;
}

function dutyApplyHiddenInputs(card, ids) {
  card.querySelectorAll('.duty-hidden').forEach(el => el.classList.remove('duty-hidden'));
  ids.forEach(id => dutyHideTarget(document.getElementById(id)).forEach(el => { if (card.contains(el)) el.classList.add('duty-hidden'); }));
  card.querySelectorAll('.row').forEach(row => {
    const cells = [...row.children];
    if (cells.length && cells.every(c => c.classList.contains('duty-hidden'))) row.classList.add('duty-hidden');
  });
}

// ---------------- 畫面：卡片標題、項目清單、提醒、自動值 ----------------
function dutyEscape(text) {
  return String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function applyDutyRulesToCards() {
  const report = document.getElementById('report-tab');
  if (!report) return;
  const data = readCurrentDraftObject();
  const shop = getCleanShopName();
  const shift = document.getElementById('shift')?.value || '早';
  const ctx = dutyStoreContext(shop, shift, data);
  const version = getDutyVersionForDate(ctx.date);
  report.classList.toggle('duty-rules-active', Boolean(version));
  if (!version) { report.querySelectorAll('.duty-hidden').forEach(el => el.classList.remove('duty-hidden')); return; }

  // 卡片順序依規範（舊科目放最後並隱藏）
  if (typeof V82_NUMBERED_SUBJECT_ORDER !== 'undefined') {
    const order = [...version.subjects.map(s => s.id), ...V82_NUMBERED_SUBJECT_ORDER.filter(id => !version.subjects.some(s => s.id === id))];
    if (order.join() !== V82_NUMBERED_SUBJECT_ORDER.join()) V82_NUMBERED_SUBJECT_ORDER.splice(0, V82_NUMBERED_SUBJECT_ORDER.length, ...order);
  }

  const applicable = getApplicableSubjects(shop, shift, data);
  version.subjects.forEach(subject => {
    const card = document.getElementById(`card_${subject.id}`);
    if (!card) return;
    card.setAttribute('data-shift', '雙');
    const shiftLabel = subject.shifts?.length === 1 ? `${subject.shifts[0]}班` : '早＋晚';
    const h3 = card.querySelector('h3');
    const titleHtml = `<span class="duty-no">${dutyEscape(subject.no)}</span>${dutyEscape(subject.title)} <span class="shift-tag ${subject.shifts?.length === 1 ? (subject.shifts[0] === '早' ? 'tag-morning' : 'tag-night') : 'tag-both'}">${shiftLabel}</span>`;
    if (h3 && h3.dataset.dutyTitle !== titleHtml) { h3.innerHTML = titleHtml; h3.dataset.dutyTitle = titleHtml; }
    if (typeof V82_SUBJECT_PHOTO_CONFIG !== 'undefined' && V82_SUBJECT_PHOTO_CONFIG[subject.id]) V82_SUBJECT_PHOTO_CONFIG[subject.id].title = `${subject.no} ${subject.title}`;

    if (!applicable.includes(subject.id)) return;
    // 規範面板：提醒＋項目清單＋（拍照科目）複製
    let panel = card.querySelector(':scope > .duty-rule-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.className = 'duty-rule-panel';
      // 標題可能包在橫排容器裡（例：7 的分次驗收開關），面板一律放在卡片第一層
      const anchor = h3 ? [...card.children].find(child => child === h3 || child.contains(h3)) : null;
      anchor ? anchor.insertAdjacentElement('afterend', panel) : card.prepend(panel);
    }
    const items = dutyApplicableItems(subject, ctx);
    const warnings = (subject.warnings || []).filter(w => dutyMatches(w.when, ctx)).map(w => renderDutyTemplate(w.text, subject, ctx));
    const customFields = Object.entries(subject.fields || {}).filter(([, f]) => f.custom && f.id);
    const showCopy = subject.photoOnly || subject.custom;
    const signature = JSON.stringify([items.map(i => [i.key, i.label, i.type, i.important]), warnings, showCopy, customFields, subject.no, subject.title]);
    if (panel.dataset.signature !== signature) {
      panel.dataset.signature = signature;
      panel.innerHTML = `${warnings.map(w => `<div class="duty-warning">${dutyEscape(w)}</div>`).join('')}
        ${items.length ? `<ul class="duty-items">${items.map((it, i) => {
          const fid = dutyItemFieldId(subject.id, it.key);
          return `<li><label><input type="checkbox" id="${fid}" onchange="autoSave()"${data[fid] === true ? ' checked' : ''}><span>（${i + 1}）${it.important ? '<b class="duty-important">‼️</b>' : ''}${dutyEscape(it.label)}</span>${it.type === 'photo' ? '<span class="duty-item-type">照片</span>' : ''}</label></li>`;
        }).join('')}</ul>` : ''}
        ${customFields.length ? `<div class="duty-fields">${customFields.map(([name, f]) => {
          const value = data[f.id] ?? f.def ?? '';
          const type = f.kind === 'time' ? 'time' : 'text';
          const mode = f.kind === 'number' ? ' inputmode="decimal"' : '';
          return `<div class="duty-field"><label for="${dutyEscape(f.id)}">${dutyEscape(name)}</label><input id="${dutyEscape(f.id)}" type="${type}"${mode} value="${dutyEscape(value)}" oninput="autoSave()"></div>`;
        }).join('')}</div>` : ''}
        ${showCopy ? `<button type="button" class="duty-copy-btn" onclick="copyDutySubject('${subject.id}')">📋 複製【${dutyEscape(subject.no)} ${dutyEscape(subject.title)}】</button>` : ''}`;
    } else {
      items.forEach(it => { const box = document.getElementById(dutyItemFieldId(subject.id, it.key)); if (box && document.activeElement !== box) box.checked = data[box.id] === true; });
    }

    // 隱藏這個版本不需要的欄位（換到別的日期／版本時會再顯示回來）
    dutyApplyHiddenInputs(card, subject.hideInputs || []);
    // 原有的複製按鈕名稱跟著科目編號與名稱
    const legacyCopy = card.querySelector(':scope > .copy-btn');
    const copyLabel = `📋 複製【${subject.no} ${subject.title}】`;
    if (legacyCopy && legacyCopy.textContent !== copyLabel) legacyCopy.textContent = copyLabel;

    // 依門市自動帶值（例：純取店自動「無寄件櫃」）
    (subject.auto || []).forEach(rule => {
      const active = dutyMatches(rule.when, ctx);
      Object.entries(rule.set || {}).forEach(([id, value]) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (active && el.value !== value) { el.value = value; if (id === 'c8_lock_type' && typeof toggleLockInput === 'function') toggleLockInput(); }
        if (rule.lock) { el.disabled = active; el.title = active ? '依門市類型自動帶入' : ''; }
      });
    });
  });

  // 新版已不使用的舊科目
  [...DUTY_RETIRED_SUBJECTS, ...version.subjects.flatMap(s => s.alsoShow || [])].forEach(id => {
    const card = document.getElementById(`card_${id}`);
    if (!card) return;
    const owner = version.subjects.find(s => (s.alsoShow || []).includes(id));
    if (owner && applicable.includes(owner.id)) {
      card.style.display = 'block';
      card.classList.add('duty-merged-card');
      const h3 = card.querySelector('h3');
      const title = `<span class="duty-no">${dutyEscape(owner.no)}</span>${dutyEscape(owner.title)}（上架數據）`;
      if (h3 && h3.dataset.dutyTitle !== title) { h3.innerHTML = title; h3.dataset.dutyTitle = title; }
      const ownerCard = document.getElementById(`card_${owner.id}`);
      if (ownerCard && ownerCard.nextElementSibling !== card) ownerCard.insertAdjacentElement('afterend', card);
      card.querySelector('.subject-confirm-row')?.style.setProperty('display', 'none');
    } else {
      card.style.display = 'none';
    }
  });
}

(function wrapReportRendering() {
  const original = window.updateSubjectConfirmationUI;
  if (typeof original === 'function') {
    window.updateSubjectConfirmationUI = function () {
      try { ensureDutyCustomCards(); } catch (error) { console.error('自訂科目卡片建立失敗', error); }
      const result = original.apply(this, arguments);
      try { applyDutyRulesToCards(); } catch (error) { console.error('勤務規範套用失敗', error); }
      return result;
    };
  }
})();

// ---------------- 匯出給之後的編輯器使用 ----------------
window.DutyRules = {
  key: DUTY_RULES_KEY,
  read: readDutyRules,
  save: dutyRulesSave,
  defaultVersion: dutyDefaultVersion,
  versionForDate: getDutyVersionForDate,
  applies: dutySubjectApplies,
  matches: dutyMatches,
  items: dutyApplicableItems,
  emoji: dutyNumberEmoji,
  retired: DUTY_RETIRED_SUBJECTS,
  hideTarget: dutyHideTarget,
  refresh() { try { updateSubjectConfirmationUI(); } catch (error) { console.error(error); } },
  context: dutyStoreContext,
  render: renderDutyTemplate,
  subjectText: buildDutySubjectText
};

document.addEventListener('DOMContentLoaded', () => { try { ensureDutyCustomCards(); applyDutyRulesToCards(); } catch (error) { console.error(error); } });
