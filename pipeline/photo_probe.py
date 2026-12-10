"""議員の顔写真の下調べ（Wikidata の画像 P18 → Wikimedia Commons のライセンス）

いまの議員名簿（site_data.json の最新の期間）の全員について、
  1. Wikidata の項目の「画像」（P18）に写真が登録されているか
  2. その写真の Commons 上のライセンス・作者・撮影日・大きさ
を調べ、件数の内訳と一覧を photo_probe/ に書き出す。サイトには何も出さない（調査だけ）。

使える見込みのライセンス（サイトに載せる候補）：
  CC0・パブリックドメイン・CC BY・CC BY-SA・公共データ利用規約／政府標準利用規約（CC BY 4.0 互換）
使わないもの：NC（非営利のみ）・ND（改変禁止）・GFDL だけ・判定できないもの

出力：photo_probe/photo_probe.json（議員ごと）、photo_probe/report.md（内訳と要確認の一覧）
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter

WD_API = "https://www.wikidata.org/w/api.php"
CM_API = "https://commons.wikimedia.org/w/api.php"
UA = "giin-watch/1.0 (+https://github.com/cup1980/giin-watch) python-urllib photo-probe"
WAIT = 0.5
OUT = "photo_probe"


def api(url, params, tries=5):
    body = urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"}).encode()
    for t in range(tries):
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=90) as r:
                j = json.loads(r.read().decode("utf-8"))
            if "error" in j:
                raise RuntimeError(j["error"])
            time.sleep(WAIT)
            return j
        except (urllib.error.URLError, TimeoutError, ConnectionError, RuntimeError) as e:
            if t == tries - 1:
                raise
            print(f"  再試行 {t + 1}: {e}", file=sys.stderr)
            time.sleep(4 * (t + 1))
    raise RuntimeError("API応答なし")


def strip_html(s):
    s = re.sub(r"<[^>]+>", "", s or "")
    return re.sub(r"\s+", " ", s).strip()


def p18_of(entity):
    """P18（画像）のうち、非推奨でないものを優先順位（preferred → normal）で1つ"""
    claims = (entity.get("claims") or {}).get("P18") or []
    ok = [c for c in claims if c.get("rank") != "deprecated"]
    ok.sort(key=lambda c: 0 if c.get("rank") == "preferred" else 1)
    for c in ok:
        v = ((c.get("mainsnak") or {}).get("datavalue") or {}).get("value")
        if v:
            return v, len(ok)
    return None, len(ok)


def classify(meta):
    """Commons の extmetadata からライセンスの種類を決める"""
    short = (meta.get("LicenseShortName") or {}).get("value", "")
    lic = (meta.get("License") or {}).get("value", "")
    usage = (meta.get("UsageTerms") or {}).get("value", "")
    text = " ".join([short, lic, usage]).lower()
    if re.search(r"\bnc\b|non-?commercial", text):
        return "NG_NC"
    if re.search(r"\bnd\b|no ?deriv", text):
        return "NG_ND"
    if "cc0" in text or "public domain" in text or text.startswith("pd") or " pd" in text:
        return "OK_PD_CC0"
    if "by-sa" in text or "by sa" in text:
        return "OK_CC_BY_SA"
    if re.search(r"cc[- ]by\b|cc-by-\d|cc by \d", text):
        return "OK_CC_BY"
    if "gjstu" in text or "government of japan" in text or "pdl" in text or "政府標準利用規約" in text or "公共データ利用規約" in text:
        return "OK_GOV_JP"
    if "gfdl" in text:
        return "NG_GFDL_ONLY"
    return "UNKNOWN"


def main():
    sd = json.load(open("src/data/site_data.json", encoding="utf-8"))
    members = sd["periods"][0]["members"]
    wmap = json.load(open("src/data/wiki_map.json", encoding="utf-8"))["members"]

    rows = []
    for m in members:
        w = wmap.get(m["id"]) or {}
        rows.append({"id": m["id"], "name": m["name"], "house": m.get("house"), "party": m.get("party"),
                     "qid": w.get("qid"), "wiki": w.get("title")})

    # 1. Wikidata の P18
    qids = [r["qid"] for r in rows if r["qid"]]
    ent = {}
    for i in range(0, len(qids), 50):
        j = api(WD_API, {"action": "wbgetentities", "ids": "|".join(qids[i:i + 50]), "props": "claims"})
        ent.update(j.get("entities") or {})
        print(f"Wikidata {min(i + 50, len(qids))}/{len(qids)}")
    for r in rows:
        e = ent.get(r["qid"] or "") or {}
        r["file"], r["p18_count"] = p18_of(e)

    # 2. Commons のライセンス
    files = sorted({r["file"] for r in rows if r["file"]})
    info = {}
    for i in range(0, len(files), 40):
        titles = ["File:" + f for f in files[i:i + 40]]
        j = api(CM_API, {"action": "query", "prop": "imageinfo", "titles": "|".join(titles),
                         "iiprop": "extmetadata|size|url|mime", "iiurlwidth": "320"})
        norm = {n["to"]: n["from"] for n in (j.get("query") or {}).get("normalized") or []}
        for p in (j.get("query") or {}).get("pages") or []:
            t = norm.get(p["title"], p["title"])
            ii = (p.get("imageinfo") or [{}])[0]
            info[t[5:]] = {"missing": p.get("missing", False), **ii}
        print(f"Commons {min(i + 40, len(files))}/{len(files)}")

    for r in rows:
        if not r["file"]:
            r["kind"] = "NO_IMAGE"
            continue
        ii = info.get(r["file"]) or info.get(r["file"].replace("_", " ")) or {}
        if not ii or ii.get("missing"):
            r["kind"] = "FILE_MISSING"
            continue
        meta = ii.get("extmetadata") or {}
        r["kind"] = classify(meta)
        r["license"] = strip_html((meta.get("LicenseShortName") or {}).get("value"))
        r["license_url"] = (meta.get("LicenseUrl") or {}).get("value")
        r["artist"] = strip_html((meta.get("Artist") or {}).get("value"))[:160]
        r["credit"] = strip_html((meta.get("Credit") or {}).get("value"))[:160]
        r["attribution_required"] = (meta.get("AttributionRequired") or {}).get("value")
        r["restrictions"] = (meta.get("Restrictions") or {}).get("value")
        r["date"] = strip_html((meta.get("DateTimeOriginal") or {}).get("value"))[:40]
        r["w"], r["h"] = ii.get("width"), ii.get("height")
        r["mime"] = ii.get("mime")
        r["page"] = ii.get("descriptionurl")
        r["thumb"] = ii.get("thumburl")

    os.makedirs(OUT, exist_ok=True)
    json.dump({"generated": time.strftime("%Y-%m-%d %H:%M:%S"), "members": rows},
              open(f"{OUT}/photo_probe.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    # 3. 内訳
    kinds = Counter(r["kind"] for r in rows)
    by_house = {h: Counter(r["kind"] for r in rows if r["house"] == h) for h in ("衆", "参")}
    lic = Counter(r.get("license") for r in rows if r["kind"].startswith(("OK", "NG", "UNKNOWN")))
    usable = [r for r in rows if r["kind"].startswith("OK")]
    years = Counter((re.search(r"(19|20)\d\d", r.get("date") or "") or [None])[0] for r in usable)
    old = [r for r in usable if (m := re.search(r"(19|20)\d\d", r.get("date") or "")) and int(m.group(0)) < 2015]
    small = [r for r in usable if (r.get("w") or 0) < 200 or (r.get("h") or 0) < 200]
    restricted = [r for r in rows if r.get("restrictions")]
    gov = [r for r in usable if r["kind"] == "OK_GOV_JP" or re.search(r"官邸|kantei|内閣", (r.get("credit") or "") + (r.get("artist") or ""))]

    L = ["# 議員の顔写真の下調べ（Wikidata P18 → Commons）", "",
         f"- 対象：最新の議員名簿 {len(rows)}名（Wikidata の項目あり {len(qids)}名）",
         f"- 写真あり {len(rows) - kinds['NO_IMAGE']}名／うち使える見込み {len(usable)}名", "",
         "## 種類別", "", "| 種類 | 全体 | 衆 | 参 |", "|---|---|---|---|"]
    for k in sorted(kinds, key=lambda k: -kinds[k]):
        L.append(f"| {k} | {kinds[k]} | {by_house['衆'][k]} | {by_house['参'][k]} |")
    L += ["", "## ライセンス表記（上位）", ""] + [f"- {k}: {v}" for k, v in lic.most_common(25)]
    L += ["", "## 使える見込みの写真の撮影年", ""] + [f"- {k}: {v}" for k, v in sorted(years.items(), key=lambda x: str(x[0]))]
    L += ["", f"## 首相官邸・内閣の写真とみられるもの：{len(gov)}名", ""]
    L += ["", f"## 2015年より前の写真（古い可能性）：{len(old)}名", ""] + [f"- {r['name']}（{r['date']}）{r['page']}" for r in old]
    L += ["", f"## 小さい写真（幅か高さが200px未満）：{len(small)}名", ""] + [f"- {r['name']} {r['w']}×{r['h']} {r['page']}" for r in small]
    L += ["", f"## 利用制限の注記（肖像権など）があるもの：{len(restricted)}名", ""] + [f"- {r['name']}：{r['restrictions']} {r.get('page')}" for r in restricted]
    L += ["", "## 使わない・要確認（NC・ND・GFDLだけ・判定不能・ファイルなし）", ""]
    L += [f"- {r['name']}：{r['kind']} {r.get('license') or ''} {r.get('page') or r.get('file') or ''}" for r in rows
          if not r["kind"].startswith("OK") and r["kind"] != "NO_IMAGE"]
    L += ["", "## 写真が無い議員（会派別）", ""]
    nop = Counter(r["party"] for r in rows if r["kind"] == "NO_IMAGE")
    L += [f"- {k}: {v}" for k, v in nop.most_common()]
    open(f"{OUT}/report.md", "w", encoding="utf-8").write("\n".join(L) + "\n")
    print("\n".join(L[:30]))


if __name__ == "__main__":
    main()
