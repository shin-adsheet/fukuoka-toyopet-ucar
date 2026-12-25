/**
 * 福岡トヨペット 中古車カード管理 - GAS Webアプリ サーバー
 *
 * Script Properties（プロジェクト設定 → スクリプト プロパティ）
 *   GH_TOKEN       : Fine-grained PAT（Contents: Read and write）
 *                    「今すぐGazoo更新」も使う場合は Actions: Read and write も付与
 *   EDITOR_KEY     : 管理画面へ入るための十分に長い編集用キー（20文字以上を推奨）
 *   GH_OWNER       : 省略時 shin-adsheet
 *   GH_REPO        : 省略時 fukuoka-toyopet-ucar
 *   GH_BRANCH      : 省略時 main
 *
 * Webアプリは「次のユーザーとして実行：自分」でデプロイしてください。
 * ブラウザへGH_TOKENを返す処理はありません。すべての操作でEDITOR_KEYを照合します。
 */

const APP = Object.freeze({
  defaultOwner: 'shin-adsheet',
  defaultRepo: 'fukuoka-toyopet-ucar',
  defaultBranch: 'main',
  dataPath: 'data/cars.json',
  settingsPath: 'data/settings.json',
  workflowPath: 'update-gazoo.yml',
  draftMetaKey: 'UCAR_DRAFT_META',
  draftChunkPrefix: 'UCAR_DRAFT_',
  draftChunkSize: 7000,
  maxCars: 200,
  // 管理画面の店舗一覧・CMSの電話番号表と同じ並び。Excelの表記ゆれ検出にも使う。
  stores: ['福岡西店', '博多南店', '福岡インター店', '小倉東店', '八幡店', '飯塚店', '久留米インター店'],
});

/* ===== クリック数の記録 =====
 * CMSのカードが押されるたびにGASへ通知が届く。1件ずつGitHubへ書くと
 * コミットが増えすぎるため、いったんScript Propertiesへ日・ページ単位で
 * ためておき、公開のタイミングでまとめて data/clicks.json へ書き出す。
 * Googleの追加権限は使わない。
 */
const CLICK = Object.freeze({
  path: 'data/clicks.json',
  prefix: 'CLK_',
  sep: '__',
  maxKeysPerBucket: 800,
  // v=ページ表示（到達率・クリック率の分母） i=カードが見られた回数
  // d=Gazooへ遷移 p=電話で確認
  kinds: { v: 'ページ表示', i: 'カード表示', d: 'Gazoo遷移', p: '電話' },
  pvUid: '_pv',
});

function doPost(e) {
  // 公開ページからの計測なので編集用キーは求めない。失敗しても利用者へ影響を出さない。
  try { recordClick_(JSON.parse((e && e.postData && e.postData.contents) || '{}')); } catch (err) {}
  return ContentService.createTextOutput('ok').setMimeType(ContentService.MimeType.TEXT);
}

// 公開中のページIDと車IDの一覧。誰でも送れる口なので、実在するものだけ数える。
// 毎回GitHubを見に行かなくて済むよう、しばらく手元に持っておく。
// 手元の一覧に無いページ・車が来たら、10分に1回まで取り直す。以前は6時間そのままで、
// 公開した直後のページのアクセスが数えられていなかった。
function validTargets_(page, uid) {
  const cache = CacheService.getScriptCache();
  let kept = null;
  try { kept = JSON.parse(cache.get('UCAR_TARGETS') || 'null'); } catch (err) { /* 壊れていたら取り直す */ }
  if (kept) {
    const known = kept.pages[page] && (uid === CLICK.pvUid || kept.uids[uid]);
    if (known || Date.now() - (kept.at || 0) < 600000) return kept;
  }
  const out = { at: Date.now(), pages: {}, uids: {} };
  try {
    const data = readPublished_();
    (data.pages || []).forEach(function (p) { if (p && p.id) out.pages[p.id] = 1; });
    (data.cars || []).forEach(function (c) { if (c && c.uid) out.uids[c.uid] = 1; });
    cache.put('UCAR_TARGETS', JSON.stringify(out), 21600);
  } catch (err) { return kept || out; /* 読めないときは、前の一覧のまま続ける */ }
  return out;
}

function recordClick_(body) {
  const page = String(body && body.p || '').replace(/[^0-9A-Za-z_-]/g, '').slice(0, 40);
  const uid = String(body && body.u || '').replace(/[^0-9A-Za-z_-]/g, '').slice(0, 60);
  const kind = CLICK.kinds[body && body.k] ? body.k : '';
  if (!page || !uid || !kind) return;

  // 実在しないページ・車の水増しを弾く。GitHubへの問い合わせはロックの外で済ませる。
  const valid = validTargets_(page, uid);
  if (!valid.pages[page]) return;
  // ページ表示は車に紐づかないので、決め打ちのIDだけ許す
  if (kind === 'v') { if (uid !== CLICK.pvUid) return; }
  else if (!valid.uids[uid]) return;

  const day = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const key = CLICK.prefix + day + CLICK.sep + page;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const p = PropertiesService.getScriptProperties();
    let map = {};
    try { map = JSON.parse(p.getProperty(key) || '{}'); } catch (err) { map = {}; }
    const k = uid + '|' + kind;
    // 際限なく増えないよう、1日1ページあたりの種類数に上限を設ける
    if (map[k] == null && Object.keys(map).length >= CLICK.maxKeysPerBucket) return;
    map[k] = (map[k] || 0) + 1;
    p.setProperty(key, JSON.stringify(map));
  } finally {
    lock.releaseLock();
  }
}

// たまっている未書き出し分を { 日付: { ページ: { "uid|種類": 回数 } } } で返す
function pendingClicks_() {
  const all = PropertiesService.getScriptProperties().getProperties();
  const out = {};
  Object.keys(all).forEach(function (key) {
    if (key.indexOf(CLICK.prefix) !== 0) return;
    const rest = key.slice(CLICK.prefix.length);
    const at = rest.indexOf(CLICK.sep);
    if (at < 0) return;
    const day = rest.slice(0, at), page = rest.slice(at + CLICK.sep.length);
    let map = {};
    try { map = JSON.parse(all[key] || '{}'); } catch (err) { return; }
    out[day] = out[day] || {};
    out[day][page] = map;
  });
  return out;
}

// 保存済みの記録を読む。まだファイルが無いときだけ空を返し、読めなかったときは止める。
// 空として扱うと、次の書き出しで過去の記録をまるごと消してしまう。
function readClicks_() {
  const cfg = getConfig_();
  const res = githubFetch_('/contents/' + CLICK.path + '?ref=' + encodeURIComponent(cfg.branch), 'get');
  if (res.getResponseCode() === 404) return { version: 1, days: {} };
  if (res.getResponseCode() !== 200) throw githubError_(res, 'アクセスの記録を読めませんでした');
  const j = JSON.parse(res.getContentText());
  const json = Utilities.newBlob(Utilities.base64Decode(String(j.content || '').replace(/\s/g, ''))).getDataAsString('UTF-8');
  const data = JSON.parse(json);
  data.days = data.days && typeof data.days === 'object' ? data.days : {};
  return data;
}

function mergeClicks_(store, pending) {
  Object.keys(pending).forEach(function (day) {
    store.days[day] = store.days[day] || {};
    Object.keys(pending[day]).forEach(function (page) {
      store.days[day][page] = store.days[day][page] || {};
      const src = pending[day][page];
      Object.keys(src).forEach(function (k) {
        store.days[day][page][k] = (store.days[day][page][k] || 0) + src[k];
      });
    });
  });
  return store;
}

// たまった分をGitHubへ書き出して、書けたら手元を空にする
function flushClicks_() {
  const pending = pendingClicks_();
  const days = Object.keys(pending);
  if (!days.length) return false;
  const store = mergeClicks_(readClicks_(), pending);
  store.version = 1;
  store.updatedAt = new Date().toISOString();
  putJsonToGitHub_(CLICK.path, store, 'クリック数を記録');
  const p = PropertiesService.getScriptProperties();
  days.forEach(function (day) {
    Object.keys(pending[day]).forEach(function (page) {
      p.deleteProperty(CLICK.prefix + day + CLICK.sep + page);
    });
  });
  return true;
}

// 分析画面用。GitHubに保存済みの分と、まだ書き出していない分を合わせて返す
function getClickStats(auth) {
  requireEditor_(auth);
  const store = mergeClicks_(readClicks_(), pendingClicks_());
  return { ok: true, days: store.days || {}, updatedAt: store.updatedAt || null };
}

