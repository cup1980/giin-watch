#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
archive_site_data.py

画面用データ（site_data.json）の「時点アーカイブ」を保存する。
名簿のスナップショット（snapshot_roster.py）は氏名・会派だけを残すが、
こちらは順位・発言数まで含めた「その時点の画面」を再現できる形で残す。

出力:
  src/data/archive/YYYY-MM-DD/site_data.json  … その時点の画面用データ（軽量化済み）
  src/data/archive/index.json                 … 保存済み時点の目次（新しい順）

【軽量化】質疑の抜粋（recentQuestions / recentSittings）は落とす。
  抜粋は発言そのものの記録で、時点が変わっても内容は同じ（最新版で読める）。
  時点で変わるのは名簿・会派・順位なので、そこだけを残す。
  1時点あたり約12MB → 1MB未満になり、毎月増やしてもリポジトリが膨らまない。

使い方:
  python pipeline/archive_site_data.py                      … 今日(JST)の日付で保存
  python pipeline/archive_site_data.py --as-of 2026-07-28   … 日付を指定
  python pipeline/archive_site_data.py --as-of 2026-07-28 --src /tmp/old_site_data.json
                                                            … 過去の site_data を取り込む
  同じ日付が既にある場合は上書きしない（--force で上書き）。
"""
import argparse, datetime, json, pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "src" / "data"
SRC = DATA / "site_data.json"
ARCH = DATA / "archive"
INDEX = ARCH / "index.json"
JST = datetime.timezone(datetime.timedelta(hours=9))

DROP = ("recentQuestions", "recentSittings")   # 抜粋は持たない


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--as-of", default=datetime.datetime.now(JST).strftime("%Y-%m-%d"))
    ap.add_argument("--src", default=str(SRC))
    ap.add_argument("--note", default="")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    datetime.date.fromisoformat(a.as_of)  # 形式チェック

    d = json.loads(pathlib.Path(a.src).read_text(encoding="utf-8"))
    periods = d.get("periods", [])
    if not periods or len(periods[0].get("members", [])) < 650:
        sys.exit("NG: site_data が不完全です。アーカイブを作りません")

    for p in periods:
        p.pop("committees", None)  # 会議ページは最新・過去の期間だけで出す（アーカイブには持たない）
        for m in p["members"]:
            for k in DROP:
                m.pop(k, None)
    d["meta"]["archivedAsOf"] = a.as_of
    d["meta"]["rosterAsOf"] = a.as_of

    out = ARCH / a.as_of / "site_data.json"
    if out.exists() and not a.force:
        print(f"{a.as_of} は保存済み。スキップ（上書きは --force）")
    else:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"保存: {out.relative_to(ROOT)}（{len(periods[0]['members'])}名・{out.stat().st_size // 1024}KB）")

    entry = {
        "asOf": a.as_of,
        "memberCount": len(periods[0]["members"]),
        "periods": [p["label"] for p in periods],
        # 時点の切替を有効にする期間（この時点で最も新しい期間）の開始日
        "currentFrom": max(p["dateFrom"] for p in periods),
        "builtAt": d["meta"].get("builtAt", ""),
        "note": a.note,
    }
    idx = json.loads(INDEX.read_text(encoding="utf-8")) if INDEX.exists() else {"archives": []}
    old = next((s for s in idx["archives"] if s["asOf"] == a.as_of), None)
    if old and not a.force:
        entry = old
    idx["archives"] = [s for s in idx["archives"] if s["asOf"] != a.as_of] + [entry]
    idx["archives"].sort(key=lambda s: s["asOf"], reverse=True)
    INDEX.write_text(json.dumps(idx, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"目次更新: {len(idx['archives'])}件")


if __name__ == "__main__":
    main()
