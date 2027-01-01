#!/usr/bin/env python3
"""
stage7_pageviews.py — 議員のWikipedia日本語版記事の閲覧数（日別）を取得する

「いま注目されている議員」「急上昇」の材料。人気や評価ではなく、世の中の関心の大きさの目安。
取得元: Wikimedia REST API（Pageviews）
  https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/ja.wikipedia/all-access/user/{記事名}/daily/{開始}/{終了}
  agent=user（ボットを除いた閲覧）。データは通常1日遅れで確定する。
記事名は src/data/profiles.json（stage5_wiki_profile.py の出力）の wiki.title を使う。

出力: src/data/pageviews.json
  {"meta": {"fetchedAt", "from", "until", "days", "source"},
   "members": {"{議員ID}": [日別の閲覧数（from〜until、古い順）]}}

使い方:
  python pipeline/stage7_pageviews.py            # 直近60日
  python pipeline/stage7_pageviews.py --days 90

取れなかった議員の扱い（2027-01-01）
  429・5xx が続いた議員は、間を置いて最後にもう一度まとめて取り直す（Retry-After があれば従う）。
  それでも取れない議員は、前回の pageviews.json の値を日付を合わせて引き継ぎ、前回の範囲に無い日
  （最大 CARRY_MAX 日）は前日の値で埋める。埋めた日は meta.carried に残す。次に取れた日には全期間を取り直すので元に戻る。
  以前は取れなかった議員をファイルから外していたため、「今週の注目議員」の保存済みの週から山が消えることがあった。
"""
import argparse
import datetime
import json
import pathlib
import sys
import time
import urllib.parse

import requests

sys.stdout.reconfigure(line_buffering=True)  # Actionsのログに進捗を逐次出す

ROOT = pathlib.Path(__file__).resolve().parents[1]
PROFILES = ROOT / "src" / "data" / "profiles.json"
OUT = ROOT / "src" / "data" / "pageviews.json"
JST = datetime.timezone(datetime.timedelta(hours=9))
API = "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/ja.wikipedia/all-access/user/{}/daily/{}/{}"
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; Diet member interest statistics)"
WAIT = 0.3    # 0.15 秒だと、約200件ごと（ほぼ1分に1回）に 429・5xx が続く議員が出た（2026-12-23〜）。間を広げる
RETRY = (429, 500, 502, 503, 504)
BACKOFF = [5, 10, 20, 30, 60]   # 再試行の前に待つ秒数（Retry-After があればそちらを優先。上限120秒）
SECOND_PASS_WAIT = 60           # 取れなかった議員を取り直す前に待つ秒数
CARRY_MAX = 3                   # 前回の値で埋めてよい日数（これより古いファイルからは引き継がない）

session = requests.Session()
session.headers.update({"User-Agent": UA, "Accept": "application/json"})


def wait_for(r, t):
    ra = r.headers.get("Retry-After", "")
    if ra.isdigit():
        return min(int(ra), 120)
    return BACKOFF[min(t, len(BACKOFF) - 1)]


def fetch(title, d0, d1, tries=len(BACKOFF) + 1):
    url = API.format(urllib.parse.quote(title.replace(" ", "_"), safe=""), d0.strftime("%Y%m%d"), d1.strftime("%Y%m%d"))
    last = None
    for t in range(tries):
        r = session.get(url, timeout=30)
        if r.status_code == 404:          # 期間中に閲覧が無い・記事が無い
            return {}
        if r.status_code in RETRY:
            last = r.status_code
            if t < tries - 1:
                time.sleep(wait_for(r, t))
            continue
        r.raise_for_status()
        time.sleep(WAIT)
        return {it["timestamp"][:8]: it["views"] for it in r.json().get("items", [])}
    raise RuntimeError(f"取得失敗（HTTP {last}）: {title}")


def fetch_all(titles, d0, d1, raw, label):
    """titles を順に取る。取れた分は raw に入れ、取れなかった {議員ID: 理由} を返す。続けて5名失敗したら止める"""
    fail, streak = {}, 0
    for i, (mid, title) in enumerate(sorted(titles.items())):
        try:
            raw[mid] = fetch(title, d0, d1)
            streak = 0
        except Exception as e:  # noqa: BLE001
            fail[mid] = f"{title}: {e}"
            streak += 1
            if streak >= 5:
                print(f"  {label}: 続けて{streak}名取れないので止めます")
                for m2, t2 in sorted(titles.items())[i + 1:]:
                    fail[m2] = f"{t2}: 未取得（中断）"
                break
        if i % 100 == 99:
            print(f"  {label} {i + 1}/{len(titles)}")
    return fail