/* ===== 全体の設定（Gazoo自動更新の時刻など） ===== */
function readSettings_() {
  try {
    const cfg = getConfig_();
    const res = githubFetch_('/contents/' + APP.settingsPath + '?ref=' + encodeURIComponent(cfg.branch), 'get');
    if (res.getResponseCode() !== 200) return { version: 1, updateHours: [6, 20] };
    const j = JSON.parse(res.getContentText());
    const json = Utilities.newBlob(Utilities.base64Decode(String(j.content || '').replace(/\s/g, ''))).getDataAsString('UTF-8');
    const data = JSON.parse(json);
    return { version: 1, updateHours: normalizeHours_(data.updateHours) };
  } catch (err) {
    return { version: 1, updateHours: [6, 20] };
  }
}

function normalizeHours_(list) {
  const seen = {}, out = [];
  (Array.isArray(list) ? list : []).forEach(function (h) {
    const n = Number(h);
    if (!isFinite(n) || n < 0 || n > 23 || n !== Math.floor(n) || seen[n]) return;
    seen[n] = true;
    out.push(n);
  });
  out.sort(function (a, b) { return a - b; });
  return out.length ? out : [6, 20];
}

function saveSettings(auth, settings) {
  requireEditor_(auth);
  const hours = normalizeHours_(settings && settings.updateHours);
  const data = {
    version: 1,
    updateHours: hours,
    note: 'updateHours は日本時間。Gazoo自動更新を動かす時刻を管理画面から変更できます。',
    updatedAt: new Date().toISOString(),
  };
  putJsonToGitHub_(APP.settingsPath, data, 'Gazoo自動更新の時刻を変更');
  return { ok: true, updateHours: hours };
}

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('中古車カード管理 | 福岡トヨペット')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// クリック通知の宛先。Script Propertiesの WEBAPP_URL が優先。
function webAppUrl_() {
  const fixed = PropertiesService.getScriptProperties().getProperty('WEBAPP_URL');
  if (fixed) return String(fixed).trim();
  try { return ScriptApp.getService().getUrl() || ''; } catch (err) { return ''; }
}

function getBootstrap(auth) {
  const editor = requireEditor_(auth);
  const cfg = getConfig_();
  let published = null;
  try { published = readPublished_(); } catch (err) { /* 初回GitHub投入前でも画面は開ける */ }
  let draft = readDraft_();
  if (!draft && published) {
    const first = normalizeModel_(published);
    draft = writeDraft_(first, editor, null, true, pagesHash_(first));
  }
  if (!draft) {
    draft = writeDraft_({ version: 2, cars: [], pages: [{ id: 'main', name: '中古車フェア', carUids: [] }] }, editor, null, true);
  }
  let syncState = 'same';
  if (published) {
    const sync = syncWithPublished_(draft, normalizeModel_(published));
    syncState = sync.state;
    if (JSON.stringify(sync.data) !== JSON.stringify(draft.data) || sync.baseHash !== draft.baseHash) {
      draft = writeDraft_(sync.data, editor, draft.revision, false, sync.baseHash);
    }
  }
  return {
    ok: true,
    editor: editor,
    owner: cfg.owner,
    repo: cfg.repo,
    branch: cfg.branch,
    logUrl: webAppUrl_(),
    settings: readSettings_(),
    revision: draft.revision,
    updatedAt: draft.updatedAt,
    updatedBy: draft.updatedBy,
    syncState: syncState,
    staffImages: listStaffImages_(),
    published: published ? publishedView_(published) : null,
    data: draft.data,
  };
}

// いまサイトに出ている内容。画面で「何が変わるか」を出すために渡す（記録用の項目は省く）
function publishedView_(published) {
  const skip = { gazooImageUrl: 1, lastGazooCheck: 1, gazooStatus: 1, syncPending: 1, syncPendingAt: 1, soldoutAt: 1, listedAt: 1 };
  const m = normalizeModel_(published);
  return {
    pages: m.pages,
    cars: m.cars.map(function (c) {
      const out = {};
      Object.keys(c).forEach(function (k) { if (!skip[k]) out[k] = c[k]; });
      return out;
    }),
  };
}

function saveDraft(auth, data, expectedRevision) {
  const editor = requireEditor_(auth);
  const model = normalizeModel_(data);
  validateModel_(model);
  return writeDraft_(model, editor, numberOrNull_(expectedRevision), false);
}

function publishCurrent(auth, expectedRevision) {
  const editor = requireEditor_(auth);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const draft = readDraftUnlocked_();
    if (!draft) throw new Error('下書きがありません。先に画面を再読み込みしてください。');
    assertRevision_(draft.revision, numberOrNull_(expectedRevision));

    let model = normalizeModel_(draft.data);
    // 読めなかったとき（GitHubの不調など）は止める。初回公開（ファイル無し）だけ素通り。
    const file = readPublishedFile_();
    const published = file ? normalizeModel_(file.data) : null;
    if (published) {
      // 下書きを作った後に、サイト側の掲載ページがほかの場所で変わっていたら、
      // 古い下書きのまま反映するとその入れ替えが消える（10/27に実際に起きた）。
      const sync = syncWithPublished_({ data: model, baseHash: draft.baseHash }, published);
      if (sync.state === 'conflict') {
        throw new Error('サイト側の掲載ページが、ほかの場所で更新されています（おすすめ車の入れ替えなど）。\nこのまま反映するとその変更が消えるため、反映を止めました。\n画面上部の「サイトの掲載ページを取り込む」を押してから、もう一度反映してください（クルマごとの編集内容は残ります）。');
      }
      // 下書きでページ構成を触っていなければ、サイト側の構成を取り込んだうえで反映する
      model = sync.data;
    }

    validateModel_(model);
    model.updatedAt = new Date().toISOString();
    putJsonToGitHub_(APP.dataPath, model, '管理画面から掲載内容を公開', file ? file.sha : null);
    // 新しいページや車のアクセスを、公開したときから数える
    try { CacheService.getScriptCache().remove('UCAR_TARGETS'); } catch (err) { /* 公開そのものは止めない */ }
    // たまったクリック数もこのタイミングでGitHubへ残す
    try { flushClicks_(); } catch (err) { /* 公開そのものは止めない */ }

    const saved = writeDraftUnlocked_(model, editor, draft.revision + 1, pagesHash_(model));
    return {
      ok: true,
      revision: saved.revision,
      updatedAt: saved.updatedAt,
      updatedBy: saved.updatedBy,
      data: saved.data,
    };
  } finally {
    lock.releaseLock();
  }
}

// 「サイトの掲載ページを取り込む」：ページ構成だけ公開側にそろえ、クルマごとの編集は残す
function adoptPublishedPages(auth) {
  const editor = requireEditor_(auth);
  const draft = readDraft_();
  const published = normalizeModel_(readPublished_());
  const withPublished = function (r) { r.published = publishedView_(published); return r; };
  if (!draft) return withPublished(writeDraft_(published, editor, null, true, pagesHash_(published)));
  const adopted = syncWithPublished_({ data: draft.data, baseHash: pagesHash_(draft.data) }, published);
  validateModel_(adopted.data);
  return withPublished(writeDraft_(adopted.data, editor, null, true, adopted.baseHash));
}

function pullPublished(auth) {
  const editor = requireEditor_(auth);
  const model = normalizeModel_(readPublished_());
  validateModel_(model);
  return writeDraft_(model, editor, null, true, pagesHash_(model));
}

function uploadCarImage(auth, uid, dataUrl) {
  requireEditor_(auth);
  if (!uid || !/^car-[0-9A-Za-z_-]+$/.test(String(uid))) throw new Error('車両IDが不正です。');
  const m = String(dataUrl || '').match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) throw new Error('対応していない画像形式です。');
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 4 * 1024 * 1024) throw new Error('画像が大きすぎます（4MBまで）。');
  const ext = /png/i.test(m[1]) ? 'png' : (/webp/i.test(m[1]) ? 'webp' : 'jpg');
  const path = 'images/' + String(uid) + '.' + ext;
  putBase64ToGitHub_(path, m[2], '車両写真を更新: ' + uid);
  return { ok: true, path: path };
}

// 吹き出しに入れるスタッフの似顔絵。透過PNGをそのまま残せるよう png/jpg/webp を受け付ける。
function uploadStaffImage(auth, dataUrl) {
  requireEditor_(auth);
  const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) throw new Error('対応していない画像形式です（PNG・JPEG・WebP）。');
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 1024 * 1024) throw new Error('画像が大きすぎます（1MBまで）。');
  const ext = /png/i.test(m[1]) ? 'png' : (/webp/i.test(m[1]) ? 'webp' : 'jpg');
  const name = 'staff-' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMddHHmmss') + '-' + Math.floor(Math.random() * 1e4);
  const path = 'images/staff/' + name + '.' + ext;
  putBase64ToGitHub_(path, m[2], '似顔絵を追加: ' + name);
  return { ok: true, path: path };
}

