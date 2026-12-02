#!/usr/bin/env python3
"""
stage12_leads.py — 議員の名前が「どこに出たか」を毎日ためておく（話題の理由を探す手がかり）

閲覧数の山が出てから探すのでは見つけにくいので、先に網を張っておく。
集めたものはサイトには載せない。Claude の定期タスク（pipeline/wadai.py targets 経由）が
山のあった議員について手がかりを開き、確かめたうえで自分の言葉で要約する。

集める先
  kaiken  : 各省の大臣会見の記録（go.jp。政府標準利用規約・公共データ利用規約で商用も可、出典を記載）
            一覧ページから直近の会見を開き、本文に出てくる議員名を拾う。会見した大臣も記録する
  youtube : テレビ局などの報道チャンネルの新着動画（YouTube Data API v3。環境変数 YOUTUBE_API_KEY）
            規約上、取得したデータは30日を超えて保存できない／独自の指標を作って表示できない。
            → 名前が出た動画だけを手がかりとして残し、30日で消す。件数などをサイトに出さない
  rss     : 報道機関のRSS（配信条件を確認できたものだけ。pipeline/leads_sources.json の rss）

保存先: リポジトリの leads ブランチ（履歴を持たない1コミットを毎回作り直す）。30日より古いものは消す。
  {"meta": {"updatedAt", "note"},
   "items": [{"type": "kaiken"|"youtube"|"rss", "id": 議員ID, "date": "YYYY-MM-DD", "source": 媒体・省庁名,
              "title": 題, "text": 名前の前後の抜粋, "url": URL, "found": 取得日時}],
   "kaiken": [{"ministry", "date", "title", "url", "ministers": [議員ID]}]}

使い方
  python pipeline/stage12_leads.py --in old.json --out new.json        # 収集
  python pipeline/stage12_leads.py --probe                             # 取得先の確認（一覧ページ・チャンネル・RSSの条件）
"""
import argparse
import datetime
import glob
import json
import os
import pathlib
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.robotparser

import requests
from bs4 import BeautifulSoup

sys.stdout.reconfigure(line_buffering=True)
ROOT = pathlib.Path(__file__).resolve().parents[1]
MASTER = ROOT / "src" / "data" / "members_master.json"
WEBTV = ROOT / "src" / "data" / "webtv"
SOURCES = ROOT / "pipeline" / "leads_sources.json"
JST = datetime.timezone(datetime.timedelta(hours=9))
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; Diet member data)"
KEEP_DAYS = 30          # YouTube の規約（保存は30日まで）に合わせて全体を30日にする
KAIKEN_DAYS = 10        # 会見一覧から開く範囲
KAIKEN_MAX = 6          # 1省あたりに開く会見の数
YT = "https://www.googleapis.com/youtube/v3"

s = requests.Session()
s.headers.update({"User-Agent": UA})
_robots = {}


def now_jst():
    return datetime.datetime.now(JST)


def nfkc(t):
    return unicodedata.normalize("NFKC", t or "")


def allowed_by_robots(url):
    u = urllib.parse.urlparse(url)
    base = f"{u.scheme}://{u.netloc}"
    if base not in _robots:
        rp = urllib.robotparser.RobotFileParser()
        try:
            r = s.get(base + "/robots.txt", timeout=20)
            rp.parse(r.text.splitlines() if r.status_code == 200 else [])
        except Exception:  # noqa: BLE001
            rp.parse([])
        _robots[base] = rp
    return _robots[base].can_fetch(UA, url)


def get(url, **kw):
    for i in range(3):
        try:
            r = s.get(url, timeout=30, **kw)
            time.sleep(1)
            if r.status_code < 500:
                return r
            print(f"    {r.status_code} {url}")
        except Exception as e:  # noqa: BLE001
            print(f"    取得失敗 {url}: {e}")
        time.sleep(3 * (i + 1))
    return None


def soup_of(r):
    return BeautifulSoup(r.content, "html.parser")


# ---------------- 議員名の照合 ----------------

