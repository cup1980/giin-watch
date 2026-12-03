// scripts/page_hashes.mjs
//
// ページの中身の指紋（ハッシュ）を前回の公開分と比べ、変わったページと最終更新日を決める。
// prerender.mjs の最後（sitemap の前）から呼ばれる。
//
//   前回分：公開中の /indexnow-pages.json を読む（状態をリポジトリに持たない）
//   出力  ：dist/indexnow-pages.json
//           { builtAt, sha, prev, changed: [パス…], pages: { パス: [ハッシュ, 最終更新日] } }
//   使い道：sitemap の lastmod と、IndexNow の送信（scripts/indexnow.mjs）
//
// 比べるのはタイトル・説明文・#root の中身だけ。読み込むJSのファイル名など
// ビルドごとに変わる部分は比べない（コードの変更だけで全ページが「更新」にならないように）。
//
// 確認用：環境変数 INDEXNOW_PREV に前回分のファイルを渡すと、取得せずにそれと比べる。

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export const PAGES_FILE = "indexnow-pages.json";

function digest(html) {
  const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || "";
  const desc = (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || "";
  const i = html.indexOf('<div id="root">');
  const j = html.lastIndexOf("</body>");
  const body = (i < 0 ? html : html.slice(i, j < i ? undefined : j)).replace(/\/assets\/[^"' )]+/g, "");
  return createHash("sha1").update(`${title}\n${desc}\n${body}`).digest("hex").slice(0, 12);
}

// 前回の公開分。none＝まだ無い（初回）／ok／error＝取れなかった
async function fetchPrev(origin) {
  if (process.env.INDEXNOW_PREV) {
    const f = process.env.INDEXNOW_PREV;
    return existsSync(f) ? { status: "ok", pages: JSON.parse(readFileSync(f, "utf8")).pages || {} } : { status: "none", pages: null };
  }
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${origin}/${PAGES_FILE}?b=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
      if (r.status === 404) return { status: "none", pages: null };
      if (r.ok) return { status: "ok", pages: (await r.json()).pages || {} };
    } catch { /* 下で再試行 */ }
    await new Promise((res) => setTimeout(res, 3000));
  }
  return { status: "error", pages: null };
}

// urls：sitemap に載せる完全なURL。戻り値：パス → 最終更新日（YYYY-MM-DD、日本時間）
export async function pageDates(urls, origin) {
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const prev = await fetchPrev(origin);
  const pages = {};
  const changed = [];
  for (const u of urls) {
    const path = u.slice(origin.length);
    const f = `dist${path}${path.endsWith("/") ? "index.html" : ""}`;
    if (!existsSync(f)) continue;
    const h = digest(readFileSync(f, "utf8"));
    const p = prev.pages && prev.pages[path];
    if (p && p[0] === h) pages[path] = p;
    else { pages[path] = [h, today]; changed.push(path); }
  }
  // 前回あって今回無いページ（消えたページも知らせる）
  const removed = prev.pages ? Object.keys(prev.pages).filter((p) => !pages[p]) : [];
  // 前回分が取れなかったときは、全ページを送らないよう送信の対象を空にする（最終更新日は今日になる）
  const send = prev.status === "error" ? [] : [...changed, ...removed];
  writeFileSync(`dist/${PAGES_FILE}`, JSON.stringify({
    builtAt: new Date().toISOString(),
    sha: process.env.VERCEL_GIT_COMMIT_SHA || "",
    prev: prev.status,
    changed: send,
    pages,
  }));
  console.log(`page_hashes: 前回分=${prev.status} 変更${changed.length}件 削除${removed.length}件（送信対象${send.length}件）/ 全${Object.keys(pages).length}件`);
  return Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, v[1]]));
}
