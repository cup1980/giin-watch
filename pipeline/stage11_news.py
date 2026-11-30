#!/usr/bin/env python3
"""
stage11_news.py — 議員の名前が出てくるニュース記事の候補を集める（話題のキュレーション用）

取得元: GDELT DOC 2.0 API（https://api.gdeltproject.org/api/v2/doc/doc）
  GDELT のデータは学術・商用・政府利用を問わず無料で利用でき、出典（GDELT Project）とリンクの表示が条件。
  https://www.gdeltproject.org/about.html
  アクセスは5秒に1回までに抑える。

使い方（候補を集めるだけ。要約は別の工程で行い、見出しはサイトに出さない）
  python pipeline/stage11_news.py --probe                  # 数名で日本語の記事をどこまで拾えるか試す（保存しない）
  python pipeline/stage11_news.py --all                    # 全議員（約1時間）
  python pipeline/stage11_news.py --rising                 # Wikipediaの閲覧数で急上昇の議員だけ
  python pipeline/stage11_news.py --ids shu-130 san-xxx    # 議員を指定

出力: src/data/news_candidates.json（リポジトリ内部用。見出しは要約の材料で、サイトには出さない）
  {"meta": {"source", "fetchedAt", "window"},
   "members": {"{議員ID}": {"checkedAt", "count", "items": [{"url", "domain", "date", "title"}]}}}
  items は直近30日分まで残す（URLで重複を除く）。
"""
import argparse
import datetime
import json
import pathlib
import sys
import time
import urllib.parse

import requests

sys.stdout.reconfigure(line_buffering=True)

ROOT = pathlib.Path(__file__).resolve().parents[1]
MASTER = ROOT / "src" / "data" / "members_master.json"
PV = ROOT / "src" / "data" / "pageviews.json"
OUT = ROOT / "src" / "data" / "news_candidates.json"
API = "https://api.gdeltproject.org/api/v2/doc/doc"
WAIT = 5.5
KEEP_DAYS = 30
UA = "giin-watch/1.0 (+https://pl.giin-watch.com/)"
# 同姓同名・一般名詞と重なる名前を避けるため、政治の語を1つ以上含む記事に絞る
CONTEXT = "(議員 OR 衆院 OR 参院 OR 国会 OR 大臣 OR 首相 OR 政府 OR 党)"


def members():
    d = json.loads(MASTER.read_text(encoding="utf-8"))
    ms = d["members"] if isinstance(d, dict) else d
    return [{"id": m["id"], "name": m["name"]} for m in ms if m.get("id") and m.get("name")]


def query_for(name, mode):
    key = name.replace(" ", "").replace("　", "")
    if mode == "plain":
        return f'"{key}"'
    if mode == "lang":
        return f'"{key}" sourcelang:japanese'
    return f'"{key}" {CONTEXT} sourcelang:japanese'


def search(q, timespan="7d", maxrecords=75):
    params = {"query": q, "mode": "artlist", "format": "json", "maxrecords": str(maxrecords),
              "timespan": timespan, "sort": "datedesc"}
    for attempt in range(3):
        try:
            r = requests.get(API, params=params, headers={"User-Agent": UA}, timeout=60)
            if r.status_code == 429:
                time.sleep(30)
                continue
            txt = r.text.strip()
            if not txt.startswith("{"):
                return {"error": txt[:200]}
            return r.json()
        except Exception as e:  # noqa: BLE001
            err = str(e)
            time.sleep(10)
    return {"error": err if "err" in locals() else "retry"}


def items_of(res):
    out = []
    for a in res.get("articles") or []:
        sd = a.get("seendate") or ""
        date = f"{sd[0:4]}-{sd[4:6]}-{sd[6:8]}" if len(sd) >= 8 else ""
        out.append({"url": a.get("url"), "domain": a.get("domain"), "date": date,
                    "title": (a.get("title") or "").strip(), "lang": a.get("language")})
    return out


def probe():
    names = ["高市 早苗", "関 芳弘", "石橋 通宏", "河合 道雄", "小泉 進次郎", "田中 健"]
    for n in names:
        for mode in ("plain", "lang", "ctx"):
            q = query_for(n, mode)
            res = search(q)
            its = items_of(res)
            print(f"PROBE {n} [{mode}] q={q} → {len(its)}件 {res.get('error', '')}")
            for x in its[:5]:
                print(f"    {x['date']} {x['domain']} [{x['lang']}] {x['title'][:60]}")
            time.sleep(WAIT)
    # 英語表記でも試す
    for q in ('"Sanae Takaichi"', '"Takaichi" sourcecountry:japan'):
        res = search(q)
        its = items_of(res)
        print(f"PROBE {q} → {len(its)}件 {res.get('error', '')}")
        for x in its[:5]:
            print(f"    {x['date']} {x['domain']} [{x['lang']}] {x['title'][:60]}")
        time.sleep(WAIT)


def rising_ids():
    """急上昇の議員（stage9_x_counts.py と同じ計算）"""
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
    from stage9_x_counts import rising_ids as calc  # noqa: E402
    names = {m["id"] for m in members()}
    return calc(json.loads(PV.read_text(encoding="utf-8")), names)


def collect(targets):
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"members": {}}
    now = datetime.datetime.now(datetime.timezone.utc)
    cutoff = (now - datetime.timedelta(days=KEEP_DAYS)).date().isoformat()
    mem = old.get("members", {})
    for i, m in enumerate(targets, 1):
        res = search(query_for(m["name"], "ctx"))
        if "error" in res:
            print(f"[{i}/{len(targets)}] {m['id']} {m['name']}: エラー {res['error'][:80]}")
            time.sleep(WAIT)
            continue
        new = items_of(res)
        cur = mem.get(m["id"], {"items": []})
        seen = {x["url"] for x in cur["items"]}
        merged = [x for x in new if x["url"] not in seen] + cur["items"]
        merged = [x for x in merged if x.get("date", "") >= cutoff]
        merged.sort(key=lambda x: x.get("date", ""), reverse=True)
        mem[m["id"]] = {"checkedAt": now.isoformat(timespec="seconds"), "count": len(new), "items": merged[:40]}
        if new:
            print(f"[{i}/{len(targets)}] {m['id']} {m['name']}: {len(new)}件")
        time.sleep(WAIT)
    out = {"meta": {"source": "GDELT DOC 2.0 API（GDELT Project, https://www.gdeltproject.org/）",
                    "fetchedAt": now.isoformat(timespec="seconds"), "window": "7d", "keepDays": KEEP_DAYS},
           "members": mem}
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"書き出し: {OUT.relative_to(ROOT)}（{len(mem)}名）")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--rising", action="store_true")
    ap.add_argument("--ids", nargs="*")
    a = ap.parse_args()
    if a.probe:
        probe()
        return
    ms = members()
    if a.ids:
        targets = [m for m in ms if m["id"] in set(a.ids)]
    elif a.rising:
        ids = set(rising_ids())
        targets = [m for m in ms if m["id"] in ids]
    elif a.all:
        targets = ms
    else:
        ap.error("--probe / --all / --rising / --ids のどれかを指定してください")
    print(f"対象 {len(targets)}名")
    collect(targets)


if __name__ == "__main__":
    main()
