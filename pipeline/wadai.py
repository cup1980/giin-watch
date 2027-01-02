#!/usr/bin/env python3
"""
wadai.py — 議員ごとの「最近の話題（報道から）」の対象選びと取り込み

報道の要約は Claude の定期タスク（毎日）が書く。このスクリプトはその前後を受け持つ。
  1) targets : 今日調べる議員を選ぶ
                 山   … Wikipediaの閲覧数の山が直近3日にかかる議員（scripts/attention.mjs）。山の期間・自前の出来事・
                        Wikipedia記事のその時期の編集と足された出典URL（src/data/wiki_hints.json）・同じ日に山があった議員を添える
                 急上昇 … トップの「急上昇」の議員
                 巡回 … 全議員を名簿順に14日で一巡（軽い確認。1日約50名）
               山・急上昇の議員には、leads ブランチの手がかり（pipeline/stage12_leads.py が集めた大臣会見・報道チャンネルの動画）も添える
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
  - 議員IDが名簿にある／日付が21日以内で未来でない
  - 要約は20〜140字・改行なし・見出しのような「」だけの文でない
  - 出典は1〜3件。https で、報道機関・公的機関のドメイン（下の一覧）に限る
  - 同じ議員で同じ出典URLの話題は重ねない
"""
import argparse
import subprocess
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
MAX_AGE = 21
JUNKAI_DAYS = 14   # 巡回の周期。定期タスクのウェブ利用（検索＋閲覧）は1回の実行で100回までなので、7日（1日約100名）では回りきらない

