#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
stage2_sangiin_roster.py

参議院の議員マスタを収集する（2フェーズ）。

  Phase 1: 議員一覧（50音順）
      https://www.sangiin.go.jp/japanese/joho1/kousei/giin/current/giin.htm
      → 実体は .../giin/{回次}/giin.htm。current はリダイレクトなので追跡する。
      列: 行見出し / 議員氏名 / 読み方 / 会派(略称) / 選挙区 / 任期満了 / ＜正字＞

  Phase 2: 各議員のプロフィール
      https://www.sangiin.go.jp/japanese/joho1/kousei/giin/profile/{ID}.htm
      → 一覧に無い「当選回数・当選年・正式会派名・所属委員会」を補完する。

衆院との主な違い（実ページ確認済み）:
  - 一覧は1ページに全員（衆院は五十音10ページ）
  - 一覧に当選回数が無い（衆院にはある）→ Phase 2 が必須
  - 氏名に敬称「君」は付かない。代わりに通称名使用者は「生稲 晃子 [佐山 晃子]」形式
  - 行見出し（あ/い/う…）が rowspan のためセル数が行により変動する
    → 氏名リンクのセル位置を基準に相対で列を取る
  - URLに国会回次が入るため current から追跡する必要がある
  - エンコーディングは UTF-8（衆院は Shift_JIS）

出力 members_sangiin.json:
  id            : "san-7007006"（プロフィールID・主キー）
  name          : 表示氏名（通称名使用時は通称）
  nameKey       : 空白除去の正規化キー（ソース横断の結合用）
  realName      : 通称名使用時の本名（無ければ ""）
  yomi          : 読み方
  group         : 会派略称（一覧より。例 "立憲"）
  groupFull     : 正式会派名（プロフィールより。例 "立憲民主・無所属"）
  house         : "参"
  district      : 選挙区（例 "東京" / "鳥取・島根" / "比例"）
  districtType  : "選挙区" or "比例"
  termEnd       : 任期満了日（ISO 例 "2028-07-25"）
  electionCount : 当選回数（参院での回数）
  electionYears : 当選年の西暦リスト（例 [2007, 2016, 2022]）
  firstElected  : 参院での初当選年
  committees    : 所属委員会等のリスト
  post          : 議長・副議長のときだけ "議長" / "副議長"（役職等一覧から）
  profileUrl    : プロフィールURL

注意:
  - 当選回数・当選年は「参議院での」もの。衆院歴がある議員は本文に別途記載があるが、
    ここでは取得しない（延べ在職年数を出す場合は別途対応が必要）。
  - 連続アクセス抑制のため各リクエスト間で SLEEP 秒スリープ。
  - 参議院サイトの著作権ページを確認のうえ、出典明記で利用すること。

