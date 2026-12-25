#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
stage3_collect_speech.py

国会会議録APIから期間内の全発言を取得し、議員マスタに紐づけて集計する。

【方式】議員別に検索するのではなく、期間内の全発言を取得して発言者で束ねる。
  712名×検索だと発言0件の議員にもリクエストが要るため、全件取得の方が効率的。

【名寄せ】氏名のみで突合（プローブでマッチ率100%を実証済み）
  - nameOfHouse は「会議の開催院」であり所属院ではないため結合キーに使えない
    （例: 衆院議員の茂木敏充が外務大臣として参議院の会議に出ると 参議院 になる。
      両院協議会では「両院」になる）
  - 唯一の同姓同名（鬼木誠）のみ会派で判別する
  - speakerGroup が空 ＝ 議員以外（政府参考人・官僚）／「会議録情報」等のメタ行 → 除外

【発言の分類】
  発言本文は「○{役割ラベル}　{本文}」の形式で始まる。このラベルで役割が分かる。
    ○國場委員長　…            → 議事進行（委員長）
    ○古屋会長　…              → 議事進行（審査会長）
    ○委員長（古川俊治君）　…  → 議事進行（参院形式）
    ○東田淳平君　…            → 質疑（一般議員）
  さらに speakerPosition（肩書き）が入っていれば答弁側。
    - 議事進行 : ラベルが 委員長/会長/議長/主査 等で終わる
    - 答弁     : speakerPosition あり（大臣・副大臣・政務官）
    - 質疑     : 上記以外（平場の議員）
  ※議事進行を質疑に含めると、委員長を務める議員の質疑数だけ不当に膨らむため必ず分離する。
    - 議事進行（職務代行）: 委員長・会長が決まるまで（または欠けている間・席を外している間）に進行した議員の発言。
                       決まるまでの進行役はラベルが平場の議員と同じ「○○委員」「○○君」なので、会議の冒頭の宣言で判定する。
                       参議院で委員長の代わりに進行する理事は「○理事（○○君）」と記録される（acting_chairs）。
                       議事進行に数えるが、委員長ではないので chairOf・chairs には入れない。
    - 委員長報告など : 本会議での委員長報告・趣旨説明・提出者の答弁、短い動議。
                       ラベルは平場の議員と同じ「○○○君」で speakerPosition も空のため、本文で判定する（is_formal）。
                       委員会で法案の提出者・発議者・修正案提出者として答弁した発言は、ラベルと出席者欄で判定する（sponsor_answers）。
                       質疑には数えず formalCount に分ける。

【発言明細】議員ごとに直近10件の質疑を「400字抜粋＋公式リンク」で保持する。
  全文は保存しない（容量と権利面の配慮。全文は公式リンク先で読む）。
  抜粋は発言者ラベル（○○○君）と冒頭の挨拶・名乗り定型をスキップしてから切り出す。

【副産物】議事進行ラベルから「誰がどの会議の委員長か」を抽出する。
  衆院名簿には委員会情報が無いため、この情報で補完できる（役職バイアス補正にも使う）。

【会派の移り変わり】発言レコードの speakerGroup（発言時の会派）を議員ごとに日付順でまとめ、
  groupHistory として出す。名簿の会派は「現在」なので、過去の期間の表示にはこちらを使う。

出力 src/data/speech_stats.json:
  meta       : 集計期間・収集日時・総件数・診断値
  members    : 議員ごとの集計
      id, name, house, group, electionCount
      speechCount    : 発言総数（議事進行を除く）
      questionCount  : 質疑数 ★中核指標
      answerCount    : 答弁数（政府側）
      procedureCount : 議事進行の発言数（参考値・質疑には含めない）
      formalCount    : 委員長報告・趣旨説明・提出者の答弁・動議の発言数（質疑には含めない）
      questionChars  : 質疑の総文字数
      meetings       : 会議別の質疑数（全会議。[{name, house, cid, count}]。house は開催院、cid は会議ID）
      chairOf        : 議事進行役を務めた会議名のリスト
      recentQuestions: 直近の質疑 最大10件 [{date, meeting, excerpt, url}]
      questionDays    : 質疑に立った日数（質疑の発言があった日付の数）
      questionSittings: 質疑に立った会議数（会議録1号＝1回。同日に2つの委員会なら2）
      monthly         : 月別の質疑発言数 {"2026-03": 41, ...}
      answerMonthly   : 月別の答弁発言数（政府側）
      recentSittings  : 直近の会議 最大8件
                        [{date, meeting, count, chars, url, excerpts:[{excerpt, url}]}]

  committees : 会議（委員会等）ごとの集計。会議ID（cid）は「開催院の略号-会議名のハッシュ8桁」で期間をまたいで同じ
      id, house(衆/参/両院), name, sittingCount, questionCount, questionChars,
      questionCount / monthly は名簿外（元議員等）の質疑も含む。名簿の議員だけの件数は rosterQuestionCount
      questioners [{id, count, sittings}] / formerQuestioners [{name, group, count}]
      answerers [{id, count}] / chairs [{id, count}] / monthly {"2026-03": n}
      sittings   : 期間内の全会議 [{issueID, date, issue, url, questioners:[{id|name, count}], answerers:[id]}]

