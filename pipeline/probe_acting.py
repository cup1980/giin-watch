#!/usr/bin/env python3
"""使い捨ての確認用：委員長の職務代行の判定（stage3 の acting_chairs）を会議録の全発言で確かめる。
本文は残さず、進行役とみられる発言の冒頭120字だけを out/ に書く。"""
import json, re, sys
from collections import Counter, defaultdict
from pathlib import Path
import stage3_collect_speech as S

recs = S.fetch_by_month(S.DATE_FROM, S.DATE_UNTIL)
acting = S.acting_chairs(recs)
names = {m["nameKey"]: m for m in json.loads(S.MASTER.read_text(encoding="utf-8"))["members"]}
PROC = re.compile(r"(御異議(ありませんか|ございませんか|なしと認め|ないと認め|ないものと)|議事を主宰|(委員長|会長)の職務を行|会議を開きます|開会いたします|散会いたします|休憩いたします|再開いたします|これにて散会|速記を(止め|起こ))")
labels, hit, rest, position, before, after = Counter(), [], [], Counter(), Counter(), Counter()
role_samples = defaultdict(list)
dates = Counter()
for r in recs:
    dates[r["date"]] += 1
    if not (r.get("speakerGroup") or "").strip() or r.get("speaker") in S.NON_PERSON: continue
    body = r.get("speech") or ""; label = S.speech_label(body); pos = (r.get("speakerPosition") or "").strip()
    k = S.norm_name(r["speaker"]); key = (r.get("issueID"), r.get("speechOrder"))
    m = re.match(r"^(.+?)[（(].+[）)]$", label)
    if m: 
        labels[(m.group(1), "議事進行" if S.is_procedure(label) else ("答弁" if pos else "その他"))] += 1
        if not S.is_procedure(label) and len(role_samples[m.group(1)]) < 12:
            role_samples[m.group(1)].append([r["date"], r["nameOfHouse"], r["nameOfMeeting"], label, pos, S.PREFIX_RE.sub("", body)[:120]])
    row = [r["date"], r["nameOfHouse"], r["nameOfMeeting"], r.get("speechOrder"), label, pos, k in names, len(body), S.PREFIX_RE.sub("", body)[:120]]
    if S.is_procedure(label): continue
    if key in acting: hit.append(row + [bool(pos), S.is_formal(body)])
    if pos or S.is_formal(body): continue
    before[k] += 1
    if key not in acting:
        after[k] += 1
        if PROC.search(body) and len(body) < 600: rest.append(row)
out = Path("out"); out.mkdir(exist_ok=True)
json.dump({"from": str(S.DATE_FROM), "until": str(S.DATE_UNTIL), "total": len(recs), "acting": len(acting),
  "labels": [[*k, v] for k, v in labels.most_common()], "roleSamples": role_samples, "hit": hit, "rest": rest,
  "diff": sorted([[k, before[k], after[k]] for k in before if before[k] != after[k]]), "dates": sorted(dates.items())},
  open(out / f"acting_{S.DATE_FROM.year}.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("対象", len(recs), "職務代行", len(acting), "質疑から外れる議員", sum(1 for k in before if before[k] != after[k]), "残り", len(rest))
