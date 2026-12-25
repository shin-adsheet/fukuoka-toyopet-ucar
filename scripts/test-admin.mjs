// =============================================================
// 管理画面（gas-webapp）を、本物のサーバーコード（Code.gs）につないで動かすテスト
//
// GitHub と Script Properties と Gazoo だけを偽物に差し替え、画面 → 窓口（gas()）→
// Code.gs を通しで確かめる。以前、窓口を飛ばしたテストで「似顔絵の削除が動かない」
// のを見落としたため、窓口は必ず通す。
//
// 実行： node scripts/test-admin.mjs [絞り込む言葉]
//   Playwright と Chromium が必要。data/cars.json は読むだけで、書き換えない。
//   SHOTS=フォルダ を付けると、画面の写真も残す。
// =============================================================
import { readFile, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import vm from "node:vm";

const { chromium } = createRequire(import.meta.url)("playwright");
const KEY = "test-editor-key-0123456789";
const [html, code, dataText, clicksText] = await Promise.all(["gas-webapp/index.html", "gas-webapp/Code.gs", "data/cars.json", "data/clicks.json"].map((f) => readFile(f, "utf8")));

// ---- Google Apps Script の代わり（中身は1つのテストごとに新しく作る）
export function makeServer(published, gazoo = {}) {
  const props = { GH_TOKEN: "t", EDITOR_KEY: KEY };
  const files = { "data/cars.json": JSON.stringify(published), "data/clicks.json": clicksText };
  const cache = {}, down = {}; // down[パス]=true で、そのファイルだけ読めなくする
  const calls = [];
  const sha = (t) => createHash("sha1").update(t).digest("hex");
  const res = (status, body) => ({
    getResponseCode: () => status,
    getContentText: () => (typeof body === "string" ? body : JSON.stringify(body)),
    getHeaders: () => ({}),
  });
  function fetch(url, opt = {}) {
    const method = (opt.method || "get").toLowerCase();
    if (/^https:\/\/gazoo\.com/.test(url)) {
      const id = (url.match(/Id=\d{5}(\d{7})/) || [])[1];
      return gazoo[id] ? res(200, "GAZOO:" + id) : res(200, "すでに売約済みとなっております");
    }
    const path = decodeURIComponent((url.match(/\/contents\/([^?]+)/) || [])[1] || "");
    calls.push(method + " " + (path || url.replace(/.*\/repos\/[^/]+\/[^/]+/, "")));
    if (/\/dispatches$/.test(url)) return res(204, "");
    if (method === "get") {
      if (path === "images/staff") return res(200, []);
      if (down[path]) return res(502, {});
      if (!(path in files)) return res(404, {});
      return res(200, { sha: sha(files[path]), content: Buffer.from(files[path]).toString("base64") });
    }
    const body = JSON.parse(opt.payload || "{}");
    if (body.sha && files[path] && body.sha !== sha(files[path])) return res(409, {});
    if (method === "put") files[path] = Buffer.from(body.content, "base64").toString("utf8");
    if (method === "delete") delete files[path];
    return res(200, { content: { sha: files[path] ? sha(files[path]) : "" } });
  }
  const ctx = vm.createContext({
    console,
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null),
      getProperties: () => ({ ...props }),
      setProperty: (k, v) => { props[k] = String(v); },
      setProperties: (o) => Object.assign(props, o),
      deleteProperty: (k) => { delete props[k]; },
    }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {}, hasLock: () => true }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) },
    ScriptApp: { getService: () => ({ getUrl: () => "https://example.test/exec" }) },
    UrlFetchApp: { fetch, fetchAll: (list) => list.map((r) => fetch(r.url, r)) },
    Utilities: {
      DigestAlgorithm: { MD5: "md5", SHA_256: "sha256" }, Charset: { UTF_8: "utf8" },
      computeDigest: (a, t) => [...createHash(a).update(t).digest()].map((b) => (b > 127 ? b - 256 : b)),
      base64Encode: (t) => Buffer.from(t).toString("base64"),
      base64Decode: (t) => Buffer.from(t, "base64"),
      base64EncodeWebSafe: (t) => Buffer.from(t).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
      base64DecodeWebSafe: (t) => Buffer.from(t.replace(/-/g, "+").replace(/_/g, "/"), "base64"),
      newBlob: (b) => ({ getDataAsString: () => Buffer.from(b).toString("utf8") }),
      formatDate: (d, _tz, f) => { const j = new Date(d.getTime() + 9 * 36e5).toISOString(); return f === "yyyy-MM-dd" ? j.slice(0, 10) : j.slice(0, 19).replace(/\D/g, ""); },
    },
  });
  vm.runInContext(code, ctx);
  ctx.parseGazooImport_ = (text) => { const id = text.slice(6); return JSON.parse(JSON.stringify({ id, store: "八幡店", specs: { year: "2024年式", km: "1.2万km" }, badges: ["修無", "ロングラン保証"], cert: "standard", ...gazoo[id] })); };
  return {
    props, files, calls, ctx, cache, down,
    names: [...code.matchAll(/^function (\w+[^_\W])\(/gm)].map((m) => m[1]),
    call: (name, args) => JSON.parse(JSON.stringify(ctx[name](...args))),
    published: () => JSON.parse(files["data/cars.json"]),
  };
}

const web = createServer((_, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(html); }).listen(0, "127.0.0.1");
await new Promise((r) => web.once("listening", r));
const URL_ = `http://127.0.0.1:${web.address().port}/`;
const browser = await chromium.launch();

