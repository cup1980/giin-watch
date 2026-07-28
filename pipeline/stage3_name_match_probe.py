#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
stage3_name_match_probe.py

【目的】本収集の前に、会議録APIの「発言者名」が議員マスタと突き合わせ可能かを実測する。

ここが一致しないと発言データが議員に紐づかず、プロジェクトの根幹が成立しない。
712名 × 本収集を回す前に、少量のサンプルで以下を確かめる。

  1. 発言者名の表記が nameKey（空白除去）で一致するか
  2. 会議録側の院名・会派表記が、名簿とどう対応しているか
  3. 議員以外の発言者（大臣・政府参考人・委員長など）がどの程度混ざるか
  4. 同姓同名（鬼木誠）が院で正しく判別できるか

【名寄せキー】(nameKey, house)
  統合マスタ712名で唯一の同姓同名（鬼木誠）が衆・参にまたがるため、
  氏名だけでは不足だが、院を足せば一意になることを確認済み。

使い方（既定は直近14日間の全発言をサンプル取得）:
    python stage3_name_match_probe.py
期間を指定する場合:
    DATE_FROM=2026-05-01 DATE_UNTIL=2026-05-14 python stage3_name_match_probe.py
取得上限（安全弁・既定1500件）:
    MAX_RECORDS=3000 python stage3_name_match_probe.py

