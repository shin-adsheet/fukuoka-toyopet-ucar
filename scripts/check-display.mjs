// =============================================================
// 中古車トップを実際のブラウザで開き、画面に出ている車のカードを全部めくって、
// 表示がデータ（data/latest.json＝GAZOOと照合済み）と同じかを1項目ずつ確かめる。
// 1つでも違えば失敗にする（自動更新では、新しい一覧を載せずに止める）。
//
// 実行： npm install --no-save playwright-core && node scripts/check-display.mjs
// 期待する表示は、ページのプログラムを使わずに、ここで別に計算する。
// =============================================================
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";

const PAGE = "preview/ucar-top/index.html";
const SITE = /https:\/\/shin-adsheet\.github\.io\/fukuoka-toyopet-ucar\//g;
const RAW = /https:\/\/raw\.githubusercontent\.com\/shin-adsheet\/fukuoka-toyopet-ucar\/main\//g;
const RED = "rgb(200, 22, 29)"; // トヨタ認定中古車
const GREEN = "rgb(14, 122, 69)"; // トヨタ認定中古車ライト
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".js": "text/javascript", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

const root = process.cwd();
const latest = JSON.parse(await readFile(path.join(root, "data/latest.json"), "utf8"));
const problems = [];
const bad = (where, id, item, want, got) => problems.push(`${where}｜${id} ${(latest.cars[id] || {}).name || ""}｜${item}：データ「${want}」/ 画面「${got}」`);