// server を管理画面につないで開く。window.__fail[名前] に文字を入れると、その処理だけ失敗させられる
export async function open(server, { width = 1366, height = 768, login = true } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, acceptDownloads: true });
  page.errors = [];
  page.nativeDialogs = 0;
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("dialog", (d) => { page.nativeDialogs++; d.accept(); });
  // 外の画像やフォントは取りに行かない（通信の都合でテストが揺れないように。写真つきの見た目を見るときは NET=1）
  if (!process.env.NET) await page.route((u) => u.hostname !== "127.0.0.1", (r) => r.abort());
  await page.exposeFunction("__server", async (name, args) => {
    if (!server.names.includes(name)) return { error: "サーバーに無い処理です: " + name };
    try { return { value: server.call(name, args) }; } catch (e) { return { error: e.message }; }
  });
  await page.addInitScript(({ key, login }) => {
    if (login) localStorage.setItem("ucarEditorKey", key);
    window.__fail = {}; window.__wait = {}; window.__log = [];
    const runner = (ok, ng) => new Proxy({}, { get: (_, name) => {
      if (name === "withSuccessHandler") return (f) => runner(f, ng);
      if (name === "withFailureHandler") return (f) => runner(ok, f);
      return async (...args) => {
        window.__log.push(name);
        if (window.__wait[name]) await new Promise((r) => setTimeout(r, window.__wait[name]));
        const r = window.__fail[name] ? { error: window.__fail[name] } : await window.__server(name, args);
        if (r.error) ng(new Error(r.error)); else ok(r.value);
      };
    } });
    window.google = { script: { run: runner(() => {}, () => {}) } };
  }, { key: KEY, login });
  await page.goto(URL_);
  if (login) await page.waitForSelector(".car-row");
  return page;
}

