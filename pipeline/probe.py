#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
kokkai_speech_probe_v1.py

国会会議録検索システム API（発言単位 /api/speech）の確認用プローブ。
複数議員について、指定期間の発言を全件ページングで取得し、以下を出力する:
  - 発言回数（総件数）
  - speakerRole（役割）の内訳   ← 質疑 / 答弁 などの切り分けに使う
  - nameOfMeeting（会議名）の上位 ← どの委員会で活動しているか
  - 所属会派・肩書きのバリエーション ← 名寄せの必要度を見る
  - サンプル1件の全フィールド          ← レスポンス構造の実物確認

API仕様上の制約に対応済み:
  - 1リクエスト最大100件 → nextRecordPosition でページング
  - 「一致する会議が1000件超」でエラー → 期間を月単位に自動分割して回避
  - 連続アクセス抑制 → 1リクエストごとに SLEEP 秒スリープ
  - 出典明記が利用条件（公開サイトに表示すること）

依存: requests のみ（pip install requests）
"""

import time
import sys
from collections import Counter
from datetime import date
from calendar import monthrange

import requests

# ── 設定 ────────────────────────────────────────────────
SPEAKERS = ["石破茂", "野田佳彦", "玉木雄一郎"]   # 確認したい議員（会派バラけて3人）
DATE_FROM = date(2024, 1, 1)
DATE_UNTIL = date(2024, 12, 31)
SLEEP = 3.0           # リクエスト間隔（秒）。仕様の「数秒空ける」に準拠
ENDPOINT = "https://kokkai.ndl.go.jp/api/speech"
TIMEOUT = 30
# ───────────────────────────────────────────────────────


def fetch_page(params):
    """1ページ取得してJSONを返す。"""
    r = requests.get(ENDPOINT, params=params, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()


def fetch_range(speaker, dfrom, duntil):
    """単一期間の全件を取得。会議1000件超エラーなら月分割して再帰。"""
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

        # APIエラー（会議1000件超など）の判定
        if "message" in data and "records" not in data:
            msg = str(data.get("message"))
            if "1000" in msg:
                # 期間を月単位に割って取り直す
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
    """期間を暦月で分割して取得（1000件超の回避用）。"""
    out = []
    y, m = dfrom.year, dfrom.month
    while (y, m) <= (duntil.year, duntil.month):
        m_start = date(y, m, 1)
        m_end = date(y, m, monthrange(y, m)[1])
        lo = max(m_start, dfrom)
        hi = min(m_end, duntil)
        out.extend(fetch_range(speaker, lo, hi))
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out


def summarize(speaker, recs):
    print("=" * 60)
    print(f"■ {speaker}  発言回数(総件数): {len(recs)}")
    if not recs:
        print("  （該当なし。表記揺れ・期間を確認）")
        return

    roles = Counter(r.get("speakerRole") or "(なし=質問者等)" for r in recs)
    print("  ● 役割(speakerRole)の内訳:")
    for k, v in roles.most_common():
        print(f"      {k}: {v}")

    meetings = Counter(r.get("nameOfMeeting", "") for r in recs)
    print("  ● 会議名 上位5:")
    for k, v in meetings.most_common(5):
        print(f"      {k}: {v}")

    groups = Counter(r.get("speakerGroup") or "(空)" for r in recs)
    print(f"  ● 所属会派の表記バリエーション: {dict(groups)}")
    positions = Counter(r.get("speakerPosition") or "(空)" for r in recs)
    print(f"  ● 肩書きのバリエーション: {dict(positions)}")

    total_chars = sum(len(r.get("speech", "")) for r in recs)
    print(f"  ● 発言総文字数: {total_chars:,}")

    print("  ● サンプル1件の全フィールド:")
    sample = recs[0]
    for k, v in sample.items():
        sv = v if not isinstance(v, str) else (v[:80] + "…" if len(v) > 80 else v)
        print(f"      {k}: {sv}")


def main():
    for sp in SPEAKERS:
        try:
            recs = fetch_range(sp, DATE_FROM, DATE_UNTIL)
            summarize(sp, recs)
        except Exception as e:
            print(f"!! {sp} 取得失敗: {e}", file=sys.stderr)
    print("=" * 60)
    print("出典: 国会会議録検索システム（国立国会図書館）")


if __name__ == "__main__":
    main()