// ---- 手元のサーバー。ページの中のデータの置き場所だけ、このサーバーに向ける ----
let override = null; // data/latest.json の代わりに返す内容（期限切れの確認用）
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const file = path.join(root, decodeURIComponent(url.pathname).replace(/\/$/, "/index.html"));
  try {
    if (!file.startsWith(root)) throw new Error("外");
    let body = await readFile(file);
    if (file.endsWith("latest.json") && override) body = JSON.stringify(override);
    if (file.endsWith(".html")) body = body.toString("utf8").replace(SITE, base + "/").replace(RAW, base + "/");
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---- 期待する表示 ----
const flat = (s) => String(s || "").normalize("NFKC").replace(/[\s\u200b]+/g, "");
const kmOf = (t) => (/万km$/.test(t) ? Math.round(Number(t.replace("万km", "")) * 10000) : Number(t.replace(/[^\d]/g, "")));
function checkCard(where, k) {
  const c = latest.cars[k.id];
  if (!c) return problems.push(`${where}｜${k.id}｜照合済みの一覧にない車が出ています`);
  if (!c.checkedAt) bad(where, k.id, "照合", "照合済み", "照合していない車");
  const eq = (item, want, got) => { if (want !== got) bad(where, k.id, item, want, got); };
  const label = { standard: "トヨタ認定中古車", light: "トヨタ認定中古車ライト" }[c.cert];
  if (label) {
    eq("認定ラベル", label, k.label);
    eq("認定ラベルの色", c.cert === "light" ? GREEN : RED, k.color);
  } else if (/認定/.test(k.label) || k.color === RED || k.color === GREEN) bad(where, k.id, "認定ラベル", "認定なし", k.label);
  eq("認定ラベルが切れずに見える", true, k.labelSeen);
  eq("ハイブリッドの表示", c.hybrid ? "あり" : "なし", k.hybrid ? "あり" : "なし");
  if (k.isNew !== null) eq("新着の表示", c.isNew ? "あり" : "なし", k.isNew ? "あり" : "なし");
  eq("支払総額", String(c.priceTotal), k.total.replace(/\.0$/, ""));
  eq("内訳", `車両 ${c.priceVehicle}万円諸費用 ${c.fee}万円`, k.brk);
  eq("年式", `${c.year}年`, k.spec[0]);
  eq("走行距離", kmOf(c.km), kmOf(k.spec[1]));
  eq("車検", /整備付/.test(c.shaken) ? "整備付" : c.shaken, k.spec[2]);
  eq("修復歴", `修復歴${c.repair}`, k.cond[0].t);
  eq("修復歴のチェック", c.repair === "なし", k.cond[0].ok);
  const longrun = c.warranty.includes("ロングラン保証付");
  eq("保証", longrun ? "ロングラン保証付" : "保証なし", k.cond[1].t);
  eq("保証のチェック", longrun, k.cond[1].ok);
  eq("点検整備", c.maintenance ? "点検整備付" : "点検整備なし", k.cond[2].t);
  eq("点検整備のチェック", c.maintenance, k.cond[2].ok);
  eq("ハイブリッド保証", c.warranty.includes("ハイブリッド保証付"), k.cond.some((x) => x.t === "ハイブリッド保証付"));
  if (k.shop !== null) eq("店舗", c.shop, k.shop);
  eq("リンク先", c.url, k.href);
  if (k.tel !== null) eq("電話", c.tel.replace(/\D/g, ""), k.tel.replace(/\D/g, ""));
  if (!k.img.includes(`/${c.id}/${c.id}`)) bad(where, k.id, "写真", c.id, k.img);
  // 車名：車種名＋グレードに分けて出している。元の名前にない文字を足していないか、グレードを落としていないか
  const shown = flat(k.model + k.grade);
  const full = flat(c.name);
  if (shown !== full && !(flat(k.model) === flat(c.model) || full.startsWith(flat(k.model)))) bad(where, k.id, "車名", c.name, `${k.model}／${k.grade}`);
  if (!k.grade.split(" ").every((w) => full.includes(flat(w)))) bad(where, k.id, "グレード", c.name, k.grade);
  if (/HEV|HV/.test(c.name) && !/HEV|HV/.test(k.grade)) bad(where, k.id, "グレードのHEV", c.name, k.grade);
  // 表示が切れていないか
  if (k.cut.length) bad(where, k.id, "文字が切れている", "なし", k.cut.join("・"));
}

// 画面の中のカードを読み取る（ブラウザの中で動く）
function readCards(sel) {
  const seen = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== "hidden"; };
  const tx = (e) => (e ? e.textContent.replace(/[\u00a0\u200b]/g, " ").trim() : "");
  return [...document.querySelectorAll(sel)].filter((e) => e.offsetHeight).map((e) => {
    const b = e.querySelector(".lb b");
    const strip = e.querySelector(".lb");
    const hv = e.querySelector(".lb i");
    const card = e.getBoundingClientRect();
    const within = (x) => { const r = x.getBoundingClientRect(); return r.left >= card.left - 0.5 && r.right <= card.right + 0.5; };
    const m = e.querySelector("h3 .m").cloneNode(true);
    m.querySelectorAll(".nw,i").forEach((x) => x.remove());
    const nw = [...e.querySelectorAll(".nw")];
    const em = e.querySelector("h3 em");
    const sl = e.querySelector(".shopline span");
    const shop = seen(em) ? tx(em) : seen(sl) ? tx(sl) : null;
    const tel = e.querySelector('a[href^="tel:"]');
    const bg = getComputedStyle(b).backgroundColor;
    return {
      id: e.getAttribute("data-uid").replace("gz-", ""),
      label: tx(b),
      color: bg === "rgba(0, 0, 0, 0)" ? getComputedStyle(strip).backgroundColor : bg,
      labelSeen: seen(b) && within(b) && b.scrollWidth <= b.clientWidth + 1,
      hybrid: seen(hv) && within(hv),
      isNew: e.classList.contains("car") ? nw.some(seen) : null,
      total: tx(e.querySelector(".price b")),
      brk: tx(e.querySelector(".brk")),
      spec: [...e.querySelectorAll(".spec dd")].map(tx),
      cond: [...e.querySelectorAll(".ok li")].map((l) => ({ t: tx(l), ok: !l.classList.contains("no") && !l.classList.contains("warn") })),
      model: tx(m),
      grade: tx(e.querySelector("h3 small")),
      shop,
      href: (e.matches("a") ? e : e.querySelector("h3 a")).href,
      tel: tel ? tel.getAttribute("href") : null,
      img: e.querySelector(".cph img").src,
      cut: [...e.querySelectorAll(".lb b,.lb i,.spec dd,.ok li,.price,.brk span,h3 .m,h3 em")].filter((x) => x.offsetHeight && x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== "inline").map((x) => x.textContent.trim()),
    };
  });
}

