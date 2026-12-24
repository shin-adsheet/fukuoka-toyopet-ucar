// =============================================================
// 中古車トップに載せる車を、GAZOOの「詳しいページ」（お客様が実際に見るページ）と
// 1台ずつ突き合わせるための部品。
//
// ・一覧データ（検索結果のAPI）と詳しいページの両方で、載せる項目がすべて同じ車だけを「照合済み」とする
// ・1つでも食い違う車、認定の区分がはっきりしない車、読み取れない車は載せない
// ここにはネットへのアクセスは書かない（どれもネットなしでテストできる）
// =============================================================
import { createHash } from "node:crypto";

export const nfkc = (s) => String(s == null ? "" : s).normalize("NFKC").replace(/\s+/g, " ").trim();

function plain(html) {
  return nfkc(
    String(html || "")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;|&#160;/gi, " ")
      .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, "&")
  );
}

// 「トヨタ認定中古車　八幡店」→「八幡店」、「Ｕ－Ｃａｒ総合センター」→「U-Car総合センター」
export function shopName(raw) {
  return nfkc(raw).replace(/^福岡トヨペット\s*/, "").replace(/^トヨタ認定中古車\s*/, "").trim();
}

// ---------------------------------------------------------------
// 認定の区分。standard＝トヨタ認定中古車（赤のマーク） / light＝トヨタ認定中古車ライト（緑のマーク。まるごとクリーニングなし）
// / ""＝どちらでもない / null＝はっきりしない（載せない）
// GAZOOの一覧データには区分を表す項目が4つある。すべてが同じことを言っているときだけ採用する
// ---------------------------------------------------------------
export function certEvidence(c) {
  const g = (c && c.gaCar) || {};
  const page = String(g.scprop41 || g.SCprop41 || "");
  const pick = (table, v) => (Object.prototype.hasOwnProperty.call(table, v) ? table[v] : null);
  return {
    flag: g.aaGzCommTValue === "y" ? true : g.aaGzCommTValue === "n" ? false : null,
    page: !page ? null : /認定中古車ライト/.test(page) ? "light" : /認定中古車/.test(page) ? "standard" : "",
    code: pick({ "": "", 1: "standard", 3: "light" }, String(g.jpuCd58 == null ? "" : g.jpuCd58)),
    div: pick({ 0: "", 1: "standard", 3: "standard", 5: "light", 6: "light" }, String(c && c.tvalueInprocDiv != null ? c.tvalueInprocDiv : "none")),
  };
}
export function certKind(c) {
  const e = certEvidence(c);
  if (e.flag == null || e.page == null || e.code == null || e.div == null) return null;
  if (e.page !== e.code || e.page !== e.div || e.flag !== (e.page !== "")) return null;
  return e.page;
}

