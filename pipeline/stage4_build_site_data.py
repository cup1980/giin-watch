#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
stage4_build_site_data.py

議員マスタと期間別の発言集計を突合し、画面がそのまま読める1ファイルを作る。
計算はここで済ませ、フロントは表示に専念する（最高裁プロジェクトと同じ方針）。

入力:
  src/data/members_master.json          統合マスタ 712名
  src/data/speech_index.json            収集済み期間の目次
  src/data/speech/speech_*.json         期間別の発言集計
出力:
  src/data/site_data.json

【期間をまたいだ比較はしない】
  2026年2月の衆院選で顔ぶれが変わったため、2025年に在職していない議員がいる。
  期間を混ぜると新人が一方的に不利になるので、集計・乖離率は必ず期間内で完結させる。

【同期内スコア（cohortScore）】
  同じ当選回数・同じ院の中での質疑数の順位を -100〜+100 に正規化した値。
      パーセンタイル(0〜100) × 2 − 100
  中央値の議員が 0、最も多い議員が +100、最も少ない議員が -100。

  ※当初は乖離率（(質疑数−平均)÷平均×100）で設計したが、実データで破綻した。
    質疑数は「大量に質疑する少数」と「ほとんどしない多数」に分かれる歪んだ分布で、
    衆・当選10回では平均59.6に対し最大478 → +702% となった。
    基準を中央値にすると更に悪化する（中央値が平均より小さいため）。
    割り算による指標では上限を制御できないため、順位ベースに変更した。
    上下対称で外れ値に強く、バーの長さが釣り合う。

  - 突出した活動量は +100 で頭打ちになるため、実数（questionCount）と
    同期の中央値（cohortMedian）を併記して画面で補う。
  - 母集団が5人未満なら null（画面では「—」表示）
  - その期間に活動記録が全く無い議員は母集団から除外する。
    含めると分布が押し下げられ、活動している議員の順位が実態より高く出るため。
"""

import json
import statistics
import sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "src" / "data"
MASTER = DATA / "members_master.json"
INDEX = DATA / "speech_index.json"
OUT = DATA / "site_data.json"

MIN_COHORT = 5   # 同期比較に必要な最小人数


def load(p):
    if not p.exists():
        sys.exit(f"入力がありません: {p}")
    return json.loads(p.read_text(encoding="utf-8"))


def build_period(master, period):
    """1期間ぶんの議員データを組み立てる。"""
    sp = load(DATA / period["file"])
    stats = {m["id"]: m for m in sp["members"]}

    rows = []
    for m in master:
        s = stats.get(m["id"], {})
        q = s.get("questionCount", 0)
        a = s.get("answerCount", 0)
        p_ = s.get("procedureCount", 0)
        rows.append({
            "id": m["id"], "name": m["name"], "house": m["house"],
            "group": m["group"], "groupFull": m.get("groupFull", ""),
            "district": m["district"], "districtType": m["districtType"],
            "electionCount": m["electionCount"],
            "firstElected": m.get("firstElected"),
            "committees": m.get("committees", []),
            "profileUrl": m.get("profileUrl", ""),
            "questionCount": q, "answerCount": a, "procedureCount": p_,
            "questionChars": s.get("questionChars", 0),
            "meetings": s.get("meetings", []),
            "chairOf": s.get("chairOf", []),
            "recentQuestions": s.get("recentQuestions", []),
            # その期間に一切の記録が無い＝在職していなかった可能性が高い
            "active": (q + a + p_) > 0,
            # 未収集の指標（後のステージで埋める）
            "shitsumonCount": None, "lawProposalCount": None,
            "topics": None, "publicDistance": None,
            "cohortScore": None, "cohortPercentile": None,
            "cohortMedian": None, "cohortSize": None,
        })

    # ── 同期（同じ当選回数×同じ院）ごとに順位スコアを計算 ──
    cohorts = defaultdict(list)
    for r in rows:
        if r["active"] and r["electionCount"] is not None:
            cohorts[(r["house"], r["electionCount"])].append(r)

    cohort_meta = []
    for (house, ec), members in sorted(cohorts.items()):
        n = len(members)
        vals = [x["questionCount"] for x in members]
        med = statistics.median(vals)
        cohort_meta.append({
            "house": house, "electionCount": ec, "size": n,
            "median": round(med, 1), "mean": round(sum(vals) / n, 1),
            "max": max(vals), "min": min(vals),
            "comparable": n >= MIN_COHORT,
        })
        if n < MIN_COHORT:
            continue
        for x in members:
            below = sum(1 for v in vals if v < x["questionCount"])
            pctl = round(below / (n - 1) * 100) if n > 1 else 50
            x["cohortPercentile"] = pctl
            x["cohortScore"] = pctl * 2 - 100   # -100〜+100
            x["cohortMedian"] = round(med, 1)
            x["cohortSize"] = n

    return {
        "label": period["label"],
        "dateFrom": period["dateFrom"], "dateUntil": period["dateUntil"],
        "sessions": period.get("sessions", []),
        "totalRecords": period.get("totalRecords", 0),
        "collectedAt": period.get("collectedAt", ""),
        "activeCount": sum(1 for r in rows if r["active"]),
        "formerMemberCount": len(sp.get("formerMembers", [])),
        "cohorts": cohort_meta,
        "members": rows,
    }


def main():
    master = load(MASTER)["members"]
    index = load(INDEX)
    periods = index.get("periods", [])
    if not periods:
        sys.exit("収集済み期間がありません。先に collect-speech を実行してください。")

    built = [build_period(master, p) for p in periods]
    # 新しい期間を既定表示にする
    built.sort(key=lambda x: x["dateFrom"], reverse=True)

    OUT.write_text(json.dumps({
        "meta": {
            "builtAt": datetime.now().astimezone().isoformat(timespec="seconds"),
            "memberCount": len(master),
            "defaultPeriod": built[0]["label"],
            "sources": [
                "国会会議録検索システム（国立国会図書館）",
                "衆議院 議員一覧", "参議院 議員一覧",
            ],
            "notes": "期間をまたいだ比較はしない（2026年2月の衆院選で構成が変わったため）",
        },
        "periods": built,
    }, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"議員マスタ: {len(master)}名 / 期間: {len(built)}件")
    for b in built:
        comparable = sum(1 for c in b["cohorts"] if c["comparable"])
        withsc = sum(1 for m in b["members"] if m["cohortScore"] is not None)
        print(f"\n■ {b['label']}（{b['dateFrom']}〜{b['dateUntil']}）")
        print(f"    活動記録あり: {b['activeCount']}名 / 元議員: {b['formerMemberCount']}名")
        print(f"    同期グループ: {len(b['cohorts'])}件（比較可能 {comparable}件）／スコア算出: {withsc}名")
        top = sorted(b["members"], key=lambda m: -m["questionCount"])[:3]
        for t in top:
            sc = f"{t['cohortScore']:+d}" if t["cohortScore"] is not None else "—"
            print(f"    質疑{t['questionCount']:>4}  {t['name']}（{t['house']}・{t['group']}・{t['electionCount']}回）"
                  f"同期中央値{t['cohortMedian']} スコア{sc}")
        big = [c for c in b["cohorts"] if c["comparable"]][:4]
        for c in big:
            print(f"    ［{c['house']}・当選{c['electionCount']}回 n={c['size']}］"
                  f"中央値{c['median']} 平均{c['mean']} 最大{c['max']}")
    print(f"\n書き出し完了: {OUT}")


if __name__ == "__main__":
    main()