const { chromium } = await import("playwright-core");
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ["--no-sandbox"] } : { channel: "chrome" });
let count = 0;
const ids = new Set();
try {
  for (const [size, viewport, mobile] of [["PC", { width: 1280, height: 900 }, false], ["ノートPC", { width: 1012, height: 640 }, false], ["スマホ", { width: 390, height: 800 }, true], ["小さいスマホ", { width: 360, height: 640 }, true]]) {
    const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, reducedMotion: "reduce" });
    // 文字の幅を本番と同じにするため、フォントだけは読み込む。ほかの外のサイトにはつながない（GAZOOの写真は代わりの画像にする）
    await ctx.route("**/*", (r) => {
      const u = r.request().url();
      if (u.startsWith(base) || /^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)) return r.continue();
      return r.request().resourceType() === "image" ? r.fulfill({ body: PIXEL, contentType: "image/png" }) : r.abort();
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => problems.push(`${size}｜ページのエラー：${e.message}`));
    await page.goto(`${base}/${PAGE}`, { waitUntil: "load" });
    await page.waitForFunction((t) => document.querySelectorAll("#bays .lcar").length > 0 && document.querySelectorAll("#cards .car").length > 0 && t, true, { timeout: 15000 });
    // 日本語のフォントがない環境では文字の幅が変わってしまうので、「切れていないか」は調べない
    const layout = await page.evaluate(async () => { await document.fonts.ready; const g = document.createElement("canvas").getContext("2d"); g.font = `700 100px ${getComputedStyle(document.body).fontFamily}`; const w = g.measureText("認定中古車").width; return w > 470 && w < 530; });
    if (!layout) console.log(`${size}：日本語のフォントがないため、文字が切れていないかの確認は省きます`);
    const look = async (where, sel) => {
      const cards = await page.evaluate(readCards, sel);
      if (!layout) for (const k of cards) { k.cut = []; k.labelSeen = true; }
      for (const k of cards) { checkCard(`${size} ${where}`, k); ids.add(k.id); }
      count += cards.length;
      return cards;
    };
    // 最近入った車：「トヨタ認定中古車を集めました」と書いているときは、全部が認定中古車であること
    const lot = await look("最近入った車", "#bays .lcar");
    const note = flat(await page.textContent("#lot-note"));
    if (/認定中古車/.test(note)) for (const k of lot) if ((latest.cars[k.id] || {}).cert !== "standard" || !(latest.cars[k.id] || {}).isNew) bad(`${size} 最近入った車`, k.id, "見出しとの食い違い", "新着のトヨタ認定中古車", k.label);
    for (const n of await page.$$eval('[data-stat="newArrivals"]', (l) => l.map((e) => e.textContent.trim()))) if (n !== String(latest.stats.newArrivals)) problems.push(`${size}｜新着の台数：データ「${latest.stats.newArrivals}」/ 画面「${n}」`);
    // ファーストビューの車
    for (const f of await page.$$eval("#fv-cars a", (l) => l.map((a) => ({ id: a.getAttribute("data-log").replace("gz-", ""), href: a.href, nw: !!a.querySelector("i") })))) {
      const c = latest.cars[f.id];
      if (!c || !c.checkedAt) problems.push(`${size}｜ファーストビュー｜${f.id}｜照合していない車が出ています`);
      else if (f.nw !== c.isNew || f.href !== c.url) bad(`${size} ファーストビュー`, f.id, "新着・リンク先", `${c.isNew} ${c.url}`, `${f.nw} ${f.href}`);
    }
    // 在庫を探す：4つのタブと、その中の条件を全部
    const more = async () => { if (await page.isVisible("#cards-more")) await page.click("#cards-more"); };
    const groups = { genre: null, price: null };
    for (const mode of ["pick", "genre", "price", "use"]) {
      await page.click(`#find-seg button[data-mode="${mode}"]`);
      if (mode === "genre" || mode === "price") {
        const keys = await page.$$eval("#chips button.chip", (l) => l.map((b) => [b.getAttribute("data-k"), b.textContent.trim()]));
        groups[mode] = keys;
        for (const [k, name] of keys) {
          await page.click(`#chips button.chip[data-k="${k}"]`);
          await more();
          const cards = await look(`在庫を探す・${name}`, "#cards .car");
          const listKey = mode === "price" ? `band-${k}` : k;
          const want = latest.lists[listKey] || [];
          if (JSON.stringify(want.slice(0, 12)) !== JSON.stringify(cards.map((x) => x.id))) problems.push(`${size}｜在庫を探す・${name}｜並びがデータと違います（データ${want.length}台 / 画面${cards.length}台）`);
        }
      } else {
        await more();
        await look(mode === "pick" ? "在庫を探す・おすすめ" : "在庫を探す・使い方", "#cards .car");
      }
    }
    // 店舗ごと：在庫・新着の台数と、新しく入った車
    const tabs = await page.$$eval("#shop-tabs button", (l) => l.map((b) => Number(b.getAttribute("data-i"))).filter((i) => i >= 0));
    for (const i of tabs) {
      await page.click(`#shop-tabs button[data-i="${i}"]`);
      await page.waitForTimeout(60);
      const shop = (await page.textContent("#shop-detail h3")).trim();
      const nums = flat(await page.textContent("#shop-detail .scount"));
      const want = flat(`在庫${latest.stats.shops[shop]}台${latest.stats.newByShop[shop] ? `新着${latest.stats.newByShop[shop]}台` : ""}`);
      if (nums !== want) problems.push(`${size}｜${shop}｜台数：データ「${want}」/ 画面「${nums}」`);
      for (const k of await look(shop, "#shop-detail .scars .lcar")) if ((latest.cars[k.id] || {}).shop !== shop) bad(`${size} ${shop}`, k.id, "店舗", shop, (latest.cars[k.id] || {}).shop);
    }
    await ctx.close();
  }

  // 期限を過ぎた一覧では、車を1台も出さないこと
  override = { ...latest, validUntil: new Date(Date.now() - 60000).toISOString() };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  await ctx.route("**/*", (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  // ページに埋め込んだ写しも、期限切れにしておく
  await page.addInitScript(() => { const real = Date.now; Date.now = () => real() + 40 * 24 * 3600000; });
  await page.goto(`${base}/${PAGE}`, { waitUntil: "load" });
  await page.waitForTimeout(2000);
  const left = await page.evaluate(() => document.querySelectorAll("#bays .lcar,#cards .car,#fv-cars a,.scars .lcar").length);
  const guide = await page.evaluate(() => document.querySelectorAll(".nostock").length);
  if (left || !guide) problems.push(`期限切れの一覧なのに、車が${left}台出ています（案内${guide}か所）`);
  await ctx.close();
} catch (e) {
  problems.push(`確認の途中で止まりました：${String(e.message || e).split("\n")[0]}`);
} finally {
  await browser.close();
  server.close();
}

if (problems.length) {
  for (const p of problems.slice(0, 60)) console.log(`::error::${p}`);
  console.log(`表示の確認：${problems.length}件の食い違いがあります（カード${count}枚を確認）`);
  process.exit(1);
}
console.log(`表示の確認：カード${count}枚（車${ids.size}台・4つの画面サイズ）を1項目ずつ確認し、すべてデータと一致しました`);
