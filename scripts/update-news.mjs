// =============================================================
// 中古車トップページ用：「最新情報」と店舗の情報を、公式サイトから取り込んで
// data/news.json に書き出すプログラム
//
// ・フェア　　：公式トップページに出ている中古車のフェア（バナー）と、そのページの開催期間
// ・店舗ブログ：7店舗のページに並んでいる新しい記事（1店舗2件まで）
// ・店長　　　：各店舗ページの「店長紹介」（名前・写真・コメント）。人が替わればここも替わる
// ・インスタ　：ページ側で Instagram 公式の埋め込みを使うので、ここでは扱わない
//
// GitHub Actions（.github/workflows/update-ucar-top.yml）から自動で実行されます。
// 手動で試す場合： node scripts/update-news.mjs
// =============================================================
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { normalizeHours, shouldRunNow } from "./update-from-gazoo.mjs";

const OUT_FILE = "data/news.json";
const STATE_FILE = "data/news-state.json"; // 最後に動かした時刻と結果（このプログラムだけが書く）
const SETTINGS_FILE = "data/settings.json";
const DEFAULT_HOURS = [6, 10, 13, 16, 20]; // 日本時間。settings.json の latestHours で変更できる（在庫と同じ）
const SITE = "https://fukuoka-toyopet.jp";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ucar-top-updater/1.0";
const WAIT_MS = 1500; // 相手に負荷をかけないよう、1ページごとに少し待つ
const BLOGS_PER_SHOP = 2;

export const SHOPS = [
  { key: "nisi", name: "福岡西店", path: "/shop/ucar-fukuokanisi" },
  { key: "hakataminami", name: "博多南店", path: "/shop/ucar-hakataminami" },
  { key: "fukuokainta", name: "福岡インター店", path: "/shop/ucar-fukuokainta" },
  { key: "kokurahigasi", name: "小倉東店", path: "/shop/ucar-kokurahigasi" },
  { key: "yahata", name: "八幡店", path: "/shop/ucar-yahata" },
  { key: "iiduka", name: "飯塚店", path: "/shop/ucar-iiduka" },
  { key: "kurumeinta", name: "久留米インター店", path: "/shop/ucar-kurumeinta" },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------
// 文字の整え方（ここから下はネットにつながらなくてもテストできる）
// ---------------------------------------------------------------
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", darr: "↓", uarr: "↑", larr: "←", rarr: "→", hearts: " ", hellip: "…", middot: "・", rdquo: "”", ldquo: "“", rsquo: "’", lsquo: "‘", ndash: "–", mdash: "—", times: "×", yen: "¥" };
export function decodeEntities(s) {
  return String(s == null ? "" : s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENT ? ENT[n.toLowerCase()] : m));
}
export function stripTags(html) {
  return decodeEntities(
    String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, " ")
  );
}
const attr = (tag, name) => decodeEntities((String(tag).match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1] || "");
const abs = (u) => (!u ? "" : /^https?:/.test(u) ? u : SITE + (u.startsWith("/") ? "" : "/") + u);

