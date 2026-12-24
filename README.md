# data-probe

首相の予算委員会での答弁（2001年4月〜2026年12月）を国会会議録検索システムのAPIから順番に読み、文字数と語の数だけを数えた作業用のブランチ。
答弁の本文は保存していない。サイトと main には関係しない。

- `scripts/pm_answers.py`：取得と集計
- `out/speeches.csv.gz`：答弁ごとの数
- `out/phrases.json.gz`：首相ごとの語と言い回しの出現数
- `out/meta.json`：取得の件数と時刻
