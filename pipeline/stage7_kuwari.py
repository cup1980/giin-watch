"""
stage7_kuwari.py — 衆議院小選挙区の区割り（市区町村 → 選挙区）を作る

出典: 公職選挙法 別表第一（e-Gov法令API）。法令の本文そのものなので、改定があれば取り直すだけで追従できる。
出力: src/data/kuwari.json
  {
    "source": "公職選挙法 別表第一（e-Gov法令検索）",
    "fetchedAt": "YYYY-MM-DD",
    "districts": [
      {"pref": "神奈川", "no": 1, "area": "横浜市　中区　磯子区　金沢区",
       "places": [{"name": "横浜市中区", "city": "横浜市", "partial": false}, ...]},
      ...
    ]
  }
  partial=true は「（…）」で区域の一部だけが属するもの（同じ市区町村が複数の選挙区にまたがる）。

実行: python pipeline/stage7_kuwari.py            （取得して書き出す）
      python pipeline/stage7_kuwari.py --xml FILE （保存済みのXMLから作る。動作確認用）
"""
import argparse
import datetime
import json
import re
import sys
import xml.etree.ElementTree as ET

import requests

LAW_ID = "325AC1000000100"   # 公職選挙法
API = f"https://laws.e-gov.go.jp/api/1/lawdata/{LAW_ID}"
OUT = "src/data/kuwari.json"

PREFS = ["北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県", "茨城県", "栃木県", "群馬県",
         "埼玉県", "千葉県", "東京都", "神奈川県", "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県",
         "岐阜県", "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県",
         "鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県", "福岡県",
         "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"]
SHORT = {p: (p if p == "北海道" else p[:-1]) for p in PREFS}