ABBR = {
    "内閣総理大臣": ["首相"], "内閣官房長官": ["官房長官"], "総務大臣": ["総務相"], "法務大臣": ["法相"],
    "外務大臣": ["外相"], "財務大臣": ["財務相"], "文部科学大臣": ["文科相"], "厚生労働大臣": ["厚労相"],
    "農林水産大臣": ["農相", "農水相"], "経済産業大臣": ["経産相"], "国土交通大臣": ["国交相"], "環境大臣": ["環境相"],
    "防衛大臣": ["防衛相"], "デジタル大臣": ["デジタル相"], "復興大臣": ["復興相"],
    "国家公安委員会委員長": ["国家公安委員長"],
}


_RAW_POSTS = {}


def latest_posts():
    """衆議院インターネット審議中継の答弁者の肩書き（自前のデータ）から、議員ごとの最新の役職を出す"""
    posts = _RAW_POSTS
    for f in sorted(glob.glob(str(WEBTV / "20*.json"))):
        for m in json.loads(pathlib.Path(f).read_text(encoding="utf-8")).get("meetings", []):
            for a in m.get("answerers") or []:
                d = m.get("date") or ""
                if a.get("id") and a.get("label") and d >= posts.get(a["id"], ("",))[0]:
                    posts[a["id"]] = (d, nfkc(a["label"]))
    out, single = {}, {}
    for k, (d, label) in posts.items():
        # 「国土交通大臣 水循環政策担当 …」「財務大臣、内閣府特命担当大臣(金融)…」→ 最初の大臣・長官の肩書き
        for tok in re.split(r"[\s、,兼]+", label):
            if re.search(r"(大臣|長官|委員長|政務官)$", tok) and "特命担当" not in tok and tok != "国務大臣":
                out[k] = tok
                # 大臣・長官は1人だけ。最も新しく答弁した人を残す（交代した前任者を外す）
                if not re.search(r"副|政務官", tok) and d >= single.get(tok, ("",))[0]:
                    single[tok] = (d, k)
                break
    return {k: tok for k, tok in out.items() if re.search(r"副|政務官", tok) or single.get(tok, ("", k))[1] == k}


def name_patterns():
    """[(議員ID, 表示名, [照合する文字列…])]。フルネーム（空白なし・あり）と、大臣は「姓＋〇〇相」「姓＋〇〇大臣」"""
    ms = json.loads(MASTER.read_text(encoding="utf-8"))["members"]
    posts = latest_posts()
    out = []
    for m in ms:
        parts = nfkc(m["name"]).replace("　", " ").split()
        joined = "".join(parts)
        pats = []
        if len(joined) >= 3:
            pats.append(joined)
            if len(parts) > 1:
                pats.append(" ".join(parts))
        post = posts.get(m["id"], "")
        if parts and post:
            sei = parts[0]
            pats.append(sei + post)
            for ab in ABBR.get(post, []):
                pats.append(sei + ab)
        if pats:
            out.append((m["id"], " ".join(parts), pats, post))
    return out


def find_names(text, pats, limit=4):
    """本文に出てくる議員 → [(議員ID, 抜粋)]"""
    t = nfkc(text)
    hits = []
    for mid, name, ps, _ in pats:
        for p in ps:
            i = t.find(p)
            if i >= 0:
                hits.append((mid, re.sub(r"\s+", " ", t[max(0, i - 60): i + len(p) + 80]).strip()))
                break
        if len(hits) >= 40:
            break
    return hits


# ---------------- 日付 ----------------

def date_in(text, today):
    t = nfkc(text)
    m = re.search(r"令和(\d+)年(\d+)月(\d+)日", t)
    if m:
        return safe_date(2018 + int(m.group(1)), int(m.group(2)), int(m.group(3)))
    m = re.search(r"(20\d\d)\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})", t)
    if m:
        return safe_date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    m = re.search(r"R(\d+)\.(\d+)\.(\d+)", t)
    if m:
        return safe_date(2018 + int(m.group(1)), int(m.group(2)), int(m.group(3)))
    m = re.search(r"(\d{1,2})月(\d{1,2})日", t)
    if m:
        d = safe_date(today.year, int(m.group(1)), int(m.group(2)))
        if d and d > today:
            d = safe_date(today.year - 1, int(m.group(1)), int(m.group(2)))
        return d
    return None


