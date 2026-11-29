#!/usr/bin/env python3
"""
stage6_webtv.py — 審議中継（衆・参）の発言者一覧から「その日に質疑に立った議員」を集める

会議録は公開まで数週間〜数か月かかるため、当日〜翌日に載る審議中継の発言者一覧を速報として使う。
取得するのは「いつ・どの会議で・誰が・何分」という事実だけ。映像・字幕・文章は取得しない。
正式な記録は会議録であり、画面でもその旨を示す。

取得元:
  衆議院インターネット審議中継
    日付ごとの会議一覧 https://www.shugiintv.go.jp/jp/index.php?ex=VL&u_day=YYYYMMDD
    会議のページ       https://www.shugiintv.go.jp/jp/index.php?ex=VL&deli_id=N
      → 説明・質疑者等（発言順）：氏名(会派または役職)・開始時刻・所要時間、答弁者等（大臣等）
  参議院インターネット審議中継
    会議のページ       https://www.webtv.sangiin.go.jp/webtv/detail.php?sid=N
      → 開会日・会議名・審議時間・案件・発言者一覧（氏名(会派または役職)と映像上の位置）
    会議の番号（sid）は概ね連番なので、前回の続きから順に確認する（state.json に記録）。
    参議院は休憩をはさむと映像上の位置の差が持ち時間にならないため、所要時間は出さない。

出力:
  src/data/webtv/{YYYY-MM}.json   {"meetings": [...]}（月ごと。同じ会議は上書き）
  src/data/webtv/state.json       {"sangiinLastSid": n}

使い方:
  python pipeline/stage6_webtv.py                                   # 直近7日
  python pipeline/stage6_webtv.py --from 2026-10-05 --until 2026-11-17
  python pipeline/stage6_webtv.py --house 衆                         # 片方だけ

アクセスの作法: 1リクエストごとに WAIT 秒空ける。並列にしない。名乗りの User-Agent を付ける。
"""
import argparse
import datetime
import json
import pathlib
import re
import sys
sys.stdout.reconfigure(line_buffering=True)  # Actionsのログに進捗を逐次出す
import time
import unicodedata

import requests

ROOT = pathlib.Path(__file__).resolve().parents[1]
MASTER = ROOT / "src" / "data" / "members_master.json"
OUT_DIR = ROOT / "src" / "data" / "webtv"
STATE = OUT_DIR / "state.json"
RAW_DIR = OUT_DIR / "_raw"   # 取得したページの写し（確認用。.gitignore 済みで、Actions の成果物にだけ入る）
JST = datetime.timezone(datetime.timedelta(hours=9))

SHU_BASE = "https://www.shugiintv.go.jp/jp/index.php"
SAN_DETAIL = "https://www.webtv.sangiin.go.jp/webtv/detail.php"
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet questioning)"
WAIT = 2.0
SAN_DEFAULT_SID = 9330      # state.json が無いときの起点（2026-11-16の会議）
SAN_GAP = 25                # これだけ続けて欠番なら打ち切る（会期の切れ目は --san-from-sid で指定）

session = requests.Session()
session.headers.update({"User-Agent": UA, "Accept-Language": "ja"})


def get(url, params=None, encoding=None, tries=3):
    last = None
    for t in range(tries):
        try:
            r = session.get(url, params=params, timeout=30)
            if r.status_code == 403:
                raise RuntimeError(f"403 Forbidden（アクセスを拒否されました）: {r.url}\n{r.text[:200]}")
            r.raise_for_status()
            time.sleep(WAIT)
            if encoding:
                r.encoding = encoding
            return r.text
        except RuntimeError:
            raise
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(WAIT * (t + 2))
    raise RuntimeError(f"取得失敗: {url} {params} {last}")


# ───────── 名簿との照合 ─────────

VARIANT = str.maketrans({"髙": "高", "﨑": "崎", "濵": "浜", "濱": "浜", "邊": "辺", "邉": "辺", "澤": "沢",
                         "德": "徳", "𥙿": "裕", "國": "国", "齋": "斎", "齊": "斉", "櫻": "桜"})


def nkey(s):
    s = unicodedata.normalize("NFKC", s or "")
    return re.sub(r"\s+", "", s).translate(VARIANT)


def load_roster():
    d = json.loads(MASTER.read_text(encoding="utf-8"))
    ms = d if isinstance(d, list) else d.get("members", d)
    ms = list(ms.values()) if isinstance(ms, dict) else ms
    idx = {}
    for m in ms:
        idx.setdefault((m["house"], nkey(m["name"])), m)
        if m.get("realName"):
            idx.setdefault((m["house"], nkey(m["realName"])), m)
    return idx