// 登録した似顔絵を GitHub から消す（images/staff/ の中だけ）
function deleteStaffImage(auth, path) {
  requireEditor_(auth);
  const p = String(path || '');
  if (!/^images\/staff\/[A-Za-z0-9_-]+\.(png|jpg|webp)$/i.test(p)) throw new Error('削除できない画像です。');
  // まず一覧から外す（GitHub から消せなくても、管理画面には二度と出さない）
  const props = PropertiesService.getScriptProperties();
  const hidden = hiddenStaffImages_();
  if (hidden.indexOf(p) < 0) { hidden.push(p); props.setProperty('UCAR_HIDDEN_STAFF', JSON.stringify(hidden.slice(-200))); }
  // GitHub からも消す（失敗しても一覧からは外れているので、処理は成功として返す）
  let removed = false;
  try {
    const cfg = getConfig_();
    const getRes = githubFetch_('/contents/' + p + '?ref=' + encodeURIComponent(cfg.branch), 'get');
    if (getRes.getResponseCode() === 404) removed = true;
    else if (getRes.getResponseCode() === 200) {
      const sha = JSON.parse(getRes.getContentText()).sha;
      const res = githubFetch_('/contents/' + p, 'delete', { message: '似顔絵を削除: ' + p.split('/').pop(), sha: sha, branch: cfg.branch });
      removed = res.getResponseCode() === 200 || res.getResponseCode() === 404;
    }
  } catch (err) {}
  return { ok: true, path: p, removed: removed };
}

function hiddenStaffImages_() {
  try { const v = JSON.parse(PropertiesService.getScriptProperties().getProperty('UCAR_HIDDEN_STAFF') || '[]'); return Array.isArray(v) ? v : []; }
  catch (err) { return []; }
}

// 登録済みの似顔絵の一覧（どのクルマでも使っていなくても選べるように）
function listStaffImages_() {
  try {
    const hidden = hiddenStaffImages_();
    const cfg = getConfig_();
    const res = githubFetch_('/contents/images/staff?ref=' + encodeURIComponent(cfg.branch), 'get');
    if (res.getResponseCode() !== 200) return [];
    return JSON.parse(res.getContentText())
      .filter(function (f) { return f && f.type === 'file' && /\.(png|jpg|webp)$/i.test(f.name); })
      .map(function (f) { return 'images/staff/' + f.name; })
      .filter(function (path) { return hidden.indexOf(path) < 0; });
  } catch (err) {
    return [];
  }
}

// インスタ画像用：写真をサーバー経由で読み込み、data URL で返す（Gazoo の写真はブラウザから直接は描けないため）
function fetchImageData(auth, url) {
  requireEditor_(auth);
  const u = String(url || '');
  if (!/^https:\/\/(?:[a-z0-9-]+\.)?gazoo\.com\/|^https:\/\/raw\.githubusercontent\.com\/shin-adsheet\//i.test(u)) throw new Error('読み込めない画像のURLです。');
  const res = UrlFetchApp.fetch(u, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 fukuoka-toyopet-ucar-gas/1.2' } });
  if (res.getResponseCode() !== 200) throw new Error('写真を読み込めませんでした（' + res.getResponseCode() + '）。');
  const blob = res.getBlob();
  const bytes = blob.getBytes();
  if (bytes.length > 6 * 1024 * 1024) throw new Error('写真が大きすぎます。');
  const type = /png/i.test(blob.getContentType() || '') ? 'image/png' : 'image/jpeg';
  return { ok: true, dataUrl: 'data:' + type + ';base64,' + Utilities.base64Encode(bytes) };
}

function runGazooNow(auth) {
  requireEditor_(auth);
  const cfg = getConfig_();
  const path = '/actions/workflows/' + encodeURIComponent(APP.workflowPath) + '/dispatches';
  const res = githubFetch_(path, 'post', { ref: cfg.branch });
  const code = res.getResponseCode();
  if (code !== 200 && code !== 204) {
    if (code === 403) throw new Error('GitHub Tokenに Actions: Read and write 権限が必要です。');
    throw githubError_(res, 'Gazoo更新を開始できませんでした');
  }
  return { ok: true, message: 'Gazoo自動更新を開始しました。通常1〜2分ほどかかります。' };
}

function getPublishedStatus(auth) {
  requireEditor_(auth);
  const data = normalizeModel_(readPublished_());
  return { ok: true, updatedAt: data.updatedAt || null, cars: data.cars.length, pages: data.pages.length };
}

/**
 * 自動モードでGazoo URLを入力した直後の初回取り込み。
 * 定期更新は従来どおりGitHub Actionsが担当する。この処理は画面への即時反映専用。
 */
function importGazooCar(auth, gazooUrl) {
  requireEditor_(auth);
  const url = String(gazooUrl || '').trim();
  if (!/^https:\/\/(?:www\.)?gazoo\.com\/(?:DealerU-Car|U-Car)\/detail(?:[/?]|$)/i.test(url)) {
    throw new Error('Gazooの車両詳細URLを入力してください。');
  }

  const res = UrlFetchApp.fetch(url, {
    method: 'get',
    followRedirects: true,
    muteHttpExceptions: true,
    headers: { 'User-Agent': 'Mozilla/5.0 fukuoka-toyopet-ucar-gas/1.2' },
  });
  const code = res.getResponseCode();
  const html = res.getContentText('UTF-8');
  if (gazooLooksGone_(code, html)) {
    throw new Error('このクルマはGazooにまだ掲載されていないか、売約済みです。販売開始前のURLはこの画面になります。Excelから取り込んでおけば、掲載が始まった時点で自動更新へ切り替わります。');
  }
  if (code < 200 || code >= 300) throw new Error('Gazooを読み込めませんでした（HTTP ' + code + '）。');

  const car = parseGazooImport_(html, url);
  if (!car.name && car.priceTotal == null && !car.image) {
    throw new Error('Gazooから車両情報を読み取れませんでした。URLが車両詳細ページか確認してください。');
  }
  car.lastGazooCheck = new Date().toISOString();
  car.gazooStatus = 'ok';
  car.soldout = false;
  return { ok: true, car: car };
}

/**
 * 福岡トヨペットから支給される特選車Excelを読み取り、画面確認用データへ変換する。
 * Google Driveへ保存・変換しないため、Googleアカウント権限は不要。
 */
function previewExcelImport(auth, fileName, base64) {
  requireEditor_(auth);
  const name = String(fileName || '特選車データ.xlsx').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 120);
  if (!/\.xlsx$/i.test(name)) throw new Error('Excelファイル（.xlsx）を選んでください。');
  const encoded = String(base64 || '').replace(/^data:[^,]+,/, '').replace(/\s/g, '');
  if (!encoded) throw new Error('Excelファイルを読み込めませんでした。');
  if (encoded.length > 6 * 1024 * 1024) throw new Error('Excelファイルが大きすぎます（約4MBまで）。');

  let files;
  try {
    const bytes = Utilities.base64Decode(encoded);
    const blobs = Utilities.unzip(Utilities.newBlob(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name));
    files = {};
    blobs.forEach(function (blob) {
      const path = String(blob.getName() || '').replace(/\\/g, '/');
      if (path === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/i.test(path)) {
        files[path] = blob.getDataAsString('UTF-8');
      }
    });
  } catch (err) {
    throw new Error('Excelファイルを開けませんでした。壊れていない.xlsxファイルか確認してください。');
  }

  const shared = parseXlsxSharedStrings_(files['xl/sharedStrings.xml'] || '');
  const sheetPaths = Object.keys(files).filter(function (p) { return /^xl\/worksheets\/sheet\d+\.xml$/i.test(p); }).sort();
  for (let i = 0; i < sheetPaths.length; i++) {
    const parsed = parseSpecialCarsSheet_(files[sheetPaths[i]], shared, name);
    if (parsed && parsed.cars.length) {
      fillFromGazoo_(parsed.cars);
      return { ok: true, preview: parsed };
    }
  }
  throw new Error('「車両NO」「車名」「GAZOOリンク先」がある特選車表を見つけられませんでした。');
}

// Gazooが「まだ掲載されていない／売約済み」の画面かどうか（販売開始前もこの画面になる）
function gazooLooksGone_(code, html) {
  return code === 404 || code === 410 || /すでに売約済み|売約済みとなって|掲載を終了|ページが見つかりません|該当する車両がありません/.test(String(html || ''));
}

// ExcelのURLから、Gazooの車両情報をまとめて取りにいく。
// 最近のExcelは「URL・車台番号・車両NO・店舗・車名」程度しか入っていないため、
// 価格・年式・写真などはGazooから埋める。掲載中の車は自動更新、販売開始前は掲載待ちのまま。
// 相手に負荷をかけないよう、6件ずつ並行で取得する。
function fillFromGazoo_(cars) {
  const targets = cars.filter(function (c) { return /^https:\/\/(?:www\.)?gazoo\.com\/(?:DealerU-Car|U-Car)\/detail/i.test(String(c.gazooUrl || '')); });
  const now = new Date().toISOString();
  for (let i = 0; i < targets.length; i += 6) {
    const chunk = targets.slice(i, i + 6);
    let responses = [];
    try {
      responses = UrlFetchApp.fetchAll(chunk.map(function (c) {
        return { url: c.gazooUrl, method: 'get', followRedirects: true, muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0 fukuoka-toyopet-ucar-gas/1.2' } };
      }));
    } catch (err) {
      chunk.forEach(function (c) { c.gazooFetch = 'error'; });
      continue;
    }
    chunk.forEach(function (c, k) {
      const res = responses[k];
      const code = res.getResponseCode();
      const html = res.getContentText('UTF-8');
      if (gazooLooksGone_(code, html)) { c.gazooFetch = 'pending'; return; }
      if (code < 200 || code >= 300) { c.gazooFetch = 'error'; return; }
      const g = parseGazooImport_(html, c.gazooUrl);
      if (!g.name && g.priceTotal == null && !g.image) { c.gazooFetch = 'error'; return; }
      // 車両NO・車台番号はExcelの値を使う（車台番号はGazooに載っていない）
      if (g.name) c.name = g.name;
      if (g.store && APP.stores.indexOf(g.store) >= 0) c.store = g.store;
      if (g.priceTotal != null) c.priceTotal = g.priceTotal;
      if (g.priceVehicle != null) c.priceVehicle = g.priceVehicle;
      if (g.image) { c.image = g.image; c.gazooImageUrl = g.gazooImageUrl || g.image; }
      c.specs = c.specs || {};
      Object.keys(g.specs || {}).forEach(function (key) { if (g.specs[key]) c.specs[key] = g.specs[key]; });
      if (g.badges && g.badges.length) c.badges = g.badges.slice();
      if (g.cert) c.cert = g.cert;
      c.autoUpdate = true;
      delete c.gazooPending;
      c.lastGazooCheck = now;
      c.gazooStatus = 'ok';
      c.gazooFetch = 'ok';
    });
  }
  return cars;
}

function parseXlsxSharedStrings_(xml) {
  const out = [];
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const parts = [];
    String(m[1]).replace(/<t\b[^>]*>([\s\S]*?)<\/t>/gi, function (_, text) {
      parts.push(xmlDecode_(text)); return _;
    });
    out.push(parts.join(''));
  }
  return out;
}

function parseXlsxRows_(xml, shared) {
  const rows = [];
  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/gi;
  let rowMatch;
  while ((rowMatch = rowRe.exec(String(xml || '')))) {
    const rn = Number(((rowMatch[1].match(/\br="(\d+)"/i) || [])[1]) || rows.length + 1);
    const cells = {};
    const rowBody = rowMatch[2].replace(/<c\b[^>]*\/>/gi, '');
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/gi;
    let cellMatch;
    while ((cellMatch = cellRe.exec(rowBody))) {
      const attrs = cellMatch[1], body = cellMatch[2];
      const ref = (attrs.match(/\br="([A-Z]+)\d+"/i) || [])[1];
      if (!ref) continue;
      const type = (attrs.match(/\bt="([^"]+)"/i) || [])[1] || '';
      const raw = (body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i) || [])[1];
      let value = raw == null ? '' : xmlDecode_(raw);
      if (type === 's') value = shared[Number(value)] == null ? '' : shared[Number(value)];
      else if (type === 'inlineStr') {
        const parts = [];
        body.replace(/<t\b[^>]*>([\s\S]*?)<\/t>/gi, function (_, text) { parts.push(xmlDecode_(text)); return _; });
        value = parts.join('');
      }
      cells[String(ref).toUpperCase()] = value;
    }
    rows.push({ number: rn, cells: cells });
  }
  return rows;
}

