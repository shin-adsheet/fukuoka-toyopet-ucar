
/* =========================================================
   中古車トップ 3D（Three.js r128）
   1) 3つの安心：シート洗浄・検査証明書・1年保証の3つの場面
      PC＝1つの回転台に3つ並べて回す／スマホ＝カード1枚に場面を1つずつ（自動では切り替えない）
   2) 店舗マップ：福岡県を4エリアに色分けした立体地図と7店舗のピン
   ========================================================= */
(function () {
  "use strict";
  var REDUCE = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var FONT = '"Noto Sans JP","Hiragino Sans","Yu Gothic UI","Meiryo",sans-serif';
  var NUMFONT = '"Barlow Condensed","Noto Sans JP",sans-serif';
  var C = { deep: 0x00574b, deepInk: 0x00463c, leaf: 0x3ab675, leaf2: 0x9bdc9e, mint: 0xeaf6ef, red: 0xd50f1c, white: 0xffffff };

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function ease(t) { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOutBack(t) { t = clamp(t, 0, 1); var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }
  function easeOutBounce(t) { t = clamp(t, 0, 1); var n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75; if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375; return n * (t -= 2.625 / d) * t + 0.984375; }
  function fontsReady() { try { return Promise.race([document.fonts.load('900 40px "Noto Sans JP"').then(function () { return document.fonts.ready; }), new Promise(function (r) { setTimeout(r, 1500); })]); } catch (e) { return Promise.resolve(); } }

  function makeRenderer(T, host) {
    var r = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    var small = Math.min(window.innerWidth, window.innerHeight) < 600;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.75 : 2));
    host.insertBefore(r.domElement, host.firstChild);
    return r;
  }
  // 見えている間だけ描く
  function visibleLoop(host, frame) {
    var on = false, raf = 0, api = { visible: false, first: null };
    function tick(t) { frame(t); if (on) raf = requestAnimationFrame(tick); }
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) {
        es.forEach(function (en) {
          var was = on; on = en.isIntersecting; api.visible = on;
          if (on && !was) { if (api.first) { api.first(); api.first = null; } raf = requestAnimationFrame(tick); }
          if (!on) cancelAnimationFrame(raf);
        });
      }, { threshold: 0.15 }).observe(host);
    } else { on = true; api.visible = true; raf = requestAnimationFrame(tick); }
    api.kick = function () { if (!on) frame(performance.now()); };
    return api;
  }
  // 指定した点がすべて画面の内側（m）に収まるカメラの距離
  function fitDist(T, cam, look, dir, pts, m) {
    var lo = 1, hi = 200, v = new T.Vector3(), w = new T.Vector3(), pos = new T.Vector3();
    for (var k = 0; k < 26; k++) {
      var d = (lo + hi) / 2;
      pos.copy(dir).multiplyScalar(d).add(look);
      cam.position.copy(pos); cam.lookAt(look); cam.updateMatrixWorld(true);
      var ok = pts.every(function (p) { w.copy(p).applyMatrix4(cam.matrixWorldInverse); if (w.z > -cam.near) return false; v.copy(p).project(cam); return Math.abs(v.x) <= m && Math.abs(v.y) <= m; });
      if (ok) hi = d; else lo = d;
    }
    return hi;
  }
  function boxPts(T, x0, x1, y0, y1, z0, z1) { var a = []; [x0, x1].forEach(function (x) { [y0, y1].forEach(function (y) { [z0, z1].forEach(function (z) { a.push(new T.Vector3(x, y, z)); }); }); }); return a; }

  // 文字をキャンバスに描いてテクスチャにする（日本語は3Dの文字データを持たずに済む）
  function textCanvas(draw, w, h) {
    var s = 2, cv = document.createElement("canvas"); cv.width = w * s; cv.height = h * s;
    var g = cv.getContext("2d"); g.scale(s, s); draw(g, w, h); return cv;
  }
  function labelTexture(T, text, o) {
    o = o || {};
    var size = o.size || 44, pad = o.pad || 10, weight = o.weight || 900, font = weight + " " + size + "px " + (o.font || FONT);
    var mc = document.createElement("canvas").getContext("2d"); mc.font = font;
    var tw = Math.ceil(mc.measureText(text).width) + pad * 2 + (o.stroke ? o.stroke * 2 : 0), th = Math.ceil(size * 1.35) + pad;
    var cv = textCanvas(function (g) {
      g.font = font; g.textBaseline = "middle"; g.textAlign = "center";
      if (o.stroke) { g.lineJoin = "round"; g.lineWidth = o.stroke * 2; g.strokeStyle = o.strokeColor || "#fff"; g.strokeText(text, tw / 2, th / 2 + 1); }
      g.fillStyle = o.color || "#00574b"; g.fillText(text, tw / 2, th / 2 + 1);
    }, tw, th);
    var tex = new T.CanvasTexture(cv); tex.anisotropy = 4; tex.minFilter = T.LinearMipmapLinearFilter;
    return { tex: tex, aspect: tw / th };
  }
  // 地面に寝かせた文字
  function flatLabel(T, text, height, o) {
    var lt = labelTexture(T, text, o);
    var m = new T.Mesh(new T.PlaneGeometry(height * lt.aspect, height), new T.MeshBasicMaterial({ map: lt.tex, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.renderOrder = 3; return m;
  }
  function blobShadow(T, size, alpha) {
    var cv = document.createElement("canvas"); cv.width = cv.height = 128; var g = cv.getContext("2d"), gr = g.createRadialGradient(64, 64, 6, 64, 64, 64);
    gr.addColorStop(0, "rgba(0,60,50," + (alpha || 0.3) + ")"); gr.addColorStop(1, "rgba(0,60,50,0)"); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    var m = new T.Mesh(new T.PlaneGeometry(size, size), new T.MeshBasicMaterial({ map: new T.CanvasTexture(cv), transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; return m;
  }
  function roundedBox(T, w, h, d, r, mat) {
    var s = new T.Shape(), x = -w / 2 + r, y = -h / 2 + r, ww = w - 2 * r, hh = h - 2 * r;
    s.moveTo(x, y - r); s.lineTo(x + ww, y - r); s.quadraticCurveTo(x + ww + r, y - r, x + ww + r, y); s.lineTo(x + ww + r, y + hh); s.quadraticCurveTo(x + ww + r, y + hh + r, x + ww, y + hh + r);
    s.lineTo(x, y + hh + r); s.quadraticCurveTo(x - r, y + hh + r, x - r, y + hh); s.lineTo(x - r, y); s.quadraticCurveTo(x - r, y - r, x, y - r);
    var g = new T.ExtrudeGeometry(s, { depth: Math.max(0.001, d - 2 * r * 0.6), bevelEnabled: true, bevelThickness: r * 0.6, bevelSize: r * 0.55, bevelSegments: 4, curveSegments: 6 });
    g.translate(0, 0, -(d - 2 * r * 0.6) / 2); return new T.Mesh(g, mat);
  }

  // =========================================================
  // 1) 3つの安心
  // =========================================================
  // 3つの場面（MATと形）。initAnshin と initAnshinCards で共通
  function anshinParts(T) {
    var MAT = {
      deep: new T.MeshStandardMaterial({ color: C.deep, roughness: 0.38, metalness: 0.12 }),
      leaf: new T.MeshStandardMaterial({ color: C.leaf, roughness: 0.25, metalness: 0.05 }),
      white: new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 }),
      mint: new T.MeshStandardMaterial({ color: C.leaf2, roughness: 0.6 }),
      fabric: new T.MeshStandardMaterial({ color: 0x4a5753, roughness: 0.92 }),
      fabric2: new T.MeshStandardMaterial({ color: 0x5b6a65, roughness: 0.92 }),
      metal: new T.MeshStandardMaterial({ color: 0xb8c2bf, roughness: 0.3, metalness: 0.6 }),
      bubble: new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.78, emissive: 0xdff5ff, emissiveIntensity: 0.25 })
    };

    // ---- 場面1：まるごとクリーニング（取り外したシートを泡で洗う）
    function sceneCleaning() {
      var g = new T.Group(), seat = new T.Group(); g.add(seat);
      var cushion = roundedBox(T, 1.25, 0.3, 1.15, 0.12, MAT.fabric); cushion.position.set(0, 0.15, 0.05); seat.add(cushion);
      var back = roundedBox(T, 1.22, 1.45, 0.3, 0.12, MAT.fabric); back.position.set(0, 0.95, -0.52); back.rotation.x = -0.2; seat.add(back);
      var insert = roundedBox(T, 0.62, 1.05, 0.08, 0.03, MAT.fabric2); insert.position.set(0, 0.95, -0.36); insert.rotation.x = -0.2; seat.add(insert);
      var head = roundedBox(T, 0.62, 0.36, 0.24, 0.1, MAT.fabric); head.position.set(0, 1.98, -0.74); head.rotation.x = -0.2; seat.add(head);
      [-0.18, 0.18].forEach(function (x) { var p = new T.Mesh(new T.CylinderGeometry(0.025, 0.025, 0.3, 8), MAT.metal); p.position.set(x, 1.73, -0.69); p.rotation.x = -0.2; seat.add(p); });
      [-0.5, 0.5].forEach(function (x) { var rail = new T.Mesh(new T.BoxGeometry(0.08, 0.05, 1.1), MAT.metal); rail.position.set(x, -0.03, 0.02); seat.add(rail); });
      seat.position.y = 0.55;
      var sh = blobShadow(T, 2.4, 0.35); sh.position.y = 0.01; g.add(sh);
      // 泡
      var bubbles = [], bg = new T.SphereGeometry(1, 16, 12);
      for (var i = 0; i < 34; i++) {
        var b = new T.Mesh(bg, MAT.bubble); b.userData = { a: Math.random() * Math.PI * 2, r: 0.55 + Math.random() * 0.75, s: 0.05 + Math.random() * 0.09, o: Math.random(), sp: 0.18 + Math.random() * 0.22 };
        g.add(b); bubbles.push(b);
      }
      // きらきら
      var sparks = [], sg = new T.OctahedronGeometry(0.1);
      [[0.85, 2.3, 0.2], [-0.8, 1.7, 0.4], [0.65, 1.05, 0.7], [-0.55, 2.55, -0.2]].forEach(function (p, k) {
        var s = new T.Mesh(sg, new T.MeshStandardMaterial({ color: 0xffffff, emissive: 0x9bdc9e, emissiveIntensity: 0.9, transparent: true, opacity: 0 }));
        s.position.set(p[0], p[1], p[2]); s.userData.k = k; g.add(s); sparks.push(s);
      });
      return {
        group: g,
        tags: [{ at: new T.Vector3(0.75, 1.9, 0.1), text: "シートを外して洗浄" }, { at: new T.Vector3(-0.7, 0.75, 0.55), text: "目に見えないところまで" }],
        update: function (t, act, local) {
          seat.position.y = 0.55 + (REDUCE ? 0 : Math.sin(t * 1.4) * 0.06);
          seat.rotation.y = REDUCE ? 0 : Math.sin(t * 0.6) * 0.18;
          bubbles.forEach(function (b) {
            var u = b.userData, ph = ((REDUCE ? u.o : t * u.sp + u.o) % 1);
            var vis = act ? 1 : 0.35;
            b.position.set(Math.cos(u.a + ph * 2) * u.r, 0.2 + ph * 2.8, Math.sin(u.a + ph * 2) * u.r * 0.8);
            var sz = u.s * (0.6 + ph * 0.9) * (ph > 0.92 ? (1 - ph) / 0.08 : 1) * vis; b.scale.setScalar(Math.max(0.001, sz));
          });
          sparks.forEach(function (s) { var ph = (t * 0.7 + s.userData.k * 0.25) % 1; s.material.opacity = act ? Math.max(0, Math.sin(ph * Math.PI)) : 0; s.rotation.y = t * 2 + s.userData.k; s.scale.setScalar(0.6 + Math.sin(ph * Math.PI) * 0.8); });
        }
      };
    }

    // ---- 場面2：車両検査証明書（チェックが順に入る）
    var ROWS = ["総合評価", "外装の状態", "内装の状態", "修復歴の有無"];
    function drawCert(g, w, h, n, stamp) {
      g.fillStyle = "#ffffff"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#00574b"; g.fillRect(0, 0, w, 74);
      g.fillStyle = "#ffffff"; g.font = "900 34px " + FONT; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("車両検査証明書", w / 2, 40);
      g.textAlign = "left";
      ROWS.forEach(function (r, i) {
        var y = 120 + i * 78;
        g.strokeStyle = "#dbe6df"; g.lineWidth = 2; g.beginPath(); g.moveTo(28, y + 36); g.lineTo(w - 28, y + 36); g.stroke();
        g.fillStyle = "#3b322d"; g.font = "700 28px " + FONT; g.fillText(r, 34, y + 4);
        g.strokeStyle = "#00574b"; g.lineWidth = 3; g.strokeRect(w - 88, y - 18, 44, 44);
        if (i < n) { g.strokeStyle = "#3ab675"; g.lineWidth = 7; g.lineCap = "round"; g.lineJoin = "round"; g.beginPath(); g.moveTo(w - 80, y + 4); g.lineTo(w - 68, y + 17); g.lineTo(w - 46, y - 12); g.stroke(); }
      });
      g.fillStyle = "#857b75"; g.font = "500 20px " + FONT; g.fillText("プロの検査員が実施", 34, h - 40);
      if (stamp) {
        g.save(); g.translate(w - 92, h - 78); g.rotate(-0.2); g.strokeStyle = "rgba(213,15,28,.9)"; g.lineWidth = 5; g.beginPath(); g.arc(0, 0, 46, 0, Math.PI * 2); g.stroke();
        g.fillStyle = "rgba(213,15,28,.9)"; g.font = "900 26px " + FONT; g.textAlign = "center"; g.fillText("検査済", 0, 2); g.restore();
      }
    }
    function sceneCert() {
      var g = new T.Group(), CW = 400, CH = 520;
      var board = new T.Group(); g.add(board);
      var back = roundedBox(T, 1.58, 2.06, 0.08, 0.05, MAT.deep); board.add(back);
      var cv = textCanvas(function (c, w, h) { drawCert(c, w, h, 0, false); }, CW, CH), ctx = cv.getContext("2d"), tex = new T.CanvasTexture(cv); tex.anisotropy = 4;
      var paper = new T.Mesh(new T.PlaneGeometry(1.42, 1.85), new T.MeshStandardMaterial({ map: tex, roughness: 0.7 })); paper.position.set(0, -0.04, 0.06); board.add(paper);
      var clip = roundedBox(T, 0.62, 0.2, 0.16, 0.05, MAT.metal); clip.position.set(0, 1.0, 0.07); board.add(clip);
      board.position.y = 1.2; board.rotation.x = -0.12;
      // 虫めがね
      var lens = new T.Group();
      var rim2 = new T.Mesh(new T.TorusGeometry(0.28, 0.045, 12, 40), MAT.deep); lens.add(rim2);
      var glass = new T.Mesh(new T.CircleGeometry(0.27, 32), new T.MeshStandardMaterial({ color: 0xdff5ff, transparent: true, opacity: 0.35, roughness: 0.05 })); lens.add(glass);
      var handle = new T.Mesh(new T.CylinderGeometry(0.045, 0.055, 0.5, 10), MAT.leaf); handle.position.set(0.3, -0.3, 0); handle.rotation.z = Math.PI / 4; lens.add(handle);
      lens.position.set(0.3, 1.5, 0.42); g.add(lens);
      var sh = blobShadow(T, 2.2, 0.3); sh.position.y = 0.01; g.add(sh);
      var lastN = -1, lastStamp = false;
      function redraw(n, stamp) { if (n === lastN && stamp === lastStamp) return; lastN = n; lastStamp = stamp; ctx.setTransform(2, 0, 0, 2, 0, 0); drawCert(ctx, CW, CH, n, stamp); tex.needsUpdate = true; }
      return {
        group: g,
        tags: [{ at: new T.Vector3(-1.3, 2.3, 0.1), text: "プロの検査員がチェック" }, { at: new T.Vector3(1.05, 0.45, 0.3), text: "状態がひと目でわかる" }],
        update: function (t, act, local) {
          var n = 4, stamp = true, ly = 1.2;
          if (act && !REDUCE) { var cyc = local % 6.5; n = Math.min(4, Math.floor(cyc / 0.9)); stamp = cyc > 4.2; var row = Math.min(3, cyc / 0.9); ly = 1.2 + 0.62 - row * 0.4; }
          redraw(n, stamp);
          lens.position.y += ((act ? ly : 0.7) - lens.position.y) * 0.12;
          lens.position.x = 0.38 + (REDUCE ? 0 : Math.sin(t * 2.2) * 0.12);
          lens.visible = act;
          board.rotation.y = REDUCE ? 0 : Math.sin(t * 0.5) * 0.12;
        }
      };
    }

    // ---- 場面3：ロングラン保証（1年・走行距離無制限、αで延長）
    function sceneWarranty() {
      var g = new T.Group();
      var sh = new T.Shape(); sh.moveTo(0, 0.95); sh.lineTo(0.76, 0.66); sh.lineTo(0.76, 0.06); sh.bezierCurveTo(0.76, -0.52, 0.37, -0.88, 0, -1.04); sh.bezierCurveTo(-0.37, -0.88, -0.76, -0.52, -0.76, 0.06); sh.lineTo(-0.76, 0.66); sh.lineTo(0, 0.95);
      var shield = new T.Group(); g.add(shield);
      var sm = new T.Mesh(new T.ExtrudeGeometry(sh, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 4 }), MAT.deep); sm.position.z = -0.1; shield.add(sm);
      var face = textCanvas(function (c, w, h) {
        c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = "#ffffff";
        c.font = "700 120px " + NUMFONT; c.fillText("1", w / 2 - 34, h / 2 - 22);
        c.font = "900 60px " + FONT; c.fillText("年", w / 2 + 44, h / 2 - 6);
        c.font = "900 34px " + FONT; c.fillStyle = "#9bdc9e"; c.fillText("無償保証", w / 2, h / 2 + 70);
      }, 300, 300);
      var fm = new T.Mesh(new T.PlaneGeometry(1.2, 1.2), new T.MeshBasicMaterial({ map: new T.CanvasTexture(face), transparent: true })); fm.position.set(0, -0.02, 0.17); shield.add(fm);
      shield.position.y = 1.35;
      // 道（走行距離無制限）
      var roadCv = document.createElement("canvas"); roadCv.width = 64; roadCv.height = 256; var rg = roadCv.getContext("2d");
      rg.fillStyle = "#5f6b67"; rg.fillRect(0, 0, 64, 256); rg.fillStyle = "#ffffff"; rg.fillRect(28, 20, 8, 90); rg.fillRect(28, 148, 8, 90);
      rg.fillStyle = "#e9eeec"; rg.fillRect(2, 0, 4, 256); rg.fillRect(58, 0, 4, 256);
      var roadTex = new T.CanvasTexture(roadCv); roadTex.wrapS = roadTex.wrapT = T.RepeatWrapping; roadTex.repeat.set(1, 6);
      var roadG = new T.Group(); roadG.rotation.y = 0.75; g.add(roadG);
      var road = new T.Mesh(new T.PlaneGeometry(0.62, 3.4), new T.MeshStandardMaterial({ map: roadTex, roughness: 0.8 }));
      road.rotation.x = -Math.PI / 2; road.position.set(0, 0.012, -1.0); roadG.add(road);
      var inf = textCanvas(function (c, w, h) { c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = "#00574b"; c.font = "700 110px " + NUMFONT; c.fillText("∞", w / 2, h / 2); }, 160, 120);
      var infM = new T.Mesh(new T.PlaneGeometry(0.8, 0.6), new T.MeshBasicMaterial({ map: new T.CanvasTexture(inf), transparent: true })); infM.position.set(0, 0.42, -2.65); roadG.add(infM);
      // α（+1年・+2年）
      function badge(txt) {
        var cv = textCanvas(function (c, w, h) { c.fillStyle = "#ffffff"; c.strokeStyle = "#3ab675"; c.lineWidth = 6; c.beginPath(); c.arc(w / 2, h / 2, w / 2 - 6, 0, Math.PI * 2); c.fill(); c.stroke(); c.fillStyle = "#00574b"; c.textAlign = "center"; c.textBaseline = "middle"; c.font = "900 46px " + FONT; c.fillText(txt, w / 2, h / 2 + 2); }, 160, 160);
        var m = new T.Mesh(new T.PlaneGeometry(0.62, 0.62), new T.MeshBasicMaterial({ map: new T.CanvasTexture(cv), transparent: true })); return m;
      }
      var b1 = badge("+1年"), b2 = badge("+2年"); g.add(b1); g.add(b2);
      var sh2 = blobShadow(T, 2.4, 0.3); sh2.position.y = 0.011; g.add(sh2);
      return {
        group: g,
        tags: [{ at: new T.Vector3(1.05, 0.2, 0.55), text: "走行距離 無制限" }, { at: new T.Vector3(-1.35, 2.75, 0.1), text: "αで延長も（有償）" }],
        update: function (t, act) {
          roadTex.offset.y = REDUCE ? 0 : -(t * 0.6) % 1;
          shield.rotation.y = REDUCE ? 0 : Math.sin(t * 0.8) * 0.28;
          shield.position.y = 1.35 + (REDUCE ? 0 : Math.sin(t * 1.3) * 0.05);
          var bob = REDUCE ? 0 : Math.sin(t * 1.4) * 0.07;
          b1.position.set(-1.3, 2.2 + bob, 0.15); b2.position.set(-1.3, 1.5 - bob, 0.15);
          b1.rotation.y = b2.rotation.y = REDUCE ? 0 : Math.sin(t * 0.9) * 0.3;
          var bs = act ? 1 : 0.001; b1.scale.setScalar(bs); b2.scale.setScalar(bs);
          infM.material.opacity = act ? 1 : 0.4;
        }
      };
    }

    return [sceneCleaning(), sceneCert(), sceneWarranty()];
  }

  function initAnshin(T, opt) {
    var host = opt.host, R = makeRenderer(T, host), scene = new T.Scene();
    var cam = new T.PerspectiveCamera(30, 1, 0.1, 200);
    scene.add(new T.HemisphereLight(0xffffff, 0xcfe9da, 0.62));
    var key = new T.DirectionalLight(0xffffff, 0.66); key.position.set(3, 8, 6); scene.add(key);
    var rim = new T.DirectionalLight(0x9bdc9e, 0.32); rim.position.set(-6, 3, -5); scene.add(rim);

    // 回転台
    var table = new T.Group(); scene.add(table);
    var disc = new T.Mesh(new T.CylinderGeometry(3.3, 3.42, 0.26, 96), new T.MeshStandardMaterial({ color: 0xf4f7f5, roughness: 0.4, metalness: 0.05 }));
    disc.position.y = -0.13; table.add(disc);
    var ring = new T.Mesh(new T.TorusGeometry(3.36, 0.05, 12, 160), new T.MeshStandardMaterial({ color: C.leaf, emissive: 0x23995f, emissiveIntensity: 0.8 }));
    ring.rotation.x = Math.PI / 2; table.add(ring);
    [2.35, 1.2].forEach(function (rr) { var r2 = new T.Mesh(new T.RingGeometry(rr, rr + 0.035, 120), new T.MeshBasicMaterial({ color: 0xcfe9da, side: T.DoubleSide })); r2.rotation.x = -Math.PI / 2; r2.position.y = 0.003; table.add(r2); });
    var floorShadow = blobShadow(T, 10, 0.22); floorShadow.position.y = -0.27; scene.add(floorShadow);

    var parts = anshinParts(T), RAD = 1.95, N = parts.length;
    parts.forEach(function (p, k) { var a = k * 2 * Math.PI / N; p.a = a; p.group.position.set(Math.sin(a) * RAD, 0, Math.cos(a) * RAD); table.add(p.group); });

    // カメラ
    var LOOK = new T.Vector3(0, 1.05, 0.4), DIR = new T.Vector3(0, 0.36, 1).normalize(), BOX = boxPts(T, -2.15, 2.15, 0, 2.7, -0.5, 3.0).concat([new T.Vector3(-3.42, -0.13, 0.3), new T.Vector3(3.42, -0.13, 0.3)]), dist = 10;
    // 上の見出し札と下の操作バーの分をあけて、その間に回転台を収める
    function size() {
      var w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
      var top = opt.padTop != null ? opt.padTop : 68, bottom = opt.padBottom != null ? opt.padBottom : 50, fh = Math.max(80, h - top - bottom);
      R.setSize(w, h, false); cam.aspect = w / fh; cam.clearViewOffset(); cam.updateProjectionMatrix();
      dist = fitDist(T, cam, LOOK, DIR, BOX, 0.97); cam.position.copy(DIR).multiplyScalar(dist).add(LOOK); cam.lookAt(LOOK);
      cam.setViewOffset(w, fh, 0, -top, w, h); cam.updateProjectionMatrix();
    }
    size(); if ("ResizeObserver" in window) new ResizeObserver(function () { size(); loop.kick(); }).observe(host);

    // 立体の横に出す説明の札（HTML）
    var tagsEl = opt.tagsEl, tagEls = [];
    function buildTags(i) {
      if (!tagsEl) return;
      tagsEl.innerHTML = parts[i].tags.map(function (tg, k) { return '<span class="tag3d" style="transition-delay:' + (300 + k * 350) + 'ms">' + tg.text + "</span>"; }).join("");
      tagEls = Array.prototype.slice.call(tagsEl.children);
      requestAnimationFrame(function () { tagEls.forEach(function (e) { e.classList.add("on"); }); });
    }

    var angle = 0, target = 0, idx = 0, drag = null, lastUser = 0, onSel = null, t0 = performance.now(), selAt = performance.now(), playing = !REDUCE, STEP = 7000;
    function norm(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
    function select(i, quiet) { idx = ((i % N) + N) % N; var want = -idx * 2 * Math.PI / N; target = angle + norm(want - angle); selAt = performance.now(); buildTags(idx); if (!quiet && onSel) onSel(idx); }
    var v = new T.Vector3();
    function frame(now) {
      var t = (now - t0) / 1000;
      if (!drag) angle += (target - angle) * (REDUCE ? 1 : 0.085);
      table.rotation.y = angle;
      parts.forEach(function (p, k) {
        var front = Math.cos(norm(p.a + angle)), act = k === idx && Math.abs(norm(target - angle)) < 0.4;
        p.group.rotation.y = -angle;
        var s = 0.58 + 0.52 * Math.max(0, front); p.group.scale.setScalar(s);
        p.update(t, act, (now - selAt) / 1000);
      });
      ring.material.emissiveIntensity = 0.65 + (REDUCE ? 0 : Math.sin(t * 2) * 0.2);
      // 自動で次へ
      var el = now - selAt;
      if (opt.onProgress) opt.onProgress(idx, playing ? clamp(el / STEP, 0, 1) : 0);
      if (playing && !drag && now - lastUser > 1200 && el > STEP && loop.visible) select(idx + 1);
      R.render(scene, cam);
      // 札の位置
      var W = host.clientWidth, H = host.clientHeight, p = parts[idx];
      tagEls.forEach(function (e, k) {
        var tg = p.tags[k]; if (!tg) return;
        v.copy(tg.at); p.group.localToWorld(v); v.project(cam);
        e.style.transform = "translate(" + ((v.x + 1) / 2 * W).toFixed(1) + "px," + ((1 - v.y) / 2 * H).toFixed(1) + "px) translate(-50%,-50%)";
        e.style.visibility = Math.abs(norm(target - angle)) < 0.35 && !drag ? "visible" : "hidden";
      });
    }
    var loop = visibleLoop(host, frame);
    var c = R.domElement;
    c.addEventListener("pointerdown", function (e) { drag = { x: e.clientX, a: angle }; lastUser = performance.now(); try { c.setPointerCapture(e.pointerId); } catch (er) {} });
    c.addEventListener("pointermove", function (e) { if (!drag) return; angle = drag.a + (e.clientX - drag.x) / host.clientWidth * Math.PI * 1.3; target = angle; loop.kick(); });
    function end() { if (!drag) return; drag = null; lastUser = performance.now(); var k = Math.round(-angle / (2 * Math.PI / N)); select(k); }
    c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);
    if (opt.fallback) opt.fallback.remove();
    fontsReady().then(function () { parts.forEach(function (p) { if (p.refresh) p.refresh(); }); });
    buildTags(0);
    return {
      select: function (i) { lastUser = performance.now(); select(i, true); loop.kick(); },
      onSelect: function (fn) { onSel = fn; },
      setPlaying: function (on) { playing = !!on && !REDUCE; selAt = performance.now(); },
      isPlaying: function () { return playing; }
    };
  }

  // スマホ用：カード1枚に場面を1つ。自動では切り替えず、画面に入っている間だけその場で動く。
  // WebGL は1つだけ使い、描いた絵を各カードのキャンバスへ写す（端末の負担を減らすため）。
  function initAnshinCards(T, opt) {
    var hosts = opt.hosts, parts = anshinParts(T), scene = new T.Scene(), cam = new T.PerspectiveCamera(30, 1, 0.1, 200);
    var R = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" }); R.setPixelRatio(1);
    scene.add(new T.HemisphereLight(0xffffff, 0xcfe9da, 0.62));
    var key = new T.DirectionalLight(0xffffff, 0.66); key.position.set(3, 8, 6); scene.add(key);
    var rim = new T.DirectionalLight(0x9bdc9e, 0.32); rim.position.set(-6, 3, -5); scene.add(rim);
    // 小さな台
    var stand = new T.Group(); scene.add(stand);
    var disc = new T.Mesh(new T.CylinderGeometry(1.62, 1.7, 0.16, 72), new T.MeshStandardMaterial({ color: 0xf4f7f5, roughness: 0.4, metalness: 0.05 })); disc.position.y = -0.08; stand.add(disc);
    var ring = new T.Mesh(new T.TorusGeometry(1.66, 0.032, 10, 110), new T.MeshStandardMaterial({ color: C.leaf, emissive: 0x23995f, emissiveIntensity: 0.8 })); ring.rotation.x = Math.PI / 2; stand.add(ring);
    var sh = blobShadow(T, 5.6, 0.22); sh.position.y = -0.17; scene.add(sh);
    parts.forEach(function (p) { p.group.visible = false; stand.add(p.group); });

    var LOOK = new T.Vector3(0, 1.18, 0), DIR = new T.Vector3(0, 0.2, 1).normalize(), BOX = boxPts(T, -1.5, 1.5, 0.1, 2.72, -0.5, 0.5).concat([new T.Vector3(0, -0.16, 1.66)]);
    var cards = hosts.map(function (h, i) {
      var cv = document.createElement("canvas"); h.appendChild(cv); h.classList.add("is3d");
      return { host: h, cv: cv, ctx: cv.getContext("2d"), i: i, on: false, act: false, since: 0, w: 0, h: 0, dist: 0 };
    });
    function size(c) {
      var w = c.host.clientWidth, h = c.host.clientHeight; if (!w || !h) return false;
      var d = Math.min(window.devicePixelRatio || 1, 2), W = Math.round(w * d), H = Math.round(h * d);
      if (W !== c.w || H !== c.h) { c.w = W; c.h = H; c.cv.width = W; c.cv.height = H; c.dist = 0; }
      return true;
    }
    var t0 = performance.now(), last = 0, raf = 0;
    function draw(c, now) {
      if (!size(c)) return;
      var t = (now - t0) / 1000, r = c.host.getBoundingClientRect();
      R.setSize(c.w, c.h, false); cam.aspect = c.w / c.h; cam.updateProjectionMatrix();
      if (!c.dist) c.dist = fitDist(T, cam, LOOK, DIR, BOX, 0.95);
      cam.position.copy(DIR).multiplyScalar(c.dist).add(LOOK); cam.lookAt(LOOK);
      // スクロールに合わせて台がゆっくり向きを変える（指で回す操作は付けない）
      var mid = (r.top + r.height / 2) / (window.innerHeight || 1) - 0.5;
      stand.rotation.y = REDUCE ? 0 : clamp(mid, -0.7, 0.7) * 0.9;
      parts.forEach(function (p, k) { p.group.visible = k === c.i; });
      parts[c.i].update(t, c.act || REDUCE, (now - c.since) / 1000);
      R.render(scene, cam);
      c.ctx.clearRect(0, 0, c.w, c.h); c.ctx.drawImage(R.domElement, 0, 0);
    }
    function tick(now) {
      raf = 0;
      if (now - last > 30) { last = now; cards.forEach(function (c) { if (c.on) draw(c, now); }); }
      if (!REDUCE && cards.some(function (c) { return c.on; })) raf = requestAnimationFrame(tick);
    }
    function wake() { if (!raf) raf = requestAnimationFrame(tick); }
    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (en) {
          var c = cards.filter(function (x) { return x.host === en.target; })[0]; if (!c) return;
          var act = en.intersectionRatio >= 0.5; if (act && !c.act) c.since = performance.now();
          c.on = en.isIntersecting; c.act = act;
        });
        last = 0; wake();
      }, { threshold: [0, 0.5] });
      cards.forEach(function (c) { io.observe(c.host); });
    } else cards.forEach(function (c) { c.on = c.act = true; });
    fontsReady().then(wake); wake();
    window.addEventListener("resize", function () { last = 0; wake(); });
  }

  // =========================================================
  // 2) 店舗マップ
  // =========================================================
  var LON0 = 130.61, LAT0 = 33.47, K = 10, COSL = Math.cos(LAT0 * Math.PI / 180);
  function proj(ll) { return [(ll[0] - LON0) * COSL * K, (ll[1] - LAT0) * K]; }
  var REGION_COLOR = { fukuoka: 0xcdeedd, kitakyushu: 0xd9f0e3, chikuho: 0xe6f5ec, chikugo: 0xc2e7d2 };
  var REGION_CSS = { fukuoka: "#cdeedd", kitakyushu: "#d9f0e3", chikuho: "#e6f5ec", chikugo: "#c2e7d2" };

  function haversine(a, b) {
    var R = 6371, toR = Math.PI / 180, dLat = (b[1] - a[1]) * toR, dLon = (b[0] - a[0]) * toR;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function initMap(T, opt) {
    var host = opt.host, GEO = opt.geo, SHOPS = opt.shops, R = makeRenderer(T, host), scene = new T.Scene();
    var BG = 0xe6f4f1; scene.fog = new T.Fog(BG, 34, 70);
    var cam = new T.PerspectiveCamera(32, 1, 0.1, 400);
    scene.add(new T.HemisphereLight(0xffffff, 0xbfe5cc, 0.68));
    var dl = new T.DirectionalLight(0xffffff, 0.55); dl.position.set(-5, 12, 9); scene.add(dl);
    var world = new T.Group(); scene.add(world);

    // 海
    var sea = new T.Mesh(new T.PlaneGeometry(120, 120), new T.MeshBasicMaterial({ color: 0xd6eef2 }));
    sea.rotation.x = -Math.PI / 2; sea.position.y = -0.03; world.add(sea);
    GEO.seas.forEach(function (s) { var p = proj(s.ll), m = flatLabel(T, s.name, 0.55, { color: "#5c9aab", weight: 700, size: 40 }); m.position.set(p[0], 0.0, -p[1]); world.add(m); });

    function shapeFrom(ring) { var s = new T.Shape(); ring.forEach(function (ll, i) { var p = proj(ll); if (i) s.lineTo(p[0], p[1]); else s.moveTo(p[0], p[1]); }); return s; }
    function outline(ring, y, color, opacity) {
      var pts = ring.map(function (ll) { var p = proj(ll); return new T.Vector3(p[0], y, -p[1]); });
      return new T.LineLoop(new T.BufferGeometry().setFromPoints(pts), new T.LineBasicMaterial({ color: color, transparent: opacity < 1, opacity: opacity }));
    }
    // 周りの県（うすく）
    var nbMat = [new T.MeshStandardMaterial({ color: 0xf1f3f2, roughness: 0.9 }), new T.MeshStandardMaterial({ color: 0xd5dcd9, roughness: 0.9 })];
    GEO.neighbors.forEach(function (n) {
      n.rings.forEach(function (ring) { var m = new T.Mesh(new T.ExtrudeGeometry(shapeFrom(ring), { depth: 0.1, bevelEnabled: false }), nbMat); m.rotation.x = -Math.PI / 2; world.add(m); });
      var p = proj(n.label), lb = flatLabel(T, n.name, 0.5, { color: "#9aa6a2", weight: 700, size: 40 }); lb.position.set(p[0], 0.11, -p[1]); world.add(lb);
    });
    // 福岡県（4エリア）
    var DEPTH = 0.4, regions = {}, regionMeshes = [];
    GEO.regions.forEach(function (r, ri) {
      var grp = new T.Group(); world.add(grp);
      var top = new T.MeshStandardMaterial({ color: REGION_COLOR[r.key], roughness: 0.78 }), side = new T.MeshStandardMaterial({ color: C.deep, roughness: 0.55 });
      r.rings.forEach(function (ring) {
        var m = new T.Mesh(new T.ExtrudeGeometry(shapeFrom(ring), { depth: DEPTH, bevelEnabled: false, curveSegments: 1 }), [top, side]);
        m.rotation.x = -Math.PI / 2; m.userData.region = r.key; grp.add(m); regionMeshes.push(m);
        grp.add(outline(ring, DEPTH + 0.006, 0xffffff, 0.95));
      });
      var p = proj(r.label), lb = flatLabel(T, r.name, 0.52, { color: "#00574b", weight: 900, size: 44, stroke: 5, strokeColor: "rgba(255,255,255,.9)" });
      lb.position.set(p[0], DEPTH + 0.02, -p[1]); grp.add(lb);
      regions[r.key] = { grp: grp, top: top, label: lb, base: new T.Color(REGION_COLOR[r.key]), rise: 0, riseTo: 0, intro: 0, delay: ri * 0.16, rings: r.rings };
    });
    GEO.pref.forEach(function (ring) { world.add(outline(ring, DEPTH + 0.01, C.deep, 1)); });
    var shadow = blobShadow(T, 22, 0.18); shadow.position.set(0, -0.02, 0); world.add(shadow);

    // 店舗のピン
    var pinMat = new T.MeshStandardMaterial({ color: 0x23995f, emissive: 0x126f44, emissiveIntensity: 0.3, roughness: 0.4 });
    var pinSel = new T.MeshStandardMaterial({ color: C.red, emissive: 0x7a0008, emissiveIntensity: 0.3, roughness: 0.35 });
    var heads = [];
    var pins = SHOPS.map(function (s, i) {
      var p = proj(s.ll), grp = new T.Group();
      var stick = new T.Mesh(new T.CylinderGeometry(0.035, 0.035, 0.9, 10), pinMat); stick.position.y = 0.45; grp.add(stick);
      var head = new T.Mesh(new T.SphereGeometry(0.19, 24, 16), pinMat); head.position.y = 0.98; head.userData.shop = i; grp.add(head); heads.push(head);
      var halo = new T.Mesh(new T.RingGeometry(0.2, 0.3, 48), new T.MeshBasicMaterial({ color: C.leaf, transparent: true, opacity: 0.6, side: T.DoubleSide, depthWrite: false })); halo.rotation.x = -Math.PI / 2; halo.position.y = 0.012; grp.add(halo);
      grp.position.set(p[0], DEPTH + 0.02, -p[1]); world.add(grp);
      return { g: grp, stick: stick, head: head, halo: halo, drop: 0, region: s.region };
    });
    // 現在地
    var me = new T.Group(); me.visible = false; world.add(me);
    var meDot = new T.Mesh(new T.SphereGeometry(0.15, 20, 14), new T.MeshStandardMaterial({ color: 0x1a7fd0, emissive: 0x0b4f88, emissiveIntensity: 0.4 })); meDot.position.y = 0.2; me.add(meDot);
    var meHalo = new T.Mesh(new T.RingGeometry(0.18, 0.3, 48), new T.MeshBasicMaterial({ color: 0x1a7fd0, transparent: true, opacity: 0.5, side: T.DoubleSide, depthWrite: false })); meHalo.rotation.x = -Math.PI / 2; meHalo.position.y = 0.02; me.add(meHalo);
    var route = null, traveler = new T.Mesh(new T.SphereGeometry(0.07, 12, 10), new T.MeshBasicMaterial({ color: 0x1a7fd0 })); traveler.visible = false; world.add(traveler);

    // 全体の範囲
    var allPts = [];
    GEO.pref.forEach(function (r) { r.forEach(function (ll) { var p = proj(ll); allPts.push(p); }); });
    function bboxOf(pts2) { var xs = pts2.map(function (p) { return p[0]; }), ys = pts2.map(function (p) { return p[1]; }); return [Math.min.apply(null, xs), Math.max.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, ys)]; }
    var BB = { all: bboxOf(allPts) };
    Object.keys(regions).forEach(function (k) { var a = []; regions[k].rings.forEach(function (r) { r.forEach(function (ll) { a.push(proj(ll)); }); }); BB[k] = bboxOf(a); });

    // カメラ（見る範囲を滑らかに切り替える）
    var EL = 0.98, yaw = 0, yawTo = 0, look = new T.Vector3(), lookTo = new T.Vector3(), dist = 20, distTo = 20, view = { kind: "all" }, sel = -1, area = "all", hi = null, DIMC = new T.Color(0xf2f4f3);
    function fitFor(bb, padK, useOutline) {
      var pad = padK || 0.35, cx = (bb[0] + bb[1]) / 2, cy = (bb[2] + bb[3]) / 2;
      var center = new T.Vector3(cx, 0.3, -cy), dir = new T.Vector3(Math.sin(yawTo) * Math.cos(EL), Math.sin(EL), Math.cos(yawTo) * Math.cos(EL));
      var pts;
      if (useOutline) {
        // 県の形そのもの（地面）と、ピンの頭の高さで合わせる
        pts = []; for (var q = 0; q < allPts.length; q += 4) pts.push(new T.Vector3(allPts[q][0], DEPTH, -allPts[q][1]));
        SHOPS.forEach(function (s) { var pp = proj(s.ll); pts.push(new T.Vector3(pp[0], DEPTH + 1.7, -pp[1])); });
        var sum = new T.Vector3(); pts.forEach(function (p) { sum.add(p); });
        center.set((bb[0] + bb[1]) / 2, 0.4, -(bb[2] + bb[3]) / 2 + 0.25);
      } else pts = boxPts(T, bb[0] - pad, bb[1] + pad, 0, 1.5, -bb[3] - pad, -bb[2] + pad);
      var d = fitDist(T, cam, center, dir, pts, 0.86);
      return { center: center, d: d };
    }
    // パネルで隠れる分（px）。inset はいまの値、insetTo は目標
    var inset = { l: 0, b: 0 }, insetTo = { l: 0, b: 0 };
    function topPad(w) { return w < 700 ? 24 : 0; } // スマホは地図が低く、いちばん上の店のラベルが切れるので、上を少し空ける
    function applyProj(ins) {
      var w = host.clientWidth, h = host.clientHeight, top = topPad(w), ew = Math.max(120, w - ins.l), eh = Math.max(110, h - ins.b - top);
      cam.aspect = ew / eh; cam.setViewOffset(ew, eh, -ins.l, -top, w, h); cam.updateProjectionMatrix();
    }
    function applyView(instant) {
      var f, w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
      // 必要な距離は「見えている部分」の縦横比で計算する
      cam.clearViewOffset(); cam.aspect = Math.max(120, w - insetTo.l) / Math.max(110, h - insetTo.b - topPad(w)); cam.updateProjectionMatrix();
      if (view.kind === "shop") { var p = proj(SHOPS[view.i].ll), b = [p[0] - 2.8, p[0] + 2.8, p[1] - 2.2, p[1] + 2.2]; f = fitFor(b, 0.2); }
      else if (view.kind === "user") f = fitFor(view.bb, 0.3);
      else if (view.kind === "area") f = fitFor(BB[view.key], 0.45);
      else f = fitFor(BB.all, 0.3, true);
      lookTo.copy(f.center); distTo = f.d;
      if (instant) { look.copy(lookTo); dist = distTo; inset.l = insetTo.l; inset.b = insetTo.b; }
      applyProj(inset);
    }
    function size() { var w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; R.setSize(w, h, false); applyView(!started); }

    // ラベル（HTML）
    var pinsEl = opt.pinsEl, labels = Array.prototype.slice.call(pinsEl.querySelectorAll(".pin")), lift = labels.map(function () { return 0; });
    var meLabel = opt.meLabel || null, v = new T.Vector3();
    var started = false, introT0 = 0, t0 = performance.now(), hintEl = opt.hintEl;
    function layoutLabels(W, H, narrow) {
      var rects = [];
      var order = labels.map(function (b, i) { var p = pins[i]; v.set(0, 1.22, 0); p.g.localToWorld(v); v.project(cam); return { i: i, x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H, z: v.z }; });
      // 選んだ店と、手前の店から先に置く
      order.sort(function (a, b) { if (a.i === sel) return -1; if (b.i === sel) return 1; return b.y - a.y; });
      order.forEach(function (o) {
        var b = labels[o.i], w = b.offsetWidth || 60, h = b.offsetHeight || 24, up = 0;
        for (var k = 0; k < 6; k++) {
          var r = { l: o.x - w / 2, r: o.x + w / 2, t: o.y - h - up, b: o.y - up }, hit = null;
          for (var j = 0; j < rects.length; j++) { var q = rects[j]; if (r.l < q.r + 3 && r.r > q.l - 3 && r.t < q.b + 2 && r.b > q.t - 2) { hit = q; break; } }
          if (!hit) break; up += (r.b - hit.t) + 3;
        }
        rects.push({ l: o.x - w / 2, r: o.x + w / 2, t: o.y - h - up, b: o.y - up });
        lift[o.i] += (up - lift[o.i]) * 0.25;
        var shown = pins[o.i].drop > 0.6;
        b.style.transform = "translate(" + o.x.toFixed(1) + "px," + (o.y - lift[o.i]).toFixed(1) + "px) translate(-50%,-100%)";
        b.style.setProperty("--lift", lift[o.i].toFixed(1) + "px");
        b.style.opacity = shown ? "" : "0";
        b.classList.toggle("dim", area !== "all" && SHOPS[o.i].region !== area && o.i !== sel);
      });
      if (meLabel) {
        if (me.visible) { v.set(0, 0.45, 0); me.localToWorld(v); v.project(cam); meLabel.style.transform = "translate(" + ((v.x + 1) / 2 * W).toFixed(1) + "px," + ((1 - v.y) / 2 * H).toFixed(1) + "px) translate(-50%,-100%)"; meLabel.hidden = false; }
        else meLabel.hidden = true;
      }
    }
    function frame(now) {
      var t = (now - t0) / 1000;
      if (!started) { R.render(scene, cam); return; }
      var it = (now - introT0) / 1000;
      // 登場：エリアがせり上がり、ピンが落ちる
      Object.keys(regions).forEach(function (k) {
        var r = regions[k]; r.intro = REDUCE ? 1 : easeOutBack(clamp((it - r.delay) / 0.7, 0, 1));
        r.rise += (r.riseTo - r.rise) * 0.12;
        r.grp.scale.y = Math.max(0.02, r.intro); r.grp.position.y = r.rise;
        var dim = area !== "all" && area !== k;
        r.top.color.copy(r.base); if (dim) r.top.color.lerp(DIMC, 0.55);
        r.label.material.opacity = dim ? 0.45 : 1;
      });
      pins.forEach(function (p, i) {
        var d = REDUCE ? 1 : clamp((it - 0.9 - i * 0.09) / 0.6, 0, 1); p.drop = d;
        var on = i === sel, rr = regions[SHOPS[i].region] ? regions[SHOPS[i].region].rise : 0;
        p.g.position.y = DEPTH + 0.02 + rr + (1 - easeOutBounce(d)) * 3;
        var s = (on ? 1.3 : 1) * (d > 0 ? 1 : 0.001); p.g.scale.x += (s - p.g.scale.x) * 0.2; p.g.scale.z = p.g.scale.x; p.g.scale.y += (s - p.g.scale.y) * 0.2;
        p.head.material = on ? pinSel : pinMat; p.stick.material = on ? pinSel : pinMat;
        var dimmed = area !== "all" && SHOPS[i].region !== area && !on;
        p.g.visible = true; p.head.scale.setScalar(dimmed ? 0.7 : 1);
        var ph = (t * 0.8) % 1; p.halo.scale.setScalar(on && !REDUCE ? 1 + ph * 1.5 : 1); p.halo.material.opacity = on ? (REDUCE ? 0.6 : 0.7 * (1 - ph)) : (dimmed ? 0.12 : 0.35);
      });
      if (me.visible) { var ph2 = (t * 0.9) % 1; meHalo.scale.setScalar(REDUCE ? 1.4 : 1 + ph2 * 2); meHalo.material.opacity = REDUCE ? 0.4 : 0.55 * (1 - ph2); }
      if (route && traveler.visible) { traveler.position.copy(route.getPoint(REDUCE ? 0.5 : (t * 0.35) % 1)); }
      // カメラ
      if (Math.abs(insetTo.l - inset.l) > 0.5 || Math.abs(insetTo.b - inset.b) > 0.5) {
        inset.l += (insetTo.l - inset.l) * (REDUCE ? 1 : 0.12); inset.b += (insetTo.b - inset.b) * (REDUCE ? 1 : 0.12); applyProj(inset);
      }
      look.lerp(lookTo, REDUCE ? 1 : 0.07); dist += (distTo - dist) * (REDUCE ? 1 : 0.07); yaw += (yawTo - yaw) * 0.1;
      var sway = REDUCE || drag ? 0 : Math.sin(t * 0.22) * 0.05;
      var a = yaw + sway;
      cam.position.set(look.x + Math.sin(a) * Math.cos(EL) * dist, look.y + Math.sin(EL) * dist, look.z + Math.cos(a) * Math.cos(EL) * dist);
      cam.lookAt(look);
      R.render(scene, cam);
      var W = host.clientWidth, H = host.clientHeight; layoutLabels(W, H, W < 520);
    }
    var loop = visibleLoop(host, frame);
    loop.first = function () { started = true; introT0 = performance.now(); applyView(true); if (hintEl) setTimeout(function () { hintEl.classList.add("on"); }, REDUCE ? 0 : 1600); };
    size(); if ("ResizeObserver" in window) new ResizeObserver(function () { size(); loop.kick(); }).observe(host);

    // 操作：横ドラッグで少し回す、タップでお店かエリアを選ぶ
    var c = R.domElement, drag = null, ray = new T.Raycaster(), ndc = new T.Vector2();
    function hideHint() { if (hintEl) hintEl.classList.remove("on"); }
    c.addEventListener("pointerdown", function (e) { drag = { x: e.clientX, y: e.clientY, yaw: yawTo, moved: false }; try { c.setPointerCapture(e.pointerId); } catch (er) {} });
    c.addEventListener("pointermove", function (e) { if (!drag) return; var dx = e.clientX - drag.x; if (Math.abs(dx) > 6) { drag.moved = true; hideHint(); } yawTo = clamp(drag.yaw - dx / host.clientWidth * 1.4, -0.75, 0.75); loop.kick(); });
    c.addEventListener("pointerup", function (e) {
      var d = drag; drag = null; if (!d || d.moved) return;
      var r = c.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, cam);
      var h = ray.intersectObjects(heads, false); if (h.length) { hideHint(); opt.onShop(h[0].object.userData.shop); return; }
      var g = ray.intersectObjects(regionMeshes, false); if (g.length) { hideHint(); opt.onArea(g[0].object.userData.region); }
    });
    c.addEventListener("pointercancel", function () { drag = null; });
    c.addEventListener("pointermove", function (e) {
      if (drag || e.pointerType !== "mouse") return;
      var r = c.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, cam); c.style.cursor = ray.intersectObjects(heads, false).length ? "pointer" : (ray.intersectObjects(regionMeshes, false).length ? "pointer" : "grab");
    });
    if (opt.fallback) opt.fallback.remove();

    function raise(key) { hi = key; Object.keys(regions).forEach(function (k) { regions[k].riseTo = hi === k ? 0.14 : 0; }); }
    return {
      // 店舗パネルの分だけ、見せる中心をずらす
      setInset: function (o) { insetTo.l = o.l || 0; insetTo.b = o.b || 0; applyView(false); loop.kick(); },
      // 県全体に戻す
      overview: function () { sel = -1; area = "all"; raise(null); view = { kind: "all" }; me.visible = false; traveler.visible = false; if (route) { world.remove(route.mesh); route.mesh.geometry.dispose(); route = null; } applyView(false); loop.kick(); },
      selectShop: function (i, zoom) { sel = i; raise(SHOPS[i].region); if (zoom !== false) { view = { kind: "shop", i: i }; applyView(false); } hideHint(); loop.kick(); },
      setFilter: function (key) { area = key || "all"; loop.kick(); },
      selectArea: function (key) { area = key || "all"; raise(area === "all" ? null : area); view = area === "all" ? { kind: "all" } : { kind: "area", key: area }; applyView(false); loop.kick(); },
      showUser: function (ll, shopIndex) {
        var p = proj(ll); me.position.set(p[0], DEPTH + 0.05, -p[1]); me.visible = true;
        if (route) { world.remove(route.mesh); route.mesh.geometry.dispose(); }
        var s = proj(SHOPS[shopIndex].ll), a = new T.Vector3(p[0], DEPTH + 0.2, -p[1]), b = new T.Vector3(s[0], DEPTH + 0.6, -s[1]);
        var mid = a.clone().add(b).multiplyScalar(0.5); mid.y += Math.max(0.8, a.distanceTo(b) * 0.35);
        var curve = new T.QuadraticBezierCurve3(a, mid, b);
        var mesh = new T.Mesh(new T.TubeGeometry(curve, 48, 0.03, 6, false), new T.MeshBasicMaterial({ color: 0x1a7fd0, transparent: true, opacity: 0.75 }));
        world.add(mesh); route = { mesh: mesh, getPoint: function (u) { return curve.getPoint(u); } }; traveler.visible = true;
        sel = shopIndex; raise(SHOPS[shopIndex].region);
        var bb = bboxOf([p, s]); bb = [bb[0] - 2.2, bb[1] + 2.2, bb[2] - 1.8, bb[3] + 1.8];
        view = { kind: "user", bb: bb }; applyView(false);
        loop.kick();
      }
    };
  }

  // 2Dの地図（WebGLが使えないとき・読み込み中）
  function drawFallback(box, GEO, SHOPS, pinsEl) {
    var all = []; GEO.pref.forEach(function (r) { r.forEach(function (ll) { all.push(proj(ll)); }); });
    var xs = all.map(function (p) { return p[0]; }), ys = all.map(function (p) { return p[1]; });
    var minx = Math.min.apply(null, xs), maxx = Math.max.apply(null, xs), miny = Math.min.apply(null, ys), maxy = Math.max.apply(null, ys);
    var S = 100, pad = 0.8, W = (maxx - minx + pad * 2) * S, H = (maxy - miny + pad * 2) * S;
    var tx = function (p) { return [(p[0] - minx + pad) * S, (maxy - p[1] + pad) * S]; };
    function path(ring) { return "M" + ring.map(function (ll) { var q = tx(proj(ll)); return q[0].toFixed(1) + " " + q[1].toFixed(1); }).join("L") + "Z"; }
    var svg = '<svg viewBox="0 0 ' + W.toFixed(2) + " " + H.toFixed(2) + '" preserveAspectRatio="xMidYMid meet" aria-hidden="true">';
    GEO.regions.forEach(function (r) { r.rings.forEach(function (ring) { svg += '<path d="' + path(ring) + '" fill="' + REGION_CSS[r.key] + '" stroke="#fff" stroke-width="5"/>'; }); var q = tx(proj(r.label)); svg += '<text x="' + q[0].toFixed(1) + '" y="' + q[1].toFixed(1) + '" font-size="40" font-weight="900" fill="#00574b" text-anchor="middle" letter-spacing="0" font-family="Noto Sans JP,sans-serif">' + r.name + "</text>"; });
    GEO.pref.forEach(function (ring) { svg += '<path d="' + path(ring) + '" fill="none" stroke="#00574b" stroke-width="6"/>'; });
    svg += "</svg>";
    box.innerHTML = svg;
    var el = box.querySelector("svg");
    function place() {
      var r = el.getBoundingClientRect(), br = box.getBoundingClientRect();
      var s = Math.min(r.width / W, r.height / H), ox = r.left - br.left + (r.width - W * s) / 2, oy = r.top - br.top + (r.height - H * s) / 2;
      var rects = [], items = Array.prototype.map.call(pinsEl.querySelectorAll(".pin"), function (b) { var q = tx(proj(SHOPS[Number(b.getAttribute("data-i"))].ll)); return { b: b, x: ox + q[0] * s, y: oy + q[1] * s }; });
      items.sort(function (a, c) { return c.y - a.y; });
      items.forEach(function (o) {
        var w = o.b.offsetWidth || 60, h = o.b.offsetHeight || 24, up = 0;
        for (var k = 0; k < 6; k++) { var hit = null; for (var j = 0; j < rects.length; j++) { var r2 = rects[j]; if (o.x - w / 2 < r2.r + 3 && o.x + w / 2 > r2.l - 3 && o.y - h - up < r2.b + 2 && o.y - up > r2.t - 2) { hit = r2; break; } } if (!hit) break; up += (o.y - up) - hit.t + 3; }
        rects.push({ l: o.x - w / 2, r: o.x + w / 2, t: o.y - h - up, b: o.y - up });
        o.b.style.transform = "translate(" + o.x.toFixed(1) + "px," + (o.y - up).toFixed(1) + "px) translate(-50%,-100%)"; o.b.style.setProperty("--lift", up.toFixed(1) + "px");
      });
    }
    place();
    return place;
  }

  window.UcarScenes = { initAnshin: initAnshin, initAnshinCards: initAnshinCards, initMap: initMap, drawFallback: drawFallback, haversine: haversine, fontsReady: fontsReady };
})();