export const data = () => JSON.parse(dataText);
export const newestPage = (d) => [...d.pages].reverse().find((p) => p.carUids.some((u) => { const c = d.cars.find((x) => x.uid === u); return c && !c.soldout; }));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const is = (label, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) throw new Error(`${label}\n     結果 ${a}\n     期待 ${b}`); };
const ok = (label, v) => { if (!v) throw new Error(label); };
const saved = (p) => p.waitForFunction(() => !dirty && !savePromise);
const shot = async (p, name) => { if (process.env.SHOTS) { await mkdir(process.env.SHOTS, { recursive: true }); await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };

test("画面の処理は、すべてサーバーの窓口につながっている", async () => {
  const names = makeServer(data()).names;
  const asked = [...new Set([...html.matchAll(/\bgas\('(\w+)'/g)].map((m) => m[1]))];
  const wired = [...html.matchAll(/name==='(\w+)'\)r\.(\w+)\(/g)].map((m) => { is("窓口の名前", m[1], m[2]); return m[1]; });
  is("窓口に無い処理", asked.filter((n) => !wired.includes(n)), []);
  is("サーバーに無い処理", asked.filter((n) => !names.includes(n)), []);
  ok("ブラウザの警告窓を使っていない", !/[^\w](alert|confirm|prompt)\(/.test(html));
});

test("開いたら、販売中の車がある新しいページと1台目が出る", async () => {
  const d = data(), p = await open(makeServer(d)), np = newestPage(d);
  is("ページ", await p.evaluate(() => currentPageId), np.id);
  is("選んでいる車", await p.evaluate(() => selectedUid), np.carUids[0]);
  is("状態", await p.textContent("#syncState"), "サイトと同じ内容です");
  is("件数の印", await p.isVisible("#pubCount"), false);
  const seen = await p.evaluate(() => { const b = document.getElementById("listPanel").getBoundingClientRect(); return [...document.querySelectorAll(".car-row")].filter((r) => { const q = r.getBoundingClientRect(); return q.top >= b.top && q.bottom <= Math.min(b.bottom, innerHeight); }).length; });
  ok(`1366×768で一覧に6台以上見える（いま${seen}台）`, seen >= Math.min(6, np.carUids.length));
  ok("カードが編集欄の横に見えている", await p.evaluate(() => { const r = document.querySelector("#preview .utc-card").getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }));
  await shot(p, "pc-open");
  return p;
});

test("車台番号を直す → 変更点を確認して反映 → サイトのデータが変わる", async () => {
  const d = data(), s = makeServer(d), p = await open(s), uid = await p.evaluate(() => selectedUid), old = d.cars.find((c) => c.uid === uid).stock;
  const box = p.locator(".car-row input[data-stock]").first();
  await box.fill("7"); await box.press("Enter");
  is("Enterで次の車へ", await p.evaluate(() => document.activeElement.dataset.stock), await p.evaluate(() => pageCars()[1].uid));
  is("3桁にそろう", await box.inputValue(), "007");
  await saved(p); await p.waitForFunction(() => document.getElementById("pubCount").textContent === "1件");
  await p.click("#btnPublish");
  ok("変更点が出る", (await p.textContent("#uiBody")).includes(`車台番号 ${old} → 007`));
  await shot(p, "publish");
  await p.click("#uiCancel");
  is("やめたら反映しない", s.published().cars.find((c) => c.uid === uid).stock, old);
  await p.click("#btnPublish"); await p.click("#uiOk");
  await p.waitForFunction(() => /反映しました/.test(document.getElementById("toast").textContent));
  is("サイトのデータ", s.published().cars.find((c) => c.uid === uid).stock, "007");
  is("ほかの車は変わらない", s.published().cars.length, d.cars.length);
  is("Gazoo更新も始まる", s.calls.filter((c) => /dispatches/.test(c)).length, 1);
  is("反映後の状態", await p.textContent("#syncState"), "サイトと同じ内容です");
  return p;
});

test("変更がないときは反映せず、Gazooの更新だけを案内する", async () => {
  const s = makeServer(data()), p = await open(s), before = s.files["data/cars.json"];
  await p.click("#btnPublish");
  is("見出し", await p.textContent("#uiTitle"), "サイトとの違いはありません");
  await p.click("#uiCancel");
  is("データはそのまま", s.files["data/cars.json"], before);
  return p;
});

test("削除 → 元に戻す → やり直す（ボタンとCtrl+Z）", async () => {
  const p = await open(makeServer(data())), n = await p.locator(".car-row").count(), ids = () => p.evaluate(() => page().carUids.join());
  const before = await ids();
  await p.locator(".row-del").nth(1).click();
  is("1台減る", await p.locator(".car-row").count(), n - 1);
  await p.click(".toast-act");
  is("お知らせから戻せる", await ids(), before);
  await p.click("#btnRedo"); is("やり直せる", await p.locator(".car-row").count(), n - 1);
  await p.locator("#editorName").click(); await p.keyboard.press("Control+z");
  is("Ctrl+Zで戻る", await ids(), before);
  await saved(p); await p.waitForFunction(() => document.getElementById("pubCount").hidden);
  return p;
});

test("別の画面で先に保存されたら1回だけ聞く（以前は警告窓が出続けて操作できなかった）", async () => {
  const s = makeServer(data()), a = await open(s), b = await open(s);
  await b.locator(".car-row input[data-stock]").first().fill("111"); await b.locator("#editorName").click(); await saved(b);
  await a.locator(".car-row input[data-stock]").nth(1).fill("222"); await a.locator("#editorName").click();
  await a.waitForSelector("#uiDialog.show");
  const saves = await a.evaluate(() => window.__log.filter((x) => x === "saveDraft").length);
  await a.waitForTimeout(3000);
  is("くり返し保存しない", await a.evaluate(() => window.__log.filter((x) => x === "saveDraft").length), saves);
  await shot(a, "conflict");
  await a.click("#uiCancel");
  ok("閉じたら操作できる", await a.locator(".car-row").nth(2).click({ timeout: 1000 }).then(() => true));
  is("状態", await a.textContent("#syncState"), "保存していません（押して選ぶ）");
  await a.click("#syncState"); await a.click("#uiAlt"); await a.waitForFunction(() => !saveHold && !dirty && !savePromise);
  is("この画面の内容で保存できる", s.call("getBootstrap", [{ key: KEY }]).data.cars.find((c) => c.uid === newestPage(data()).carUids[1]).stock, "222");
  await b.locator(".car-row input[data-stock]").first().fill("333"); await b.waitForSelector("#uiDialog.show"); await b.click("#uiOk");
  await b.waitForFunction(() => !saveHold && !document.querySelector("#uiDialog.show"));
  is("ほかの画面の内容を読み込める", await b.locator(".car-row input[data-stock]").nth(1).inputValue(), "222");
  is("ブラウザの警告窓", a.nativeDialogs + b.nativeDialogs, 0);
  a.errors.push(...b.errors); await b.close();
  return a;
});

test("入れ替えの連絡文を貼るだけで、並び順と吹き出しを保って差し替わる", async () => {
  const d = data(), np = newestPage(d), [x, y] = np.carUids.map((u) => d.cars.find((c) => c.uid === u));
  const s = makeServer(d, { 9990001: { name: "ヤリスG", priceTotal: 130.2, priceVehicle: 121.5 } }), p = await open(s);
  await p.click("#btnSwap");
  const full = (t) => String(t).replace(/\d/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
  await p.fill("#swapText", `おすすめ車の入れ替えをお願いします\n・${full(x.id)}　${x.name}　⇒　９９９０００１　ヤリスＧ\n・${y.id} → https://gazoo.com/DealerU-Car/detail?Id=181019990002&Sdlr=18101\n・1234567 → 9990003`);
  await p.waitForFunction(() => !SWAP.busy && SWAP.rows.length === 3);
  is("読み取り", await p.evaluate(() => SWAP.rows.map((r) => [r.old, r.to, r.state])), [[x.id, "9990001", "ok"], [y.id, "9990002", "ng"], ["1234567", "9990003", "ng"]]);
  await p.fill("[data-swap-stock='0']", "41");
  await shot(p, "swap");
  await p.click("#swapApply"); await saved(p);
  const r = await p.evaluate(() => { const c = pageCars()[0]; return { id: c.id, stock: c.stock, bubble: c.bubble, n: pageCars().length, second: pageCars()[1].id, cert: c.cert }; });
  is("差し替え後", r, { id: "9990001", stock: "041", bubble: x.bubble, n: np.carUids.length, second: y.id, cert: "standard" });
  const elsewhere = d.pages.some((q) => q.id !== np.id && q.carUids.includes(x.uid));
  is("前の車の扱い", await p.evaluate((u) => !!byUid(u), x.uid), elsewhere);
  await p.click(".toast-act"); is("元に戻せる", await p.evaluate(() => pageCars()[0].id), x.id);
  return p;
});

test("吹き出しの形と文言を全部の車に付けても、似顔絵は車ごとのまま", async () => {
  const p = await open(makeServer(data())), faces = await p.evaluate(() => pageCars().map((c) => (c.bubble || {}).face || null));
  await p.click('#bubbleShapes [data-shape="pop"]'); await p.selectOption("#bubblePreset", { index: 1 }); await p.click("#btnBubbleAll");
  const after = await p.evaluate(() => pageCars().map((c) => [c.bubble.shape, c.bubble.text, c.bubble.face || null]));
  is("形と文言", [...new Set(after.map((a) => a[0] + a[1]))].length, 1);
  is("似顔絵", after.map((a) => a[2]), faces);
  await p.click('#bubbleShapes [data-shape=""]'); is("なしにすると設定をたたむ", await p.isVisible("#bubbleMore"), false);
  return p;
});

test("似顔絵の削除は「消す」を押したときだけ出て、サーバーからも消える", async () => {
  const d = data(), s = makeServer(d), p = await open(s), face = await p.evaluate(() => selected().bubble.face);
  s.files[face] = "x";
  is("ふだんは×が出ない", await p.locator(".face-del").first().isVisible(), false);
  await p.click("#btnFaceEdit"); await p.click(`[data-del-face="${face}"]`); await p.click("#uiOk");
  await p.waitForFunction((f) => !knownFaces().includes(f), face);
  is("サーバーのファイル", face in s.files, false);
  is("文言と形は残る", await p.evaluate(() => { const b = selected().bubble; return [!!b.shape, !!b.text, b.face || null]; }), [true, true, null]);
  return p;
});

test("自動更新をOFFにすると項目が開いて直せる。ONの間はたたんである", async () => {
  const p = await open(makeServer(data()));
  is("ONの間", await p.evaluate(() => document.getElementById("autoFields").open), false);
  await p.click('#segAuto [data-v="off"]');
  is("OFFで開く", await p.evaluate(() => document.getElementById("autoFields").open), true);
  await p.fill("#fName", "テスト車名"); is("一覧にも出る", await p.locator(".car-row.active .car-name").textContent(), "テスト車名");
  return p;
});

test("ページの追加・名前変更・複製・削除", async () => {
  const p = await open(makeServer(data())), n = await p.evaluate(() => state.pages.length), src = await p.evaluate(() => { const x = page(); return { theme: x.theme, alt: x.themeAlt, cars: x.carUids.length }; });
  await p.click("#pageSettings summary");
  await p.click("#btnPageDuplicate"); await p.fill("#uiInput", "複製テスト"); await p.keyboard.press("Enter");
  is("色も引き継ぐ", await p.evaluate(() => { const x = page(); return { theme: x.theme, alt: x.themeAlt, cars: x.carUids.length }; }), src);
  await p.click("#btnPageRename"); await p.fill("#uiInput", "名前変更テスト"); await p.click("#uiOk");
  ok("名前", (await p.locator("#pageSelect option:checked").textContent()).startsWith("名前変更テスト"));
  await p.click("#btnPageDelete"); await p.click("#uiOk"); is("ページ数", await p.evaluate(() => state.pages.length), n);
  await p.click("#btnPageAdd"); await p.fill("#uiInput", "空のページ"); await p.keyboard.press("Escape"); is("Escでやめる", await p.evaluate(() => state.pages.length), n);
  return p;
});

test("売約済みだけに絞って、まとめて非公開にできる", async () => {
  const d = data(), mixed = d.pages.find((q) => { const c = q.carUids.map((u) => d.cars.find((x) => x.uid === u)).filter(Boolean), s = c.filter((x) => x.soldout).length; return s && s < c.length; });
  if (!mixed) return null;
  const p = await open(makeServer(d)), sold = mixed.carUids.filter((u) => (d.cars.find((x) => x.uid === u) || {}).soldout).length;
  await p.selectOption("#pageSelect", mixed.id); await p.click('[data-filter="sold"]');
  is("絞り込み", await p.locator(".car-row").count(), sold);
  ok("右の編集欄も、絞り込んだ中の車になる", await p.evaluate(() => !!selected().soldout));
  await shot(p, "sold");
  await p.click('[data-bulk="hide"]'); is("非公開", await p.evaluate(() => pageCars().filter((c) => c.hidden).length), sold);
  return p;
});

test("反映を待つ間に編集しても、その内容が消えない", async () => {
  const s = makeServer(data()), p = await open(s);
  await p.locator(".car-row input[data-stock]").first().fill("555"); await p.locator("#editorName").click(); await saved(p);
  await p.evaluate(() => { window.__wait.publishCurrent = 1500; });
  await p.click("#btnPublish"); await p.click("#uiOk"); await p.waitForTimeout(500);
  await p.locator(".car-row input[data-stock]").nth(1).fill("666"); await p.locator("#editorName").click();
  await p.waitForFunction(() => !publishing); await saved(p);
  is("途中の編集", await p.evaluate(() => pageCars()[1].stock), "666");
  is("保存されている", s.call("getBootstrap", [{ key: KEY }]).data.cars.find((c) => c.uid === newestPage(data()).carUids[1]).stock, "666");
  is("サイトとの差は1件", await p.textContent("#pubCount"), "1件");
  return p;
});

test("保存に失敗しても画面は止まらず、間隔をあけてやり直す", async () => {
  const p = await open(makeServer(data()));
  await p.evaluate(() => { window.__fail.saveDraft = "通信エラー"; });
  await p.locator(".car-row input[data-stock]").first().fill("321"); await p.locator("#editorName").click(); await p.waitForTimeout(5000);
  const n = await p.evaluate(() => window.__log.filter((x) => x === "saveDraft").length);
  ok(`5秒間のやり直しは3回まで（いま${n}回）`, n >= 1 && n <= 3);
  ok("操作できる", await p.locator(".car-row").nth(2).click({ timeout: 1000 }).then(() => true));
  await p.evaluate(() => { delete window.__fail.saveDraft; }); await p.waitForFunction(() => !dirty && !savePromise, null, { timeout: 12000 });
  return p;
});

test("離れていた画面に戻ると、Gazooの更新を読み込んで編集を続けられる", async () => {
  const s = makeServer(data()), p = await open(s), uid = newestPage(data()).carUids[2];
  await p.locator(".car-row").nth(2).click();
  const site = s.published(), c = site.cars.find((x) => x.uid === uid); c.priceTotal = 99.9; c.lastGazooCheck = new Date(Date.now() + 1000).toISOString(); s.files["data/cars.json"] = JSON.stringify(site);
  await p.evaluate(() => softRefresh());
  is("価格が新しい", await p.evaluate((u) => byUid(u).priceTotal, uid), 99.9);
  is("選んでいた車のまま", await p.evaluate(() => selectedUid), uid);
  is("差は出ない", await p.isVisible("#pubCount"), false);
  return p;
});

test("インスタ画像を、販売中の全台ぶんまとめて1つのZIPに保存できる", async () => {
  const d = data(), p = await open(makeServer(d)), want = newestPage(d).carUids.filter((u) => { const c = d.cars.find((x) => x.uid === u); return c && !c.soldout && !c.hidden; }).length;
  await p.click("#btnInstaCar"); await p.fill("#igNo", "31"); await p.click("#igNext"); is("番号も進む", await p.inputValue("#igNo"), "32");
  const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 60000 }), p.click("#igSaveAll")]);
  const buf = await readFile(await dl.path());
  is("ZIPの中の枚数", buf.readUInt16LE(buf.length - 12), want);
  if (process.env.SHOTS) await dl.saveAs(`${process.env.SHOTS}/insta.zip`);
  await p.waitForFunction(() => !IG.busy); is("番号は元のまま", await p.inputValue("#igNo"), "32");
  await shot(p, "insta");
  return p;
});

