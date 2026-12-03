#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
stage2_merge_roster.py

衆院・参院の名簿を統合し、全ソースの結合軸となる議員マスタを作る。

入力:
  src/data/members_shugiin.json  （stage2_shugiin_roster.py の出力・465名）
  src/data/members_sangiin.json  （stage2_sangiin_roster.py の出力・247名）
出力:
  src/data/members_master.json

主な処理:
  1. 共通スキーマへの正規化（衆参で持っている項目が違うため欠損はNoneで揃える）
  2. 委員会名と役職の分離
       "予算委員会（理）" → {"name": "予算委員会", "role": "理"}
     役職（委員長・理事）は発言機会に構造的に効くため、後の補正に使えるよう分けて持つ。
     ※衆院名簿には委員会情報が無いため、衆院は空リストになる。
  3. 同姓同名の検出
     会議録API等の外部ソースは氏名文字列でしか突き合わせられないため、
     nameKey が衝突する議員を洗い出して警告する（名寄せの要注意リスト）。
  4. 会派表記の一覧化（衆参で略称体系が異なるので、対応表作成の材料として出力）

共通スキーマ:
  id            : "shu-001" / "san-7007006"
  house         : "衆" / "参"
  name, nameKey, yomi, realName
  group         : 会派略称（各院の一覧表記）
  groupFull     : 正式会派名（参院のみ。衆院は ""）
  district, districtType
  electionCount : 当選回数（※各院での回数。衆院は他院歴が electionNote に入る）
  electionNote  : 例 "参2"（衆院のみ）
  electionYears : 当選年リスト（参院のみ）
  firstElected  : 初当選年（参院のみ。衆院は None）
  termEnd       : 任期満了日（参院のみ）
  committees    : [{"name": ..., "role": ...}]（参院のみ）
  profileUrl

依存: 標準ライブラリのみ
"""

import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "src" / "data"
SHU = DATA / "members_shugiin.json"
SAN = DATA / "members_sangiin.json"
OUT = DATA / "members_master.json"

# 委員会名末尾の役職括弧を分離する
ROLE_RE = re.compile(r"^(?P<name>.+?)[（(](?P<role>[^）)]{1,6})[）)]$")


def split_committee(s):
    """'予算委員会（理）' → {'name': '予算委員会', 'role': '理'}"""
    s = (s or "").strip()
    m = ROLE_RE.match(s)
    if m:
        return {"name": m.group("name").strip(), "role": m.group("role").strip()}
    return {"name": s, "role": ""}


def load(path):
    if not path.exists():
        sys.exit(f"入力が見つかりません: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def norm_shu(m):
    return {
        "id": m["id"], "house": "衆",
        "name": m["name"], "nameKey": m["nameKey"], "yomi": m.get("yomi", ""),
        "realName": "",
        "group": m.get("group", ""), "groupFull": "",
        "district": m.get("district", ""), "districtType": m.get("districtType", ""),
        "electionCount": m.get("electionCount"),
        "electionNote": m.get("electionNote", ""),
        "electionYears": [], "firstElected": None, "termEnd": "",
        "committees": [],   # 衆院名簿には委員会情報が無い
        "post": m.get("post", ""),
        "profileUrl": m.get("profileUrl", ""),
    }


def norm_san(m):
    return {
        "id": m["id"], "house": "参",
        "name": m["name"], "nameKey": m["nameKey"], "yomi": m.get("yomi", ""),
        "realName": m.get("realName", ""),
        "group": m.get("group", ""), "groupFull": m.get("groupFull", ""),
        "district": m.get("district", ""), "districtType": m.get("districtType", ""),
        "electionCount": m.get("electionCount"),
        "electionNote": "",
        "electionYears": m.get("electionYears", []),
        "firstElected": m.get("firstElected"),
        "termEnd": m.get("termEnd", ""),
        "committees": [split_committee(c) for c in m.get("committees", [])],
        "post": m.get("post", ""),
        "profileUrl": m.get("profileUrl", ""),
    }


def main():
    shu = load(SHU)
    san = load(SAN)
    members = [norm_shu(m) for m in shu["members"]] + [norm_san(m) for m in san["members"]]
    members.sort(key=lambda m: (m["house"], m["id"]))

    # ── 同姓同名の検出（名寄せの要注意リスト） ──
    by_key = defaultdict(list)
    for m in members:
        by_key[m["nameKey"]].append(m)
    dups = {k: v for k, v in by_key.items() if len(v) > 1}

    # ── 会派表記の一覧（衆参で体系が違うため対応表作成の材料） ──
    groups = {"衆": Counter(), "参": Counter()}
    for m in members:
        groups[m["house"]][m["group"]] += 1

    # ── 委員会の実数（役職を除いたユニーク名） ──
    comm_names = sorted({c["name"] for m in members for c in m["committees"]})
    roles = Counter(c["role"] for m in members for c in m["committees"] if c["role"])

    result = {
        "meta": {
            "count": len(members),
            "countByHouse": {"衆": sum(1 for m in members if m["house"] == "衆"),
                             "参": sum(1 for m in members if m["house"] == "参")},
            "duplicateNameKeys": sorted(dups.keys()),
            "sources": ["衆議院 議員一覧", "参議院 議員一覧（50音順）＋議員個人ページ"],
        },
        "members": members,
    }
    OUT.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

    # ── レポート ──
    print(f"統合完了: {len(members)}名 "
          f"（衆 {result['meta']['countByHouse']['衆']} / 参 {result['meta']['countByHouse']['参']}）")
    print(f"\n■ 同姓同名（nameKey衝突）: {len(dups)}件")
    for k, v in sorted(dups.items()):
        print(f"    {k}: " + " / ".join(f"{x['house']}・{x['group']}・{x['district']}({x['id']})" for x in v))
    print(f"\n■ 会派表記（衆）: {dict(groups['衆'].most_common())}")
    print(f"■ 会派表記（参）: {dict(groups['参'].most_common())}")
    print(f"\n■ 委員会ユニーク数（役職除去後）: {len(comm_names)}")
    print(f"■ 役職の内訳: {dict(roles.most_common())}")
    print(f"\n書き出し完了: {OUT}")


if __name__ == "__main__":
    main()