依存: requests
"""

import json
import os
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
MASTER = ROOT / "src" / "data" / "members_master.json"
OUT = ROOT / "src" / "data" / "name_match_report.json"

ENDPOINT = "https://kokkai.ndl.go.jp/api/speech"
SLEEP = float(os.environ.get("SLEEP", "3.0"))
TIMEOUT = 30
MAX_RECORDS = int(os.environ.get("MAX_RECORDS", "1500"))

_today = date.today()
DATE_FROM = os.environ.get("DATE_FROM") or (_today - timedelta(days=14)).isoformat()
DATE_UNTIL = os.environ.get("DATE_UNTIL") or _today.isoformat()

# 会議録の院名 → 名簿の house 表記
HOUSE_MAP = {"衆議院": "衆", "参議院": "参"}

# 議員以外とみなす肩書き・役割の手がかり
NON_MEMBER_HINTS = ("参考人", "公述人", "証人", "内閣官房", "政府参考人", "説明員", "局長", "審議官", "次長")


def norm_name(s):
    """氏名の正規化。全角/半角空白を除去し NFKC 統一。名簿の nameKey と同じ規則。"""
    s = unicodedata.normalize("NFKC", s or "")
    return re.sub(r"\s+", "", s).strip()


def fetch_page(start):
    params = {
        "from": DATE_FROM, "until": DATE_UNTIL,
        "maximumRecords": 100, "startRecord": start, "recordPacking": "json",
    }
    r = requests.get(ENDPOINT, params=params, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()


def collect():
    """期間内の発言をサンプル取得（MAX_RECORDS まで）。"""
    recs, start = [], 1
    while len(recs) < MAX_RECORDS:
        data = fetch_page(start)
        if "speechRecord" not in data:
            msg = str(data.get("message", data))
            raise RuntimeError(f"API error: {msg}")
        recs.extend(data["speechRecord"])
        nxt = data.get("nextRecordPosition")
        print(f"  取得 {len(recs)}件 …")
        time.sleep(SLEEP)
        if not nxt:
            break
        start = nxt
    return recs[:MAX_RECORDS]


def main():
    if not MASTER.exists():
        sys.exit(f"議員マスタが見つかりません: {MASTER}\n先に stage2_merge_roster.py を実行してください。")
    master = json.loads(MASTER.read_text(encoding="utf-8"))["members"]

    # (nameKey, house) → 議員。これが名寄せの主キー。
    index = {(m["nameKey"], m["house"]): m for m in master}
    by_name_only = defaultdict(list)
    for m in master:
        by_name_only[m["nameKey"]].append(m)

    print(f"議員マスタ: {len(master)}名 / 索引キー: {len(index)}件")
    print(f"発言サンプル取得: {DATE_FROM} 〜 {DATE_UNTIL}（上限{MAX_RECORDS}件）")
    recs = collect()
    print(f"取得完了: {len(recs)}件\n")

    matched, unmatched = Counter(), Counter()
    unmatched_detail = {}
    house_counter = Counter()
    group_pairs = Counter()      # (名簿の会派, 会議録の会派)
    role_counter = Counter()
    ambiguous = []               # 氏名だけでは一意にならなかった例

    for r in recs:
        raw = r.get("speaker", "")
        house = HOUSE_MAP.get(r.get("nameOfHouse", ""), r.get("nameOfHouse", ""))
        key = norm_name(raw)
        role = (r.get("speakerRole") or "").strip()
        role_counter[role or "(なし)"] += 1
        house_counter[r.get("nameOfHouse", "")] += 1

        m = index.get((key, house))
        if m:
            matched[key] += 1
            group_pairs[(m["group"], (r.get("speakerGroup") or "").strip())] += 1
            if len(by_name_only.get(key, [])) > 1:
                ambiguous.append({"name": raw, "house": house, "resolvedId": m["id"]})
        else:
            unmatched[key] += 1
            if key not in unmatched_detail:
                unmatched_detail[key] = {
                    "speaker": raw, "house": r.get("nameOfHouse", ""),
                    "group": r.get("speakerGroup", ""), "position": r.get("speakerPosition", ""),
                    "role": role, "meeting": r.get("nameOfMeeting", ""),
                }

    total = sum(matched.values()) + sum(unmatched.values())
    rate = (sum(matched.values()) / total * 100) if total else 0

    # 未マッチを「議員以外っぽい」と「要調査」に仕分け
    likely_non_member, needs_check = [], []
    for k, cnt in unmatched.most_common():
        d = unmatched_detail[k]
        blob = f"{d['position']} {d['role']} {d['speaker']}"
        (likely_non_member if any(h in blob for h in NON_MEMBER_HINTS) else needs_check).append((k, cnt, d))

    print("=" * 64)
    print(f"■ 発言者マッチ率: {rate:.1f}%  （一致 {sum(matched.values())} / 全 {total}）")
    print(f"■ ユニーク発言者: 一致 {len(matched)}名 / 未一致 {len(unmatched)}名")
    print(f"■ 院の内訳: {dict(house_counter)}")
    print(f"■ 役割の内訳: {dict(role_counter.most_common(8))}")

    print(f"\n■ 未一致（議員以外とみられる）: {len(likely_non_member)}名")
    for k, cnt, d in likely_non_member[:8]:
        print(f"    {d['speaker']}（{d['position']}／{d['role']}）{cnt}件")

    print(f"\n■ 未一致（要調査＝表記ゆれの可能性）: {len(needs_check)}名  ★ここが重要")
    for k, cnt, d in needs_check[:20]:
        print(f"    {d['speaker']}（{d['house']}／{d['group']}／{d['position']}／{d['role']}）{cnt}件")

    print(f"\n■ 同姓同名の判別: {len(ambiguous)}件")
    for a in ambiguous[:5]:
        print(f"    {a['name']}（{a['house']}）→ {a['resolvedId']} に解決")

    print("\n■ 会派表記の対応（名簿 → 会議録）:")
    seen = set()
    for (g_master, g_api), cnt in group_pairs.most_common(30):
        if g_master in seen:
            continue
        seen.add(g_master)
        print(f"    {g_master or '(空)'}  →  {g_api or '(空)'}   ({cnt}件)")

    OUT.write_text(json.dumps({
        "meta": {"dateFrom": DATE_FROM, "dateUntil": DATE_UNTIL,
                 "records": len(recs), "matchRate": round(rate, 1)},
        "unmatchedNeedsCheck": [{"key": k, "count": c, **d} for k, c, d in needs_check],
        "unmatchedLikelyNonMember": [{"key": k, "count": c, **d} for k, c, d in likely_non_member],
        "groupMapping": [{"master": a, "api": b, "count": c} for (a, b), c in group_pairs.most_common()],
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nレポート出力: {OUT}")


if __name__ == "__main__":
    main()
