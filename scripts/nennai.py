#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
2026年の国会で政府側（大臣・副大臣・政務官・政府参考人など）が「年内に」「年末までに」と期限を切った答弁を拾う。
結果を1件ずつ確かめるために、期限の言葉の前後の文と公式のリンクを out/nennai.csv に残す（発言の全文は保存しない）。
あわせて、まだ調べていない回次の会議録の号数の抜けを out/gaps2.json に書く。
"""
import csv, json, os, re, sys, time
from datetime import datetime, timezone
import requests

API = "https://kokkai.ndl.go.jp/api/"
S = requests.Session()
S.headers.update({"User-Agent": "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet questioning)", "Accept": "application/json"})
SLEEP = float(os.environ.get("SLEEP", "2.5"))
made = 0


def get(kind, **p):
    global made
    for i in range(6):
        try:
            made += 1
            r = S.get(API + kind, params={"recordPacking": "json", "maximumRecords": 100, **p}, timeout=60)
            if r.status_code == 404:
                return {}
            r.raise_for_status()
            time.sleep(SLEEP)
            return r.json()
        except Exception as e:  # noqa: BLE001
            print("通信エラー", e, file=sys.stderr, flush=True)
            time.sleep(5 * 2 ** i)
    raise RuntimeError(p)


def every(kind, key, **p):
    start = 1
    while start:
        d = get(kind, startRecord=start, **p)
        yield from d.get(key, [])
        start = d.get("nextRecordPosition")


WORDS = ["年内", "本年中", "今年中", "年末", "十二月末", "十二月中", "十二月まで", "十二月上旬", "十二月中旬", "十二月下旬", "令和八年中", "令和八年末", "二〇二六年中", "二〇二六年末"]
DEAD = re.compile(r"(?<![数一二三四五六七八九十〇間])年内|本年中|今年中|年末(?!年始|調整)|十二月末|十二月中|十二月まで|十二月上旬|十二月下旬|令和八年中|二〇二六年中")
MINE = re.compile(r"大臣|副大臣|政務官|長官|政府委員|内閣官房|内閣府|省|庁|局長|審議官|次長|部長|委員長|事務総長|法制局")


def main():
    os.makedirs("out", exist_ok=True)
    seen, rows, count = set(), [], {}
    for q in WORDS:
        n = 0
        for r in every("speech", "speechRecord", any=q, **{"from": "2026-01-01", "until": "2026-12-31"}):
            role, pos = (r.get("speakerRole") or "").strip(), (r.get("speakerPosition") or "").strip()
            if r["speechID"] in seen or not (pos or role):
                continue
            if role in ("参考人", "公述人", "証人") or not (role == "政府参考人" or MINE.search(pos)):
                continue
            seen.add(r["speechID"])
            t = re.sub(r"\s+", "", r["speech"])
            sent = [x for x in re.split(r"(?<=。)", t) if x]
            for i, x in enumerate(sent):
                m = DEAD.search(x)
                if not m:
                    continue
                n += 1
                rows.append([r["speechID"], r["date"], r["session"], r["nameOfHouse"], r["nameOfMeeting"], r["issue"], r["speaker"], pos, role, m[0],
                             "".join(sent[max(0, i - 2):i])[-260:], x[:420], (sent[i + 1] if i + 1 < len(sent) else "")[:140], r["speechURL"]])
        count[q] = n
        print(q, n, flush=True)
    rows.sort(key=lambda r: (r[1], r[0]))
    with open("out/nennai.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["speechID", "date", "session", "house", "meeting", "issue", "speaker", "position", "role", "word", "before", "sentence", "after", "url"])
        w.writerows(rows)
    print("文", len(rows), "発言", len(seen), flush=True)

    out = {}
    for ses in (214, 215, 216, 218, 220):
        for h in ("衆議院", "参議院"):
            M = {}
            for m in every("meeting_list", "meetingRecord", sessionFrom=ses, sessionTo=ses, nameOfHouse=h):
                k = re.search(r"第([0-9０-９]+)号", m["issue"] or "")
                if k:
                    M.setdefault(m["nameOfMeeting"], {})[int(k[1])] = m["date"]
            gaps = {a: [i for i in range(1, max(x) + 1) if i not in x] for a, x in M.items()}
            out[f"{ses}{h}"] = {"meetings": sum(len(x) for x in M.values()), "gaps": {a: g for a, g in gaps.items() if g}, "budget": M.get("予算委員会", {})}
            print(ses, h, json.dumps(out[f"{ses}{h}"], ensure_ascii=False), flush=True)
    json.dump({"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "requests": made, "words": count, "sessions": out}, open("out/gaps2.json", "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
