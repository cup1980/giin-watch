#!/usr/bin/env python3
"""
wadai.py — 議員ごとの「最近の話題（報道から）」の対象選びと取り込み

報道の要約は Claude の定期タスク（毎日）が書く。このスクリプトはその前後を受け持つ。
  1) targets : 今日調べる議員を選ぶ（全議員を7日で一巡＋急上昇の議員は毎日）
  2) merge   : 定期タスクが書いた結果（JSON）を検査して src/data/wadai.json に取り込む

使い方
  python pipeline/wadai.py targets [--date YYYY-MM-DD] > /tmp/wadai_targets.json
  python pipeline/wadai.py merge /tmp/wadai_found.json [--date YYYY-MM-DD]

merge の入力（定期タスクが書く）
  {"checked": ["議員ID", …],                       # 調べた議員（話題が無かった議員も含める）
   "items": [{"id": "議員ID", "date": "YYYY-MM-DD",  # 報道の日付（最も新しい出典の日付）
              "text": "要約（1〜2文、20〜140字）",
              "sources": [{"name": "媒体名", "url": "https://…", "date": "YYYY-MM-DD"}]}]}

出力 src/data/wadai.json
  {"meta": {"updatedAt", "note"}, "checked": {"議員ID": "YYYY-MM-DD"},
   "members": {"議員ID": [{"date", "text", "sources": [...], "added"}]}}   # 新しい順。1人10件・180日まで

検査（通らない項目は取り込まず理由を表示する）
  - 議員IDが名簿にある／日付が14日以内で未来でない
  - 要約は20〜140字・改行なし・見出しのような「」だけの文でない
  - 出典は1〜3件。https で、報道機関・公的機関のドメイン（下の一覧）に限る
  - 同じ議員で同じ出典URLの話題は重ねない
"""
import argparse
import datetime
import json
import pathlib
import re
import sys
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parents[1]
MASTER = ROOT / "src" / "data" / "members_master.json"
PV = ROOT / "src" / "data" / "pageviews.json"
OUT = ROOT / "src" / "data" / "wadai.json"
JST = datetime.timezone(datetime.timedelta(hours=9))
KEEP = 10
KEEP_DAYS = 180
MAX_AGE = 14

# 出典にしてよいドメイン（末尾一致）。新聞社・通信社・放送局・公的機関・政党
ALLOW = [
    # 公的機関・国会
    ".go.jp", ".lg.jp",
    # 通信社・全国紙・経済紙
    "kyodonews.jp", "nordot.app", "jiji.com", "asahi.com", "mainichi.jp", "yomiuri.co.jp", "nikkei.com",
    "sankei.com", "tokyo-np.co.jp", "47news.jp",
    # 放送局
    "nhk.or.jp", "news.web.nhk", "news.tbs.co.jp", "newsdig.tbs.co.jp", "news.ntv.co.jp", "fnn.jp",
    "news.tv-asahi.co.jp", "tv-asahi.co.jp", "txbiz.tv-tokyo.co.jp", "tv-tokyo.co.jp", "mbs.jp", "ktv.jp",
    "ytv.co.jp", "abc-tv.co.jp", "tokai-tv.com", "ctv.co.jp", "nagoyatv.com", "rkb.jp", "hbc.co.jp", "stv.jp",
    # 地方紙・ブロック紙
    "chunichi.co.jp", "nishinippon.co.jp", "hokkaido-np.co.jp", "kahoku.co.jp", "kobe-np.co.jp",
    "shinmai.co.jp", "niigata-nippo.co.jp", "kyoto-np.co.jp", "chugoku-np.co.jp", "ehime-np.co.jp",
    "kochinews.co.jp", "shimotsuke.co.jp", "jomo-news.co.jp", "ibaraki-np.co.jp",
    "saitama-np.co.jp", "chibanippo.co.jp", "kanaloco.jp", "at-s.com", "gifu-np.co.jp", "isenp.co.jp",
    "hokkoku.co.jp", "fukuishimbun.co.jp", "kitanippon.co.jp", "yamanashi-nichinichi.com", "sakigake.jp",
    "yamagata-np.jp", "minyu-net.com", "fukushima-minpo.jp", "iwate-np.co.jp", "toonippo.co.jp",
    "nnn.co.jp", "sanin-chuo.co.jp", "sanyonews.jp", "tokushima-np.co.jp", "shikoku-np.co.jp",
    "saga-s.co.jp", "nagasaki-np.co.jp", "kumanichi.com", "oita-press.co.jp", "the-miyanichi.co.jp",
    "373news.com", "okinawatimes.co.jp", "ryukyushimpo.jp", "nankainn.com",
    # 政党（本人・政党の発表として使う）
    "jimin.jp", "cdp-japan.jp", "o-ishin.jp", "komei.or.jp", "new-kokumin.jp", "jcp.or.jp", "reiwa-shinsengumi.com",
    "sanseito.jp", "sdp.or.jp", "hoshuto.jp", "team-mir.ai",
]


def today_jst():
    return datetime.datetime.now(JST).date()


