#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
refcheck_fetch.py

リファレンスチェック（サイトのデータを公式ページと突き合わせる）のために、
衆参の公式ページを取り直して refcheck/pages/ にそのまま保存する。
突き合わせ自体は refcheck.py が保存したページを読んで行う（取得と照合を分ける）。

対象:
  1. 議員名簿  衆：議員一覧（五十音10ページ）・会派別所属議員数
               参：議員一覧・会派別所属議員数・各議員のプロフィール（一覧にある全員）
  2. 参議院の本会議の投票結果  回次ごとの一覧と、一覧にある各投票のページ（全件）
  3. 質問主意書  衆参の回次ごとの一覧

使い方:
  python pipeline/refcheck_fetch.py           # 既定：SLEEP=2 FROM_SESSION=217
"""

import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import urljoin

import requests

sys.stdout.reconfigure(line_buffering=True)

ROOT = Path(__file__).resolve().parent.parent
OUTDIR = ROOT / "refcheck" / "pages"
SLEEP = float(os.environ.get("SLEEP", "2.0"))
FROM_SESSION = int(os.environ.get("FROM_SESSION", "217"))
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; reference check of public data)"

HTTP = requests.Session()
HTTP.headers["User-Agent"] = UA
manifest = []


def save(kind, url, key=None):
    """取得して保存。404 は None。通信エラーは3回まで再試行。"""
    last = None
    for i in range(3):
        try:
            r = HTTP.get(url, timeout=30)
            time.sleep(SLEEP)
            if r.status_code == 404:
                manifest.append({"kind": kind, "url": url, "status": 404})
                return None
            r.raise_for_status()
            name = f"{len(manifest):04d}_{kind}.html"
            (OUTDIR / name).write_bytes(r.content)
            manifest.append({"kind": kind, "url": url, "final": r.url, "status": r.status_code,
                             "file": name, "key": key})
            return r
        except Exception as e:
            last = e
            time.sleep(SLEEP * (2 ** (i + 1)))
    manifest.append({"kind": kind, "url": url, "status": "error", "error": str(last)})
    print(f"NG {url}: {last}", file=sys.stderr)
    return None


def main():
    OUTDIR.mkdir(parents=True, exist_ok=True)

    # ── 1. 名簿 ──
    for i in range(1, 11):
        save("shu_list", f"https://www.shugiin.go.jp/internet/itdb_annai.nsf/html/statics/syu/{i}giin.htm", i)
    for u in ["https://www.shugiin.go.jp/internet/itdb_annai.nsf/html/statics/shiryo/kaiha_m.htm",
              "https://www.shugiin.go.jp/internet/itdb_annai.nsf/html/statics/syu/kaiha_m.htm"]:
        save("shu_kaiha", u)
    save("shu_officer", "https://www.shugiin.go.jp/internet/itdb_annai.nsf/html/statics/shiryo/officer.htm")

    r = save("san_list_current", "https://www.sangiin.go.jp/japanese/joho1/kousei/giin/current/giin.htm")
    list_url, html = None, ""
    if r is not None:
        html = r.content.decode("utf-8", errors="replace")
        if re.search(r"/profile/\d+\.htm", html):
            list_url = r.url
        else:
            m = re.search(r"(\d{3})/giin\.htm", html)
            if m:
                list_url = urljoin(r.url, f"../{m.group(1)}/giin.htm")
                r2 = save("san_list", list_url)
                html = r2.content.decode("utf-8", errors="replace") if r2 is not None else ""
    print(f"参 一覧: {list_url}")
    if list_url:
        base = list_url.rsplit("/", 1)[0] + "/"
        for u in ["giinsu.htm", "kaiha.htm", "giinsu_kaiha.htm"]:
            save("san_kaiha", base + u)
    pids = sorted(set(re.findall(r"/profile/(\d+)\.htm", html)))
    print(f"参 プロフィール {len(pids)}件")
    for n, pid in enumerate(pids, 1):
        save("san_profile", f"https://www.sangiin.go.jp/japanese/joho1/kousei/giin/profile/{pid}.htm", pid)
        if n % 50 == 0:
            print(f"  {n}/{len(pids)}")

    # ── 2. 参議院の投票結果 ──
    misses = 0
    for s in range(FROM_SESSION, FROM_SESSION + 20):
        idx = f"https://www.sangiin.go.jp/japanese/touhyoulist/{s}/vote_ind.htm"
        r = save("vote_index", idx, s)
        if r is None:
            misses += 1
            if misses >= 3:
                break
            continue
        misses = 0
        h = r.content.decode("utf-8", errors="replace")
        links = []
        for m in re.finditer(r'href\s*=\s*["\']?([^"\'\s>]+\.htm)', h, re.I):
            u = urljoin(idx, m.group(1))
            if re.search(r"/touhyoulist/\d+/\d{3}-\d{4}-v\d+\.htm$", u) and u not in links:
                links.append(u)
        print(f"第{s}回 投票 {len(links)}件")
        for u in links:
            save("vote", u, s)

    # ── 3. 質問主意書 ──
    for s in range(FROM_SESSION, FROM_SESSION + 20):
        a = save("shuisho_san", f"https://www.sangiin.go.jp/japanese/joho1/kousei/syuisyo/{s}/syuisyo.htm", s)
        b = save("shuisho_shu", f"https://www.shugiin.go.jp/internet/itdb_shitsumon.nsf/html/shitsumon/kaiji{s}_l.htm", s)
        if a is None and b is None:
            break

    (OUTDIR.parent / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    ok = sum(1 for x in manifest if x.get("file"))
    print(f"\n保存 {ok}件／取得 {len(manifest)}件")


if __name__ == "__main__":
    main()
