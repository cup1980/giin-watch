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

【同期乖離率】
  (その議員の質疑数 − 同じ当選回数の平均) ÷ 平均 × 100
  - 同期＝同じ当選回数かつ同じ院（衆参で会期・委員会構造が違うため）
  - 母集団が5人未満の場合は null（サンプル不足として画面では「—」表示）
  - 在職外とみられる議員（その期間に活動記録が全く無い）は母集団から除外する。
    含めると平均が押し下げられ、活動している議員の乖離率が実態より高く出るため。
"""

import json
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
            # その期間に一切の記録が無い＝在職していなかった可能性が高い
            "active": (q + a + p_) > 0,
            # 未収集の指標（後のステージで埋める）
            "shitsumonCount": None, "lawProposalCount": None,
            "topics": None, "publicDistance": None,
            "cohortDev": None, "cohortMean": None, "cohortSize": None,
        })

    # ── 同期（同じ当選回数×同じ院）ごとに乖離率を計算 ──
    cohorts = defaultdict(list)
    for r in rows:
        if r["active"] and r["electionCount"] is not None:
            cohorts[(r["house"], r["electionCount"])].append(r)

    cohort_meta = []
    for (house, ec), members in sorted(cohorts.items()):
        n = len(members)
        mean = sum(x["questionCount"] for x in members) / n
        cohort_meta.append({"house": house, "electionCount": ec, "size": n,
                            "mean": round(mean, 1), "comparable": n >= MIN_COHORT})
        if n < MIN_COHORT or mean <= 0:
            continue
        for x in members:
            x["cohortDev"] = round((x["questionCount"] - mean) / mean * 100)
            x["cohortMean"] = round(mean, 1)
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
        withdev = sum(1 for m in b["members"] if m["cohortDev"] is not None)
        print(f"\n■ {b['label']}（{b['dateFrom']}〜{b['dateUntil']}）")
        print(f"    活動記録あり: {b['activeCount']}名 / 元議員: {b['formerMemberCount']}名")
        print(f"    同期グループ: {len(b['cohorts'])}件（比較可能 {comparable}件）／乖離率算出: {withdev}名")
        top = sorted(b["members"], key=lambda m: -m["questionCount"])[:3]
        for t in top:
            dev = f"{t['cohortDev']:+d}%" if t["cohortDev"] is not None else "—"
            print(f"    質疑{t['questionCount']:>4}  {t['name']}（{t['house']}・{t['group']}・{t['electionCount']}回）同期乖離 {dev}")
    print(f"\n書き出し完了: {OUT}")


if __name__ == "__main__":
    main()