test("スマホ：車を押すと編集欄へ移り、反映ボタンは下に固定される", async () => {
  const p = await open(makeServer(data()), { width: 390, height: 844 });
  is("横にはみ出さない", await p.evaluate(() => document.documentElement.scrollWidth), 390);
  await shot(p, "sp-open");
  await p.locator(".car-row .car-name").first().click(); await p.waitForTimeout(900);
  ok("編集欄が見える", await p.evaluate(() => { const t = document.getElementById("editPanel").getBoundingClientRect().top; return t > 0 && t < 200; }));
  await shot(p, "sp-edit");
  ok("反映ボタンが見える", await p.evaluate(() => document.getElementById("btnPublish").getBoundingClientRect().bottom <= innerHeight));
  await p.click("#btnBackList"); await p.waitForTimeout(900); ok("一覧へ戻る", await p.evaluate(() => document.getElementById("listPanel").getBoundingClientRect().top >= 0));
  is("横にはみ出さない（編集）", await p.evaluate(() => document.documentElement.scrollWidth), 390);
  return p;
});

test("せまい画面でも崩れない（1024）", async () => {
  const p = await open(makeServer(data()), { width: 1024, height: 768 });
  is("横にはみ出さない（1024）", await p.evaluate(() => document.documentElement.scrollWidth), 1024); await shot(p, "w1024");
  await analytics(p); is("編集欄は隠れる", await p.isVisible(".editrow"), false);
  await p.click("#viewEdit"); is("戻れる", await p.isVisible(".editrow"), true);
  return p;
});