function parseSpecialCarsSheet_(xml, shared, fileName) {
  const rows = parseXlsxRows_(xml, shared);
  let headerIndex = -1, columns = null;
  for (let i = 0; i < rows.length; i++) {
    const map = {};
    Object.keys(rows[i].cells).forEach(function (col) { map[normalizeExcelHeader_(rows[i].cells[col])] = col; });
    const normalized = Object.keys(map).join('|');
    if (/車両NO/.test(normalized) && /車名/.test(normalized) && /GAZOOリンク先/.test(normalized)) {
      headerIndex = i;
      columns = map;
      break;
    }
  }
  if (headerIndex < 0) return null;

  function colBy(test) {
    const keys = Object.keys(columns);
    for (let i = 0; i < keys.length; i++) if (test(keys[i])) return columns[keys[i]];
    return '';
  }
  const col = {
    category: colBy(function (h) { return h === 'アウトレット' || h.indexOf('認定中古車') >= 0; }),
    hv: colBy(function (h) { return h === 'HV'; }),
    vehicleNo: colBy(function (h) { return h === '車両NO'; }),
    store: colBy(function (h) { return h.indexOf('店舗名') === 0; }),
    stock: colBy(function (h) { return h.indexOf('車台番号下3桁') >= 0; }),
    name: colBy(function (h) { return h === '車名'; }),
    color: colBy(function (h) { return h.indexOf('色') === 0; }),
    year: colBy(function (h) { return h.indexOf('年式') === 0; }),
    mission: colBy(function (h) { return h === 'ミッション'; }),
    km: colBy(function (h) { return h.indexOf('走行万キロ') >= 0; }),
    shaken: colBy(function (h) { return h.indexOf('車検満了月') >= 0 || h.indexOf('車検整備付') >= 0; }),
    recycle: colBy(function (h) { return h.indexOf('リ済込') >= 0; }),
    repair: colBy(function (h) { return h.indexOf('修復歴') === 0; }),
    comment: colBy(function (h) { return h.indexOf('コメント') === 0; }),
    vehiclePrice: colBy(function (h) { return h.indexOf('車両価格千円') >= 0; }),
    total: colBy(function (h) { return h.indexOf('支払総額') === 0; }),
    gazooUrl: colBy(function (h) { return h.indexOf('GAZOOリンク先') >= 0; }),
  };

  // 掲載ページ名はD2セルに入る決まり。空のときだけ、見出しより上の行から拾う。
  let pageName = '';
  const d2Row = rows.filter(function (r) { return r.number === 2; })[0];
  if (d2Row) pageName = cleanExcelText_(d2Row.cells['D']);
  if (!pageName) {
    for (let i = 0; i < headerIndex; i++) {
      const values = Object.keys(rows[i].cells).map(function (k) { return cleanExcelText_(rows[i].cells[k]); }).filter(Boolean);
      const special = values.filter(function (v) { return /特選車|商談会|フェア/.test(v); })[0];
      if (special) { pageName = special; break; }
      if (!pageName && values.length) pageName = values[0];
    }
  }
  if (!pageName) pageName = String(fileName || '特選車').replace(/\.xlsx$/i, '');

  const cars = [], warnings = [], seen = {}, storeWarned = {};
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const c = rows[i].cells;
    const id = excelId_(c[col.vehicleNo]);
    const url = cleanExcelText_(c[col.gazooUrl]);
    const name = formatExcelCarName_(c[col.name]);
    if (!id && !url && !name) continue;
    // 前月分の数式が残った行（車両NOが0、車名が #N/A など）は、URLだけ残っていても空行として飛ばす。
    // 以前はこれが「0 / #N/A」という1台として取り込まれていた。
    if (/^0*$/.test(id) && (!name || /^#/.test(name))) continue;
    if (!id) { warnings.push((i + 1) + '行目：車両NOがないため除外'); continue; }
    if (seen[id]) { warnings.push((i + 1) + '行目：車両NO ' + id + ' が重複しているため後の行を除外'); continue; }
    seen[id] = true;

    const priceVehicle = excelPriceMan_(c[col.vehiclePrice]);
    const priceTotal = excelPriceMan_(c[col.total]);
    if (priceTotal != null && priceVehicle != null && priceTotal < priceVehicle) {
      warnings.push((i + 1) + '行目：支払総額が車両価格より小さいため価格を空欄にしました');
    }
    const badges = excelBadges_(c, col, name);
    const store = formatExcelStore_(c[col.store]);
    // 店舗名がずれると電話番号を引けず、編集画面の店舗選択にも出せない
    if (store && APP.stores.indexOf(store) < 0 && !storeWarned[store]) {
      storeWarned[store] = true;
      warnings.push('店舗名「' + store + '」は登録されている店舗と一致しません。取込後に店舗を選び直してください。');
    }
    cars.push({
      id: id,
      store: store,
      name: name,
      gazooUrl: url,
      stock: excelStock_(c[col.stock]),
      priceTotal: priceTotal != null && priceVehicle != null && priceTotal < priceVehicle ? null : priceTotal,
      priceVehicle: priceTotal != null && priceVehicle != null && priceTotal < priceVehicle ? null : priceVehicle,
      image: '',
      badges: badges,
      specs: {
        year: formatExcelYear_(c[col.year]),
        km: formatExcelKm_(c[col.km]),
        shaken: formatExcelShaken_(c[col.shaken]),
        fuel: formatExcelFuel_(c[col.hv], name),
        mission: cleanExcelText_(c[col.mission]).toUpperCase(),
        color: cleanExcelText_(c[col.color]),
      },
      comment: cleanExcelText_(c[col.comment]),
      soldout: false,
      // 販売開始前のGazooは「売約済み」画面になり取り込めない。
      // まずExcelの内容を手動管理で入れておき、掲載が始まったら自動更新へ切り替える。
      autoUpdate: false,
      autoImageUpdate: true,
      gazooPending: !!url,
      excelSource: String(fileName || ''),
    });
  }
  return { pageName: pageName, cars: cars, warnings: warnings, sourceFile: fileName };
}

function normalizeExcelHeader_(value) {
  return String(value == null ? '' : value).normalize('NFKC').replace(/[\s　\n\r・.／/_-]/g, '').toUpperCase();
}

function cleanExcelText_(value) {
  return String(value == null ? '' : value).normalize('NFKC').replace(/[\s　]+/g, ' ').trim();
}

function excelId_(value) {
  const s = cleanExcelText_(value).replace(/\.0$/, '').replace(/[^0-9]/g, '');
  return s ? s.slice(-7) : '';
}

function excelStock_(value) {
  const s = cleanExcelText_(value).replace(/\.0$/, '');
  if (!s) return '';
  return /^\d+$/.test(s) ? ('000' + s).slice(-3) : s.slice(0, 12);
}

function formatExcelStore_(value) {
  let s = cleanExcelText_(value).replace(/^トヨタ認定中古車\s*/, '').replace(/^福岡トヨペット\s*/, '');
  // Excelでは「久留米I」のように略される。表記がずれると電話番号を引けないため、
  // 管理画面の店舗一覧・CMSの電話番号表と同じ正式名へ揃える。
  s = s.replace(/[Ii](?:ンター)?(店)?$/, 'インター$1');
  if (s && !/店$/.test(s)) s += '店';
  return s;
}

function formatExcelCarName_(value) {
  // 「C-HRHEV」「アクアHEV」のようにくっついた表記を、車名とエンジン表記に分ける。
  // 「PHEV」を「P HEV」に割らないよう、直前がPのHEVだけは触らない。
  return cleanExcelText_(value)
    .replace(/([0-9A-Za-zァ-ヶ一-龠々ー])(PHEV|PHV|HEV)\b/g, function (whole, before, word) {
      if (word === 'HEV' && /[Pp]/.test(before)) return whole;
      return before + ' ' + word;
    })
    .replace(/\s+/g, ' ');
}

function formatExcelYear_(value) {
  const s = cleanExcelText_(value).toUpperCase();
  let m = s.match(/^R(\d{1,2})$/); if (m) return String(2018 + Number(m[1])) + '年式';
  m = s.match(/^H(\d{1,2})$/); if (m) return String(1988 + Number(m[1])) + '年式';
  m = s.match(/(19\d{2}|20\d{2})/); if (m) return m[1] + '年式';
  return s;
}

function formatExcelKm_(value) {
  const s = cleanExcelText_(value).replace(/,/g, '');
  if (!s) return '';
  const n = Number(s);
  if (!isFinite(n)) return s;
  return String(Math.round(n * 10) / 10).replace(/\.0$/, '') + '万km';
}

function formatExcelShaken_(value) {
  const s = cleanExcelText_(value);
  if (!s) return '';
  if (/車検整備付/.test(s)) return '車検整備付';
  const serial = Number(s);
  if (isFinite(serial) && serial > 20000 && serial < 90000) {
    const d = new Date(Math.round((serial - 25569) * 86400000));
    return '車検 ' + d.getUTCFullYear() + '年' + (d.getUTCMonth() + 1) + '月';
  }
  return /^車検/.test(s) ? s : '車検 ' + s;
}

function formatExcelFuel_(hv, name) {
  const text = (cleanExcelText_(hv) + ' ' + cleanExcelText_(name)).toUpperCase();
  if (/PHEV|PHV/.test(text)) return 'PHEV';
  if (/HEV|HYBRID|ハイブリッド/.test(text)) return 'ハイブリッド';
  return 'ガソリン';
}

function excelPriceMan_(value) {
  // 空欄は「未入力」。0扱いにすると支払総額が車両価格を下回った判定になり、価格が消える。
  const s = cleanExcelText_(value).replace(/,/g, '');
  if (!s) return null;
  const n = Number(s);
  if (!isFinite(n)) return null;
  return Math.round(n) / 10;
}

function excelBadges_(cells, col, name) {
  const out = [];
  if (/無|なし/.test(cleanExcelText_(cells[col.repair]))) out.push('修無');
  if (/○|済/.test(cleanExcelText_(cells[col.recycle]))) out.push('リ済込');
  if (/車検整備付/.test(cleanExcelText_(cells[col.shaken]))) out.push('車検整備付');
  if (/認定中古車/.test(cleanExcelText_(cells[col.category]))) out.push('ロングラン保証', 'あんしん診断');
  if (/HEV|ハイブリッド|PHEV|PHV/i.test(cleanExcelText_(cells[col.hv]) + ' ' + String(name || ''))) out.push('ハイブリッド保証');
  return out.filter(function (v, i, a) { return a.indexOf(v) === i; });
}

function xmlDecode_(value) {
  return String(value == null ? '' : value)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); });
}

