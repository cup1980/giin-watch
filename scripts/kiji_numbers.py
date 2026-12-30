#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
読みもの（src/kiji.js）のうち、数字で作った記事の数を src/data から数え直して表示する。サイトのビルドには使わない。

  python3 scripts/kiji_numbers.py jikan    議席の68%を持つ自民党 質疑の時間は10%だった
  python3 scripts/kiji_numbers.py zero     国会で「質疑0件」の155人 何をしていたのか
  python3 scripts/kiji_numbers.py yosan    参議院の予算委員会だけ 質問が短くて多い
  python3 scripts/kiji_numbers.py hyo      立憲民主党は法案の89%で自民党と同じ側だった

「能登半島地震から3年」の数字は、ブランチ data-probe-noto の out/（会議録APIの発言の数）から数えた。
会議録や審議中継のデータが更新されると数は変わる。記事には数えた日の範囲を書いてある。
"""
import json
import statistics
import sys
from collections import Counter, defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "src" / "data"
load = lambda p: json.loads((DATA / p).read_text(encoding="utf-8"))
MEMBERS = {m["id"]: m for m in load("members_master.json")["members"]}
SPEECH = {"2025": "speech/speech_2025-01-01_2025-12-31.json", "2026": "speech/speech_2026-01-01_2026-12-04.json"}
PARTY = {"自由民主党・無所属の会": "自民", "中道": "中道", "日本維新の会": "維新", "国民民主党・無所属クラブ": "国民民主", "参政党": "参政",
         "チームみらい": "みらい", "日本共産党": "共産", "無所属": "無所属・志士", "志士の会": "無所属・志士"}
GROUP = {"自民": "自民", "中道": "中道", "維新": "維新", "国民": "国民民主", "参政": "参政", "みらい": "みらい", "共産": "共産", "無": "無所属・志士", "志士": "無所属・志士"}


def video():
    for f in sorted((DATA / "webtv").glob("2026-*.json")):
        yield from json.loads(f.read_text(encoding="utf-8"))["meetings"]


def questioners(x):
    """質疑に立った人。答弁者として載っている人と参考人は外す"""
    ans = {a["name"] for a in x.get("answerers") or []}
    return [s for s in x["speakers"] if s["kind"] == "question" and s["name"] not in ans and "参考人" not in s["label"]]


def jikan():
    seats = Counter(GROUP[m["group"]] for m in MEMBERS.values() if m["house"] == "衆")
    minutes, per_meeting, all_minutes, people = Counter(), defaultdict(Counter), Counter(), defaultdict(set)
    n = 0
    for x in video():
        if x["house"] != "衆":
            continue
        for s in questioners(x):
            g = PARTY[s["label"]]
            all_minutes[g] += s.get("minutes") or 0
            if s.get("id"):
                people[g].add(s["id"])
            if x.get("answerers"):
                minutes[g] += s["minutes"]
                per_meeting[x["name"]][g] += s["minutes"]
        n += bool(x.get("answerers"))
    total, all_seats = sum(minutes.values()), sum(seats.values())
    chars = Counter()
    for m in load(SPEECH["2026"])["members"]:
        if m["house"] == "衆":
            chars[GROUP[MEMBERS[m["id"]]["group"]]] += m["questionChars"] or 0
    return {"会議": n, "合計分": total, "議席": {g: round(seats[g] / all_seats * 100, 1) for g in seats}, "時間": {g: round(v / total * 100, 1) for g, v in minutes.items()},
            "1人あたり": {g: round(v / seats[g]) for g, v in minutes.items()}, "議席どおりの時間": round(total * seats["自民"] / all_seats / 60), "実際の時間": round(minutes["自民"] / 60),
            "質問に立った人": {g: [len(people[g]), seats[g]] for g in people}, "与党": round((minutes["自民"] + minutes["維新"]) / total * 100, 1),
            "すべての会議での自民": round(all_minutes["自民"] / sum(all_minutes.values()) * 100, 1),
            "会議別": {k: [sum(c.values()), round(c["自民"] / sum(c.values()) * 100, 1), round(c["維新"] / sum(c.values()) * 100, 1)] for k, c in per_meeting.items() if sum(c.values()) >= 400},
            "1人あたりの字数": {g: round(chars[g] / seats[g]) for g in seats}}


def zero():
    speech = {m["id"]: m for m in load(SPEECH["2026"])["members"]}
    asked, chaired, answered = set(), set(), set()
    for x in video():
        for s in questioners(x):
            # 12/23 の参院本会議の藤川政人議員は決議案の説明なので質問に数えない
            if s.get("id") and not (s["name"] == "藤川政人" and x["date"] == "2026-12-23"):
                asked.add(s["id"])
        chaired |= {s["id"] for s in x["speakers"] if s["kind"] == "chair" and s.get("id")}
        answered |= {a["id"] for a in x.get("answerers") or [] if a.get("id")}
    kind, groups = {}, defaultdict(Counter)
    for i, m in MEMBERS.items():
        s = speech[i]
        kind[i] = ("質疑あり" if s["questionCount"] else "中継で質疑" if i in asked else "答弁する側" if s["answerCount"] or i in answered
                   else "進行する側" if s["chairOf"] or i in chaired else "記録なし")
        groups[kind[i]][m["group"]] += 1
    papers = {i: sum(1 for q in v if q["s"] >= 220) for i, v in load("shuisho.json")["members"].items() if i in MEMBERS}
    papers = {i: n for i, n in papers.items() if n}
    oral = {i for i, k in kind.items() if k in ("質疑あり", "中継で質疑")}
    size, count = Counter(m["group"] for m in MEMBERS.values()), Counter()
    for i, n in papers.items():
        count[MEMBERS[i]["group"]] += n
    return {"内訳": dict(Counter(kind.values())), "会派": {k: dict(c) for k, c in groups.items() if k != "質疑あり"}, "主意書": sum(papers.values()), "出した人": len(papers),
            "4つのマス": [[len(oral & set(papers)), len(oral - set(papers))], [len(set(papers) - oral), len(set(MEMBERS) - oral - set(papers))]],
            "1人あたりの主意書": {g: [n, size[g], round(n / size[g], 1)] for g, n in count.most_common()},
            "多い人": [[MEMBERS[i]["name"], n, speech[i]["questionCount"]] for i, n in sorted(papers.items(), key=lambda z: -z[1])[:3]],
            "主意書のほうが多い人": [[MEMBERS[i]["name"], n, speech[i]["questionCount"]] for i, n in papers.items() if n > speech[i]["questionCount"]]}


def yosan():
    out = {}
    for y, f in SPEECH.items():
        cs = load(f)["committees"]
        for h in "衆参":
            def stat(sel):
                q, c = sum(x["questionCount"] for x in sel), sum(x["questionChars"] for x in sel)
                turns = [p["count"] for x in sel for s in x["sittings"] for p in s.get("questioners") or []]
                return [round(c / q), round(sum(turns) / len(turns), 1), max(turns)]
            out[f"{y} {h} 予算委"] = stat([x for x in cs if x["house"] == h and x["name"] == "予算委員会"])
            out[f"{y} {h} ほか"] = stat([x for x in cs if x["house"] == h and x["name"].endswith("委員会") and "分科会" not in x["name"] and x["name"] != "予算委員会" and x["questionCount"] >= 200])
    b = next(x for x in load(SPEECH["2026"])["committees"] if x["house"] == "衆" and x["name"] == "予算委員会")
    out["質疑のあった会議"] = sum(1 for s in b["sittings"] if s.get("questioners"))
    out["回数の多い人"] = [[MEMBERS[q["id"]]["name"], q["sittings"]] for q in sorted(b["questioners"], key=lambda q: -q["sittings"])[:2]]
    out["自民"] = [q["sittings"] for q in b["questioners"] if MEMBERS[q["id"]]["group"] == "自民"]
    return out


def hyo():
    names = [("自由民主党", "自民"), ("立憲", "立憲"), ("国民民主", "国民民主"), ("公明", "公明"), ("維新", "維新"), ("参政", "参政"), ("共産", "共産"), ("れいわ", "れいわ・いのち"),
             ("いのち", "れいわ・いのち"), ("保守", "保守"), ("沖縄", "沖縄の風"), ("みらい", "みらい"), ("社会民主", "社民")]
    bills = []
    for x in load("votes_sangiin.json")["votes"]:
        if "法案" not in x["t"] and "法律案" not in x["t"]:
            continue
        side, votes = {}, {}
        for g, c in x["groups"].items():
            p = next((b for a, b in names if a in g), None)
            if p:
                votes[p] = c["y"]
                if c["y"] != c["n"]:
                    side[p] = c["y"] > c["n"]
        bills.append((x, side, votes))
    late = [b for b in bills if b[0]["s"] >= 219]
    parties = [p for p in dict.fromkeys(b for _, b in names) if p != "自民"]
    pct = lambda a: round(sum(a) / len(a) * 100, 1)
    return {"法案": len(bills), "期間": [min(b[0]["d"] for b in bills), max(b[0]["d"] for b in bills)], "反対0": sum(1 for b in bills if b[0]["no"] == 0),
            "同じ側": {p: pct([s[p] == s["自民"] for _, s, _ in bills if p in s]) for p in parties}, "立憲と自民が同じ": sum(s["立憲"] == s["自民"] for _, s, _ in bills),
            "連立後の法案": len(late), "与党だけで過半数": sum(1 for x, _, v in late if (v["自民"] + v["維新"]) * 2 > x["yes"] + x["no"]),
            "賛成": {p: pct([s[p] for _, s, _ in late if p in s]) for p in parties}, "否決": [[x["d"], x["yes"], x["no"], x["t"][-14:]] for x, _, _ in bills if x["yes"] < x["no"]],
            "割れた法案": [[x["d"], f'{x["yes"]}–{x["no"]}', "・".join(p for p in parties if p != "立憲" and s.get(p) == s["立憲"])] for x, s, _ in reversed(bills) if s["立憲"] != s["自民"]]}


if __name__ == "__main__":
    for k in sys.argv[1:] or ["jikan", "zero", "yosan", "hyo"]:
        print(f"== {k}")
        print(json.dumps(globals()[k](), ensure_ascii=False, indent=1))
