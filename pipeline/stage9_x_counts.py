#!/usr/bin/env python3
"""
stage9_x_counts.py — 急上昇の議員と閲覧数に山があった議員について、X（旧Twitter）で名前を含む投稿の数を取得する

投稿の本文は取得しない（件数だけ）。人気や評価ではなく、話題の量の目安。
取得元: X API v2 GET /2/tweets/counts/recent（直近7日の件数。従量課金 1リクエスト$0.005）
  https://docs.x.com/x-api/posts/counts/introduction
対象: Wikipediaの閲覧数の「急上昇」に入っている議員（split_data.mjs と同じ計算）と、
      閲覧数の「山」が直近3日にかかる議員（scripts/spikes.mjs）。合わせて最大20名。費用を抑えるため。
認証: 環境変数 X_BEARER_TOKEN（GitHub の Secrets）。無い場合は何もせず終了する。

検索条件: フルネーム（姓名を続けた形と、間に空白を入れた形）を含む投稿。リポストは除く。
  同姓同名などで条件を変えたい議員は pipeline/x_queries.json に {"議員ID": "検索条件"} で上書きする。

出力: src/data/x_counts.json（取得した議員の分を積み上げる。日別は直近30日分まで残す）
  {"meta": {"fetchedAt", "source", "requests"},
   "members": {"{議員ID}": {"q": API用の条件, "web": X検索画面用の条件, "fetchedAt", "total7": 直近7日（取得時点から168時間）の件数,
                           "days": {"YYYY-MM-DD": 件数（日本時間の1日分。取得期間に丸ごと入った日だけ）}}}}

使い方:
  python pipeline/stage9_x_counts.py              # 急上昇・山の議員（最大20名）
  python pipeline/stage9_x_counts.py --dry-run    # 対象と検索条件の表示だけ（APIを呼ばない）
  python pipeline/stage9_x_counts.py --ids san-5986024 shu-001   # 議員を指定（試行用）
"""
import argparse
import datetime
import json
import os
import pathlib
import sys
import time

import subprocess

import requests

sys.stdout.reconfigure(line_buffering=True)

ROOT = pathlib.Path(__file__).resolve().parents[1]
PV = ROOT / "src" / "data" / "pageviews.json"
MASTER = ROOT / "src" / "data" / "members_master.json"
OVERRIDES = ROOT / "pipeline" / "x_queries.json"
OUT = ROOT / "src" / "data" / "x_counts.json"
JST = datetime.timezone(datetime.timedelta(hours=9))
API = "https://api.x.com/2/tweets/counts/recent"
KEEP_DAYS = 30
MAX_REQUESTS = 25   # 1回の実行で呼ぶ上限（費用の歯止め。1リクエスト$0.005）
MAX_MEMBERS = 20


def rising_ids(pv, current):
    """split_data.mjs の「急上昇」と同じ計算（直近3日の1日平均 ÷ 直前30日の平均、下限つき）"""
    rows = []
    for mid, d in pv["members"].items():
        if mid not in current or len(d) <= 33:
            continue
        v3 = sum(d[-3:])
        base = sum(d[-33:-3]) / 30
        if v3 < 600:
            continue
        ratio = round(((v3 / 3) / max(base, 30)) * 10) / 10
        if ratio >= 1.5:
            rows.append((mid, ratio))
    rows.sort(key=lambda r: -r[1])
    return [mid for mid, _ in rows[:10]]


def spike_ids(current):
    """閲覧数の山が直近3日にかかる議員（ピークの閲覧数が多い順）"""
    try:
        r = subprocess.run(["node", "scripts/spikes.mjs", "--recent", "3"], cwd=ROOT, capture_output=True, text=True, check=True)
        sp = json.loads(r.stdout).get("members", {})
    except Exception as e:  # noqa: BLE001
        print(f"山の取得に失敗: {e}")
        return []
    rows = [(max(x["views"] for x in xs), mid) for mid, xs in sp.items() if mid in current]
    return [mid for _, mid in sorted(rows, reverse=True)]


def queries(name):
    """表示名（姓と名の間に空白）から、API用とX検索画面用の条件を作る"""
    parts = name.replace("　", " ").split()
    joined = "".join(parts)
    forms = [joined] + ([" ".join(parts)] if len(parts) > 1 else [])
    base = " OR ".join(f'"{f}"' for f in forms)
    base = f"({base})" if len(forms) > 1 else base
    return f"{base} -is:retweet", base