def load_master():
    d = json.loads(MASTER.read_text(encoding="utf-8"))
    return d["members"] if isinstance(d, dict) else d


def load_out():
    if OUT.exists():
        return json.loads(OUT.read_text(encoding="utf-8"))
    return {"meta": {}, "checked": {}, "members": {}}


def allowed(url):
    try:
        u = urllib.parse.urlparse(url)
    except ValueError:
        return False
    host = (u.hostname or "").lower()
    if u.scheme != "https" or not host:
        return False
    return any(host.endswith(d) if d.startswith(".") else (host == d or host.endswith("." + d)) for d in ALLOW)


def rising(master_ids):
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
    from stage9_x_counts import rising_ids  # noqa: E402
    try:
        return rising_ids(json.loads(PV.read_text(encoding="utf-8")), master_ids)
    except Exception:  # noqa: BLE001
        return []


def cmd_targets(a):
    day = datetime.date.fromisoformat(a.date) if a.date else today_jst()
    ms = load_master()
    out = load_out()
    ids = {m["id"] for m in ms}
    hot = rising(ids)
    wd = day.weekday()   # 月=0 … 日=6
    rows = []
    for i, m in enumerate(ms):
        why = "急上昇" if m["id"] in hot else ("今日の巡回" if i % 7 == wd else None)
        if not why:
            continue
        rows.append({
            "id": m["id"], "name": m["name"].replace("\u3000", " "), "house": m["house"], "group": m.get("group"),
            "district": m.get("district"), "why": why, "lastChecked": out["checked"].get(m["id"]),
            "recent": [{"date": x["date"], "text": x["text"]} for x in out["members"].get(m["id"], [])[:3]],
        })
    rows.sort(key=lambda r: (r["why"] != "急上昇", r["id"]))
    json.dump({"date": day.isoformat(), "count": len(rows), "members": rows}, sys.stdout, ensure_ascii=False, indent=1)
    print()


def check_item(x, ids, day):
    errs = []
    if x.get("id") not in ids:
        errs.append("議員IDが名簿にない")
    try:
        d = datetime.date.fromisoformat(x.get("date", ""))
        if d > day or (day - d).days > MAX_AGE:
            errs.append(f"日付が範囲外（{MAX_AGE}日以内）")
    except ValueError:
        errs.append("日付の形式")
    t = (x.get("text") or "").strip()
    if not (20 <= len(t) <= 140) or "\n" in t:
        errs.append("要約は20〜140字・1段落")
    if re.fullmatch(r"「[^」]+」", t):
        errs.append("見出しの写しのような文")
    srcs = x.get("sources") or []
    if not (1 <= len(srcs) <= 3):
        errs.append("出典は1〜3件")
    for s in srcs:
        if not s.get("name") or not allowed(s.get("url", "")):
            errs.append(f"出典のドメインが対象外: {s.get('url')}")
    return errs


def cmd_merge(a):
    day = datetime.date.fromisoformat(a.date) if a.date else today_jst()
    found = json.loads(pathlib.Path(a.file).read_text(encoding="utf-8"))
    ids = {m["id"] for m in load_master()}
    out = load_out()
    added = skipped = 0
    for x in found.get("items", []):
        errs = check_item(x, ids, day)
        if errs:
            print(f"取り込まない: {x.get('id')} {x.get('text', '')[:30]}… → {'／'.join(errs)}")
            skipped += 1
            continue
        cur = out["members"].setdefault(x["id"], [])
        urls = {s["url"] for e in cur for s in e["sources"]}
        if any(s["url"] in urls for s in x["sources"]):
            print(f"重複: {x['id']} {x['sources'][0]['url']}")
            continue
        cur.insert(0, {"date": x["date"], "text": x["text"].strip(),
                       "sources": [{"name": s["name"], "url": s["url"], "date": s.get("date") or x["date"]} for s in x["sources"]],
                       "added": day.isoformat()})
        added += 1
    cutoff = (day - datetime.timedelta(days=KEEP_DAYS)).isoformat()
    for k in list(out["members"]):
        xs = sorted([e for e in out["members"][k] if e["date"] >= cutoff], key=lambda e: e["date"], reverse=True)[:KEEP]
        if xs:
            out["members"][k] = xs
        else:
            del out["members"][k]
    for i in found.get("checked", []):
        if i in ids:
            out["checked"][i] = day.isoformat()
    out["meta"] = {"updatedAt": datetime.datetime.now(JST).isoformat(timespec="seconds"),
                   "note": "報道をもとに国会ウォッチが自動で要約したもの。見出し・本文は転載しない。"}
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"取り込み {added}件・見送り {skipped}件・調べた議員 {len(found.get('checked', []))}名 → {OUT.relative_to(ROOT)}")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("targets")
    t.add_argument("--date")
    m = sub.add_parser("merge")
    m.add_argument("file")
    m.add_argument("--date")
    a = ap.parse_args()
    {"targets": cmd_targets, "merge": cmd_merge}[a.cmd](a)


if __name__ == "__main__":
    main()
