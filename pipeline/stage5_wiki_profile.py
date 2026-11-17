#!/usr/bin/env python3
"""
stage5_wiki_profile.py — 議員プロフィールの収集（Wikipedia日本語版＋Wikidata）

入力:
  src/data/members_master.json   議員名簿
  src/data/wiki_map.json         議員ID → Wikipedia記事名の対応表（手で直せる）
出力:
  src/data/wiki_map.json         自動で見つけた対応を追記
  src/data/profiles.json         議員ごとのプロフィール

取り込む範囲（方針）:
  - Wikipediaは記事中の「事実」だけを項目として抜き出す
    （生年月日・出生地・出身校・前職・所属政党の並び・選挙歴の表）。
    本文（来歴・人物・政策・エピソード等）は取り込まない。画面では記事へリンクする。
  - Wikidata（CC0）からは公式サイトとSNSのアカウントを取る。

対応表 wiki_map.json の手直し:
  {"members": {"san-7025045": {"name": "石井めぐみ", "title": "石井めぐみ (茨城県の政治家)", "by": "manual"}}}
  - by が "manual" の行はスクリプトが上書きしない（記事名の確認はするが、合わなくても警告だけ）
  - 記事が無いと確認できた議員は title を null、by を "manual" にする
  - by が "auto" で title が null の行は、毎回探し直す（新しく記事ができたら拾える）
  - check が true の行は自動照合の確度が低い（選挙区が記事中に見当たらない）。目視で確認する

実行:
  python pipeline/stage5_wiki_profile.py                 # 未解決分を探し、全員分を取得
  python pipeline/stage5_wiki_profile.py --remap         # 自動の対応を全部探し直す（manualは維持）
  python pipeline/stage5_wiki_profile.py --only shu-001,san-5986024   # 一部だけ表示（書き込まない）
"""
import argparse
import datetime
import json
import pathlib
import re
import sys
sys.stdout.reconfigure(line_buffering=True)  # Actionsのログに進捗を逐次出す
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA = ROOT / "src" / "data"
MASTER = DATA / "members_master.json"
MAP = DATA / "wiki_map.json"
OUT = DATA / "profiles.json"
JST = datetime.timezone(datetime.timedelta(hours=9))

WP_API = "https://ja.wikipedia.org/w/api.php"
WD_API = "https://www.wikidata.org/w/api.php"
WP_BASE = "https://ja.wikipedia.org/wiki/"
UA = "giin-watch/1.0 (+https://github.com/cup1980/giin-watch) python-urllib"
WAIT = 0.4  # リクエスト間隔（秒）
RETRY_CODES = {"maxlag", "ratelimited", "cirrussearch-backend-error", "readonly", "cirrussearch-too-busy-error"}

# 国政選挙の投票日（取得元のモジュールが読めなかったときの予備）
FALLBACK_DATES = {
    "衆": {40: "1993-07-18", 41: "1996-10-20", 42: "2000-06-25", 43: "2003-11-09", 44: "2005-09-11",
           45: "2009-08-30", 46: "2012-12-16", 47: "2014-12-14", 48: "2017-10-22", 49: "2021-10-31",
           50: "2024-10-27", 51: "2026-02-08"},
    "参": {15: "1989-07-23", 16: "1992-07-26", 17: "1995-07-23", 18: "1998-07-12", 19: "2001-07-29",
           20: "2004-07-11", 21: "2007-07-29", 22: "2010-07-11", 23: "2013-07-21", 24: "2016-07-10",
           25: "2019-07-21", 26: "2022-07-10", 27: "2025-07-20"},
}


# ───────── 通信 ─────────

