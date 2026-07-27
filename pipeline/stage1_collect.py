#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
stage1_collect.py

国会会議録検索システム API（発言単位 /api/speech）から、
members_seed.json に列挙した議員ごとの活動を集計し、
フロント（React）が読む src/data/members.json を生成する。

集計項目（議員ごと）:
  - speechCount  : 発言回数（総件数）
  - roleBreakdown: speakerRole の内訳（質疑/答弁/討論 など）
  - questionCount: うち質疑
  - answerCount  : うち答弁
  - charCount    : 発言総文字数
  - groups       : 確認できた所属会派（表記揺れがあれば複数入る → 名寄せの目印）
  - houses       : 確認できた院（衆/参）
  - topMeetings  : 主な会議名 上位5

API制約への対応:
  - 1リクエスト最大100件        → nextRecordPosition でページング
  - 会議1000件超でエラー(19017) → 期間を月単位に自動分割
  - 連続アクセス抑制            → 1リクエストごとに SLEEP 秒スリープ
  - 出典明記が利用条件          → meta.source に明記（フロントにも表示）

使い方:
  python stage1_collect.py
環境変数で期間を上書き可:
  DATE_FROM=2024-01-01 DATE_UNTIL=2024-12-31 python stage1_collect.py
"""

import json
import os
import sys
import time
from collections import Counter
from calendar import monthrange
from datetime import date, datetime
from pathlib import Path

import requests

# ── パス ────────────────────────────────────────────────
ROOT = Path(__file__).resolve().parent.parent
SEED_PATH = ROOT / "src" / "data" / "members_seed.json"
OUT_PATH = ROOT / "src" / "data" / "members.json"

# ── 設定 ────────────────────────────────────────────────
ENDPOINT = "https://kokkai.ndl.go.jp/api/speech"
SLEEP = float(os.environ.get("SLEEP", "3.0"))       # リクエスト間隔（秒）
TIMEOUT = 30
SOURCE = "国会会議録検索システム（国立国会図書館）"

def _parse_date(s, default):
    return datetime.strptime(s, "%Y-%m-%d").date() if s else default

DATE_FROM = _parse_date(os.environ.get("DATE_FROM"), date(2024, 1, 1))
DATE_UNTIL = _parse_date(os.environ.get("DATE_UNTIL"), date(2024, 12, 31))
# ───────────────────────────────────────────────────────


def fetch_page(params):
    r = requests.get(ENDPOINT, params=params, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()


def fetch_range(speaker, dfrom, duntil):
    """単一期間の全発言を取得。会議1000件超エラーなら月分割して取り直す。"""
    records = []
    start = 1
    while True:
        params = {
            "speaker": speaker,
            "from": dfrom.isoformat(),
            "until": duntil.isoformat(),
            "maximumRecords": 100,
            "startRecord": start,
            "recordPacking": "json",
        }
        data = fetch_page(params)

        if "message" in data and "speechRecord" not in data:
            msg = str(data.get("message"))
            if "1000" in msg:
                return fetch_by_month(speaker, dfrom, duntil)
            raise RuntimeError(f"API error for {speaker}: {msg}")

        records.extend(data.get("speechRecord", []))
        nxt = data.get("nextRecordPosition")
        time.sleep(SLEEP)
        if not nxt:
            break
        start = nxt
    return records


def fetch_by_month(speaker, dfrom, duntil):
    out = []
    y, m = dfrom.year, dfrom.month
    while (y, m) <= (duntil.year, duntil.month):
        lo = max(date(y, m, 1), dfrom)
        hi = min(date(y, m, monthrange(y, m)[1]), duntil)
        out.extend(fetch_range(speaker, lo, hi))
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out


def aggregate(recs):
    """発言レコード群を議員1人ぶんの集計に変換。"""
    roles = Counter((r.get("speakerRole") or "発言").strip() for r in recs)
    meetings = Counter(r.get("nameOfMeeting", "") for r in recs)
    groups = sorted({(r.get("speakerGroup") or "").strip() for r in recs} - {""})
    houses = sorted({(r.get("nameOfHouse") or "").strip() for r in recs} - {""})
    return {
        "collected": True,
        "speechCount": len(recs),
        "questionCount": roles.get("質疑", 0),
        "answerCount": roles.get("答弁", 0),
        "charCount": sum(len(r.get("speech", "")) for r in recs),
        "groups": groups,
        "houses": houses,
        "roleBreakdown": dict(roles.most_common()),
        "topMeetings": [{"name": k, "count": v} for k, v in meetings.most_common(5)],
    }


def empty_member():
    return {
        "collected": False, "speechCount": None, "questionCount": None,
        "answerCount": None, "charCount": None, "groups": [], "houses": [],
        "roleBreakdown": {}, "topMeetings": [],
    }


def main():
    seed = json.loads(SEED_PATH.read_text(encoding="utf-8"))
    members_in = seed.get("members", [])
    out_members = []

    for mem in members_in:
        name = mem["name"]
        rec = {"id": mem["id"], "name": name, "nameYomi": mem.get("nameYomi", "")}
        try:
            recs = fetch_range(name, DATE_FROM, DATE_UNTIL)
            rec.update(aggregate(recs))
            print(f"OK  {name}: {rec['speechCount']}件 "
                  f"(質疑{rec['questionCount']}/答弁{rec['answerCount']}) "
                  f"会派{rec['groups']}")
        except Exception as e:
            rec.update(empty_member())
            print(f"NG  {name}: {e}", file=sys.stderr)
        out_members.append(rec)

    result = {
        "meta": {
            "lastCollected": datetime.now().astimezone().isoformat(timespec="seconds"),
            "dateFrom": DATE_FROM.isoformat(),
            "dateUntil": DATE_UNTIL.isoformat(),
            "source": SOURCE,
        },
        "members": out_members,
    }
    OUT_PATH.write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"\n書き出し完了: {OUT_PATH}  ({len(out_members)}名)")


if __name__ == "__main__":
    main()
