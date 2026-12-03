#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
refcheck.py

リファレンスチェック：refcheck_fetch.py が保存した公式ページを読み、サイトのデータと全件で突き合わせる。
取得側（stage2・stage8・stage10）とは別に書いた読み取り方で読むので、取得側の読み違いも見つけられる。

対象と比べる項目:
  1. 衆議院の名簿  氏名・ふりがな・会派・選挙区・当選回数、会派別の人数
  2. 参議院の名簿  氏名・本名・読み方・会派・選挙区・任期満了・正式会派名・当選回数・当選年・所属委員会、会派別の人数
  3. 参議院の本会議の投票結果  投票の件数、日付・案件名・賛成数・反対数、会派ごとの数、議員ごとの賛否
  4. 質問主意書  回次ごとの件数、番号・件名・提出者・答弁の有無、議員への紐づけ

出力: refcheck/report.json（差分の全件）と refcheck/report.md（要約）
使い方: python pipeline/refcheck.py   （先に refcheck_fetch.py を実行しておく）
"""

import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
RC = ROOT / "refcheck"
DATA = ROOT / "src" / "data"
ERA = {"令和": 2018, "平成": 1988, "昭和": 1925}
# 公式ページの間で字体が違うことがある文字（照合のときだけそろえる）
VARIANT = str.maketrans({"髙": "高", "﨑": "崎", "嶋": "島", "邊": "辺", "邉": "辺", "齋": "斎", "齊": "斉",
                         "濵": "浜", "濱": "浜", "德": "徳", "惠": "恵", "眞": "真", "國": "国", "澤": "沢",
                         "櫻": "桜", "槇": "槙", "冨": "富", "隆": "隆", "黒": "黒"})


def nk(s):
    """照合キー：NFKC・空白なし・末尾の「君」なし。"""
    s = unicodedata.normalize("NFKC", s or "")
    return re.sub(r"君$", "", re.sub(r"\s+", "", s))


def lk(s):
    return nk(s).translate(VARIANT)


def sp(s):
    """空白をそろえる（全角・半角・改行の並びを半角1つに）。"""
    return re.sub(r"[\s　]+", " ", unicodedata.normalize("NFKC", s or "")).strip()


def wareki(s):
    m = re.search(r"(令和|平成|昭和)\s*(元|\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日", unicodedata.normalize("NFKC", s or ""))
    if not m:
        return ""
    y = 1 if m.group(2) == "元" else int(m.group(2))
    return f"{ERA[m.group(1)] + y:04d}-{int(m.group(3)):02d}-{int(m.group(4)):02d}"


def years(s):
    out, era = [], None
    for m in re.finditer(r"(令和|平成|昭和)?\s*(元|\d+)\s*年", unicodedata.normalize("NFKC", s or "")):
        era = m.group(1) or era
        if era:
            out.append(ERA[era] + (1 if m.group(2) == "元" else int(m.group(2))))
    return out


MAN = json.loads((RC / "manifest.json").read_text(encoding="utf-8"))


def pages(kind):
    for x in MAN:
        if x["kind"] == kind and x.get("file"):
            b = (RC / "pages" / x["file"]).read_bytes()
            enc = "cp932" if "shugiin.go.jp" in x["url"] else "utf-8"
            yield x, BeautifulSoup(b.decode(enc, errors="replace"), "html.parser")


def load(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


report = {}


def put(section, key, item):
    report.setdefault(section, {}).setdefault(key, []).append(item)


# ───────────── 1・2. 名簿 ─────────────
master = load("members_master.json")["members"]
site = load("site_data.json")
cur = next(p for p in site["periods"] if p["label"] == site["meta"]["defaultPeriod"])
site_m = {m["id"]: m for m in cur["members"]}
mm = {m["id"]: m for m in master}


def check_roster_shu():
    off = {}
    asof = ""
    for x, s in pages("shu_list"):
        t = s.get_text(" ")
        m = re.search(r"(令和\s*\d+年\s*\d+月\s*\d+日)現在", unicodedata.normalize("NFKC", t))
        asof = asof or (wareki(m.group(1)) if m else "")
        for a in s.find_all("a", href=re.compile(r"itdb_giinprof\.nsf/html/profile/\d+\.html")):
            tr = a.find_parent("tr")
            tds = [td.get_text("", strip=True) for td in tr.find_all("td")]
            pid = re.search(r"profile/(\d+)\.html", a["href"]).group(1)
            name = re.sub(r"君$", "", sp(a.get_text("")))
            # 列：氏名・ふりがな・会派・選挙区・当選回数（氏名セルの位置から数える）
            i = next(k for k, td in enumerate(tr.find_all("td")) if td.find("a") is a or a in td.descendants)
            yomi, grp, dist, cnt = (sp(tds[i + 1]), sp(tds[i + 2]), unicodedata.normalize("NFKC", tds[i + 3]),
                                    unicodedata.normalize("NFKC", tds[i + 4]))
            hirei = dist.startswith("(比)")
            off[f"shu-{pid}"] = {
                "name": name, "yomi": yomi, "group": grp,
                "district": dist.replace("(比)", "").strip(), "districtType": "比例" if hirei else "小選挙区",
                "electionCount": int(re.match(r"\d+", cnt).group()) if re.match(r"\d+", cnt) else None,
                "electionNote": (re.search(r"\(([^)]+)\)", cnt) or [None, ""])[1],
            }
    ours = {i: m for i, m in mm.items() if m["house"] == "衆"}
    sec = "衆議院の名簿"
    report.setdefault(sec, {})["_件数"] = {"公式": len(off), "サイト": len(ours), "公式の時点": asof}
    for i in sorted(set(off) - set(ours)):
        put(sec, "公式にあってサイトにない", {"id": i, **off[i]})
    for i in sorted(set(ours) - set(off)):
        put(sec, "サイトにあって公式にない", {"id": i, "name": ours[i]["name"]})
    for i in sorted(set(off) & set(ours)):
        o, m, w = off[i], ours[i], site_m.get(i, {})
        if nk(o["name"]) != m["nameKey"] or nk(w.get("name")) != nk(o["name"]):
            put(sec, "氏名", {"id": i, "公式": o["name"], "サイト": w.get("name") or m["name"]})
        elif sp(w.get("name")) != sp(o["name"]):
            put(sec, "_氏名の空白だけ違う（姓名の間に半角スペースを入れる仕様）", {"id": i, "公式": o["name"], "サイト": w.get("name")})
        if nk(o["yomi"]) != nk(m["yomi"]):
            put(sec, "ふりがな", {"id": i, "name": o["name"], "公式": o["yomi"], "サイト": m["yomi"]})
        for f in ["group", "district", "districtType", "electionCount", "electionNote"]:
            ov, sv = o[f], m.get(f)
            if f in ("group", "district", "districtType", "electionCount") and w and w.get(f) != sv:
                put(sec, f"{f}（画面用データと名簿が不一致）", {"id": i, "name": o["name"], "名簿": sv, "画面": w.get(f)})
            if (nk(str(ov)) if isinstance(ov, str) else ov) != (nk(str(sv)) if isinstance(sv, str) else sv):
                put(sec, f, {"id": i, "name": o["name"], "公式": ov, "サイト": sv})
    # 議長・副議長：役員等一覧で「議長」「副議長」の文字のあとに最初に出る議員リンク
    for x, s in pages("shu_officer"):
        html = str(s)
        cut = html.find("委員長")
        posts = {}
        for post in ("副議長", "議長"):
            for mt in re.finditer(post, html[:cut if cut > 0 else None]):
                if post == "議長" and html[max(0, mt.start() - 1):mt.start()] == "副":
                    continue
                ml = re.search(r"profile/(\d+)\.html", html[mt.end():])
                if ml:
                    posts[f"shu-{ml.group(1)}"] = post
                    break
        report[sec]["_議長・副議長（公式）"] = {k: f"{v} {off.get(k, {}).get('name', '')}" for k, v in posts.items()}
        for i in sorted(set(ours)):
            if posts.get(i, "") != (ours[i].get("post") or ""):
                put(sec, "議長・副議長", {"id": i, "name": ours[i]["name"], "公式": posts.get(i, ""), "サイト": ours[i].get("post")})
            if site_m.get(i, {}).get("post", "") != (ours[i].get("post") or ""):
                put(sec, "議長・副議長（画面用データと名簿が不一致）", {"id": i, "name": ours[i]["name"]})
    # 会派別の人数
    for x, s in pages("shu_kaiha"):
        t = unicodedata.normalize("NFKC", s.get_text(" "))
        m = re.search(r"(令和\s*\d+年\s*\d+月\s*\d+日)現在", t)
        if not m or wareki(m.group(1)) < "2026-09-01":
            continue        # 古い版のページ
        cnt = {}
        for abbr, n in re.findall(r"\s(\S+)\s+(\d+)\(\d+\)", t):
            cnt[abbr] = int(n)
        if "無所属" in cnt:          # 略称の欄が空の行（無所属）は略称「無」で数える
            cnt["無"] = cnt.pop("無所属")
        ours_c = Counter(m["group"] for m in ours.values())
        report[sec]["_会派別の人数"] = {"公式の時点": wareki(m.group(1)), "公式": cnt, "サイト": dict(ours_c),
                                     "欠員": int((re.search(r"欠員\s+(\d+)", t) or [0, 0])[1])}
        for g in set(cnt) | set(ours_c):
            if g in ("計", "欠員") or cnt.get(g) == ours_c.get(g):
                continue
            if g in ours_c or g in cnt:
                put(sec, "会派別の人数", {"会派": g, "公式": cnt.get(g), "サイト": ours_c.get(g)})


def check_roster_san():
    sec = "参議院の名簿"
    off, asof = {}, ""
    for x, s in pages("san_list"):
        for a in s.find_all("a", href=re.compile(r"/profile/\d+\.htm")):
            tr = a.find_parent("tr")
            cells = tr.find_all(["td", "th"])
            i = next(k for k, c in enumerate(cells) if a in c.descendants)
            raw = sp(cells[i].get_text(" "))
            m = re.match(r"(.+?)\s*\[(.+)\]$", raw)
            name, real = (m.group(1), m.group(2)) if m else (raw, "")
            dist = sp(cells[i + 3].get_text(""))
            off[f"san-{re.search(r'profile/(\d+)', a['href']).group(1)}"] = {
                "name": name, "realName": real, "yomi": sp(cells[i + 1].get_text("")),
                "group": sp(cells[i + 2].get_text("")), "district": dist,
                "districtType": "比例" if dist == "比例" else "選挙区",
                "termEnd": wareki(cells[i + 4].get_text("")),
            }
    prof = {}
    for x, s in pages("san_profile"):
        for z in s(["script", "style"]):
            z.decompose()
        lines = [sp(l) for l in s.get_text("\n").split("\n") if sp(l)]
        p = {"committees": []}
        for k, l in enumerate(lines):
            if l == "所属会派":
                p["groupFull"] = lines[k + 1]
            if l.startswith("選挙種類") or l.startswith("選挙区・比例区"):
                parts = [q.strip() for q in lines[k + 1].split("/")]
                p["electionLine"] = lines[k + 1]
                mc = re.search(r"当選\s*(\d+)\s*回", lines[k + 1])
                p["electionCount"] = int(mc.group(1)) if mc else None
                yp = [q for q in parts if re.search(r"(令和|平成|昭和)", q) and "回" not in q and "月" not in q]
                p["electionYears"] = years(yp[0]) if yp else []
                p["termEnd"] = wareki(lines[k + 1])
                md = re.search(r"選挙区\((.+?)\)選出", lines[k + 1])
                p["profDistrict"] = md.group(1) if md else ("比例" if "比例" in lines[k + 1] else "")
            if l == "参議院における役職等一覧":
                for q in lines[k + 1:]:
                    if q.endswith("現在"):
                        continue
                    if len(q) > 60 or q.startswith("〒") or re.match(r"^(昭和|平成|令和)\S*年\S*月\S*日", q):
                        break
                    p["committees"].append(q)
        prof[f"san-{x['key']}"] = p
    ours = {i: m for i, m in mm.items() if m["house"] == "参"}
    report.setdefault(sec, {})["_件数"] = {"公式": len(off), "プロフィール": len(prof), "サイト": len(ours)}
    for i in sorted(set(off) - set(ours)):
        put(sec, "公式にあってサイトにない", {"id": i, **off[i]})
    for i in sorted(set(ours) - set(off)):
        put(sec, "サイトにあって公式にない", {"id": i, "name": ours[i]["name"]})
    for i in sorted(set(off) & set(ours)):
        o, m, w, p = off[i], ours[i], site_m.get(i, {}), prof.get(i, {})
        if nk(o["name"]) != m["nameKey"] or (w and sp(w.get("name")) != sp(o["name"])):
            put(sec, "氏名", {"id": i, "公式": o["name"], "サイト": w.get("name") or m["name"]})
        if nk(o["realName"]) != nk(m.get("realName")):
            put(sec, "本名", {"id": i, "name": o["name"], "公式": o["realName"], "サイト": m.get("realName")})
        for f in ["yomi", "group", "district", "districtType", "termEnd"]:
            if nk(o[f]) != nk(m.get(f)):
                put(sec, f, {"id": i, "name": o["name"], "公式": o[f], "サイト": m.get(f)})
        if not p:
            put(sec, "プロフィールが取れなかった", {"id": i, "name": o["name"]})
            continue
        if p.get("termEnd") and p["termEnd"] != o["termEnd"]:
            put(sec, "任期満了（一覧とプロフィールで不一致）", {"id": i, "name": o["name"], "一覧": o["termEnd"], "プロフィール": p["termEnd"]})
        if nk(p.get("groupFull")) != nk(m.get("groupFull")):
            put(sec, "正式会派名", {"id": i, "name": o["name"], "公式": p.get("groupFull"), "サイト": m.get("groupFull")})
        if p.get("electionCount") != m.get("electionCount"):
            put(sec, "当選回数", {"id": i, "name": o["name"], "公式": p.get("electionCount"), "サイト": m.get("electionCount")})
        if p.get("electionYears") != (m.get("electionYears") or []):
            put(sec, "当選年", {"id": i, "name": o["name"], "公式": p.get("electionYears"), "サイト": m.get("electionYears")})
        if p.get("electionYears") and m.get("firstElected") != min(p["electionYears"]):
            put(sec, "初当選年", {"id": i, "name": o["name"], "公式": min(p["electionYears"]), "サイト": m.get("firstElected")})
        opost = next((c for c in p["committees"] if c in ("議長", "副議長")), "")
        if opost != (m.get("post") or ""):
            put(sec, "議長・副議長", {"id": i, "name": o["name"], "公式": opost, "サイト": m.get("post")})
        if (w and w.get("post", "") != (m.get("post") or "")):
            put(sec, "議長・副議長（画面用データと名簿が不一致）", {"id": i, "name": o["name"], "名簿": m.get("post"), "画面": w.get("post")})
        oc = [nk(c) for c in p["committees"] if c not in ("議長", "副議長")]
        sc = [nk(c["name"] + (f"({c['role']})" if c.get("role") else "")) for c in m.get("committees", [])]
        if sorted(oc) != sorted(sc):
            put(sec, "所属委員会", {"id": i, "name": o["name"], "公式": [c for c in p["committees"] if c not in ("議長", "副議長")],
                                "サイト": [c["name"] + (f"（{c['role']}）" if c.get("role") else "") for c in m.get("committees", [])]})
    # 会派別の人数（正式名で数える）
    for x, s in pages("san_kaiha"):
        t = unicodedata.normalize("NFKC", s.get_text(" "))
        cnt = {g: int(n) for g, n in re.findall(r"\s([^\s\d()]+?)\s+(\d+)\(\d+\)\s+\d+\(\d+\)", t)}
        ours_c = Counter(m.get("groupFull") or "" for m in ours.values())
        ours_c["各派に属しない議員"] = ours_c.pop("各派に属しない議員", 0) or sum(
            1 for m in ours.values() if m["group"] == "無所属")
        report[sec]["_会派別の人数"] = {"公式": cnt, "サイト": dict(ours_c)}
        for g in cnt:
            if g in ("合計",):
                continue
            if cnt[g] != ours_c.get(g, 0):
                put(sec, "会派別の人数", {"会派": g, "公式": cnt[g], "サイト": ours_c.get(g, 0)})


# ───────────── 3. 参議院の投票結果 ─────────────
def check_votes():
    sec = "参議院の投票結果"
    data = load("votes_sangiin.json")
    dv = {v["id"]: v for v in data["votes"]}
    dm = data["members"]
    # 公式：一覧にある投票
    idx = {}
    pdfs = []
    for x, s in pages("vote_index"):
        for a in s.find_all("a", href=True):
            h = a["href"]
            m = re.search(r"(\d{3})-(\d{4})-v(\d+)\.htm$", h)
            if m and int(m.group(1)) == x["key"]:
                idx[f"{m.group(1)}-{m.group(2)}-v{m.group(3)}"] = x["key"]
            elif h.lower().endswith(".pdf"):
                pdfs.append({"回次": x["key"], "href": h, "text": sp(a.get_text(""))})
    report.setdefault(sec, {})["_件数"] = {"公式の一覧": len(idx), "サイト": len(dv),
                                          "一覧のPDF": len(pdfs), "回次別（公式）": dict(Counter(idx.values()))}
    if pdfs:
        report[sec]["一覧にあるPDF（対象外）"] = pdfs
    for i in sorted(set(idx) - set(dv)):
        put(sec, "公式にあってサイトにない投票", i)
    for i in sorted(set(dv) - set(idx)):
        put(sec, "サイトにあって公式の一覧にない投票", i)

    # 議員の名前 → id（参の現職。本名・字体違いでも引く）
    san = [m for m in master if m["house"] == "参"]
    shu_keys = {lk(m["name"]): m["id"] for m in master if m["house"] == "衆"}
    by = defaultdict(set)
    for m in san:
        for nm in {m["name"], m.get("realName") or ""} - {""}:
            by[lk(nm)].add(m["id"])
    for m in master:          # 参から衆に移った議員（衆の当選回数に「参○」）。参の現職に同名がいなければ当てる
        if m["house"] == "衆" and "参" in (m.get("electionNote") or "") and lk(m["name"]) not in by:
            by[lk(m["name"])].add(m["id"])

    mark_count = Counter()
    for x, s in pages("vote"):
        vid = re.search(r"(\d{3}-\d{4}-v\d+)\.htm", x["url"]).group(1)
        t = unicodedata.normalize("NFKC", s.get_text(" "))
        md = re.search(r"(\d{4})年\s*(\d+)月\s*(\d+)日", t)
        d = f"{int(md.group(1)):04d}-{int(md.group(2)):02d}-{int(md.group(3)):02d}" if md else ""
        mt = re.search(r"案件名\s*:\s*(.+?)\s*投票総数", t, re.S)
        title = sp(mt.group(1)) if mt else ""
        mtot = re.search(r"投票総数\s*(\d+)\s*賛成票\s*(\d+)\s*反対票\s*(\d+)", t)
        tot, yes, no = (int(mtot.group(1)), int(mtot.group(2)), int(mtot.group(3))) if mtot else (None, None, None)
        # 議員ごと：li.giin の中の span で賛否を読む（会派はその前の見出し）
        rows = []
        for li in s.find_all("li", class_="giin"):
            nm = sp(li.find(class_="names").get_text("")) if li.find(class_="names") else ""
            if li.find(class_="novote"):
                mk = "x"
            elif sp(li.find(class_="pros").get_text("")) if li.find(class_="pros") else "":
                mk = "y"
            elif sp(li.find(class_="cons").get_text("")) if li.find(class_="cons") else "":
                mk = "n"
            else:
                mk = "?"
            g = li.find_previous(string=re.compile(r"\(\s*\d+\s*名\s*\)|（\s*\d+\s*名\s*）"))
            grp = re.sub(r"[（(]\s*\d+\s*名\s*[）)]", "", sp(g)).strip() if g else ""
            rows.append((grp, mk, nm))
        c = Counter(mk for _, mk, _ in rows)
        mark_count.update(c)
        if yes is not None and (c["y"], c["n"]) != (yes, no):
            put(sec, "公式ページ内で賛否の人数と合計が合わない", {"id": vid, "合計": [yes, no], "議員の行": [c["y"], c["n"]]})
        if "?" in c:
            put(sec, "賛否を読めなかった行", {"id": vid, "件数": c["?"]})
        v = dv.get(vid)
        if not v:
            continue
        if v["d"] != d:
            put(sec, "日付", {"id": vid, "公式": d, "サイト": v["d"]})
        if nk(v["t"]) != nk(title):
            put(sec, "案件名", {"id": vid, "公式": title, "サイト": v["t"]})
        if (v["yes"], v["no"]) != (yes, no):
            put(sec, "賛成・反対の数", {"id": vid, "公式": [yes, no], "サイト": [v["yes"], v["no"]]})
        og = defaultdict(lambda: {"y": 0, "n": 0, "x": 0})
        for grp, mk, _ in rows:
            if mk in "ynx":
                og[grp][mk] += 1
        for grp in set(og) | set(v["groups"]):
            a_, b_ = og.get(grp, {"y": 0, "n": 0, "x": 0}), v["groups"].get(grp, {"y": 0, "n": 0, "x": 0})
            if (a_["y"], a_["n"]) != (b_["y"], b_["n"]):
                put(sec, "会派ごとの賛否の数", {"id": vid, "会派": grp, "公式": a_, "サイト": b_})
            if a_["x"] != b_["x"]:
                put(sec, "会派ごとの「投票なし」の数", {"id": vid, "会派": grp, "公式": a_["x"], "サイト": b_["x"]})
        # 議員ごと
        for grp, mk, nm in rows:
            ids = by.get(lk(nm), set())
            if len(ids) != 1:
                key = "議員別：参の現職に当たらない名前" if not ids else "議員別：同名で特定できない"
                put(sec, key, {"id": vid, "name": nm, "賛否": mk, "衆の現職": shu_keys.get(lk(nm), "")})
                continue
            mid = next(iter(ids))
            got = dm.get(mid, {}).get(vid)
            if got is None:
                put(sec, "議員別：サイトに賛否がない", {"id": vid, "member": mid, "name": nm, "公式": mk})
            elif got[0] != mk:
                put(sec, "議員別：賛否が違う", {"id": vid, "member": mid, "name": nm, "公式": mk, "サイト": got[0]})
        # サイトにあって公式にない議員の賛否
        off_ids = {next(iter(by[lk(nm)])) for _, _, nm in rows if len(by.get(lk(nm), ())) == 1}
        for mid, vs in dm.items():
            if vid in vs and mid not in off_ids:
                put(sec, "議員別：公式にない賛否がサイトにある", {"id": vid, "member": mid, "サイト": vs[vid][0]})
    report[sec]["_公式の賛否の内訳"] = dict(mark_count)


# ───────────── 4. 質問主意書 ─────────────
def check_shuisho():
    sec = "質問主意書"
    data = load("shuisho.json")
    off = {}
    for x, s in pages("shuisho_san"):
        sess = x["key"]
        for a in s.find_all("a", href=re.compile(r"meisai/m\d+\.htm")):
            no = int(re.search(r"m\d{3}(\d+)\.htm", a["href"]).group(1))
            tr = a.find_parent("tr").find_next_sibling("tr")
            who = sp(tr.find("th", string=re.compile("提出者")).find_next_sibling("td").get_text(""))
            ans = bool(tr.find("a", href=re.compile(r"touh/t\d+\.htm")))
            off[("参", sess, no)] = {"t": sp(a.get_text("")), "who": who, "a": ans}
    for x, s in pages("shuisho_shu"):
        sess = x["key"]
        for tr in s.find_all("tr"):
            c = {}
            for td in tr.find_all("td"):
                h = td.get("headers")
                c[h[0] if isinstance(h, list) else h] = sp(td.get_text(""))
            if not re.fullmatch(r"\d+", c.get("SHITSUMON.NUMBER", "")):
                continue
            off[("衆", sess, int(c["SHITSUMON.NUMBER"]))] = {
                "t": c.get("SHITSUMON.KENMEI", ""), "who": c.get("SHITSUMON.TEISHUTSUSHA", ""),
                "a": c.get("SHITSUMON.STATUS", "") == "答弁受理", "status": c.get("SHITSUMON.STATUS", "")}
    ours = {}
    for mid, items in data["members"].items():
        for it in items:
            ours.setdefault((it["h"], it["s"], it["n"]), []).append((mid, it))
    per_off = Counter((h, s) for h, s, _ in off)
    meta = data["meta"]["sessions"]
    report.setdefault(sec, {})["_件数"] = {
        "公式": len(off), "サイトの取得件数": data["meta"]["total"], "議員に紐づいた件数": sum(len(v) for v in ours.values()),
        "回次別": {f"{s}{h}": {"公式": per_off[(h, s)], "サイト": meta.get(str(s), {}).get(h)}
                for h, s in sorted(per_off, key=lambda k: (k[1], k[0]))}}
    for (h, s), n in per_off.items():
        if meta.get(str(s), {}).get(h) != n:
            put(sec, "回次ごとの件数", {"院": h, "回次": s, "公式": n, "サイト": meta.get(str(s), {}).get(h)})
    by = defaultdict(set)
    for m in master:
        for nm in {m["name"], m.get("realName") or ""} - {""}:
            by[(m["house"], lk(nm))].add(m["id"])
    for k, lst in sorted(ours.items()):
        o = off.get(k)
        for mid, it in lst:
            if not o:
                put(sec, "サイトにあって公式にない", {"key": list(k), "member": mid, "t": it["t"]})
                continue
            m = mm[mid]
            whos = [lk(w) for w in re.split(r"[、,]", re.sub(r"外\S+名$", "", o["who"]))]   # 「○○君外三名」
            if m["house"] != k[0] or (lk(m["name"]) not in whos and lk(m.get("realName") or "-") not in whos):
                put(sec, "提出者と紐づけた議員が違う", {"key": list(k), "公式の提出者": o["who"], "紐づけ": f"{mid} {m['name']}"})
            if nk(it["t"]) != nk(o["t"]):
                put(sec, "件名", {"key": list(k), "公式": o["t"], "サイト": it["t"]})
            if it["a"] != o["a"]:
                put(sec, "答弁の有無", {"key": list(k), "公式": o["a"], "サイト": it["a"], "公式の状況": o.get("status", "")})
            want = (f"https://www.sangiin.go.jp/japanese/joho1/kousei/syuisyo/{k[1]}/meisai/m{k[1]}{k[2]:03d}.htm"
                    if k[0] == "参" else
                    f"https://www.shugiin.go.jp/internet/itdb_shitsumon.nsf/html/shitsumon/{k[1]}{k[2]:03d}.htm")
            if it["u"] != want:
                put(sec, "リンク先", {"key": list(k), "公式": want, "サイト": it["u"]})
    # 公式にあって、提出者が現職なのにサイトで紐づいていない
    for k, o in sorted(off.items()):
        if k in ours:
            continue
        names = [w for w in re.split(r"[、,]", re.sub(r"外\S+名$", "", o["who"])) if w]
        hit = [next(iter(by[(k[0], lk(w))])) for w in names if len(by.get((k[0], lk(w)), ())) == 1]
        if hit:
            put(sec, "現職の提出なのに紐づいていない", {"key": list(k), "提出者": o["who"], "議員": hit, "t": o["t"]})
        else:
            other = [w for w in names if by.get(("衆" if k[0] == "参" else "参", lk(w)))]
            put(sec, "_紐づかない（元議員など）", {"key": list(k), "提出者": o["who"], "いまは他院": bool(other)})


def main():
    for f in (check_roster_shu, check_roster_san, check_votes, check_shuisho):
        try:
            f()
        except Exception as e:
            import traceback
            traceback.print_exc()
            report.setdefault("_エラー", []).append(f"{f.__name__}: {e}")
    (RC / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    lines = ["# リファレンスチェックの結果", ""]
    for sec, body in report.items():
        lines.append(f"## {sec}")
        if isinstance(body, list):
            lines += [f"- {x}" for x in body]
            continue
        for k, v in body.items():
            if k.startswith("_") and not isinstance(v, list):
                lines.append(f"- {k[1:]}: {json.dumps(v, ensure_ascii=False)}")
            elif isinstance(v, list):
                lines.append(f"- {k.lstrip('_')}: {len(v)}件")
        lines.append("")
    (RC / "report.md").write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
