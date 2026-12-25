#!/usr/bin/env python3
"""使い捨ての確認用：法案の提出者（発議者・修正案提出者）などの答弁が質疑に数えられていないかを会議録で確かめる。
取得した会議録は Actions のキャッシュに置いて使い回す（リポジトリには入れない）。out/ には集計と発言の冒頭だけを書く。"""
import gzip, json, os, re
from collections import Counter, defaultdict
from pathlib import Path
import stage3_collect_speech as S

raw = Path("/tmp/raw"); raw.mkdir(exist_ok=True)
tag = f"{S.DATE_FROM}_{S.DATE_UNTIL}"; f = raw / f"{tag}.json.gz"
KEEP = ("issueID", "date", "nameOfHouse", "nameOfMeeting", "issue", "speechOrder", "speaker", "speakerGroup", "speakerPosition", "speakerRole", "speech")
if f.exists():
    recs = json.loads(gzip.decompress(f.read_bytes()))
else:
    recs = [{k: r.get(k) for k in KEEP} for r in S.fetch_by_month(S.DATE_FROM, S.DATE_UNTIL)]
    f.write_bytes(gzip.compress(json.dumps(recs, ensure_ascii=False).encode()))
acting = S.acting_chairs(recs)
info = {r["issueID"]: r["speech"] or "" for r in recs if r["speaker"] in S.NON_PERSON}
def kind(label):
    m = re.match(r"^(.+?)[（(].+[）)]$", label)
    if m and not re.search(r"(委員|議員|君)$", label): return m.group(1) + "（名）"
    core = re.sub(r"[（(][^）)]*[）)]", "", label)
    for e in ("参議院議員", "衆議院議員", "委員", "議員", "君"):
        if core.endswith(e): return "○○" + e
    return core or "(なし)"
kinds, chars, rows, per = Counter(), Counter(), defaultdict(list), defaultdict(Counter)
for r in recs:
    if not (r["speakerGroup"] or "").strip() or r["speaker"] in S.NON_PERSON: continue
    b = r["speech"] or ""; lab = S.speech_label(b)
    if S.is_procedure(lab) or (r["issueID"], r["speechOrder"]) in acting or (r["speakerPosition"] or "").strip(): continue
    k = (r["nameOfHouse"], kind(lab)); formal = S.is_formal(b)
    kinds[k + ("定型" if formal else "質疑",)] += 1
    if k[1] in ("○○委員", "○○君") or formal: continue
    chars[k] += len(b); per[" ".join(k)][S.norm_name(r["speaker"])] += 1
    rows[" ".join(k)].append([r["date"], r["nameOfMeeting"], r["issueID"], r["speechOrder"], lab, r["speakerRole"], len(b), re.sub(r"\s+", "", S.PREFIX_RE.sub("", b))[:90]])
# 会議録の冒頭（出席者）で提出者・発議者とされた人と、ラベルでは見分けられない「○○君」「○○委員」の発言
ROLE = re.compile(r"(発議者|提出者|議員)[\s　]+((?:[^\s　]{1,6}[\s　]*){1,4}?君)")
heads, same = {}, defaultdict(Counter)
for iid, t in info.items():
    i = min([x for x in (t.find("発議者"), t.find("提出者"), t.find("\u3000議員\u3000")) if x >= 0] or [-1])
    if i >= 0 and len(heads) < 60: heads[iid] = t[max(0, i - 60):i + 260]
Path("out").mkdir(exist_ok=True)
json.dump({"tag": tag, "total": len(recs), "kinds": [[*k, v] for k, v in kinds.most_common()], "chars": [[*k, v] for k, v in chars.most_common()],
  "per": {k: v.most_common() for k, v in per.items()}, "rows": rows, "heads": heads}, open(f"out/teian_{tag}.json", "w", encoding="utf-8"), ensure_ascii=False, indent=0)
print(kinds.most_common(30))
