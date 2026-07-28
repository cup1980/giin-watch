#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
stage3_name_match_probe.py

【目的】本収集の前に、会議録APIの「発言者名」が議員マスタと突き合わせ可能かを実測する。

ここが一致しないと発言データが議員に紐づかず、プロジェクトの根幹が成立しない。
712名 × 本収集を回す前に、少量のサンプルで以下を確かめる。

  1. 発言者名の表記が nameKey（空白除去）で一致するか
  2. 会議録側の会派表記が、名簿とどう対応しているか
  3. 議員以外の発言者（政府参考人・官僚など）を確実に除外できるか
  4. speakerPosition で質疑側／答弁側を分けられるか

【v1 の実測で判明した修正点】
  (a) nameOfHouse は「会議が開かれた院」であり発言者の所属院ではない。
      例: 衆院議員の茂木敏充が外務大臣として参議院の会議に出ると nameOfHouse=参議院。
      さらに両院協議会等では「両院」になる。
      → 院を結合キーに使うのは誤り。氏名のみで突合し、同姓同名だけ会派で判別する。
  (b) speakerRole はほぼ空（参考人のみ付与）で質疑／答弁の判別に使えない。
      → speakerPosition（肩書き）の有無で判定する。
         肩書きあり（内閣総理大臣・外務大臣・政務官など）＝答弁側、
         空＝質疑側（平場の議員）。
  (c) 議員以外（官僚・参考人）は肩書きの語では取りこぼす。
      → speakerGroup（会派）が空であることを判別軸にする。
         議員は無所属でも会派欄が埋まる。「会議録情報」等のメタ行も同時に除外できる。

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

# 会議録の院名 → 名簿の house 表記（参考表示用。結合キーには使わない）
HOUSE_MAP = {"衆議院": "衆", "参議院": "参", "両院": "両院"}

