#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
「能登」という語を含む発言を国会会議録検索システムのAPIから月ごとに順番に読み、発言者と語の数だけを残す。
発言の本文は保存しない。リクエストは1つずつ送り、間隔をあける。

出力（out/）
  noto.csv.gz   発言ごとの記録（日付・会議・発言者・会派・肩書・役割のラベル・文字数・語の出現数・公式のリンク）
  months.json   月ごとの全発言数と「能登」を含む発言数、Wikipedia の記事の閲覧数
  meta.json     取得の件数と時刻
"""
import csv
import gzip
import json
import os
import re
import sys
import time
import urllib.parse
from calendar import monthrange
from datetime import date, datetime, timezone

import requests

ENDPOINT = "https://kokkai.ndl.go.jp/api/speech"
PV = "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/ja.wikipedia/all-access/user/{}/monthly/20240101/20261231"
SLEEP = float(os.environ.get("SLEEP", "3.0"))
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet questioning)"
HTTP = requests.Session()
HTTP.headers.update({"User-Agent": UA, "Accept": "application/json"})
WORDS = ["能登", "能登半島地震", "豪雨", "大雨", "仮設", "公費解体", "解体", "液状化", "断水", "水道", "漁港", "漁業", "輪島塗", "伝統工芸", "輪島", "珠洲",
         "志賀", "穴水", "七尾", "復興", "復旧", "生活再建", "災害関連死", "関連死", "避難所", "道路", "医療", "介護", "学校", "観光", "予備費", "人口"]
LABEL = re.compile(r"^○\s*([^\s　]+)[\s　]")
TITLES = ["能登半島地震_(2024年)", "令和6年能登半島地震", "2024年能登半島地震", "令和6年9月能登半島豪雨", "令和6年奥能登豪雨"]
made = 0


def get(url, params=None, retries=6):
    global made
    last = None
    for i in range(retries):
        try:
            made += 1
            r = HTTP.get(url, params=params, timeout=60)
            if r.status_code == 404:
                return None
            r.raise_for_status()
            return r.json()
        except Exception as e:  # noqa: BLE001
            last = e
            wait = min(180, SLEEP * 2 ** (i + 1))
            print(f"  通信エラー {i + 1}/{retries}: {e} → {wait:.0f}秒待つ", file=sys.stderr, flush=True)
            time.sleep(wait)
    raise RuntimeError(f"取得できない: {url} {params} {last}")


def months(y0, m0, y1, m1):
    y, m = y0, m0
    while (y, m) <= (y1, m1):
        yield y, m
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def main():
    os.makedirs("out", exist_ok=True)
    head = ["speechID", "date", "session", "house", "meeting", "issue", "order", "speaker", "group", "position", "role", "label", "chars", *WORDS, "url"]
    stat, bad = {}, []
    with gzip.open("out/noto.csv.gz", "wt", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(head)
        for y, m in months(2024, 1, 2026, 12):
            a, b = date(y, m, 1).isoformat(), date(y, m, monthrange(y, m)[1]).isoformat()
            d = get(ENDPOINT, {"from": a, "until": b, "maximumRecords": 1, "recordPacking": "json"})
            time.sleep(SLEEP)
            allrec = (d or {}).get("numberOfRecords", 0)
            pos, total, got = 1, 0, 0
            while allrec:
                d = get(ENDPOINT, {"any": "能登", "from": a, "until": b, "startRecord": pos, "maximumRecords": 100, "recordPacking": "json"})
                time.sleep(SLEEP)
                total = d.get("numberOfRecords", 0)
                rows = d.get("speechRecord") or []
                for r in rows:
                    got += 1
                    t = r.get("speech") or ""
                    lb = LABEL.match(t)
                    w.writerow([r.get("speechID"), r.get("date"), r.get("session"), r.get("nameOfHouse"), r.get("nameOfMeeting"), r.get("issue"),
                                r.get("speechOrder"), r.get("speaker"), r.get("speakerGroup"), r.get("speakerPosition"), r.get("speakerRole"),
                                lb.group(1) if lb else "", len(t), *[t.count(x) for x in WORDS], r.get("speechURL")])
                nxt = d.get("nextRecordPosition")
                if not nxt or not rows:
                    break
                pos = nxt
            if got != total:
                bad.append([a, got, total])
            stat[f"{y}-{m:02d}"] = {"all": allrec, "noto": total, "got": got}
            print(f"{y}-{m:02d} 全発言 {allrec} / 能登 {total}（読めた {got}）", flush=True)
    pv = {}
    for t in TITLES:
        d = get(PV.format(urllib.parse.quote(t, safe="")))
        time.sleep(1)
        pv[t] = {x["timestamp"][:6]: x["views"] for x in (d or {}).get("items", [])}
        print(t, len(pv[t]), sum(pv[t].values()), flush=True)
    json.dump({"months": stat, "pageviews": pv}, open("out/months.json", "w"), ensure_ascii=False, indent=1)
    json.dump({"requests": made, "mismatch": bad, "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
               "source": "国会会議録検索システム（国立国会図書館）／Wikimedia Pageviews API"}, open("out/meta.json", "w"), ensure_ascii=False, indent=1)
    print("リクエスト", made, "件数の違い", bad)


if __name__ == "__main__":
    main()
