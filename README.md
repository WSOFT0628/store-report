# 智取店勤務助手

蝦皮智取店巡店、科目回報、班表與勤務資料管理工具。

**目前版本：v8.8.1**

## 線上使用

- 正式版：https://wsoft0628.github.io/store-report/

## 主要功能

- 今日勤務儀表板與跨店巡店進度
- 巡店科目 4、5、6、8、15 填表與完整回報複製
- 班表匯入、日／週／月檢視及 Excel／PDF 報表
- 臨時勤務支援、固定週／月勤務與異常交接
- SOP／勤務資料庫、設備資料及 QR 管理
- 手機快速輸入、內建計算機與離線使用
- JSON 本機備份、還原與安全快照

## 檔案結構

```
index.html            頁面結構（HTML）
css/app.css           主要樣式
css/v84.css           v8.4 介面整理層（按鈕層級、手機導覽、危險操作區等）
js/profile.js         版本號、儲存層（IndexedDB）與啟動器；正式／試用資料空間隔離（最先載入）
js/google-backup.js   Google Drive 人工備份（Google 元件按需載入）
js/app.js             主程式：回報、班表、首頁、資料庫、報表
js/cloud-sync.js      Supabase 同步、設定中心、導覽排序
js/duty-rules.js      勤務規範引擎：科目順序、門市範圍、項目、提醒、複製格式
js/report-flow.js     巡店回報「一次一科」介面
js/duty-rules-editor.js 勤務規範編輯器（更多 → 勤務規範）
js/settings-home.js   設定首頁（帳號卡＋分組清單）
js/ui-v84.js          手機導覽收合、快速上下按鈕
vendor/               xlsx-js-style、jsPDF、JsBarcode（本地化，離線也能匯出）
assets/img/           紙捲蓋 QR、預設 SOP 圖
store-app-sw.js       離線快取 Service Worker
tools/                發版與建置腳本
```

程式仍為一般 `<script>`，不需要 Node 或建置步驟，直接推到 GitHub Pages 即可上線。

## 發版流程

1. 修改程式並在本機用瀏覽器測試（可用 `python3 -m http.server` 開啟）。
2. 更新版本號：
   ```
   python3 tools/bump-version.py 8.4.1
   ```
3. 一起 commit `index.html`、`js/`、`css/`、`store-app-sw.js`、`README.md`。

不要再把候選版（rc／candidate）HTML 放在 repo 根目錄：GitHub Pages 會把它們公開成可登入的網址。測試請開新分支。

## 勤務規範

科目的編號與順序、早晚班、哪些門市要做、要拍的項目、現場提醒（‼️）與複製出去的格式，都由「勤務規範」資料決定，不寫死在程式裡。

- 預設為 **2026/12 新版回報順序**（15 項），生效日 2026-12-13；生效日之前的回報沿用舊規則。
- 門市範圍依門市資料的標籤決定（例：8 包裹重新整理＝「包裹重新分配」標籤）。公司更新門市一覽 Excel 後，從「門市管理 → 匯入門市資料 Excel」匯入即可，不必改程式。
- 純取店自動帶「無寄件櫃」，並隱藏寄件機清空照、寄件櫃正面全景回拍。
- 規範存於 `shopee_duty_rules_v1`，隨 Supabase 同步給所有人。
- 在「更多 → 勤務規範」修改：科目順序、編號、班別、門市範圍（全部／標籤／指定門市）、星期、項目、提醒、自訂欄位、複製格式與預覽；公司公告新規定時用「複製成新版本」並設定生效日。只有管理員可以修改。
- 規範裡新增的科目（custom）沒有寫死的卡片，回報頁會自動產生，自訂欄位 ID 為 `dx_<科目>_<亂數>`。

## 本機儲存

- 本機資料存在瀏覽器的 **IndexedDB**（資料庫 `store-report-app`）。wsoft0628.github.io 底下的其他專案共用同一份 localStorage（約 5 MB），所以勤務助手不再使用 localStorage 存放資料。
- 第一次開啟 v8.6.0 時，會自動把 localStorage 裡勤務助手的資料（`shopee_`、`clock_format_`、`localonly_`）搬到 IndexedDB，確認寫入成功後才從 localStorage 刪除；其他專案的資料不受影響。
- 瀏覽器不支援 IndexedDB 時，自動退回 localStorage。
- 主程式由 `js/profile.js` 在資料載入完成後依序載入（`index.html` 內以 `data-src` 標記）。

## 雲端架構

- 使用 Supabase 帳號密碼登入，不開放自行註冊
- 管理員建立、核准並設定 Admin／Editor／Viewer 權限
- Supabase 為日常跨裝置同步的唯一來源，以版本鎖防止不同裝置互相覆蓋
- 本機資料可離線使用，恢復連線後再同步
- Google Drive 僅保留為使用者主動執行的人工備份

## 權限

| 角色 | 雲端讀取 | 雲端寫入 | 帳號管理 |
|---|---:|---:|---:|
| Admin | ✅ | ✅ | ✅ |
| Editor | ✅ | ✅ | — |
| Viewer | ✅ | — | — |

前端的權限只用來隱藏按鈕；真正阻擋寫入要靠 Supabase 資料表的 RLS 規則，調整角色時請一併確認。

## 注意事項

- 發生資料版本差異時，請先確認本機與雲端內容再選擇，避免誤覆蓋。
- Google Drive 不參與 Supabase 資料版本判定。

© WSOFT／黃祺崴