def fetch_counts(session, q, start, end, budget):
    """時間ごとの件数を返す [(開始時刻UTC, 件数)]。ページ送りも1リクエストとして数える"""
    out, token = [], None
    while True:
        if budget[0] <= 0:
            raise RuntimeError("リクエスト上限に達しました")
        params = {"query": q, "granularity": "hour",
                  "start_time": start.strftime("%Y-%m-%dT%H:%M:%SZ"), "end_time": end.strftime("%Y-%m-%dT%H:%M:%SZ")}
        if token:
            params["next_token"] = token
        for t in range(3):
            r = session.get(API, params=params, timeout=30)
            budget[0] -= 1
            if r.status_code == 429:
                wait = int(r.headers.get("x-rate-limit-reset", "0")) - int(time.time())
                time.sleep(min(max(wait, 5), 60))
                continue
            if r.status_code >= 500:
                time.sleep(3 * (t + 1))
                continue
            break
        if r.status_code in (401, 403):
            sys.exit(f"NG: 認証エラー（{r.status_code}）。X_BEARER_TOKEN を確認してください: {r.text[:300]}")
        if r.status_code == 402:
            sys.exit(f"NG: クレジット残高が不足しています（402）: {r.text[:300]}")
        r.raise_for_status()
        j = r.json()
        out += [(b["start"], b.get("tweet_count", 0)) for b in j.get("data", [])]
        token = (j.get("meta") or {}).get("next_token")
        if not token:
            return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--ids", nargs="*")
    a = ap.parse_args()

    master = json.loads(MASTER.read_text(encoding="utf-8"))["members"]
    names = {m["id"]: m["name"] for m in master}
    if a.ids:
        ids = [i for i in a.ids if i in names]
    else:
        ids = rising_ids(json.loads(PV.read_text(encoding="utf-8")), set(names))
        ids += [i for i in spike_ids(set(names)) if i not in ids]
        ids = ids[:MAX_MEMBERS]
    over = {}
    if OVERRIDES.exists():
        over = {k: v for k, v in json.loads(OVERRIDES.read_text(encoding="utf-8")).items() if not k.startswith("_")}
    print(f"対象: {len(ids)}名")
    plans = []
    for mid in ids:
        q, web = queries(names[mid])
        if mid in over:
            web = over[mid]
            q = f"({web}) -is:retweet"
        plans.append((mid, q, web))
        print(f"  {mid}  {names[mid].replace(chr(0x3000), ' ')}  {q}")
    if a.dry_run or not ids:
        return
    token = os.environ.get("X_BEARER_TOKEN", "").strip()
    if not token:
        print("X_BEARER_TOKEN が無いため、取得をスキップします。")
        return

    session = requests.Session()
    session.headers.update({"Authorization": f"Bearer {token}", "User-Agent": "giin-watch/1.0 (+https://pl.giin-watch.com)"})
    now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
    end = now - datetime.timedelta(seconds=30)            # end_time は現在より少し前でなければならない
    start = now - datetime.timedelta(days=7) + datetime.timedelta(minutes=2)   # recent は直近7日まで
    budget = [MAX_REQUESTS]
    data = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"meta": {}, "members": {}}
    fetched_at = now.astimezone(JST).isoformat(timespec="seconds")
    used0 = budget[0]
    for mid, q, web in plans:
        try:
            hours = fetch_counts(session, q, start, end, budget)
        except RuntimeError as e:
            print(f"  中断: {e}")
            break
        # 時間ごとの件数を日本時間の日付にまとめる。取得期間に丸ごと入った日だけ残す
        by_day, hrs = {}, {}
        for s, n in hours:
            t = datetime.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(JST)
            k = t.date().isoformat()
            by_day[k] = by_day.get(k, 0) + n
            hrs[k] = hrs.get(k, 0) + 1
        full = {k: v for k, v in by_day.items() if hrs[k] >= 24}
        cur = data["members"].get(mid, {})
        days = {**cur.get("days", {}), **full}
        days = dict(sorted(days.items())[-KEEP_DAYS:])
        data["members"][mid] = {"q": q, "web": web, "fetchedAt": fetched_at, "total7": sum(n for _, n in hours), "days": days}
        print(f"  {names[mid].replace(chr(0x3000), ' ')}: 7日間 {data['members'][mid]['total7']:,}件")
    data["meta"] = {"fetchedAt": fetched_at, "requests": used0 - budget[0],
                    "source": "X API v2 /2/tweets/counts/recent（名前を含む投稿の件数、リポストを除く）"}
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"書き出し: {OUT.relative_to(ROOT)}（リクエスト {used0 - budget[0]}回 ≒ ${(used0 - budget[0]) * 0.005:.3f}）")


if __name__ == "__main__":
    main()
