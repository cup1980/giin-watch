# 国会ウォッチ（仮）

各議員が国会でどれだけ発言しているかを、同じ物差しで並べて比較する非公式データベース。
最高裁プロジェクト（`sc-judges-prototype`）と同じ構成：**ローカル環境なし・GitHub 完結・Vite 単一アプリ・GitHub Actions で収集・Vercel 自動デプロイ**。

## 構成

```
giin-watch/
├── index.html
├── package.json / vite.config.js
├── src/
│   ├── main.jsx
│   ├── App.jsx            … アプリ本体（比較テーブル）。版を上げるときはここを上書き
│   ├── App.css
│   └── data/
│       ├── members_seed.json … 対象議員の種リスト（手で編集）
│       └── members.json       … 収集結果（Actions が生成・コミット）
├── pipeline/
│   ├── requirements.txt
│   └── stage1_collect.py  … 会議録APIから発言を集計し members.json を生成
└── .github/workflows/
    └── collect.yml        … 手動実行の収集ワークフロー（2段ゲート）
```

## 初期セットアップ（一度だけ）

1. GitHub で空リポジトリを作成し、このフォルダ一式を push。
2. Vercel で当該リポジトリを Import。Framework は Vite が自動判定される。
   - Build Command: `vite build` / Output: `dist`（既定のまま）。
3. デプロイ完了。以降は main への push で自動再デプロイ。

ローカルでの `npm run dev` は不要（GitHub→Vercel で完結）。

## データ収集の流れ（2段ゲート）

1. `src/data/members_seed.json` に対象議員を追記（`name` は会議録上の表記、`id` は重複しない英数スラッグ）。
2. GitHub の Actions → **collect** → Run workflow。まず `commit=false` で実行。
3. 生成された `members.json` を artifact からダウンロードして中身を確認。
4. 問題なければ `commit=true` で再実行 → コミット → Vercel が自動再デプロイ。

期間は Run workflow 時の `date_from` / `date_until` で指定。

## 集計項目（議員ごと）

発言回数・質疑回数・答弁回数・発言総文字数・所属会派・院・会議名上位5・役割内訳。
データ源は国会会議録検索システム（国立国会図書館）の発言単位 API。

## 注意点

- **名寄せ**：API は発言者名で検索するため、同姓同名は混ざりうる。`groups`/`houses` に想定外の値が出たら別人混入を疑う。
- **会議1000件超**：一致会議が1000件を超えるとAPIがエラーを返すため、スクリプト側で期間を月単位に自動分割して回避している。
- **レート制限**：1リクエストごとに数秒スリープ。短時間の大量アクセスは規約上禁止。
- **出典明記**：API 利用条件によりフロントに出典を常時表示している。
- **数値の解釈**：発言「回数」は役職（委員長・大臣等）で構造的に増減する。生値の比較だけで評価が確定するわけではない点に留意。

公開情報の整理に留め、個々の議員への主観的評価ラベルは付けない方針。
