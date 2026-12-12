/* v8.0.0：Supabase 為主要跨裝置同步；Google Drive 僅保留人工備份。 */
'use strict';
const STORE_V8_CONFIG_KEY='store_v8_supabase_config_v1';
const STORE_V8_SESSION_KEY='store_v8_supabase_session_v1';
const STORE_V8_RESOLVED_VERSION_KEY='store_v8_supabase_resolved_version_v1';
const STORE_V81_QUEUE_KEY='store_v81_sync_queue_v1';
const STORE_V81_LAST_SUCCESS_KEY='store_v81_last_sync_success_v1';
const STORE_V8_DEFAULT_URL='https://wfukoajqjtemcusfqvrb.supabase.co';
const GOOGLE_BACKUP_SYNC=window.syncScheduleToDrive;
let storeV8Session=null,storeV8Member=null,storeV8CloudVersion=null,storeV8PendingCloud=null,storeV8SyncTimer=null,storeV8PullTimer=null,storeV8Pulling=false,storeV8CloudReady=false;
const STORE_V8_LOCAL_META_KEYS=new Set([
  'shopee_cloud_pending','shopee_cloud_file_id','shopee_cloud_modified_time',
  'shopee_last_cloud_sync','shopee_last_local_save','shopee_active_report_date'
]);
function recordSupabaseSyncError(stage,error){
  const detail={stage,message:String(error?.message||error||'未知錯誤'),at:new Date().toISOString()};
  localStorage.setItem('store_v8_sync_error_v1',JSON.stringify(detail));updateSupabaseUI();
}
function clearSupabaseSyncError(){localStorage.removeItem('store_v8_sync_error_v1')}

// v8.0.0：將舊功能的「本機已變更」統一接到 Supabase 防抖同步。
window.scheduleSupabaseSyncFromLocalChange=function(){
  if(window.IS_TRIAL_PROFILE)return;
  setV81QueuePending();
  clearTimeout(storeV8SyncTimer);
  storeV8SyncTimer=setTimeout(()=>syncSupabaseNow(),1200);
};

function readV81Queue(){try{return JSON.parse(localStorage.getItem(STORE_V81_QUEUE_KEY)||'null')}catch{return null}}
function hasV81Pending(){return Boolean(readV81Queue()||appStorage.getItem('shopee_cloud_pending')==='true')}
function setV81QueuePending(){if(!readV81Queue())localStorage.setItem(STORE_V81_QUEUE_KEY,JSON.stringify({count:1,since:new Date().toISOString()}));updateV81SyncCenter()}
function clearV81Queue(){localStorage.removeItem(STORE_V81_QUEUE_KEY);localStorage.setItem(STORE_V81_LAST_SUCCESS_KEY,new Date().toISOString());updateV81SyncCenter()}
function formatV81Time(value){if(!value)return'—';try{return new Date(value).toLocaleString('zh-TW',{hour12:false})}catch{return'—'}}
function updateV81SyncCenter(){
  const queue=readV81Queue(),online=navigator.onLine;
  const network=document.getElementById('sync-network-state'),count=document.getElementById('sync-queue-count'),last=document.getElementById('sync-last-success'),since=document.getElementById('sync-pending-since');
  const pending=hasV81Pending();
  if(network)network.textContent=online?'🟢 線上':'🟠 離線';if(count)count.textContent=pending?String(queue?.count||1):'0';if(last)last.textContent=formatV81Time(localStorage.getItem(STORE_V81_LAST_SUCCESS_KEY));if(since)since.textContent=pending?formatV81Time(queue?.since||appStorage.getItem('shopee_last_local_save')):'—';
}
async function retrySupabaseQueue(){if(!navigator.onLine)return showToast('📴 目前離線，資料已安全留在本機。',3500);if(!hasV81Pending())return showToast('✅ 目前沒有待同步資料。');setV81QueuePending();return syncSupabaseNow({manual:true})}