ANSWER_RE = re.compile(r"大臣|政務官|担当|内閣総理|官房長官|長官|副長官")
CHAIR_RE = re.compile(r"(委員長|会長|議長|主査|座長|小委員長)(代理)?$")


def split_label(s):
    """「村木汀(自由民主党・無所属の会)」→ ("村木汀", "自由民主党・無所属の会")"""
    s = s.strip().strip("　").strip()
    m = re.match(r"^(.+?)[(（](.*)[)）]$", s)
    return (m[1].strip(), m[2].strip()) if m else (s, "")


def classify(label, matched):
    """question=質疑 / answer=答弁（大臣等）/ chair=議事進行 / other=参考人・提出者・政府参考人など"""
    if ANSWER_RE.search(label):
        return "answer"
    if CHAIR_RE.search(label):
        return "chair"
    if matched:
        return "question"
    return "other"


def person(house, raw, roster):
    name, label = split_label(raw)
    m = roster.get((house, nkey(name)))
    kind = classify(label, m is not None)
    return {"name": name, "label": label, "kind": kind, **({"id": m["id"]} if m else {})}


def minutes_of(s):
    """「1時間 05分」「05分」→ 分"""
    s = unicodedata.normalize("NFKC", s or "")
    h = re.search(r"(\d+)\s*時間", s)
    m = re.search(r"(\d+)\s*分", s)
    if not h and not m:
        return None
    return (int(h[1]) if h else 0) * 60 + (int(m[1]) if m else 0)


def hhmm(s):
    s = unicodedata.normalize("NFKC", s or "")
    m = re.search(r"(\d+)\s*時\s*(\d+)\s*分", s)
    return f"{int(m[1]):02d}:{int(m[2]):02d}" if m else None


def text_lines(html):
    t = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", html, flags=re.S | re.I)
    t = re.sub(r"<br\s*/?>|</(tr|li|p|div|dd|dt|h\d)>", "\n", t, flags=re.I)
    t = re.sub(r"<[^>]+>", "", t)
    t = t.replace("&nbsp;", " ").replace("&amp;", "&")
    return [x.strip(" \t　") for x in t.split("\n") if x.strip(" \t　")]


