#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
stage10_votes_sangiin.py

参議院の本会議の投票結果（押しボタン式の記名投票）を取得し、議員ごとの賛否を議員マスタに紐づける。
参議院は本会議の採決の多くを押しボタンで行い、議員ごとの賛成・反対を公表している。
衆議院は起立・異議なしの採決が多く、議員ごとの賛否は記名投票のときしか残らないため対象外。

【取得するページ】
  一覧: https://www.sangiin.go.jp/japanese/touhyoulist/{回次}/vote_ind.htm
        案件名のリンク先が各投票のページ（{回次}-{月日}-v{番号}.htm）
  各投票: 一覧のリンク先。日付・案件名・投票総数・賛成/反対の数と、会派ごとの議員別の賛否
         （各議員の行は「賛成 氏名」「反対 氏名」「投票なし 氏名」）
【キャッシュ】各投票のページは確定後に変わらないため、取得済みの投票（出力ファイルにあるもの）は取り直さない。
【対象の回次】FROM_SESSION（既定 217＝2025年の常会）から。一覧が3回続けて無ければ打ち切る。
【アクセス】1件ずつ、SLEEP 秒（既定3秒）あけて取得する。

出力 src/data/votes_sangiin.json:
  meta    : 取得日時・回次ごとの件数・紐づかなかった氏名
  votes   : [{id, s: 回次, d: 日付, t: 案件名, yes, no, u: 公式ページ,
              groups: {会派名: {"y": 賛成数, "n": 反対数, "x": 投票なし数}}}]（新しい順）
  members : {議員ID: {投票id: ["y"|"n"|"x", 会派名]}}
  raw     : 取得した各投票の中身（会派ごとの賛否別の氏名）。次回の取得で取り直さないためのキャッシュ

使い方:
  python stage10_votes_sangiin.py
  FROM_SESSION=217 SLEEP=3 REFRESH=1 python stage10_votes_sangiin.py   # REFRESH=1 で全件取り直す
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
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup

sys.stdout.reconfigure(line_buffering=True)

ROOT = Path(__file__).resolve().parent.parent
MASTER = ROOT / "src" / "data" / "members_master.json"
OUT = ROOT / "src" / "data" / "votes_sangiin.json"

FROM_SESSION = int(os.environ.get("FROM_SESSION", "217"))
SLEEP = float(os.environ.get("SLEEP", "3.0"))
REFRESH = os.environ.get("REFRESH", "") == "1"
TIMEOUT = 30
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet voting)"
INDEX = "https://www.sangiin.go.jp/japanese/touhyoulist/{s}/vote_ind.htm"

HTTP = requests.Session()
HTTP.headers["User-Agent"] = UA

