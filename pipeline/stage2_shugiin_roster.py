#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
stage2_shugiin_roster_v1.py

衆議院「議員一覧」（五十音 10ページ）から議員マスタを収集する。
  https://www.shugiin.go.jp/internet/itdb_annai.nsf/html/statics/syu/{1..10}giin.htm

各ページは表で、列は 氏名 / ふりがな / 会派 / 選挙区 / 当選回数。
氏名セルには個別ページ /itdb_giinprof.nsf/html/profile/NNN.html へのリンクがあり、
この NNN（3桁連番）を衆院内の安定IDとして名寄せの主キーに使う。

出力 members_shugiin.json（議員マスタの衆院ぶん）:
  id            : "shu-001"（profile番号ベース・主キー）
  name          : 氏名（表記そのまま）
  nameKey       : 氏名から空白を除いた正規化キー（ソース横断の結合用）
  yomi          : ふりがな
  group         : 会派
  house         : "衆"
  district      : 選挙区（例 "東京1"／比例は "北関東"）
  districtType  : "小選挙区" or "比例"
  electionCount : 当選回数（整数）
  electionNote  : 当選回数の補足（例 "参2"＝参院2回）。無ければ ""
  profileUrl    : 個別ページURL（初当選年など追加情報はここから後で取得可）

注意:
  - 氏名は「逢沢　一郎君」のように敬称「君」付き・全角スペース区切り。
    「君」は除去して格納する（会議録APIの発言者名と名寄せするため）。
  - 会派は略称（自民/立憲/維新/公明など）。会議録API側の会派表記と
    突合する際は略称→正式名の対応表が必要になる場合がある。
  - ページは Shift_JIS（cp932）。必ず cp932 でデコードする。
  - 連続アクセス抑制のため各ページ間で SLEEP 秒スリープ。
  - 公開情報（氏名・会派・選挙区・当選回数）の収集だが、衆議院サイトの
    「リンク・著作権等について」を確認のうえ、出典明記で利用すること。

