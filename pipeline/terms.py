# -*- coding: utf-8 -*-
"""
terms.py — 議員ごとの「特徴的な言葉」を、質疑の発言から統計で取り出す。

考え方（AIの要約は使わない。誰がやっても同じ結果になる計算だけで作る）:
  1. 発言から、漢字2文字以上・カタカナ3文字以上・英字2文字以上の連なりを語の候補として取り出す
     （形態素解析は使わない。速く、追加の辞書も要らない。「給食費」「公会計化」「マイナ保険証」の「保険証」などが取れる）
  2. 議員ごとに「その語を含む発言の数」を数える（同じ発言で何度言っても1回）
  3. 全議員のうち何人がその語を使ったかで重みを付ける（TF-IDF）。誰もが使う「大臣」「政府」「必要」は自然に沈む
  4. 肩書き・数字・年号・議員や大臣の名前など、話題を表さない語は除く

使い方（stage3 から）:
  tc = TermCounter(names=議員の姓名の一覧)
  tc.add(議員ID, 発言本文)        # 質疑の発言ごとに呼ぶ
  terms = tc.top(議員ID, n=15)    # [[語, 発言数], ...]（全員分を add し終えてから）
"""

import math
import re
from collections import Counter, defaultdict

# 語の候補：漢字（々〆ヶを含む）2〜10文字、カタカナ3〜12文字、英字2〜10文字
TERM_RE = re.compile(r"[一-龥々〆ヵヶ]{2,10}|[ァ-ヴー]{3,12}|[A-Za-zＡ-Ｚａ-ｚ]{2,10}")
HEADER_RE = re.compile(r"^○\S+?[　\s]")          # 「○後藤（祐）委員　」のような発言者の見出し
NUM = "〇一二三四五六七八九十百千万億兆"
NUM_UNIT_RE = re.compile(f"[{NUM}]+[年月日円人件回号条項割倍名歳点票時分億兆]|^[{NUM}]+$")
ERA_RE = re.compile(r"^(令和|平成|昭和)")
# 肩書き・敬称・会議で終わる語（話題ではない）
TITLE_RE = re.compile(r"(委員長|委員会|委員|大臣|副大臣|政務官|局長|長官|次官|審議官|部長|課長|議員|議長|参考人|先生|総理|会長|理事|政府参考人|君|党)$")
# 会議の進行・あいさつ・質疑の決まり文句（TF-IDFで沈みにくい中頻度のもの）
STOP = set("""
質問 質疑 答弁 御答弁 御質問 委員会 本日 今日 先ほど 先程 先日 今回 前回 次回 最後 冒頭 時間 是非 ぜひ 皆様 皆さん 我々 私ども
大臣 総理 政府 国会 国民 日本 我が国 必要 重要 大事 大切 問題 課題 状況 対応 検討 確認 理解 認識 説明 議論 指摘 御指摘 意見 見解 考え 姿勢
具体的 具体 一方 一部 部分 全体 実際 現在 現状 今後 将来 当時 以前 以降 結果 理由 目的 内容 方向 方針 観点 意味 趣旨 程度 場合 時点 段階
努力 取組 取り組み 推進 実現 実施 強化 充実 改善 支援 確保 整備 制度 仕組み 法律 法案 改正 条文 規定 予算 措置 対策 施策 政策
質疑者 御礼 感謝 失礼 恐縮 了解 承知 前提 当然 非常 本当 大変 相当 十分 一定 最大限 全く 少し 中身 話 声 点 等
政府参考人 参考人 委員 委員長 理事 会派 与党 野党 立場 責任 判断 決定 表明 発言 言及 答え 回答 報告 資料 配付資料 お手元
ページ 理事会 招集 本法案 法改正 修正案 附帯決議 委員各位 衆議院 参議院 質問時間 持ち時間 通告 質問通告 本会議 閣法 議員立法
現場 環境 変化 安心 実感 地域 社会 経済 国家 世界 国際 全国 地方 年度 今年 昨年 来年 毎年 事実 本当 皆様方 委員会質疑
新選組 中道改革連合 改革連合 無所属 自由民主 立憲民主 国民民主 日本維新 チームみらい 社会民主 日本共産
チーム 新緑風会 緑風会 維新 公明 共産 立憲 自民 参政 社民 中道
期待 一層 所見 気持 頂戴 先般 昨今 道府県
本人 本日最後 本会議場 本修正 本改正案 本改正法案 本法 本法律案 本法案成立後 本法施行 本省 本文 本務
本事業 本審査会 本予算 本予算案 本税制 本構想 本件 本制度
""".split())
# 送り仮名の前で切れた語（「国家及び」→「国家及」、「御理解頂く」→「御理解頂」）
FRAG_END = tuple("及並申伺含踏伴於沿基頂又若") + ("頑張",)   # 又・若＝「又は」「若しくは」の前
# 「御」で始まる語はほぼ敬語（御回答・御所見など）。話題を表すものだけ残す（src/terms_stop.js と同じ）
GO_KEEP = {"御遺族", "御遺骨", "御高齢", "御高齢者", "御家族"}


def terms_of(body: str):
    """1つの発言から語の候補（重複なし）を返す"""
    t = HEADER_RE.sub("", body or "", count=1)
    out = set()
    for w in TERM_RE.findall(t):
        if len(w) < 2 or w in STOP:
            continue
        if NUM_UNIT_RE.search(w) or ERA_RE.match(w) or TITLE_RE.search(w) or w.endswith(FRAG_END):
            continue
        if w.startswith("御") and w not in GO_KEEP:
            continue
        out.add(w)
    return out


class TermCounter:
    def __init__(self, names=(), extra_stop=()):
        # 議員の姓・名・姓名は話題ではないので除く（大臣の名前が並ぶのを防ぐ）
        self.names = set()
        for nm in names:
            parts = re.split(r"[\s　]+", (nm or "").strip())
            self.names.add("".join(parts))
            self.names.update(p for p in parts if len(p) >= 2)
        self.names.update(w for w in extra_stop if w)   # 会派の略称など
        self.tf = defaultdict(Counter)   # 議員ID → 語 → その語を含む発言の数
        self.ndoc = Counter()             # 議員ID → 質疑の発言の数

    def add(self, mid, body):
        self.ndoc[mid] += 1
        ws = terms_of(body) - self.names
        if ws:
            self.tf[mid].update(ws)

    def top(self, mid, n=15, min_count=3, min_docs=30):
        if not hasattr(self, "_df"):
            self._df = Counter()
            for c in self.tf.values():
                self._df.update(w for w, k in c.items() if k >= 2)   # 2回以上使った議員の数
            self._n = max(len(self.tf), 1)
        c = self.tf.get(mid)
        if not c or self.ndoc[mid] < min_docs:   # 発言が少ないと一般的な語ばかりになるので出さない
            return []
        scored = []
        for w, k in c.items():
            if k < min_count:
                continue
            idf = math.log((self._n + 1) / (self._df.get(w, 0) + 1)) + 1
            scored.append((k * idf * idf, w, k))
        scored.sort(reverse=True)
        out, seen = [], []
        for _, w, k in scored:
            # 長い語の一部にすぎない短い語は省く（「保険証」と「マイナ保険証」など）
            if any(w in s or s in w for s in seen):
                continue
            seen.append(w)
            out.append([w, k])
            if len(out) >= n:
                break
        return out
