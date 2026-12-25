// 中古車トップ（preview/ucar-top/index.html）を、部品から組み立てる。
// 直すときは src/ucar-top/ の中のファイルを直して、これを実行する（index.html は直接さわらない）。
//   page.html … 文章と骨組み / style.css … 見た目 / app.js … 動き / three-scenes.js … 3D / shops.json … 店舗 / geo.json … 地図
// 在庫と最新情報は、読み込めないときの控えとして、その時点の data/ の中身を埋め込む（ふだんは自動更新のデータを読む）。
// 実行： node scripts/build-top.mjs
import { readFile, writeFile } from "node:fs/promises";

const SRC = "src/ucar-top/", OUT = "preview/ucar-top/index.html";
const read = (f) => readFile(f, "utf8");
const json = async (f) => JSON.stringify(JSON.parse(await read(f))).replace(/</g, "\\u003c");
const parts = {
  "style.css": await read(SRC + "style.css"),
  "@latest": await json("data/latest.json"),
  "shops.json": await json(SRC + "shops.json"),
  "@news": await json("data/news.json"),
  "geo.json": await json(SRC + "geo.json"),
  "three-scenes.js": await read(SRC + "three-scenes.js"),
  "app.js": await read(SRC + "app.js"),
};
let html = await read(SRC + "page.html");
for (const [k, v] of Object.entries(parts)) {
  if (html.split(`{{${k}}}`).length !== 2) throw new Error(`page.html に {{${k}}} が1つだけ必要です`);
  if (/<\/(script|style)/i.test(v)) throw new Error(`${k} の中に、途中で閉じてしまう文字があります`);
  html = html.replace(`{{${k}}}`, () => v);
}
await writeFile(OUT, html);
console.log(`組み立てました：${OUT}（${Math.round(Buffer.byteLength(html) / 1024)}KB）`);
