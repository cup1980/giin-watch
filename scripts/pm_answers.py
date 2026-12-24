#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
首相の予算委員会での答弁を国会会議録検索システムのAPIから順番に読み、文字数と語の数だけを残す。
答弁の本文は保存しない。リクエストは1つずつ送り、間隔をあける。

出力（out/）
  speeches.csv.gz  答弁ごとの数（文字数・文の数・ヤジの記録・決めた語の出現数）
  phrases.json.gz  首相ごとの語と言い回しの出現数（どれかの首相で一定数以上のものだけ）
  meta.json        取得の件数と時刻
"""
import csv
import gzip
import json
import math
import os
import re
import sys
import time
from array import array
from collections import Counter
from datetime import date, datetime, timezone

import requests
from fugashi import Tagger

ENDPOINT = os.environ.get("ENDPOINT", "https://kokkai.ndl.go.jp/api/speech")
SLEEP = float(os.environ.get("SLEEP", "3.0"))
OUT = os.environ.get("OUT", "out")
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet questioning)"
HTTP = requests.Session()
HTTP.headers.update({"User-Agent": UA, "Accept": "application/json"})

# 表示名、発言者名、在任期間（就任の日〜次の首相の就任の前日）
PMS = [
    ("小泉純一郎", "小泉純一郎", "2001-04-26", "2006-09-26"),
    ("安倍晋三 第1次", "安倍晋三", "2006-09-27", "2007-09-26"),
    ("福田康夫", "福田康夫", "2007-09-27", "2008-09-24"),
    ("麻生太郎", "麻生太郎", "2008-09-25", "2009-09-16"),
    ("鳩山由紀夫", "鳩山由紀夫", "2009-09-17", "2010-06-08"),
    ("菅直人", "菅直人", "2010-06-09", "2011-09-02"),
    ("野田佳彦", "野田佳彦", "2011-09-03", "2012-12-26"),
    ("安倍晋三 第2次〜", "安倍晋三", "2012-12-27", "2020-09-16"),
    ("菅義偉", "菅義偉", "2020-09-17", "2021-10-04"),
    ("岸田文雄", "岸田文雄", "2021-10-05", "2024-10-01"),
    ("石破茂", "石破茂", "2024-10-02", "2025-10-21"),
    ("高市早苗", "高市早苗", "2025-10-22", "2026-12-23"),
]
WORDS = """検討 検討を進め 検討してま 検討を加速 検討中 検討会 検討する 検討いた 検討させ 控え 差し控え 慎重 丁寧 しっかり スピード感 緊張感 責任 国民 必要 重要
努力 思います 考えて 考えます 存じ 認識 承知 指摘 まさに 仮定 個別 一概 お答え いずれにし 総合的 適切 遺憾 反省 おわび 申し訳 議論 理解 説明 対応 見極め 注視 先頭 全力
について 国会 法案 憲法 経済 デフレ 物価 賃金 消費税 改革 成長 平和 安全保障 外交 米国 中国 子供 高齢 年金 増税 減税 積極財政 強い 美しい ふるさと 楽しい 新しい 資本主義
であります でございます と思う というふうに という形 ということ ところ ％ 円""".split()

PREFIX = re.compile(r"^○[^\s　]+[\s　]+")
NOTE = re.compile(r"（[^（）]{0,40}(?:発言する者|拍手|笑声|離席|退席|着席)[^（）]{0,40}）|〔[^〕]{0,120}〕")
KANJI, HIRA, KATA = re.compile(r"[一-龥々〆ヵヶ]"), re.compile(r"[ぁ-ん]"), re.compile(r"[ァ-ヴー]")
NUMERAL = re.compile(r"[〇一二三四五六七八九十百千0-9０-９][〇一二三四五六七八九十百千万億兆・．0-9０-９]*(?:％|円|人|件|倍|兆|億|万|割|年|か月|カ月|日|歳|名|社)")
requests_made = 0
mismatch = []  # 検索結果の件数と読めた件数が違った区切り


def get(params, retries=6):
    global requests_made
    last = None
    for i in range(retries):
        try:
            requests_made += 1
            r = HTTP.get(ENDPOINT, params=params, timeout=60)
            if r.status_code != 200:
                print(f"  HTTP {r.status_code}: {r.text[:200]!r}", file=sys.stderr, flush=True)
            r.raise_for_status()
            return r.json()
        except Exception as e:  # noqa: BLE001
            last = e
            wait = min(180, SLEEP * 2 ** (i + 1))
            print(f"  通信エラー {i + 1}/{retries}: {e} → {wait:.0f}秒待つ", file=sys.stderr, flush=True)
            time.sleep(wait)
    raise RuntimeError(f"取得できない: {params} {last}")


def windows(start, until):
    """在任期間を年ごとに分ける（1回の検索の件数を抑える）"""
    a, b = date.fromisoformat(start), date.fromisoformat(until)
    while a <= b:
        e = min(date(a.year, 12, 31), b)
        yield a.isoformat(), e.isoformat()
        a = date(a.year + 1, 1, 1)


def answers(name, start, until):
    """1人の首相の答弁を古い区切りから順番に返す。最後に検索結果の件数との差を確かめる"""
    for f, u in windows(start, until):
        pos, total, got = 1, None, 0
        while True:
            d = get({"speaker": name, "speakerPosition": "内閣総理大臣", "nameOfMeeting": "予算委員会", "from": f, "until": u,
                     "startRecord": pos, "maximumRecords": 100, "recordPacking": "json"})
            time.sleep(SLEEP)
            total = d.get("numberOfRecords", 0)
            rows = d.get("speechRecord") or []
            if not rows and total:
                print(f"  応答に発言が無い: {f} {pos} {str(d)[:200]}", file=sys.stderr, flush=True)
            for r in rows:
                got += 1
                yield r
            nxt = d.get("nextRecordPosition")
            if not nxt or not rows:
                break
            pos = nxt
        print(f"  {f}〜{u}: {got}/{total}", flush=True)
        if got != total:  # 途中で止めずに記録して続ける
            mismatch.append({"name": name, "from": f, "until": u, "got": got, "total": total})


def main():
    os.makedirs(OUT, exist_ok=True)
    tagger, vocab, words, pos1 = Tagger(), {}, [], Counter()
    START, END = -1, -1

    def ident(s):
        if s not in vocab:
            vocab[s] = len(words)
            words.append(s)
        return vocab[s]

    START, END = ident("^"), ident("$")  # 答弁の始まりと終わりの印
    began = datetime.now(timezone.utc)
    docs, stats, seen = [], [], set()
    cols = ["id", "pm", "date", "session", "house", "meeting", "order", "chars", "sentences", "kanji", "hiragana", "katakana", "numerals", "heckles"] + WORDS
    fh = gzip.open(f"{OUT}/speeches.csv.gz", "wt", encoding="utf-8", newline="")
    w = csv.writer(fh)
    w.writerow(cols)
    for label, name, start, until in PMS:
        print(f"{label} {start}〜{until}", flush=True)
        mine, chars, n = [], 0, 0
        for r in answers(name, start, until):
            if r["speechID"] in seen:
                continue
            seen.add(r["speechID"])
            raw = PREFIX.sub("", r.get("speech") or "", count=1)
            heckles = raw.count("発言する者")
            text = NOTE.sub("", raw)
            flat = re.sub(r"\s", "", text)
            sents = [s for s in re.split(r"[。\r\n]+", text) if s.strip()]
            w.writerow([r["speechID"], label, r["date"], r["session"], r["nameOfHouse"], r["nameOfMeeting"], r["speechOrder"], len(flat), len(sents),
                        len(KANJI.findall(flat)), len(HIRA.findall(flat)), len(KATA.findall(flat)), len(NUMERAL.findall(flat)), heckles] + [flat.count(x) for x in WORDS])
            doc = []
            for i, s in enumerate(sents):
                t = tagger(s.strip())
                for m in t:
                    pos1[(m.surface, m.feature.pos1)] += 1
                ids = [ident(m.surface) for m in t]
                if i == 0:
                    ids.insert(0, START)
                if i == len(sents) - 1:
                    ids.append(END)
                doc.append(array("I", ids))
            mine.append(doc)
            chars += len(flat)
            n += 1
        docs.append(mine)
        stats.append({"pm": label, "answers": n, "chars": chars, "tokens": sum(len(s) for d in mine for s in d)})
        fh.flush()
        print(f"  答弁 {n}件・{chars:,}文字", flush=True)
    fh.close()

    # 言い回し：どれかの首相の答弁の0.4%以上（最低8回）に出る語の並びを、短いものから伸ばして探す
    keep = set()
    for mine in docs:
        thr, prev = max(8, math.ceil(len(mine) * 0.004)), None
        for size in range(1, 9):
            c = Counter()
            for d in mine:
                for s in d:
                    t = s.tolist()
                    for i in range(len(t) - size + 1):
                        g = tuple(t[i:i + size])
                        if prev is None or (g[:-1] in prev and g[1:] in prev):
                            c[g] += 1
            prev = {g for g, k in c.items() if k >= thr}
            keep |= prev
            if not prev:
                break
    print(f"言い回しの候補 {len(keep):,}", flush=True)
    longest = max(map(len, keep))
    table = {g: [[0] * len(PMS), [0] * len(PMS)] for g in keep}
    for k, mine in enumerate(docs):
        for d in mine:
            found = set()
            for s in d:
                t = s.tolist()
                for i in range(len(t)):
                    for size in range(1, min(longest, len(t) - i) + 1):
                        g = tuple(t[i:i + size])
                        if g not in keep:
                            break
                        table[g][0][k] += 1
                        found.add(g)
            for g in found:
                table[g][1][k] += 1
    top = {}
    for (s, p), k in pos1.items():
        if k > top.get(s, ("", 0))[1]:
            top[s] = (p, k)
    with gzip.open(f"{OUT}/phrases.json.gz", "wt", encoding="utf-8") as f:
        json.dump({"pms": stats, "pos": {words[g[0]]: top.get(words[g[0]], ("", 0))[0] for g in keep if len(g) == 1},
                   "phrases": [["\t".join(words[i] for i in g), v[0], v[1]] for g, v in table.items()]}, f, ensure_ascii=False, separators=(",", ":"))
    meta = {"source": "国会会議録検索システム（国立国会図書館）", "from": PMS[0][2], "until": PMS[-1][3], "requests": requests_made, "sleep": SLEEP,
            "startedAt": began.isoformat(timespec="seconds"), "finishedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "pms": stats, "mismatch": mismatch,
            "note": "答弁の本文は保存していない。文字数は空白と（発言する者あり）などの注記を除く"}
    json.dump(meta, open(f"{OUT}/meta.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("| 首相 | 答弁 | 文字数 | 1件あたり |\n|---|---|---|---|")
    for s in stats:
        print(f"| {s['pm']} | {s['answers']:,} | {s['chars']:,} | {s['chars'] / max(1, s['answers']):.0f} |")


if __name__ == "__main__":
    main()
