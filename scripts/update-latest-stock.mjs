// =============================================================
// 中古車トップページ用：福岡トヨペットの「いまの全在庫」をGAZOOから取り込み、
// 新着・ジャンル別の一覧を data/latest.json に書き出すプログラム
//
// ・GAZOOの検索結果ページが「次の車両を読み込む」で使っている一覧API（GsScAi0050）で全在庫を読む
// ・ページに載せる車は、1台ずつ「詳しいページ」と全項目を突き合わせ、すべて一致した車だけを使う
//   （scripts/gazoo-verify.mjs）。食い違う車・売約済みの車・認定の区分がはっきりしない車は載せない。
//   結果は data/verify.json に覚えておき、内容が変わった車と、前回から時間がたった車（1日1回）だけ見直す
// ・ジャンル（ミニバン・SUVなど）は車種で決まるので data/genre-map.json に覚えておき、
//   週に1回か、覚えていない車種が入荷したときだけ読み直す。ハイブリッドかどうかも、新しい車があるときだけ調べる
// ・以前、間を空けずに約60回続けてアクセスし、GAZOOに止められた（HTTP 403）ことがある。
//   詳しいページはCookieを付けずに5秒ずつ空けて読む（1分に20回を超えると止められた）。
//   それでも止められたら、その回の照合はやめ、次の回に続きをする
// ・「スタッフのおすすめ」は、中古車イベントの管理画面（data/cars.json）から「どの車か」だけを受け取り、
//   価格や認定などの中身は必ずGAZOOと照合したものを使う
// ・GitHub Actions（.github/workflows/update-ucar-top.yml）から自動で実行されます
// ・手動で試す場合： node scripts/update-latest-stock.mjs
//
// 中古車イベントのカード（data/cars.json）には一切さわりません。
// =============================================================
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { jstHour, normalizeHours, shouldRunNow } from "./update-from-gazoo.mjs";
import { certKind, compareCar, parseDetail, shopName, signature } from "./gazoo-verify.mjs";
export { certKind, shopName };

const OUT_FILE = "data/latest.json";
const GENRE_FILE = "data/genre-map.json"; // 車種名 → ジャンル
const STATE_FILE = "data/latest-state.json"; // 最後に動かした時刻と結果（このプログラムだけが書く）
const VERIFY_FILE = "data/verify.json"; // 1台ずつの照合の記録（このプログラムだけが書く）
const ADMIN_FILE = "data/cars.json"; // 中古車イベントのカード（読むだけ）
const SETTINGS_FILE = "data/settings.json";
const DEFAULT_LATEST_HOURS = [6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]; // 日本時間。settings.json の latestHours で変更できる
const DEALER = "18101";
const ORIGIN = "https://gazoo.com";
const SEARCH_URL = `${ORIGIN}/DealerU-Car/search_result?Dlr=${DEALER}&Sdlr=${DEALER}`;
const API_URL = `${ORIGIN}/U-Car/api/GsScAi0050`;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ucar-top-updater/1.0";
const PAGE_SIZE = 100;
const MAX_PAGES = 12; // 100台×12ページ＝1,200台まで（今は500台前後）
const WAIT_MS = 3000; // 相手に負荷をかけないよう、1回ごとに3秒待つ（カードの自動更新と同じ）
const DETAIL_WAIT_MS = 5000; // 詳しいページは、さらにゆっくり読む
const GENRE_MAX_AGE_HOURS = 24 * 7; // ジャンルを読み直す間隔
const GENRE_MIN_AGE_HOURS = 20; // 知らない車種があっても、これより短い間隔では読み直さない
const ERROR_BACKOFF_HOURS = 1; // 読めなかったあと、次に試すまで空ける時間
const MAX_DETAIL = 40; // 1回に見る「詳しいページ」の上限（残りは次の回。照合が済むまで載せない）
const RECHECK_HOURS = 20; // 内容が変わっていなくても、これより古い照合は見直す（1日1回は必ず見直すため、24時間より短くする）
const RECHECK_PER_RUN = 40; // 見直しは1回にこの台数まで
const DEFAULT_MAX_AGE_HOURS = 14; // これより古い一覧は、ページに出さない（settings.json の latestMaxAgeHours で変更できる）

// トップページのタブ。GAZOOのジャンル名（Ge）と同じ。
export const GENRES = ["minivan", "suv", "compact", "small", "sedan", "wagon", "sports", "business"];
// タブごとに何台まで載せるか
const LIST_SIZE = { new: 20, premium: 10, staff: 8 };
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
    cert: certKind(c), // "standard"＝トヨタ認定中古車 / "light"＝トヨタ認定中古車ライト / ""＝どちらでもない / null＝はっきりしない（載せない）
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