def api(url, params, tries=5):
    """MediaWiki API を POST で呼ぶ（記事名を大量に渡すためURLに載せない）"""
    # 読み取り専用なので maxlag（編集ボット向けの混雑時停止）は付けない。
    # Wikidataでは検索サービスの遅延でも maxlag が返り、読み取りまで止まるため。
    body = urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"}).encode()
    for t in range(tries):
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=90) as r:
                j = json.loads(r.read().decode("utf-8"))
            if "error" in j:
                code = j["error"].get("code", "")
                # 一時的な混雑・検索基盤の不調は待って再試行する
                if code in RETRY_CODES or code.startswith("internal_api_error"):
                    if t == tries - 1:
                        raise RuntimeError(j["error"])
                    print(f"  一時エラー（{code}）。{5 * (t + 1)}秒待って再試行", file=sys.stderr)
                    time.sleep(5 * (t + 1))
                    continue
                raise RuntimeError(j["error"])
            time.sleep(WAIT)
            return j
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if t == tries - 1:
                raise
            print(f"  再試行 {t + 1}: {e}", file=sys.stderr)
            time.sleep(4 * (t + 1))
    raise RuntimeError("API応答なし")


def fetch_pages(titles, chunk=20):
    """記事名 → {title, revid, qid, dis, w}。転送は解決する。見つからない記事名は含まない"""
    out = {}
    titles = list(dict.fromkeys(t for t in titles if t))
    for i in range(0, len(titles), chunk):
        part = titles[i:i + chunk]
        j = api(WP_API, {"action": "query", "titles": "|".join(part), "redirects": "1",
                         "prop": "pageprops|revisions", "rvprop": "content|ids", "rvslots": "main",
                         "ppprop": "wikibase_item|disambiguation"})
        q = j.get("query", {})
        norm = {n["from"]: n["to"] for n in q.get("normalized", [])}
        red = {n["from"]: n["to"] for n in q.get("redirects", [])}
        pages = {p["title"]: p for p in q.get("pages", [])}
        for t in part:
            x = norm.get(t, t)
            x = red.get(x, x)
            p = pages.get(x)
            if not p or p.get("missing") or not p.get("revisions"):
                continue
            pp = p.get("pageprops", {})
            rv = p["revisions"][0]
            out[t] = {"title": p["title"], "revid": rv.get("revid"), "qid": pp.get("wikibase_item"),
                      "dis": "disambiguation" in pp, "w": rv["slots"]["main"]["content"]}
        if (i // chunk) % 10 == 9:
            print(f"  記事取得 {min(i + chunk, len(titles))}/{len(titles)}")
    return out


# ───────── 名簿 ─────────

def nk(s):
    return re.sub(r"\s", "", s or "")


def load_members():
    d = json.loads(MASTER.read_text(encoding="utf-8"))
    m = d if isinstance(d, list) else d.get("members", d)
    return list(m.values()) if isinstance(m, dict) else m


# ───────── 記事の照合 ─────────

HATNOTE = re.compile(r"\{\{\s*(?:Other people|Otheruses|Other uses|別人|混同|Redirect\d?|Dablink|See also)[^{}]*\}\}", re.I)
INFOBOX = re.compile(r"\{\{\s*(?:基礎情報\s*|Infobox\s*)?(?:政治家|officeholder)\s*(?:\||\n|<!--)", re.I)


def district_re(m):
    d = nk(m.get("district"))
    if not d:
        return None
    if m["house"] == "衆":
        mm = re.match(r"^(\D+?)(\d+)$", d)
        if mm:
            return re.compile(re.escape(mm[1]) + r"(?:都|道|府|県)?(?:第)?" + mm[2] + "区")
        return re.compile(re.escape(d))  # 比例ブロック（東北など）
    if d == "比例":
        return re.compile("比例")
    return re.compile(re.escape(re.split(r"[・･]", d)[0]))


def judge(p, m):
    """None=別人・対象外 / "ok" / "check"=議員の記事だが選挙区が見当たらない"""
    if not p or p["dis"]:
        return None
    body = HATNOTE.sub("", p["w"])
    if f"{m['house']}議院議員" not in body or not INFOBOX.search(body):
        return None
    r = district_re(m)
    return "ok" if (r is None or r.search(body)) else "check"


def candidates(m):
    names = [nk(m["name"])]
    if m.get("realName"):
        names.append(nk(m["realName"]))
    out = []
    for n in dict.fromkeys(names):
        out += [n, f"{n} (政治家)", f"{n} ({m['house']}議院議員)"]
    return out


def resolve(members, mp, remap):
    """対応表にない（または自動で未解決の）議員の記事を探す。戻り値: 取得済み記事のキャッシュ"""
    def need(m):
        e = mp.get(m["id"])
        if e and e.get("by") == "manual":
            return False
        return remap or not e or not e.get("title")

    todo = [m for m in members if need(m)]
    print(f"記事の照合: {len(todo)}名")
    cache = {}
    found = {}
    # 1回目は氏名そのもの、2回目は括弧つき・本名
    for rnd in (0, 1):
        rest = [m for m in todo if m["id"] not in found]
        titles = [c for m in rest for c in (candidates(m)[:1] if rnd == 0 else candidates(m)[1:])]
        cache.update(fetch_pages(titles))
        for m in rest:
            best = None
            for t in (candidates(m)[:1] if rnd == 0 else candidates(m)[1:]):
                v = judge(cache.get(t), m)
                if v == "ok":
                    best = (cache[t], v)
                    break
                if v == "check" and not best:
                    best = (cache[t], v)
            if best:
                found[m["id"]] = best
    # 3回目は検索。氏名が本文にあり、選挙区も一致するものだけ採る
    for m in [m for m in todo if m["id"] not in found]:
        try:
            j = api(WP_API, {"action": "query", "list": "search", "srnamespace": "0", "srlimit": "6",
                             "srsearch": f"{nk(m['name'])} {m['house']}議院議員"})
        except RuntimeError as e:  # 検索が使えなくても全体は止めない（次回の実行で探し直す）
            print(f"  検索できず: {m['id']} {nk(m['name'])}（{e}）", file=sys.stderr)
            continue
        ts = [x["title"] for x in j.get("query", {}).get("search", [])
              if not re.search(r"一覧|選挙|^第|^\d{4}年", x["title"])][:5]
        got = fetch_pages(ts)
        cache.update(got)
        names = [n for n in (nk(m["name"]), nk(m.get("realName"))) if n]
        for t in ts:
            p = got.get(t)
            if judge(p, m) == "ok" and any(n in p["w"] for n in names):
                found[m["id"]] = (p, "ok")
                break

    for m in todo:
        hit = found.get(m["id"])
        if hit:
            p, v = hit
            mp[m["id"]] = {"name": nk(m["name"]), "title": p["title"], "qid": p["qid"], "by": "auto",
                           "check": v == "check"}
            cache[p["title"]] = p
        else:
            mp[m["id"]] = {"name": nk(m["name"]), "title": None, "by": "auto", "check": False}
    return cache


# ───────── wikitext の解析 ─────────

def preclean(w):
    w = re.sub(r"<!--.*?-->", "", w, flags=re.S)
    w = re.sub(r"<ref[^>]*/>", "", w)
    w = re.sub(r"<ref[^>]*>.*?</ref>", "", w, flags=re.S)
    return w


def find_template(w, names):
    """{{名前 …}} の中身（外側の {{ }} を除く）。入れ子に対応"""
    m = re.search(r"\{\{\s*(?:" + names + r")\s*(?=[\n|}<])", w, re.I)
    if not m:
        return None
    i = m.start()
    depth = 0
    k = i
    while k < len(w) - 1:
        two = w[k:k + 2]
        if two == "{{":
            depth += 1
            k += 2
            continue
        if two == "}}":
            depth -= 1
            k += 2
            if depth == 0:
                return w[i + 2:k - 2]
            continue
        k += 1
    return None


def split_args(s):
    """テンプレート引数を | で分ける（[[ ]] と {{ }} の中の | は区切らない）"""
    out, buf = [], []
    dl = db = 0
    i = 0
    while i < len(s):
        two = s[i:i + 2]
        if two == "{{":
            db += 1; buf.append(two); i += 2; continue
        if two == "}}" and db:
            db -= 1; buf.append(two); i += 2; continue
        if two == "[[":
            dl += 1; buf.append(two); i += 2; continue
        if two == "]]" and dl:
            dl -= 1; buf.append(two); i += 2; continue
        if s[i] == "|" and not dl and not db:
            out.append("".join(buf)); buf = []; i += 1; continue
        buf.append(s[i]); i += 1
    out.append("".join(buf))
    return out


KEEP_FIRST = {"small", "smaller", "nowrap", "nobr", "big", "en", "ja", "ruby", "仮リンク", "resize", "lang-ja"}
LISTS = {"ublist", "ubl", "unbulleted list", "plainlist", "flatlist", "hlist", "plain list"}
DATE_TPL = {"生年月日と年齢", "生年月日", "死亡年月日と没年齢"}


def _tpl(mm):
    parts = split_args(mm.group(1))
    name = parts[0].strip()
    low = name.lower()
    a = [p.strip() for p in parts[1:] if "=" not in p.split("[[")[0] or p.strip().startswith("[[")]
    if name in DATE_TPL:
        nums = [x for x in a if re.fullmatch(r"\d+", x)]
        return f"{nums[0]}年{int(nums[1])}月{int(nums[2])}日" if len(nums) >= 3 else ""
    if low in ("lang", "langwithname"):
        return a[-1] if a else ""
    if low in KEEP_FIRST:
        return a[0] if a else ""
    if low in LISTS:
        return "\n".join(x.lstrip("*").strip() for p in a for x in p.split("\n") if x.strip())
    return ""  # 国旗・注記などの装飾は捨てる


def clean(t):
    """wikitext を素のテキストに（改行は <br> 由来の区切りとして残す）"""
    if not t:
        return ""
    t = preclean(t)
    t = re.sub(r"\[\[(?:File|ファイル|Image|画像):[^\[\]]*(?:\[\[[^\]]*\]\][^\[\]]*)*\]\]", "", t, flags=re.I)
    t = re.sub(r"\[\[Category:[^\]]*\]\]", "", t, flags=re.I)
    t = re.sub(r"<br\s*/?>|<hr\s*/?>", "\n", t, flags=re.I)
    for _ in range(8):
        n = re.sub(r"\{\{([^{}]*)\}\}", _tpl, t)
        if n == t:
            break
        t = n
    t = re.sub(r"\[\[[^\[\]|]*\|([^\[\]]*)\]\]", r"\1", t)
    t = re.sub(r"\[\[([^\[\]]*)\]\]", r"\1", t)
    t = re.sub(r"\[https?://\S+\s+([^\]]+)\]", r"\1", t)
    t = re.sub(r"\[https?://[^\]]+\]", "", t)
    t = re.sub(r"<[^>]+>", "", t)
    t = t.replace("'''", "").replace("''", "").replace("&nbsp;", " ")
    lines = [re.sub(r"[ \t　]+", " ", x).strip() for x in t.split("\n")]
    return "\n".join(x for x in lines if x)


def infobox_fields(w):
    body = find_template(w, r"(?:基礎情報\s*|Infobox\s*)?(?:政治家|officeholder)")
    if body is None:
        return {}
    out = {}
    for a in split_args(body)[1:]:
        mm = re.match(r"^\s*([^=\[\]{}\n]+?)\s*=(.*)$", a, re.S)
        if mm:
            out[mm[1].strip()] = mm[2].strip()
    return out


ALIASES = {
    "birth": ["生年月日", "birth_date"],
    "place": ["出生地", "出身地", "birth_place"],
    "school": ["出身校", "alma_mater"],
    "prev": ["前職", "occupation", "profession"],
    "party": ["所属政党", "party"],
    "site": ["ウェブサイト", "公式サイト", "website"],
}


def field(f, key):
    for k in ALIASES[key]:
        if f.get(k, "").strip():
            return f[k]
    return ""


def birth_of(raw):
    m = re.search(r"\{\{\s*生年月日(?:と年齢)?\s*\|\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})", raw)
    return f"{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}" if m else None


def split_top(s, sep="→"):
    out, buf, d = [], [], 0
    for c in s:
        if c in "（(":
            d += 1
        elif c in "）)":
            d = max(0, d - 1)
        if c == sep and d == 0:
            out.append("".join(buf)); buf = []; continue
        buf.append(c)
    out.append("".join(buf))
    return out


def parse_parties(raw):
    """所属政党欄 → [{party, faction?, current?}]（古い順）"""
    items = []
    for line in clean(raw).split("\n"):
        s = line.strip()
        mm = re.fullmatch(r"[（(](.*)[）)]", s)
        if mm and mm[1].rstrip().endswith("→"):
            s = mm[1].strip()  # （A→）＝過去の所属
        for part in split_top(s):
            part = part.strip().rstrip("→").strip()
            if not part:
                continue
            fm = re.fullmatch(r"(.+?)\s*[（(](.*)[）)]", part)
            if fm:
                items.append({"party": fm[1].strip(), "faction": fm[2].strip()})
            else:
                items.append({"party": part})
    if items:
        items[-1]["current"] = True
    return items


def lines_of(raw):
    return [x for x in clean(raw).split("\n") if x and x not in ("ーー", "—", "-")]


def first_url(raw):
    m = re.search(r"https?://[^\s\]|<]+", raw or "")
    return m[0] if m else None


# ───────── 選挙歴 ─────────

def election_dates():
    out = {"衆": dict(FALLBACK_DATES["衆"]), "参": dict(FALLBACK_DATES["参"])}
    today = datetime.date.today().isoformat()
    try:
        j = api(WP_API, {"action": "query", "titles": "Module:日本国政選挙日Data", "prop": "revisions",
                         "rvprop": "content", "rvslots": "main"})
        s = j["query"]["pages"][0]["revisions"][0]["slots"]["main"]["content"]
        for key, h in (("shugiin", "衆"), ("sangiin", "参")):
            mm = re.search(r"p\." + key + r"\s*=\s*\{(.*?)\n\}", s, re.S)
            if not mm:
                continue
            for n, d in re.findall(r"\[(\d+)\]\s*=\s*\{[^}]*?voting\s*=\s*\"(\d{4}-\d{2}-\d{2})\"", mm[1]):
                if d <= today:  # 将来の仮置き（第52回など）は使わない
                    out[h][int(n)] = d
    except Exception as e:  # noqa: BLE001
        print(f"  選挙日の取得に失敗（予備の表を使用）: {e}", file=sys.stderr)
    return out


def iso_partial(s):
    s = (s or "").translate(str.maketrans("０１２３４５６７８９", "0123456789"))
    m = re.search(r"(\d{4})\D+(\d{1,2})\D+(\d{1,2})", s)
    if m:
        return f"{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}"
    m = re.search(r"(\d{4})\D+(\d{1,2})", s)
    if m:
        return f"{m[1]}-{int(m[2]):02d}"
    m = re.search(r"(\d{4})", s)
    return m[1] if m else None


def to_int(s):
    s = re.sub(r"[,，\s]", "", clean(s))
    return int(s) if re.fullmatch(r"\d+", s) else None


def to_rate(s):
    m = re.search(r"([\d.]+)\s*%", clean(s))
    return float(m[1]) if m else None


ROW_MARK = {"衆", "参", "地", "補", "外"}


def blank(s):
    """「ーー」「—」などの空欄表記は None に"""
    return None if not s or re.fullmatch(r"[ー—－\-―\s]+", s) else s


def parse_elections(w, dates):
    """{{選挙歴}} → [{type, result, name, date, district, party, votes, rate, rank, candidates}]
    列の並びは Module:選挙歴 の解釈に合わせる"""
    body = find_template(w, "選挙歴")
    if body is None:
        return None
    vals = []
    for a in split_args(body)[1:]:
        if re.match(r"^\s*[^\s=\[\]{}|]+\s*=", a):
            continue  # 生年月日= などの名前つき引数
        vals.append(re.sub(r"[\r\n]", "", a).strip())
    rows, cur = [], []
    for i, v in enumerate(vals):
        if i > 0 and v in ROW_MARK:
            rows.append(cur); cur = []
        cur.append(v)
    if cur:
        rows.append(cur)

    out = []
    for d in rows:
        g = lambda k: d[k] if k < len(d) else ""  # noqa: E731
        etype, stat, name = g(0), clean(g(1)), g(2)
        if etype not in ROW_MARK:
            continue
        local = etype in ("地", "補", "外")
        if local:
            date_raw, dist, party, vote, rate, sidx = g(3), g(4), g(5), g(6), g(7), 8
        else:
            date_raw, dist, party, vote, rate, sidx = "", g(3), g(4), g(5), g(6), 7
        off = 1 if "%" in g(sidx) else 0
        base = 8 if local else 7
        rank, cand = g(base + 1 + off), g(base + 2 + off)
        n = re.fullmatch(r"\d+", name.strip())
        if n and etype in ("衆", "参"):
            num = int(name)
            ename = f"第{num}回衆議院議員総選挙" if etype == "衆" else f"第{num}回参議院議員通常選挙"
            date = dates[etype].get(num)
        else:
            ename = clean(name)
            date = iso_partial(clean(date_raw))
        out.append({
            "type": etype, "result": stat, "name": ename, "date": date,
            "district": blank(clean(dist)), "party": blank(clean(party)),
            "votes": to_int(vote), "uncontested": "無投票" in vote or None,
            "rate": to_rate(rate), "rank": to_int(rank), "candidates": to_int(cand),
        })
    for e in out:
        for k in [k for k, v in e.items() if v is None]:
            del e[k]
    return out


# ───────── Wikidata ─────────

def wikidata(qids):
    out = {}
    qids = [q for q in dict.fromkeys(qids) if q]
    for i in range(0, len(qids), 50):
        j = api(WD_API, {"action": "wbgetentities", "ids": "|".join(qids[i:i + 50]), "props": "claims"})
        for qid, e in (j.get("entities") or {}).items():
            c = e.get("claims", {})

            def first(p):
                ss = sorted(c.get(p, []), key=lambda s: {"preferred": 0, "normal": 1}.get(s.get("rank"), 9))
                for s in ss:
                    if s.get("rank") == "deprecated":
                        continue
                    dv = s.get("mainsnak", {}).get("datavalue")
                    if dv:
                        return dv["value"]
                return None

            b = first("P569")
            birth = None
            if isinstance(b, dict) and b.get("precision", 0) >= 11:
                birth = b["time"].lstrip("+")[:10]
            links = {
                "site": first("P856"),
                "x": f"https://x.com/{first('P2002')}" if first("P2002") else None,
                "instagram": f"https://www.instagram.com/{first('P2003')}/" if first("P2003") else None,
                "youtube": f"https://www.youtube.com/channel/{first('P2397')}" if first("P2397") else None,
                "facebook": f"https://www.facebook.com/{first('P2013')}" if first("P2013") else None,
            }
            out[qid] = {"birth": birth, "links": {k: v for k, v in links.items() if v}}
    return out


# ───────── 組み立て ─────────

def build_profile(p, dates, wd):
    w = preclean(p["w"])  # 注記（ref）とコメントを先に除く（中の | で列がずれるのを防ぐ）
    f = infobox_fields(w)
    birth = birth_of(field(f, "birth"))
    wdx = wd.get(p.get("qid") or "", {})
    links = dict(wdx.get("links", {}))
    if not links.get("site"):
        u = first_url(field(f, "site"))
        if u:
            links["site"] = u
    prof = {
        "wiki": {"title": p["title"], "url": WP_BASE + urllib.parse.quote(p["title"].replace(" ", "_")),
                 "revid": p.get("revid"), "qid": p.get("qid")},
        "birthDate": birth or wdx.get("birth"),
        "birthPlace": " ".join(lines_of(field(f, "place"))) or None,
        "schools": lines_of(field(f, "school")),
        "prevJobs": lines_of(field(f, "prev")),
        "parties": parse_parties(field(f, "party")),
        "elections": parse_elections(w, dates),
        "links": links,
    }
    return {k: v for k, v in prof.items() if v not in (None, [], {})}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--remap", action="store_true", help="自動の対応を探し直す（manualは維持）")
    ap.add_argument("--only", default="", help="議員IDをカンマ区切りで（結果を表示するだけ）")
    a = ap.parse_args()

    members = load_members()
    if a.only:
        ids = set(a.only.split(","))
        members = [m for m in members if m["id"] in ids]
    mapdoc = json.loads(MAP.read_text(encoding="utf-8")) if MAP.exists() else {"members": {}}
    mp = mapdoc.setdefault("members", {})

    cache = resolve(members, mp, a.remap)

    # 対応表にある記事で、まだ本文を取っていないものを取る
    titles = {mp[m["id"]]["title"] for m in members if mp.get(m["id"], {}).get("title")}
    have = {v["title"] for v in cache.values()}
    cache.update(fetch_pages(sorted(titles - have)))
    by_title = {v["title"]: v for v in cache.values()}

    # 手で直した対応の確認（警告のみ）
    for m in members:
        e = mp.get(m["id"], {})
        if e.get("by") == "manual" and e.get("title"):
            p = by_title.get(e["title"])
            if not p:
                print(f"  警告: {m['id']} {nk(m['name'])} の記事「{e['title']}」が見つかりません")
            elif judge(p, m) is None:
                print(f"  警告: {m['id']} {nk(m['name'])} の記事「{e['title']}」は議員の記事として確認できません")
            elif p.get("qid"):
                e["qid"] = p["qid"]

    dates = election_dates()
    qids = [by_title[mp[m["id"]]["title"]].get("qid") for m in members
            if mp.get(m["id"], {}).get("title") in by_title]
    try:
        wd = wikidata(qids)
    except Exception as e:  # noqa: BLE001  SNS等が取れなくても経歴・選挙歴は書き出す
        print(f"  警告: Wikidataを取得できませんでした（公式サイト・SNSは記事の記載のみ）: {e}", file=sys.stderr)
        wd = {}

    profiles = {}
    for m in members:
        e = mp.get(m["id"], {})
        p = by_title.get(e.get("title") or "")
        if p:
            profiles[m["id"]] = build_profile(p, dates, wd)

    # 集計
    n = len(members)
    cnt = lambda f: sum(1 for v in profiles.values() if f(v))  # noqa: E731
    print(f"\n記事あり: {len(profiles)}/{n}名")
    for label, f in [("生年月日", lambda v: v.get("birthDate")), ("出身地", lambda v: v.get("birthPlace")),
                     ("出身校", lambda v: v.get("schools")), ("前職", lambda v: v.get("prevJobs")),
                     ("政党の並び2件以上", lambda v: len(v.get("parties", [])) >= 2),
                     ("選挙歴", lambda v: v.get("elections")), ("公式サイト", lambda v: v.get("links", {}).get("site")),
                     ("X", lambda v: v.get("links", {}).get("x"))]:
        print(f"  {label}: {cnt(f)}名")
    miss = [f"{m['id']} {nk(m['name'])}" for m in members if m["id"] not in profiles]
    chk = [f"{k} {v.get('name')} → {v.get('title')}" for k, v in mp.items() if v.get("check")]
    print(f"記事なし（{len(miss)}名）: " + "、".join(miss))
    print(f"要確認（{len(chk)}名・選挙区が記事中に見当たらない）:")
    for c in chk:
        print("  " + c)

    if a.only:
        print(json.dumps(profiles, ensure_ascii=False, indent=1))
        return

    if len(profiles) < n * 0.8:
        sys.exit(f"NG: 記事が見つかった議員が少なすぎます（{len(profiles)}/{n}）。書き込みません")

    ids = {m["id"] for m in members}
    mapdoc = {
        "_note": ("議員ID→Wikipedia記事名の対応表。by=manual の行は手で直したもので、自動処理は上書きしない。"
                  "記事が無いと確認できた議員は title を null・by を manual に。check=true は要目視確認"),
        "members": {k: v for k, v in sorted(mp.items()) if k in ids or v.get("by") == "manual"},
    }
    MAP.write_text(json.dumps(mapdoc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    doc = {
        "meta": {
            "fetchedAt": datetime.datetime.now(JST).isoformat(timespec="seconds"),
            "memberCount": n, "profileCount": len(profiles),
            "sources": [
                {"name": "Wikipedia日本語版", "license": "CC BY-SA 4.0",
                 "use": "生年月日・出生地・出身校・前職・所属政党・選挙歴の事実のみを抽出"},
                {"name": "Wikidata", "license": "CC0", "use": "公式サイト・SNSアカウント"},
            ],
        },
        "members": profiles,
    }
    OUT.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"\n書き出し: {OUT.relative_to(ROOT)}（{OUT.stat().st_size // 1024}KB）")


if __name__ == "__main__":
    main()
