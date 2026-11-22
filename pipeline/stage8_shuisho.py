#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
stage8_shuisho.py

衆議院・参議院の質問主意書の一覧を取得し、提出者を議員マスタに紐づける。
質問主意書は、議員が内閣に文書で質問する制度。委員会で質疑に立つ機会が少ない議員の活動も表れる。

【取得するページ】国会の回ごとの一覧ページだけ（1回あたり衆参で2ページ）。各件の詳細ページは取らない。
  衆: https://www.shugiin.go.jp/internet/itdb_shitsumon.nsf/html/shitsumon/kaiji{回次}_l.htm（Shift_JIS）
      列: 番号／質問件名／提出者氏名（「○○君」）／経過状況（答弁受理 など）
  参: https://www.sangiin.go.jp/japanese/joho1/kousei/syuisyo/{回次}/syuisyo.htm（UTF-8）
      項目: 提出番号／件名／提出者／質問本文・答弁本文のリンク（答弁本文のリンクがあれば答弁済み）
  国会の回ごとの会期（開始日・終了日）は、参議院の一覧ページの回次選択欄から読む。

【対象の回次】FROM_SESSION（既定 217＝2025年の常会）から、一覧ページが無くなるまで順に取る。
【アクセス】1件ずつ、SLEEP 秒（既定3秒）あけて取得する。

出力 src/data/shuisho.json:
  meta    : 取得日時・回次ごとの会期と件数・紐づかなかった提出者
  members : {議員ID: [{h: 院, s: 回次, n: 番号, t: 件名, a: 答弁済みか, u: 公式ページ}]}

使い方:
  python stage8_shuisho.py
  FROM_SESSION=217 SLEEP=3 python stage8_shuisho.py