【質疑数の読み方】questionCount は「発言の数」であり「質問に立った回数」ではない。
  1回の質疑では質問→答弁→再質問…と往復するため、1日で10〜30発言になる。
  立った回数に近いのは questionSittings / questionDays。画面では両方を出す。

使い方:
    DATE_FROM=2026-01-01 DATE_UNTIL=2026-06-30 python stage3_collect_speech.py

依存: requests
"""

import hashlib
import json
import os
import re
import sys
sys.stdout.reconfigure(line_buffering=True)  # Actionsのログに進捗を逐次出す
import time
import unicodedata
from calendar import monthrange
from collections import Counter, defaultdict
from datetime import date, datetime
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
MASTER = ROOT / "src" / "data" / "members_master.json"
OUT_DIR = ROOT / "src" / "data" / "speech"      # 期間別に蓄積する
INDEX = ROOT / "src" / "data" / "speech_index.json"  # 収集済み期間の目次

ENDPOINT = "https://kokkai.ndl.go.jp/api/speech"
SLEEP = float(os.environ.get("SLEEP", "3.0"))
TIMEOUT = 30
SOURCE = "国会会議録検索システム（国立国会図書館）"
# 名乗りのUser-Agent。既定の「python-requests/…」は機械的アクセスとして拒否されることがあるため
UA = "giin-watch/1.0 (+https://pl.giin-watch.com; public statistics of Diet questioning)"
HTTP = requests.Session()
HTTP.headers.update({"User-Agent": UA, "Accept": "application/json"})

def _d(s, default):
    return datetime.strptime(s, "%Y-%m-%d").date() if s else default

DATE_FROM = _d(os.environ.get("DATE_FROM"), date(2026, 1, 1))
DATE_UNTIL = _d(os.environ.get("DATE_UNTIL"), date(2026, 6, 30))

NON_PERSON = {"会議録情報", "会議録情報等"}

# 発言本文の接頭ラベル： ○{ラベル}　{本文}
PREFIX_RE = re.compile(r"^○\s*([^\s　]+)[\s　]")
# 議事進行役を示す語尾（括弧内を除いた上で判定する）
PROC_SUFFIX = ("委員長", "会長", "議長", "主査", "小委員長",
               "委員長代理", "会長代理", "分科会長", "座長")


EXCERPT_LEN = 400
SITTINGS_MAX = 8           # 議員ごとに保持する直近の会議数
EXCERPTS_PER_SITTING = 2   # 会議1件あたりの抜粋数
GREET_WORDS = ("おはよう", "こんにちは", "お疲れさま", "御苦労さま")

def _is_boilerplate(sent):
    """冒頭の挨拶・名乗り定型か（本題を優先して抜粋するためスキップ対象）。"""
    if any(w in sent for w in GREET_WORDS):
        return True
    if "よろしくお願い" in sent:
        return True
    # 「自由民主党の○○でございます」等の名乗り：会派語を含み です/ます 止まり
    if re.search(r"(です|でございます|と申します|であります)$", sent) and        re.search(r"(党|会派|クラブ|新緑風会|議員団|の会|無所属)", sent):
        return True
    if "質問の機会" in sent and len(sent) <= 45:
        return True
    return False


def make_excerpt(body, limit=EXCERPT_LEN):
    """発言本文 → 抜粋。○ラベル除去 → 空白圧縮 → 冒頭定型を最大3文スキップ → limit字。"""
    t = (body or "").strip()
    m = PREFIX_RE.match(t)
    if m:
        t = t[m.end():]
    t = re.sub(r"\s+", "", t)
    parts = t.split("。")
    i, skipped = 0, 0
    while i < len(parts) - 1 and i < 3:
        sent = parts[i]
        if _is_boilerplate(sent) and skipped + len(sent) <= 120:
            skipped += len(sent) + 1
            i += 1
        else:
            break
    rest = "。".join(parts[i:]).lstrip("。")
    if not rest:
        rest = t
    return rest[:limit]


def speech_url(r):
    """発言への公式リンク。APIのspeechURLを優先し、無ければIDから組み立てる。"""
    u = (r.get("speechURL") or "").strip()
    if u:
        return u
    iid = r.get("issueID") or ""
    order = r.get("speechOrder")
    if iid and order is not None:
        return f"https://kokkai.ndl.go.jp/#/detail?minId={iid}&spkNum={order}"
    return ""


HOUSE_SHORT = {"衆議院": ("shu", "衆"), "参議院": ("san", "参")}


def committee_key(r):
    """会議の開催院と会議名 → (cid, 院の略称, 会議名)。cid は期間をまたいで同じ値になる"""
    venue = (r.get("nameOfHouse") or "").strip()
    name = (r.get("nameOfMeeting") or "").strip()
    slug, short = HOUSE_SHORT.get(venue, ("ryo", "両院"))
    return f"{slug}-{hashlib.sha1(name.encode('utf-8')).hexdigest()[:8]}", short, name


def norm_name(s):
    s = unicodedata.normalize("NFKC", s or "")
    return re.sub(r"\s+", "", s).strip()


def speech_label(body):
    """発言本文の接頭ラベルを返す。無ければ ""。"""
    m = PREFIX_RE.match(body or "")
    return m.group(1) if m else ""


def is_procedure(label):
    """ラベルが議事進行役か。'委員長（古川俊治君）'→括弧を除いて'委員長'で判定。"""
    if not label:
        return False
    core = re.sub(r"[（(][^）)]*[）)]", "", label).strip()
    return core.endswith(PROC_SUFFIX)


# 委員長・会長が決まるまで（または欠けている間）の進行役が、会議の冒頭で述べる宣言。
#   衆：「これより会議を開きます。衆議院規則第百一条第四項の規定によりまして、委員長が選任されるまで、私が委員長の職務を行います」
#   参：「ただいまから…特別委員会を開会いたします。本院規則第八十条第二項の規定により、年長のゆえをもちまして私が委員長の選任につきその議事を主宰いたします」
#   欠員：「ただいまから議院運営委員会を開会いたします。委員長が欠員となっておりますので、私が委員長の職務を行います」
OPENING_RE = re.compile(r"(会議を開きます|開会いたします|開会します)")
#   情報監視審査会（休憩のあと）：「休憩前に引き続き会議を開きます。これより会長の互選を行います」
ACTING_RE = re.compile(r"(私が[^。]{0,20}(委員長|会長|座長|主査)(の職務を行|の選任につき[^。]{0,10}議事を主宰|の互選[^。]{0,10}主宰)"
                       r"|これより(委員長|会長)の互選を行います)")


# 参議院で委員長の代わりに進行する理事。質疑に立つ理事は「○○○君」と記録されるので、このラベルは進行中だけに付く
DEPUTY_LABEL_RE = re.compile(r"^理事[（(].+[）)]$")


def acting_chairs(recs):
    """委員長・会長の職務を代わりに行った発言 → {(issueID, speechOrder)}。
    1. ラベルが「理事（○○君）」の発言。
    2. 会議の最初の発言者が冒頭でその旨を宣言した場合に、委員長・会長が発言を始めるまでの同じ人の発言
       （同じ会議のあとの質疑や、質疑の中で定型句に触れただけの発言を巻き込まないため）。"""
    by_meeting = defaultdict(list)
    for r in recs:
        if r.get("issueID") and (r.get("speaker") or "") not in NON_PERSON:
            by_meeting[r["issueID"]].append(r)
    out = set()
    for iid, rows in by_meeting.items():
        rows.sort(key=lambda r: int(r.get("speechOrder") or 0))
        out.update((iid, r.get("speechOrder")) for r in rows if DEPUTY_LABEL_RE.match(speech_label(r.get("speech"))))
        first = rows[0]
        head = re.sub(r"[\s　]+", "", first.get("speech") or "")[:300]
        if is_procedure(speech_label(first.get("speech"))) or not (OPENING_RE.search(head) and ACTING_RE.search(head)):
            continue
        who = norm_name(first.get("speaker"))
        for r in rows:
            if is_procedure(speech_label(r.get("speech"))):
                break
            if norm_name(r.get("speaker")) == who:
                out.add((iid, r.get("speechOrder")))
    return out


# 委員会で法案の提出者・発議者・修正案提出者として答弁する議員のラベル（speakerPosition は空）
#   参議院の委員会に来た衆議院議員：「衆議院議員（○○君）」（衆議院の委員会に来た参議院議員も同じ形とみて拾う）
#   衆議院の委員会：「○○議員」（委員として質疑に立つ人は「○○委員」）
OTHER_HOUSE_RE = re.compile(r"^(衆議院|参議院)議員[（(].+[）)]$")
#   参議院の委員会に来たほかの参議院議員：「委員以外の議員（○○君）」。質疑に立つ人も同じラベルなので、
#   会議録の出席者欄に「発議者　○○君」「修正案提出者　○○君」とある人だけを対象にする
NON_MEMBER_RE = re.compile(r"^委員以外の議員[（(].+[）)]$")
SPONSOR_LIST_RE = re.compile(r"(?:発議者|提出者)[\s　]+([^\r\n（(]+?)君")


def sponsor_answers(recs):
    """法案の提出者などとしての答弁・説明 → {(issueID, speechOrder)}。
    2026年6〜7月の会議録では、この形のラベルの発言（衆502件・参495件）はすべて答弁か説明だった。
    提出者が自分の所属する委員会で「○○委員」「○○○君」として答えた発言は、質疑と見分けられないので対象外。"""
    sponsors = defaultdict(set)
    for r in recs:
        if (r.get("speaker") or "") in NON_PERSON:
            sponsors[r.get("issueID")].update(norm_name(x) for x in SPONSOR_LIST_RE.findall(r.get("speech") or ""))
    out = set()
    for r in recs:
        if (r.get("speaker") or "") in NON_PERSON:
            continue
        label = speech_label(r.get("speech"))
        core = re.sub(r"[（(][^）)]*[）)]", "", label)
        if (OTHER_HOUSE_RE.match(label)
                or (r.get("nameOfHouse") == "衆議院" and core.endswith("議員") and not core.startswith("委員"))
                or (NON_MEMBER_RE.match(label) and norm_name(r.get("speaker")) in sponsors[r.get("issueID")])):
            out.add((r.get("issueID"), r.get("speechOrder")))
    return out


# 質疑以外の定型の発言（formal）：最初の1文の結びで判定する。ラベルは平場の議員と同じ「○○○君」、
# speakerPosition も空のため、本文で見るしかない。2025年4〜6月の本会議307件で確認すると146件が該当した
# （委員会では916件中1件＝附帯決議の趣旨説明のみ）。
_END = "(申し上げます|いたします|します)$"
FORMAL_FIRST = [
    # 委員長報告：「…委員会における審査の経過と結果を御報告申し上げます」「…調査会の調査報告につきまして、その概要を御報告申し上げます」
    re.compile("(経過|結果|概要|状況)[^。]{0,20}御?報告を?" + _END),
    # 中間報告：「…特別委員会の調査の中間報告を申し上げます」
    re.compile("中間報告を申し上げます$"),
    # 趣旨説明：「…法律案につきまして、提案の趣旨を御説明申し上げます」
    re.compile("(趣旨|提案理由)[^。]{0,25}御?説明を?" + _END),
    # 年次報告：「…年次報告書を取りまとめ、議長に提出をいたしました」
    re.compile("報告書[^。]*提出(を)?いたしました$"),
    # 提出者（発議者）の答弁：「…についてお尋ねをいただきました」
    re.compile("(お尋ね|御質問|御質疑|質問)を?いただきました$"),
]
# 短い動議：「委員長の選任は、主宰者の指名に一任することの動議を提出いたします」、
# 衆議院本会議の「質疑は延期し、…本日はこれにて散会されることを望みます」など
MOTION_RE = re.compile(r"(動議を提出(いた|し)|散会されることを望みます)")
MOTION_MAX_CHARS = 200


def is_formal(body):
    """委員長報告・趣旨説明・提出者の答弁・動議か。最初の1文の結びで見る
    （質疑の途中でこうした語に触れる発言を拾わないため）。"""
    t = PREFIX_RE.sub("", (body or "").strip(), count=1)
    first = re.sub(r"[\s　]+", "", t.split("。", 1)[0])
    if any(r.search(first) for r in FORMAL_FIRST):
        return True
    return len(t) <= MOTION_MAX_CHARS and bool(MOTION_RE.search(t))


def fetch_page(dfrom, duntil, start, retries=3):
    """1ページ取得。通信エラーは指数バックオフで再試行する（長時間実行の保険）。"""
    params = {"from": dfrom.isoformat(), "until": duntil.isoformat(),
              "maximumRecords": 100, "startRecord": start, "recordPacking": "json"}
    last = None
    for i in range(retries):
        try:
            r = HTTP.get(ENDPOINT, params=params, timeout=TIMEOUT)
            if r.status_code == 403:
                # 拒否の理由が本文に出ることがあるので残す（WAFの拒否画面など）
                print(f"    403の応答本文: {r.text[:300]!r}", file=sys.stderr)
            r.raise_for_status()
            return r.json()
        except Exception as e:
            last = e
            wait = SLEEP * (2 ** i)
            print(f"    通信エラー（{i+1}/{retries}）: {e} → {wait:.0f}秒待って再試行", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError(f"取得失敗 [{dfrom}〜{duntil}]: {last}")


def fetch_range(dfrom, duntil):
    """期間内の全発言。会議1000件超エラーなら月分割で取り直す。"""
    recs, start = [], 1
    while True:
        data = fetch_page(dfrom, duntil, start)
        if "speechRecord" not in data:
            # 該当0件（閉会中の月など）は正常。エラーではない。
            if data.get("numberOfRecords", -1) == 0:
                return recs
            msg = str(data.get("message", data))
            if "1000" in msg:
                return fetch_by_month(dfrom, duntil)
            raise RuntimeError(f"API error [{dfrom}〜{duntil}]: {msg}")
        recs.extend(data["speechRecord"])
        nxt = data.get("nextRecordPosition")
        time.sleep(SLEEP)
        if not nxt:
            break
        start = nxt
    return recs


def fetch_by_month(dfrom, duntil):
    out = []
    y, mo = dfrom.year, dfrom.month
    while (y, mo) <= (duntil.year, duntil.month):
        lo = max(date(y, mo, 1), dfrom)
        hi = min(date(y, mo, monthrange(y, mo)[1]), duntil)
        got = fetch_range(lo, hi)
        out.extend(got)
        print(f"    {lo}〜{hi}: {len(got)}件（累計 {len(out)}）" + ("  ※閉会中等" if not got else ""))
        mo += 1
        if mo > 12:
            y, mo = y + 1, 1
    return out


def group_history(by_day):
    """発言時の会派（speakerGroup）を、日付順に同じ会派の続く区間へまとめる。
    同じ日に複数の会派表記があれば、その日に多い方を採る。
    返り値: [{"group": 正式会派名, "from": 最初の発言日, "until": 最後の発言日, "count": 発言数}]
    ※ from/until は「その会派で発言した最初と最後の日」で、所属の開始日・終了日ではない。"""
    out = []
    for day in sorted(by_day):
        g, n = by_day[day].most_common(1)[0]
        n = sum(by_day[day].values())
        if out and out[-1]["group"] == g:
            out[-1]["until"] = day
            out[-1]["count"] += n
        else:
            out.append({"group": g, "from": day, "until": day, "count": n})
    return out


def main():
    if not MASTER.exists():
        sys.exit(f"議員マスタがありません: {MASTER}")
    master = json.loads(MASTER.read_text(encoding="utf-8"))["members"]
    by_name = defaultdict(list)
    for m in master:
        by_name[m["nameKey"]].append(m)

    print(f"議員マスタ: {len(master)}名")
    print(f"収集期間: {DATE_FROM} 〜 {DATE_UNTIL}")
    recs = fetch_by_month(DATE_FROM, DATE_UNTIL)
    print(f"取得完了: {len(recs)}件\n")

    stats = {m["id"]: {
        "id": m["id"], "name": m["name"], "house": m["house"], "group": m["group"],
        "electionCount": m["electionCount"],
        "speechCount": 0, "questionCount": 0, "answerCount": 0, "procedureCount": 0, "formalCount": 0,
        "questionChars": 0, "_meetings": Counter(), "_chair": Counter(),
        "_recent": [], "_days": set(), "_monthly": Counter(), "_amonthly": Counter(),
        "_grp": defaultdict(Counter),   # 日付 → 発言時の会派（speakerGroup）
    } for m in master}

    coms = {}                # 会議ごとの集計（委員会ページ用）
    # 議員ごとの特徴的な言葉（pipeline/terms.py。質疑の発言だけから数える）
    from terms import TermCounter
    tc = TermCounter(names=[m["name"] for m in master] + [m.get("realName") or "" for m in master],
                     extra_stop={m.get("group") or "" for m in master})
    last_date = ""

    def com_of(r):
        cid, short, name = committee_key(r)
        c = coms.setdefault(cid, {"id": cid, "house": short, "name": name,
                                  "_q": Counter(), "_qsit": defaultdict(set), "_fq": Counter(), "_fqsit": defaultdict(set), "_fgroup": {},
                                  "_a": Counter(), "_chair": Counter(), "_monthly": Counter(),
                                  "questionChars": 0, "_sits": {}})
        iid = r.get("issueID") or f"{r.get('date')}|{name}"
        sit = c["_sits"].setdefault(iid, {"issueID": iid, "date": r.get("date") or "", "issue": r.get("issue") or "",
                                          "url": (r.get("meetingURL") or "").strip(), "_q": Counter(), "_a": set()})
        return c, sit

    diag = Counter()
    unmatched = Counter()
    former = {}              # 名簿にない発言者＝元議員等。過去を遡る際に使うので捨てない
    sessions = Counter()     # 国会回次の内訳
    acting = acting_chairs(recs)   # 委員長が決まるまでの進行役などの発言
    sponsor = sponsor_answers(recs)   # 法案の提出者などとしての答弁

    for r in recs:
        raw = r.get("speaker", "")
        group_api = (r.get("speakerGroup") or "").strip()
        com, sit = com_of(r)
        if not group_api or raw in NON_PERSON:
            diag["議員以外（除外）"] += 1
            continue

        sessions[r.get("session")] += 1
        key = norm_name(raw)
        cands = by_name.get(key, [])
        if not cands:
            # 名簿に無い＝元議員（改選で退任した人など）。名前と会派だけ記録して残す。
            diag["名簿外（元議員等）"] += 1
            unmatched[key] += 1
            f = former.setdefault(key, {"name": raw, "group": group_api, "count": 0,
                                        "questionCount": 0, "procedureCount": 0, "formalCount": 0})
            f["count"] += 1
            body_ = r.get("speech") or ""
            if is_procedure(speech_label(body_)) or (r.get("issueID"), r.get("speechOrder")) in acting:
                f["procedureCount"] += 1
            elif (r.get("speakerPosition") or "").strip():
                pass
            elif (r.get("issueID"), r.get("speechOrder")) in sponsor or is_formal(body_):
                f["formalCount"] += 1
                diag["委員長報告など"] += 1
            else:
                f["questionCount"] += 1
                com["_fq"][raw] += 1
                com["_fqsit"][raw].add(sit["issueID"])
                com["_fgroup"][raw] = group_api
                com["_monthly"][(r.get("date") or "")[:7]] += 1
                com["questionChars"] += len(body_)
                sit["_q"]["name:" + raw] += 1
            continue
        if len(cands) == 1:
            m = cands[0]
        else:
            m = next((c for c in cands
                      if c["group"] and (c["group"] in group_api or group_api.startswith(c["group"]))),
                     cands[0])
            diag["同姓同名を会派で判別"] += 1

        body = (r.get("speech") or "")
        label = speech_label(body)
        position = (r.get("speakerPosition") or "").strip()
        meeting = r.get("nameOfMeeting", "")
        s = stats[m["id"]]
        if r.get("date"):
            s["_grp"][r["date"]][group_api] += 1

        cid = com["id"]
        if is_procedure(label):
            s["procedureCount"] += 1
            s["_chair"][meeting] += 1
            com["_chair"][m["id"]] += 1
            diag["議事進行"] += 1
        elif (r.get("issueID"), r.get("speechOrder")) in acting:
            s["procedureCount"] += 1
            diag["議事進行（委員長の職務代行）"] += 1
        elif position:
            com["_a"][m["id"]] += 1
            sit["_a"].add(m["id"])
            s["answerCount"] += 1
            s["speechCount"] += 1
            s["_amonthly"][(r.get("date") or "")[:7]] += 1
            diag["答弁"] += 1
        elif (r.get("issueID"), r.get("speechOrder")) in sponsor:
            s["formalCount"] += 1
            diag["法案の提出者などの答弁"] += 1
        elif is_formal(body):
            s["formalCount"] += 1
            diag["委員長報告など"] += 1
        else:
            s["questionCount"] += 1
            s["speechCount"] += 1
            s["questionChars"] += len(body)
            tc.add(m["id"], body)
            last_date = max(last_date, r.get("date") or "")
            s["_meetings"][(cid, com["house"], meeting)] += 1
            com["_q"][m["id"]] += 1
            com["_qsit"][m["id"]].add(sit["issueID"])
            com["_monthly"][(r.get("date") or "")[:7]] += 1
            com["questionChars"] += len(body)
            sit["_q"]["id:" + m["id"]] += 1
            day = r.get("date") or ""
            s["_days"].add(day)
            s["_monthly"][day[:7]] += 1
            try:
                order = int(r.get("speechOrder") or 0)
            except (TypeError, ValueError):
                order = 0
            s["_recent"].append({
                "date": day,
                "meeting": meeting,
                "excerpt": make_excerpt(body),
                "url": speech_url(r),
                # 以下は会議単位にまとめるための作業用（出力前に落とす）
                "_sitting": r.get("issueID") or f"{day}|{meeting}",
                "_order": order,
                "_chars": len(body),
            })
            diag["質疑"] += 1

    members_out = []
    for s in stats.values():
        # 全会議を残す（委員会ページから逆引きできるように）
        s["meetings"] = [{"name": k[2], "house": k[1], "cid": k[0], "count": v}
                         for k, v in s.pop("_meetings").most_common()]
        s["chairOf"] = [k for k, _ in s.pop("_chair").most_common()]
        s["terms"] = tc.top(s["id"])
        s["groupHistory"] = group_history(s.pop("_grp"))
        recent = s.pop("_recent")

        # ── 会議単位にまとめる（1回の質疑＝多数の発言、を1件として見せるため） ──
        sit = {}
        for q in recent:
            g = sit.setdefault(q["_sitting"], {"date": q["date"], "meeting": q["meeting"],
                                               "count": 0, "chars": 0, "_qs": []})
            g["count"] += 1
            g["chars"] += q["_chars"]
            g["_qs"].append(q)
        s["questionSittings"] = len(sit)
        s["questionDays"] = len(s.pop("_days") - {""})
        latest = sorted(sit.values(), key=lambda g: g["date"], reverse=True)[:SITTINGS_MAX]
        for g in latest:
            qs = sorted(g.pop("_qs"), key=lambda q: q["_order"])
            g["url"] = qs[0]["url"]
            # 抜粋は長い発言を優先する（短い再質問より論点が分かる）。並びは発言順に戻す。
            pick = sorted(sorted(qs, key=lambda q: -q["_chars"])[:EXCERPTS_PER_SITTING],
                          key=lambda q: q["_order"])
            g["excerpts"] = [{"excerpt": q["excerpt"], "url": q["url"]} for q in pick]
        s["recentSittings"] = latest
        s["monthly"] = {k: v for k, v in sorted(s.pop("_monthly").items()) if k}
        s["answerMonthly"] = {k: v for k, v in sorted(s.pop("_amonthly").items()) if k}

        s["recentQuestions"] = [
            {k: v for k, v in q.items() if not k.startswith("_")}
            for q in sorted(recent, key=lambda x: (x["date"], -x["_order"]), reverse=True)[:10]
        ]
        members_out.append(s)
    members_out.sort(key=lambda x: -x["questionCount"])

    def who(k):
        kind, v = k.split(":", 1)
        return {"id": v} if kind == "id" else {"name": v}

    committees_out = []
    for c in coms.values():
        sits = []
        for g in sorted(c.pop("_sits").values(), key=lambda g: (g["date"], str(g["issue"])), reverse=True):
            q = g.pop("_q")
            a = g.pop("_a")
            g["questioners"] = [{**who(k), "count": v} for k, v in q.most_common()]
            g["answerers"] = sorted(a)
            sits.append(g)
        qsit = c.pop("_qsit")
        fgroup = c.pop("_fgroup")
        c["sittingCount"] = len(sits)
        fqsit = c.pop("_fqsit")
        # 質疑の発言数は名簿外（元議員等）を含めた全体。会派別・月別・質疑した議員の数と範囲をそろえる
        c["rosterQuestionCount"] = sum(c["_q"].values())
        c["questionCount"] = c["rosterQuestionCount"] + sum(c["_fq"].values())
        c["questioners"] = [{"id": k, "count": v, "sittings": len(qsit[k])} for k, v in c.pop("_q").most_common()]
        c["formerQuestioners"] = [{"name": k, "group": fgroup.get(k, ""), "count": v, "sittings": len(fqsit[k])}
                                  for k, v in c.pop("_fq").most_common()]
        c["answerers"] = [{"id": k, "count": v} for k, v in c.pop("_a").most_common()]
        c["chairs"] = [{"id": k, "count": v} for k, v in c.pop("_chair").most_common()]
        c["monthly"] = {k: v for k, v in sorted(c.pop("_monthly").items()) if k}
        c["sittings"] = sits
        committees_out.append(c)
    committees_out.sort(key=lambda c: (-c["questionCount"], -c["sittingCount"]))

    active = [m for m in members_out if m["speechCount"] > 0 or m["procedureCount"] > 0]
    chairs = [m for m in members_out if m["chairOf"]]

    # ── 期間別ファイルに保存（上書きせず蓄積する） ──
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    sess_list = sorted(k for k in sessions if k is not None)
    label = (f"session{sess_list[0]}" if len(sess_list) == 1
             else f"{DATE_FROM.isoformat()}_{DATE_UNTIL.isoformat()}")
    out_path = OUT_DIR / f"speech_{label}.json"

    meta = {
        "label": label,
        "dateFrom": DATE_FROM.isoformat(), "dateUntil": DATE_UNTIL.isoformat(),
        "sessions": {str(k): v for k, v in sorted(sessions.items(), key=lambda x: str(x[0]))},
        "collectedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "totalRecords": len(recs), "source": SOURCE,
        "lastDate": last_date,   # 集計に入った質疑の最も新しい日（会議録は公開まで数週間かかる）
        "diagnostics": dict(diag),
    }
    out_path.write_text(json.dumps({
        "meta": meta,
        "members": members_out,
        # 名簿に無い発言者。過去期間ではここに元議員が入る
        "formerMembers": sorted(former.values(), key=lambda x: -x["count"]),
        # 会議（委員会等）ごとの集計
        "committees": committees_out,
    }, ensure_ascii=False, indent=2), encoding="utf-8")

    # ── 目次を更新（同じlabelは置き換え） ──
    idx = {"periods": []}
    if INDEX.exists():
        try:
            idx = json.loads(INDEX.read_text(encoding="utf-8"))
        except Exception:
            pass
    entry = {"label": label, "file": f"speech/{out_path.name}",
             "dateFrom": meta["dateFrom"], "dateUntil": meta["dateUntil"],
             "sessions": list(meta["sessions"].keys()),
             "totalRecords": meta["totalRecords"], "collectedAt": meta["collectedAt"], "lastDate": meta["lastDate"]}
    # 同じ開始日の期間は置き換える（その年の集計を月ごとに伸ばしていくため。古いファイルは消す）
    for p in idx.get("periods", []):
        if p.get("dateFrom") == entry["dateFrom"] and p.get("label") != label:
            old = INDEX.parent / p["file"]
            if old.exists():
                old.unlink()
                print(f"同じ開始日の古い集計を削除: {old.name}")
    idx["periods"] = [p for p in idx.get("periods", [])
                      if p.get("label") != label and p.get("dateFrom") != entry["dateFrom"]] + [entry]
    idx["periods"].sort(key=lambda p: p["dateFrom"])
    INDEX.write_text(json.dumps(idx, ensure_ascii=False, indent=2), encoding="utf-8")

    print("=" * 60)
    print(f"■ 内訳: {dict(diag)}")
    print(f"■ 発言が記録された議員: {len(active)} / {len(master)}名")
    print(f"■ 議事進行役を務めた議員: {len(chairs)}名")
    for m in chairs[:8]:
        print(f"    {m['name']}（{m['house']}・{m['group']}）議事進行{m['procedureCount']}回 "
              f"／質疑{m['questionCount']}回 ／{'・'.join(m['chairOf'][:2])}")
    print(f"■ 質疑数 上位10:")
    for m in members_out[:10]:
        print(f"    {m['name']}（{m['house']}・{m['group']}・{m['electionCount']}回）"
              f"質疑{m['questionCount']} 答弁{m['answerCount']} 議事進行{m['procedureCount']}")
    print(f"■ 国会回次の内訳: {dict(meta['sessions'])}")
    print(f"■ 会議（委員会等）: {len(committees_out)}件 / 会議の開催 {sum(c['sittingCount'] for c in committees_out)}回")
    for c in committees_out[:8]:
        print(f"    {c['house']} {c['name']}：{c['sittingCount']}回・質疑{c['questionCount']}・質疑した議員{len(c['questioners'])}名")
    if former:
        top = sorted(former.values(), key=lambda x: -x["count"])[:5]
        print(f"■ 名簿外（元議員等）: {len(former)}名  ※過去期間では退任議員が入る")
        for f in top:
            print(f"    {f['name']}（{f['group']}）{f['count']}件")
    print(f"\n書き出し完了: {out_path}")
    print(f"目次更新: {INDEX}")


if __name__ == "__main__":
    main()