def carry_over(fail_ids, days):
    """取れなかった議員に前回の pageviews.json の値を引き継ぐ。{議員ID: 日別の値}, {議員ID: [前日の値で埋めた日]} を返す"""
    if not OUT.exists():
        return {}, {}
    old = json.loads(OUT.read_text(encoding="utf-8"))
    o0 = datetime.date.fromisoformat(old["meta"]["from"])
    vals, filled = {}, {}
    for mid in fail_ids:
        xs = old.get("members", {}).get(mid)
        if not xs:
            continue
        od = {(o0 + datetime.timedelta(days=i)).strftime("%Y%m%d"): v for i, v in enumerate(xs)}
        out, fill, prev = [], [], None
        for k in days:
            if k in od:
                prev = od[k]
                out.append(od[k])
            else:
                fill.append(f"{k[:4]}-{k[4:6]}-{k[6:]}")
                out.append(prev if prev is not None else 0)
        if len(fill) > CARRY_MAX or prev is None:
            continue
        vals[mid] = out
        if fill:
            filled[mid] = fill
    return vals, filled


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=60)
    a = ap.parse_args()
    prof = json.loads(PROFILES.read_text(encoding="utf-8")).get("members", {})
    titles = {mid: p["wiki"]["title"] for mid, p in prof.items() if p.get("wiki", {}).get("title")}
    today = datetime.datetime.now(JST).date()
    d1 = today - datetime.timedelta(days=1)
    d0 = d1 - datetime.timedelta(days=a.days - 1)
    print(f"対象: {len(titles)}名 / 期間 {d0}〜{d1}")

    raw = {}
    fail = fetch_all(titles, d0, d1, raw, "取得")
    first = dict(fail)
    if fail and len(raw) >= len(titles) * 0.8:
        print(f"  取れなかった {len(fail)}名を {SECOND_PASS_WAIT}秒おいて取り直します")
        time.sleep(SECOND_PASS_WAIT)
        fail = fetch_all({mid: titles[mid] for mid in fail}, d0, d1, raw, "取り直し")

    # 最終日はまだ集計中のことがあるので、どの記事にも値が無い日は期間から外す
    days = []
    d = d0
    while d <= d1:
        days.append(d.strftime("%Y%m%d"))
        d += datetime.timedelta(days=1)
    while days and not any(days[-1] in v for v in raw.values()):
        days.pop()
    members = {mid: [v.get(k, 0) for k in days] for mid, v in raw.items()}

    if len(members) < len(titles) * 0.8:
        sys.exit(f"NG: 取得できた議員が少なすぎます（{len(members)}/{len(titles)}）。書き込みません")
    carried, filled = carry_over(fail, days)
    members.update(carried)
    meta = {
        "fetchedAt": datetime.datetime.now(JST).isoformat(timespec="seconds"),
        "from": f"{days[0][:4]}-{days[0][4:6]}-{days[0][6:]}", "until": f"{days[-1][:4]}-{days[-1][4:6]}-{days[-1][6:]}",
        "days": len(days), "source": "Wikimedia Pageviews API（ja.wikipedia、agent=user）",
    }
    if filled:
        meta["carried"] = filled   # 取れず前回の値を引き継いだ議員と、前日の値で埋めた日
    OUT.write_text(json.dumps({"meta": meta, "members": dict(sorted(members.items()))},
                              ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    top = sorted(members.items(), key=lambda kv: -sum(kv[1][-7:]))[:10]
    print(f"\n取得: {len(raw)}名（1回目に取れなかった {len(first)}名 → 取り直しても取れなかった {len(fail)}名、"
          f"うち前回の値を引き継いだ {len(carried)}名）／ 期間 {days[0]}〜{days[-1]}（{len(days)}日）")
    print("■ 直近7日の閲覧数 上位10:")
    for mid, v in top:
        print(f"    {titles[mid]}  {sum(v[-7:]):,}")
    for mid, f in list(first.items())[:20]:
        how = "取り直しで取得" if mid not in fail else "前回の値を引き継ぎ" if mid in carried else "データなし"
        print(f"  1回目に失敗: {mid} {f} → {how}")
    for mid, ds in filled.items():
        print(f"  前日の値で埋めた日: {mid} {', '.join(ds)}")
    print(f"書き出し: {OUT.relative_to(ROOT)}（{OUT.stat().st_size // 1024}KB）")


if __name__ == "__main__":
    main()
