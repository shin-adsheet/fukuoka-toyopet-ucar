// =============================================================
// 中古車トップページ用：福岡トヨペットの「いまの全在庫」をGAZOOから取り込み、
// 新着・ジャンル別の一覧を data/latest.json に書き出すプログラム
//
// ・GAZOOの検索結果ページが「次の車両を読み込む」で使っている一覧API（GsScAi0050）を使う
// ・全在庫 → ジャンル別（ミニバン・SUVなど）→ 認定中古車 → ハイブリッド の順に読む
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
const STATE_FILE = "data/latest-state.json"; // 最後に動かした時刻と結果（このプログラムだけが書く）
const SETTINGS_FILE = "data/settings.json";
const DEFAULT_LATEST_HOURS = [6, 10, 13, 16, 20]; // 日本時間。settings.json の latestHours で変更できる
const DEALER = "18101";
const ORIGIN = "https://gazoo.com";
const SEARCH_URL = `${ORIGIN}/DealerU-Car/search_result?Dlr=${DEALER}&Sdlr=${DEALER}`;
const API_URL = `${ORIGIN}/U-Car/api/GsScAi0050`;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ucar-top-updater/1.0";
const PAGE_SIZE = 30;
const MAX_PAGES = 40; // 30台×40ページ＝1,200台まで（今は500台前後）
const WAIT_MS = 1200; // 相手に負荷をかけないよう、1回ごとに少し待つ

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
    warranty: (c.warList || []).map(nfkc).filter(Boolean),
    supportCar: !!c.sapocarImageAlt,
    view360: c.view360Flg === "1",
    isNew: c.newIconDispFlg === "1",
    cert: !!tags.cert,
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

// 全在庫・ジャンル別・認定・ハイブリッドの読み込み結果から data/latest.json の中身を作る
export function buildLatest({ all, genreOf = {}, certIds = new Set(), hybridIds = new Set(), now = new Date() }) {
  const cars = all.map((c) =>
    toCar(c, { genres: genreOf[c.id] || [], cert: certIds.has(c.id), hybrid: hybridIds.has(c.id) })
  );
  // 新しく掲載された順（GAZOOの車両番号は掲載順に増える）
  cars.sort((a, b) => Number(b.id) - Number(a.id));
  const priced = cars.filter((c) => c.priceTotal != null && c.priceTotal > 0);

  const lists = {};
  const take = (key, arr) => { lists[key] = arr.slice(0, LIST_SIZE[key] || DEFAULT_LIST_SIZE).map((c) => c.id); };
  take("new", priced.filter((c) => c.isNew).length ? priced.filter((c) => c.isNew) : priced);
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
      cert: cars.filter((c) => c.cert).length,
      hybrid: cars.filter((c) => c.hybrid).length,
      newArrivals: cars.filter((c) => c.isNew).length,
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

export async function collect(fetchImpl = fetch, wait = WAIT_MS) {
  const session = await openSession(fetchImpl);
  const all = await fetchAll(session, {}, fetchImpl, wait);
  const byId = new Map(all.map((c) => [c.id, c]));
  const genreOf = {};
  for (const g of GENRES) {
    await sleep(wait);
    const list = await fetchAll(session, { ge: g }, fetchImpl, wait);
    for (const c of list) {
      (genreOf[c.id] = genreOf[c.id] || []).push(g);
      if (!byId.has(c.id)) byId.set(c.id, c);
    }
  }
  await sleep(wait);
  const certIds = new Set((await fetchAll(session, { tval: "1" }, fetchImpl, wait)).map((c) => c.id));
  await sleep(wait);
  const hybridIds = new Set((await fetchAll(session, { eng: "H" }, fetchImpl, wait)).map((c) => c.id));
  return { all: Array.from(byId.values()), genreOf, certIds, hybridIds };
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

  const prev = await readJSON(OUT_FILE, null);
  let data;
  try {
    data = buildLatest({ ...(await collect()), now });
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