// 絵文字・飾りの記号を消し、全角の英数字を半角にする（丸で囲んだ曜日は（土）の形に）
export function cleanText(raw) {
  const week = { "㊊": "月", "㊋": "火", "㊌": "水", "㊍": "木", "㊎": "金", "㊏": "土", "㊐": "日" };
  return decodeEntities(raw)
    .replace(/[㊊-㊐]/g, (c) => `（${week[c]}）`)
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}]/gu, " ")
    .replace(/[\uFE0E\uFE0F\u200D\u20E3★☆♪♫♬♡♥❤◆◇■□●○◎▲△▼▽]/g, " ")
    .replace(/[\s　]+/g, " ")
    .trim();
}
// ブログの題名から、店名の決まり文句（【トヨタ認定中古車 八幡店】など）を外す。店名は別に出すので
export function blogTitle(raw) {
  const t = cleanText(raw);
  const shop = "(?:福岡トヨペット)?(?:㈱|（株）|\\(株\\)|株式会社)?\\s*トヨタ認定中古車\\s*(?:福岡西|博多南|福岡インター|小倉東|八幡|飯塚|久留米インター)\\s*店?";
  const out = t
    .replace(new RegExp(`【\\s*${shop}\\s*】`, "g"), " ")
    .replace(new RegExp(shop, "g"), " ")
    .replace(/^[\s・:：、,\-~〜～|｜/]+|[\s・:：、,\-|｜/]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return out || t;
}

// ---------------------------------------------------------------
// 店舗ページ：ブログの新着と、店長紹介
// ---------------------------------------------------------------
export function parseBlogs(html) {
  const out = [];
  for (const b of String(html).split(/<div class="new-blog-list-0001 /).slice(1)) {
    const href = (b.match(/<a\s+href="(\/blog\/store\/detail\/\d+[^"]*)"/) || [])[1];
    const title = (b.match(/new-blog-list-0001__container__title-area__txt[^"]*"\s+data-orgtext="([^"]*)"/) || [])[1];
    const d = b.match(/new-blog-list-0001__container-txt-area__date"[^>]*>\s*(\d{4})\.(\d{1,2})\.(\d{1,2})/);
    if (!href || !title || !d) continue;
    const img = (b.match(/data-delayload="(\/file\/cms\/[^"]+)"/) || [])[1] || "";
    out.push({ date: `${d[1]}.${d[2].padStart(2, "0")}.${d[3].padStart(2, "0")}`, title: blogTitle(title), url: abs(decodeEntities(href)), img: abs(img) });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export function parseManager(html) {
  const k = String(html).indexOf('class="store-manager-0001 ');
  if (k < 0) return null;
  const seg = html.slice(k, k + 9000);
  const name = stripTags((seg.match(/store-manager-0001__staff_name"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || "").replace(/[\s　]+/g, " ").trim();
  if (!name) return null;
  const imgTag = (seg.match(/<img[^>]*store-manager-0001__column__img[^>]*>/) || [])[0] || "";
  const photo = attr(imgTag, "data-delayload") || attr(imgTag, "src");
  const msg = cleanText(stripTags((seg.match(/store-manager-0001__txt"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || ""));
  return {
    manager: name,
    photo: /\/file\//.test(photo) ? abs(photo) : "",
    msg,
    msgKey: createHash("sha1").update(msg).digest("hex").slice(0, 10), // 文章が変わったかどうかの目印
  };
}

// ---------------------------------------------------------------
// フェア：公式トップのバナー → フェアのページの開催期間
// ---------------------------------------------------------------
const isUcar = (s) => /u-?car|中古車|Ｕ[－ー-]?Ｃａｒ/i.test(s);

export function parseFairLinks(html) {
  const map = new Map();
  for (const m of String(html).matchAll(/<a\b[^>]*\shref="(\/event\/[^"?#]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g)) {
    const [, href, inner] = m;
    const imgTag = (inner.match(/<img\b[^>]*>/) || [])[0] || "";
    const alt = cleanText(attr(imgTag, "alt"));
    const label = cleanText(stripTags((inner.match(/image-0003__item--title-1[^>]*>([\s\S]*?)<\/span>/) || [])[1] || ""));
    if (!isUcar(href + alt + label)) continue;
    const src = [attr(imgTag, "data-pc"), attr(imgTag, "data-delayload"), attr(imgTag, "src")].find((u) => /\/file\//.test(u)) || "";
    const f = map.get(href) || { url: SITE + href, title: "", img: "", wide: "" };
    if (!f.title && /[ぁ-んァ-ヶ一-龠]/.test(alt)) f.title = alt;
    if (/auto-noimage-3-2/.test(imgTag)) f.img = f.img || abs(src); // 小さい枠（3:2）
    else f.wide = f.wide || abs(src); // 大きいバナー（8:3）
    map.set(href, f);
  }
  return Array.from(map.values());
}

// 「12月2日（水）〜25日（金）」「11月21日（土）・22日（日）」などから、最初と最後の日を取り出す
export function parsePeriod(text, year) {
  const days = [];
  let month = null;
  let y = year;
  for (const m of String(text).matchAll(/(?:(\d{4})年)?(?:(\d{1,2})月)?(\d{1,2})日/g)) {
    if (m[1]) y = Number(m[1]);
    const mm = m[2] ? Number(m[2]) : month;
    if (!mm) continue;
    if (!m[1] && month && mm < month) y += 1; // 12月→1月の年またぎ
    month = mm;
    days.push(`${y}-${String(mm).padStart(2, "0")}-${m[3].padStart(2, "0")}`);
  }
  if (!days.length) return { from: "", until: "" };
  days.sort();
  return { from: days[0], until: days[days.length - 1] };
}

export function parseFairPage(html, url, now = new Date()) {
  const title = cleanText(decodeEntities((String(html).match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "").split("|")[0]);
  const text = cleanText(stripTags(html));
  const DATE = "[0-9年月日（）()火水木金土祝・、,〜～~\\-－\\s]";
  const p = text.match(new RegExp(`(?:開催期間|開催日|期間)\\s*[:：]?\\s*((?:\\d{4}年)?\\d{1,2}月\\d{1,2}日${DATE}*)`));
  const when = p ? p[1].replace(/\s+/g, "").replace(/[・、,〜～~\-－]+$/, "") : "";
  const after = p ? text.slice(p.index + p[0].length, p.index + p[0].length + 90) : "";
  const c = after.match(new RegExp(`^\\s*(?:※|（)?\\s*(?:店休日|定休日)\\s*[:：は]?\\s*(\\d{1,2}月\\d{1,2}日${DATE}*)`));
  const closed = c ? c[1].replace(/\s+/g, "").replace(/[・、,]+$/, "") : "";
  const ym = String(url).match(/event(\d{4})(\d{2})/);
  const year = ym ? Number(ym[1]) : now.getUTCFullYear();
  return { pageTitle: title, when, closed, ...parsePeriod(when, year) };
}

export function jstDate(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------
// まとめ
// ---------------------------------------------------------------
async function getHtml(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { "User-Agent": UA, "Accept-Language": "ja", Accept: "text/html" }, redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}

// 読めなかったところは前回の内容（prev）を残す
export async function collectNews({ prev = null, now = new Date(), fetchImpl = fetch, wait = WAIT_MS } = {}) {
  const errors = [];
  const today = jstDate(now);
  const prevShops = (prev && prev.shops) || {};
  const prevBlogs = (prev && prev.blogs) || [];

  let fair = null;
  try {
    const links = parseFairLinks(await getHtml(`${SITE}/`, fetchImpl));
    fair = [];
    for (const f of links.slice(0, 4)) {
      await sleep(wait);
      const old = ((prev && prev.fair) || []).find((x) => x.url === f.url);
      try {
        const p = parseFairPage(await getHtml(f.url, fetchImpl), f.url, now);
        fair.push({ title: f.title || p.pageTitle, when: p.when, closed: p.closed, from: p.from, until: p.until, url: f.url, img: f.img || f.wide, wide: f.wide || f.img });
      } catch (e) {
        errors.push(`フェア ${e.message}`);
        if (old) fair.push(old);
      }
    }
  } catch (e) {
    errors.push(`公式トップ ${e.message}`);
    fair = (prev && prev.fair) || [];
  }
  // 終わったフェアは出さない（開催期間が読めたものだけ判定する）
  fair = fair.filter((f) => f.title && (!f.until || f.until >= today));

  const shops = {};
  let blogs = [];
  let okShops = 0;
  for (const s of SHOPS) {
    await sleep(wait);
    try {
      const html = await getHtml(SITE + s.path, fetchImpl);
      const list = parseBlogs(html);
      const mgr = parseManager(html);
      if (!list.length && !mgr) throw new Error("ページの形が変わったようです");
      okShops += 1;
      if (mgr) shops[s.key] = mgr;
      else if (prevShops[s.key]) shops[s.key] = prevShops[s.key];
      blogs.push(...(list.length ? list.slice(0, BLOGS_PER_SHOP).map((b) => ({ shop: s.key, name: s.name, ...b })) : prevBlogs.filter((b) => b.shop === s.key)));
    } catch (e) {
      errors.push(`${s.name} ${e.message}`);
      if (prevShops[s.key]) shops[s.key] = prevShops[s.key];
      blogs.push(...prevBlogs.filter((b) => b.shop === s.key));
    }
  }
  if (!okShops) throw new Error(`店舗ページを1つも読めませんでした（${errors[0] || ""}）`);
  blogs = blogs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return { version: 1, source: SITE, updatedAt: now.toISOString(), fair, blogs, shops, errors };
}

async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, "utf8")); } catch { return fallback; }
}

export async function main() {
  const settings = await readJSON(SETTINGS_FILE, {});
  const hours = normalizeHours(settings.latestHours && settings.latestHours.length ? settings.latestHours : DEFAULT_HOURS);
  const state = await readJSON(STATE_FILE, {});
  const now = new Date();
  if (!shouldRunNow(hours, now, state.lastRunAt, process.env.EVENT_NAME)) {
    console.log(`最新情報：まだ次の更新時刻ではありません（設定：${hours.join("時, ")}時）`);
    return;
  }
  const prev = await readJSON(OUT_FILE, null);
  let data;
  try {
    data = await collectNews({ prev, now });
  } catch (e) {
    console.log(`::warning::最新情報の読み込みに失敗しました。前回の内容を残します（${e.message}）`);
    await writeFile(STATE_FILE, JSON.stringify({ ...state, lastErrorAt: now.toISOString(), lastError: String(e.message).slice(0, 200) }, null, 2) + "\n");
    return; // lastRunAt を進めないので、次の起動でやり直す
  }
  for (const e of data.errors) console.log(`::warning::${e}（前回の内容を残しました）`);
  await writeFile(OUT_FILE, JSON.stringify(data, null, 1) + "\n");
  await writeFile(STATE_FILE, JSON.stringify({ lastRunAt: now.toISOString(), fair: data.fair.length, blogs: data.blogs.length, shops: Object.keys(data.shops).length, errors: data.errors }, null, 2) + "\n");
  console.log(`最新情報を更新しました：フェア${data.fair.length}件 / 店舗ブログ${data.blogs.length}件 / 店長${Object.keys(data.shops).length}人`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