# 人物ではないレコード（会議録のメタ行など）
NON_PERSON = {"会議録情報", "会議録情報等"}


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

    # 氏名のみを主キーにする（院は会議の開催院であり所属院ではないため使えない）
    by_name = defaultdict(list)
    for m in master:
        by_name[m["nameKey"]].append(m)
    dup_keys = {k for k, v in by_name.items() if len(v) > 1}

    print(f"議員マスタ: {len(master)}名 / 氏名キー: {len(by_name)}件 / 同姓同名: {sorted(dup_keys)}")
    print(f"発言サンプル取得: {DATE_FROM} 〜 {DATE_UNTIL}（上限{MAX_RECORDS}件）")
    recs = collect()
    print(f"取得完了: {len(recs)}件\n")

    matched, unmatched = Counter(), Counter()
    unmatched_detail = {}
    house_counter = Counter()
    group_pairs = Counter()      # (名簿の会派, 会議録の会派)
    role_counter = Counter()
    ambiguous = []               # 同姓同名を会派で解決した例
    nonmember_recs = 0           # 議員以外（会派が空）の発言数
    position_counter = Counter() # 議員の肩書き分布（質疑／答弁の判定材料）
    q_a = Counter()              # 質疑側／答弁側の内訳
    # 議事進行（委員長・議長）の検出用：会議ごとの発言者別に「回数」と「本文長」を集める
    per_meeting = defaultdict(list)   # (会議, 発言者) -> [本文長, ...]
    short_samples = []                # 短い発言のサンプル

    for r in recs:
        raw = r.get("speaker", "")
        key = norm_name(raw)
        group_api = (r.get("speakerGroup") or "").strip()
        position = (r.get("speakerPosition") or "").strip()
        role = (r.get("speakerRole") or "").strip()
        role_counter[role or "(なし)"] += 1
        house_counter[r.get("nameOfHouse", "")] += 1

        # 議員以外の判定：会派が空、または人物でないメタ行
        if not group_api or raw in NON_PERSON:
            nonmember_recs += 1
            continue

        cands = by_name.get(key, [])
        m = None
        if len(cands) == 1:
            m = cands[0]
        elif len(cands) > 1:
            # 同姓同名は会派で判別（略称と会議録の正式名の包含関係で照合）
            for c in cands:
                if c["group"] and (c["group"] in group_api or group_api.startswith(c["group"])):
                    m = c
                    break
            m = m or cands[0]
            ambiguous.append({"name": raw, "apiGroup": group_api, "resolvedId": m["id"]})

        if m:
            matched[key] += 1
            group_pairs[(m["group"], group_api)] += 1
            position_counter[position or "(空＝質疑側)"] += 1
            q_a["答弁側（肩書きあり）" if position else "質疑側（肩書きなし）"] += 1
            body = (r.get("speech") or "").strip()
            per_meeting[(r.get("issueID") or r.get("nameOfMeeting", ""), key)].append(len(body))
            if not position and len(body) < 60:
                short_samples.append({"speaker": raw, "meeting": r.get("nameOfMeeting", ""),
                                      "len": len(body), "text": body[:70]})
        else:
            unmatched[key] += 1
            if key not in unmatched_detail:
                unmatched_detail[key] = {
                    "speaker": raw, "house": r.get("nameOfHouse", ""),
                    "group": group_api, "position": position,
                    "role": role, "meeting": r.get("nameOfMeeting", ""),
                }

    member_recs = sum(matched.values()) + sum(unmatched.values())
    rate = (sum(matched.values()) / member_recs * 100) if member_recs else 0
    needs_check = [(k, c, unmatched_detail[k]) for k, c in unmatched.most_common()]

    print("=" * 64)
    print(f"■ 全{len(recs)}件のうち 議員以外（会派が空・メタ行）: {nonmember_recs}件 → 除外")
    print(f"■ 議員とみられる発言: {member_recs}件")
    print(f"■ マッチ率: {rate:.1f}%  （一致 {sum(matched.values())} / 議員発言 {member_recs}）  ★100%が目標")
    print(f"■ ユニーク発言者: 一致 {len(matched)}名 / 未一致 {len(unmatched)}名")
    print(f"■ 院の内訳（会議の開催院。所属院ではない）: {dict(house_counter)}")
    print(f"■ speakerRole の内訳（ほぼ空＝判別に使えない）: {dict(role_counter.most_common(5))}")

    print(f"\n■ 未一致（要調査＝表記ゆれの可能性）: {len(needs_check)}名  ★ここが0なら名寄せ成功")
    for k, cnt, d in needs_check[:20]:
        print(f"    {d['speaker']}（{d['house']}／{d['group']}／{d['position']}）{cnt}件")

    print(f"\n■ 同姓同名を会派で判別: {len(ambiguous)}件")
    for a in ambiguous[:5]:
        print(f"    {a['name']}（{a['apiGroup']}）→ {a['resolvedId']}")

    # ── 議事進行（委員長・議長）の検出診断 ──
    # 同一会議で「発言回数が多く」「1回あたりが極端に短い」発言者は議事進行役の可能性が高い
    import statistics
    suspects = []
    for (meeting, key), lens in per_meeting.items():
        if len(lens) >= 5 and statistics.median(lens) < 60:
            suspects.append((key, meeting, len(lens), int(statistics.median(lens)), sum(lens)))
    suspects.sort(key=lambda x: -x[2])

    print(f"\n■ 議事進行役とみられる発言者（同一会議で5回以上かつ本文中央値60字未満）: {len(suspects)}件")
    for key, meeting, cnt, med, tot in suspects[:10]:
        print(f"    {key}／{meeting}: {cnt}回・中央値{med}字")

    print(f"\n■ 短い発言のサンプル（肩書きなし・60字未満）: {len(short_samples)}件中 上位10")
    for x in short_samples[:10]:
        print(f"    {x['speaker']}（{x['meeting']}／{x['len']}字）: {x['text']}")

    all_lens = [l for lens in per_meeting.values() for l in lens]
    if all_lens:
        all_lens.sort()
        q = lambda p: all_lens[int(len(all_lens) * p)]
        print(f"\n■ 発言本文長の分布: 最小{all_lens[0]} / 25%={q(.25)} / 中央={q(.5)} / 75%={q(.75)} / 最大{all_lens[-1]}")
        print(f"■ 60字未満の発言: {sum(1 for l in all_lens if l < 60)}件 / {len(all_lens)}件")

    print(f"\n■ 質疑／答弁の判定（speakerPosition の有無）: {dict(q_a)}")
    print("■ 肩書きの内訳 上位12:")
    for pos, cnt in position_counter.most_common(12):
        print(f"    {pos}: {cnt}件")

    print("\n■ 会派表記の対応（名簿 → 会議録）:")
    seen = set()
    for (g_master, g_api), cnt in group_pairs.most_common(30):
        if g_master in seen:
            continue
        seen.add(g_master)
        print(f"    {g_master or '(空)'}  →  {g_api or '(空)'}   ({cnt}件)")

    OUT.write_text(json.dumps({
        "meta": {"dateFrom": DATE_FROM, "dateUntil": DATE_UNTIL,
                 "records": len(recs), "nonMemberRecords": nonmember_recs,
                 "memberRecords": member_recs, "matchRate": round(rate, 1)},
        "unmatchedNeedsCheck": [{"key": k, "count": c, **d} for k, c, d in needs_check],
        "positionBreakdown": dict(position_counter.most_common()),
        "procedureSuspects": [{"speaker": k, "meeting": mt, "count": c, "medianLen": md}
                              for k, mt, c, md, _ in suspects],
        "shortSpeechSamples": short_samples[:50],
        "groupMapping": [{"master": a, "api": b, "count": c} for (a, b), c in group_pairs.most_common()],
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nレポート出力: {OUT}")


if __name__ == "__main__":
    main()
