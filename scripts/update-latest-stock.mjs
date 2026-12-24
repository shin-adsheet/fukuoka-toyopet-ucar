// =============================================================
// 中古車トップページ用：福岡トヨペットの「いまの全在庫」をGAZOOから取り込み、
// 新着・ジャンル別の一覧を data/latest.json に書き出すプログラム
//
// ・GAZOOの検索結果ページが「次の車両を読み込む」で使っている一覧API（GsScAi0050）を使う
// ・全在庫 → ハイブリッド の順に読む（1回あたり8〜9回のアクセス）。
//   ジャンル（ミニバン・SUVなど）は車種で決まるので、data/genre-map.json に覚えておき、
//   週に1回か、覚えていない車種が入荷したときだけ読み直す
// ・以前は1回に約60回アクセスしていて、GAZOOに途中で止められた（HTTP 403）。
//   回数を増やすときは注意（1ページ100台で読む・間を空ける）
// ・GitHub Actions（.github/workflows/update-ucar-top.yml）から自動で実行されます
// ・手動で試す場合： node scripts/update-latest-stock.mjs
//
// 中古車イベントのカード（data/cars.json）には一切さわりません。
// =============================================================
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { normalizeHours, shouldRunNow } from "./update-from-gazoo.mjs";

const OUT_FILE = "data/latest.json";
const GENRE_FILE = "data/genre-map.json"; // 車種名 → ジャンル
const STATE_FILE = "data/latest-state.json"; // 最後に動かした時刻と結果（このプログラムだけが書く）
const SETTINGS_FILE = "data/settings.json";
const DEFAULT_LATEST_HOURS = [6, 10, 13, 16, 20]; // 日本時間。settings.json の latestHours で変更できる
const DEALER = "18101";
const ORIGIN = "https://gazoo.com";
const SEARCH_URL = `${ORIGIN}/DealerU-Car/search_result?Dlr=${DEALER}&Sdlr=${DEALER}`;
const API_URL = `${ORIGIN}/U-Car/api/GsScAi0050`;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ucar-top-updater/1.0";
const PAGE_SIZE = 100;
const MAX_PAGES = 12; // 100台×12ページ＝1,200台まで（今は500台前後）
const WAIT_MS = 3000; // 相手に負荷をかけないよう、1回ごとに3秒待つ（カードの自動更新と同じ）
const GENRE_MAX_AGE_HOURS = 24 * 7; // ジャンルを読み直す間隔
const GENRE_MIN_AGE_HOURS = 20; // 知らない車種があっても、これより短い間隔では読み直さない
const ERROR_BACKOFF_HOURS = 2; // 読めなかったあと、次に試すまで空ける時間

// トップページのタブ。GAZOOのジャンル名（Ge）と同じ。
export const GENRES = ["minivan", "suv", "compact", "small", "sedan", "wagon", "sports", "business"];
// タブごとに何台まで載せるか
const LIST_SIZE = { new: 20, premium: 10 };
const DEFAULT_LIST_SIZE = 12;
const SHOP_LIST_SIZE = 4; // 店舗ごとに載せる「新しい車」の台数
// 予算タブの区切り（ページ側の BANDS と同じ）。[キー, 下限（より大きい）, 上限（以下）] 万円
const BANDS = [["b1", 0, 50], ["b2", 50, 100], ["b3", 100, 200], ["b4", 200, 300], ["b5", 300, Infinity]];

