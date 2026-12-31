#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
記事の切り口を試すための集計。国会会議録検索システムのAPIを1つずつ間隔をあけて呼ぶ。発言の全文は保存しない。

  seiho.json    「生活保護」を含む発言の数と、一緒に出てくる語ごとの数（年別）
  yakusoku.csv  大臣などの答弁のうち「年内に」「年度内に」など期限の言葉を含むもの（前後の短い抜き出しと公式のリンク）
  jikan.json    予算委員会の開議・休憩・散会の時刻（補正予算と当初予算の審議時間を比べる）
  nuke.json     参議院予算委員会の会議の一覧（会議録の抜けの確認）
"""
import csv, json, os, re, sys, time
from datetime import datetime, timezone
import requests

API = "https://kokkai.ndl.go.jp/api/"
SLEEP = float(os.environ.get("SLEEP", "2.5"))
H = requests.Session()
H.headers.update({"User-Agent": "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet questioning)", "Accept": "application/json"})
made = 0


def get(kind, retries=6, **p):
    global made
    p = {"recordPacking": "json", **p}
    for i in range(retries):
        try:
            made += 1
            r = H.get(API + kind, params=p, timeout=60)
            if r.status_code == 404:
                return {"numberOfRecords": 0}
            r.raise_for_status()
            time.sleep(SLEEP)
            return r.json()
        except Exception as e:  # noqa: BLE001
            w = min(180, SLEEP * 2 ** (i + 1))
            print(f"  通信エラー {i + 1}: {e} → {w:.0f}秒", file=sys.stderr, flush=True)
            time.sleep(w)
    raise RuntimeError(p)


def every(**p):
    start = 1
    while start:
        d = get("speech", maximumRecords=100, startRecord=start, **p)
        yield from d.get("speechRecord", [])
        start = d.get("nextRecordPosition")


def seiho():
    words = ["", "外国人", "外国籍", "不正受給", "高齢", "医療扶助", "母子", "子ども", "基準 引下げ", "最高裁", "桐生", "申請 権利", "ホームレス", "住宅扶助", "車"]
    out = {}
    for y in range(2012, 2027):
        out[y] = {w or "全体": int(get("speech", maximumRecords=1, any=("生活保護 " + w).strip(), **{"from": f"{y}-01-01", "until": f"{y}-12-31"}).get("numberOfRecords", 0)) for w in words}
        print(y, out[y], flush=True)
    json.dump(out, open("out/seiho.json", "w"), ensure_ascii=False, indent=1)


DEAD = re.compile(r"(年内に|年内を目途|年内をめど|年内の|本年中に|今年中に|年末までに|年末に向けて|年末の|年度内に|年度中に|今年度中に|本年度中に|来年の通常国会|次期通常国会|来年度から|来年度予算)")
ACT = re.compile(r"(結論|取りまとめ|とりまとめ|策定|提出|実施|開始|公表|決定|改定|見直し|示し|お示し|まとめ|検討|整備|改正|設置|創設)")


def yakusoku():
    seen = set()
    with open("out/yakusoku.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["speechID", "date", "house", "meeting", "speaker", "position", "word", "snippet", "url"])
        for q in ["年内に", "年内を目途", "年内をめど", "本年中に", "今年中に", "年末までに", "年度内に", "今年度中に", "次期通常国会", "来年の通常国会"]:
            n = 0
            for r in every(any=q, **{"from": "2026-01-01", "until": "2026-12-31"}):
                if not (r.get("speakerPosition") or "").strip() or r["speechID"] in seen:
                    continue
                seen.add(r["speechID"])
                t = re.sub(r"\s+", "", r["speech"])
                for m in DEAD.finditer(t):
                    s = t[max(0, m.start() - 70):m.end() + 60]
                    if ACT.search(t[m.start():m.end() + 45]):
                        w.writerow([r["speechID"], r["date"], r["nameOfHouse"], r["nameOfMeeting"], r["speaker"], r["speakerPosition"], m[1], s, r["speechURL"]])
                        n += 1
            print(q, n, flush=True)


NUM = {c: i for i, c in enumerate("〇一二三四五六七八九")}


def num(s):
    if s in ("零", "正午", ""):
        return 0
    if "十" in s:
        a, b = s.split("十")
        return (NUM[a] if a else 1) * 10 + (NUM[b] if b else 0)
    return NUM[s]


CLOCK = re.compile(r"(?:(午前|午後)([零一二三四五六七八九十]+)時(?:([一二三四五六七八九十]+)分)?|(正午))(開議|開会|休憩|散会|延会|閉会)")


def jikan():
    out = []
    for a, b in (("2025-11-25", "2025-12-26"), ("2026-02-15", "2026-04-20"), ("2025-01-24", "2025-03-31"), ("2024-11-28", "2024-12-27")):
        for h in ("衆議院", "参議院"):
            days = {}
            for q in ("開議", "開会", "休憩", "散会"):
                for r in every(any=q, nameOfHouse=h, nameOfMeeting="予算委員会", **{"from": a, "until": b}):
                    if r["nameOfMeeting"] != "予算委員会":
                        continue
                    t = re.sub(r"\s+", "", r["speech"])
                    for m in CLOCK.finditer(t):
                        mi = 720 if m[4] else (num(m[2]) + (12 if m[1] == "午後" else 0)) * 60 + (num(m[3]) if m[3] else 0)
                        days.setdefault((r["date"], r["issue"], r["issueID"]), set()).add((mi, m[5]))
                    if int(r["speechOrder"]) == 0:
                        g = re.search(r"(本日の会議に付した案件|本日の会議に付した事件).{0,400}", t)
                        if g:
                            days.setdefault((r["date"], r["issue"], r["issueID"], "agenda"), set()).add(g[0][:300])
            for k, v in sorted(days.items()):
                out.append({"house": h, "key": list(k), "v": sorted(map(list, v)) if len(k) == 3 else list(v)})
            print(a, h, len(days), flush=True)
    json.dump(out, open("out/jikan.json", "w"), ensure_ascii=False, indent=0)


def nuke():
    out, start = [], 1
    while start:
        d = get("meeting_list", maximumRecords=100, startRecord=start, nameOfHouse="参議院", nameOfMeeting="予算委員会", **{"from": "2026-01-01", "until": "2026-12-31"})
        out += [[m["date"], m["issue"], m["session"], m["issueID"]] for m in d.get("meetingRecord", [])]
        start = d.get("nextRecordPosition")
    json.dump(sorted(out), open("out/nuke.json", "w"), ensure_ascii=False)
    print("参院予算委", len(out), sorted(out), flush=True)


if __name__ == "__main__":
    os.makedirs("out", exist_ok=True)
    for f in (nuke, seiho, jikan, yakusoku):
        try:
            f()
        except Exception as e:  # noqa: BLE001
            print("失敗", f.__name__, repr(e), flush=True)
    json.dump({"requests": made, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}, open("out/deep-meta.json", "w"))
