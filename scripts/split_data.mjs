// scripts/split_data.mjs
//
// ビルド前に実行し、画面用データ（src/data/site_data.json 約12MB）を2つに分ける。
//   src/data/gen/core.json                  … 一覧・順位に必要な数値だけ（約1MB）。JSに同梱される
//   public/excerpts/{期間ラベル}/{議員ID}.json … 質疑の抜粋。議員詳細を開いたときだけ読み込む
//   public/profiles/{議員ID}.json             … 経歴・選挙歴（src/data/profiles.json がある場合）。同上
//   public/kaigi-data/{期間ラベル}/{会議ID}.json    … 会議（委員会等）ごとの詳細。会議ページを開いたときだけ読み込む
//
// 目的: 抜粋（1件400字×全議員）がJSの9割を占め、初回表示が約10MBになっていたため。
// どちらも生成物なのでコミットしない（.gitignore 済み）。元データは site_data.json のまま。
//
// 実行: node scripts/split_data.mjs  （package.json の build に組み込み済み）

import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";

const EXCERPT_KEYS = ["recentQuestions", "recentSittings"];
const data = JSON.parse(readFileSync("src/data/site_data.json", "utf8"));

rmSync("public/excerpts", { recursive: true, force: true });
let files = 0;
for (const p of data.periods) {
  const dir = `public/excerpts/${p.label}`;
  mkdirSync(dir, { recursive: true });
  for (const m of p.members) {
    const ex = {};
    for (const k of EXCERPT_KEYS) {
      if (Array.isArray(m[k]) && m[k].length) ex[k] = m[k];
      delete m[k];
    }
    m.hasExcerpts = Object.keys(ex).length > 0;
    if (m.hasExcerpts) {
      writeFileSync(`${dir}/${m.id}.json`, JSON.stringify(ex));
      files++;
    }
  }
}
// 会議（委員会等）。一覧に要る数値だけ core に残し、詳細（会議ごとの発言者・開催一覧）は別ファイルへ
rmSync("public/kaigi-data", { recursive: true, force: true });
let comFiles = 0;
for (const p of data.periods) {
  const coms = p.committees || [];
  delete p.committees;
  p.committeeIndex = coms.map((c) => ({
    id: c.id, house: c.house, name: c.name, sittingCount: c.sittingCount, questionCount: c.questionCount,
    questionerCount: (c.questioners || []).length + (c.formerQuestioners || []).length,
  }));
  if (!coms.length) continue;
  const dir = `public/kaigi-data/${p.label}`;
  mkdirSync(dir, { recursive: true });
  for (const c of coms) { writeFileSync(`${dir}/${c.id}.json`, JSON.stringify(c)); comFiles++; }
}

// 経歴・選挙歴（pipeline/stage5_wiki_profile.py の出力）。議員ごとに分け、有無を一覧側に印す
rmSync("public/profiles", { recursive: true, force: true });
let profFiles = 0;
if (existsSync("src/data/profiles.json")) {
  const prof = JSON.parse(readFileSync("src/data/profiles.json", "utf8"));
  mkdirSync("public/profiles", { recursive: true });
  for (const [id, pr] of Object.entries(prof.members || {})) {
    writeFileSync(`public/profiles/${id}.json`, JSON.stringify(pr));
    profFiles++;
  }
  for (const p of data.periods) for (const m of p.members) m.hasProfile = !!(prof.members || {})[m.id];
  data.meta.profilesFetchedAt = (prof.meta || {}).fetchedAt || null;
}

mkdirSync("src/data/gen", { recursive: true });
const core = JSON.stringify(data);
writeFileSync("src/data/gen/core.json", core);
console.log(`split_data: core.json ${(core.length / 1024).toFixed(0)}KB（文字数換算）＋ 抜粋 ${files}ファイル ＋ 経歴 ${profFiles}ファイル ＋ 会議 ${comFiles}ファイル`);