// 全在庫を、ページで使う形にして新しい順に並べる。
// GAZOOの車両番号は、認定中古車（84…）とそれ以外（90…）で範囲が分かれていて、番号順だと認定でない車ばかりが先に並ぶ。
// そのため掲載日で並べる（掲載日が読めない車は最後）
export function toCars({ all, genreMap = {}, hybridIds = new Set() }) {
  const cars = all.map((c) => toCar(c, { genres: genreMap[c.carNm] || [], hybrid: hybridIds.has(c.id) }));
  return cars.sort((a, b) => (b.listedAt || "").localeCompare(a.listedAt || "") || Number(b.id) - Number(a.id));
}

// スタッフのおすすめ：中古車イベントの管理画面で作った、いちばん新しいページの車（いま在庫にある車が4台以上あるページ）。
// 使うのは車両番号だけ。イベント用データの価格や認定は使わない（GAZOOで変わっても残っていることがあるため）
export function staffPicks(admin, inStock) {
  const byUid = new Map(((admin && admin.cars) || []).filter((c) => c && c.uid).map((c) => [c.uid, c]));
  for (const pageData of [...((admin && admin.pages) || [])].reverse()) {
    const ids = (pageData.carUids || []).map((u) => byUid.get(u)).filter((c) => c && !c.hidden).map((c) => String(c.id || "")).filter((id) => id && inStock(id));
    if (ids.length >= 4) return [...new Set(ids)];
  }
  return [];
}

// タブごとの一覧を作る。値段がない車、認定の区分がはっきりしない車、usable が false の車は使わない
export function makeLists(cars, usable = () => true, staff = []) {
  const priced = cars.filter((c) => c.priceTotal != null && c.priceTotal > 0 && c.cert != null && usable(c));
  const lists = {};
  const take = (key, arr) => { lists[key] = arr.slice(0, LIST_SIZE[key] || DEFAULT_LIST_SIZE).map((c) => c.id); };
  take("staff", staff.map((id) => priced.find((c) => c.id === id)).filter(Boolean));
  take("new", priced.filter((c) => c.isNew).length ? priced.filter((c) => c.isNew) : priced);
  // 新着のうち「トヨタ認定中古車」（赤のマーク）だけ。認定中古車ライト（緑のマーク）は別の区分なので入れない
  take("newCert", priced.filter((c) => c.isNew && c.cert === "standard"));
  for (const g of GENRES) take(g, priced.filter((c) => c.genres.includes(g)));
  take("hybrid", priced.filter((c) => c.hybrid));
  take("under100", priced.filter((c) => c.priceTotal <= 100));
  take("premium", priced.filter((c) => c.priceTotal >= 400));
  for (const [key, min, max] of BANDS) take(`band-${key}`, priced.filter((c) => c.priceTotal > min && c.priceTotal <= max));

  // 店舗ごとの「新しい車」。lists["shop-福岡西店"] のように入れる
  const byShop = {};
  for (const c of priced) if (c.shop) (byShop[c.shop] = byShop[c.shop] || []).push(c);
  for (const [shop, arr] of Object.entries(byShop)) lists[`shop-${shop}`] = arr.slice(0, SHOP_LIST_SIZE).map((c) => c.id);
  return lists;
}

// 照合が済んでいて、そのときから内容が変わっていない車か
export function isVerified(car, records) {
  const r = records && records[car.id];
  return !!(r && r.ok && r.sig === signature(car));
}

