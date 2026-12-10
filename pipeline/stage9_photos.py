"""議員の顔写真（Wikimedia Commons の自由ライセンスの写真だけ）

いまの議員名簿（site_data.json の最新の期間）の全員について、Wikidata の項目の「画像」（P18）を
Commons で調べ、次の条件をすべて満たす写真だけを縮小して public/photo/{議員ID}.webp に保存する。
  ・ライセンスが CC0・パブリックドメイン・CC BY・CC BY-SA（政府の公共データ利用規約など CC BY 互換を含む）
    NC（非営利のみ）・ND（改変禁止）・GFDLだけ・判定できないものは使わない
  ・撮影から10年以内（撮影年が「今年−10」以降。2026年なら2016年以降）
クレジット（作者・ライセンス・元ファイル）は src/data/photos.json に書き、画面では写真の近くと
写真のクレジット一覧（/shashin/）に出す。写真を載せない議員は理由を none に残す（画面では
「最近の写真がありません」と一文を出す）。

撮影年：撮影日（DateTimeOriginal）とファイル名の年のうち新しい方。どちらも無いときはアップロード日の年。

前回と同じファイル（Commons のファイル名と更新日時が同じ）で画像が手元にあるときは取り直さない。

使い方：python pipeline/stage9_photos.py
"""
import datetime
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from PIL import Image

WD_API = "https://www.wikidata.org/w/api.php"
CM_API = "https://commons.wikimedia.org/w/api.php"
UA = "giin-watch/1.0 (+https://github.com/cup1980/giin-watch) python-urllib photos"
OUT_JSON = "src/data/photos.json"
OUT_DIR = "public/photo"
WIDTH = 240          # 保存する幅（議員ページで約120px表示の2倍。一覧の小さな丸にも使う）
THUMB_REQ = 330      # Commons に頼む縮小画像の幅（Commons が用意する標準の幅）
YEARS = 10           # 撮影からこの年数より古い写真は使わない
WAIT = 0.4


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


def download(url, tries=4):
    for t in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                b = r.read()
            time.sleep(WAIT)
            return b
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if t == tries - 1:
                raise
            print(f"  再試行 {t + 1}: {e}", file=sys.stderr)
            time.sleep(5 * (t + 1))


def strip_html(s):
    s = re.sub(r"<[^>]+>", "", s or "")
    return re.sub(r"\s+", " ", s).strip()


def p18_of(entity):
    claims = (entity.get("claims") or {}).get("P18") or []
    ok = [c for c in claims if c.get("rank") != "deprecated"]
    ok.sort(key=lambda c: 0 if c.get("rank") == "preferred" else 1)
    for c in ok:
        v = ((c.get("mainsnak") or {}).get("datavalue") or {}).get("value")
        if v:
            return v
    return None


def license_kind(meta):
    """使えるライセンスなら種類、使えないなら None"""
    short = (meta.get("LicenseShortName") or {}).get("value", "")
    lic = (meta.get("License") or {}).get("value", "")
    usage = (meta.get("UsageTerms") or {}).get("value", "")
    text = " ".join([short, lic, usage]).lower()
    if re.search(r"\bnc\b|non-?commercial", text) or re.search(r"\bnd\b|no ?deriv", text):
        return None
    if "cc0" in text or "public domain" in text or text.startswith("pd") or " pd" in text:
        return "pd"
    if "by-sa" in text or "by sa" in text:
        return "by-sa"
    if re.search(r"cc[- ]by\b|cc-by-\d|cc by \d", text):
        return "by"
    return None


def year_of(meta, fname):
    def years(s):
        return [int(y) for y in re.findall(r"(?<!\d)((?:19|20)\d\d)(?=\d{4}(?!\d)|\D|$)", s or "") if 1950 <= int(y) <= 2100]
    shot = years(strip_html((meta.get("DateTimeOriginal") or {}).get("value")))
    named = [y for y in years(fname.replace("_", " ")) if y >= 1990]
    cands = shot[:1] + named
    if cands:
        return max(cands)
    up = years((meta.get("DateTime") or {}).get("value"))
    return up[0] if up else None