# 出典にしてよいドメイン（末尾一致）。新聞社・通信社・放送局・公的機関・政党
ALLOW = [
    # 公的機関・国会
    ".go.jp", ".lg.jp",
    # 通信社・全国紙・経済紙
    "kyodonews.jp", "nordot.app", "jiji.com", "asahi.com", "mainichi.jp", "yomiuri.co.jp", "nikkei.com",
    "sankei.com", "tokyo-np.co.jp", "47news.jp",
    # 放送局
    "nhk.or.jp", "web.nhk", "news.tbs.co.jp", "newsdig.tbs.co.jp", "news.ntv.co.jp", "fnn.jp",
    "news.tv-asahi.co.jp", "tv-asahi.co.jp", "txbiz.tv-tokyo.co.jp", "tv-tokyo.co.jp", "bsfuji.tv", "mbs.jp", "ktv.jp",
    "ytv.co.jp", "abc-tv.co.jp", "tokai-tv.com", "ctv.co.jp", "nagoyatv.com", "rkb.jp", "hbc.co.jp", "stv.jp",
    "satv.co.jp", "chiba-tv.com",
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


def recent_spikes():
    try:
        r = subprocess.run(["node", "scripts/attention.mjs", "--recent", "3"], cwd=ROOT, capture_output=True, text=True, check=True)
        return json.loads(r.stdout).get("members", {})
    except Exception as e:  # noqa: BLE001
        print(f"山の取得に失敗: {e}", file=sys.stderr)
        return {}


def load_leads():
    """leads ブランチの手がかり（pipeline/stage12_leads.py）。取れなければ空"""
    try:
        subprocess.run(["git", "fetch", "-q", "origin", "leads", "--depth=1"], cwd=ROOT, capture_output=True, timeout=90, check=True)
        r = subprocess.run(["git", "show", "FETCH_HEAD:leads.json"], cwd=ROOT, capture_output=True, text=True, check=True)
        return json.loads(r.stdout)
    except Exception as e:  # noqa: BLE001
        print(f"手がかり（leads ブランチ）の取得に失敗: {e}", file=sys.stderr)
        return {"items": [], "kaiken": []}


def leads_for(mid, lo, hi, leads):
    """期間 [lo, hi] の手がかり（会見・動画・RSS）と、本人が大臣として開いた会見"""
    items = [x for x in leads.get("items", []) if x["id"] == mid and lo <= x["date"] <= hi]
    items.sort(key=lambda x: x["date"], reverse=True)
    picked = []
    for typ in ("kaiken", "rss", "youtube", "ytsearch"):   # 種類ごとに偏らないように
        picked += [x for x in items if x["type"] == typ][:4]
    out = [{k: x.get(k) for k in ("type", "date", "source", "title", "text", "url", "views") if x.get(k) is not None} for x in picked[:14]]
    own = [{"date": e["date"], "ministry": e["ministry"], "title": e["title"], "url": e["url"]}
           for e in leads.get("kaiken", []) if mid in e.get("ministers", []) and lo <= e["date"] <= hi][:4]
    return out, own


def shift(d, n):
    return (datetime.date.fromisoformat(d) + datetime.timedelta(days=n)).isoformat()


def cmd_targets(a):
    day = datetime.date.fromisoformat(a.date) if a.date else today_jst()
    ms = load_master()
    out = load_out()
    ids = {m["id"] for m in ms}
    hot = rising(ids)
    spikes = recent_spikes()
    hints = {}
    hp = ROOT / "src" / "data" / "wiki_hints.json"
    if hp.exists():
        hints = json.loads(hp.read_text(encoding="utf-8")).get("members", {})
    leads = load_leads()
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
    from stage12_leads import latest_posts  # noqa: E402
    posts = latest_posts()   # 大臣・副大臣・政務官など（衆議院の審議中継の答弁者の肩書きから）
    kidx = {}
    for k in json.loads((ROOT / "pipeline" / "leads_sources.json").read_text(encoding="utf-8")).get("kaiken", []):
        for post in k.get("posts", []):
            kidx[post] = k["index"]
    peaks = {}   # ピークの日 → その日に山があった議員の名前
    names = {m["id"]: m["name"].replace("\u3000", " ") for m in ms}
    for mid, xs in spikes.items():
        for x in xs:
            peaks.setdefault(x["peak"], []).append(names.get(mid, mid))
    turn = (day.toordinal() - 1) % JUNKAI_DAYS   # 何日目の組か（14日なら、7で割った余りは曜日と同じ。月=0 … 日=6）
    rows = []
    for i, m in enumerate(ms):
        sp = spikes.get(m["id"])
        # 山があっても、その期間の報道の要約がすでにあれば調べない
        if sp and any(e["type"] == "report" for x in sp for e in x["events"]):
            sp = None
        why = "山" if sp else "急上昇" if m["id"] in hot else ("巡回" if i % JUNKAI_DAYS == turn else None)
        if not why:
            continue
        row = {
            "id": m["id"], "name": m["name"].replace("\u3000", " "), "house": m["house"], "group": m.get("group"),
            "district": m.get("district"), "why": why, "lastChecked": out["checked"].get(m["id"]),
            "recent": [{"date": x["date"], "text": x["text"]} for x in out["members"].get(m["id"], [])[:3]],
        }
        if posts.get(m["id"]):
            row["post"] = posts[m["id"]]
            if posts[m["id"]] in kidx:
                row["kaikenIndex"] = kidx[posts[m["id"]]]   # 大臣会見の一覧（Actions から取れない省もあるので、定期タスクが直接開く）
        if sp:
            x = max(sp, key=lambda e: e["views"])
            row["spike"] = {"from": x["from"], "until": x["until"], "peak": x["peak"], "views": x["views"], "ratio": x["ratio"],
                            "events": [{"date": e["date"], "text": e["text"]} for e in x["events"]]}
            h = hints.get(m["id"])
            if h:
                row["wikiHint"] = {"edits": h["edits"], "comments": h["comments"][:8], "added": h["added"][:500],
                                   "refs": h.get("refs", [])}
            same = [n for n in peaks.get(x["peak"], []) if n != row["name"]]
            if same:
                row["samePeak"] = same[:12]
            lo, hi = shift(x["from"], -3), shift(x["until"], 1)
        else:
            lo, hi = shift(day.isoformat(), -7), day.isoformat()
        if why in ("山", "急上昇"):
            row["leads"], own = leads_for(m["id"], lo, hi, leads)
            if own:
                row["ownKaiken"] = own
        rows.append(row)
    order = {"山": 0, "急上昇": 1, "巡回": 2}
    rows.sort(key=lambda r: (order[r["why"]], -(r.get("spike") or {}).get("views", 0), r["id"]))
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