// data/latest.json の中身を作る。records（照合の記録）を渡すと、照合が済んだ車だけを載せる
export function buildLatest({ all, genreMap = {}, hybridIds = new Set(), now = new Date(), records = null, staff = [] }) {
  const cars = toCars({ all, genreMap, hybridIds });
  const priced = cars.filter((c) => c.priceTotal != null && c.priceTotal > 0);
  const lists = makeLists(cars, records ? (c) => isVerified(c, records) : undefined, staff);

  const used = new Set(Object.values(lists).flat());
  const carMap = {};
  for (const c of cars) if (used.has(c.id)) carMap[c.id] = records ? { ...c, checkedAt: records[c.id].at } : c;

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
    version: 2,
    dealer: DEALER,
    source: "GAZOO DealerU-Car",
    updatedAt: now.toISOString(),
    stats: {
      total: cars.length,
      cert: cars.filter((c) => c.cert === "standard").length,
      certLight: cars.filter((c) => c.cert === "light").length,
      hybrid: cars.filter((c) => c.hybrid).length,
      newArrivals: cars.filter((c) => c.isNew).length,
      newCert: cars.filter((c) => c.isNew && c.cert === "standard").length,
      newCertLight: cars.filter((c) => c.isNew && c.cert === "light").length,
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

// 前回と比べて「中身」が変わったか（更新・照合の時刻だけの違いは変更とみなさない）
export function sameContent(a, b) {
  const strip = (o) => JSON.stringify({ ...(o || {}), updatedAt: "", validUntil: "", check: null, cars: Object.values((o && o.cars) || {}).map((c) => ({ ...c, checkedAt: "" })) });
  return strip(a) === strip(b);
}

// この一覧を載せてよい期限。過ぎたら、ページは車を出さずにGAZOOへ案内する（古い価格や売約済みの車を見せないため）。
// お店が閉まっている夜のあいだは在庫が動かないので、17時以降に作った一覧は翌朝9時30分までは使ってよいことにする
export function validUntil(now, maxAgeHours = DEFAULT_MAX_AGE_HOURS) {
  const limit = now.getTime() + maxAgeHours * 3600000;
  const h = jstHour(now);
  if (h >= 9 && h < 17) return new Date(limit).toISOString();
  const jst = new Date(now.getTime() + 9 * 3600000);
  const morning = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate() + (h >= 17 ? 1 : 0), 9, 30) - 9 * 3600000;
  return new Date(Math.max(limit, morning)).toISOString();
}

// ---------------------------------------------------------------
// 1台ずつの照合
// ---------------------------------------------------------------
// records：前回までの記録 { 車両番号: { sig, at, ok, why, diff } }
// 載せる候補のうち、まだ照合していない車・内容が変わった車・食い違っていた車を、詳しいページと突き合わせる。
// 外れた車の代わりに繰り上がる車も続けて照合する（上限 max 台まで。残りは次の回）
export async function verifyCars({ cars, records = {}, staff = [], now = new Date(), fetchImpl = fetch, wait = DETAIL_WAIT_MS, max = MAX_DETAIL, recheck = RECHECK_PER_RUN } = {}) {
  const byId = new Map(cars.map((c) => [c.id, c]));
  const sigs = new Map(cars.map((c) => [c.id, signature(c)]));
  // もう在庫にない車の記録は消す
  const rec = Object.fromEntries(Object.entries(records).filter(([id]) => byId.has(id)));
  const seen = new Set();
  const result = { pages: 0, errors: 0, mismatches: 0, gone: 0, blocked: "" };
  const age = (r) => (now - Date.parse(r.at)) / 3600000;
  const known = (id) => rec[id] && rec[id].ok && rec[id].sig === sigs.get(id);

  const look = async (id) => {
    const car = byId.get(id);
    seen.add(id);
    await sleep(wait);
    result.pages += 1;
    const base = { sig: sigs.get(id), at: now.toISOString() };
    let d;
    try {
      const res = await fetchImpl(car.url, { headers: { "User-Agent": UA, "Accept-Language": "ja" }, redirect: "follow" });
      if (res.status === 403 || res.status === 429) { result.blocked = `HTTP ${res.status}`; return; }
      d = parseDetail(res.status, await res.text(), res.url);
    } catch (e) {
      d = { error: String(e.message || e).slice(0, 120) };
    }
    if (d.error) {
      // 通信の失敗などで読めなかっただけなら、内容が同じ前回の照合を生かす（なければ載せない）
      result.errors += 1;
      if (!known(id)) rec[id] = { ...base, ok: false, why: `読み取れませんでした（${d.error}）` };
      return;
    }
    if (d.gone) { result.gone += 1; rec[id] = { ...base, ok: false, why: "売約済みなどで、詳しいページが見られない" }; return; }
    const diff = compareCar(car, d);
    if (diff.length) { result.mismatches += 1; rec[id] = { ...base, ok: false, why: "一覧と詳しいページで内容が違う", diff }; return; }
    rec[id] = { ...base, ok: true };
  };

  // 食い違いなどで外れた車の分は、次の車を繰り上げて照合する
  for (let round = 0; round < 6 && !result.blocked && result.pages < max; round++) {
    const lists = makeLists(cars, (c) => !(seen.has(c.id) && !known(c.id)), staff);
    const need = [...new Set(Object.values(lists).flat())].filter((id) => !seen.has(id) && !known(id));
    if (!need.length) break;
    for (const id of need) {
      if (result.blocked || result.pages >= max) break;
      await look(id);
    }
  }
  // 照合から時間がたった車を、古い順に見直す
  const old = [...new Set(Object.values(makeLists(cars, (c) => known(c.id), staff)).flat())]
    .filter((id) => !seen.has(id) && age(rec[id]) >= RECHECK_HOURS)
    .sort((a, b) => Date.parse(rec[a].at) - Date.parse(rec[b].at));
  for (const id of old.slice(0, recheck)) {
    if (result.blocked || result.pages >= max) break;
    await look(id);
  }

  const want = [...new Set(Object.values(makeLists(cars, (c) => !(rec[c.id] && !rec[c.id].ok && rec[c.id].sig === sigs.get(c.id)), staff)).flat())];
  result.pending = want.filter((id) => !known(id)).length; // まだ照合していない候補（次の回に続きをする）
  result.excluded = Object.entries(rec).filter(([id, r]) => !r.ok && r.sig === sigs.get(id)).map(([id, r]) => ({ id, name: byId.get(id).name, shop: byId.get(id).shop, url: byId.get(id).url, at: r.at, why: r.why, ...(r.diff ? { diff: r.diff } : {}) }));
  result.unknownCert = cars.filter((c) => c.cert == null).map((c) => ({ id: c.id, name: c.name, shop: c.shop, url: c.url }));
  return { records: rec, result };
}

// このまま載せてよいか。GAZOOの作りが変わったときなど、照合そのものが信用できないときは理由を返す
export function verifyProblem({ result, total }) {
  if (result.unknownCert.length > Math.max(5, total * 0.05)) return `認定の区分がはっきりしない車が${result.unknownCert.length}台あります（GAZOOの項目が変わった可能性）`;
  if (result.pages >= 8 && (result.errors + result.mismatches) / result.pages > 0.4) return `詳しいページとの照合で、${result.pages}台中${result.errors + result.mismatches}台が読み取れないか食い違っています（GAZOOの作りが変わった可能性）`;
  return "";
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
// hybrid：前回覚えた { 車両番号: 1か0 }
export async function collect({ genres = null, hybrid = null, now = new Date(), fetchImpl = fetch, wait = WAIT_MS } = {}) {
  const session = await openSession(fetchImpl);
  const all = await fetchAll(session, {}, fetchImpl, wait);
  // ハイブリッドかどうか。前回から新しい車が増えていなければ、覚えている分を使う
  let hybridIds;
  let nextHybrid = hybrid;
  if (hybrid && all.every((c) => c.id in hybrid)) {
    hybridIds = new Set(all.filter((c) => hybrid[c.id]).map((c) => c.id));
  } else {
    await sleep(wait);
    try {
      hybridIds = new Set((await fetchAll(session, { eng: "H" }, fetchImpl, wait)).map((c) => c.id));
      nextHybrid = Object.fromEntries(all.map((c) => [c.id, hybridIds.has(c.id) ? 1 : 0]));
    } catch (e) {
      // 間違っていても、詳しいページのエンジンの種類と合わなければ照合で外れる
      console.log(`::warning::ハイブリッドの絞り込みに失敗しました。保証と車名から判断します（${e.message}）`);
      hybridIds = new Set(all.filter(looksHybrid).map((c) => c.id));
    }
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
  return { all: Array.from(new Map(all.map((c) => [c.id, c])).values()), hybridIds, hybrid: nextHybrid, genres: next };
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
  const event = process.env.EVENT_NAME;
  const since = (t) => { const v = Date.parse(String(t || "")); return Number.isFinite(v) ? (now - v) / 60000 : Infinity; }; // 何分前か
  // timer＝30分ごとの起動（.github/workflows/ucar-top-timer.yml）。直前に動いたばかりなら何もしない
  if (event === "timer" ? since(state.lastRunAt) < 15 : !shouldRunNow(hours, now, state.lastRunAt, event)) {
    console.log(event === "timer" ? "最新在庫：さきほど更新したばかりです" : `最新在庫：まだ次の更新時刻ではありません（設定：${hours.join("時, ")}時）`);
    return;
  }
  // 直前に読めなかったときは、少し時間を空けてから試す
  if ((event === "schedule" || event === "timer") && since(state.lastErrorAt) < ERROR_BACKOFF_HOURS * 60) {
    console.log("最新在庫：前回読めなかったため、時間を空けています");
    return;
  }

  // 新しい一覧を作れなかったとき。前の一覧はそのまま残る（期限 validUntil を過ぎたら、ページは車を出さなくなる）。
  // alert が true の理由は、GitHubからメールが届くように失敗にする（続けて届かないよう、6時間に1回まで）
  const giveUp = async (msg, alert) => {
    const mail = alert && since(state.lastAlertAt) > 360;
    console.log(`${mail ? "::error::" : "::warning::"}最新在庫を更新できませんでした。前回の一覧を残します（${msg}）`);
    // lastRunAt を進めないので、次の起動でやり直す
    await writeFile(STATE_FILE, JSON.stringify({ ...state, lastErrorAt: now.toISOString(), lastError: String(msg).slice(0, 300), ...(mail ? { lastAlertAt: now.toISOString() } : {}) }, null, 2) + "\n");
    if (mail) process.exitCode = 1;
  };

  const prev = await readJSON(OUT_FILE, null);
  const memo = await readJSON(VERIFY_FILE, {});
  let got;
  let data;
  let verified;
  try {
    got = await collect({ genres: await readJSON(GENRE_FILE, null), hybrid: memo.hybrid || null, now });
    const inStock = new Set(got.all.map((c) => String(c.id).replace(new RegExp("^" + DEALER), "")));
    const staff = staffPicks(await readJSON(ADMIN_FILE, null), (id) => inStock.has(id));
    const stock = { all: got.all, hybridIds: got.hybridIds, genreMap: (got.genres && got.genres.map) || {}, staff };
    // 読み込みが途中で切れたときに、在庫が急に減った一覧で上書きしないための安全装置
    const prevTotal = prev && prev.stats ? prev.stats.total : 0;
    if (prevTotal && got.all.length < prevTotal * 0.5) return giveUp(`在庫台数が前回の半分未満です（前回${prevTotal}台→今回${got.all.length}台）`, true);

    verified = await verifyCars({ cars: toCars(stock), staff, records: memo.records || {}, now });
    const problem = verifyProblem({ result: verified.result, total: got.all.length });
    if (problem) return giveUp(problem, true);
    data = buildLatest({ ...stock, now, records: verified.records });
  } catch (e) {
    return giveUp(e.message, since(state.lastRunAt) > 360);
  }

  const r = verified.result;
  data.validUntil = validUntil(now, Number(settings.latestMaxAgeHours) > 0 ? Number(settings.latestMaxAgeHours) : DEFAULT_MAX_AGE_HOURS);
  data.check = { at: now.toISOString(), pages: r.pages, shown: Object.keys(data.cars).length, pending: r.pending, excluded: r.excluded, unknownCert: r.unknownCert };

  // 中身が同じでも「何時点の在庫か」をページに出すため、確認した時刻で書き直す
  await writeFile(OUT_FILE, JSON.stringify(data, null, 1) + "\n");
  await writeFile(GENRE_FILE, JSON.stringify(got.genres, null, 1) + "\n");
  await writeFile(VERIFY_FILE, JSON.stringify({ updatedAt: now.toISOString(), records: verified.records, hybrid: got.hybrid }, null, 0).replace(/"(\d+)":\{"sig"/g, '\n"$1":{"sig"') + "\n");
  console.log(
    prev && sameContent(prev, data)
      ? `最新在庫：変化なし（${data.stats.total}台）。確認時刻だけ更新しました`
      : `最新在庫を更新しました：全${data.stats.total}台 / 新着${data.stats.newArrivals}台（認定${data.stats.newCert}台・認定ライト${data.stats.newCertLight}台）`
  );
  console.log(`照合：詳しいページ${r.pages}台を確認 / 載せる車${data.check.shown}台（すべて一致） / 外した車${r.excluded.length}台 / 区分がはっきりしない車${r.unknownCert.length}台 / 次の回に確認${r.pending}台${r.blocked ? ` / GAZOOに止められたため途中まで（${r.blocked}）` : ""}`);
  for (const x of r.excluded) console.log(`  外した車：${x.id} ${x.name}（${x.shop}）${x.why}${x.diff ? " → " + x.diff.map((d) => `${d.item}：一覧「${d.list}」/ページ「${d.page}」`).join("、") : ""}`);
  // 次の手順（実際の画面での確認）に、新しい一覧ができたことを伝える
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, "updated=true\n");
  await writeFile(STATE_FILE, JSON.stringify({ lastRunAt: now.toISOString(), total: data.stats.total, newArrivals: data.stats.newArrivals, ...(state.lastAlertAt ? { lastAlertAt: state.lastAlertAt } : {}) }, null, 2) + "\n");
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