def save_raw(key, html):
    try:
        RAW_DIR.mkdir(parents=True, exist_ok=True)
        (RAW_DIR / f"{key}.html").write_text(html, encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass


# ───────── 衆議院 ─────────

def shu_day(day, roster):
    html = get(SHU_BASE, {"ex": "VL", "u_day": day.strftime("%Y%m%d")}, encoding="euc_jp")
    ids = list(dict.fromkeys(re.findall(r"deli_id=(\d+)", html)))
    out = []
    for did in ids:
        try:
            out.append(shu_meeting(did, roster))
        except Exception as e:  # noqa: BLE001
            print(f"  衆 deli_id={did} 解析できず: {e}", file=sys.stderr)
    return out


ROW_RE = re.compile(
    r"<TR[^>]*>\s*<TD[^>]*>\s*<IMG[^>]*>\s*</TD>\s*"
    r"<TD[^>]*>(?P<who>.*?)</TD>\s*<TD[^>]*>(?P<start>[^<]*)</TD>\s*<TD[^>]*>(?P<dur>[^<]*)</TD>\s*</TR>",
    re.S | re.I)
ANS_RE = re.compile(r"<TD[^>]*colspan=\"3\"[^>]*>(?P<who>[^<]+)</TD>", re.I)


def shu_meeting(did, roster):
    url = f"{SHU_BASE}?ex=VL&deli_id={did}"
    html = get(SHU_BASE, {"ex": "VL", "deli_id": did, "media_type": ""}, encoding="euc_jp")
    save_raw(f"shu-{did}", html)
    lines = text_lines(html)
    joined = "\n".join(lines)
    d = re.search(r"開会日\s*\n?：?\s*\n?(\d{4})年(\d{1,2})月(\d{1,2})日", joined)
    nm = re.search(r"会議名\s*\n?：?\s*\n?(.+?)\s*[(（](.+?)[)）]\s*\n", joined)
    agenda = []
    if "案件：" in joined:
        seg = joined.split("案件：", 1)[1].split("発言者一覧", 1)[0]
        agenda = [x for x in seg.split("\n") if x and x not in ("はじめから再生",)]
    q_part = html.split("説明・質疑者等", 1)[1] if "説明・質疑者等" in html else ""
    a_part = ""
    if "答弁者等" in q_part:
        q_part, a_part = q_part.split("答弁者等", 1)
    speakers = []
    for r in ROW_RE.finditer(q_part):
        who_html = r["who"]
        t = re.search(r"time=([\d.]+)", who_html)
        raw = re.sub(r"<[^>]+>", "", who_html)
        p = person("衆", raw, roster)
        p.update({"start": hhmm(r["start"]), "minutes": minutes_of(r["dur"])})
        if t:
            p["url"] = f"{url}&time={t[1]}"
        speakers.append(p)
    answerers = []
    for r in ANS_RE.finditer(a_part.split("戻る", 1)[0]):
        raw = r["who"].strip(" 　")
        if not raw or raw.endswith("："):
            continue
        p = person("衆", raw, roster)
        answerers.append({k: v for k, v in p.items() if k != "kind"})
    return {
        "key": f"shu-{did}", "house": "衆", "source": "衆議院インターネット審議中継",
        "date": f"{d[1]}-{int(d[2]):02d}-{int(d[3]):02d}" if d else None,
        "name": nm[1].strip() if nm else None, "minutes": minutes_of(nm[2]) if nm else None,
        "url": url, "agenda": agenda, "speakers": speakers, "answerers": answerers,
    }


# ───────── 参議院 ─────────

def san_meeting(sid, roster):
    """会議のページ。欠番なら None"""
    html = get(SAN_DETAIL, {"sid": sid}, encoding="utf-8")
    if "やり直して" in html or "開会日" not in html:
        return None
    save_raw(f"san-{sid}", html)
    if sid in (9350, 9352, 9349):   # 試験：HTMLの形を確認する
        i = html.find("会議の経過")
        print(f"=== RAW san-{sid} 会議の経過 at {i}, len {len(html)}, count {html.count('会議の経過')}")
        for k in [m.start() for m in __import__('re').finditer("会議の経過", html)]:
            print(repr(html[max(0, k - 300):k + 2500]))
        j = html.find("発言者一覧")
        print(f"=== 発言者一覧 at {j}")
        print(repr(html[max(0, j - 600):j + 300]))
    dd = lambda k: (re.search(rf"<dt>{k}</dt>\s*<dd>(.*?)</dd>", html, re.S) or [None, ""])[1].strip()  # noqa: E731
    d = re.search(r"(\d{4})年(\d{1,2})月(\d{1,2})日", dd("開会日"))
    item = re.search(r'<ul class="item">(.*?)</ul>', html, re.S)
    agenda = [re.sub(r"<[^>]+>", "", x).strip() for x in re.findall(r"<li>(.*?)</li>", item[1], re.S)] if item else []
    seg = html.split("発言者一覧", 1)[1].split("</ul>", 1)[0] if "発言者一覧" in html else ""
    speakers, answerers = [], []
    url = f"{SAN_DETAIL}?sid={sid}"
    for off, raw in re.findall(r"<a href='#([\d.]+)'[^>]*>(.*?)</a>", seg, re.S):
        p = person("参", re.sub(r"<[^>]+>", "", raw), roster)
        p["offset"] = float(off)
        if p["kind"] == "answer":
            if not any(a["name"] == p["name"] for a in answerers):
                answerers.append({k: v for k, v in p.items() if k not in ("kind", "offset")})
        speakers.append(p)
    return {
        "key": f"san-{sid}", "house": "参", "source": "参議院インターネット審議中継",
        "date": f"{d[1]}-{int(d[2]):02d}-{int(d[3]):02d}" if d else None,
        "name": dd("会議名") or None, "minutes": minutes_of(dd("審議時間")),
        "url": url, "agenda": agenda, "speakers": speakers, "answerers": answerers,
        "keika": san_keika(html),
    }


def san_keika(html):
    """「会議の経過」の欄の文章（行ごと）。取れなければ空"""
    try:
        i = html.rfind("会議の経過")
        if i < 0:
            return []
        seg = html[i:i + 30000]
        for stop in ("発言者一覧", "<footer", "</main>"):
            j = seg.find(stop, 10)
            if j > 0:
                seg = seg[:j]
        return text_lines(seg)[1:80]
    except Exception:  # noqa: BLE001
        return []


def san_collect(dfrom, duntil, start_sid, roster):
    """start_sid の続きから新しい会議を順に確認し、期間内のものを返す。
    期間の始まりが start_sid より前なら、さかのぼっても取る"""
    got, last_valid, miss, sid = {}, None, 0, start_sid
    while miss < SAN_GAP:
        m = san_meeting(sid, roster)
        if m:
            got[sid] = m
            last_valid, miss = sid, 0
        else:
            miss += 1
        sid += 1
    # さかのぼり（初回や取りこぼしの補完）
    lowest = min(got) if got else start_sid
    if not got or (got[lowest]["date"] or "9999") > dfrom.isoformat():
        sid, miss = lowest - 1, 0
        while sid > 0 and miss < SAN_GAP * 4:
            m = san_meeting(sid, roster)
            if m:
                miss = 0
                if (m["date"] or "") < dfrom.isoformat():
                    break
                got[sid] = m
            else:
                miss += 1
            sid -= 1
    inrange = [m for m in got.values() if m["date"] and dfrom.isoformat() <= m["date"] <= duntil.isoformat()]
    return inrange, last_valid


# ───────── 保存 ─────────

def save(meetings):
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    by_month = {}
    for m in meetings:
        by_month.setdefault(m["date"][:7], []).append(m)
    for ym, ms in by_month.items():
        f = OUT_DIR / f"{ym}.json"
        cur = json.loads(f.read_text(encoding="utf-8")).get("meetings", []) if f.exists() else []
        keep = {x["key"]: x for x in cur}
        for m in ms:
            keep[m["key"]] = m
        rows = sorted(keep.values(), key=lambda x: (x["date"], x["house"], x["key"]))
        f.write_text(json.dumps({"meetings": rows}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"書き出し: {f.relative_to(ROOT)}（{len(rows)}会議）")


def report(meetings):
    from collections import Counter
    kinds = Counter()
    unmatched = Counter()
    labels = Counter()
    for m in meetings:
        for s in m["speakers"]:
            kinds[(m["house"], s["kind"])] += 1
            if s["kind"] == "other":
                unmatched[f"{m['house']} {s['name']}({s['label']})"] += 1
            labels[s["label"]] += 0
    print("\n■ 会議数:", Counter(m["house"] for m in meetings))
    print("■ 発言者の分類:", dict(sorted(kinds.items())))
    q = [s for m in meetings for s in m["speakers"] if s["kind"] == "question"]
    print(f"■ 質疑（名簿と照合できた議員の発言枠）: {len(q)}件 / 議員 {len({s['id'] for s in q})}名")
    shu_min = [s["minutes"] for m in meetings if m["house"] == "衆" for s in m["speakers"]
               if s["kind"] == "question" and s.get("minutes") is not None]
    if shu_min:
        print(f"■ 衆の質疑時間: 合計{sum(shu_min)}分 / 1枠平均{sum(shu_min) / len(shu_min):.1f}分")
    print(f"■ 名簿と照合できなかった発言者（参考人・政府参考人・提出者など、または表記違い）: {len(unmatched)}名")
    for k, v in unmatched.most_common(40):
        print(f"    {k} ×{v}")


def main():
    ap = argparse.ArgumentParser()
    today = datetime.datetime.now(JST).date()
    ap.add_argument("--from", dest="dfrom", default=(today - datetime.timedelta(days=7)).isoformat())
    ap.add_argument("--until", dest="duntil", default=today.isoformat())
    ap.add_argument("--house", choices=["衆", "参", "両"], default="両")
    ap.add_argument("--san-from-sid", type=int, default=None, help="参議院の確認を始める会議番号（会期の切れ目など）")
    a = ap.parse_args()
    dfrom, duntil = datetime.date.fromisoformat(a.dfrom), datetime.date.fromisoformat(a.duntil)
    roster = load_roster()
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}
    print(f"期間: {dfrom} 〜 {duntil}")

    meetings = []
    if a.house in ("衆", "両"):
        d = dfrom
        while d <= duntil:
            if d.weekday() < 6:   # 日曜は開かれないので省く（土曜はまれにある）
                got = shu_day(d, roster)
                if got:
                    print(f"  衆 {d}: {len(got)}会議")
                meetings += got
            d += datetime.timedelta(days=1)
    if a.house in ("参", "両"):
        start = a.san_from_sid or (state.get("sangiinLastSid", SAN_DEFAULT_SID - 1) + 1)
        got, last = san_collect(dfrom, duntil, start, roster)
        print(f"  参: {len(got)}会議（確認した最新の会議番号 {last}）")
        meetings += got
        if last:
            state["sangiinLastSid"] = max(last, state.get("sangiinLastSid", 0))

    meetings = [m for m in meetings if m.get("date")]
    report(meetings)
    if meetings:
        save(meetings)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    state["updatedAt"] = datetime.datetime.now(JST).isoformat(timespec="seconds")
    STATE.write_text(json.dumps(state, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