MARK = {"賛成": "y", "反対": "n", "投票なし": "x"}
# 投票ページと名簿で字体が違うことがある文字（どちらも同じ形にそろえて比べる）
VARIANT = str.maketrans({"髙": "高", "﨑": "崎", "嶋": "島", "邊": "辺", "邉": "辺", "齋": "斎", "齊": "斉",
                         "濵": "浜", "濱": "浜", "德": "徳", "惠": "恵", "眞": "真", "國": "国", "澤": "沢", "櫻": "桜"})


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
            return r.content.decode("utf-8", errors="replace")
        except Exception as e:
            last = e
            wait = SLEEP * (2 ** (i + 1))
            print(f"    通信エラー（{i+1}/3）: {e} → {wait:.0f}秒待って再試行", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError(f"取得失敗 {url}: {last}")


def name_key(s):
    s = unicodedata.normalize("NFKC", s or "")
    return re.sub(r"\s+", "", s)


def loose_key(s):
    return name_key(s).translate(VARIANT)


def lines_of(html):
    soup = BeautifulSoup(html, "html.parser")
    for t in soup(["script", "style", "noscript"]):
        t.decompose()
    out = []
    for ln in soup.get_text("\n").split("\n"):
        ln = re.sub(r"[ \t　]+", " ", unicodedata.normalize("NFKC", ln)).strip()
        if ln:
            out.append(ln)
    return out


def parse_index(html, s, base):
    """一覧 → [(投票id, URL)]（ページ内の出現順、重複なし）"""
    seen, out = set(), []
    # 属性は HREF="…" や href='…' の形もある。PDF（記名投票の一部）は対象外
    for m in re.finditer(r'href\s*=\s*["\']([^"\']*?(\d{3})-(\d{4})-v(\d{3})\.htm)["\']', html, re.I):
        href, ss = m.group(1), int(m.group(2))
        if ss != s:
            continue
        vid = f"{m.group(2)}-{m.group(3)}-v{m.group(4)}"
        if vid in seen:
            continue
        seen.add(vid)
        out.append((vid, urljoin(base, href)))
    return out


GROUP_RE = re.compile(r"^(.+?)\s*\(\s*(\d+)\s*名\s*\)$")
VOTE_RE = re.compile(r"^(賛成|反対|投票なし)\s*(.+)$")


def parse_vote(html):
    """各投票のページ → {d, t, yes, no, rows: [(会派, 賛否, 氏名)]}"""
    ls = lines_of(html)
    joined = "\n".join(ls)
    d = ""
    m = re.search(r"(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日", joined)
    if m:
        d = f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    t = ""
    m = re.search(r"案件名\s*[:：]?\s*\n?(.+?)\n\s*投票総数", joined, re.S)
    if m:
        t = re.sub(r"\s*\n\s*", "", m.group(1)).strip()
    yes = no = None
    m = re.search(r"投票総数\s*(\d+)\s*賛成票\s*(\d+)\s*反対票\s*(\d+)", joined.replace("\n", " "))
    if m:
        yes, no = int(m.group(2)), int(m.group(3))
    # 「投票なし」は「投票」「なし」の2行に分かれて出る（span が2つ）。1行に戻してから読む
    merged = []
    for ln in ls:
        if ln == "なし" and merged and merged[-1] == "投票":
            merged[-1] = "投票なし"
        else:
            merged.append(ln)
    ls = merged
    rows, group, pending = [], None, None
    started = False
    for ln in ls:
        if not started:
            started = ln.startswith("投票総数") or ln.startswith("賛成票")
            if not started:
                continue
        g = GROUP_RE.match(ln)
        if g and not VOTE_RE.match(ln):
            group, pending = g.group(1).strip(), None
            continue
        if group is None or ln.startswith("賛成票") or ln.startswith("反対票"):
            continue
        if pending:                      # 「賛成」と氏名が別の行に分かれている形
            rows.append((group, MARK[pending], ln))
            pending = None
            continue
        if ln in MARK:
            pending = ln
            continue
        v = VOTE_RE.match(ln)
        if v:
            rows.append((group, MARK[v.group(1)], v.group(2).strip()))
    return {"d": d, "t": t, "yes": yes, "no": no, "rows": rows}


def main():
    if not MASTER.exists():
        sys.exit(f"議員マスタがありません: {MASTER}")
    allm = json.loads(MASTER.read_text(encoding="utf-8"))["members"]
    master = [m for m in allm if m["house"] == "参"]
    by_key, by_loose = defaultdict(list), defaultdict(list)
    for m in master:
        for nm in {m["name"], m.get("realName") or ""} - {""}:
            by_key[name_key(nm)].append(m)
            by_loose[loose_key(nm)].append(m)
    # 参議院から衆議院に移った議員（衆の名簿の当選回数に「参○」とある議員）。
    # 参の現職に同じ名前がいないときだけ、参議院議員だった間の賛否をこの議員に紐づける
    moved = defaultdict(list)
    for m in allm:
        if m["house"] == "衆" and "参" in (m.get("electionNote") or ""):
            moved[loose_key(m["name"])].append(m)

    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() and not REFRESH else {}
    cache = {v["id"]: v for v in old.get("raw", [])}

    raw, per_session = [], {}
    s, misses = FROM_SESSION, 0
    while s < FROM_SESSION + 40:
        url = INDEX.format(s=s)
        html = get(url)
        if html is None:
            misses += 1
            print(f"第{s}回：一覧なし")
            if misses >= 3:
                break
            s += 1
            continue
        misses = 0
        links = parse_index(html, s, url)
        if not links and os.environ.get("DEBUG_INDEX"):
            hrefs = sorted(set(re.findall(r'href=["\']([^"\']+)["\']', html, re.I)))
            print(f"  [debug] {len(html)}文字・href {len(hrefs)}件: {hrefs[:60]}")
            print("  [debug] 本文の先頭: " + re.sub(r"\s+", " ", BeautifulSoup(html, "html.parser").get_text(" "))[:600])
            break
        n_new = 0
        for vid, u in links:
            if vid in cache:
                raw.append(cache[vid])
                continue
            page = get(u)
            if page is None:
                print(f"  {vid}: ページなし")
                continue
            p = parse_vote(page)
            if not p["rows"]:
                print(f"  {vid}: 議員別の賛否を読み取れませんでした（形式の変更？） {u}")
                if os.environ.get("DEBUG_INDEX"):
                    print("  [debug] " + " | ".join(lines_of(page)[:120])[:3000])
                    sys.exit(1)
                continue
            grouped = {}
            for g, mark, nm in p.pop("rows"):
                grouped.setdefault(g, {}).setdefault(mark, []).append(nm)
            raw.append({"id": vid, "s": s, "u": u, **p, "rows": grouped})
            n_new += 1
        per_session[str(s)] = len(links)
        print(f"第{s}回：{len(links)}件（新規 {n_new}件）")
        s += 1

    if not raw:
        sys.exit("NG: 1件も取得できませんでした（ページの形式が変わった可能性）")

    votes, members, unmatched = [], defaultdict(dict), Counter()
    for v in raw:
        groups = defaultdict(lambda: {"y": 0, "n": 0, "x": 0})
        for g, mark, nm in ((g, mk, nm) for g, by in v["rows"].items() for mk, nms in by.items() for nm in nms):
            groups[g][mark] += 1
            cands = by_key.get(name_key(nm)) or by_loose.get(loose_key(nm)) or moved.get(loose_key(nm)) or []
            if len(cands) == 1:
                members[cands[0]["id"]][v["id"]] = [mark, g]
            else:
                unmatched[nm] += 1      # 退任・辞職した議員など
        votes.append({"id": v["id"], "s": v["s"], "d": v["d"], "t": v["t"], "yes": v["yes"], "no": v["no"],
                      "u": v["u"], "groups": dict(groups)})
    votes.sort(key=lambda x: (x["d"], x["id"]), reverse=True)

    meta = {
        "collectedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "fromSession": FROM_SESSION,
        "sessions": per_session,
        "total": len(votes),
        "membersMatched": len(members),
        "movedToShu": sorted({m["id"] for ms in moved.values() for m in ms if m["id"] in members}),
        "unmatched": [{"name": k, "count": c} for k, c in unmatched.most_common()],
        "sources": ["参議院 本会議投票結果"],
    }
    # 投票の中身が前回と同じなら取得日時も前回のままにする（毎日の定期実行で、差分の無いコミット・デプロイを出さないため）
    if OUT.exists():
        try:
            old = json.loads(OUT.read_text(encoding="utf-8"))
            now = json.loads(json.dumps({"votes": votes, "members": dict(members), "raw": raw}, ensure_ascii=False))
            same = all(old.get(k) == now[k] for k in ("votes", "members", "raw"))
            if same and old.get("meta", {}).get("collectedAt"):
                meta["collectedAt"] = old["meta"]["collectedAt"]
                print("投票の中身は前回と同じ（取得日時は前回のまま）")
        except (ValueError, OSError):
            pass
    OUT.write_text(json.dumps({"meta": meta, "votes": votes, "members": dict(members), "raw": raw},
                              ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"\n投票 {len(votes)}件／議員に紐づけ {len(members)}名（参議院議員 {len(master)}名）")
    if unmatched:
        print("紐づかない氏名：" + "、".join(f"{k}({c})" for k, c in unmatched.most_common(20)))
    no_date = [v["id"] for v in votes if not v["d"] or not v["t"]]
    if no_date:
        print(f"※ 日付か案件名が読めなかった投票: {no_date[:10]}")


if __name__ == "__main__":
    main()
