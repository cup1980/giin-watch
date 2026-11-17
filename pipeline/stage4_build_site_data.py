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

【政府側（govSide）は比較の母集団から外す】
  大臣・副大臣・政務官は答弁する側で、質疑に立つ機会がそもそも無い。
  同期比較に含めると「質疑0回＝下位」と読めてしまい、中央値も不当に下がる。
  答弁が GOV_MIN_ANSWERS 回以上あり、かつ質疑より多い議員を政府側とみなして
  cohort / party の順位計算から除き、画面では「答弁側」と明示する。
  （役職名簿ではなく発言記録からの判定。期間の途中で就任・退任した議員は
    発言の多い側に寄る。）

【会派内での位置（partyPercentile）】
  質疑時間は会派の議席数に応じて配分され、野党に厚い。そのため当選回数だけで
  比べると「野党＝上位、与党＝下位」に固まる。同じ院・同じ会派の中での順位を
  併記して、配分の違いに左右されない見方を補う。

【会派の表示名（party）】
  衆参で略称が異なる同一政党を、表示・絞り込み用に揃える（group は原表記のまま残す）。
"""

import json
import re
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

SNAP_INDEX = DATA / "snapshots" / "index.json"

MIN_COHORT = 5        # 同期比較・会派内比較に必要な最小人数
GOV_MIN_ANSWERS = 5   # これ以上の答弁があり質疑より多ければ政府側とみなす

# 衆参で略称が異なる同一政党の表示名を揃える（左: 名簿の略称 → 右: 表示名）
PARTY_ALIAS = {"民主": "国民", "みら": "みらい", "無": "無所属"}



def _hira(s):
    return "".join(chr(ord(c) - 0x60) if "\u30a1" <= c <= "\u30f6" else c for c in s)


def disp_name(s, yomi=""):
    """表示用の氏名。姓と名の間は半角スペース1つ（名簿の原表記は全角スペース）。
    名簿で区切りが無い氏名（「こうらい啓一郎」など）は、よみの区切りから位置を推定する。
    推定できないもの（「蓮舫」「ラサール石井」など）はそのまま"""
    s = re.sub(r"[\s\u3000]+", " ", s or "").strip()
    if " " in s:
        return s
    parts = re.split(r"[\s\u3000]+", (yomi or "").strip())
    if len(parts) != 2:
        return s
    fam, giv = parts
    h = _hira(s)
    if h == fam + giv or h.startswith(fam):       # 全部かな、または姓がかな
        return f"{s[:len(fam)]} {s[len(fam):]}"
    if h.endswith(giv):                              # 名がかな・カナ
        return f"{s[:len(s) - len(giv)]} {s[len(s) - len(giv):]}"
    return s

def percentile_of(val, vals):
    """vals の中で val より小さい値の割合（0〜100）。"""
    n = len(vals)
    if n <= 1:
        return 50
    return round(sum(1 for v in vals if v < val) / (n - 1) * 100)


def load(p):
    if not p.exists():
        sys.exit(f"入力がありません: {p}")
    return json.loads(p.read_text(encoding="utf-8"))


def build_period(master, period, with_party=True):
    """1期間ぶんの議員データを組み立てる。"""
    sp = load(DATA / period["file"])
    stats = {m["id"]: m for m in sp["members"]}

    rows = []
    for m in master:
        s = stats.get(m["id"], {})
        q = s.get("questionCount", 0)
        a = s.get("answerCount", 0)
        p_ = s.get("procedureCount", 0)
        gov = a >= GOV_MIN_ANSWERS and a > q
        sittings = s.get("recentSittings")
        rows.append({
            "id": m["id"], "name": disp_name(m["name"], m.get("yomi", "")), "house": m["house"],
            "group": m["group"], "groupFull": m.get("groupFull", ""),
            "party": PARTY_ALIAS.get(m["group"], m["group"]),
            "govSide": gov,
            "district": m["district"], "districtType": m["districtType"],
            "electionCount": m["electionCount"],
            "firstElected": m.get("firstElected"),
            "committees": m.get("committees", []),
            "profileUrl": m.get("profileUrl", ""),
            # 院が公開している本名（通称と異なる場合のみ。現状は参議院の名簿だけが持つ）
            **({"realName": disp_name(m["realName"])} if m.get("realName") else {}),
            "questionCount": q, "answerCount": a, "procedureCount": p_,
            "questionChars": s.get("questionChars", 0),
            "meetings": s.get("meetings", []),
            "chairOf": s.get("chairOf", []),
            # 会議単位の明細があればそちらを使い、発言単位の明細は重複するので持たない
            "recentSittings": sittings,
            "recentQuestions": [] if sittings else s.get("recentQuestions", []),
            # 再収集後に入る指標（古い収集データでは None）
            "questionDays": s.get("questionDays"),
            "questionSittings": s.get("questionSittings"),
            "monthly": s.get("monthly"),
            "answerMonthly": s.get("answerMonthly"),
            # その期間に一切の記録が無い＝在職していなかった可能性が高い
            "active": (q + a + p_) > 0,
            # 未収集の指標（後のステージで埋める）
            "shitsumonCount": None, "lawProposalCount": None,
            "topics": None, "publicDistance": None,
            "cohortScore": None, "cohortPercentile": None,
            "cohortMedian": None, "cohortSize": None,
            "partyPercentile": None, "partyRank": None,
            "partyMedian": None, "partySize": None,
        })

    # ── 同期（同じ当選回数×同じ院）ごとに順位スコアを計算 ──
    cohorts = defaultdict(list)
    for r in rows:
        if r["active"] and not r["govSide"] and r["electionCount"] is not None:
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
            pctl = percentile_of(x["questionCount"], vals)
            x["cohortPercentile"] = pctl
            x["cohortScore"] = pctl * 2 - 100   # -100〜+100
            x["cohortMedian"] = round(med, 1)
            x["cohortSize"] = n

    # ── 同じ院・同じ会派の中での順位（質疑時間の配分差に左右されない見方） ──
    parties = defaultdict(list)
    for r in rows:
        # 無所属は会派ではないので、まとめて順位を付けない
        if r["active"] and not r["govSide"] and r["party"] != "無所属":
            parties[(r["house"], r["party"])].append(r)
    for members in parties.values():
        n = len(members)
        if not with_party or n < MIN_COHORT:
            continue
        vals = [x["questionCount"] for x in members]
        med = round(statistics.median(vals), 1)
        for x in members:
            x["partyPercentile"] = percentile_of(x["questionCount"], vals)
            x["partyRank"] = 1 + sum(1 for v in vals if v > x["questionCount"])
            x["partyMedian"] = med
            x["partySize"] = n

    return {
        "label": period["label"],
        "dateFrom": period["dateFrom"], "dateUntil": period["dateUntil"],
        "sessions": period.get("sessions", []),
        "totalRecords": period.get("totalRecords", 0),
        "collectedAt": period.get("collectedAt", ""),
        "activeCount": sum(1 for r in rows if r["active"]),
        "govSideCount": sum(1 for r in rows if r["govSide"]),
        "hasSittings": any(r["recentSittings"] for r in rows),
        "hasPartyRank": with_party,
        "formerMemberCount": len(sp.get("formerMembers", [])),
        # 会議（委員会等）ごとの集計。画面では一覧だけ同梱し、詳細は会議ページを開いたときに読む
        "committees": sp.get("committees", []),
        "cohorts": cohort_meta,
        "members": rows,
    }


def main():
    master = load(MASTER)["members"]
    index = load(INDEX)
    periods = index.get("periods", [])
    if not periods:
        sys.exit("収集済み期間がありません。先に collect-speech を実行してください。")

    # 会派内比較は最新の期間だけ。名簿は「現在の所属」なので、過去の期間に当てはめると
    # 当時は存在しなかった会派で順位を付けることになるため。
    newest = max(p["dateFrom"] for p in periods)
    built = [build_period(master, p, with_party=(p["dateFrom"] == newest)) for p in periods]
    # 新しい期間を既定表示にする
    built.sort(key=lambda x: x["dateFrom"], reverse=True)

    # 議員名簿の時点（月次スナップショットの最新日付。無ければ空）
    roster_as_of = ""
    if SNAP_INDEX.exists():
        try:
            snaps = json.loads(SNAP_INDEX.read_text(encoding="utf-8")).get("snapshots", [])
            roster_as_of = max((x.get("asOf", "") for x in snaps), default="")
        except Exception:
            pass

    OUT.write_text(json.dumps({
        "meta": {
            "rosterAsOf": roster_as_of,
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
