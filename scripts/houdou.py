#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
「年内に」と答えた約束がどうなったかを確かめるため、省庁の報道発表の一覧（2026年10〜12月）と閣議の案件の見出しとリンクを集める。
見出しとリンクだけを out/houdou.json に置く。1ページずつ間隔をあけて読む。
"""
import json, os, re, sys, time
from html import unescape
from urllib.parse import urljoin
import requests

S = requests.Session()
S.headers.update({"User-Agent": "Mozilla/5.0 (compatible; giin-watch/1.0; +https://pl.giin-watch.com)", "Accept-Language": "ja"})
START = {
    "官邸・閣議": ["https://www.kantei.go.jp/jp/kakugi/index.html", "https://www.kantei.go.jp/jp/kakugi/2026/index.html"],
    "厚労省": [f"https://www.mhlw.go.jp/stf/houdou/houdou_list_2026{m}.html" for m in ("10", "11", "12")],
    "経産省": ["https://www.meti.go.jp/press/index.html", "https://www.meti.go.jp/press/archive_202612.html", "https://www.meti.go.jp/press/archive_202611.html"],
    "総務省": ["https://www.soumu.go.jp/menu_news/s-news/2612m.html", "https://www.soumu.go.jp/menu_news/s-news/2611m.html"],
    "防衛省": ["https://www.mod.go.jp/j/press/news/index.html", "https://www.mod.go.jp/j/press/news/2026/index.html"],
    "農水省": ["https://www.maff.go.jp/j/press/index.html", "https://www.maff.go.jp/j/press/arc/2612.html"],
    "環境省": ["https://www.env.go.jp/press/index.html", "https://www.env.go.jp/press/"],
    "国交省": ["https://www.mlit.go.jp/report/press/index.html", "https://www.mlit.go.jp/report/press/houdou202612.html"],
    "こども家庭庁": ["https://www.cfa.go.jp/press", "https://www.cfa.go.jp/press/"],
    "デジタル庁": ["https://www.digital.go.jp/news", "https://www.digital.go.jp/press"],
    "内閣府": ["https://www.cao.go.jp/houdou/houdou.html", "https://www.cao.go.jp/whatsnew/whatsnew.html"],
    "内閣官房": ["https://www.cas.go.jp/", "https://www.cas.go.jp/jp/houdou/index.html", "https://www.cas.go.jp/jp/whatsnew/index.html"],
    "防災": ["https://www.bousai.go.jp/", "https://www.bousai.go.jp/kohou/oshirase/index.html"],
    "特許庁": ["https://www.jpo.go.jp/news/ugoki/index.html", "https://www.jpo.go.jp/"],
    "外務省": ["https://www.mofa.go.jp/mofaj/press/release/index.html"],
    "人口戦略": ["https://www.cas.go.jp/jp/seisaku/jinkou_senryaku/index.html", "https://www.cas.go.jp/jp/seisaku/jinkosenryaku/index.html"],
}


def page(u):
    for i in range(3):
        try:
            r = S.get(u, timeout=40)
            r.encoding = r.apparent_encoding if (r.encoding or "").lower() in ("", "iso-8859-1") else r.encoding
            return r.status_code, r.url, r.text
        except Exception as e:  # noqa: BLE001
            print("通信エラー", u, repr(e)[:120], file=sys.stderr, flush=True)
            time.sleep(4 * (i + 1))
    return 0, u, ""


def links(base, html):
    out, seen = [], set()
    for m in re.finditer(r'<a\b[^>]*href="([^"#]+)"[^>]*>(.*?)</a>', html, re.S | re.I):
        t = re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", m[2]))).strip()
        h = urljoin(base, unescape(m[1]))
        if len(t) < 5 or (t, h) in seen:
            continue
        seen.add((t, h))
        before = re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", html[max(0, m.start() - 260):m.start()])))[-60:]
        out.append([t[:220], h, before])
    return out


def main():
    os.makedirs("out", exist_ok=True)
    out = {}
    for name, us in START.items():
        for u in us:
            c, fin, h = page(u)
            L = links(fin, h) if c == 200 else []
            out[u] = {"name": name, "status": c, "final": fin, "links": L}
            print(name, c, len(L), fin, flush=True)
            time.sleep(1.5)
    # 閣議：12月の各回の案件
    for u, d in list(out.items()):
        if d["name"] != "官邸・閣議":
            continue
        for t, h, _ in d["links"]:
            if re.search(r"/kakugi/2026/kakugi-2026(11|12)\d{4}\.html", h) and h not in out:
                c, fin, x = page(h)
                body = re.sub(r"\n\s*\n+", "\n", unescape(re.sub(r"<[^>]+>", "\n", re.sub(r"<(script|style)\b.*?</\1>", " ", x, flags=re.S))))
                i = body.find("一般案件")
                out[h] = {"name": "閣議", "status": c, "final": fin, "text": body[max(0, i - 400):i + 4500]}
                print("閣議", c, h, flush=True)
                time.sleep(1.5)
    json.dump(out, open("out/houdou.json", "w"), ensure_ascii=False, indent=0)


if __name__ == "__main__":
    main()