KANSUJI = {"〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


def kan2int(s):
    """一〜九十九程度の漢数字を整数に（第三十区 など）"""
    if s.isdigit():
        return int(s)
    n, cur = 0, 0
    for ch in s:
        if ch == "十":
            n += (cur or 1) * 10
            cur = 0
        elif ch in KANSUJI:
            cur = KANSUJI[ch]
    return n + cur


def text_of(el):
    return re.sub(r"\s+", " ", "".join(el.itertext())).strip()


def fetch_xml():
    r = requests.get(API, timeout=120, headers={"User-Agent": "giin-watch/1.0 (+https://pl.giin-watch.com)"})
    r.raise_for_status()
    return r.content


def find_table(root):
    tables = [t for t in root.iter() if t.tag == "AppdxTable"]
    titles = [text_of(t.find("AppdxTableTitle")) if t.find("AppdxTableTitle") is not None else "" for t in tables]
    print("別表の一覧:", titles[:12], file=sys.stderr)
    for t, title in zip(tables, titles):
        if title.startswith("別表第一") and "別表第一の二" not in title:
            return t
    sys.exit("NG: 別表第一が見つかりません")


def parse_places(area):
    """区域の文から市区町村を取り出す。（…）付きは一部だけが属する"""
    s = area.replace("、", " ").replace("　", " ")
    # かっこ（入れ子あり）を内側から「※」に置き換え、直前の名称に一部の印を付ける
    while re.search(r"（[^（）]*）", s):
        s = re.sub(r"\s*（[^（）]*）", "※", s)
    places, city, county = [], None, None
    for tok in s.split():
        partial = "※" in tok or "のうち" in tok
        name = tok.replace("※", "")
        name = re.sub(r"のうち.*$", "", name)
        if not name or not re.search(r"[市区町村郡]$", name):
            continue
        if name.endswith("郡"):
            # 郡全体が属する場合に備えて郡そのものも残す（後に町村が続けばそれも追加）
            county, city = name, None
            places.append({"name": name, "city": name, "partial": partial})
            continue
        if name.endswith("市"):
            city, county = name, None
            places.append({"name": name, "city": name, "partial": partial})
            continue
        if name.endswith("区") and city:
            # 政令指定都市の行政区。直前の「○○市」の区として扱い、市そのものの行は一部扱いに直す
            for p in places:
                if p["name"] == city:
                    p["partial"] = True
                    p["hasWards"] = True
            places.append({"name": f"{city}{name}", "city": city, "ward": name, "partial": partial})
            continue
        # 町・村（郡の下）、東京の特別区など
        places.append({"name": name, "city": name, "county": county, "partial": partial})
    # 区だけが並ぶ政令市は、市そのものの行は落とす（区の行で検索できる）
    return [p for p in places if not p.get("hasWards")]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--xml")
    a = ap.parse_args()
    raw = open(a.xml, "rb").read() if a.xml else fetch_xml()
    root = ET.fromstring(raw)
    table = find_table(root)
    # 別表第一の元データを保存しておく（読み取りの確認・修正を手元でできるように）。--xml で読んだときは上書きしない
    if not a.xml:
        import os
        os.makedirs("src/data/raw", exist_ok=True)
        with open("src/data/raw/kuwari_appdx1.xml", "wb") as f:
            f.write(ET.tostring(table, encoding="utf-8"))

    # 別表第一は「項目（Item）→ 細目（Subitem1〜）」の入れ子。
    #   項目   : 都道府県名 ／ 「第○区」 ／ 市・郡・特別区など
    #   細目1  : 政令市の区、郡の町村（細目2以下があれば、その一部だけが属する）
    #   細目2〜: 出張所管内・町丁目など（区域の一部を表す。選挙区の見出しとしては読まない）
    def sent(el, tag):
        t = el.find(tag)
        return text_of(t) if t is not None else ""

    def clean(x):
        return re.sub(r"（.*?）", "", x).strip()

    districts, pref, cur = [], None, None
    for item in table.findall("Item"):
        raw = sent(item, "ItemSentence")
        key = re.sub(r"\s", "", raw)          # 「青　森　県」のような字間の空白を除いて比べる
        if key in PREFS:
            pref = key
            continue
        m = re.fullmatch(r"第([〇一二三四五六七八九十]+)区", key)
        if m:
            if pref is None:
                continue
            no = kan2int(m.group(1))
            # 都道府県名の行を読み取れなかった場合でも、第一区に戻ったら別表の順（北から）で次の都道府県に進める
            if no == 1 and any(d["pref"] == SHORT[pref] for d in districts):
                i = PREFS.index(pref)
                if i + 1 < len(PREFS):
                    print(f"注意: {PREFS[i + 1]} の見出しを読めず、順番で補いました（直前の項目: {districts[-1]['pref']}{districts[-1]['no']}区）", file=sys.stderr)
                    pref = PREFS[i + 1]
            cur = {"pref": SHORT[pref], "no": no, "places": []}
            districts.append(cur)
            continue
        if cur is None:
            continue
        name = clean(raw)
        # 元データでは、次の都道府県名が直前の項目の細目として入っていることがある（例：…管内 の下に「青森県」）。
        # 細目から外し、都道府県の切り替えとして扱う
        subs, next_pref = [], None
        for sb in item.findall("Subitem1"):
            w = clean(sent(sb, "Subitem1Sentence"))
            if re.sub(r"\s", "", w) in PREFS:
                next_pref = re.sub(r"\s", "", w)
            else:
                subs.append((w, sb))
        if not re.search(r"([市区町村郡]|管内)$", name):
            if next_pref:
                pref = next_pref
            continue
        part_self = "（" in raw or item.find("Subitem2") is not None
        if subs and name.endswith("市") and all(w.endswith("区") for w, _ in subs):
            for w, sb in subs:
                cur["places"].append({"name": f"{name}{w}", "city": name, "ward": w,
                                      "partial": sb.find("Subitem2") is not None or "（" in sent(sb, "Subitem1Sentence")})
        elif subs and name.endswith("郡") and all(re.search(r"[町村]$", w) for w, _ in subs):
            cur["places"].append({"name": name, "city": name, "partial": True})
            for w, sb in subs:
                cur["places"].append({"name": w, "city": w, "county": name,
                                      "partial": sb.find("Subitem2") is not None or "（" in sent(sb, "Subitem1Sentence")})
        else:
            # 細目が町丁目などなら、その市区町村の一部だけが属する（北海道の「○○総合振興局管内」もここ）
            cur["places"].append({"name": name, "city": name, "partial": part_self or bool(subs)})
        if next_pref:
            pref = next_pref
    for d in districts:
        d["area"] = "・".join(x["name"] for x in d["places"])
    heads = [re.sub(r"\s", "", sent(it, "ItemSentence")) for it in table.findall("Item")]
    print("都道府県らしき項目:", [h for h in heads if re.search(r"[都道府県]$", h)][:50], file=sys.stderr)

    # 検証：289区、都道府県ごとに1から連番
    by = {}
    for d in districts:
        by.setdefault(d["pref"], []).append(d["no"])
    bad = [p for p, ns in by.items() if sorted(ns) != list(range(1, len(ns) + 1))]
    print(f"選挙区 {len(districts)}件 / 都道府県 {len(by)}", file=sys.stderr)
    for d in districts[:3]:
        print("  例:", json.dumps(d, ensure_ascii=False)[:300], file=sys.stderr)
    if len(districts) != 289 or len(by) != 47 or bad:
        print("NG: 件数または連番が合いません", bad[:10], file=sys.stderr)
        # 調べやすいよう、別表の構造（タグの並び）と先頭の文字列を出す
        for el in list(table.iter())[:40]:
            print("  タグ:", el.tag, el.attrib, (el.text or "").strip()[:60], file=sys.stderr)
        sys.exit(1)
    # 議員名簿の選挙区（例：神奈川20）と、都道府県ごとの区の数が合うか確かめる
    try:
        sd = json.load(open("src/data/site_data.json", encoding="utf-8"))
        mx = {}
        for m in sd["periods"][0]["members"]:
            if m.get("house") == "衆" and m.get("districtType") == "小選挙区":
                mm = re.fullmatch(r"(\D+)(\d+)", m.get("district", ""))
                if mm:
                    mx[mm.group(1)] = max(mx.get(mm.group(1), 0), int(mm.group(2)))
        diff = [f"{p}: 別表{len(by.get(p, []))}区／名簿{n}区" for p, n in mx.items() if len(by.get(p, [])) != n]
        if diff:
            print("NG: 議員名簿と区の数が合いません", diff, file=sys.stderr)
            sys.exit(1)
        print("議員名簿の選挙区の数と一致しました", file=sys.stderr)
    except FileNotFoundError:
        print("注意: site_data.json が無いため、名簿との照合を省きました", file=sys.stderr)
    empty = [f'{d["pref"]}{d["no"]}' for d in districts if not d["places"]]
    if empty:
        print("注意: 市区町村を読み取れなかった選挙区", empty[:20], file=sys.stderr)

    out = {
        "source": "公職選挙法 別表第一（e-Gov法令検索）",
        "fetchedAt": datetime.date.today().isoformat(),
        "districts": districts,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"OK: {OUT} を書き出しました", file=sys.stderr)


if __name__ == "__main__":
    main()
