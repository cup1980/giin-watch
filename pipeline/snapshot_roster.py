#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
snapshot_roster.py

議員マスタ（members_master.json）の「時点アーカイブ」を保存する。

出力:
  src/data/snapshots/YYYY-MM-DD/members_master.json  … その時点の名簿丸ごと
  src/data/snapshots/index.json                      … 保存済み時点の目次（新しい順）

使い方:
  python pipeline/snapshot_roster.py                      … 今日(JST)の日付で保存
  python pipeline/snapshot_roster.py --as-of 2026-07-28   … 日付を指定して保存（過去データの初回保存用）
  同じ日付が既にある場合は上書きしない（--force で上書き）。

目次の各項目: asOf / count / countByHouse / groups（会派別人数）
"""
import argparse, datetime, json, pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "src" / "data"
MASTER = DATA / "members_master.json"
SNAP = DATA / "snapshots"
INDEX = SNAP / "index.json"
JST = datetime.timezone(datetime.timedelta(hours=9))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--as-of", default=datetime.datetime.now(JST).strftime("%Y-%m-%d"))
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    datetime.date.fromisoformat(a.as_of)  # 形式チェック

    master = json.loads(MASTER.read_text(encoding="utf-8"))
    ms = master["members"]
    if len(ms) < 650:
        sys.exit(f"NG: 件数が少なすぎます（{len(ms)}名）。スナップショットを作りません")

    out = SNAP / a.as_of / "members_master.json"
    if out.exists() and not a.force:
        print(f"{a.as_of} は保存済み。スキップ（上書きは --force）")
    else:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(master, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"保存: {out.relative_to(ROOT)}（{len(ms)}名）")

    groups = {}
    for m in ms:
        key = f'{m["house"]}:{m["group"]}'
        groups[key] = groups.get(key, 0) + 1
    entry = {
        "asOf": a.as_of,
        "count": len(ms),
        "countByHouse": master["meta"].get("countByHouse", {}),
        "groups": dict(sorted(groups.items(), key=lambda kv: -kv[1])),
    }
    idx = json.loads(INDEX.read_text(encoding="utf-8")) if INDEX.exists() else {"snapshots": []}
    idx["snapshots"] = [s for s in idx["snapshots"] if s["asOf"] != a.as_of] + [entry]
    idx["snapshots"].sort(key=lambda s: s["asOf"], reverse=True)
    INDEX.write_text(json.dumps(idx, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"目次更新: {len(idx['snapshots'])}件")


if __name__ == "__main__":
    main()
