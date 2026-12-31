#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""国会会議録検索システムの会議の一覧から、委員会ごとの号数の抜けを探す（会議録がまだ載っていない会議を数える）。本文は扱わない。"""
import json, os, re, sys, time
from datetime import datetime, timezone
import requests

API = "https://kokkai.ndl.go.jp/api/meeting_list"
S = requests.Session()
S.headers.update({"User-Agent": "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet questioning)"})


def get(**p):
    for i in range(6):
        try:
            r = S.get(API, params={"recordPacking": "json", "maximumRecords": 100, **p}, timeout=60)
            if r.status_code == 404:
                return {}
            r.raise_for_status()
            time.sleep(2.5)
            return r.json()
        except Exception as e:  # noqa: BLE001
            print("通信エラー", e, file=sys.stderr, flush=True)
            time.sleep(5 * 2 ** i)
    raise RuntimeError(p)


out = {}
for ses in (213, 217, 219, 221, 222):
    for h in ("衆議院", "参議院"):
        M, start = {}, 1
        while start:
            d = get(startRecord=start, sessionFrom=ses, sessionTo=ses, nameOfHouse=h)
            for m in d.get("meetingRecord", []):
                n = re.search(r"第([0-9０-９]+)号", m["issue"] or "")
                if n:
                    M.setdefault(m["nameOfMeeting"], {})[int(n[1])] = m["date"]
            start = d.get("nextRecordPosition")
        gaps = {}
        for name, x in M.items():
            miss = [i for i in range(1, max(x) + 1) if i not in x]
            if miss:
                gaps[name] = [[i, x.get(i - 1) or max((x[j] for j in x if j < i), default=""), min((x[j] for j in x if j > i), default="")] for i in miss]
        out[f"{ses}{h}"] = {"meetings": sum(len(x) for x in M.values()), "gaps": gaps}
        print(ses, h, sum(len(x) for x in M.values()), "抜け", sum(len(v) for v in gaps.values()), json.dumps(gaps, ensure_ascii=False), flush=True)
os.makedirs("out", exist_ok=True)
json.dump({"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "sessions": out}, open("out/gaps.json", "w"), ensure_ascii=False, indent=1)
