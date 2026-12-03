// scripts/indexnow.mjs
//
// 内容が変わったページを IndexNow（Bing・Yandex・Naver・Seznam・Yep で共有）に知らせる。
// Google は IndexNow に参加していないので対象外（Google は sitemap と Search Console）。
// .github/workflows/indexnow.yml から、Vercel の本番デプロイが終わったあとに実行する。
//
//   node scripts/indexnow.mjs [--sha <コミット>] [--all] [--dry]
//     --sha  そのコミットの分が公開されるまで待ってから送る（最大10分）
//     --all  変わったページだけでなく、sitemap の全ページを送る
//     --dry  送らずに対象だけ表示する
//
// 送るURLは公開中の /indexnow-pages.json（scripts/page_hashes.mjs がビルド時に作る）から取る。
// 鍵は public/{鍵}.txt（中身は鍵そのもの）。鍵は公開して使うもので、秘密ではない。

import { readdirSync, appendFileSync } from "node:fs";

const ORIGIN = (process.env.SITE_ORIGIN || "https://pl.giin-watch.com").replace(/\/$/, "");
const HOST = new URL(ORIGIN).host;
const ENDPOINT = "https://api.indexnow.org/indexnow";
const CHUNK = 10000;   // 1回に送れるURLの上限

const args = process.argv.slice(2);
const opt = (k) => args.includes(k);
const shaArg = args.includes("--sha") ? args[args.indexOf("--sha") + 1] || "" : "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const summary = (s) => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, s + "\n"); };

const keyFile = readdirSync("public").find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
if (!keyFile) { console.error("鍵ファイル public/{鍵}.txt が見つかりません"); process.exit(1); }
const KEY = keyFile.slice(0, -4);
const KEY_LOCATION = `${ORIGIN}/${keyFile}`;

async function getJson(url) {
  const r = await fetch(`${url}?b=${Date.now()}`, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
}

// 1. 公開中の一覧を読む（--sha があれば、そのコミットの分になるまで待つ）
let info = null;
for (let i = 0; i < 20; i++) {
  try {
    info = await getJson(`${ORIGIN}/indexnow-pages.json`);
    if (!shaArg || !info.sha || info.sha === shaArg) break;
    console.log(`公開中の一覧はまだ ${info.sha.slice(0, 7)} の分（待っているのは ${shaArg.slice(0, 7)}）`);
  } catch (e) {
    console.log(`一覧の取得に失敗：${e.message}`);
  }
  info = info && (!shaArg || !info.sha || info.sha === shaArg) ? info : null;
  await sleep(30000);
}
if (!info) {
  // 後から別のデプロイが公開された場合など。その回の実行が送る
  console.log("このコミットの一覧が公開されなかったため、送信しません");
  summary("このコミットの一覧が公開されなかったため送信しませんでした（後のデプロイが公開済みの可能性）。");
  process.exit(0);
}
if (!info.sha) console.log("注意：一覧にコミットの記録がありません（Vercel のシステム環境変数が渡っていない可能性）");

// 2. 鍵ファイルが公開されているか
const kr = await fetch(KEY_LOCATION, { signal: AbortSignal.timeout(30000) });
const kt = kr.ok ? (await kr.text()).trim() : "";
if (kt !== KEY) { console.error(`鍵ファイルが公開されていません：${KEY_LOCATION}（HTTP ${kr.status}）`); process.exit(1); }

// 3. 送る
const paths = opt("--all") ? Object.keys(info.pages || {}) : (info.changed || []);
const urls = paths.map((p) => `${ORIGIN}${p}`);
console.log(`ビルド ${info.builtAt}（前回分=${info.prev}）：送信対象 ${urls.length}件${opt("--all") ? "（全ページ）" : ""}`);
urls.slice(0, 20).forEach((u) => console.log(`  ${u}`));
if (urls.length > 20) console.log(`  …ほか${urls.length - 20}件`);
summary(`### IndexNow\n- ビルド：${info.builtAt}（前回分=${info.prev}）\n- 送信対象：${urls.length}件${opt("--all") ? "（全ページ）" : ""}${opt("--dry") ? "（dry：送信なし）" : ""}`);
if (!urls.length || opt("--dry")) process.exit(0);

let failed = false;
for (let i = 0; i < urls.length; i += CHUNK) {
  const urlList = urls.slice(i, i + CHUNK);
  let r, body;
  // 鍵の確認待ち（初回に403 SiteVerificationNotCompleted が返る）と送りすぎ（429）は、待って送り直す
  for (let t = 1; t <= 5; t++) {
    r = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList }),
      signal: AbortSignal.timeout(60000),
    });
    body = (await r.text()).slice(0, 300);
    const wait = r.status === 429 || (r.status === 403 && body.includes("SiteVerificationNotCompleted"));
    if (!wait || t === 5) break;
    console.log(`HTTP ${r.status}（${t}回目）。${t * 60}秒待って送り直します`);
    await sleep(t * 60000);
  }
  // 200＝受付／202＝受付（鍵の確認待ち）。400 形式の誤り／403 鍵が無効／422 ホストと合わない／429 送りすぎ
  const ok = r.status === 200 || r.status === 202;
  console.log(`${i + 1}〜${i + urlList.length}件目：HTTP ${r.status}${body ? ` ${body}` : ""}`);
  summary(`- ${i + 1}〜${i + urlList.length}件目：HTTP ${r.status}`);
  if (!ok) failed = true;
}
process.exit(failed ? 1 : 0);