const TEL_BY_SHOP = {
  "福岡西店": "092-894-8639",
  "博多南店": "092-581-3131",
  "福岡インター店": "092-938-1422",
  "小倉東店": "093-472-1234",
  "八幡店": "093-621-5352",
  "飯塚店": "0948-82-2594",
  "久留米インター店": "0942-44-6144",
};
// トップページの「人気の車種」に出す車種（GAZOOの車名のまま）。トヨタ車だけに絞る。
const TOYOTA_MODELS = new Set([
  "アルファード", "ヴェルファイア", "シエンタ", "ノア", "ヴォクシー", "エスクァイア", "ハリアー", "ヤリスクロス",
  "カローラクロス", "ライズ", "ＲＡＶ４", "Ｃ－ＨＲ", "ランドクルーザー・プラド", "ランドクルーザー２５０", "ランドクルーザー",
  "アクア", "ヤリス", "ルーミー", "プリウス", "プリウスα", "カローラアクシオ", "カローラフィールダー", "カローラスポーツ",
  "カムリ", "クラウン", "ハイエースバン", "ハイエースワゴン", "ラクティス", "パッソ", "タンク", "ポルテ", "スペイド",
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nfkc = (s) => String(s == null ? "" : s).normalize("NFKC").trim();

// ---------------------------------------------------------------
// 変換（ここから下はネットにつながらなくてもテストできる）
// ---------------------------------------------------------------

// 「トヨタ認定中古車　八幡店」→「八幡店」、「Ｕ－Ｃａｒ総合センター」→「U-Car総合センター」
export function shopName(raw) {
  return nfkc(raw).replace(/^トヨタ認定中古車\s*/, "").trim();
}

// スタッフのひとことは記号を整えるだけ（☆→空白、♪は消す）
export function cleanComment(raw) {
  return nfkc(raw).replace(/[☆★]/g, "　").replace(/♪/g, "").trim();
}

function num(intPart, decimal) {
  const s = String(intPart == null ? "" : intPart).replace(/[^\d]/g, "");
  if (!s) return null;
  const d = String(decimal || "").replace(/[^\d]/g, "");
  const n = Number(d ? `${s}.${d}` : s);
  return Number.isFinite(n) ? n : null;
}

// 画像ファイル名に入っている撮影・登録日時（例：9061477 + 20261125163957 + 01）を「掲載日」として使う
export function listedAtFromImage(imagePath, gid) {
  const file = String(imagePath || "").split("/").pop() || "";
  if (!gid || !file.startsWith(gid)) return null;
  const t = file.slice(gid.length, gid.length + 12);
  if (!/^\d{12}$/.test(t)) return null;
  return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(8, 10)}:${t.slice(10, 12)}:00+09:00`;
}

// 認定の種類。一覧データの「ページ種別」で、認定中古車と認定中古車ライトを見分ける
export function certKind(c) {
  const g = c.gaCar || {};
  if (g.aaGzCommTValue !== "y") return "";
  return /ライト/.test(String(g.scprop41 || g.SCprop41 || "")) ? "light" : "standard";
}

// ハイブリッドの絞り込みが読めなかったときの代わり（保証と車名から判断する）
export function looksHybrid(c) {
  return (c.warList || []).some((w) => /ハイブリッド/.test(w || "")) || /HEV|PHEV|HV|ハイブリッド/i.test(nfkc(c.fullCarNm));
}

// GAZOOの一覧APIの1台分 → トップページで使う形
export function toCar(c, tags = {}) {
  const id = String(c.id || "");
  const gid = id.startsWith(DEALER) ? id.slice(DEALER.length) : id;
  const shop = shopName(c.shopNm);
  const total = num(c.totalPrice, c.totalPriceDecimal);
  const vehicle = num(c.carPrice, c.carPriceDecimal);
  const fee = num(c.carExpenses, c.carExpensesDecimal);
  const image = c.carImagePath ? ORIGIN + String(c.carImagePath).replace(/_[SM]\.jpe?g$/i, "_L.jpg") : "";
  return {
    id: gid,
    model: nfkc(c.carNm),
    modelRaw: String(c.carNm || ""),
    name: nfkc(c.fullCarNm),
    comment: cleanComment(c.spComment),
    shop,
    tel: TEL_BY_SHOP[shop] || nfkc(c.telNo),
    image,
    priceTotal: total,
    priceVehicle: vehicle,
    fee: fee != null ? fee : total != null && vehicle != null ? Math.round((total - vehicle) * 10) / 10 : null,
    year: Number(String(c.modelYear || "").replace(/[^\d]/g, "")) || null,
    shaken: nfkc(`${c.carInspectY || ""}${c.carInspectM || ""}`) || "",
    km: nfkc((c.mileageList || []).join("")),
    score: c.totalScore && c.totalScore !== "-" ? String(c.totalScore) : null,
    color: nfkc(c.searchColorNm),
    // GAZOOは保証がない車にも「保証なし」という値を入れてくるので、保証がある分だけを残す
    warranty: (c.warList || []).map(nfkc).filter((w) => w && !/なし/.test(w)),
    supportCar: !!c.sapocarImageAlt,
    view360: c.view360Flg === "1",
    isNew: c.newIconDispFlg === "1",
    cert: certKind(c), // "standard"＝トヨタ認定中古車 / "light"＝トヨタ認定中古車ライト / ""
    hybrid: !!tags.hybrid,
    genres: tags.genres || [],
    maintenance: nfkc(c.legalMaintenance) === "定期点検整備付",
    repair: nfkc(c.repairHistory),
    listedAt: listedAtFromImage(c.carImagePath, gid),
    url: `${ORIGIN}/DealerU-Car/detail?Id=${DEALER}${gid}&Sdlr=${DEALER}`,
  };
}

function priceBand(total) {
  if (total == null) return null;
  if (total <= 50) return "~50";
  if (total <= 100) return "50-100";
  if (total <= 200) return "100-200";
  if (total <= 300) return "200-300";
  return "300~";
}

// 全在庫・ハイブリッドの読み込み結果と、車種ごとのジャンルから data/latest.json の中身を作る
export function buildLatest({ all, genreMap = {}, hybridIds = new Set(), now = new Date() }) {
  const cars = all.map((c) => toCar(c, { genres: genreMap[c.carNm] || [], hybrid: hybridIds.has(c.id) }));
  // 新しく掲載された順。GAZOOの車両番号は、認定中古車（84…）とそれ以外（90…）で範囲が分かれていて、
  // 番号順だと認定でない車ばかりが先に並ぶ。そのため掲載日で並べる（掲載日が読めない車は最後）
  cars.sort((a, b) => (b.listedAt || "").localeCompare(a.listedAt || "") || Number(b.id) - Number(a.id));
  const priced = cars.filter((c) => c.priceTotal != null && c.priceTotal > 0);

  const lists = {};
  const take = (key, arr) => { lists[key] = arr.slice(0, LIST_SIZE[key] || DEFAULT_LIST_SIZE).map((c) => c.id); };
  take("new", priced.filter((c) => c.isNew).length ? priced.filter((c) => c.isNew) : priced);
  // 新着のうち「トヨタ認定中古車」になっている車。入荷した直後はまだ認定が付いていないので、新着の先頭20台とは別に探しておく
  take("newCert", priced.filter((c) => c.isNew && c.cert));
  for (const g of GENRES) take(g, priced.filter((c) => c.genres.includes(g)));
  take("hybrid", priced.filter((c) => c.hybrid));
  take("under100", priced.filter((c) => c.priceTotal <= 100));
  take("premium", priced.filter((c) => c.priceTotal >= 400));
  for (const [key, min, max] of BANDS) take(`band-${key}`, priced.filter((c) => c.priceTotal > min && c.priceTotal <= max));

  // 店舗ごとの「新しい車」。lists["shop-福岡西店"] のように入れる
  const byShop = {};
  for (const c of priced) if (c.shop) (byShop[c.shop] = byShop[c.shop] || []).push(c);
  for (const [shop, arr] of Object.entries(byShop)) lists[`shop-${shop}`] = arr.slice(0, SHOP_LIST_SIZE).map((c) => c.id);

  const used = new Set(Object.values(lists).flat());
  const carMap = {};
  for (const c of cars) if (used.has(c.id)) carMap[c.id] = c;

  const genres = {};
  const shops = {};
  const newByShop = {};
  const priceBands = {};
  const models = {};
  for (const c of cars) {
    for (const g of c.genres) genres[g] = (genres[g] || 0) + 1;
    if (c.shop) shops[c.shop] = (shops[c.shop] || 0) + 1;
    if (c.shop && c.isNew) newByShop[c.shop] = (newByShop[c.shop] || 0) + 1;
    const b = priceBand(c.priceTotal);
    if (b) priceBands[b] = (priceBands[b] || 0) + 1;
    if (TOYOTA_MODELS.has(c.modelRaw)) {
      const m = (models[c.modelRaw] = models[c.modelRaw] || [c.model, c.modelRaw, 0]);
      m[2] += 1;
    }
  }

  return {
    version: 1,
    dealer: DEALER,
    source: "GAZOO DealerU-Car",
    updatedAt: now.toISOString(),
    stats: {
      total: cars.length,
      cert: cars.filter((c) => c.cert === "standard").length,
      certLight: cars.filter((c) => c.cert === "light").length,
      hybrid: cars.filter((c) => c.hybrid).length,
      newArrivals: cars.filter((c) => c.isNew).length,
      newCert: cars.filter((c) => c.isNew && c.cert).length,
      genres,
      under100: priced.filter((c) => c.priceTotal <= 100).length,
      premium: priced.filter((c) => c.priceTotal >= 400).length,
      shops,
      newByShop,
      priceBands,
      models: Object.values(models).sort((a, b) => b[2] - a[2]).slice(0, 24),
    },
    lists,
    cars: carMap,
  };
}

// 前回と比べて「中身」が変わったか（更新時刻だけの違いは変更とみなさない）
export function sameContent(a, b) {
  const strip = (o) => JSON.stringify({ ...(o || {}), updatedAt: "" });
  return strip(a) === strip(b);
}

// ---------------------------------------------------------------
// GAZOOとのやりとり
// ---------------------------------------------------------------

// 検索ページを1回開いて、APIに必要なCookieを受け取る
export async function openSession(fetchImpl = fetch) {
  const res = await fetchImpl(SEARCH_URL, { headers: { "User-Agent": UA, "Accept-Language": "ja" }, redirect: "follow" });
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const cookie = list.map((v) => v.split(";")[0]).join("; ");
  return { cookie };
}

async function fetchPage(session, pnm, extra, fetchImpl) {
  const body = { dlr: DEALER, sdlr: DEALER, pnm: String(pnm), dct: String(PAGE_SIZE), csf: "1", sort1: "", sort2: "", ...extra };
  const res = await fetchImpl(API_URL, {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      Accept: "application/json",
      Origin: ORIGIN,
      Referer: SEARCH_URL,
      ...(session.cookie ? { Cookie: session.cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`GAZOO一覧API HTTP ${res.status}`);
  const json = await res.json();
  if (json.result !== "00") throw new Error(`GAZOO一覧API result=${json.result}`);
  return json.carInfoList || [];
}

export async function fetchAll(session, extra = {}, fetchImpl = fetch, wait = WAIT_MS) {
  const list = [];
  for (let p = 1; p <= MAX_PAGES; p++) {
    const page = await fetchPage(session, p, extra, fetchImpl);
    list.push(...page);
    if (page.length < PAGE_SIZE) break;
    await sleep(wait);
  }
  return list;
}

// 車種名 → ジャンル。ジャンルごとの検索結果に出てきた車種を覚える
export async function readGenres(session, fetchImpl = fetch, wait = WAIT_MS) {
  const map = {};
  for (const g of GENRES) {
    await sleep(wait);
    for (const c of await fetchAll(session, { ge: g }, fetchImpl, wait)) {
      const list = (map[c.carNm] = map[c.carNm] || []);
      if (!list.includes(g)) list.push(g);
    }
  }
  return map;
}

// genres：前回覚えた { updatedAt, map }。古ければ読み直す
export async function collect({ genres = null, now = new Date(), fetchImpl = fetch, wait = WAIT_MS } = {}) {
  const session = await openSession(fetchImpl);
  const all = await fetchAll(session, {}, fetchImpl, wait);
  await sleep(wait);
  let hybridIds;
  try {
    hybridIds = new Set((await fetchAll(session, { eng: "H" }, fetchImpl, wait)).map((c) => c.id));
  } catch (e) {
    console.log(`::warning::ハイブリッドの絞り込みに失敗しました。保証と車名から判断します（${e.message}）`);
    hybridIds = new Set(all.filter(looksHybrid).map((c) => c.id));
  }
  const known = (genres && genres.map) || {};
  const age = genres && genres.updatedAt ? (now - Date.parse(genres.updatedAt)) / 3600000 : Infinity;
  const hasUnknown = all.some((c) => !known[c.carNm]);
  let next = genres;
  if (!(age < GENRE_MAX_AGE_HOURS) || (hasUnknown && !(age < GENRE_MIN_AGE_HOURS))) {
    try {
      const map = await readGenres(session, fetchImpl, wait);
      // 前に覚えた車種は残す（いま在庫がない車種の情報を失わないため）
      next = { updatedAt: now.toISOString(), map: { ...known, ...map } };
    } catch (e) {
      if (!genres) throw e; // 初回だけは必須
      console.log(`::warning::ジャンルの読み直しに失敗しました。前回の分を使います（${e.message}）`);
    }
  }
  return { all: Array.from(new Map(all.map((c) => [c.id, c])).values()), hybridIds, genres: next };
}

// ---------------------------------------------------------------
// 実行
// ---------------------------------------------------------------
async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, "utf8")); } catch { return fallback; }
}

export async function main() {
  const settings = await readJSON(SETTINGS_FILE, {});
  const hours = normalizeHours(settings.latestHours && settings.latestHours.length ? settings.latestHours : DEFAULT_LATEST_HOURS);
  const state = await readJSON(STATE_FILE, {});
  const now = new Date();
  const saveState = (patch) => writeFile(STATE_FILE, JSON.stringify({ ...state, ...patch }, null, 2) + "\n");
  if (!shouldRunNow(hours, now, state.lastRunAt, process.env.EVENT_NAME)) {
    console.log(`最新在庫：まだ次の更新時刻ではありません（設定：${hours.join("時, ")}時）`);
    return;
  }

  // 直前に読めなかったときは、少し時間を空けてから試す
  const lastErr = Date.parse(String(state.lastErrorAt || ""));
  if (process.env.EVENT_NAME === "schedule" && Number.isFinite(lastErr) && now - lastErr < ERROR_BACKOFF_HOURS * 3600000) {
    console.log("最新在庫：前回読めなかったため、時間を空けています");
    return;
  }

  const prev = await readJSON(OUT_FILE, null);
  let data;
  let genres;
  try {
    const got = await collect({ genres: await readJSON(GENRE_FILE, null), now });
    genres = got.genres;
    data = buildLatest({ all: got.all, hybridIds: got.hybridIds, genreMap: (genres && genres.map) || {}, now });
  } catch (e) {
    console.log(`::warning::最新在庫の読み込みに失敗しました。前回の一覧を残します（${e.message}）`);
    await saveState({ lastErrorAt: now.toISOString(), lastError: String(e.message).slice(0, 200) });
    return; // lastRunAt を進めないので、次の起動でやり直す
  }

  // 読み込みが途中で切れたときに、在庫が急に減った一覧で上書きしないための安全装置
  const prevTotal = prev && prev.stats ? prev.stats.total : 0;
  if (prevTotal && data.stats.total < prevTotal * 0.5) {
    const msg = `在庫台数が前回の半分未満（前回${prevTotal}台→今回${data.stats.total}台）のため、上書きしません`;
    console.log(`::warning::${msg}`);
    await saveState({ lastErrorAt: now.toISOString(), lastError: msg });
    return;
  }

  // 中身が同じでも「何時点の在庫か」をページに出すため、確認した時刻で書き直す
  await writeFile(OUT_FILE, JSON.stringify(data, null, 1) + "\n");
  await writeFile(GENRE_FILE, JSON.stringify(genres, null, 1) + "\n");
  console.log(
    prev && sameContent(prev, data)
      ? `最新在庫：変化なし（${data.stats.total}台）。確認時刻だけ更新しました`
      : `最新在庫を更新しました：全${data.stats.total}台 / 新着${data.stats.newArrivals}台`
  );
  await writeFile(STATE_FILE, JSON.stringify({ lastRunAt: now.toISOString(), total: data.stats.total, newArrivals: data.stats.newArrivals }, null, 2) + "\n");
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
