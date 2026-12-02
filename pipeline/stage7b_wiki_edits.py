#!/usr/bin/env python3
"""
stage7b_wiki_edits.py — 閲覧数の山（直近3日にかかるもの）について、Wikipedia記事のその時期の編集を調べる

閲覧数が急に増えた理由を探す手がかりにする（Claude の定期タスクがニュースを探すときの検索語の材料）。
記事の本文はサイトに載せない（プロジェクトの方針：Wikipediaの本文は転載せずリンクにする）。

入力  : node scripts/spikes.mjs --recent 3 の出力、src/data/profiles.json（記事名）
出力  : src/data/wiki_hints.json
  {"meta": {"fetchedAt", "source"},
   "members": {"議員ID": {"title", "from", "until", "edits", "comments": [編集の要約…], "added": "追加された文の抜粋（800字まで）",
                          "refs": [追加された出典のURL（10件まで）]}}}

MediaWiki Action API（ja.wikipedia.org/w/api.php）を使う。1秒に1回程度に抑える。
"""
import datetime
import html
import json
import pathlib
import re
import subprocess
import sys
import time

import requests

sys.stdout.reconfigure(line_buffering=True)
ROOT = pathlib.Path(__file__).resolve().parents[1]
PROFILES = ROOT / "src" / "data" / "profiles.json"
OUT = ROOT / "src" / "data" / "wiki_hints.json"
API = "https://ja.wikipedia.org/w/api.php"
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; Diet member interest statistics)"
JST = datetime.timezone(datetime.timedelta(hours=9))
LIMIT = 40

s = requests.Session()
s.headers.update({"User-Agent": UA})


def api(**params):
    params.update({"format": "json", "formatversion": "2"})
    for i in range(3):
        try:
            r = s.get(API, params=params, timeout=30)
            if r.status_code == 200:
                return r.json()
        except Exception:  # noqa: BLE001
            pass
        time.sleep(3 * (i + 1))
    return {}


def added_text(fromrev, torev):
    d = api(action="compare", fromrev=fromrev, torev=torev, prop="diff")
    body = (d.get("compare") or {}).get("body") or ""
    parts = re.findall(r'<td class="diff-addedline[^"]*">(.*?)</td>', body, re.S)
    parts += re.findall(r"<ins[^>]*>(.*?)</ins>", body, re.S)
    txt = " ".join(html.unescape(re.sub(r"<[^>]+>", "", p)) for p in parts)
    txt = re.sub(r"\s+", " ", txt).strip()
    # 足された出典のURL（報道記事などへの直接の手がかり）。Wikipedia自身・アーカイブは除く
    refs = []
    for u in re.findall(r"https?://[^\s|\]}<>\"']+", txt):
        u = u.rstrip(".,、。)）")
        if not re.search(r"wikipedia\.org|wikimedia\.org|wikidata\.org|archive\.org|archive\.(is|ph|today)", u) and u not in refs:
            refs.append(u)
    # 参照タグ・テンプレートの記号を軽く落とす
    txt = re.sub(r"\{\{[^{}]*\}\}|<ref[^>]*/?>|</ref>", "", txt)
    return txt[:800], refs[:10]


def main():
    sp = json.loads(subprocess.run(["node", "scripts/spikes.mjs", "--recent", "3"], cwd=ROOT,
                                   capture_output=True, text=True, check=True).stdout)
    prof = json.loads(PROFILES.read_text(encoding="utf-8")).get("members", {})
    rows = []
    for mid, xs in sp["members"].items():
        x = max(xs, key=lambda e: e["views"])
        title = ((prof.get(mid) or {}).get("wiki") or {}).get("title")
        if title:
            rows.append((x["views"], mid, title, x))
    rows.sort(reverse=True)
    out = {}
    for _, mid, title, x in rows[:LIMIT]:
        start = (datetime.date.fromisoformat(x["until"]) + datetime.timedelta(days=1)).isoformat() + "T15:00:00Z"
        end = (datetime.date.fromisoformat(x["from"]) - datetime.timedelta(days=2)).isoformat() + "T15:00:00Z"
        d = api(action="query", prop="revisions", titles=title, rvprop="ids|timestamp|comment|size",
                rvstart=start, rvend=end, rvlimit="50", rvdir="older")
        pages = (d.get("query") or {}).get("pages") or []
        revs = (pages[0].get("revisions") if pages else None) or []
        time.sleep(1)
        hint = {"title": title, "from": x["from"], "until": x["until"], "edits": len(revs),
                "comments": [r.get("comment") for r in revs if r.get("comment")][:15], "added": "", "refs": []}
        if revs:
            newest, oldest = revs[0], revs[-1]
            base = oldest.get("parentid")
            if base:
                hint["added"], hint["refs"] = added_text(base, newest["revid"])
                time.sleep(1)
        out[mid] = hint
        print(f"{mid} {title}: 編集 {len(revs)}件")
    OUT.write_text(json.dumps({
        "meta": {"fetchedAt": datetime.datetime.now(JST).isoformat(timespec="seconds"),
                 "source": "Wikipedia日本語版の編集履歴（MediaWiki API）。理由を探す手がかりで、サイトには載せない"},
        "members": out}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"書き出し: {OUT.relative_to(ROOT)}（{len(out)}名）")


if __name__ == "__main__":
    main()
