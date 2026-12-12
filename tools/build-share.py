#!/usr/bin/env python3
"""
產生分享版 share/index.html（單一檔案、可離線開啟的示範版）。

分享版 = 正式版原始碼 + 以下轉換：
  1. 所有本地 CSS／JS／函式庫／圖片內嵌成單一 HTML（可直接傳檔或放到任何地方開啟）
  2. 固定使用獨立資料空間 SHARE_PROFILE，不讀寫正式資料
  3. 不連 Supabase（啟動流程換成離線版）、不註冊 Service Worker
  4. 個人到／離店條碼改為示範值
  5. 介面用語「試用」改為「本機」

用法（在 repo 根目錄）：
    python3 tools/build-share.py
發版流程：先改 js/profile.js 的 APP_VERSION（或用 tools/bump-version.py），再執行本腳本並一起 commit。
"""
import base64
import mimetypes
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHARE_PROFILE = 'manager-demo-v8311'   # 沿用舊分享版的資料空間，已開過分享版的人資料不會遺失
PERSONAL_BARCODE = 'SPX62504'
DEMO_BARCODE = 'DEMO0001'

# 用語替換：由長到短，避免部分取代
WORDING = [
    ('試用資料空間', '本機資料'),
    ('試用空間', '本機資料'),
    ('試用網址', '本機網址'),
    ('試用模式', '本機模式'),
    ('試用資料', '本機資料'),
    ('試用', '本機'),
]


def read(rel):
    return (ROOT / rel).read_text(encoding='utf-8')


def data_uri(rel):
    path = ROOT / rel
    mime = mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
    if path.suffix == '.webp':
        mime = 'image/webp'
    return f'data:{mime};base64,' + base64.b64encode(path.read_bytes()).decode()


def inline_images(text):
    return re.sub(r"(['\"])(assets/img/[\w.-]+)\1", lambda m: m.group(1) + data_uri(m.group(2)) + m.group(1), text)


def strip_query(src):
    return src.split('?', 1)[0]


def safe_script(code):
    # 避免程式內容中的 </script> 提前結束標籤
    return code.replace('</script', '<\\/script')


def transform_js(rel, code):
    if rel == 'js/profile.js':
        old = "new URLSearchParams(window.location.search).get('profile') || ''"
        if old not in code:
            sys.exit('build-share: 找不到 profile 判斷式，請更新 tools/build-share.py')
        code = code.replace(old, repr(SHARE_PROFILE))
    if rel == 'js/cloud-sync.js':
        code = re.sub(r"const STORE_V8_DEFAULT_URL='[^']*';", "const STORE_V8_DEFAULT_URL='';", code)
        # 分享版不連雲端：把啟動流程換成只套用外觀與提醒（與舊分享版相同行為，也不會註冊 Service Worker）
        start = code.find('async function initSupabaseV8(){')
        end = code.find("\nwindow.addEventListener('online'", start)
        if start < 0 or end < 0:
            sys.exit('build-share: 找不到 initSupabaseV8，請更新 tools/build-share.py')
        stub = ('async function initSupabaseV8(){window.STORE_V8_CONNECTED=false;'
                'applyV82SidebarPreference();applyV82Appearance();renderV82ReminderCenter();renderV82ReportPhotos()}')
        code = code[:start] + stub + code[end:]
    return code


def main():
    html = read('index.html')

    def link_repl(m):
        rel = strip_query(m.group(1))
        return f'<style>\n{inline_images(read(rel))}\n</style>'
    html = re.sub(r'<link rel="stylesheet" href="((?:css)/[^"]+)">', link_repl, html)

    def script_repl(m):
        rel = strip_query(m.group(1))
        code = read(rel)
        code = transform_js(rel, code)
        if rel.startswith('js/'):
            code = inline_images(code)
        return f'<script>\n{safe_script(code)}\n</script>'
    html = re.sub(r'<script src="((?:js|vendor)/[^"]+)"></script>', script_repl, html)

    html = html.replace(PERSONAL_BARCODE, DEMO_BARCODE)
    for old, new in WORDING:
        html = html.replace(old, new)

    leftovers = re.findall(r'(?:src|href)="(?:css|js|vendor|assets)/', html)
    if leftovers:
        sys.exit(f'build-share: 仍有 {len(leftovers)} 個未內嵌的本地檔案引用')

    out = ROOT / 'share' / 'index.html'
    out.write_text(html, encoding='utf-8')
    print(f'已產生 {out.relative_to(ROOT)}（{out.stat().st_size / 1024 / 1024:.2f} MB）')


if __name__ == '__main__':
    main()
