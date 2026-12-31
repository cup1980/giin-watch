#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""「生活保護」を含む発言を1つずつ読み、すぐ近く（前後80字）に出てくる語を年ごとに数える。本文は保存しない。"""
import collections, json, os, re, sys, time
from datetime import datetime, timezone
import requests

S = requests.Session()
S.headers.update({"User-Agent": "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet questioning)"})
W = {"外国人": r"外国人|外国籍", "不正受給": r"不正受給|不正に受給|不適正受給", "高齢": r"高齢|年金", "医療扶助": r"医療扶助|医療費", "母子・子ども": r"母子|ひとり親|子供|子ども|大学", "基準": r"引き?下げ|基準", "最高裁": r"最高裁|判決", "桐生": r"桐生",
     "水際・申請": r"水際|申請権|申請を", "車": r"自動車|車の保有|車を"}
P = {k: re.compile(v) for k, v in W.items()}


def get(start, a, b):
    for i in range(7):
        try:
            r = S.get("https://kokkai.ndl.go.jp/api/speech", params={"recordPacking": "json", "maximumRecords": 100, "startRecord": start, "any": "生活保護", "from": a, "until": b}, timeout=90)
            if r.status_code == 404:
                return {}
            r.raise_for_status()
            time.sleep(2.5)
            return r.json()
        except Exception as e:  # noqa: BLE001
            print("通信エラー", e, file=sys.stderr, flush=True)
            time.sleep(5 * 2 ** i)
    raise RuntimeError(start)


out = {}
for y in range(2012, 2027):
    c, start = collections.Counter(), 1
    who = collections.defaultdict(collections.Counter)
    while start:
        d = get(start, f"{y}-01-01", f"{y}-12-31")
        for r in d.get("speechRecord", []):
            t = re.sub(r"\s+", "", r["speech"])
            if r["speaker"] == "会議録情報" or "生活保護" not in t:
                continue
            q = "議員" if (r.get("speakerGroup") or "") and not (r.get("speakerPosition") or "") and not (r.get("speakerRole") or "") else "ほか"
            near = "".join(t[max(0, m.start() - 80):m.end() + 80] + "\n" for m in re.finditer("生活保護", t))
            c[q] += 1
            for k, p in P.items():
                if p.search(near):
                    c[f"{q}/{k}"] += 1
                    if k in ("外国人", "不正受給", "桐生") and q == "議員":
                        who[k][r["speaker"] + "／" + (r["speakerGroup"] or "")] += 1
        start = d.get("nextRecordPosition")
    out[y] = {"n": dict(c), "who": {k: v.most_common(12) for k, v in who.items()}}
    print(y, dict(c), flush=True)
os.makedirs("out", exist_ok=True)
json.dump({"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "years": out}, open("out/seiho2.json", "w"), ensure_ascii=False, indent=1)