/* ===== 分析 ===== */
const analytics = async (p) => { await p.click("#viewAnalytics"); await p.waitForSelector(".an-tiles"); };
const still = (p) => p.evaluate(() => new Promise((r) => { let y = -1; const t = setInterval(() => { if (scrollY === y) { clearInterval(t); r(); } y = scrollY; }, 120); }));
const clicks = () => JSON.parse(clicksText).days;
const tile = (p, i) => p.locator(".an-tile .v").nth(i).evaluate((e) => e.firstChild.textContent.replace(/,/g, ""));
// 画面の計算とは別に、記録から数え直す
function recount(pid) {
  const o = { pv: 0, reach: 0, act: 0, cars: {} }, days = clicks();
  for (const day of Object.keys(days)) {
    const m = days[day][pid]; if (!m) continue;
    const pv = m["_pv|v"] || 0, seen = Object.entries(m).filter(([k]) => k.endsWith("|i")).map(([, n]) => n);
    o.pv += pv; o.reach += Math.min(pv, Math.max(0, ...seen));
    for (const [k, n] of Object.entries(m)) { const [u, t] = k.split("|"); if (t === "v") continue; if (t !== "i") o.act += n; (o.cars[u] ||= {})[day + t] = n; }
  }
  return o;
}

test("分析：ページごとの数字が、計測の記録を数え直した結果と合う", async () => {
  const d = data(), p = await open(makeServer(d)); await analytics(p);
  is("編集中のページが選ばれている", await p.inputValue("#anPage"), newestPage(d).id);
  let checked = 0;
  for (const pg of d.pages) {
    const want = recount(pg.id); if (!want.pv) continue; checked++;
    await p.selectOption("#anPage", pg.id);
    is(pg.name + " ページ表示・到達・反応", [await tile(p, 0), await tile(p, 1), await tile(p, 2)], [want.pv, Math.round(want.reach / want.pv * 100), want.act].map(String));
    // 売約になった車は、売約の日までの表示だけで割る
    for (const u of pg.carUids) {
      const c = d.cars.find((x) => x.uid === u), seen = Object.entries(want.cars[u] || {}); if (!seen.length) continue;
      const end = c.soldout && c.soldoutAt ? new Date(Date.parse(c.soldoutAt) + 9 * 36e5).toISOString().slice(0, 10) : "9999";
      const live = seen.filter(([k]) => k.endsWith("i") && k.slice(0, 10) <= end).reduce((a, [, n]) => a + n, 0);
      is(c.id + " の見られた回数", await p.evaluate(([u, id]) => anData().pages[id].cars[u].live, [u, pg.id]), live);
    }
  }
  ok("計測のあるページを確かめた", checked >= 3);
  await p.selectOption("#anPage", ""); is("すべてのページの合計", await tile(p, 0), String(d.pages.reduce((a, x) => a + recount(x.id).pv, 0)));
  return p;
});