"""

import json
import os
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

import requests
from bs4 import BeautifulSoup

sys.stdout.reconfigure(line_buffering=True)

ROOT = Path(__file__).resolve().parent.parent
MASTER = ROOT / "src" / "data" / "members_master.json"
OUT = ROOT / "src" / "data" / "shuisho.json"

FROM_SESSION = int(os.environ.get("FROM_SESSION", "217"))
SLEEP = float(os.environ.get("SLEEP", "3.0"))
TIMEOUT = 30
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet questioning)"

SHU_BASE = "https://www.shugiin.go.jp/internet/itdb_shitsumon.nsf/html/shitsumon/"
SAN_BASE = "https://www.sangiin.go.jp/japanese/joho1/kousei/syuisyo/"

HTTP = requests.Session()
HTTP.headers["User-Agent"] = UA

ERA = {"令和": 2018, "平成": 1988, "昭和": 1925}


def get(url):
    """1ページ取得。無ければ None。通信エラーは間隔を広げて3回まで再試行する。"""
    last = None
    for i in range(3):
        try:
            r = HTTP.get(url, timeout=TIMEOUT)
            time.sleep(SLEEP)
            if r.status_code == 404:
                return None
            r.raise_for_status()
            return r
        except Exception as e:
            last = e
            wait = SLEEP * (2 ** (i + 1))
            print(f"    通信エラー（{i+1}/3）: {e} → {wait:.0f}秒待って再試行", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError(f"取得失敗 {url}: {last}")


def text(el):
    return re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip() if el else ""


def jdate(s):
    """「令和8年2月18日」→ "2026-02-18"。読めなければ ""。"""
    m = re.search(r"(令和|平成|昭和)\s*(元|\d+)年\s*(\d+)月\s*(\d+)日", s or "")
    if not m:
        return ""
    y = 1 if m.group(2) == "元" else int(m.group(2))
    return f"{ERA[m.group(1)] + y:04d}-{int(m.group(3)):02d}-{int(m.group(4)):02d}"


def name_key(s):
    """提出者名 → 名寄せキー（議員マスタの nameKey と同じ形：NFKC・空白なし）。末尾の「君」を除く。"""
    s = unicodedata.normalize("NFKC", s or "")
    s = re.sub(r"\s+", "", s)
    return re.sub(r"君$", "", s)


def split_names(s):
    """提出者欄 → 氏名のリスト（連名に備えて「、」で区切る。「外○名」は除く）。"""
    s = re.sub(r"外\s*[0-9０-９一二三四五六七八九十]+\s*名", "", s or "")
    return [x for x in re.split(r"[、,，・]\s*(?=\S+君)", s) if x.strip()]


# ── 参議院 ──
def parse_san_sessions(html):
    """回次選択欄 → {回次: {"from", "until"}}（会期中は until が ""）"""
    out = {}
    for opt in BeautifulSoup(html, "html.parser").select("select[name=kaiji] option"):
        t = text(opt)
        m = re.match(r"第(\d+)回国会", t)
        if not m:
            continue
        body = t.split("）（", 1)[-1] if "）（" in t else t
        parts = re.split(r"[～~〜]", body)
        out[int(m.group(1))] = {"from": jdate(parts[0]), "until": jdate(parts[1]) if len(parts) > 1 else ""}
    return out


def parse_san(html, session):
    soup = BeautifulSoup(html, "html.parser")
    items = []
    for a in soup.find_all("a", href=re.compile(r"^meisai/m\d+\.htm")):
        no = int(re.search(r"m\d{3}(\d+)\.htm", a["href"]).group(1))
        tr = a.find_parent("tr")
        nxt = tr.find_next_sibling("tr") if tr else None
        who = text(nxt.find("td", class_="ta_l")) if nxt else ""
        answered = bool(nxt and nxt.find("a", href=re.compile(r"^touh/")))
        items.append({"h": "参", "s": session, "n": no, "t": text(a), "who": who, "a": answered,
                      "u": f"{SAN_BASE}{session}/meisai/m{session}{no:03d}.htm"})
    return items


# ── 衆議院 ──
def parse_shu(html, session):
    soup = BeautifulSoup(html, "html.parser")
    items = []
    for tr in soup.find_all("tr"):
        cell = {td.get("headers", [""])[0] if isinstance(td.get("headers"), list) else td.get("headers", ""): td
                for td in tr.find_all("td")}
        if "SHITSUMON.NUMBER" not in cell:
            continue
        try:
            no = int(text(cell["SHITSUMON.NUMBER"]))
        except ValueError:
            continue
        status = text(cell.get("SHITSUMON.STATUS"))
        items.append({"h": "衆", "s": session, "n": no, "t": text(cell.get("SHITSUMON.KENMEI")),
                      "who": text(cell.get("SHITSUMON.TEISHUTSUSHA")), "a": "答弁" in status and "受理" in status,
                      "u": f"{SHU_BASE}{session}{no:03d}.htm"})
    return items


def main():
    if not MASTER.exists():
        sys.exit(f"議員マスタがありません: {MASTER}")
    master = json.loads(MASTER.read_text(encoding="utf-8"))["members"]
    by_key = defaultdict(list)
    for m in master:
        by_key[(m["house"], m["nameKey"])].append(m)

    sessions, items = {}, []
    s, misses = FROM_SESSION, 0
    while s < FROM_SESSION + 40:          # 念のための上限
        r_san = get(f"{SAN_BASE}{s}/syuisyo.htm")
        r_shu = get(f"{SHU_BASE}kaiji{s}_l.htm")
        if r_san is None and r_shu is None:
            print(f"第{s}回：一覧なし → ここまで")
            break
        got = []
        if r_san is not None:
            html = r_san.content.decode("utf-8", errors="replace")
            sessions.update(parse_san_sessions(html))
            got += parse_san(html, s)
        if r_shu is not None:
            got += parse_shu(r_shu.content.decode("cp932", errors="replace"), s)
        if not got:
            # 会期が1日だけの回などは0件のことがある。2回続けて無ければ打ち切る
            misses += 1
            print(f"第{s}回：0件")
            if misses >= 2:
                break
            s += 1
            continue
        misses = 0
        n_shu = sum(1 for x in got if x["h"] == "衆")
        print(f"第{s}回：衆 {n_shu}件／参 {len(got) - n_shu}件")
        items += got
        s += 1

    if not items:
        sys.exit("NG: 1件も取得できませんでした（ページの形式が変わった可能性）")

    members = defaultdict(list)
    unmatched = Counter()
    for it in items:
        who = it.pop("who")
        names = split_names(who) or [who]
        hit = False
        for nm in names:
            cands = by_key.get((it["h"], name_key(nm)), [])
            if len(cands) == 1:
                members[cands[0]["id"]].append(dict(it))
                hit = True
        if not hit:
            unmatched[f"{it['h']}・{who}"] += 1   # 元議員（退任・落選）など

    for v in members.values():
        v.sort(key=lambda x: (x["s"], x["n"]), reverse=True)

    per = Counter((x["h"], x["s"]) for x in items)
    meta = {
        "collectedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "fromSession": FROM_SESSION,
        "sessions": {str(k): {**v, "衆": per.get(("衆", k), 0), "参": per.get(("参", k), 0)}
                     for k, v in sorted(sessions.items()) if k >= FROM_SESSION},
        "total": len(items),
        "matched": sum(len(v) for v in members.values()),
        "unmatched": [{"name": k, "count": c} for k, c in unmatched.most_common()],
        "sources": ["衆議院 質問主意書・答弁書", "参議院 質問主意書・答弁書"],
    }
    OUT.write_text(json.dumps({"meta": meta, "members": dict(members)}, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"\n合計 {len(items)}件／議員に紐づけ {meta['matched']}件（{len(members)}名）")
    print(f"紐づかない提出者 {sum(unmatched.values())}件：" + "、".join(f"{k}({c})" for k, c in unmatched.most_common(15)))
    top = sorted(members.items(), key=lambda kv: -len(kv[1]))[:10]
    name = {m["id"]: m["name"] for m in master}
    print("提出の多い議員：" + "、".join(f"{name[i]} {len(v)}件" for i, v in top))
    no_date = [k for k, v in meta["sessions"].items() if not v["from"]]
    if no_date:
        print(f"※ 会期が読めなかった回次: {no_date}")


if __name__ == "__main__":
    main()