def url_date(url, today):
    """URLのファイル名の YYMMDD（例: daijin261127.html → 2026-11-27）。今日から60日以内のものだけ"""
    name = urllib.parse.urlparse(url).path.rsplit("/", 1)[-1]
    m = re.search(r"(?<!\d)(2\d)(0[1-9]|1[0-2])([0-3]\d)(?!\d)", name)
    if not m:
        return None
    d = safe_date(2000 + int(m.group(1)), int(m.group(2)), int(m.group(3)))
    return d if d and 0 <= (today - d).days <= 60 else None


def safe_date(y, mo, d):
    try:
        return datetime.date(y, mo, d)
    except ValueError:
        return None


# ---------------- 大臣会見 ----------------

def kaiken_links(src, today, verbose=False):
    """一覧ページから、直近の会見記録へのリンク [(日付, 題, URL)]"""
    r = get(src["index"])
    if not r or r.status_code != 200:
        print(f"  {src['ministry']}: 一覧を取得できない（{r.status_code if r else '接続失敗'}） {src['index']}")
        return []
    sp = soup_of(r)
    host = urllib.parse.urlparse(r.url).netloc
    folder = urllib.parse.urlparse(r.url).path.rsplit("/", 1)[0] + "/"
    seen, out, dated = set(), [], 0
    for a in sp.find_all("a", href=True):
        url = urllib.parse.urljoin(r.url, a["href"]).split("#")[0]
        if urllib.parse.urlparse(url).netloc != host or url in seen or url == r.url:
            continue
        if not re.search(r"\.html?$|/$|\.php|/[^./]+$", urllib.parse.urlparse(url).path):
            continue
        label = nfkc(a.get_text(" ", strip=True))
        ctx = label
        par = a.find_parent(["li", "tr", "dd", "p", "dl"])
        if par:
            ctx = nfkc(par.get_text(" ", strip=True))[:200]
        d = date_in(label, today) or date_in(ctx, today)
        if not d and par is not None:
            prev = par.find_previous_sibling()      # <dt>日付</dt><dd><a>…</a></dd> の形
            if prev is not None:
                d = date_in(prev.get_text(" ", strip=True)[:60], today)
        if not d:
            d = url_date(url, today)                # daijin261127.html のように URL に日付がある形
        if not d:
            continue
        dated += 1
        if verbose and dated <= 3:
            print(f"     （日付つきリンクの例）{d} {label[:40]} {url}")
        under = urllib.parse.urlparse(url).path.startswith(folder) and folder != "/"
        if not (under or re.search(src.get("match", "会見|記者"), ctx + " " + url)):
            continue
        if (today - d).days > KAIKEN_DAYS or d > today:
            continue
        seen.add(url)
        out.append((d, label[:80] or ctx[:80], url))
    out.sort(reverse=True)
    if verbose:
        print(f"  {src['ministry']}: {len(out)}件（リンク {len(sp.find_all('a'))}・日付つき {dated}） {r.url}")
        for d, t, u in out[:4]:
            print(f"     {d} {t[:40]} {u}")
    return out[:KAIKEN_MAX]


def holder(keys):
    """肩書きに keys のどれかを含む議員のうち、最も新しく答弁した人（例: こども家庭庁 → 「こども政策」担当の大臣）"""
    if not _RAW_POSTS:
        latest_posts()
    best = None
    for mid, (d, label) in _RAW_POSTS.items():
        if any(k in label and not re.search(k + r"(副|政務官)", label) for k in keys) and (best is None or d > best[0]):
            best = (d, mid)
    return [best[1]] if best else []


def collect_kaiken(sources, pats, today, known_urls, verbose=False):
    items, entries = [], []
    for src in sources:
        if not allowed_by_robots(src["index"]):
            print(f"  {src['ministry']}: robots.txt で不可。スキップ")
            continue
        ministers = holder(src.get("posts", []))
        for d, title, url in kaiken_links(src, today, verbose):
            entries.append({"ministry": src["ministry"], "date": d.isoformat(), "title": title, "url": url, "ministers": ministers})
            if url in known_urls:
                continue
            r = get(url)
            if not r or r.status_code != 200:
                continue
            sp = soup_of(r)
            for t in sp(["script", "style", "nav", "header", "footer"]):
                t.decompose()
            text = sp.get_text(" ", strip=True)
            for mid, snip in find_names(text, pats):
                if mid in ministers:
                    continue          # 会見した本人は ministers に入れてある
                items.append({"type": "kaiken", "id": mid, "date": d.isoformat(), "source": src["ministry"] + "の大臣会見",
                              "title": title, "text": snip[:200], "url": url})
    return items, entries