test("分析：30日で売れた割合は、まだ日数がたっていない車を正しく扱う", async () => {
  const p = await open(makeServer(data())); await analytics(p);
  const r = await p.evaluate(() => {
    const u = (days, sold) => ({ days, sold }), a = [u(5, 1), u(10, 1), u(10, 0), u(20, 1), u(30, 0)];
    return [survival(a, 15).at, survival(a, 30).at, survival(a, 30).half, survival([u(5, 0), u(8, 0), u(9, 0)], 30).at, survival([u(null, 1)], 30).n, survival([u(3, 1), u(4, 1)], 30).at];
  });
  // 手計算： 5日で4/5残り、10日で3/4、20日で1/2 → 15日時点40%、30日時点70%、半分は20日。日数が足りないときは「まだ分からない」
  is("手で計算した値と同じ", r, [40, 70, 20, null, 0, 100]);
  is("車種とタイプの分け方", await p.evaluate(() => ["ヤリスHEV G", "ヤリス HEV G", "ヤリスクロスHEV Z", "カローラセダン S", "ライズ Z", "マークX250Sファイナルエディション", "クラウンHEVクロスオーバーGADレサ", "プリウスPHEV Z", "ルーミー カスタムG-T"].map((name) => modelOf({ name }) + "/" + bodyTypeOf({ name }))),
    ["ヤリス/コンパクト", "ヤリス/コンパクト", "ヤリスクロス/SUV", "カローラセダン/セダン", "ライズ/SUV", "マークX/セダン", "クラウン クロスオーバー/SUV", "プリウス/セダン", "ルーミー/コンパクト"]);
  return p;
});

test("分析：すべてのボタンが動き、スマホでも横にはみ出さない", async () => {
  for (const width of [1366, 390]) {
    const p = await open(makeServer(data()), { width, height: 844 }); await analytics(p);
    const fits = async (l) => { is(l + " 横幅", await p.evaluate(() => document.documentElement.scrollWidth), width); ok(l + " 集計できている", !/集計できませんでした|NaN|undefined|Infinity/.test(await p.innerText("#anBody"))); };
    for (const v of await p.locator("#anPage option").evaluateAll((a) => a.map((x) => x.value))) { await p.selectOption("#anPage", v); await fits("ページ " + v); }
    await p.selectOption("#anPage", newestPage(data()).id);
    await p.click('[data-unit="week"]'); await fits("週ごと"); await p.click('[data-unit="day"]');
    const table = p.locator(".an-box.wide .an-scroll").last(), slide = (x) => table.evaluate((e, v) => { e.scrollLeft = v; return e.scrollLeft; }, x);
    for (const k of ["name", "days", "act"]) {
      const at = await slide(k === "name" ? 0 : k === "days" ? 170 : 9999); await p.click(`[data-sort="${k}"]`); const a = await p.getAttribute("th[aria-sort]", "aria-sort"); await p.click(`[data-sort="${k}"]`); ok("並びが逆になる " + k, a !== await p.getAttribute("th[aria-sort]", "aria-sort"));
      const now = await table.evaluate((e) => e.scrollLeft); ok(`表の横位置は変わらない ${k} ${at}→${now}`, Math.abs(now - at) <= 40);
    }
    await p.click(".an-more summary"); ok("数字の表が開く", await p.isVisible(".an-more table"));
    await p.click('[data-an="compare"]'); await fits("比べる"); await shot(p, "an-compare-" + width);
    await p.click('.an-table [data-page]'); ok("ページ名から成績へ", await p.isVisible(".an-tiles"));
    await p.click('[data-an="trend"]');
    for (const b of await p.locator("[data-dim]").evaluateAll((a) => a.map((x) => x.dataset.dim))) { await p.click(`[data-dim="${b}"]`); await fits("傾向 " + b); }
    await shot(p, "an-trend-" + width);
    is("画面のエラー", p.errors, []); if (width === 390) return p; await p.close();
  }
});