依存: requests, beautifulsoup4
"""

import json
import re
import sys
import time
from pathlib import Path
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup

LIST_URL = "https://www.sangiin.go.jp/japanese/joho1/kousei/giin/current/giin.htm"
PROFILE_RE = re.compile(r"/profile/(\d+)\.htm")
SLEEP = 3.0
TIMEOUT = 30
OUT = Path(__file__).resolve().parent.parent / "src" / "data" / "members_sangiin.json"

# 和暦→西暦の起点（元年=起点+1年）
ERA_BASE = {"令和": 2018, "平成": 1988, "昭和": 1925}

# 委員会名の判定。経歴文にも「委員会」「委員長」の語が現れるため、
# 「含むか」ではなく「委員会/調査会/審査会/本会議 で終わるか」で判定する。
# 末尾の役職括弧（理）（長）等は許容。
COMMITTEE_RE = re.compile(
    r"^.{2,40}?(?:委員会|調査会|審査会|本会議)(?:[（(][^）)]{1,6}[）)])?$"
)


def fetch(url):
    r = requests.get(url, timeout=TIMEOUT)
    r.raise_for_status()
    r.encoding = r.apparent_encoding or "utf-8"
    return r.text


def resolve_list_url(url):
    """current/giin.htm はリダイレクトページ。実体の {回次}/giin.htm を解決する。"""
    html = fetch(url)
    soup = BeautifulSoup(html, "html.parser")

    # 1) meta refresh
    meta = soup.find("meta", attrs={"http-equiv": re.compile("refresh", re.I)})
    if meta and meta.get("content") and "url=" in meta["content"].lower():
        target = re.split(r"[uU][rR][lL]=", meta["content"], 1)[1].strip().strip("'\"")
        return urljoin(url, target), None

    # 2) 「こちら」リンク等、{数字}/giin.htm を指すリンク
    for a in soup.find_all("a", href=True):
        if re.search(r"/\d+/giin\.htm", a["href"]):
            return urljoin(url, a["href"]), None

    # 3) 既に一覧本体だった場合（表があるか判定）
    if soup.find("a", href=PROFILE_RE):
        return url, html
    raise RuntimeError("一覧ページのURLを解決できませんでした")


def norm(s):
    return re.sub(r"\s+", "", (s or "").replace("\u3000", " ")).strip()


def clean_text(s):
    """改行・連続空白を全角スペース1つに整える。"""
    s = re.sub(r"\s+", " ", (s or "").strip())
    s = re.sub(r"[ \u3000]+", "\u3000", s)
    return s.strip()


def split_alias(raw):
    """「生稲 晃子 [佐山 晃子]」→ ("生稲　晃子", "佐山　晃子")。本名が無ければ ""。"""
    s = clean_text(raw)
    m = re.search(r"[\[［]([^\]］]+)[\]］]", s)
    if not m:
        return s, ""
    real = clean_text(m.group(1))
    name = clean_text(re.sub(r"[\[［][^\]］]+[\]］]", "", s))
    return name, real


def parse_wareki(s):
    """「令和10年7月25日」→ "2028-07-25"。失敗時 ""。"""
    m = re.search(r"(令和|平成|昭和)\s*(\d+|元)\s*年\s*(\d+)\s*月\s*(\d+)\s*日", s or "")
    if not m:
        return ""
    era, y, mo, d = m.group(1), m.group(2), int(m.group(3)), int(m.group(4))
    y = 1 if y == "元" else int(y)
    return f"{ERA_BASE[era] + y:04d}-{mo:02d}-{d:02d}"


def parse_election_years(s):
    """「平成19年、28年、令和4年」→ [2007, 2016, 2022]。元号は直前を引き継ぐ。"""
    years, era = [], None
    for m in re.finditer(r"(令和|平成|昭和)?\s*(\d+|元)\s*年", s or ""):
        if m.group(1):
            era = m.group(1)
        if era is None:
            continue
        y = 1 if m.group(2) == "元" else int(m.group(2))
        years.append(ERA_BASE[era] + y)
    return years


def parse_list(html, base_url):
    """一覧ページ → 議員の基本情報リスト。"""
    soup = BeautifulSoup(html, "html.parser")
    out, seen = [], set()
    for tr in soup.find_all("tr"):
        a = tr.find("a", href=PROFILE_RE)
        if not a:
            continue
        pid = PROFILE_RE.search(a["href"]).group(1)
        if pid in seen:
            continue
        seen.add(pid)

        # 行見出しの rowspan でセル数が変わるため、氏名セルを基準に相対で取る
        cells = tr.find_all(["td", "th"])
        idx = next((i for i, c in enumerate(cells) if c.find("a", href=PROFILE_RE)), None)
        if idx is None:
            continue

        def cell(offset):
            j = idx + offset
            return cells[j].get_text(" ", strip=True) if 0 <= j < len(cells) else ""

        name, real = split_alias(a.get_text(" ", strip=True))
        district_raw = clean_text(cell(3))
        out.append({
            "id": f"san-{pid}",
            "name": name,
            "nameKey": norm(name),
            "realName": real,
            "yomi": clean_text(cell(1)),
            "group": clean_text(cell(2)),
            "house": "参",
            "district": district_raw,
            "districtType": "比例" if "比例" in district_raw else "選挙区",
            "termEnd": parse_wareki(cell(4)),
            "profileUrl": urljoin(base_url, a["href"]),
        })
    return out


def parse_profile(html):
    """プロフィールページ → 当選回数・当選年・正式会派・委員会。"""
    soup = BeautifulSoup(html, "html.parser")
    # ナビゲーション等を除いた本文テキストを対象にする
    for tag in soup.find_all(["script", "style"]):
        tag.decompose()
    text = soup.get_text("\n", strip=True)

    res = {"groupFull": "", "electionCount": None, "electionYears": [],
           "firstElected": None, "committees": []}

    # 所属会派（見出しの次行）
    m = re.search(r"所属会派\s*\n\s*(.+)", text)
    if m:
        res["groupFull"] = clean_text(m.group(1))

    # 「（選挙種類／）選挙区・比例区／当選年／当選回数（／任期満了）」の次行
    #   例: 通常選挙／比例代表選出／平成19年、28年、令和4年／当選 3 回／令和10年7月25日
    #   （2026年には先頭に選挙種類、末尾に任期満了が付く形になった。当選年は位置でなく中身で探す）
    m = re.search(r"選挙区・比例区／当選年／当選回数[^\n]*\n\s*(.+)", text)
    if m:
        line = m.group(1)
        parts = [p.strip() for p in re.split(r"／|/", line)]
        ypart = next((p for p in parts if re.search(r"\d+\s*年|元\s*年", p)
                      and not re.search(r"月|当選|選出", p)), "")
        res["electionYears"] = parse_election_years(ypart)
        if res["electionYears"]:
            res["firstElected"] = min(res["electionYears"])
        mc = re.search(r"当選\s*(\d+)\s*回", line)
        if mc:
            res["electionCount"] = int(mc.group(1))
    # 保険：行が取れなくても本文から当選回数を拾う
    if res["electionCount"] is None:
        mc = re.search(r"当選\s*(\d+)\s*回", text)
        if mc:
            res["electionCount"] = int(mc.group(1))

    # 役職等一覧（「〜現在」の次から、次の空行相当まで）＝委員会名を拾う
    m = re.search(r"参議院における役職等一覧\s*\n(.+?)(?:\n\n|\Z)", text, re.S)
    if m:
        block = m.group(1)
        for line in block.split("\n"):
            line = clean_text(line)
            if not line or re.search(r"現在$", line):
                continue
            if line in ("議長", "副議長") and not res.get("post"):
                res["post"] = line          # 議長・副議長は委員会の欄とは別に持つ
                continue
            if COMMITTEE_RE.match(line):
                res["committees"].append(line)
    return res


def main():
    with_profile = "--no-profile" not in sys.argv

    list_url, cached = resolve_list_url(LIST_URL)
    print(f"一覧URL: {list_url}")
    time.sleep(SLEEP)
    html = cached or fetch(list_url)
    members = parse_list(html, list_url)
    print(f"一覧から {len(members)}名 を取得")

    if with_profile:
        print(f"プロフィール巡回を開始（{len(members)}件・約{len(members)*SLEEP/60:.0f}分）")
        for i, m in enumerate(members, 1):
            time.sleep(SLEEP)
            try:
                m.update(parse_profile(fetch(m["profileUrl"])))
            except Exception as e:
                print(f"NG  {m['name']}: {e}", file=sys.stderr)
                m.setdefault("groupFull", "")
                m.setdefault("electionCount", None)
                m.setdefault("electionYears", [])
                m.setdefault("firstElected", None)
                m.setdefault("committees", [])
            if i % 25 == 0:
                print(f"  {i}/{len(members)} 完了")
    else:
        for m in members:
            m.update({"groupFull": "", "electionCount": None, "electionYears": [],
                      "firstElected": None, "committees": []})

    members.sort(key=lambda m: m["id"])
    OUT.write_text(json.dumps({
        "meta": {"source": "参議院 議員一覧（50音順）", "house": "参",
                 "count": len(members), "listUrl": list_url,
                 "withProfile": with_profile},
        "members": members,
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n書き出し完了: {OUT}  ({len(members)}名)")


if __name__ == "__main__":
    main()