# ---------------- YouTube ----------------

def yt(path, key, **params):
    params["key"] = key
    r = s.get(f"{YT}/{path}", params=params, timeout=30)
    if r.status_code != 200:
        raise RuntimeError(f"YouTube API {path} {r.status_code}: {r.text[:200]}")
    return r.json()


def collect_youtube(channels, pats, key, since, verbose=False, pages=3):
    items, used = [], 0
    for ch in channels:
        try:
            if ch.get("id"):
                uploads, title = "UU" + ch["id"][2:], ch.get("name", "")
            else:
                j = yt("channels", key, part="contentDetails,snippet", forHandle=ch["handle"])
                used += 1
                if not j.get("items"):
                    print(f"  {ch.get('handle')}: チャンネルが見つからない")
                    continue
                it = j["items"][0]
                uploads = it["contentDetails"]["relatedPlaylists"]["uploads"]
                title = ch.get("name") or it["snippet"]["title"]
                if verbose:
                    print(f"  {ch['handle']} → {it['id']} {it['snippet']['title']}")
            token, n = None, 0
            for _ in range(ch.get("pages", pages)):
                p = {"part": "snippet", "playlistId": uploads, "maxResults": 50}
                if token:
                    p["pageToken"] = token
                j = yt("playlistItems", key, **p)
                used += 1
                old = False
                for v in j.get("items", []):
                    sn = v["snippet"]
                    pub = datetime.datetime.fromisoformat(sn["publishedAt"].replace("Z", "+00:00")).astimezone(JST)
                    if pub < since:
                        old = True
                        continue
                    n += 1
                    desc = re.sub(r"#\S+", " ", sn.get("description") or "")[:600]
                    text = (sn.get("title") or "") + "\n" + desc
                    for mid, snip in find_names(text, pats):
                        vid = sn["resourceId"]["videoId"]
                        items.append({"type": "youtube", "id": mid, "date": pub.date().isoformat(), "source": title,
                                      "title": sn.get("title", "")[:120], "text": snip[:200],
                                      "url": f"https://www.youtube.com/watch?v={vid}"})
                token = j.get("nextPageToken")
                if old or not token:
                    break
            if verbose:
                print(f"    {title}: 新着 {n}本")
        except Exception as e:  # noqa: BLE001
            print(f"  {ch.get('handle') or ch.get('name')}: 失敗 {e}")
    return items, used


def recent_spikes(days):
    """scripts/attention.mjs --recent N の山（議員ID → 山の一覧）"""
    import subprocess
    r = subprocess.run(["node", "scripts/attention.mjs", "--recent", str(days)], cwd=ROOT, capture_output=True, text=True, check=True)
    return json.loads(r.stdout).get("members", {})