test("分析：グラフの説明、車の編集へ移動、報告文、CSV", async () => {
  const d = data(), pg = newestPage(d), p = await open(makeServer(d)); await analytics(p); await shot(p, "an-page");
  const col = p.locator(".an-sync .an-plot").first().locator(".an-col").last(); await col.scrollIntoViewIfNeeded(); await still(p); await col.hover();
  ok("棒にのせると数字が出る", /ページ表示[\d,]+回/.test((await p.textContent("#anTip")).replace(/\s/g, "")));
  is("下のグラフの同じ日も示す", await p.locator(".an-col.hl").count(), 2);
  const [file] = await Promise.all([p.waitForEvent("download"), p.click("#anCsv")]);
  const csv = await readFile(await file.path(), "utf8"), lines = csv.trim().split("\r\n");
  ok("Excelで文字化けしない印", csv.charCodeAt(0) === 0xfeff); is("台数分の行", lines.length - 1, await p.locator(".an-table [data-car]").count());
  ok("状態の列", lines.slice(1).every((l) => /,(販売中|売約|非公開),/.test(l)));
  await p.click("#anReport"); await p.waitForFunction(() => /コピーしました/.test(document.getElementById("toast").textContent));
  const text = await p.evaluate(() => anReportText()); ok("報告文にページ名と数字", text.includes(pg.name) && text.includes("ページ表示：") && text.includes("気づいたこと"));
  const uid = await p.locator(".an-table [data-car]").nth(1).getAttribute("data-car"); await p.click(`.an-table [data-car="${uid}"]`);
  is("その車の編集に移る", [await p.isVisible(".editrow"), await p.evaluate(() => selectedUid), await p.evaluate(() => currentPageId)], [true, uid, pg.id]);
  return p;
});

test("分析：記録を読めないときは理由を出し、もう一度読み込める", async () => {
  const s = makeServer(data()), p = await open(s); s.down["data/clicks.json"] = true;
  await p.click("#viewAnalytics"); await p.waitForSelector(".an-err"); ok("売約は見られる", /台/.test(await p.textContent(".an-tiles")));
  ok("「記録がない」とは言わない", !(await p.innerText("#anBody")).includes("記録がまだありません"));
  s.down["data/clicks.json"] = false; await p.click("#anRetry"); await p.waitForSelector(".an-err", { state: "detached" }); ok("数字が出る", Number(await tile(p, 0)) > 0);
  return p;
});

test("外した車の記録が残り、元に戻すと消え、反映後も集計に残る", async () => {
  const d = data(), pg = newestPage(d), s = makeServer(d), p = await open(s), uid = pg.carUids[0], n = pg.carUids.length;
  const gone = () => p.evaluate(() => (state.gone || []).map((g) => g.uid)), before = await gone();
  await p.click(`[data-del="${uid}"]`); is("記録が増える", await gone(), [...before, uid]);
  await p.click("#btnUndo"); is("元に戻すと記録も戻る", await gone(), before);
  await p.click(`[data-del="${uid}"]`); await saved(p); await p.click("#btnPublish"); await p.waitForSelector("#uiDialog.show"); await p.click("#uiOk"); await p.waitForFunction(() => !dirty && /反映|同じ/.test(document.getElementById("syncState").textContent));
  const pub = s.published(); is("サイトの車からは消える", pub.cars.some((c) => c.uid === uid), false);
  const g = pub.gone.find((x) => x.uid === uid), c = d.cars.find((x) => x.uid === uid); is("記録の中身", [g.id, g.name, g.pages, g.listedAt, g.soldout], [c.id, c.name, [pg.id], c.listedAt, c.soldout === true]);
  ok("写真や車台番号は残さない", !("stock" in g) && !("image" in g));
  await p.reload(); await p.waitForSelector(".car-row"); await analytics(p);
  is("売約の分母に残る", await p.evaluate((id) => anData().pages[id].units.length, pg.id), n);
  await p.click('[data-cars="gone"]'); is("外した車だけ見られる", await p.locator(".an-table .an-car").count(), 1);
  return p;
});

test("計測：公開した直後のページも数え、記録が読めないときは上書きしない", async () => {
  const who = { name: "担当者", key: KEY }, d = data(), s = makeServer(d), hit = (p, u, k) => s.ctx.recordClick_({ p, u, k }), count = () => Object.entries(s.props).filter(([k]) => k.startsWith("CLK_")).map(([k, v]) => [k.replace(/^CLK_\d{4}-\d\d-\d\d__/, ""), JSON.parse(v)]);
  hit(d.pages[0].id, "_pv", "v"); is("いまのページは数える", count(), [[d.pages[0].id, { "_pv|v": 1 }]]);
  const boot = s.call("getBootstrap", [who]), m = boot.data; m.pages.push({ id: "page-new", name: "新しいページ", carUids: [m.cars[0].uid] });
  const saved_ = s.call("saveDraft", [who, m, boot.revision]); hit("page-new", "_pv", "v"); is("公開前は数えない", count().length, 1);
  const before = s.files["data/clicks.json"]; s.down["data/clicks.json"] = true; s.call("publishCurrent", [who, saved_.revision]); s.down["data/clicks.json"] = false;
  is("読めないときは、過去の記録に触らない", s.files["data/clicks.json"], before); is("手元の分も残る", count().length, 1);
  hit("page-new", "_pv", "v"); hit("page-new", m.cars[0].uid, "d"); is("公開したらすぐ数える", count().find(([k]) => k === "page-new")[1], { "_pv|v": 1, [m.cars[0].uid + "|d"]: 1 });
  s.calls.length = 0; for (let i = 0; i < 5; i++) hit("page-fake" + i, "_pv", "v"); is("でたらめなページでは、GitHubを見に行かない", s.calls.length, 0);
  const t = JSON.parse(s.cache.UCAR_TARGETS); t.at -= 700000; s.cache.UCAR_TARGETS = JSON.stringify(t); hit("page-fake", "_pv", "v"); ok("10分たったら1回だけ取り直す", s.calls.length === 1);
  is("でたらめなページは数えない", count().some(([k]) => k.startsWith("page-fake")), false);
});