// ---------------------------------------------------------------
// 詳しいページの読み取り
// ---------------------------------------------------------------
export function isGone(status, html, finalUrl) {
  if (status === 404 || status === 410) return true;
  if (/\/DealerU-Car\/error\//i.test(String(finalUrl || ""))) return true;
  return /売約済みなどの理由で購入不可|すでに売約済み|売約済みとなって|掲載を終了|お探しのページは|該当する車両がありません/.test(String(html || "").slice(0, 20000));
}

function yen(html) {
  const m = plain(html).replace(/\s+/g, "").match(/([\d,]+(?:\.\d+)?)万円/);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

// 読み取れないときは error に理由を入れて返す
export function parseDetail(status, html, finalUrl) {
  if (isGone(status, html, finalUrl)) return { gone: true };
  if (status !== 200) return { error: `HTTP ${status}` };
  const src = String(html || "");
  const head = (src.match(/<h2[^>]*class="[^"]*\bpb-0\b[^"]*"[^>]*>[\s\S]{0,1500}?<\/h2>/) || [])[0];
  const box = (src.match(/<ul[^>]*class="[^"]*\bprice-box\b[^"]*"[^>]*>[\s\S]*?<\/ul>/) || [])[0];
  if (!head || !box) return { error: "ページの形が変わっていて読み取れません" };

  const price = {};
  for (const li of box.match(/<li[\s\S]*?<\/li>/g) || []) {
    const label = plain((li.match(/<p[^>]*>([\s\S]*?)<\/p>/) || [])[1]);
    price[label] = yen((li.match(/<p[^>]*class="[^"]*\bnumber\b[^"]*"[^>]*>([\s\S]*?)<\/p>/) || [])[1]);
  }
  const spec = {};
  for (const m of src.matchAll(/<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/g)) {
    const k = plain(m[1]);
    if (k && !(k in spec)) spec[k] = plain(m[2]);
  }
  if (!spec["年式"] || !spec["走行距離"] || !spec["修復歴"]) return { error: "年式・走行距離・修復歴が読み取れません" };

  const name = plain((head.match(/class="car_name"[^>]*>([\s\S]*?)<\/span>/) || [])[1]);
  // 認定マークは、見出しのアイコンと「あんしんマーク」の2か所に出る
  const icon = /icon_car_light\.|トヨタ認定中古車ライトアイコン/.test(head) ? "light" : /icon_car\.|トヨタ認定中古車アイコン/.test(head) ? "standard" : "";
  const mark = /relief_mark_light\./.test(src) ? "light" : /relief_mark\./.test(src) ? "standard" : "";
  const guarantee = spec["保証"] || "";
  return {
    name,
    icon,
    mark,
    isNew: /class="icon new"/.test(src),
    total: price["支払総額"] ?? null,
    vehicle: price["車両価格"] ?? null,
    fee: price["諸費用"] ?? null,
    year: Number((spec["年式"].match(/^(\d{4})年/) || [])[1]) || null,
    shaken: spec["車検"] || "",
    km: spec["走行距離"],
    repair: spec["修復歴"],
    maintenance: spec["法定整備"] === "定期点検整備付",
    warranty: ["ロングラン保証付", "ハイブリッド保証付"].filter((w) => guarantee.includes(w)),
    hybrid: /ハイブリッド/.test(spec["エンジン"] || ""),
    shop: shopName((src.match(/id=["']shopNm["'][^>]*value=["']([^"']*)["']/) || [])[1]),
  };
}

// ---------------------------------------------------------------
// 一覧データ（car）と詳しいページ（d）の突き合わせ。食い違った項目を返す（空なら一致）
// ---------------------------------------------------------------
const CERT_TEXT = { standard: "トヨタ認定中古車", light: "トヨタ認定中古車ライト", "": "認定なし" };
export const certText = (k) => (k == null ? "はっきりしない" : CERT_TEXT[k] || String(k));

export function compareCar(car, d) {
  const out = [];
  const eq = (item, list, page) => {
    if (JSON.stringify(list) !== JSON.stringify(page)) out.push({ item, list: list == null ? "なし" : list, page: page == null ? "なし" : page });
  };
  eq("車名", car.name, d.name);
  eq("認定", certText(car.cert), certText(d.icon));
  eq("認定マーク", certText(car.cert), certText(d.mark));
  eq("新着", !!car.isNew, d.isNew);
  eq("支払総額", car.priceTotal, d.total);
  eq("車両価格", car.priceVehicle, d.vehicle);
  eq("諸費用", car.fee, d.fee);
  eq("年式", car.year, d.year);
  eq("車検", car.shaken, d.shaken);
  eq("走行距離", car.km, d.km);
  eq("修復歴", car.repair, d.repair);
  eq("点検整備", !!car.maintenance, d.maintenance);
  eq("保証", (car.warranty || []).join("・"), d.warranty.join("・"));
  eq("ハイブリッド", !!car.hybrid, d.hybrid);
  eq("店舗", car.shop, d.shop);
  // 1台の中のつじつま
  if (car.priceTotal != null && car.priceVehicle != null && car.fee != null && Math.abs(car.priceVehicle + car.fee - car.priceTotal) > 0.051) out.push({ item: "支払総額の計算", list: `${car.priceVehicle}＋${car.fee}`, page: car.priceTotal });
  if (car.cert && car.repair !== "なし") out.push({ item: "認定車の修復歴", list: car.repair, page: "なし" });
  if (car.cert && !(car.warranty || []).includes("ロングラン保証付")) out.push({ item: "認定車の保証", list: "ロングラン保証なし", page: "ロングラン保証付" });
  if (car.image && !car.image.includes(`/${car.id}/${car.id}`)) out.push({ item: "写真", list: car.image, page: car.id });
  return out;
}

// 載せる項目の内容から作る目印。前回の照合から1つでも変わったら、照合をやり直す
const SIG_KEYS = ["name", "cert", "isNew", "priceTotal", "priceVehicle", "fee", "year", "shaken", "km", "repair", "maintenance", "warranty", "hybrid", "shop", "image"];
export function signature(car) {
  return createHash("sha1").update(JSON.stringify(SIG_KEYS.map((k) => (car[k] === undefined ? null : car[k])))).digest("hex").slice(0, 12);
}
