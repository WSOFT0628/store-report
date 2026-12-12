#!/usr/bin/env python3
"""
發版：一次更新所有版本號，並重新產生分享版。

用法（在 repo 根目錄）：
    python3 tools/bump-version.py 8.4.1
會更新：
  - js/profile.js 的 APP_VERSION（程式內唯一版本來源，報表頁尾也用它）
  - index.html 的 <title>、側欄版本、設定頁「目前版本」與所有 ?v= 快取參數
  - store-app-sw.js 的 VERSION（讓使用者裝置換新快取）
  - README.md 的「目前版本」
接著執行 tools/build-share.py 產生 share/index.html。
"""
import datetime
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def sub(rel, pattern, repl, expect=1):
    path = ROOT / rel
    text = path.read_text(encoding='utf-8')
    new, n = re.subn(pattern, repl, text)
    if n < expect:
        sys.exit(f'bump-version: {rel} 找不到 {pattern!r}')
    path.write_text(new, encoding='utf-8')


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r'\d+\.\d+\.\d+', sys.argv[1]):
        sys.exit('用法：python3 tools/bump-version.py 8.4.1')
    v = sys.argv[1]
    today = datetime.date.today().strftime('%Y/%m/%d')
    sub('js/profile.js', r"var APP_VERSION = 'v[\d.]+';", f"var APP_VERSION = 'v{v}';")
    sub('index.html', r'<title>智取店勤務助手 v[\d.]+</title>', f'<title>智取店勤務助手 v{v}</title>')
    sub('index.html', r'<span class="app-version">v[\d.]+</span>', f'<span class="app-version">v{v}</span>')
    sub('index.html', r'<b>目前版本：</b> v[\d.]+ 正式版（[\d/]+）', f'<b>目前版本：</b> v{v} 正式版（{today}）')
    sub('index.html', r'\?v=[\d.]+"', f'?v={v}"', expect=3)
    sub('store-app-sw.js', r"const VERSION = '[\d.]+';", f"const VERSION = '{v}';")
    sub('README.md', r'\*\*目前版本：v[\d.]+\*\*', f'**目前版本：v{v}**')
    subprocess.run([sys.executable, str(ROOT / 'tools' / 'build-share.py')], check=True)
    print(f'已更新為 v{v}，請檢查後 commit。')


if __name__ == '__main__':
    main()