def search_youtube_spikes(pats, key, days=3, limit=15, per=10, verbose=False):
    """閲覧数の山があった議員の名前で、山の期間（前2日〜後1日）に投稿された動画を YouTube 全体から探す（再生の多い順）。
    報道機関に限らず、国会質疑の切り抜きや討論番組の動画など「何が見られていたか」をつかむための手がかり。
    規約：件数や再生数から独自の指標を作ってサイトに出すことはしない。題などは30日で消す（leads と同じ扱い）。
    費用：1名あたり search 100単位＋videos 1単位"""
    names = {mid: (name, ps) for mid, name, ps, _ in pats}
    sp = recent_spikes(days)
    rows = sorted(((max(x["views"] for x in xs), mid, max(xs, key=lambda e: e["views"])) for mid, xs in sp.items() if mid in names), reverse=True)
    items, used = [], 0
    for views, mid, x in rows[:limit]:
        name, ps = names[mid]
        joined = name.replace(" ", "")
        lo = datetime.datetime.fromisoformat(x["from"]).replace(tzinfo=JST) - datetime.timedelta(days=2)
        hi = datetime.datetime.fromisoformat(x["until"]).replace(tzinfo=JST) + datetime.timedelta(days=2)
        try:
            j = yt("search", key, part="snippet", type="video", q=joined, order="viewCount", maxResults=25,
                   regionCode="JP", relevanceLanguage="ja",
                   publishedAfter=lo.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                   publishedBefore=hi.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
            used += 100
            ids = [it["id"]["videoId"] for it in j.get("items", []) if it.get("id", {}).get("videoId")]
            if not ids:
                continue
            v = yt("videos", key, part="snippet,statistics", id=",".join(ids))
            used += 1
        except Exception as e:  # noqa: BLE001
            print(f"  {name}: 失敗 {e}")
            continue
        hits = []
        for it in v.get("items", []):
            sn = it["snippet"]
            text = (sn.get("title") or "") + "\n" + re.sub(r"#\S+", " ", sn.get("description") or "")[:600]
            if not any(p in nfkc(text) for p in ps):      # 名前が題・説明に無い動画は除く（検索の当て推量を避ける）
                continue
            pub = datetime.datetime.fromisoformat(sn["publishedAt"].replace("Z", "+00:00")).astimezone(JST)
            hits.append((int(it.get("statistics", {}).get("viewCount", 0)), pub, sn, it["id"]))
        hits.sort(key=lambda h: h[0], reverse=True)
        if verbose:
            print(f"\n■ {name}（{mid}） 山 {x['from']}〜{x['until']} ピーク {x['peak']} 閲覧 {views:,}回（{x['ratio']}倍）  検索 {len(ids)}本 → 名前あり {len(hits)}本")
            for n, pub, sn, vid in hits[:per]:
                print(f"   {pub:%m/%d} 再生{n:>9,} {sn.get('channelTitle', '')[:18]:18} {sn.get('title', '')[:70]}")
        for n, pub, sn, vid in hits[:per]:
            snip = next((s for i, s in find_names(sn.get("title", "") + "\n" + re.sub(r"#\S+", " ", sn.get("description") or "")[:600], [(mid, name, ps, "")])), "")
            items.append({"type": "ytsearch", "id": mid, "date": pub.date().isoformat(), "source": "YouTube（" + sn.get("channelTitle", "")[:30] + "）",
                          "title": sn.get("title", "")[:120], "text": snip[:200], "url": f"https://www.youtube.com/watch?v={vid}",
                          "views": n})
    return items, used


# ---------------- RSS（配信条件を確認できたものだけ） ----------------

def collect_rss(feeds, pats, since):
    items = []
    for f in feeds:
        if not allowed_by_robots(f["url"]):
            print(f"  {f['name']}: robots.txt で不可。スキップ")
            continue
        r = get(f["url"])
        if not r or r.status_code != 200:
            print(f"  {f['name']}: 取得できない")
            continue
        sp = BeautifulSoup(r.content, "xml")
        for it in sp.find_all(["item", "entry"]):
            title = nfkc(it.title.get_text(strip=True) if it.title else "")
            link = it.link.get("href") if it.link and it.link.get("href") else (it.link.get_text(strip=True) if it.link else "")
            dt = None
            for tag in ("pubDate", "dc:date", "date", "updated", "published"):
                el = it.find(tag)
                if el and el.get_text(strip=True):
                    dt = parse_dt(el.get_text(strip=True))
                    if dt:
                        break
            if dt and dt < since:
                continue
            for mid, snip in find_names(title, pats):
                items.append({"type": "rss", "id": mid, "date": (dt or now_jst()).date().isoformat(), "source": f["name"],
                              "title": title[:120], "text": "", "url": link})
    return items


def parse_dt(t):
    from email.utils import parsedate_to_datetime
    try:
        return parsedate_to_datetime(t).astimezone(JST)
    except Exception:  # noqa: BLE001
        pass
    try:
        return datetime.datetime.fromisoformat(t.replace("Z", "+00:00")).astimezone(JST)
    except Exception:  # noqa: BLE001
        return None


# ---------------- 確認用 ----------------

TERMS_RE = re.compile(r"個人|営利|商用|商業|禁止|許可|許諾|申請|再配布|転載|利用規約|ご利用|利用条件|著作")


def probe(src, key):
    today = now_jst().date()
    print("== 大臣会見の一覧ページ ==")
    for k in src["kaiken"]:
        if not allowed_by_robots(k["index"]):
            print(f"  {k['ministry']}: robots.txt で不可")
            continue
        kaiken_links(k, today, verbose=True)
    print("\n== YouTube ==")
    if key:
        for ch in src["youtube"] + src.get("youtube_probe", []):
            label = ch.get("handle") or ch.get("id")
            try:
                q = {"id": ch["id"]} if ch.get("id") else {"forHandle": ch["handle"]}
                j = yt("channels", key, part="snippet,statistics", **q)
                if j.get("items"):
                    it = j["items"][0]
                    print(f"  OK {label:26} {it['id']} {it['snippet']['title']} 登録者{it['statistics'].get('subscriberCount')}")
                else:
                    print(f"  NG {label}")
            except Exception as e:  # noqa: BLE001
                print(f"  ERR {label} {e}")
        for q in src.get("youtube_search", []):
            try:
                j = yt("search", key, part="snippet", type="channel", q=q, maxResults=3, regionCode="JP")
                for it in j.get("items", []):
                    sn = it["snippet"]
                    print(f"  検索「{q}」→ {sn['channelId']} {sn['channelTitle']} {sn.get('customUrl', '')}")
            except Exception as e:  # noqa: BLE001
                print(f"  ERR search {q} {e}")
    else:
        print("  YOUTUBE_API_KEY が無いので省略")
    print("\n== 報道機関のRSSと配信条件 ==")
    for o in src.get("rss_probe", []):
        print(f"\n--- {o['name']} ---")
        pages = list(o.get("terms", []))
        hr = get(o["home"]) if o.get("home") else None
        if hr is not None:
            print(f"  トップ {hr.status_code} {hr.url}  robots:{'可' if allowed_by_robots(hr.url) else '不可'}")
            if hr.status_code == 200:
                sp = soup_of(hr)
                for l in sp.find_all("link", rel=True, href=True):
                    if "alternate" in l.get("rel") and re.search(r"rss|atom|xml", l.get("type", "")):
                        print(f"  feed: {urllib.parse.urljoin(hr.url, l['href'])}")
                for a in sp.find_all("a", href=True):
                    tx = a.get_text(" ", strip=True)
                    if re.fullmatch(r"(?i)rss.*|.*RSS.*", tx) and len(tx) < 30:
                        u = urllib.parse.urljoin(hr.url, a["href"])
                        print(f"  RSSリンク: {tx} {u}")
                        if u not in pages:
                            pages.append(u)
        for u in o.get("feeds", []):
            r = get(u)
            n = len(re.findall(r"<item[ >]|<entry[ >]", r.text)) if r is not None and r.status_code == 200 else 0
            print(f"  feed {r.status_code if r is not None else '-'} 件数{n} robots:{'可' if allowed_by_robots(u) else '不可'} {u}")
        for u in pages[:4]:
            r = get(u)
            if r is None or r.status_code != 200:
                print(f"  条件ページ {r.status_code if r is not None else '-'} {u}")
                continue
            sp = soup_of(r)
            for t in sp(["script", "style"]):
                t.decompose()
            lines = [ln.strip() for ln in nfkc(sp.get_text("\n")).splitlines() if ln.strip()]
            hits = [ln for ln in lines if TERMS_RE.search(ln) and 6 < len(ln) < 300]
            print(f"  条件ページ {u}（該当{len(hits)}行）")
            for ln in hits[:14]:
                print(f"     | {ln}")


# ---------------- 朝のお知らせ（GitHub Issue の本文） ----------------

EV = {"report": "報道", "vote": "採決", "kokkai": "国会"}


def issue_body(leads):
    """直近2日にかかる閲覧数の山と、その手がかり。山が無ければ空文字。
    YouTube の動画は題やURLを残さない（規約：保存は30日まで）。本数だけ書く"""
    import subprocess
    try:
        r = subprocess.run(["node", "scripts/attention.mjs", "--recent", "2"], cwd=ROOT, capture_output=True, text=True, check=True)
        att = json.loads(r.stdout)
    except Exception as e:  # noqa: BLE001
        print(f"山の取得に失敗: {e}", file=sys.stderr)
        return ""
    ms = {m["id"]: m for m in json.loads(MASTER.read_text(encoding="utf-8"))["members"]}
    hints = {}
    hp = ROOT / "src" / "data" / "wiki_hints.json"
    if hp.exists():
        hints = json.loads(hp.read_text(encoding="utf-8")).get("members", {})
    xc = {}
    xp = ROOT / "src" / "data" / "x_counts.json"
    if xp.exists():
        xc = json.loads(xp.read_text(encoding="utf-8")).get("members", {})
    rows = []
    for mid, xs in att["members"].items():
        x = max(xs, key=lambda e: e["views"])
        rows.append((x["views"], mid, x))
    if not rows:
        return ""
    rows.sort(reverse=True)
    peaks = {}
    for _, mid, x in rows:
        peaks.setdefault(x["peak"], []).append(mid)
    name = lambda i: nfkc(ms[i]["name"]).replace("　", " ") if i in ms else i  # noqa: E731
    md = lambda d: f"{int(d[5:7])}/{int(d[8:10])}"  # noqa: E731
    out = [f"閲覧数のデータは {md(att['until'])} まで。直近2日にかかる山 {len(rows)}名（多い順）。サイトには載せない手がかりです。", ""]
    for views, mid, x in rows[:15]:
        m = ms.get(mid, {})
        lo = (datetime.date.fromisoformat(x["from"]) - datetime.timedelta(days=3)).isoformat()
        hi = (datetime.date.fromisoformat(x["until"]) + datetime.timedelta(days=1)).isoformat()
        out.append(f"### [{name(mid)}](https://pl.giin-watch.com/giin/{mid}/)（{m.get('group') or ''}）")
        span = md(x["from"]) if x["from"] == x["until"] else f"{md(x['from'])}〜{md(x['until'])}、ピーク {md(x['peak'])}"
        out.append(f"- 山：{span} {views:,}回（ふだんの{x['ratio']}倍）")
        for e in x.get("events", [])[:4]:
            out.append(f"- {EV.get(e.get('type'), '出来事')}（{md(e['date'])}）：{e['text'][:80]}")
        same = [name(i) for i in peaks.get(x["peak"], []) if i != mid]
        if same:
            out.append(f"- 同じ日に山：{'、'.join(same[:8])}")
        its = [i for i in leads.get("items", []) if i["id"] == mid and lo <= i["date"] <= hi]
        for i in [i for i in its if i["type"] not in ("youtube", "ytsearch")][:4]:
            out.append(f"- {i['source']}（{md(i['date'])}）：[{i['title'][:40]}]({i['url']})")
        for e in [e for e in leads.get("kaiken", []) if mid in e.get("ministers", []) and lo <= e["date"] <= hi][:3]:
            out.append(f"- 本人の会見（{md(e['date'])}）：[{e['ministry']}]({e['url']})")
        nyt = sum(1 for i in its if i["type"] == "youtube")
        if nyt:
            out.append(f"- 報道チャンネルの動画：{nyt}本（題は leads ブランチ）")
        nys = sum(1 for i in its if i["type"] == "ytsearch")
        if nys:
            out.append(f"- YouTube 全体の検索で名前の出た動画：{nys}本（題は leads ブランチ）")
        h = hints.get(mid) or {}
        if h.get("edits"):
            refs = " ".join(h.get("refs", [])[:3])
            out.append(f"- Wikipediaの編集：{h['edits']}件 {refs}".rstrip())
        if (xc.get(mid) or {}).get("total7") is not None:
            out.append(f"- Xの投稿数（7日間）：{xc[mid]['total7']:,}件")
        out.append("")
    return "\n".join(out)


# ---------------- 本体 ----------------

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp")
    ap.add_argument("--out")
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--issue", help="leads.json を読み、朝のお知らせの本文（Markdown）を出力する")
    ap.add_argument("--yt-search", type=int, metavar="DAYS", help="直近DAYS日にかかる山の議員を YouTube 全体で検索して表示する（確認用・保存しない）")
    ap.add_argument("--with-search", action="store_true", help="収集時に、直近3日にかかる山の議員を YouTube 全体でも検索する（1名約100単位）")
    ap.add_argument("--hours", type=int, default=36, help="YouTube・RSSで見る新着の範囲（時間）")
    ap.add_argument("--pages", type=int, default=3, help="YouTube の1チャンネルあたりに読む新着一覧のページ数（1ページ50本・1単位）")
    a = ap.parse_args()
    src = json.loads(SOURCES.read_text(encoding="utf-8"))
    key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    if a.probe:
        probe(src, key)
        return
    if a.yt_search:
        search_youtube_spikes(name_patterns(), key, days=a.yt_search, limit=20, verbose=True)
        return
    if a.issue:
        p = pathlib.Path(a.issue)
        print(issue_body(json.loads(p.read_text(encoding="utf-8")) if p.exists() and p.stat().st_size else {}))
        return

    now = now_jst()
    today = now.date()
    old = {"items": [], "kaiken": []}
    if a.inp and pathlib.Path(a.inp).exists() and pathlib.Path(a.inp).stat().st_size:
        old = json.loads(pathlib.Path(a.inp).read_text(encoding="utf-8"))
    pats = name_patterns()
    print(f"照合する議員: {len(pats)}名（大臣など役職つき {sum(1 for p in pats if p[3])}名）")
    since = now - datetime.timedelta(hours=a.hours)
    found = now.isoformat(timespec="seconds")

    known = {e["url"] for e in old.get("kaiken", [])}
    print("大臣会見:")
    k_items, k_entries = collect_kaiken(src["kaiken"], pats, today, known)
    print(f"  会見 {len(k_entries)}件（新規に開いた分から名前 {len(k_items)}件）")
    y_items, used = [], 0
    if key:
        print("YouTube:")
        y_items, used = collect_youtube(src["youtube"], pats, key, since, pages=a.pages)
        print(f"  名前の出た動画 {len(y_items)}件（API {used}単位）")
    else:
        print("YouTube: YOUTUBE_API_KEY が無いのでスキップ")
    if key and a.with_search:
        s_items, s_used = search_youtube_spikes(pats, key)
        y_items += s_items
        used += s_used
        print(f"  山の議員の YouTube 検索：{len(s_items)}件（API {s_used}単位）")
    r_items = collect_rss(src.get("rss", []), pats, since) if src.get("rss") else []
    if src.get("rss"):
        print(f"RSS: 名前の出た見出し {len(r_items)}件")

    # まとめる（同じ種類・議員・URLは1件）。30日より古いものは消す
    limit = (now - datetime.timedelta(days=KEEP_DAYS)).isoformat()
    seen, items = set(), []
    for x in [dict(i, found=found) for i in k_items + y_items + r_items] + old.get("items", []):
        k = (x["type"], x["id"], x["url"])
        if k in seen or x.get("found", found) < limit:
            continue
        seen.add(k)
        items.append(x)
    items.sort(key=lambda x: (x["date"], x["found"]), reverse=True)
    ent = {e["url"]: e for e in old.get("kaiken", [])}
    for e in k_entries:
        ent[e["url"]] = e
    cutoff = (today - datetime.timedelta(days=KEEP_DAYS)).isoformat()
    kaiken = sorted((e for e in ent.values() if e["date"] >= cutoff), key=lambda e: e["date"], reverse=True)
    out = {"meta": {"updatedAt": found, "youtubeUnits": used,
                    "note": "話題の理由を探す手がかり。サイトには載せない。YouTube の規約に合わせて30日で消す"},
           "items": items, "kaiken": kaiken}
    pathlib.Path(a.out).write_text(json.dumps(out, ensure_ascii=False, indent=0), encoding="utf-8")
    print(f"書き出し: {a.out}（手がかり {len(items)}件・会見 {len(kaiken)}件）")


if __name__ == "__main__":
    main()