function getSupabaseConfig(){
  const saved=JSON.parse(localStorage.getItem(STORE_V8_CONFIG_KEY)||'{}');
  const url=(document.getElementById('supabase-project-url')?.value||saved.url||STORE_V8_DEFAULT_URL).trim().replace(/\/$/,'');
  const key=(document.getElementById('supabase-publishable-key')?.value||saved.key||'').trim();
  return{url,key};
}
function saveSupabaseConfig(){
  const config=getSupabaseConfig();
  if(!config.url||!config.key)return showToast('⚠️ 請填入 Project URL 與 Publishable key。',3500);
  localStorage.setItem(STORE_V8_CONFIG_KEY,JSON.stringify(config));
  updateSupabaseUI();showToast('✅ Supabase 設定已儲存在此瀏覽器。');
}
function supabaseHeaders(auth=true){const c=getSupabaseConfig(),h={apikey:c.key,'Content-Type':'application/json'};if(auth&&storeV8Session?.access_token)h.Authorization=`Bearer ${storeV8Session.access_token}`;return h}
async function supabaseRequest(path,{method='POST',body=null,auth=true}={}){
  const c=getSupabaseConfig();if(!c.url||!c.key)throw new Error('請先儲存 Supabase 設定');
  const response=await fetch(c.url+path,{method,headers:supabaseHeaders(auth),body:body===null?undefined:JSON.stringify(body)});
  const text=await response.text();let data=null;try{data=text?JSON.parse(text):null}catch{data=text}
  if(!response.ok)throw new Error(data?.message||data?.msg||data?.error_description||data?.hint||`HTTP ${response.status}`);return data;
}
async function supabaseRpc(name,body={}){await refreshSupabaseSession();return supabaseRequest('/rest/v1/rpc/'+name,{body})}
function saveSupabaseSession(){storeV8Session?localStorage.setItem(STORE_V8_SESSION_KEY,JSON.stringify(storeV8Session)):localStorage.removeItem(STORE_V8_SESSION_KEY)}
async function refreshSupabaseSession(){
  if(!storeV8Session?.refresh_token)return false;
  const expiresAt=Number(storeV8Session.expires_at||0);if(expiresAt>Date.now()+60000)return true;
  try{const oldEmail=storeV8Session.user?.email||storeV8Session.user_email||'';const next=await supabaseRequest('/auth/v1/token?grant_type=refresh_token',{auth:false,body:{refresh_token:storeV8Session.refresh_token}});storeV8Session={...next,expires_at:Date.now()+Number(next.expires_in||3600)*1000,user_email:next.user?.email||oldEmail};saveSupabaseSession();return true}catch(error){console.warn('Supabase session refresh failed',error);return false}
}
async function loginSupabase(){
  try{if(window.IS_TRIAL_PROFILE)throw new Error('試用空間不連接正式 Supabase');saveSupabaseConfig();const email=document.getElementById('supabase-login-email')?.value.trim(),password=document.getElementById('supabase-login-password')?.value;if(!email||!password)throw new Error('請輸入 Email 與密碼');
    const result=await supabaseRequest('/auth/v1/token?grant_type=password',{auth:false,body:{email,password}});storeV8Session={...result,expires_at:Date.now()+Number(result.expires_in||3600)*1000,user_email:result.user?.email||email};saveSupabaseSession();document.getElementById('supabase-login-password').value='';await registerSupabaseMember();showToast('✅ Supabase 登入成功。');
  }catch(error){showToast('⚠️ 登入失敗：'+error.message,4500)}
}
function logoutSupabase(){storeV8Session=null;storeV8Member=null;storeV8CloudVersion=null;saveSupabaseSession();updateSupabaseUI();showToast('已登出 Supabase。')}
async function registerSupabaseMember(){
  storeV8Member=await supabaseRpc('store_app_register_current_user');updateSupabaseUI();
  if(!storeV8Member.approved){showToast('⏳ 帳號等待管理員核准。',4000);return}
  await loadSupabaseCloud({source:'login'});if(storeV8Member.role==='admin')refreshSupabaseMembers();
}
function collectSupabaseSnapshot(){
  if(typeof getDeviceVaultData==='function')getDeviceVaultData();const data={};
  for(let i=0;i<appStorage.length;i++){const key=appStorage.key(i);if(key?.startsWith('shopee_')&&!STORE_V8_LOCAL_META_KEYS.has(key))data[key]=appStorage.getItem(key)}return normalizeSupabaseSnapshot(data);
}
function normalizeSupabaseSnapshot(snapshot){
  const data=Object.fromEntries(Object.entries(snapshot||{}).filter(([key])=>key.startsWith('shopee_')&&!STORE_V8_LOCAL_META_KEYS.has(key)));
  // 草稿格序只屬於裝置畫面；舊版草稿先轉為日期紀錄，再從同步內容排除格序。
  const fallback=snapshot?.shopee_active_report_date||formatDateISO(new Date());
  for(const key of Object.keys(data).filter(key=>/^shopee_report_draft_\d+$/.test(key)).sort((a,b)=>Number(a.split('_').pop())-Number(b.split('_').pop()))){
    const draft=snapshotJSON(data[key],null),date=getDraftDateKey(draft,fallback);
    if(draft?.shopName&&date){
      const dailyKey='shopee_report_daily_'+date,parsed=snapshotJSON(data[dailyKey],[]),rows=Array.isArray(parsed)?[...parsed]:[];
      const identity=getStoreNameIdentity(draft.shopName),index=rows.findIndex(item=>getStoreNameIdentity(item?.shopName||'')===identity&&String(item.shift||'')===String(draft.shift||''));
      const filled=record=>Object.entries(record||{}).some(([field,value])=>/^c\d+_/.test(field)&&value!==''&&value!=null)||Object.values(record?._confirmedSubjects||{}).some(Boolean);
      if(index<0)rows.push(draft);
      else if(reportRecordSavedTime(draft)>reportRecordSavedTime(rows[index])||(!filled(rows[index])&&filled(draft))||(filled(draft)&&reportRecordSavedTime(draft)===reportRecordSavedTime(rows[index])))rows[index]=draft;
      data[dailyKey]=JSON.stringify(rows);
      delete data[key];
    }
  }
  if(!Object.keys(data).some(key=>/^shopee_report_draft_\d+$/.test(key)))delete data.shopee_report_draft_count;
  return data;
}
function snapshotJSON(value,fallback){try{return JSON.parse(value)}catch{return fallback}}
function reportRecordSavedTime(record){return Math.max(0,...['_lastAutoSavedAt','_lastManualSavedAt'].map(key=>Date.parse(record?.[key])||0),...Object.values(record?._confirmedAt||{}).map(value=>Date.parse(value)||0))}
function reportRecordHasValues(record){return Object.entries(record||{}).some(([key,value])=>/^c\d+_/.test(key)&&value!==''&&value!=null)||Object.values(record?._confirmedSubjects||{}).some(Boolean)}
function isMeaningfulScheduleDay(day){
  if(typeof day==='string')return Boolean(day.trim());
  if(Array.isArray(day))return day.length>0;
  if(!day||typeof day!=='object')return false;
  const locations=[day.loc,...(Array.isArray(day.supportLocs)?day.supportLocs:[])].flatMap(value=>String(value||'').split(/[、,，/\n]/)).map(value=>value.trim()).filter(Boolean);
  return locations.length>0||day.isOff===true||['shift','t1','startTime','endTime','note'].some(field=>String(day[field]||'').trim());
}
function hasMeaningfulOperationalData(snapshot=collectSupabaseSnapshot()){
  const schedule=snapshotJSON(snapshot.shopee_user_schedule,'');
  if(schedule&&typeof schedule==='object'&&Object.values(schedule).some(isMeaningfulScheduleDay))return true;
  const hasItems=key=>{const value=snapshotJSON(snapshot[key],null);return Array.isArray(value)?value.length>0:Boolean(value&&typeof value==='object'&&Object.keys(value).length)};
  // 內建門市清單會在全新瀏覽器首次開啟時自動寫入，不能拿來判斷「這台裝置已有勤務資料」。
  if(['shopee_v71_support_duties','shopee_v7_incidents','shopee_report_checkpoints_v1','shopee_v82_report_photo_refs_v1'].some(hasItems))return true;
  return Object.entries(snapshot).some(([key,value])=>{
    if(!/^shopee_report_(draft_|daily_)/.test(key))return false;
    const parsed=snapshotJSON(value,null),items=Array.isArray(parsed)?parsed:[parsed];
    return items.some(item=>item&&typeof item==='object'&&String(item.shopName||'').trim()&&Object.entries(item).some(([field,fieldValue])=>field==='shopName'||(/^c\d+_/.test(field)&&String(fieldValue??'').trim())||field==='_supportDutyId'));
  });
}
let storeV8MergeConflicts=[];
function mergeOperationalSnapshots(remoteSnapshot,localSnapshot){
  storeV8MergeConflicts=[];
  const remote=normalizeSupabaseSnapshot(remoteSnapshot),local=normalizeSupabaseSnapshot(localSnapshot),merged={...remote};
  // 雲端沒有的本機資料鍵先保留；同名非班表資料以已成功寫入雲端的版本為準，避免舊裝置反向覆蓋。
  Object.entries(local).forEach(([key,value])=>{if(!(key in merged))merged[key]=value});
  const remoteSchedule=snapshotJSON(remote.shopee_user_schedule,{}),localSchedule=snapshotJSON(local.shopee_user_schedule,{}),schedule={...remoteSchedule};
  Object.entries(localSchedule).forEach(([date,day])=>{
    if(!(date in schedule)||(!isMeaningfulScheduleDay(schedule[date])&&isMeaningfulScheduleDay(day)))schedule[date]=day;
    else if(day&&typeof day==='object'&&!Array.isArray(day)&&schedule[date]&&typeof schedule[date]==='object'&&!Array.isArray(schedule[date])){
      const cloudDay=schedule[date],supports=[...new Set([...(cloudDay.supportLocs||[]),...(day.supportLocs||[])])];
      if(supports.length){
        const cloudRoute=cloudDay.routeOrder||[],deviceRoute=day.routeOrder||[];
        const preferDevice=supports.every(store=>deviceRoute.includes(store))&&!supports.every(store=>cloudRoute.includes(store));
        const preferred=preferDevice?deviceRoute:cloudRoute,other=preferDevice?cloudRoute:deviceRoute;
        schedule[date]={...cloudDay,supportLocs:supports,routeOrder:[...new Set([...preferred,...other,...supports])]};
      }
    }
  });
  if(Object.keys(schedule).length)merged.shopee_user_schedule=JSON.stringify(schedule);
  const empty=value=>value==null||value===''||(Array.isArray(value)&&!value.length);
  const mergeRecord=(cloud,device)=>{
    if(!cloud||typeof cloud!=='object')return device;
    if(!device||typeof device!=='object')return cloud;
    const cloudTime=reportRecordSavedTime(cloud),deviceTime=reportRecordSavedTime(device);
    if(cloudTime!==deviceTime&&(cloudTime||deviceTime))return deviceTime>cloudTime?{...cloud,...device}:{...device,...cloud};
    const cloudFilled=reportRecordHasValues(cloud),deviceFilled=reportRecordHasValues(device);
    if(!cloudFilled&&deviceFilled)return {...cloud,...device};
    if(cloudFilled&&!deviceFilled)return {...device,...cloud};
    const result={...cloud};
    for(const [field,value] of Object.entries(device)){
      if(empty(result[field])&&!empty(value))result[field]=value;
      else if(!empty(value)&&!empty(result[field])&&JSON.stringify(canonicalSupabaseValue(value))!==JSON.stringify(canonicalSupabaseValue(result[field]))){
        if(/^c\d+_|^_confirmed|^shopName$|^date$/.test(field))storeV8MergeConflicts.push(field);
      }
    }
    return result;
  };
  const mergeRows=(cloud,device)=>{
    const rows=[...cloud];
    for(const item of device){
      const identity=item?.id||[item?.date||'',getStoreNameIdentity(item?.shopName||''),item?.shift||''].join('|');
      const index=rows.findIndex(row=>(row?.id||[row?.date||'',getStoreNameIdentity(row?.shopName||''),row?.shift||''].join('|'))===identity);
      if(index<0)rows.push(item);else rows[index]=mergeRecord(rows[index],item);
    }
    return rows;
  };
  for(const [key,value] of Object.entries(local)){
    if(!(key in remote))continue;
    const cloud=snapshotJSON(remote[key],null),device=snapshotJSON(value,null);
    if(key==='shopee_custom_stores_data'&&Array.isArray(cloud)&&Array.isArray(device)){
      const rows=[...cloud];for(const record of device){const i=rows.findIndex(item=>getStoreNameIdentity(item.name)===getStoreNameIdentity(record.name));if(i<0)rows.push(record);else if(String(record.sourceUpdatedAt||'')>String(rows[i].sourceUpdatedAt||''))rows[i]=record}merged[key]=JSON.stringify(rows);
    }else if(key==='shopee_store_master_history_v1'&&Array.isArray(cloud)&&Array.isArray(device)){
      const rows=[...cloud],seen=new Set(rows.map(item=>item.effectiveDate+'|'+item.sourceLabel));for(const item of device){const id=item.effectiveDate+'|'+item.sourceLabel;if(!seen.has(id)){rows.push(item);seen.add(id)}}rows.sort((a,b)=>String(a.effectiveDate).localeCompare(String(b.effectiveDate)));merged[key]=JSON.stringify(rows.slice(-24));
    }else if(/^shopee_report_(daily_|history_)/.test(key)&&Array.isArray(cloud)&&Array.isArray(device))merged[key]=JSON.stringify(mergeRows(cloud,device));
    else if(/^shopee_report_(draft_\d+$|history_)/.test(key)&&cloud&&device&&!Array.isArray(cloud)&&!Array.isArray(device))merged[key]=JSON.stringify(mergeRecord(cloud,device));
    else if(['shopee_report_checkpoints_v1','shopee_v71_support_duties','shopee_v7_incidents'].includes(key)&&Array.isArray(cloud)&&Array.isArray(device)){
      const seen=new Set(cloud.map(item=>JSON.stringify(canonicalSupabaseValue(item))));
      merged[key]=JSON.stringify([...cloud,...device.filter(item=>!seen.has(JSON.stringify(canonicalSupabaseValue(item))))]);
    }else if(key==='shopee_v82_report_photo_refs_v1'&&cloud&&device)merged[key]=JSON.stringify(mergeV82PhotoIndexes(device,cloud));
  }
  if(local.shopee_report_draft_count)merged.shopee_report_draft_count=String(Math.max(Number(local.shopee_report_draft_count)||0,Number(remote.shopee_report_draft_count)||0));
  return merged;
}
function showCloudStartupGate(message,actionText='開啟雲端登入設定'){
  let gate=document.getElementById('cloud-startup-gate');
  if(!gate){gate=document.createElement('div');gate.id='cloud-startup-gate';gate.style.cssText='position:fixed;inset:0;z-index:5000;background:rgba(15,35,58,.82);display:flex;align-items:center;justify-content:center;padding:18px';gate.innerHTML='<div style="width:min(440px,100%);background:var(--ops-surface);color:var(--ops-text);border-radius:14px;padding:22px;box-shadow:0 18px 55px rgba(0,0,0,.28)"><h3 style="margin:0 0 10px;color:var(--ops-info)">☁️ 載入雲端勤務資料</h3><p id="cloud-startup-gate-message" style="font-size:13px;line-height:1.75;margin:0 0 14px"></p><button id="cloud-startup-gate-action" style="width:100%;background:#2878d0;color:#fff">開啟雲端登入設定</button></div>';document.body.appendChild(gate)}
  document.getElementById('cloud-startup-gate-message').textContent=message;const button=document.getElementById('cloud-startup-gate-action');button.textContent=actionText;button.onclick=()=>{gate.style.display='none';openMoreContext('settings');setTimeout(()=>document.getElementById('supabase-login-email')?.focus(),120)};gate.style.display='flex';
}
function hideCloudStartupGate(){const gate=document.getElementById('cloud-startup-gate');if(gate)gate.style.display='none'}
function describeSupabaseDifference(local,remote){
  const keys=new Set([...Object.keys(local||{}),...Object.keys(remote||{})]);let added=0,removed=0,changed=0;const groups=new Set();
  const groupName=key=>/schedule|shift|roster/i.test(key)?'班表':/sop|knowledge/i.test(key)?'SOP':/report|visit|incident/i.test(key)?'回報／巡店':/device|vault|qr/i.test(key)?'設備／QR':'設定與其他';
  keys.forEach(key=>{if(!(key in(local||{})))added++;else if(!(key in(remote||{})))removed++;else if(local[key]!==remote[key])changed++;if((local||{})[key]!== (remote||{})[key])groups.add(groupName(key))});
  return`差異摘要：雲端新增 ${added} 項、本機新增 ${removed} 項、內容不同 ${changed} 項${groups.size?`｜涉及：${[...groups].join('、')}`:''}`;
}
function canonicalSupabaseValue(value){if(Array.isArray(value))return value.map(canonicalSupabaseValue);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonicalSupabaseValue(value[k])]));return value}
async function hashSupabaseSnapshot(value){const text=JSON.stringify(canonicalSupabaseValue(value)),buffer=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return[...new Uint8Array(buffer)].map(x=>x.toString(16).padStart(2,'0')).join('')}
function createSupabaseRecoverySnapshot(){const recovery=collectSupabaseSnapshot();sessionStorage.setItem('shopee_before_cloud_restore',JSON.stringify(recovery))}
function applySupabaseSnapshot(remoteData,options={}){
  createSupabaseRecoverySnapshot();const keys=[];for(let i=0;i<appStorage.length;i++){const key=appStorage.key(i);if(key?.startsWith('shopee_')&&!STORE_V8_LOCAL_META_KEYS.has(key))keys.push(key)}keys.forEach(key=>appStorage.removeItem(key));
  Object.entries(normalizeSupabaseSnapshot(remoteData)).forEach(([key,value])=>appStorage.setItem(key,value));storeV8CloudReady=true;markCloudSynced();clearV81Queue();hideCloudStartupGate();
  if(Number.isFinite(storeV8CloudVersion))localStorage.setItem(STORE_V8_RESOLVED_VERSION_KEY,String(storeV8CloudVersion));
  handleDailyRollover();reloadStoresDataFromStorage();resetActiveViewsToTodayAfterRestore();updateHistoryDropdown();loadWeekSchedule();renderMonthView();renderDayView();loadData(false);updateDraftLabels();renderTodayDashboard();renderV82ReportPhotos();updateSubjectConfirmationUI();updateReportProgress();updateSupabaseUI();
  if(!options.silent)showToast(options.auto?'☁️ 已自動更新其他裝置的資料。':'☁️ 已套用 Supabase 雲端資料；原本本機資料已建立安全快照。',options.auto?2600:4000);
}
async function loadSupabaseCloud(options={}){
  try{if(window.IS_TRIAL_PROFILE)throw new Error('試用空間不連接正式 Supabase');if(!storeV8Session)throw new Error('請先登入 Supabase');const rows=await supabaseRpc('store_app_load_state'),row=Array.isArray(rows)?rows[0]:rows;if(!row)throw new Error('找不到雲端狀態');storeV8CloudVersion=Number(row.version);updateSupabaseUI();
    const remote=normalizeSupabaseSnapshot(row.payload),local=collectSupabaseSnapshot(),[remoteHash,localHash]=await Promise.all([hashSupabaseSnapshot(remote),hashSupabaseSnapshot(local)]);
    if(remoteHash===localHash){storeV8CloudReady=true;hideCloudStartupGate();markCloudSynced();clearV81Queue();localStorage.setItem(STORE_V8_RESOLVED_VERSION_KEY,String(storeV8CloudVersion));updateSupabaseUI();if(options.manual)showToast('✅ 本機與 Supabase 資料一致。');return row}
    // v8.3.5：新裝置的主題、空草稿等預設鍵不算勤務資料；沒有真正班表／回報時必須優先套用雲端。
    if(!hasMeaningfulOperationalData(local)&&Object.keys(remote).length){applySupabaseSnapshot(remote,{auto:true});return row}
    if(!hasMeaningfulOperationalData(local)&&!Object.keys(remote).length){storeV8CloudReady=true;hideCloudStartupGate();markCloudSynced();clearV81Queue();localStorage.setItem(STORE_V8_RESOLVED_VERSION_KEY,String(storeV8CloudVersion));updateSupabaseUI();return row}
    // 手機可能曾被標成「已同步」，但仍持有雲端沒有的舊週次；不得因沒有 pending 標記就丟棄。
    const mergedCandidate=mergeOperationalSnapshots(remote,local),mergedHash=await hashSupabaseSnapshot(mergedCandidate);
    if(storeV8MergeConflicts.length){storeV8PendingCloud={remoteData:remote,version:storeV8CloudVersion,updatedAt:row.updated_at,diff:describeSupabaseDifference(local,remote)};openSupabaseChoice();return row}
    if(mergedHash!==remoteHash){
      applySupabaseSnapshot(mergedCandidate,{silent:true});
      setV81QueuePending();markCloudPending({schedule:false});storeV8PendingCloud=null;
      if(options.source!=='sync')setTimeout(()=>syncSupabaseNow(),0);
      showToast('☁️ 已合併本機回報、照片索引與班表，等待雲端確認同步完成。',4200);
      return row;
    }
    // v8.3.3：本機沒有待上傳變更時，差異只代表其他裝置有新版，直接自動套用。
    // 只有本機同時存在未同步修改，才開啟衝突選擇，避免 A 更新後 B 還要人工選一次。
    const unresolvedSettings=Object.entries(local).some(([key,value])=>key in remote&&value!==remote[key]&&!/^shopee_(report_|user_schedule$|v71_support_duties$|v7_incidents$|v82_report_photo_refs_v1$)/.test(key));
    if(!hasV81Pending()||!unresolvedSettings){applySupabaseSnapshot(remote,{auto:options.source!=='manual'});return row}
    // v8.3.7：兩台裝置各自持有不同週次時，班表依日期做聯集，不再要求整包二選一。
    // 同一天若兩邊都有內容，以已成功寫入雲端者為準；本機獨有的舊週次會補回雲端。
    storeV8PendingCloud={remoteData:remote,version:storeV8CloudVersion,updatedAt:row.updated_at,diff:describeSupabaseDifference(local,remote)};openSupabaseChoice();return row;
  }catch(error){markCloudPending({schedule:false});recordSupabaseSyncError('下載雲端資料',error);updateSupabaseUI();if(options.manual)showToast('⚠️ 雲端下載失敗：'+error.message,4500);throw error}
}
async function pullLatestSupabaseIfClean(options={}){
  if(storeV8Pulling||window.IS_TRIAL_PROFILE||document.hidden||!navigator.onLine||!storeV8Session||!storeV8Member?.approved)return false;
  if(hasV81Pending())return syncSupabaseNow();
  storeV8Pulling=true;
  try{await loadSupabaseCloud({source:options.source||'auto'});return true}catch{return false}finally{storeV8Pulling=false}
}
function startSupabaseAutoPull(){
  clearInterval(storeV8PullTimer);
  storeV8PullTimer=setInterval(()=>pullLatestSupabaseIfClean({source:'poll'}),15000);
}
let storeV8ConflictToastAt=0;
function openSupabaseChoice(){
  // v8.3.4：版本處理移至設定頁，日常勤務不再被全畫面選擇視窗阻擋。
  const box=document.getElementById('sync-version-conflict'),info=document.getElementById('sync-version-conflict-info');
  if(info)info.textContent=`雲端版本：${storeV8PendingCloud?.version??'—'}｜更新：${storeV8PendingCloud?.updatedAt?new Date(storeV8PendingCloud.updatedAt).toLocaleString('zh-TW',{hour12:false}):'未知'}\n${storeV8PendingCloud?.diff||''}`;
  if(info)info.style.whiteSpace='pre-line';if(box)box.style.display='block';
  if(Date.now()-storeV8ConflictToastAt>30000){storeV8ConflictToastAt=Date.now();showToast('☁️ 同筆資料有差異，請至「備份與資料」查看並選擇版本。',5000)}
}
function closeSupabaseChoice(){document.getElementById('supabase-choice-modal')?.classList.remove('active');const box=document.getElementById('sync-version-conflict');if(box)box.style.display='none'}
function keepLocalSupabaseChoice(){closeSupabaseChoice();markCloudPending({schedule:false});showToast('💾 已保留本機資料，尚未覆蓋雲端。')}
async function overwriteSupabaseChoice(){closeSupabaseChoice();await syncSupabaseNow({manual:true,expectedVersion:storeV8PendingCloud?.version});storeV8PendingCloud=null}
function useSupabaseCloudChoice(){if(!storeV8PendingCloud)return;const data=storeV8PendingCloud.remoteData;storeV8PendingCloud=null;closeSupabaseChoice();applySupabaseSnapshot(data)}
async function syncSupabaseNow(options={}){
  const manual=options.manual===true;if(window.IS_TRIAL_PROFILE)return false;
  if(!storeV8Session||!storeV8Member?.approved){setV81QueuePending();markCloudPending({schedule:false});if(manual)showToast('💾 本機已儲存；登入並核准後才能同步。',4000);return false}
  if(storeV8Member.role==='viewer'){if(manual)showToast('🔒 viewer 為唯讀帳號，不能上傳。',4000);return false}
  try{if((!storeV8CloudReady||storeV8CloudVersion===null)&&!Number.isFinite(options.expectedVersion)){await loadSupabaseCloud({source:'sync'});if(!storeV8CloudReady)return false}if(storeV8PendingCloud&&!Number.isFinite(options.expectedVersion)){if(manual)openSupabaseChoice();return false}
    const expected=Number.isFinite(options.expectedVersion)?Number(options.expectedVersion):storeV8CloudVersion;const result=await supabaseRpc('store_app_save_state',{p_payload:collectSupabaseSnapshot(),p_expected_version:expected});const row=Array.isArray(result)?result[0]:result;storeV8CloudVersion=Number(row.version);storeV8PendingCloud=null;clearSupabaseSyncError();markCloudSynced();clearV81Queue();localStorage.setItem(STORE_V8_RESOLVED_VERSION_KEY,String(storeV8CloudVersion));updateSupabaseUI();if(manual)showToast(`✅ Supabase 同步完成（v${storeV8CloudVersion}）。`);return true;
  }catch(error){setV81QueuePending();markCloudPending({schedule:false});recordSupabaseSyncError('上傳雲端資料',error);updateSupabaseUI();if(String(error.message).includes('SYNC_CONFLICT')){await loadSupabaseCloud({source:'conflict'}).catch(()=>{});showToast('⚠️ 雲端已有新版，已阻止覆蓋。請選擇保留資料。',5000)}else if(manual)showToast('⚠️ 同步失敗：'+error.message,4500);return false}
}
function queueSupabaseSync(options={}){if(options.manual)return syncSupabaseNow(options);markCloudPending();return Promise.resolve(false)}
window.syncScheduleToDrive=queueSupabaseSync;
async function syncGoogleBackupManual(){if(typeof GOOGLE_BACKUP_SYNC!=='function')return showToast('⚠️ Google 備份元件尚未載入。');return GOOGLE_BACKUP_SYNC({manual:true})}
function updateSupabaseUI(){
  const errorBox=document.getElementById('sync-last-error');
  let lastError=null;try{lastError=JSON.parse(localStorage.getItem('store_v8_sync_error_v1')||'null')}catch{}
  if(errorBox){errorBox.textContent=lastError?`⚠️ 尚未解決的同步錯誤\n步驟：${lastError.stage}\n原因：${lastError.message}\n時間：${formatV81Time(lastError.at)}`:(!storeV8Session?'目前未登入，這台裝置無法上傳或下載資料。':(!storeV8Member?.approved?'尚未取得帳號核准狀態，無法確認同步。':'尚未記錄傳輸錯誤；請以待同步與最後成功時間確認。'));errorBox.style.color=lastError?'#c0392b':'var(--ops-muted)'}
  const status=document.getElementById('supabase-account-status'),version=document.getElementById('supabase-cloud-version'),sync=document.getElementById('supabase-sync-status');
  window.STORE_V8_CONNECTED=!window.IS_TRIAL_PROFILE&&Boolean(storeV8Session&&storeV8Member?.approved);if(status)status.textContent=window.IS_TRIAL_PROFILE?'試用空間不連接正式雲端':(storeV8Member?(storeV8Member.approved?`${storeV8Member.email}｜${storeV8Member.role}／已核准`:`${storeV8Member.email}｜等待核准`):'尚未登入');if(version)version.textContent=storeV8CloudVersion===null?'—':String(storeV8CloudVersion);if(sync)sync.textContent=window.IS_TRIAL_PROFILE?'僅保存於試用空間':(appStorage.getItem('shopee_cloud_pending')==='true'?'本機已存，等待同步':'本機與 Supabase 已同步');
  if(sync&&!window.IS_TRIAL_PROFILE)sync.textContent=!window.STORE_V8_CONNECTED?'尚未建立雲端連線':lastError?'同步失敗，請查看下方原因':storeV8PendingCloud?'版本差異尚未處理':hasV81Pending()?'本機已存，等待同步':!storeV8CloudReady?'正在確認雲端資料':'雲端最近確認成功';
}
async function refreshSupabaseMembers(){
  const box=document.getElementById('supabase-members');if(!box||storeV8Member?.role!=='admin'){if(box)box.innerHTML='';return}
  try{const rows=await supabaseRpc('store_app_list_members');box.innerHTML='<b style="font-size:13px">帳號權限</b>';rows.forEach(member=>{const row=document.createElement('div');row.style.cssText='display:grid;grid-template-columns:minmax(0,1fr) 100px 70px 64px;gap:6px;align-items:center;padding:7px 0;border-top:1px solid var(--ops-border)';const email=document.createElement('span');email.textContent=member.email;email.style.cssText='font-size:12px;overflow-wrap:anywhere';const role=document.createElement('select');['admin','editor','viewer'].forEach(value=>role.add(new Option(value,value,value===member.role,value===member.role)));const approved=document.createElement('input');approved.type='checkbox';approved.checked=member.approved;approved.style.width='auto';const save=document.createElement('button');save.textContent='儲存';save.onclick=async()=>{try{await supabaseRpc('store_app_update_member',{p_user_id:member.user_id,p_role:role.value,p_approved:approved.checked});showToast('✅ 帳號權限已更新。')}catch(error){showToast('⚠️ 更新失敗：'+error.message,4000)}};row.append(email,role,approved,save);box.appendChild(row)})}catch(error){box.textContent='無法讀取帳號名單：'+error.message}
}
async function refreshCloudSnapshots(){
  const box=document.getElementById('sync-snapshot-list');if(!box)return;
  if(!storeV8Session||!storeV8Member?.approved){box.textContent='請先登入並取得核准。';return}
  box.textContent='讀取雲端快照中…';
  try{const rows=await supabaseRpc('store_app_list_snapshots');if(!rows?.length){box.textContent='尚無歷史快照；下一次資料變更同步時會自動建立。';return}
    box.innerHTML='';rows.forEach(item=>{const row=document.createElement('div');row.style.cssText='display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center;padding:8px 0;border-top:1px solid var(--ops-border)';const label=document.createElement('span');label.textContent=`v${item.source_version}｜${formatV81Time(item.created_at)}｜${Math.max(1,Math.round(Number(item.size_bytes||0)/1024))} KB`;const button=document.createElement('button');button.textContent='預覽／套用';button.onclick=()=>previewCloudSnapshot(item.id);row.append(label,button);box.appendChild(row)})
  }catch(error){box.textContent='快照讀取失敗：'+error.message}
}
async function previewCloudSnapshot(snapshotId){
  try{const rows=await supabaseRpc('store_app_load_snapshot',{p_snapshot_id:snapshotId}),item=Array.isArray(rows)?rows[0]:rows;if(!item)throw new Error('找不到快照');const data=normalizeSupabaseSnapshot(item.payload),diff=describeSupabaseDifference(collectSupabaseSnapshot(),data);const ok=await showAppConfirm({title:`套用雲端快照 v${item.source_version}`,message:`${diff}\n\n套用後只會先還原到本機；editor／admin 可再按「立即同步」更新雲端。`,confirmText:'套用至本機',cancelText:'取消',icon:'🛡️'});if(!ok)return;storeV8CloudVersion=null;applySupabaseSnapshot(data);setV81QueuePending();markCloudPending({schedule:false});showToast('🛡️ 快照已套用至本機，尚未覆蓋雲端。',4500)
  }catch(error){showToast('⚠️ 快照處理失敗：'+error.message,4500)}
}
// v8.2.0：首頁提醒中心。只讀取既有班表與回報完成度，不建立新的勤務資料格式。
function getV82ReminderSummary(){
  const locations=typeof getTodayLocationsForV7==='function'?getTodayLocationsForV7():[];
  const items=[];
  locations.forEach((store,index)=>{const c=getDraftCompletion(index);if(!c.exists)items.push({store,text:'尚未建立巡店回報',kind:'missing'});else if(c.total&&c.confirmed<c.total)items.push({store,text:`尚有 ${c.total-c.confirmed} 個科目未確認`,kind:'partial'});});
  return{locations,items};
}
function renderV82ReminderCenter(){
  const list=document.getElementById('v82-alert-list'),button=document.getElementById('v82-notify-btn');if(!list)return;
  const {locations,items}=getV82ReminderSummary();
  if(button){const supported='Notification'in window;button.disabled=!supported;button.textContent=!supported?'瀏覽器不支援':Notification.permission==='granted'?'通知已開啟':Notification.permission==='denied'?'通知已封鎖':'開啟通知';}
  if(!locations.length){list.innerHTML='<div class="v82-alert-item">今日尚未排班；建立班表後會自動檢查。</div>';return}
  if(!items.length){list.innerHTML='<div class="v82-alert-item"><span>✅ 今日門市回報目前沒有漏填</span><b>狀態良好</b></div>';return}
  list.innerHTML=items.slice(0,5).map((item,index)=>`<button class="v82-alert-item" onclick="openDutyStop(${locations.indexOf(item.store)})"><span><b>${escapeStoreHTML(getShortStoreName(item.store))}</b><br>${escapeStoreHTML(item.text)}</span><span>前往填寫 ›</span></button>`).join('');
}
async function enableV82Notifications(){
  if(!('Notification'in window))return showToast('此瀏覽器不支援系統通知。');
  const permission=await Notification.requestPermission();renderV82ReminderCenter();
  if(permission!=='granted')return showToast('通知尚未開啟，可至瀏覽器網站權限調整。',4000);
  const {items}=getV82ReminderSummary(),body=items.length?`目前有 ${items.length} 間／項回報需要確認。`:'今日巡店回報目前沒有漏填。';
  new Notification('智取店勤務助手',{body,icon:'./icons/icon-192.png'});showToast('🔔 通知與漏填提醒已開啟。');
}
function applyV82SidebarPreference(){
  const collapsed=localStorage.getItem('shopee_v82_sidebar_collapsed')==='true';
  document.body.classList.toggle('v82-sidebar-collapsed',collapsed);
  const button=document.getElementById('v82-sidebar-toggle');if(button)button.textContent=collapsed?'展開工具列 ›':'收合工具列 ‹';
}
function toggleV82Sidebar(){
  const collapsed=!document.body.classList.contains('v82-sidebar-collapsed');
  localStorage.setItem('shopee_v82_sidebar_collapsed',String(collapsed));applyV82SidebarPreference();
}
const V82_APPEARANCE_KEY='shopee_v82_appearance';
const V82_THEME_PRESETS={
  ocean:{sidebar:'#101d31',active:'#233a5e'},sky:{sidebar:'#173c56',active:'#28698f'},
  forest:{sidebar:'#173b35',active:'#286457'},violet:{sidebar:'#2e2448',active:'#4c3d72'}
};
function readV82Appearance(){try{return{theme:'ocean',workColor:'#15947d',restColor:'#7764b5',autoStatus:true,...JSON.parse(appStorage.getItem(V82_APPEARANCE_KEY)||'{}')}}catch{return{theme:'ocean',workColor:'#15947d',restColor:'#7764b5',autoStatus:true}}}
function v82HexToSoft(hex){const clean=String(hex||'').replace('#','');if(!/^[0-9a-f]{6}$/i.test(clean))return'#e4f6f1';const n=parseInt(clean,16),r=(n>>16)&255,g=(n>>8)&255,b=n&255;return`rgba(${r},${g},${b},.12)`}
function applyV82Appearance(){
  const value=readV82Appearance(),preset=V82_THEME_PRESETS[value.theme]||V82_THEME_PRESETS.ocean;
  const isRest=document.body.classList.contains('v82-rest-day'),accent=value.autoStatus&&isRest?value.restColor:value.workColor;
  document.body.style.setProperty('--v82-sidebar',preset.sidebar);document.body.style.setProperty('--v82-sidebar-active',preset.active);document.body.style.setProperty('--v82-status-accent',accent);document.body.style.setProperty('--v82-status-soft',v82HexToSoft(accent));
  document.querySelectorAll('.v82-theme-option').forEach(x=>x.classList.toggle('active',x.dataset.themeId===value.theme));
  const work=document.getElementById('v82-work-color'),rest=document.getElementById('v82-rest-color'),auto=document.getElementById('v82-auto-status');if(work)work.value=value.workColor;if(rest)rest.value=value.restColor;if(auto)auto.checked=value.autoStatus;
}
function setV82Theme(theme){const value=readV82Appearance();value.theme=V82_THEME_PRESETS[theme]?theme:'ocean';appStorage.setItem(V82_APPEARANCE_KEY,JSON.stringify(value));markCloudPending();applyV82Appearance();}
function saveV82Appearance(){const value=readV82Appearance(),work=document.getElementById('v82-work-color'),rest=document.getElementById('v82-rest-color'),auto=document.getElementById('v82-auto-status');if(work)value.workColor=work.value;if(rest)value.restColor=rest.value;if(auto)value.autoStatus=auto.checked;appStorage.setItem(V82_APPEARANCE_KEY,JSON.stringify(value));markCloudPending();applyV82Appearance();showToast('🎨 外觀與勤務狀態色已套用。');}
async function resetV82Appearance(){if(!await showAppConfirm({title:'恢復預設外觀',message:'將工作區主題、上班色與休假色恢復預設值。',confirmText:'恢復預設',icon:'🎨'}))return;appStorage.removeItem(V82_APPEARANCE_KEY);markCloudPending();applyV82Appearance();showToast('已恢復預設外觀。');}
let V82_HEIC_LOADER=null;
function formatV82PhotoError(error){const raw=String(error?.message||error||'未知錯誤');let detail=raw;try{const data=JSON.parse(raw);detail=data.message||data.error||raw}catch{}if(/permission denied for table store_app_members/i.test(raw))return'照片權限尚未升級完成：請在 Supabase 執行「RC7照片權限修正.sql」。';if(/403|unauthorized|accessdenied/i.test(raw))return`照片權限遭拒絕：${detail}`;if(/504|Gateway Time-out/i.test(raw))return'雲端照片服務逾時；系統已自動重試，仍失敗的照片請稍後重新選取。';if(/502|503|Failed to fetch|NetworkError/i.test(raw))return'雲端照片服務暫時不穩定；系統已自動重試，請稍後再補傳失敗照片。';return detail}
function isV82HeicFile(file){return /\.(heic|heif)$/i.test(file?.name||'')||/image\/(heic|heif)/i.test(file?.type||'')}
function loadV82HeicConverter(){if(window.heic2any)return Promise.resolve(window.heic2any);if(V82_HEIC_LOADER)return V82_HEIC_LOADER;V82_HEIC_LOADER=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';script.onload=()=>window.heic2any?resolve(window.heic2any):reject(new Error('HEIC 轉檔元件未載入'));script.onerror=()=>reject(new Error('無法下載 HEIC 轉檔元件，請確認網路'));document.head.appendChild(script)});return V82_HEIC_LOADER}
function canvasCompressV82Photo(source,maxSide,quality){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(new Error('無法讀取圖片'));reader.onload=()=>{const image=new Image();image.onerror=()=>reject(new Error('瀏覽器無法解碼圖片'));image.onload=()=>{const scale=Math.min(1,maxSide/Math.max(image.width,image.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>blob?resolve({blob,preview:canvas.toDataURL('image/jpeg',quality)}):reject(new Error('圖片壓縮失敗')),'image/jpeg',quality)};image.src=reader.result};reader.readAsDataURL(source)})}
async function compressV82Photo(file,maxSide=1600,quality=.82){try{return await canvasCompressV82Photo(file,maxSide,quality)}catch(nativeError){if(!isV82HeicFile(file))throw nativeError;const converter=await loadV82HeicConverter(),result=await converter({blob:file,toType:'image/jpeg',quality:.92}),jpeg=Array.isArray(result)?result[0]:result;if(!(jpeg instanceof Blob))throw new Error('HEIC 轉檔失敗');return canvasCompressV82Photo(jpeg,maxSide,quality)}}
function v82StorageObjectUrl(path,action='object'){const config=getSupabaseConfig(),encoded=String(path).split('/').map(encodeURIComponent).join('/');return`${config.url}/storage/v1/${action}/${V82_PHOTO_BUCKET}/${encoded}`}
async function uploadV82PhotoBlob(blob,scope){if(!navigator.onLine)throw new Error('目前離線');if(!storeV8Session?.user?.id||!storeV8Member?.approved)throw new Error('請先登入並取得核准');if(storeV8Member.role==='viewer')throw new Error('viewer 不可上傳');const id=crypto.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`,path=`${storeV8Session.user.id}/${scope}/${Date.now()}-${id}.jpg`;for(let attempt=0;attempt<3;attempt++){try{const response=await fetch(v82StorageObjectUrl(path),{method:'POST',headers:{...supabaseHeaders(),'Content-Type':'image/jpeg','x-upsert':'false'},body:blob}),bodyText=response.ok?'':await response.text();if(response.ok||(attempt>0&&response.status===409))return path;if(![502,503,504].includes(response.status)||attempt===2)throw new Error(`Storage ${response.status}: ${bodyText||'雲端暫時無回應'}`)}catch(error){const transient=/Storage 50[234]|Gateway Time-out|Failed to fetch|NetworkError/i.test(String(error?.message||error));if(!transient||attempt===2)throw error}await new Promise(resolve=>setTimeout(resolve,1200*(attempt+1)))}throw new Error('照片上傳逾時')}
const V82_PHOTO_LOAD_FAILURES=new Map(),V82_PHOTO_IMAGE_FAILURES=new Map();
function normalizeV82SignedPhotoUrl(signed){if(!signed)return'';if(/^https?:\/\//i.test(signed))return signed;const base=String(getSupabaseConfig().url||'').replace(/\/$/,'');if(signed.startsWith('/storage/v1/'))return`${base}${signed}`;if(signed.startsWith('/object/'))return`${base}/storage/v1${signed}`;return`${base}/storage/v1/${String(signed).replace(/^\/+/, '')}`}
async function hydrateV82PhotoUrl(path,callback,force=false){if(!path||(!force&&V82_PHOTO_URL_CACHE.has(path))||V82_PHOTO_SIGNING.has(path)||!storeV8Session)return;V82_PHOTO_SIGNING.add(path);try{let lastError=null;for(let attempt=0;attempt<2;attempt++){try{const response=await fetch(v82StorageObjectUrl(path,'object/sign'),{method:'POST',headers:{...supabaseHeaders(),'Content-Type':'application/json'},body:JSON.stringify({expiresIn:3600})});if(!response.ok)throw new Error((await response.text())||`照片讀取 ${response.status}`);const data=await response.json(),url=normalizeV82SignedPhotoUrl(data.signedURL||data.signedUrl);if(!url)throw new Error('未取得照片讀取網址');V82_PHOTO_URL_CACHE.set(path,url);V82_PHOTO_LOAD_FAILURES.delete(path);callback?.();return}catch(error){lastError=error;if(attempt===0)await new Promise(resolve=>setTimeout(resolve,700))}}throw lastError}catch(error){V82_PHOTO_LOAD_FAILURES.set(path,(V82_PHOTO_LOAD_FAILURES.get(path)||0)+1);console.warn('照片簽署失敗',error);callback?.()}finally{V82_PHOTO_SIGNING.delete(path)}}
function refreshV82PhotoImage(image,encodedPath){const path=decodeURIComponent(encodedPath),failures=V82_PHOTO_IMAGE_FAILURES.get(path)||0;if(failures>=2){image.outerHTML='<div style="padding:28px 10px;text-align:center;color:var(--ops-danger);">照片暫時讀取失敗<br><button type="button" onclick="retryV82PhotoPath(\''+encodeURIComponent(path)+'\')">重新載入</button></div>';return}V82_PHOTO_IMAGE_FAILURES.set(path,failures+1);V82_PHOTO_URL_CACHE.delete(path);hydrateV82PhotoUrl(path,renderV82ReportPhotos,true)}
function retryV82PhotoPath(encodedPath){const path=decodeURIComponent(encodedPath);V82_PHOTO_LOAD_FAILURES.delete(path);V82_PHOTO_IMAGE_FAILURES.delete(path);V82_PHOTO_URL_CACHE.delete(path);hydrateV82PhotoUrl(path,renderV82ReportPhotos,true)}
async function deleteV82PhotoObject(path){if(!path)throw new Error('缺少照片路徑');const cleanPath=String(path).replace(/^\/+|\/+$/g,'');if(!cleanPath)throw new Error('照片路徑無效');const config=getSupabaseConfig(),url=`${config.url}/storage/v1/object/${V82_PHOTO_BUCKET}`;const response=await fetch(url,{method:'DELETE',headers:{...supabaseHeaders(),'Content-Type':'application/json'},body:JSON.stringify({prefixes:[cleanPath]})});if(!response.ok)throw new Error((await response.text())||`Storage ${response.status}`);V82_PHOTO_URL_CACHE.delete(path)}
const V82_REPORT_PHOTOS_KEY='shopee_v82_report_photo_refs_v1';
function readV82ReportPhotos(){try{return JSON.parse(appStorage.getItem(V82_REPORT_PHOTOS_KEY)||'{}')}catch{return{}}}
let V82_PHOTO_INDEX_REFRESHING=null;
function mergeV82PhotoIndexes(localIndex,remoteIndex){const merged={...remoteIndex};for(const [group,items] of Object.entries(localIndex||{})){const rows=[...(merged[group]||[])],seen=new Set(rows.map(item=>item.path||item.id));for(const item of items||[]){const key=item.path||item.id;if(key&&!seen.has(key)){rows.push(item);seen.add(key)}}merged[group]=rows}return merged}
async function refreshV82PhotoIndexFromSupabase(){if(V82_PHOTO_INDEX_REFRESHING)return V82_PHOTO_INDEX_REFRESHING;if(window.IS_TRIAL_PROFILE||!storeV8Session||!storeV8Member?.approved){renderV82ReportPhotos();return false}V82_PHOTO_INDEX_REFRESHING=(async()=>{try{const rows=await supabaseRpc('store_app_load_state'),row=Array.isArray(rows)?rows[0]:rows,remotePayload=normalizeSupabaseSnapshot(row?.payload||{}),remoteRaw=remotePayload[V82_REPORT_PHOTOS_KEY],remoteIndex=typeof remoteRaw==='string'?JSON.parse(remoteRaw):(remoteRaw||{}),localIndex=readV82ReportPhotos(),merged=mergeV82PhotoIndexes(localIndex,remoteIndex),mergedText=JSON.stringify(merged),localText=JSON.stringify(localIndex),remotePaths=new Set(Object.values(remoteIndex).flat().map(item=>item.path).filter(Boolean)),hasLocalOnly=Object.values(localIndex).flat().some(item=>item.path&&!remotePaths.has(item.path));if(mergedText!==localText)appStorage.setItem(V82_REPORT_PHOTOS_KEY,mergedText);renderV82ReportPhotos();updateSubjectConfirmationUI();updateReportProgress();if(hasLocalOnly){markCloudPending({schedule:false});await syncSupabaseNow({})}return true}catch(error){console.warn('照片索引重新載入失敗',error);return false}finally{V82_PHOTO_INDEX_REFRESHING=null}})();return V82_PHOTO_INDEX_REFRESHING}
function getV82ReportPhotoGroup(){const date=document.getElementById('report-date-picker')?.value||currentViewingReportDateKey||formatDateISO(new Date()),store=getStoreNameIdentity(document.getElementById('shopName')?.value||'');return store?`${date}|${store}`:''}
function renderV82ReportPhotos(){const grid=document.getElementById('v82-report-photo-grid'),status=document.getElementById('v82-report-photo-status'),input=document.getElementById('v82-report-photo-input');if(!grid||!status)return;const group=getV82ReportPhotoGroup();if(input)input.disabled=storeV8Member?.role==='viewer';if(!group){grid.innerHTML='';if(!status.dataset.error)status.textContent='請先選擇門市。';return}const items=readV82ReportPhotos()[group]||[];if(status.dataset.error)status.innerHTML=`<details class="v82-upload-error" open><summary>照片處理／上傳失敗</summary><code>${escapeStoreHTML(status.dataset.error)}</code></details>`;else status.textContent=items.length?`${items.length} 張私有雲端照片`:'尚未附加照片。';grid.innerHTML=items.map(item=>{const url=V82_PHOTO_URL_CACHE.get(item.path);if(!url)hydrateV82PhotoUrl(item.path,renderV82ReportPhotos);return`<div class="v82-photo-item">${url?`<img src="${escapeStoreHTML(url)}" alt="回報照片" onclick="openV82Photo('${encodeURIComponent(item.path)}')">`:'<div style="padding:34px 10px;text-align:center;color:var(--ops-muted);">讀取照片中…</div>'}<small>${escapeStoreHTML(formatV81Time(item.createdAt))}</small>${storeV8Member?.role!=='viewer'?`<button class="v82-photo-delete" onclick="deleteV82ReportPhoto('${item.id}')">刪除</button>`:''}</div>`}).join('')}
async function handleV82ReportPhotos(event){const files=[...(event.target.files||[])];event.target.value='';const group=getV82ReportPhotoGroup();if(!group)return showToast('請先選擇門市。');if(storeV8Member?.role==='viewer')return showToast('viewer 為唯讀帳號。');const status=document.getElementById('v82-report-photo-status');if(status)delete status.dataset.error;for(let i=0;i<files.length;i++){if(status)status.textContent=`${isV82HeicFile(files[i])?'HEIC 轉換 JPEG':'圖片壓縮'} ${i+1}/${files.length}…`;try{const {blob,preview}=await compressV82Photo(files[i]);if(status)status.textContent=`JPEG 上傳私有雲端 ${i+1}/${files.length}…`;const path=await uploadV82PhotoBlob(blob,'report'),data=readV82ReportPhotos(),item={id:crypto.randomUUID?.()||String(Date.now()),path,createdAt:new Date().toISOString(),by:storeV8Member?.email||''};if(!Array.isArray(data[group]))data[group]=[];data[group].push(item);appStorage.setItem(V82_REPORT_PHOTOS_KEY,JSON.stringify(data));V82_PHOTO_URL_CACHE.set(path,preview);markCloudPending()}catch(error){const message=formatV82PhotoError(error);if(status)status.dataset.error=message;showToast('⚠️ 照片上傳失敗，請查看照片區錯誤。',5000);break}}renderV82ReportPhotos()}
function openV82Photo(encodedPath){const path=decodeURIComponent(encodedPath),url=V82_PHOTO_URL_CACHE.get(path);if(url)window.open(url,'_blank','noopener')}
async function deleteV82ReportPhoto(id){const group=getV82ReportPhotoGroup(),data=readV82ReportPhotos(),items=data[group]||[],item=items.find(x=>x.id===id);if(!item)return;if(!await showAppConfirm({title:'刪除雲端照片',message:'照片將從私有 Storage 永久刪除。',confirmText:'確定刪除',danger:true,icon:'📷'}))return;try{await deleteV82PhotoObject(item.path);data[group]=items.filter(x=>x.id!==id);appStorage.setItem(V82_REPORT_PHOTOS_KEY,JSON.stringify(data));markCloudPending();renderV82ReportPhotos();renderV82OptionalDuties();updateSubjectConfirmationUI();updateReportProgress();updateDraftLabels();renderTodayDashboard();showToast('照片已刪除。')}catch(error){showToast('刪除失敗：'+error.message,4200)}}
// RC15：照片是科目附件，每個科目可自由新增一張或多張。
const V82_SUBJECT_PHOTO_CONFIG={
  c1:{title:'科目1・進店',photoOnly:true},c2:{title:'科目2・設備檢查',photoOnly:true},c3:{title:'科目3・逾期包裹'},
  c5:{title:'科目5・驗收／上架'},c6:{title:'科目6・異常包裹'},c7:{title:'科目7・夜間上架異常',photoOnly:true},
  c8:{title:'科目8・離店／空箱盤點'},c9:{title:'科目9・早班打包'},c10:{title:'科目10・早班上架'},
  c11:{title:'科目11・晚班打包'},c12:{title:'科目12・中正速配倉'},c13:{title:'科目13・包裹重新整理',photoOnly:true},
  c14:{title:'科目14・晚班HD上架'},c15:{title:'科目15・AMS入庫／維修'},c16:{title:'科目16・離店',photoOnly:true},
  c17:{title:'科目17・關門照',photoOnly:true},c18:{title:'科目18・指定門市勤務',photoOnly:true}
};
let V82_PENDING_PHOTO_SUBJECT='';
function v82SubjectPhotoPanel(subjectId){return`<div class="v82-subject-photo-panel" data-photo-subject="${subjectId}"><div class="v82-subject-photo-head"><span><b>📷 科目照片</b> <small id="v82-photo-count-${subjectId}">0 張</small></span><button type="button" onclick="triggerV82SubjectPhoto('${subjectId}')">＋ 新增照片</button></div><div id="v82-photo-status-${subjectId}" class="v82-subject-photo-status">可自由新增一張或多張</div><div id="v82-photo-grid-${subjectId}" class="v82-photo-grid"></div></div>`}
function v82PhotoOnlyInstruction(subjectId){if(subjectId!=='c18')return'選擇門市後，可直接拍照或一次選擇多張。';const shop=getCleanShopName(),shift=document.getElementById('shift')?.value||'早';if(/松菸.*旗艦/.test(shop))return shift==='早'?'本班需拍：開門照、拍貼機開機照。':'本班需拍：拍貼機關機照、關門照。';if(/中正.*軍總|軍總/.test(shop))return'本班需拍：騎樓清潔照。';return'本店已標記指定門市勤務，請依當日勤務附圖。'}
function mountV82SubjectPhotoPanels(){
  const photoOnly=document.getElementById('v82-photo-only-subjects');
  if(photoOnly&&!photoOnly.dataset.ready){photoOnly.dataset.ready='1';photoOnly.innerHTML=Object.entries(V82_SUBJECT_PHOTO_CONFIG).filter(([,config])=>config.photoOnly).map(([id,config])=>`<div class="card v82-photo-only-card" id="card_${id}" data-shift="雙"><h3>${escapeStoreHTML(config.title)} <span class="shift-tag tag-both">附圖勤務</span></h3><p class="v82-photo-only-instruction" style="font-size:12px;color:var(--ops-muted);">${escapeStoreHTML(v82PhotoOnlyInstruction(id))}</p>${v82SubjectPhotoPanel(id)}</div>`).join('')+`<div class="card v82-photo-only-card" id="v82-legacy-photo-card" style="display:none;"><h3>舊版未分類照片</h3>${v82SubjectPhotoPanel('legacy')}</div>`;}
  Object.entries(V82_SUBJECT_PHOTO_CONFIG).filter(([,config])=>!config.photoOnly).forEach(([id])=>{const card=document.getElementById(`card_${id}`);if(card&&!card.querySelector(`[data-photo-subject="${id}"]`))card.insertAdjacentHTML('beforeend',v82SubjectPhotoPanel(id));});
  applyV82NumberedSubjectFlow();
}
function triggerV82SubjectPhoto(subjectId){if(!V82_SUBJECT_PHOTO_CONFIG[subjectId])return;const group=getV82ReportPhotoGroup();if(!group)return showToast('請先選擇門市。');if(storeV8Member?.role==='viewer')return showToast('viewer 為唯讀帳號。');V82_PENDING_PHOTO_SUBJECT=subjectId;document.getElementById('v82-report-photo-input')?.click()}
function renderV82ReportPhotos(){
  mountV82SubjectPhotoPanels();
  const group=getV82ReportPhotoGroup(),items=group?(readV82ReportPhotos()[group]||[]):[];
  [...Object.keys(V82_SUBJECT_PHOTO_CONFIG),'legacy'].forEach(subjectId=>{const subjectItems=items.filter(item=>(item.subjectId||'legacy')===subjectId),grid=document.getElementById(`v82-photo-grid-${subjectId}`),count=document.getElementById(`v82-photo-count-${subjectId}`),status=document.getElementById(`v82-photo-status-${subjectId}`);if(count)count.textContent=`${subjectItems.length} 張`;if(status&&!status.dataset.error)status.textContent=group?(subjectItems.length?'已附照片，可繼續新增':'可自由新增一張或多張'):'請先選擇門市';if(!grid)return;grid.innerHTML=subjectItems.map(item=>{const url=V82_PHOTO_URL_CACHE.get(item.path),encodedPath=encodeURIComponent(item.path);if(!url)hydrateV82PhotoUrl(item.path,renderV82ReportPhotos);return`<div class="v82-photo-item">${url?`<img src="${escapeStoreHTML(url)}" alt="${escapeStoreHTML(V82_SUBJECT_PHOTO_CONFIG[subjectId]?.title||'舊版照片')}" onload="V82_PHOTO_IMAGE_FAILURES.delete(decodeURIComponent('${encodedPath}'))" onerror="refreshV82PhotoImage(this,'${encodedPath}')" onclick="openV82Photo('${encodedPath}')">`:'<div style="padding:34px 10px;text-align:center;color:var(--ops-muted);">讀取照片中…</div>'}<small>${escapeStoreHTML(formatV81Time(item.createdAt))}</small>${storeV8Member?.role!=='viewer'?`<button class="v82-photo-delete" onclick="deleteV82ReportPhoto('${item.id}')">刪除</button>`:''}</div>`}).join('');});
  const legacyCard=document.getElementById('v82-legacy-photo-card');if(legacyCard)legacyCard.style.display=items.some(item=>!item.subjectId)?'block':'none';
}
async function handleV82ReportPhotos(event){const files=[...(event.target.files||[])],subjectId=V82_PENDING_PHOTO_SUBJECT,anchor=document.getElementById(`card_${subjectId}`),anchorTop=anchor?.getBoundingClientRect().top;event.target.value='';V82_PENDING_PHOTO_SUBJECT='';const group=getV82ReportPhotoGroup(),config=getV82PhotoTargetConfig(subjectId),status=document.getElementById(`v82-photo-status-${subjectId}`);if(!group)return showToast('請先選擇門市。');if(!config)return showToast('找不到照片所屬科目。');if(storeV8Member?.role==='viewer')return showToast('viewer 為唯讀帳號。');if(status)delete status.dataset.error;let uploaded=0,failed=0,lastError='';for(let i=0;i<files.length;i++){if(status)status.textContent=`${isV82HeicFile(files[i])?'HEIC 轉換 JPEG':'圖片壓縮'} ${i+1}/${files.length}…`;try{const {blob,preview}=await compressV82Photo(files[i]);if(status)status.textContent=`JPEG 上傳私有雲端 ${i+1}/${files.length}…`;const path=await uploadV82PhotoBlob(blob,'report'),data=readV82ReportPhotos(),item={id:crypto.randomUUID?.()||String(Date.now()),path,subjectId,subjectLabel:config.title,storeName:getStoreNameIdentity(document.getElementById('shopName')?.value||''),date:document.getElementById('report-date-picker')?.value||currentViewingReportDateKey||formatDateISO(new Date()),shift:document.getElementById('shift')?.value||'',createdAt:new Date().toISOString(),by:storeV8Member?.email||''};if(!Array.isArray(data[group]))data[group]=[];data[group].push(item);appStorage.setItem(V82_REPORT_PHOTOS_KEY,JSON.stringify(data));V82_PHOTO_URL_CACHE.set(path,preview);markCloudPending();uploaded++}catch(error){failed++;lastError=formatV82PhotoError(error)}}renderV82ReportPhotos();renderV82OptionalDuties();updateSubjectConfirmationUI();updateReportProgress();updateDraftLabels();renderTodayDashboard();if(status&&uploaded)status.textContent='照片索引同步中…';const photoIndexSynced=uploaded?await syncSupabaseNow({}):true;if(status){if(failed){status.dataset.error=lastError;status.innerHTML=`<details class="v82-upload-error" open><summary>已完成 ${uploaded} 張，${failed} 張失敗${photoIndexSynced?'':'；索引等待同步'}</summary><code>${escapeStoreHTML(lastError)}</code></details>`}else{delete status.dataset.error;status.textContent=`已成功新增 ${uploaded} 張照片${photoIndexSynced?'，雲端索引已同步':'，索引等待同步'}`}}showToast(failed?`⚠️ 已上傳 ${uploaded} 張，另有 ${failed} 張失敗${photoIndexSynced?'':'；索引等待同步'}。`:`✅ 已上傳 ${uploaded} 張照片${photoIndexSynced?'，重開後可自動載入':'；索引等待同步'}`,5000);requestAnimationFrame(()=>{if(anchor&&Number.isFinite(anchorTop)){const nextTop=anchor.getBoundingClientRect().top;window.scrollBy(0,nextTop-anchorTop)}})}
const V82_OPTIONAL_DUTY_KEY='shopee_v82_optional_daily_duties_v1';
const V82_NUMBERED_SUBJECT_ORDER=['c1','c2','c3','c4','c5','c6','c7','c8','c9','c10','c11','c12','c13','c14','c15','c16','c17','c18'];
// 只有純拍照科目把照片列為完成條件；其餘科目的照片皆為輔助附件。
const V82_PHOTO_REQUIRED_SUBJECTS=new Set(['c1','c2','c7','c13','c16','c17','c18']);
window.V82_PHOTO_MODULE_READY=true;
function getApplicableSubjects(shopName,shift,reportData=null){
  const allowed=V82_NUMBERED_SUBJECT_ORDER;
  if(reportData?._supportDutyId&&reportData?._supportUnlockAll)return [...allowed];
  if(reportData?._supportDutyId&&Array.isArray(reportData?._supportSubjects))return [...new Set(reportData._supportSubjects)].filter(id=>allowed.includes(id)).sort((a,b)=>allowed.indexOf(a)-allowed.indexOf(b));
  const currentTags=getScheduleStoreDetails(shopName).tags||[],tags=getStoreTagsForDate(shopName,getStoreRuleDate(reportData),currentTags),has=value=>tags.some(tag=>String(tag).includes(value));
  let result=['c1','c2','c4','c5','c6','c8','c15','c16','c17'];
  if(shift==='晚')result.push('c11','c14');else result.push('c3','c9','c10');
  if(has('夜間上架'))result.push('c7');
  if(has('中正速配倉'))result.push('c12');
  if(has('包裹重新分配'))result.push('c13');
  if(has('指定門市勤務'))result.push('c18');
  if(!has('SCS HD打包'))result=result.filter(id=>!['c9','c10','c11'].includes(id));
  if(!has('HD上架'))result=result.filter(id=>id!=='c14');
  return [...new Set(result)].sort((a,b)=>allowed.indexOf(a)-allowed.indexOf(b));
}
function v82PhotoGroupKey(date,store){return store?`${date}|${getStoreNameIdentity(store)}`:''}
function v82SubjectPhotoCount(subjectId,date=currentViewingReportDateKey||formatDateISO(new Date()),store=getCleanShopName(),shift=document.getElementById('shift')?.value||'早'){const items=readV82ReportPhotos()[v82PhotoGroupKey(date,store)]||[];return items.filter(item=>item.subjectId===subjectId&&(!item.shift||item.shift===shift)).length}
function v82RequiredPhotoCount(subjectId,shop=getCleanShopName()){if(subjectId==='c18'&&/松菸.*旗艦/.test(shop))return 2;return V82_PHOTO_REQUIRED_SUBJECTS.has(subjectId)?1:0}
function isSubjectConfirmed(subjectId,data=readCurrentDraftObject()){const shop=data.shopName||getCleanShopName(),shift=data.shift||document.getElementById('shift')?.value||'早',date=currentViewingReportDateKey||formatDateISO(new Date());if(V82_SUBJECT_PHOTO_CONFIG[subjectId]?.photoOnly)return v82SubjectPhotoCount(subjectId,date,shop,shift)>=v82RequiredPhotoCount(subjectId,shop);return data._confirmedSubjects?.[subjectId]===true}
function hasRequiredSubjectPhotos(subjectId,data=readCurrentDraftObject()){const required=v82RequiredPhotoCount(subjectId,data.shopName||getCleanShopName());if(required<=0)return true;const date=currentViewingReportDateKey||formatDateISO(new Date()),shop=data.shopName||getCleanShopName(),shift=data.shift||document.getElementById('shift')?.value||'早';return v82SubjectPhotoCount(subjectId,date,shop,shift)>=required}
// v8.3.4：照片只作佐證與缺件提醒，不再阻止封存；純拍照科目即使未附照片也可略過。
function isSubjectReadyForArchive(subjectId,data=readCurrentDraftObject()){return V82_SUBJECT_PHOTO_CONFIG[subjectId]?.photoOnly?true:isSubjectConfirmed(subjectId,data)}
function getDraftCompletion(index){try{const draft=JSON.parse(appStorage.getItem(`shopee_report_draft_${index+1}`)||'{}');if(!draft.shopName)return{exists:false,percent:0,total:0,confirmed:0};const subjects=getApplicableSubjects(draft.shopName,draft.shift||'早',draft),confirmed=subjects.filter(id=>isSubjectReadyForArchive(id,draft)).length;return{exists:true,percent:subjects.length?Math.round(confirmed/subjects.length*100):100,total:subjects.length,confirmed}}catch{return{exists:false,percent:0,total:0,confirmed:0}}}
function v82ReportTextEntryActive(){const active=document.activeElement,report=document.getElementById('report-tab');return !!(active&&report?.contains(active)&&active.matches('input:not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, select, [contenteditable="true"]'))}
function applyV82NumberedSubjectFlow(){const report=document.getElementById('report-tab');if(!report)return;const flow=report.querySelector('.report-main-column')||report;const editing=v82ReportTextEntryActive();if(!editing){const desired=V82_NUMBERED_SUBJECT_ORDER.map(id=>document.getElementById(`card_${id}`)).filter(Boolean),legacy=document.getElementById('v82-legacy-photo-card'),optional=document.getElementById('v82-optional-duty-card'),support=document.getElementById('support-report-copy-card');[legacy,optional,support].filter(Boolean).forEach(node=>desired.push(node));const desiredSet=new Set(desired),current=[...flow.children].filter(node=>desiredSet.has(node)),needsOrder=current.length!==desired.length||desired.some((node,index)=>current[index]!==node);if(needsOrder)desired.forEach(node=>flow.appendChild(node))}const optional=document.getElementById('v82-optional-duty-card');if(optional)optional.style.display=getV82ReportPhotoGroup()?'block':'none';const holder=document.getElementById('v82-photo-only-subjects');if(holder)holder.style.display='none';document.querySelectorAll('.v82-photo-only-card .subject-confirm-row').forEach(row=>row.remove());const c18=document.getElementById('card_c18');if(c18){const p=c18.querySelector('.v82-photo-only-instruction');if(p)p.textContent=v82PhotoOnlyInstruction('c18')}updateSubjectConfirmationUI();renderV82OptionalDuties()}
function readV82OptionalDuties(){try{return JSON.parse(appStorage.getItem(V82_OPTIONAL_DUTY_KEY)||'{}')}catch{return{}}}
function v82OptionalDutyGroup(){const base=getV82ReportPhotoGroup(),shift=document.getElementById('shift')?.value||'早';return base?`${base}|${shift}`:''}
function getV82CurrentOptionalDuties(){const group=v82OptionalDutyGroup();return group?(readV82OptionalDuties()[group]||[]):[]}
function saveV82OptionalDuties(items){const group=v82OptionalDutyGroup();if(!group)return;const data=readV82OptionalDuties();data[group]=items;appStorage.setItem(V82_OPTIONAL_DUTY_KEY,JSON.stringify(data));markCloudPending();renderV82OptionalDuties()}
function addV82OptionalDuty(){const input=document.getElementById('v82-optional-duty-name'),name=input?.value.trim();if(!v82OptionalDutyGroup())return showToast('請先選擇門市。');if(!name)return showToast('請輸入臨時任務名稱。');saveV82OptionalDuties([...getV82CurrentOptionalDuties(),{id:crypto.randomUUID?.()||String(Date.now()),name,createdAt:new Date().toISOString()}]);input.value='';showToast('已新增今日臨時勤務。')}
function editV82OptionalDuty(id){const items=getV82CurrentOptionalDuties(),item=items.find(x=>x.id===id);if(!item)return;const name=prompt('修改臨時任務名稱',item.name);if(name===null)return;if(!name.trim())return showToast('任務名稱不可空白。');item.name=name.trim();saveV82OptionalDuties(items)}
async function deleteV82OptionalDuty(id){const items=getV82CurrentOptionalDuties(),item=items.find(x=>x.id===id);if(!item)return;if(!await showAppConfirm({title:'刪除臨時勤務',message:`將刪除「${item.name}」及其雲端照片。`,confirmText:'刪除',danger:true,icon:'🗑️'}))return;const group=getV82ReportPhotoGroup(),photos=readV82ReportPhotos(),groupPhotos=photos[group]||[],targets=groupPhotos.filter(photo=>photo.subjectId===`optional:${id}`);try{for(const photo of targets)await deleteV82PhotoObject(photo.path);photos[group]=groupPhotos.filter(photo=>photo.subjectId!==`optional:${id}`);appStorage.setItem(V82_REPORT_PHOTOS_KEY,JSON.stringify(photos));saveV82OptionalDuties(items.filter(x=>x.id!==id));showToast('臨時勤務已刪除。')}catch(error){showToast('刪除失敗：'+error.message,4200)}}
function triggerV82OptionalPhoto(id){V82_PENDING_PHOTO_SUBJECT=`optional:${id}`;document.getElementById('v82-report-photo-input')?.click()}
function getV82PhotoTargetConfig(subjectId){if(V82_SUBJECT_PHOTO_CONFIG[subjectId])return V82_SUBJECT_PHOTO_CONFIG[subjectId];if(String(subjectId).startsWith('optional:')){const id=String(subjectId).slice(9),item=getV82CurrentOptionalDuties().find(x=>x.id===id);return item?{title:item.name,optional:true}:null}return null}
function renderV82OptionalDuties(){const card=document.getElementById('v82-optional-duty-card'),box=document.getElementById('v82-optional-duty-list');if(!card||!box)return;const group=getV82ReportPhotoGroup(),shift=document.getElementById('shift')?.value||'早',photos=group?(readV82ReportPhotos()[group]||[]):[];card.style.display=group?'block':'none';box.innerHTML=getV82CurrentOptionalDuties().map(item=>{const subjectId=`optional:${item.id}`,items=photos.filter(photo=>photo.subjectId===subjectId&&(!photo.shift||photo.shift===shift));items.forEach(photo=>{if(!V82_PHOTO_URL_CACHE.has(photo.path))hydrateV82PhotoUrl(photo.path,renderV82OptionalDuties)});return`<div class="v82-optional-duty-item"><div class="v82-optional-duty-row"><b>${escapeStoreHTML(item.name)}</b><button onclick="triggerV82OptionalPhoto('${item.id}')">＋ 照片</button><button onclick="editV82OptionalDuty('${item.id}')">修改</button><button onclick="deleteV82OptionalDuty('${item.id}')" style="color:#b42318;">刪除</button></div><div class="v82-photo-grid">${items.map(photo=>{const url=V82_PHOTO_URL_CACHE.get(photo.path);return`<div class="v82-photo-item">${url?`<img src="${escapeStoreHTML(url)}" alt="臨時勤務照片" onclick="openV82Photo('${encodeURIComponent(photo.path)}')">`:'<div style="padding:34px 10px;text-align:center;color:var(--ops-muted);">讀取照片中…</div>'}<small>${escapeStoreHTML(formatV81Time(photo.createdAt))}</small><button class="v82-photo-delete" onclick="deleteV82ReportPhoto('${photo.id}')">刪除</button></div>`}).join('')}</div></div>`}).join('')||'<div style="color:var(--ops-muted);font-size:12px;">今日尚未新增臨時勤務。</div>'}
// RC13 導覽修正：恢復小工具獨立主頁簽並保留回報內快捷入口；勤務規則維持整併於更多。
const V82_NAV_ORDER_KEY='shopee_v82_main_nav_order_v1';
// v8.4.0：預設順序調整為手機底部「今日、回報、班表、資料庫、更多」，小工具與報表收進「更多」。
const V82_NAV_DEFAULT=['today-tab','report-tab','schedule-tab','knowledge-tab','tools-tab','reports-tab','settings-tab'];
const V82_NAV_META={'today-tab':['⌂','今日'],'report-tab':['▣','回報'],'tools-tab':['⚒','小工具'],'schedule-tab':['▦','班表'],'reports-tab':['▤','報表'],'knowledge-tab':['☷','資料庫'],'settings-tab':['⚙','更多']};
function setContextTabActive(tabId,index){document.querySelectorAll(`#${tabId} .context-tabs button`).forEach((button,i)=>button.classList.toggle('active',i===index));}
function openReportContext(view='report'){const tab=view==='tools'?'tools-tab':'report-tab';switchMainTab(tab,navButtonFor(tab));setContextTabActive(tab,view==='tools'?1:0);}
function setMorePanelView(view='overview'){
  const overview=document.getElementById('more-overview-panel'),settings=document.getElementById('more-settings-panel');
  if(overview)overview.hidden=view!=='overview';
  if(settings)settings.hidden=view!=='settings';
  setContextTabActive('settings-tab',view==='settings'?2:0);
}
function openMoreContext(view='overview'){
  if(view==='settings'&&typeof ensureGoogleBackupLibs==='function')ensureGoogleBackupLibs();
  if(view==='rules'){
    switchMainTab('rules-tab',navButtonFor('settings-tab'));
    setContextTabActive('rules-tab',1);
    setTimeout(renderDutyRuleCenter,0);
    return;
  }
  switchMainTab('settings-tab',navButtonFor('settings-tab'));
  setMorePanelView(view==='settings'?'settings':'overview');
  if(view==='settings')selectV82SettingsCategory(appStorage.getItem('shopee_v82_settings_category')||'appearance');
  setTimeout(()=>{if(view==='settings')document.getElementById('v82-settings-workbench')?.scrollIntoView({behavior:'smooth',block:'start'});else document.querySelector('#settings-tab .context-tabs')?.scrollIntoView({behavior:'smooth',block:'start'});},30);
}
function readNavigationOrder(){let order=[];try{order=JSON.parse(appStorage.getItem(V82_NAV_ORDER_KEY)||'[]')}catch{}order=Array.isArray(order)?order.filter(x=>V82_NAV_DEFAULT.includes(x)):[];return[...order,...V82_NAV_DEFAULT.filter(x=>!order.includes(x))];}
function applyNavigationOrder(){const nav=document.querySelector('.main-nav');if(!nav)return;readNavigationOrder().forEach(id=>{const button=navButtonFor(id);if(button)nav.appendChild(button);});}
function renderNavigationOrder(){const box=document.getElementById('navigation-order-list');if(!box)return;const order=readNavigationOrder();box.innerHTML=order.map((id,index)=>{const [icon,label]=V82_NAV_META[id];return`<div class="nav-order-item"><span>${icon}</span><b>${label}</b><button onclick="moveNavigationItem('${id}',-1)" ${index===0?'disabled':''}>↑</button><button onclick="moveNavigationItem('${id}',1)" ${index===order.length-1?'disabled':''}>↓</button></div>`}).join('');}
function openNavigationOrderManager(){openMoreContext('overview');setTimeout(()=>{const card=document.getElementById('navigation-order-card');if(card){card.style.display='block';renderNavigationOrder();card.scrollIntoView({behavior:'smooth',block:'start'});}},60);}
function moveNavigationItem(id,direction){const order=readNavigationOrder(),index=order.indexOf(id),target=index+direction;if(index<0||target<0||target>=order.length)return;[order[index],order[target]]=[order[target],order[index]];appStorage.setItem(V82_NAV_ORDER_KEY,JSON.stringify(order));markCloudPending();applyNavigationOrder();renderNavigationOrder();showToast('主導覽順序已更新。');}
async function resetNavigationOrder(){if(!await showAppConfirm({title:'恢復導覽順序',message:'將主要頁簽恢復為：今日、回報、班表、資料庫、小工具、報表、更多。手機底部會顯示前四個與「更多」。',confirmText:'恢復預設',icon:'↕'}))return;appStorage.removeItem(V82_NAV_ORDER_KEY);markCloudPending();applyNavigationOrder();renderNavigationOrder();showToast('已恢復預設導覽順序。');}
document.addEventListener('DOMContentLoaded',applyNavigationOrder);

// RC10 勤務規則中心：先使用獨立資料鍵驗證主從式管理介面，不直接改寫現行班表與勤務資料庫。
const V82_RULE_CENTER_KEY='shopee_v82_rule_center_candidate_v1';
const V82_RULE_CATEGORIES={
  shifts:{icon:'🕒',label:'班別',description:'開始時間與班別代碼'},
  weekly:{icon:'📅',label:'每週固定勤務',description:'依星期重複的工作'},
  monthly:{icon:'🗓️',label:'每月固定勤務',description:'依月週次重複的工作'},
  reminders:{icon:'🔔',label:'提醒規則',description:'時間與漏填提示'}
};
const V82_RULE_DEFAULTS={
  shifts:[['白班','CSNU01','08:00','每日','全天'],['早班','SHIFT-EARLY','06:00','每日','早班'],['中班','SHIFT-MID','12:00','每日','全天'],['午班','SHIFT-PM','12:00','每日','全天'],['小夜','SHIFT-EVE','20:00','每日','晚班'],['大夜','SHIFT-NIGHT','00:00','每日','晚班']],
  weekly:[['繳費機','W-MON-PAY','','每週一','早班'],['掃地拖地','W-TUE-CLEAN','','每週二','晚班'],['清潔門框','W-WED-DOOR','','每週三','晚班'],['倒垃圾','W-THU-TRASH','','每週四','早班'],['盤點空箱','W-THU-BOX','','每週四','晚班']],
  monthly:[['清潔玻璃','M-W1-GLASS','','每月第一週','全天'],['清潔智取櫃上方','M-W2-TOP','','每月第二週','全天'],['清潔操作桌與招牌燈點檢','M-W3-DESK','','每月第三週','全天'],['蜘蛛網清潔與紙箱回收','M-W4-WALL','','每月第四週','全天']],
  reminders:[['勤務開始提醒','R-START','18:30','上班日','全天'],['漏填檢查','R-MISSING','22:15','上班日','全天'],['照片上傳確認','R-PHOTO','22:20','上班日','全天']]
};
let activeDutyRuleCategory='shifts',selectedDutyRuleId='';
function makeDutyRule(category,row,index){return{id:`rule-${category}-${index+1}`,category,name:row[0],code:row[1],time:row[2],cycle:row[3],shift:row[4],order:index+1,note:'',enabled:true};}
function getDutyRules(){let items=[];try{items=JSON.parse(appStorage.getItem(V82_RULE_CENTER_KEY)||'[]')}catch{}if(!Array.isArray(items)||!items.length){items=Object.entries(V82_RULE_DEFAULTS).flatMap(([category,rows])=>rows.map((row,index)=>makeDutyRule(category,row,index)));appStorage.setItem(V82_RULE_CENTER_KEY,JSON.stringify(items));}return items;}
function saveDutyRules(items){appStorage.setItem(V82_RULE_CENTER_KEY,JSON.stringify(items));markCloudPending();}
function openDutyRuleCenter(){openMoreContext('rules');setTimeout(()=>document.getElementById('duty-rule-center')?.scrollIntoView({behavior:'smooth',block:'start'}),80);}
function selectDutyRuleCategory(category){if(!V82_RULE_CATEGORIES[category])return;activeDutyRuleCategory=category;selectedDutyRuleId='';resetDutyRuleDraft(false);renderDutyRuleCenter();}
function dutyRuleSummary(rule){return [rule.time,rule.cycle,rule.shift].filter(Boolean).join('・')||'尚未設定';}
function renderDutyRuleCenter(){const categoryBox=document.getElementById('rule-category-list'),body=document.getElementById('rule-table-body');if(!categoryBox||!body)return;const all=getDutyRules();categoryBox.innerHTML=Object.entries(V82_RULE_CATEGORIES).map(([id,item])=>{const count=all.filter(x=>x.category===id).length;return`<button class="rule-category ${id===activeDutyRuleCategory?'active':''}" onclick="selectDutyRuleCategory('${id}')"><span>${item.icon}</span><span><b>${item.label}</b><small style="display:block;">${item.description}</small></span><small>${count}</small></button>`}).join('');const q=(document.getElementById('rule-search')?.value||'').trim().toLowerCase(),items=all.filter(x=>x.category===activeDutyRuleCategory&&(!q||[x.name,x.code,x.cycle,x.shift,x.note].join(' ').toLowerCase().includes(q))).sort((a,b)=>(a.order||0)-(b.order||0));body.innerHTML=items.length?items.map(x=>`<tr class="${x.id===selectedDutyRuleId?'selected':''}" onclick="selectDutyRule('${x.id}')"><td>${x.order||'—'}</td><td><b>${escapeStoreHTML(x.name)}</b></td><td>${escapeStoreHTML(x.code||'—')}</td><td>${escapeStoreHTML(dutyRuleSummary(x))}</td><td><span class="rule-status ${x.enabled?'':'off'}">${x.enabled?'啟用':'停用'}</span></td></tr>`).join(''):`<tr><td colspan="5" style="padding:22px;text-align:center;color:var(--ops-muted);">此分類尚無規則</td></tr>`;}
function selectDutyRule(id){const rule=getDutyRules().find(x=>x.id===id);if(!rule)return;selectedDutyRuleId=id;document.getElementById('rule-id').value=rule.id;document.getElementById('rule-name').value=rule.name||'';document.getElementById('rule-code').value=rule.code||'';document.getElementById('rule-time').value=rule.time||'';document.getElementById('rule-cycle').value=rule.cycle||'';document.getElementById('rule-shift').value=rule.shift||'全天';document.getElementById('rule-order').value=rule.order||1;document.getElementById('rule-note').value=rule.note||'';document.getElementById('rule-enabled').checked=rule.enabled!==false;document.getElementById('rule-editor-title').textContent=`編輯：${rule.name}`;renderDutyRuleCenter();if(matchMedia('(max-width:700px)').matches)document.querySelector('.rule-editor')?.scrollIntoView({behavior:'smooth',block:'start'});}
function resetDutyRuleDraft(render=true){selectedDutyRuleId='';['rule-id','rule-name','rule-code','rule-time','rule-cycle','rule-note'].forEach(id=>{const el=document.getElementById(id);if(el)el.value=''});const order=document.getElementById('rule-order'),shift=document.getElementById('rule-shift'),enabled=document.getElementById('rule-enabled'),title=document.getElementById('rule-editor-title');if(order)order.value=getDutyRules().filter(x=>x.category===activeDutyRuleCategory).length+1;if(shift)shift.value='全天';if(enabled)enabled.checked=true;if(title)title.textContent=`新增：${V82_RULE_CATEGORIES[activeDutyRuleCategory].label}`;if(render)renderDutyRuleCenter();}
function newDutyRule(){resetDutyRuleDraft();document.getElementById('rule-name')?.focus();if(matchMedia('(max-width:700px)').matches)document.querySelector('.rule-editor')?.scrollIntoView({behavior:'smooth',block:'start'});}
function saveDutyRule(event){event?.preventDefault();const name=document.getElementById('rule-name').value.trim();if(!name)return showToast('請輸入規則名稱。');const items=getDutyRules(),id=document.getElementById('rule-id').value||`rule-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,rule={id,category:activeDutyRuleCategory,name,code:document.getElementById('rule-code').value.trim(),time:document.getElementById('rule-time').value,cycle:document.getElementById('rule-cycle').value.trim(),shift:document.getElementById('rule-shift').value,order:Math.max(1,Number(document.getElementById('rule-order').value)||1),note:document.getElementById('rule-note').value.trim(),enabled:document.getElementById('rule-enabled').checked};const index=items.findIndex(x=>x.id===id);if(index>=0)items[index]=rule;else items.push(rule);saveDutyRules(items);selectedDutyRuleId=id;renderDutyRuleCenter();selectDutyRule(id);showToast(index>=0?'勤務規則已更新。':'勤務規則已新增。');}
async function deleteDutyRule(){if(!selectedDutyRuleId)return showToast('請先選擇要刪除的規則。');const items=getDutyRules(),rule=items.find(x=>x.id===selectedDutyRuleId);if(!rule)return;if(!await showAppConfirm({title:'刪除勤務規則',message:`確定刪除「${rule.name}」？目前仍是獨立試作資料，不會刪除正式班表。`,confirmText:'確定刪除',danger:true,icon:'⚙️'}))return;saveDutyRules(items.filter(x=>x.id!==selectedDutyRuleId));resetDutyRuleDraft();showToast('勤務規則已刪除。');}
function duplicateDutyRule(){if(!selectedDutyRuleId)return showToast('請先選擇要複製的規則。');const items=getDutyRules(),source=items.find(x=>x.id===selectedDutyRuleId);if(!source)return;const copy={...source,id:`rule-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,name:`${source.name}（複製）`,code:source.code?`${source.code}-COPY`:'',order:items.filter(x=>x.category===source.category).length+1};items.push(copy);saveDutyRules(items);selectDutyRule(copy.id);showToast('已複製勤務規則。');}
function moveDutyRule(direction){if(!selectedDutyRuleId)return showToast('請先選擇要移動的規則。');const items=getDutyRules(),group=items.filter(x=>x.category===activeDutyRuleCategory).sort((a,b)=>(a.order||0)-(b.order||0)),index=group.findIndex(x=>x.id===selectedDutyRuleId),target=index+direction;if(index<0||target<0||target>=group.length)return showToast('已經到最前或最後。');[group[index].order,group[target].order]=[group[target].order,group[index].order];saveDutyRules(items);renderDutyRuleCenter();}
document.addEventListener('DOMContentLoaded',()=>{renderDutyRuleCenter();resetDutyRuleDraft(false);});
async function initSupabaseV8(){
  // v8.1.0：正式化清除功能名稱；即使瀏覽器保留舊的按鈕狀態，載入時也強制校正。
  const clearMemoryButton=document.getElementById('clear-web-memory-btn');
  if(clearMemoryButton&&!window.IS_TRIAL_PROFILE)clearMemoryButton.textContent='🧹 清除本應用網頁記憶';
  const config=JSON.parse(localStorage.getItem(STORE_V8_CONFIG_KEY)||'{}');const url=document.getElementById('supabase-project-url'),key=document.getElementById('supabase-publishable-key');if(url)url.value=config.url||STORE_V8_DEFAULT_URL;if(key)key.value=config.key||'';storeV8Session=JSON.parse(localStorage.getItem(STORE_V8_SESSION_KEY)||'null');
  const hasLocalWork=hasMeaningfulOperationalData();
  if(!config.key){if(!hasLocalWork)showCloudStartupGate('這台裝置尚未完成雲端連線，系統不會再用空白班表冒充同步結果。請先設定 Publishable key 並登入一次。');updateSupabaseUI()}
  else if(!storeV8Session){if(!hasLocalWork)showCloudStartupGate('這台裝置尚未登入。登入後系統會先下載雲端班表與回報，再開放操作。');updateSupabaseUI()}
  else{await refreshSupabaseSession();try{await registerSupabaseMember();await refreshCloudSnapshots();hideCloudStartupGate()}catch(error){recordSupabaseSyncError("啟動雲端連線",error);console.warn(error);if(!hasLocalWork)showCloudStartupGate('目前無法載入雲端勤務資料，已阻止空白資料覆蓋雲端。請重新登入或檢查網路。','重新開啟登入設定');updateSupabaseUI()}}
  if(appStorage.getItem('shopee_cloud_pending')==='true')setV81QueuePending();else updateV81SyncCenter();
  startSupabaseAutoPull();
  // RC16 手機輸入保護：回報頁使用期間不得有 2.5 秒全域 DOM 輪詢；提醒與照片改由載入、儲存、切店及資料增刪事件更新。
  applyV82SidebarPreference();applyV82Appearance();renderV82ReminderCenter();renderV82ReportPhotos();
  if('serviceWorker'in navigator)navigator.serviceWorker.register('./store-app-sw.js').catch(error=>console.warn('Service Worker',error));
}
window.addEventListener('online',()=>{updateV81SyncCenter();setTimeout(()=>hasV81Pending()?syncSupabaseNow():pullLatestSupabaseIfClean({source:'online'}),500)});
window.addEventListener('offline',updateV81SyncCenter);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&navigator.onLine)setTimeout(()=>hasV81Pending()?syncSupabaseNow():pullLatestSupabaseIfClean({source:'foreground'}),350)});
window.addEventListener('focus',()=>{if(navigator.onLine)setTimeout(()=>hasV81Pending()?syncSupabaseNow():pullLatestSupabaseIfClean({source:'focus'}),250)});
window.addEventListener('DOMContentLoaded',initSupabaseV8);