function parseGazooImport_(html, url) {
  const text = compactGazooText_(html);
  const prices = gazooPrices_(html);
  let name = gazooAttr_(html, 'data-productname');
  if (!name) name = gazooFirst_(html, [/<(?:h1|span)[^>]*class=["'][^"']*\bcar_name\b[^"']*["'][^>]*>([\s\S]{0,120}?)<\/(?:h1|span)>/i]);
  name = decodeGazoo_(String(name || '').replace(/<[^>]*>/g, ' ')).replace(/^トヨタ[\s　]*/, '');

  let store = gazooAttr_(html, 'data-shopnm') || gazooAttr_(html, 'data-dealershopnm');
  // 今のGazooは隠し項目 id="shopNm" に「福岡トヨペットトヨタ認定中古車 ○○店」が入る（自動更新側と同じ読み方）
  if (!store) store = gazooFirst_(html, [/id=["']shopNm["']\s+value=["']([^"']*)["']/i]);
  if (!store) store = gazooFirst_(text, [/福岡トヨペット\s*トヨタ認定中古車\s*([^ ]{2,30}店)/]);
  store = decodeGazoo_(store).replace(/^福岡トヨペット\s*/, '').replace(/^トヨタ認定中古車\s*/, '').trim();

  let fullId = gazooAttr_(html, 'data-productid');
  if (!fullId) fullId = gazooFirst_(url, [/[?&]Id=(\d{10,14})/i, /\/detail\/(\d{10,14})(?:\/|$)/i]);
  if (!fullId) fullId = gazooFirst_(html, [/\/U-Car\/carImg\/\d+\/(\d{6,12})\//i]);
  const id = fullId ? String(fullId).slice(-7) : '';

  return {
    name: name || '',
    store: store || '',
    id: id,
    priceTotal: prices.priceTotal,
    priceVehicle: prices.priceVehicle,
    image: gazooMainImage_(html) || '',
    gazooImageUrl: gazooMainImage_(html) || '',
    specs: gazooSpecs_(text),
    badges: gazooBadgesWithAnshin_(gazooBadges_(text), html),
    cert: gazooCert_(html),
  };
}

// トヨタ認定中古車か、認定中古車ライトか、どちらでもないか。
// 車名の見出しに付く小さなアイコンで見分ける。
//   認定中古車     : icon_car.jpg       alt="トヨタ認定中古車アイコン"
//   認定中古車ライト: icon_car_light.jpg alt="トヨタ認定中古車ライトアイコン"
// 「ライト」は装備表の「先進ライト」にも必ず出てくるので、本文全体では判定しない。
// 「あんしん診断」は本文に文字が無く、サポカーS(あんしん診断)の画像の
// alt属性とファイル名にしか出てこないため、HTMLのまま見て補う。
function gazooBadgesWithAnshin_(badges, html) {
  const out = (badges || []).slice();
  if (/icon_supportcar_s_relief|alt=["'][^"']*あんしん診断/.test(String(html || '')) && out.indexOf('あんしん診断') < 0) {
    out.push('あんしん診断');
  }
  return out;
}

function gazooCert_(html) {
  const src = String(html || '');
  const head = (src.match(/<h2[^>]*class=["'][^"']*\bpb-0\b[^"']*["'][\s\S]{0,400}?<\/h2>/i) || [''])[0];
  const area = head || src;
  if (/icon_car_light\.jpg|トヨタ認定中古車ライトアイコン/.test(area)) return 'light';
  if (/icon_car\.jpg|トヨタ認定中古車アイコン/.test(area)) return 'standard';
  return '';
}

function gazooPrices_(html) {
  function fromBlock(className) {
    const re = new RegExp('<div[^>]*class=["\'][^"\']*\\b' + className + '\\b[^"\']*["\'][^>]*>([\\s\\S]{0,600}?)<\\/div>', 'i');
    const block = (html.match(re) || [])[1];
    if (!block) return null;
    const plain = compactGazooText_(block).replace(/(\d)\s+(?=[.\d])/g, '$1');
    const raw = (plain.match(/([\d,]+(?:\.\d+)?)\s*万円/) || [])[1];
    if (!raw) return null;
    const n = Number(raw.replace(/,/g, ''));
    return isNaN(n) ? null : n;
  }
  // 価格ブロックが見つからないページ向けに、ラベル近接でも探す（Node側 pickPrices と同じ）
  function nearLabel(label) {
    const text = compactGazooText_(html);
    const m = text.match(new RegExp(label + '[\\s\\S]{0,300}?([\\d,]+(?:\\.\\d+)?)\\s*万円'));
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ''));
    return isNaN(n) ? null : n;
  }
  let total = fromBlock('sum-price');
  if (total == null) total = nearLabel('支払総額');
  let vehicle = fromBlock('base-price');
  if (vehicle == null) vehicle = nearLabel('車両価格');
  if (total != null && vehicle != null && total < vehicle) return { priceTotal: null, priceVehicle: null };
  return { priceTotal: total, priceVehicle: vehicle };
}

function gazooMainImage_(html) {
  const patterns = [
    /(?:https?:\/\/gazoo\.com)?\/U-Car\/carImg\/[^"'<>\s?]+?_L\.jpe?g(?:\?[^"'<>\s]*)?/i,
    /(?:https?:\/\/gazoo\.com)?\/U-Car\/carImg\/[^"'<>\s?]+?_M\.jpe?g(?:\?[^"'<>\s]*)?/i,
    /(?:https?:\/\/gazoo\.com)?\/U-Car\/carImg\/[^"'<>\s?]+?_S\.jpe?g(?:\?[^"'<>\s]*)?/i,
  ];
  for (let i = 0; i < patterns.length; i++) {
    const m = html.match(patterns[i]);
    if (!m) continue;
    const found = m[0].replace(/\\\//g, '/').replace(/&amp;/g, '&');
    return /^https?:/i.test(found) ? found : 'https://gazoo.com' + found;
  }
  return null;
}

function compactGazooText_(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .normalize('NFKC')
    .trim();
}

function decodeGazoo_(value) {
  return String(value || '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();
}

function gazooAttr_(html, name) {
  const m = String(html || '').match(new RegExp(name + '=["\']([^"\']*)["\']', 'i'));
  return m ? decodeGazoo_(m[1]) : '';
}

function gazooFirst_(text, patterns) {
  for (let i = 0; i < patterns.length; i++) {
    const m = String(text || '').match(patterns[i]);
    if (m && m[1]) return m[1].trim();
  }
  return '';
}

function gazooKm_(raw) {
  const n = Number(String(raw || '').replace(/,/g, ''));
  if (!isFinite(n)) return '';
  if (n < 10000) return String(n) + 'km';
  const man = Math.round((n / 10000) * 10) / 10;
  return String(man).replace(/\.0$/, '') + '万km';
}

function gazooSpecs_(text) {
  const year = gazooFirst_(text, [/年式\s*[:：]?\s*(\d{4})年(?:\([^)]*\))?/, /初度登録(?:年月)?\s*[:：]?\s*(\d{4})年/]);
  const km = gazooFirst_(text, [/走行距離\s*[:：]?\s*([\d,]+)\s*km/i, /走行\s*[:：]?\s*([\d,]+)\s*km/i]);
  const shaken = gazooFirst_(text, [/車検(?:有効期限)?\s*[:：]?\s*(\d{4}年\s*\d{1,2}月)/, /車検\s*[:：]?\s*(車検整備付)/]);
  const fuel = gazooFirst_(text, [/エンジン(?:タイプ|種別)?\s*[:：]?\s*(ハイブリッド|ガソリン|ディーゼル|電気|EV|PHEV|PHV)/i, /燃料(?:種類)?\s*[:：]?\s*(ハイブリッド|ガソリン|ディーゼル|電気|EV|PHEV|PHV)/i]);
  const mission = gazooFirst_(text, [/ミッション\s*[:：]?\s*(CVT|AT|MT|[0-9]+AT|[0-9]+MT)/i, /トランスミッション\s*[:：]?\s*(CVT|AT|MT|[0-9]+AT|[0-9]+MT)/i]);
  const color = gazooFirst_(text, [/(?:ボディ)?カラー\s*[:：]?\s*([^ ]{2,40})/, /色\s*[:：]?\s*([^ ]{2,40})/]);
  return {
    year: year ? year + '年式' : '',
    km: km ? gazooKm_(km) : '',
    shaken: shaken ? (shaken === '車検整備付' ? shaken : '車検 ' + shaken.replace(/\s+/g, '')) : '',
    fuel: fuel ? fuel.toUpperCase() : '',
    mission: mission ? mission.toUpperCase() : '',
    color: color || '',
  };
}

function gazooBadges_(text) {
  const out = [];
  if (/修復歴\s*[:：]?\s*なし/.test(text)) out.push('修無');
  if (/定期点検整備付|法定整備\s*[:：]?\s*付/.test(text)) out.push('整付');
  if (/リサイクル[\s\S]{0,80}(?:預託済|料金預託済)/.test(text)) out.push('リ済込');
  if (/車検整備付/.test(text)) out.push('車検整備付');
  if (/ロングラン保証/.test(text)) out.push('ロングラン保証');
  if (/ハイブリッド保証/.test(text)) out.push('ハイブリッド保証');
  if (/あんしん診断/.test(text)) out.push('あんしん診断');
  return out;
}

function getConfig_() {
  const p = PropertiesService.getScriptProperties();
  const token = p.getProperty('GH_TOKEN');
  if (!token) throw new Error('初期設定が未完了です。Script Properties に GH_TOKEN を登録してください。');
  return {
    owner: p.getProperty('GH_OWNER') || APP.defaultOwner,
    repo: p.getProperty('GH_REPO') || APP.defaultRepo,
    branch: p.getProperty('GH_BRANCH') || APP.defaultBranch,
    token: token,
  };
}

function requireEditor_(auth) {
  const p = PropertiesService.getScriptProperties();
  const expected = String(p.getProperty('EDITOR_KEY') || '');
  if (expected.length < 16) throw new Error('初期設定が未完了です。Script Properties に16文字以上の EDITOR_KEY を登録してください。');
  const received = String(auth && auth.key || '');
  if (!secureEqual_(expected, received)) throw new Error('ACCESS_DENIED: 編集用キーが違います。');
  const name = String(auth && auth.name || '担当者').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40);
  return name || '担当者';
}

function secureEqual_(a, b) {
  const x = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(a), Utilities.Charset.UTF_8);
  const y = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(b), Utilities.Charset.UTF_8);
  let diff = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function readPublished_() {
  const file = readPublishedFile_();
  if (!file) throw new Error('公開データを読み込めませんでした（HTTP 404：まだ公開されていません）');
  return file.data;
}

// 公開データと、そのときのファイルの版（sha）。まだ一度も公開していなければ null。
// 一時的なGitHubの不調（5xx・制限）は null にせず例外にする。null と区別しないと、
// 反映時の安全確認を飛ばして古い下書きで上書きしてしまうため。
function readPublishedFile_() {
  const cfg = getConfig_();
  const path = '/contents/' + APP.dataPath + '?ref=' + encodeURIComponent(cfg.branch);
  const res = githubFetch_(path, 'get');
  if (res.getResponseCode() === 404) return null;
  if (res.getResponseCode() !== 200) throw githubError_(res, '公開データを読み込めませんでした');
  const j = JSON.parse(res.getContentText());
  const json = Utilities.newBlob(Utilities.base64Decode(String(j.content || '').replace(/\s/g, ''))).getDataAsString('UTF-8');
  return { data: JSON.parse(json), sha: j.sha };
}

// expectedSha：読んだ時点の版。指定すると、その後にほかで更新されていた場合は
// 上書きせずにエラーにする（読んでから書くまでの間に自動更新が入っても消さない）。
function putJsonToGitHub_(path, obj, message, expectedSha) {
  const json = JSON.stringify(obj, null, 2);
  const b64 = Utilities.base64Encode(json, Utilities.Charset.UTF_8);
  return putBase64ToGitHub_(path, b64, message, expectedSha);
}

function putBase64ToGitHub_(path, base64, message, expectedSha) {
  const cfg = getConfig_();
  let sha = expectedSha || null;
  if (!sha) {
    const getRes = githubFetch_('/contents/' + path + '?ref=' + encodeURIComponent(cfg.branch), 'get');
    if (getRes.getResponseCode() === 200) sha = JSON.parse(getRes.getContentText()).sha;
    else if (getRes.getResponseCode() !== 404) throw githubError_(getRes, 'GitHubのファイル確認に失敗しました');
  }
  const payload = { message: message, content: base64, branch: cfg.branch };
  if (sha) payload.sha = sha;
  const putRes = githubFetch_('/contents/' + path, 'put', payload);
  if (expectedSha && (putRes.getResponseCode() === 409 || putRes.getResponseCode() === 422)) {
    throw new Error('反映の直前に、自動更新などでサイトのデータが更新されました。もう一度「変更をサイトへ反映」を押してください。');
  }
  if (putRes.getResponseCode() !== 200 && putRes.getResponseCode() !== 201) throw githubError_(putRes, 'GitHubへの保存に失敗しました');
  return JSON.parse(putRes.getContentText());
}

function githubFetch_(path, method, payload) {
  const cfg = getConfig_();
  const url = 'https://api.github.com/repos/' + encodeURIComponent(cfg.owner) + '/' + encodeURIComponent(cfg.repo) + path;
  const opt = {
    method: method || 'get',
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Bearer ' + cfg.token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2026-03-10',
      'User-Agent': 'fukuoka-toyopet-ucar-gas',
    },
  };
  if (payload != null) {
    opt.contentType = 'application/json';
    opt.payload = JSON.stringify(payload);
  }
  return UrlFetchApp.fetch(url, opt);
}

function githubError_(res, prefix) {
  let message = '';
  try { message = JSON.parse(res.getContentText()).message || ''; } catch (err) { message = res.getContentText(); }
  return new Error(prefix + '（HTTP ' + res.getResponseCode() + (message ? '：' + message : '') + '）');
}

function readDraft_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return readDraftUnlocked_(); }
  finally { lock.releaseLock(); }
}

function readDraftUnlocked_() {
  const p = PropertiesService.getScriptProperties();
  const metaRaw = p.getProperty(APP.draftMetaKey);
  if (!metaRaw) return null;
  const meta = JSON.parse(metaRaw);
  const parts = [];
  for (let i = 0; i < Number(meta.chunks || 0); i++) {
    const chunk = p.getProperty(APP.draftChunkPrefix + pad3_(i));
    if (chunk == null) return null;
    parts.push(chunk);
  }
  const bytes = Utilities.base64DecodeWebSafe(parts.join(''));
  const data = JSON.parse(Utilities.newBlob(bytes).getDataAsString('UTF-8'));
  return {
    data: normalizeModel_(data),
    revision: Number(meta.revision || 0),
    updatedAt: meta.updatedAt || null,
    updatedBy: meta.updatedBy || '',
    baseHash: meta.baseHash || '',
  };
}

function writeDraft_(data, email, expectedRevision, force, baseHash) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const old = readDraftUnlocked_();
    if (!force && old) assertRevision_(old.revision, expectedRevision);
    const next = old ? old.revision + 1 : 1;
    return writeDraftUnlocked_(data, email, next, baseHash);
  } finally {
    lock.releaseLock();
  }
}

// baseHash：この下書きの元になった公開内容のページ構成。省略すると今の値を引き継ぐ。
function writeDraftUnlocked_(data, email, revision, baseHash) {
  const p = PropertiesService.getScriptProperties();
  const json = JSON.stringify(normalizeModel_(data));
  const encoded = Utilities.base64EncodeWebSafe(json, Utilities.Charset.UTF_8);
  const chunks = [];
  for (let i = 0; i < encoded.length; i += APP.draftChunkSize) chunks.push(encoded.slice(i, i + APP.draftChunkSize));

  const oldMetaRaw = p.getProperty(APP.draftMetaKey);
  let oldChunks = 0, oldBase = '';
  if (oldMetaRaw) { try { const om = JSON.parse(oldMetaRaw); oldChunks = Number(om.chunks || 0); oldBase = om.baseHash || ''; } catch (err) {} }
  const base = baseHash == null ? oldBase : baseHash;
  const props = {};
  chunks.forEach(function (chunk, i) { props[APP.draftChunkPrefix + pad3_(i)] = chunk; });
  const now = new Date().toISOString();
  props[APP.draftMetaKey] = JSON.stringify({ revision: revision, chunks: chunks.length, updatedAt: now, updatedBy: email, baseHash: base });
  p.setProperties(props, false);
  for (let i = chunks.length; i < oldChunks; i++) p.deleteProperty(APP.draftChunkPrefix + pad3_(i));
  return { ok: true, data: normalizeModel_(data), revision: revision, updatedAt: now, updatedBy: email, baseHash: base };
}

function assertRevision_(current, expected) {
  if (expected == null) return;
  if (Number(current) !== Number(expected)) {
    throw new Error('CONFLICT: 別の担当者が先に更新しました。最新データを読み込み直してください。');
  }
}

function mergeAutomatedFields_(draft, published) {
  const out = JSON.parse(JSON.stringify(normalizeModel_(draft)));
  const byUid = {};
  published.cars.forEach(function (c) { if (c.uid) byUid[c.uid] = c; });
  const fields = ['name', 'store', 'id', 'priceTotal', 'priceVehicle', 'image', 'gazooImageUrl', 'soldout', 'soldoutAt', 'lastGazooCheck', 'gazooStatus', 'specs', 'badges', 'cert'];
  // 掲載開始日は分析に使う。先に記録された方を正とし、上書きしない。
  out.cars.forEach(function (c) {
    // URL直入力やExcel取込の直後は、画面で取得した新しい値を優先する。
    // Actionsの確認時刻が取込時刻を越えたら、通常の自動同期へ戻す。
    // 掲載待ちの車は手動管理だが、掲載開始をActionsが検知するので同期対象に含める。
    const waitingForListing = c.autoUpdate === false && c.gazooPending === true;
    if ((c.autoUpdate === false && !waitingForListing) || !c.uid || !byUid[c.uid]) return;
    const src = byUid[c.uid];
    const pendingAt = Date.parse(String(c.syncPendingAt || ''));
    const checkedAt = Date.parse(String(src.lastGazooCheck || ''));
    if (c.syncPending === true && !isFinite(pendingAt)) return;
    if (isFinite(pendingAt) && (!isFinite(checkedAt) || checkedAt <= pendingAt)) return;
    delete c.syncPending;
    delete c.syncPendingAt;
    // 掲載が始まってActions側が自動更新へ切り替えていたら、この画面にも反映する
    if (waitingForListing && src.autoUpdate === true) {
      c.autoUpdate = true;
      delete c.gazooPending;
    }
    fields.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(src, k)) c[k] = src[k]; });
    if (!c.listedAt && src.listedAt) c.listedAt = src.listedAt;
  });
  // 外した車の記録は、下書きと公開側のどちらかにあれば残す
  const gone = normalizeGone_((published.gone || []).concat(out.gone || []), out.pages);
  if (gone.length) out.gone = gone; else delete out.gone;
  return out;
}

// ページから外した車の記録（分析の集計だけに使い、サイトには出ない）。
// ページに載っている車は除き、新しいものから300台までを残す。
function normalizeGone_(list, pages) {
  const on = {}, by = {};
  (pages || []).forEach(function (p) { (p.carUids || []).forEach(function (u) { on[u] = true; }); });
  (Array.isArray(list) ? list : []).forEach(function (g) {
    const uid = String(g && g.uid || '').replace(/[^0-9A-Za-z_-]/g, '').slice(0, 60);
    if (!uid || on[uid]) return;
    const text = function (k, n) { return String(g[k] == null ? '' : g[k]).slice(0, n); };
    by[uid] = {
      uid: uid, id: text('id', 20), name: text('name', 60), store: text('store', 20), price: numberOrNull_(g.price),
      fuel: text('fuel', 20), year: text('year', 20), cert: text('cert', 12),
      listedAt: text('listedAt', 30), soldout: g.soldout === true, soldoutAt: text('soldoutAt', 30), goneAt: text('goneAt', 30),
      pages: (Array.isArray(g.pages) ? g.pages : []).slice(0, 10).map(function (x) { return String(x).replace(/[^0-9A-Za-z_-]/g, '-').slice(0, 40); }),
    };
  });
  return Object.keys(by).map(function (k) { return by[k]; })
    .sort(function (a, b) { return a.goneAt < b.goneAt ? -1 : a.goneAt > b.goneAt ? 1 : 0; }).slice(-300);
}

// カードの色：決まった5色か #rrggbb のみ受け付ける
function themeValue_(value) {
  const v = String(value || '').trim();
  return /^(red|blue|black|orange|green)$/.test(v) || /^#[0-9a-f]{6}$/i.test(v) ? v : '';
}

// 吹き出し：形は4種類、文言は12文字まで、似顔絵は images/staff/ に保存したものだけ
function normalizeBubble_(b) {
  if (!b || typeof b !== 'object') return null;
  const shape = ['round', 'rect', 'pop', 'burst'].indexOf(b.shape) >= 0 ? b.shape : '';
  const text = String(b.text || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 12);
  const face = /^images\/staff\/[0-9A-Za-z_-]+\.(png|jpg|webp)$/.test(String(b.face || '')) ? String(b.face) : '';
  if (!shape) return null;
  // 文言も似顔絵も無い間は表示されないが、選んだ形は残す（あとで似顔絵を足せるように）
  const out = { shape: shape, text: text };
  if (face) out.face = face;
  // 似顔絵の大きさ（中が既定なので、それ以外のときだけ残す）
  if (['s', 'm', 'l', 'xl'].indexOf(b.faceSize) >= 0) out.faceSize = b.faceSize;
  return out;
}

// どのページにどの車がどの順で載っているか（＋ページ名・色）の指紋。
// 下書きが作られた時点の公開内容と、いまの公開内容を比べるのに使う。
function pagesHash_(model) {
  const pages = ((model && model.pages) || []).map(function (p) {
    const row = [p.id, p.name, p.theme || '', p.themeAlt || '', p.carUids || []];
    // 写真の自動補正。OFF のページは以前と同じ値になるよう、ON のときだけ足す
    if (p.photoBoost === true) row.push('photoBoost');
    return row;
  });
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(pages), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

// サイト側（GitHub）の掲載ページが、この下書きの元になった時点から変わっていないか確かめる。
//   same     : 下書きと公開内容のページ構成が同じ
//   local    : 下書きだけで変更している（ふつうの編集中）
//   adopted  : ほかの場所（GitHub直接・別の担当者）で変わっていたので、下書きへ取り込んだ
//   conflict : 両方で変わっている。古い下書きで上書きしないよう、読み直しを求める
function syncWithPublished_(draft, published) {
  const pubHash = pagesHash_(published);
  const draftHash = pagesHash_(draft.data);
  const base = draft.baseHash || '';
  const merge = function (data) { return mergeAutomatedFields_(data, published); };
  if (pubHash === draftHash) return { state: 'same', data: merge(draft.data), baseHash: pubHash };
  // ※基準の記録が無い下書き（この仕組みを入れる前のもの）でページが違う場合は、
  //   どちらが新しいか判断できないので conflict にする。取り込みは
  //   adoptPublishedPages（クルマごとの編集は残す）で行える。
  if (base && base === pubHash) return { state: 'local', data: merge(draft.data), baseHash: base };
  if (base && base === draftHash) {
    // 下書きではページ構成を触っていないので、公開側の構成をそのまま採用する。
    // 車ごとの手入力（手動管理の価格など）は下書きの値を残す。
    const byUid = {};
    draft.data.cars.forEach(function (c) { byUid[c.uid] = c; });
    const adopted = JSON.parse(JSON.stringify(published));
    adopted.cars = published.cars.map(function (c) { return byUid[c.uid] ? JSON.parse(JSON.stringify(byUid[c.uid])) : c; });
    return { state: 'adopted', data: merge(normalizeModel_(adopted)), baseHash: pubHash };
  }
  return { state: 'conflict', data: merge(draft.data), baseHash: base };
}

function normalizeModel_(input) {
  const d = input && typeof input === 'object' ? JSON.parse(JSON.stringify(input)) : {};
  d.version = 2;
  d.cars = Array.isArray(d.cars) ? d.cars : [];
  const used = {};
  d.cars.forEach(function (c, i) {
    if (!c.uid) c.uid = 'car-' + String(c.id || (Date.now() + '-' + i)).replace(/[^0-9A-Za-z_-]/g, '');
    let uid = String(c.uid).replace(/[^0-9A-Za-z_-]/g, '-');
    if (uid.indexOf('car-') !== 0) uid = 'car-' + uid;
    while (used[uid]) uid += '-' + (i + 1);
    c.uid = uid; used[uid] = true;
    if (c.autoUpdate == null) c.autoUpdate = true;
    if (c.autoImageUpdate == null) c.autoImageUpdate = true;
    // 売約解除後に再確認用の記録が残らないようにする
    if (c.soldout !== true) delete c.soldoutAt;
    // 自動更新に切り替わった車に「掲載待ち」の印を残さない
    if (c.autoUpdate === true) delete c.gazooPending;
    // 非公開のときだけ印を残す。公開が既定なので、公開なら項目ごと消す
    if (c.hidden === true) c.hidden = true; else delete c.hidden;
    // 吹き出し（形・文言・似顔絵）。中身が無いものは項目ごと消す
    const bubble = normalizeBubble_(c.bubble);
    if (bubble) c.bubble = bubble; else delete c.bubble;
    // 認定区分は「認定中古車」「認定中古車ライト」「なし」の3つだけ
    if (c.cert !== 'standard' && c.cert !== 'light') delete c.cert;
  });
  const valid = {};
  d.cars.forEach(function (c) { valid[c.uid] = true; });
  d.pages = Array.isArray(d.pages) && d.pages.length ? d.pages : [{ id: 'main', name: '中古車フェア', carUids: d.cars.map(function (c) { return c.uid; }) }];
  const pageIds = {};
  d.pages = d.pages.map(function (p, i) {
    let id = String(p.id || ('page-' + (i + 1))).replace(/[^0-9A-Za-z_-]/g, '-');
    if (!id) id = 'page-' + (i + 1);
    while (pageIds[id]) id += '-' + (i + 1);
    pageIds[id] = true;
    const seen = {};
    const uids = (Array.isArray(p.carUids) ? p.carUids : []).filter(function (uid) {
      if (!valid[uid] || seen[uid]) return false;
      seen[uid] = true; return true;
    });
    const out = { id: id, name: String(p.name || ('ページ' + (i + 1))), carUids: uids };
    // カードの色。以前はここで捨てていたため、管理画面で選んだ色がサイトに届いていなかった。
    const theme = themeValue_(p.theme), themeAlt = themeValue_(p.themeAlt);
    if (theme) out.theme = theme;
    if (themeAlt) out.themeAlt = themeAlt;
    if (p.photoBoost === true) out.photoBoost = true;
    return out;
  });
  const gone = normalizeGone_(d.gone, d.pages);
  if (gone.length) d.gone = gone; else delete d.gone;
  return d;
}

function validateModel_(d) {
  if (!d || !Array.isArray(d.cars) || !Array.isArray(d.pages) || !d.pages.length) throw new Error('データ形式が不正です。');
  if (d.cars.length > APP.maxCars) throw new Error('登録台数が上限を超えています。');
  const ids = {};
  d.pages.forEach(function (p) {
    if (!p.id || ids[p.id]) throw new Error('ページIDが重複しています。');
    ids[p.id] = true;
  });
}

function numberOrNull_(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}

function pad3_(n) { return ('000' + n).slice(-3); }
