#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
migrate_speech_stats.py

v1 が書き出した src/data/speech_stats.json を、v2 の期間別構造へ移す。
再収集（1時間）を避けるための一度きりの変換スクリプト。

  変換前: src/data/speech_stats.json          （単一ファイル・上書きされる）
  変換後: src/data/speech/speech_{label}.json （期間別に蓄積）
          src/data/speech_index.json          （収集済み期間の目次）

実行後は speech_stats.json を削除してよい（このスクリプトも役目を終える）。
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src" / "data" / "speech_stats.json"
OUT_DIR = ROOT / "src" / "data" / "speech"
INDEX = ROOT / "src" / "data" / "speech_index.json"


def main():
    if not SRC.exists():
        print(f"{SRC} がありません。移行済みか、v2で収集済みです。")
        return

    d = json.loads(SRC.read_text(encoding="utf-8"))
    meta = d["meta"]
    label = f"{meta['dateFrom']}_{meta['dateUntil']}"

    # v2 のメタ項目を補う（v1には無かったもの）
    meta.setdefault("label", label)
    # 回次の内訳は v1 が記録していないため、期間から分かる範囲を注記で残す
    meta.setdefault("sessions", {"(v1収集のため未記録)": meta.get("totalRecords", 0)})

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / f"speech_{label}.json"
    out_path.write_text(json.dumps({
        "meta": meta,
        "members": d["members"],
        # v1では名簿外の発言者を保存していない。今回は未一致0件だったため空で問題ない。
        "formerMembers": d.get("formerMembers", []),
    }, ensure_ascii=False, indent=2), encoding="utf-8")

    idx = {"periods": []}
    if INDEX.exists():
        try:
            idx = json.loads(INDEX.read_text(encoding="utf-8"))
        except Exception:
            pass
    entry = {
        "label": label, "file": f"speech/{out_path.name}",
        "dateFrom": meta["dateFrom"], "dateUntil": meta["dateUntil"],
        "sessions": list(meta["sessions"].keys()),
        "totalRecords": meta.get("totalRecords", 0),
        "collectedAt": meta.get("collectedAt", ""),
    }
    idx["periods"] = [p for p in idx.get("periods", []) if p.get("label") != label] + [entry]
    idx["periods"].sort(key=lambda p: p["dateFrom"])
    INDEX.write_text(json.dumps(idx, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"移行完了: {out_path}")
    print(f"目次作成: {INDEX}")
    print(f"議員 {len(d['members'])}名 / 総発言 {meta.get('totalRecords')}件")
    print("\n※ src/data/speech_stats.json は不要になったので削除してください。")


if __name__ == "__main__":
    main()