def main():
    sd = json.load(open("src/data/site_data.json", encoding="utf-8"))
    members = sd["periods"][0]["members"]
    wmap = json.load(open("src/data/wiki_map.json", encoding="utf-8"))["members"]
    prev = json.load(open(OUT_JSON, encoding="utf-8")) if os.path.exists(OUT_JSON) else {"members": {}}
    os.makedirs(OUT_DIR, exist_ok=True)
    cutoff = datetime.date.today().year - YEARS

    qid_of = {m["id"]: (wmap.get(m["id"]) or {}).get("qid") for m in members}
    qids = sorted({q for q in qid_of.values() if q})
    ent = {}
    for i in range(0, len(qids), 50):
        j = api(WD_API, {"action": "wbgetentities", "ids": "|".join(qids[i:i + 50]), "props": "claims"})
        ent.update(j.get("entities") or {})
    file_of = {mid: p18_of(ent.get(q) or {}) if q else None for mid, q in qid_of.items()}

    files = sorted({f for f in file_of.values() if f})
    info = {}
    for i in range(0, len(files), 40):
        j = api(CM_API, {"action": "query", "prop": "imageinfo", "titles": "|".join("File:" + f for f in files[i:i + 40]),
                         "iiprop": "extmetadata|size|url|timestamp", "iiurlwidth": str(THUMB_REQ)})
        q = j.get("query") or {}
        norm = {n["to"]: n["from"] for n in q.get("normalized") or []}
        for p in q.get("pages") or []:
            t = norm.get(p["title"], p["title"])[5:]
            if not p.get("missing") and p.get("imageinfo"):
                info[t] = p["imageinfo"][0]

    out, none = {}, {}
    fetched = kept = 0
    for m in members:
        mid, f = m["id"], file_of.get(m["id"])
        if not f:
            none[mid] = "nofile"
            continue
        ii = info.get(f) or info.get(f.replace("_", " "))
        if not ii:
            none[mid] = "nofile"
            continue
        meta = ii.get("extmetadata") or {}
        kind = license_kind(meta)
        if not kind:
            none[mid] = "license"
            continue
        year = year_of(meta, f)
        if year is None or year < cutoff:
            none[mid] = "old"
            continue
        artist = strip_html((meta.get("Artist") or {}).get("value"))[:120]
        credit = strip_html((meta.get("Credit") or {}).get("value"))[:120]
        rec = {
            "file": f,
            "page": ii.get("descriptionurl"),
            "artist": artist or credit or "不明",
            "license": strip_html((meta.get("LicenseShortName") or {}).get("value")) or "Public domain",
            "licenseUrl": (meta.get("LicenseUrl") or {}).get("value") or "",
            "kind": kind,
            "year": year,
            "ts": ii.get("timestamp"),
        }
        path = f"{OUT_DIR}/{mid}.webp"
        old = (prev.get("members") or {}).get(mid)
        if old and old.get("file") == f and old.get("ts") == rec["ts"] and os.path.exists(path):
            rec.update({k: old[k] for k in ("w", "h", "v")})
            kept += 1
        else:
            src = ii.get("thumburl") or ii.get("url")
            img = Image.open(io.BytesIO(download(src)))
            img = img.convert("RGB")
            if img.width > WIDTH:
                img = img.resize((WIDTH, round(img.height * WIDTH / img.width)), Image.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, "WEBP", quality=80, method=6)
            data = buf.getvalue()
            open(path, "wb").write(data)
            rec.update({"w": img.width, "h": img.height, "v": hashlib.sha1(data).hexdigest()[:8]})
            fetched += 1
        out[mid] = rec

    # 名簿から外れた議員・写真を載せなくなった議員の画像は消す
    for fn in os.listdir(OUT_DIR):
        if fn.endswith(".webp") and fn[:-5] not in out:
            os.remove(os.path.join(OUT_DIR, fn))

    doc = {
        "_note": "議員の顔写真（Wikimedia Commons の自由ライセンスで撮影から10年以内のものだけ）。"
                 "none は写真を載せない理由（nofile=写真が無い／license=使えないライセンスか判定できない／old=10年より前）",
        "generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "cutoffYear": cutoff,
        "members": out,
        "none": none,
    }
    json.dump(doc, open(OUT_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    from collections import Counter
    print(f"写真あり {len(out)}名（取得 {fetched}・前回のまま {kept}）／なし {len(none)}名 {dict(Counter(none.values()))}")


if __name__ == "__main__":
    main()
