#!/usr/bin/env python3
"""
stage7_pageviews.py — 議員のWikipedia日本語版記事の閲覧数（日別）を取得する

「いま注目されている議員」「急上昇」の材料。人気や評価ではなく、世の中の関心の大きさの目安。
取得元: Wikimedia REST API（Pageviews）
  https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/ja.wikipedia/all-access/user/{記事名}/daily/{開始}/{終了}
  agent=user（ボットを除いた閲覧）。データは通常1日遅れで確定する。
記事名は src/data/profiles.json（stage5_wiki_profile.py の出力）の wiki.title を使う。

出力: src/data/pageviews.json
  {"meta": {"fetchedAt", "from", "until", "days", "source"},
   "members": {"{議員ID}": [日別の閲覧数（from〜until、古い順）]}}

使い方:
  python pipeline/stage7_pageviews.py            # 直近60日
  python pipeline/stage7_pageviews.py --days 90
"""
import argparse
import datetime
import json
import pathlib
import sys
import time
import urllib.parse

import requests

sys.stdout.reconfigure(line_buffering=True)  # Actionsのログに進捗を逐次出す

ROOT = pathlib.Path(__file__).resolve().parents[1]
PROFILES = ROOT / "src" / "data" / "profiles.json"
OUT = ROOT / "src" / "data" / "pageviews.json"
JST = datetime.timezone(datetime.timedelta(hours=9))
API = "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/ja.wikipedia/all-access/user/{}/daily/{}/{}"
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; Diet member interest statistics)"
WAIT = 0.15   # Wikimedia は名乗りがあれば毎秒数十件まで許容。余裕を持たせる

session = requests.Session()
session.headers.update({"User-Agent": UA, "Accept": "application/json"})


def fetch(title, d0, d1, tries=4):
    url = API.format(urllib.parse.quote(title.replace(" ", "_"), safe=""), d0.strftime("%Y%m%d"), d1.strftime("%Y%m%d"))
    for t in range(tries):
        r = session.get(url, timeout=30)
        if r.status_code == 404:          # 期間中に閲覧が無い・記事が無い
            return {}
        if r.status_code in (429, 500, 502, 503, 504):
            time.sleep(2 * (t + 1))
            continue
        r.raise_for_status()
        time.sleep(WAIT)
        return {it["timestamp"][:8]: it["views"] for it in r.json().get("items", [])}
    raise RuntimeError(f"取得失敗: {title}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=60)
    a = ap.parse_args()
    prof = json.loads(PROFILES.read_text(encoding="utf-8")).get("members", {})
    titles = {mid: p["wiki"]["title"] for mid, p in prof.items() if p.get("wiki", {}).get("title")}
    today = datetime.datetime.now(JST).date()
    d1 = today - datetime.timedelta(days=1)
    d0 = d1 - datetime.timedelta(days=a.days - 1)
    print(f"対象: {len(titles)}名 / 期間 {d0}〜{d1}")

    raw, fail = {}, []
    for i, (mid, title) in enumerate(sorted(titles.items())):
        try:
            raw[mid] = fetch(title, d0, d1)
        except Exception as e:  # noqa: BLE001
            fail.append(f"{mid} {title}: {e}")
        if i % 100 == 99:
            print(f"  {i + 1}/{len(titles)}")

    # 最終日はまだ集計中のことがあるので、どの記事にも値が無い日は期間から外す
    days = []
    d = d0
    while d <= d1:
        days.append(d.strftime("%Y%m%d"))
        d += datetime.timedelta(days=1)
    while days and not any(days[-1] in v for v in raw.values()):
        days.pop()
    members = {mid: [v.get(k, 0) for k in days] for mid, v in raw.items()}

    if len(members) < len(titles) * 0.8:
        sys.exit(f"NG: 取得できた議員が少なすぎます（{len(members)}/{len(titles)}）。書き込みません")
    OUT.write_text(json.dumps({
        "meta": {
            "fetchedAt": datetime.datetime.now(JST).isoformat(timespec="seconds"),
            "from": f"{days[0][:4]}-{days[0][4:6]}-{days[0][6:]}", "until": f"{days[-1][:4]}-{days[-1][4:6]}-{days[-1][6:]}",
            "days": len(days), "source": "Wikimedia Pageviews API（ja.wikipedia、agent=user）",
        },
        "members": members,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    top = sorted(members.items(), key=lambda kv: -sum(kv[1][-7:]))[:10]
    print(f"\n取得: {len(members)}名（失敗 {len(fail)}名）／ 期間 {days[0]}〜{days[-1]}（{len(days)}日）")
    print("■ 直近7日の閲覧数 上位10:")
    for mid, v in top:
        print(f"    {titles[mid]}  {sum(v[-7:]):,}")
    for f in fail[:20]:
        print("  失敗:", f)
    print(f"書き出し: {OUT.relative_to(ROOT)}（{OUT.stat().st_size // 1024}KB）")


if __name__ == "__main__":
    main()
