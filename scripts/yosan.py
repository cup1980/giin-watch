#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""2026年の衆参の予算委員会の会議の一覧（日付・号）を会議録APIから読み、サイトの集計に抜けている会議がないかを確かめる。本文は読まない。"""
import json
import os
import time

import requests

API = "https://kokkai.ndl.go.jp/api/meeting_list"
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet questioning)"
HTTP = requests.Session()
HTTP.headers.update({"User-Agent": UA, "Accept": "application/json"})
os.makedirs("out", exist_ok=True)
rows = []
for house in ("衆議院", "参議院"):
    pos = 1
    while True:
        r = HTTP.get(API, params={"nameOfHouse": house, "nameOfMeeting": "予算委員会", "from": "2026-01-01", "until": "2026-12-31",
                                  "startRecord": pos, "maximumRecords": 100, "recordPacking": "json"}, timeout=60)
        r.raise_for_status()
        d = r.json()
        time.sleep(3)
        for m in d.get("meetingRecord") or []:
            rows.append({"house": m["nameOfHouse"], "name": m["nameOfMeeting"], "issue": m["issue"], "date": m["date"], "session": m["session"],
                         "n": len(m.get("speechRecord") or []), "id": m["issueID"]})
        pos = d.get("nextRecordPosition")
        if not pos:
            break
json.dump(rows, open("out/yosan.json", "w"), ensure_ascii=False, indent=1)
print(len(rows))
for x in sorted(rows, key=lambda x: (x["house"], x["date"])):
    print(x["house"], x["date"], x["name"], x["issue"], x["n"])