依存: requests, beautifulsoup4 （pip install requests beautifulsoup4）
"""

import json
import re
import sys
import time
from pathlib import Path
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup

BASE = "https://www.shugiin.go.jp/internet/itdb_annai.nsf/html/statics/syu/{}giin.htm"
# 役員等一覧（議長・副議長・委員長など）。議長・副議長だけを使う
OFFICER = "https://www.shugiin.go.jp/internet/itdb_annai.nsf/html/statics/shiryo/officer.htm"
PROFILE_RE = re.compile(r"/profile/(\d+)\.html")
SLEEP = 3.0
TIMEOUT = 30
OUT = Path(__file__).resolve().parent.parent / "src" / "data" / "members_shugiin.json"


def fetch(url):
    r = requests.get(url, timeout=TIMEOUT)
    r.raise_for_status()
    return r.content.decode("cp932", errors="replace")  # Shift_JIS


def norm(s):
    return re.sub(r"\s+", "", (s or "").replace("\u3000", " ")).strip()


def clean_name(s):
    """表示用の氏名：改行を除き、連続する全角/半角スペースを全角1つに。"""
    s = re.sub(r"\s+", " ", (s or "").strip())          # 改行含む空白を半角1つへ
    s = re.sub(r"[ \u3000]+", "\u3000", s)               # 区切りは全角スペース1つに統一
    return s.strip()


def clean_yomi(s):
    """ふりがな：改行・連続空白を除去して全角スペース1つ区切りに。"""
    return clean_name(s)


def parse_district(raw):
    """選挙区文字列 → (district, type)。比例は先頭に（比）等が付く。"""
    s = (raw or "").replace("\u3000", "").strip()
    if "比" in s:
        return re.sub(r"^[（(]?比[）)]?", "", s), "比例"
    return s, "小選挙区"


def parse_count(raw):
    """当選回数 "14" / "1（参2）" → (14, "") / (1, "参2")。"""
    s = (raw or "").replace("\u3000", "").strip()
    m = re.match(r"(\d+)", s)
    count = int(m.group(1)) if m else None
    note = ""
    mn = re.search(r"[（(]([^）)]+)[）)]", s)
    if mn:
        note = mn.group(1)
    return count, note


def parse_page(html, base_url):
    soup = BeautifulSoup(html, "html.parser")
    out = []
    for tr in soup.find_all("tr"):
        a = tr.find("a", href=PROFILE_RE)
        if not a:
            continue
        pid = PROFILE_RE.search(a["href"]).group(1)
        tds = tr.find_all("td")
        if len(tds) < 5:
            continue
        cells = [c.get_text(" ", strip=True) for c in tds]
        # 列順: 氏名 / ふりがな / 会派 / 選挙区 / 当選回数
        name = a.get_text(" ", strip=True)
        name = re.sub(r"君\s*$", "", name).strip()  # 敬称「君」を除去（会議録API名寄せのため必須）
        name = clean_name(name)                      # 見た目揃えの連続全角スペースを1つに
        yomi = clean_yomi(cells[1])   # 改行・連続空白を除去
        group, district_raw, count_raw = cells[2], cells[3], cells[4]
        district, dtype = parse_district(district_raw)
        count, note = parse_count(count_raw)
        out.append({
            "id": f"shu-{pid}",
            "name": name,
            "nameKey": norm(name),
            "yomi": yomi,
            "group": group,
            "house": "衆",
            "district": district,
            "districtType": dtype,
            "electionCount": count,
            "electionNote": note,
            "profileUrl": urljoin(base_url, a["href"]),  # 相対パス(../../..)を確実に絶対URL化
        })
    return out


def parse_officer(html):
    """役員等一覧 → {profile番号: "議長" | "副議長"}。
    見出し「議長」「副議長」の後に出る最初の議員リンクを、その役職の議員とする。常任委員長の欄に入ったら打ち切る。"""
    from bs4 import NavigableString
    soup = BeautifulSoup(html, "html.parser")
    found, cur = {}, None
    for el in soup.body.descendants if soup.body else soup.descendants:
        if isinstance(el, NavigableString):
            t = norm(str(el))
            if t in ("議長", "副議長"):
                cur = t
            elif "委員長" in t and found:
                break
        elif getattr(el, "name", None) == "a" and cur and cur not in found.values():
            mm = PROFILE_RE.search(el.get("href", ""))
            if mm:
                found[mm.group(1)] = cur
    return found


def main():
    members, seen = [], set()
    for i in range(1, 11):
        url = BASE.format(i)
        try:
            rows = parse_page(fetch(url), url)
            for m in rows:
                if m["id"] in seen:
                    continue
                seen.add(m["id"])
                members.append(m)
            print(f"OK  {i}giin.htm: {len(rows)}件")
        except Exception as e:
            print(f"NG  {url}: {e}", file=sys.stderr)
        time.sleep(SLEEP)

    # 議長・副議長（取れなくても名簿は書き出す）
    try:
        posts = parse_officer(fetch(OFFICER))
        if sorted(posts.values()) != ["副議長", "議長"]:
            print(f"注意: 役員等一覧から議長・副議長を読めませんでした {posts}", file=sys.stderr)
            posts = {}
        for m in members:
            pid = m["id"].split("-", 1)[1]
            if pid in posts:
                m["post"] = posts[pid]
                print(f"{posts[pid]}: {m['name']}")
    except Exception as e:
        print(f"NG  {OFFICER}: {e}", file=sys.stderr)

    members.sort(key=lambda m: m["id"])
    OUT.write_text(json.dumps({
        "meta": {"source": "衆議院 議員一覧", "house": "衆", "count": len(members)},
        "members": members,
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n書き出し完了: {OUT}  ({len(members)}名)")


if __name__ == "__main__":
    main()