test("ドラッグで並び順が変わり、×や入力欄は反応しない", async () => {
  const p = await open(makeServer(data())), ids = () => p.evaluate(() => page().carUids.slice()), a = await ids(), rows = p.locator(".car-row"), box = await rows.nth(2).boundingBox();
  await rows.nth(0).dragTo(rows.nth(2), { sourcePosition: { x: 14, y: 20 }, targetPosition: { x: 60, y: box.height - 4 } });
  is("1台目が3台目の後ろへ", (await ids()).slice(0, 3), [a[1], a[2], a[0]]);
  await rows.nth(0).dragTo(rows.nth(1), { sourcePosition: { x: 14, y: 20 }, targetPosition: { x: 60, y: box.height - 4 } });
  is("続けて動かしても1回ずつ", (await ids()).slice(0, 3), [a[2], a[1], a[0]]);
  await p.click("#btnUndo"); await p.click("#btnUndo"); is("元に戻せる", await ids(), a);
  return p;
});

test("GazooのURLを貼って追加できる", async () => {
  const p = await open(makeServer(data(), { 9990005: { name: "追加テスト車", priceTotal: 99.8, priceVehicle: 90 } })), n = await p.locator(".car-row").count();
  await p.click("#btnAdd"); await p.click("#addChoiceAuto"); await p.fill("#addUrls", "https://gazoo.com/DealerU-Car/detail?Id=181019990005&Sdlr=18101");
  await p.waitForSelector("#addConfirm:not([disabled])"); await p.click("#addConfirm");
  is("増える", await p.locator(".car-row").count(), n + 1); is("認定区分も入る", await p.evaluate(() => [selected().name, selected().cert, selected().autoUpdate]), ["追加テスト車", "standard", true]);
  ok("車台番号が空だと「要確認」に出る", /要確認\s*1/.test(await p.textContent("#listFilter")));
  ok("カードの下にも理由が出る", (await p.textContent("#cardIssues")).includes("車台番号が空"));
  return p;
});

test("Excelを落とすと内容を確認でき、取り込むとそのまま反映される", async () => {
  const s = makeServer(data()), p = await open(s), n = await p.evaluate(() => state.pages.length);
  const car = (id, stock) => ({ id, stock, name: "Excel車" + id, store: "八幡店", gazooUrl: "https://gazoo.com/DealerU-Car/detail?Id=18101" + id + "&Sdlr=18101", priceTotal: 100, priceVehicle: 90, image: "", badges: ["修無"], specs: {}, autoUpdate: true, gazooFetch: "ok" });
  s.ctx.previewExcelImport = () => ({ ok: true, preview: { sourceFile: "1月.xlsx", pageName: "1月おすすめ車", cars: [car("9990011", "101"), car("9990012", "")], warnings: [] } });
  await p.setInputFiles("#fileExcel", { name: "1月.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await p.waitForSelector("#excelModal.show"); await shot(p, "excel");
  ok("どのページが入れ替わるかが書いてある", (await p.textContent("#excelReplaceTitle")).includes(newestPage(data()).name));
  await p.check('input[name="excelMode"][value="new"]'); await p.click("#excelApply");
  await p.waitForFunction(() => /反映しました/.test(document.getElementById("toast").textContent));
  const pub = s.published(); is("新しいページがサイトにも出る", [pub.pages.length, pub.pages.at(-1).name, pub.pages.at(-1).carUids.length], [n + 1, "1月おすすめ車", 2]);
  is("いま開いているページ", await p.evaluate(() => page().name), "1月おすすめ車");
  s.ctx.previewExcelImport = () => { throw new Error("特選車表を見つけられませんでした"); };
  await p.setInputFiles("#fileExcel", { name: "別.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("x") }); await p.waitForSelector("#uiDialog.show");
  ok("読めないときは理由が出る", (await p.textContent("#uiBody")).includes("見つけられません")); await p.click("#uiOk");
  return p;
});

test("ログアウトとログイン。パスワード違いは中に入れない", async () => {
  const p = await open(makeServer(data()));
  await p.click("#topMore summary"); await p.click("#btnLogout"); await p.waitForSelector("#blocker:not(.hide)");
  await p.fill("#editorKey", "wrong-password-000000"); await p.click("#loginBtn"); await p.waitForFunction(() => /違います/.test(document.getElementById("blockErr").textContent));
  await p.fill("#editorKey", KEY); await p.click("#loginBtn"); await p.waitForSelector("#blocker.hide", { state: "attached" });
  return p;
});

const only = process.argv[2];
let failed = 0;
const run = tests.filter(([n]) => !only || n.includes(only));
const results = new Array(run.length);
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < run.length) {
    const i = next++, [name, fn] = run[i];
    try {
      const p = await fn();
      if (p) { is("画面のエラー", p.errors, []); is("ブラウザの警告窓", p.nativeDialogs, 0); await p.close(); }
      results[i] = `OK  ${name}`;
    } catch (e) { failed++; results[i] = `NG  ${name}\n     ${e.message.split("\n").slice(0, 6).join("\n     ")}`; }
  }
}));
console.log(results.join("\n"));
console.log(failed ? `\n${failed}件 失敗` : "\nすべて通りました");
await browser.close();
web.close();
process.exit(failed ? 1 : 0);
