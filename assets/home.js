// Shared runtime for tejalogs.github.io: motion switch, visibility, frame loop, cover host.
window.TL = (function () {
  var root = document.documentElement;
  var motionListeners = [];
  var coverDefs = [];
  var params = new URLSearchParams(location.search);

  function read(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function write(key, value) { try { localStorage.setItem(key, value); } catch (e) {} }

  // data-motion is set by an inline script in <head>; this is only a fallback.
  window.addEventListener("load", function () { root.classList.add("loaded"); });
  if (!root.dataset.motion) {
    root.dataset.motion = read("motion") || (matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" : "on");
  }
  function motion() { return root.dataset.motion !== "off"; }
  function setMotion(on) {
    root.dataset.motion = on ? "on" : "off";
    write("motion", root.dataset.motion);
    motionListeners.forEach(function (fn) { fn(on); });
  }
  function onMotion(fn) { motionListeners.push(fn); }

  // fn(isVisible) every time the element enters or leaves the viewport.
  function inView(el, fn, margin) {
    if (!("IntersectionObserver" in window)) { fn(true); return; }
    var observer = new IntersectionObserver(function (entries) { fn(entries[entries.length - 1].isIntersecting); }, { rootMargin: margin || "0px" });
    observer.observe(el);
    return observer;
  }

  // A frame loop that runs only while motion is on, the tab is visible and the element is on screen.
  // tick(timeMs, deltaMs). Returns { stop() }.
  function loop(el, tick) {
    var frame = 0, last = 0, visible = false, stopped = false;
    function run(ms) {
      frame = 0;
      if (stopped || !motion()) { last = 0; return; }
      var dt = last ? Math.min(ms - last, 50) : 16;
      last = ms;
      tick(ms, dt);
      wake();
    }
    function wake() {
      if (!frame && !stopped && visible && motion() && !document.hidden) frame = requestAnimationFrame(run);
      else if (!frame) last = 0;
    }
    var observer = inView(el, function (v) { visible = v; wake(); });
    document.addEventListener("visibilitychange", wake);
    onMotion(wake);
    return { stop: function () {
      stopped = true;
      cancelAnimationFrame(frame);
      frame = 0;
      if (observer) observer.disconnect();
      document.removeEventListener("visibilitychange", wake);
      var at = motionListeners.indexOf(wake);
      if (at > -1) motionListeners.splice(at, 1);
    } };
  }

  // Hour of day in India as a fraction (19.5 = 7:30 pm). ?hour=19.5 overrides it for testing.
  function hourIST() {
    var forced = parseFloat(params.get("hour"));
    if (!isNaN(forced)) return forced;
    var now = new Date();
    return ((now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440) / 60;
  }

  /* Covers register with TL.cover({ id, label, create(env) }).
     env = { canvas, width, height, dpr }. width/height are CSS pixels; the backing store is already width*dpr.
     create returns { draw(timeMs, deltaMs), resize(width, height, dpr), pointer(type, x, y), destroy() }.
     pointer type is "move" | "down" | "up" | "leave"; x, y are CSS pixels inside the canvas.
     draw(t, 0) means "motion is off": render one finished, good-looking still frame. */
  function cover(def) { coverDefs.push(def); }

  function mountCover(box) {
    if (!box || !coverDefs.length) return null;
    var STILL = 8000, inst = null, canvas = null, runner = null, index = 0, size = { w: 0, h: 0, dpr: 1 };
    var wanted = params.get("cover") || read("cover");
    coverDefs.forEach(function (d, i) { if (d.id === wanted) index = i; });

    function measure() {
      size = { w: box.clientWidth, h: box.clientHeight, dpr: Math.min(window.devicePixelRatio || 1, 2) };
      canvas.width = Math.round(size.w * size.dpr);
      canvas.height = Math.round(size.h * size.dpr);
    }
    function still() { if (inst && !motion()) inst.draw(STILL, 0); }
    function unmount() {
      if (runner) runner.stop();
      if (inst && inst.destroy) inst.destroy();
      if (canvas) canvas.remove();
      inst = canvas = runner = null;
    }
    function show(i) {
      unmount();
      index = (i + coverDefs.length) % coverDefs.length;
      var def = coverDefs[index];
      canvas = document.createElement("canvas");
      canvas.className = "cover-canvas";
      canvas.setAttribute("aria-hidden", "true");
      box.insertBefore(canvas, box.firstChild);
      measure();
      try { inst = def.create({ canvas: canvas, width: size.w, height: size.h, dpr: size.dpr }); }
      catch (err) { console.warn("cover failed: " + def.id, err); canvas.remove(); return; }
      if (!inst) { canvas.remove(); return; }
      var touch = null;
      function send(type, ev) {
        if (!motion() || !inst || !inst.pointer) return;
        var r = canvas.getBoundingClientRect();
        inst.pointer(type, ev.clientX - r.left, ev.clientY - r.top);
      }
      canvas.addEventListener("pointerdown", function (ev) {
        if (ev.pointerType === "touch") touch = { x: ev.clientX, y: ev.clientY, at: ev.timeStamp };
        else send("down", ev);
      });
      canvas.addEventListener("pointerup", function (ev) {
        if (ev.pointerType !== "touch") { send("up", ev); return; }
        if (touch && ev.timeStamp - touch.at < 600 && Math.abs(ev.clientX - touch.x) + Math.abs(ev.clientY - touch.y) < 14) {
          send("down", ev);
          send("up", ev);
        }
        touch = null;
      });
      canvas.addEventListener("pointermove", function (ev) { send("move", ev); });
      canvas.addEventListener("pointerleave", function (ev) { send("leave", ev); });
      canvas.addEventListener("pointercancel", function (ev) { touch = null; send("leave", ev); });
      if (motion()) inst.draw(0, 16); else still();
      runner = loop(box, function (t, dt) { inst.draw(t, dt); });
      box.dataset.cover = def.id;
    }
    var resizeTimer = 0;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (!inst || (box.clientWidth === size.w && box.clientHeight === size.h)) return;
        measure();
        if (inst.resize) inst.resize(size.w, size.h, size.dpr);
        still();
      }, 120);
    });
    onMotion(still);
    show(index);
    return {
      next: function () { show(index + 1); write("cover", coverDefs[index].id); return coverDefs[index]; },
      current: function () { return coverDefs[index]; },
      redraw: still
    };
  }

  return { motion: motion, setMotion: setMotion, onMotion: onMotion, inView: inView, loop: loop,
           hourIST: hourIST, cover: cover, mountCover: mountCover, read: read, write: write };
})();
;
// Cover "city": a living pixel-art panorama of Vijayawada seen across the Krishna.
// Indrakeeladri with the Kanaka Durga temple, the rail bridge, Prakasam Barrage, the town and the river.
// Everything is drawn at about 1 art pixel = 3 CSS px and scaled up without smoothing.
(function () {
  "use strict";

  var M = 8; // extra art pixels on each side of a layer so parallax never shows an edge
  var BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(function (v) { return (v + 0.5) / 16; });

  // ---------- time of day ----------
  var NAMES = ("top mid hor far hill hillHi rock city0 city1 city2 city3 water deep cloud cloudSh " +
    "deck deckHi deckSh gate leaf leafHi bank wall gold goldHi").split(" ");
  var NIGHT = [1, 1, "#070b21 #152250 #3a4d86 #28376a #0b1127 #25335e #222b4e #1a2342 #252344 #152038 #1d2a45 #142850 #060d20 #2a3860 #1c284a #3a456a #606d99 #1d2543 #111831 #091524 #16283c #090f1c #dbb783 #e8a12e #ffe08a"];
  var PREDAWN = [0.85, 0.45, "#161c45 #453766 #c96f78 #524270 #201f3e #332c50 #483852 #2e2a4c #3f2d49 #282e50 #323456 #3e3c6c #121535 #a86480 #6a4670 #524e76 #8a7ca2 #2a2849 #201f3b #141a30 #252d42 #121424 #d2aa89 #da9a38 #ffd57c"];
  var DAWN = [0.35, 0, "#5069ad #cb8fab #ffcc93 #a386a2 #524c6c #74627c #99737c #a98996 #bc7d74 #8d88a8 #a1919c #b096ac #484a7c #ffd5bd #d392a5 #a9959f #e8c8c0 #6a5a76 #574b66 #2b3a44 #4d5e54 #4a3d46 #f4d6b6 #eca83a #ffe398"];
  var MORNING = [0, 0, "#4a97da #8fc6ec #f2efdd #95b6ca #54765a #7d9a66 #b39678 #efe0c2 #d8946d #a9c1cf #bcd2aa #72aac6 #2d6488 #ffffff #cddeee #d3cab8 #f3eee0 #928a7b #6d7478 #2f6a3f #5a964b #8a7148 #fbf0da #e7a52f #ffe58f"];
  var NOON = [0, 0, "#2a7fd6 #63b2ee #d3ecf7 #88b0cc #4b7350 #729a5a #ad8f70 #f2e3c4 #d88d63 #9dbbd0 #b4cfa3 #4e97c2 #1b5380 #ffffff #c4d9ef #d6cdbb #f6f1e4 #908777 #636c72 #256338 #529845 #8c7145 #fff3dc #eaa627 #ffea94"];
  var AFTER = [0, 0, "#3f86c8 #93c1de #f8e2ba #9dafbd #58724a #899656 #bd9068 #f4dcb2 #d9845a #a3b4c2 #bec799 #5f96b4 #25567a #fff6e4 #d6c6c2 #dac8ac #fbebcb #907f6a #68666a #2c5e33 #67903c #8e6c40 #ffe9c4 #ee9f24 #ffe184"];
  var GOLDEN = [0.12, 0, "#5874b6 #eba87c #ffd37d #b88b86 #63504a #9a7246 #c78155 #eab67e #c86c4c #a78d9c #b79e74 #c9966f #454b76 #ffdca2 #d88c80 #c9a07c #ffdb9c #7a5a5c #5c4650 #2e4030 #716c34 #5e4332 #ffdba2 #f4961c #ffdd6e"];
  var SUNSET = [0.55, 0.05, "#35377a #c25e80 #ff9a52 #925878 #37284d #58385b #7e465a #6e486c #823f56 #574a78 #69526a #b3637a #28285a #ff9e80 #a8507c #7a536e #e68e74 #3d2b4c #30223f #1a1a30 #362a3e #1e1628 #ecb68a #f29a28 #ffda70"];
  var DUSK = [0.95, 0.5, "#131744 #343073 #a05884 #423868 #191b3d #292650 #3a3058 #272a56 #352a4f #222c56 #2a3258 #383c74 #0c1234 #604c86 #3b3568 #454878 #7874a6 #22244a #181b3a #0d142a #1d2844 #0b0f20 #deb688 #eaa232 #ffde7e"];
  var TIMELINE = [[0, NIGHT], [4.6, NIGHT], [5.4, PREDAWN], [6.4, DAWN], [8.2, MORNING], [12.5, NOON],
    [16, AFTER], [17.5, GOLDEN], [18.35, SUNSET], [19.25, DUSK], [20.4, NIGHT], [24, NIGHT]];

  function hex(s) { var n = parseInt(s.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function css(c, a) { return "rgba(" + (c[0] | 0) + "," + (c[1] | 0) + "," + (c[2] | 0) + "," + (a === undefined ? 1 : a) + ")"; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function mod(v, m) { return ((v % m) + m) % m; }
  function noise(a, b) { var s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); }

  function paletteAt(hour) {
    var i = 0;
    while (i < TIMELINE.length - 2 && hour >= TIMELINE[i + 1][0]) i++;
    var a = TIMELINE[i], b = TIMELINE[i + 1], t = clamp((hour - a[0]) / (b[0] - a[0]), 0, 1);
    var ca = a[1][2].split(" "), cb = b[1][2].split(" "), P = {};
    NAMES.forEach(function (n, k) { P[n] = mix(hex(ca[k]), hex(cb[k]), t); });
    P.light = a[1][0] + (b[1][0] - a[1][0]) * t;
    P.stars = a[1][1] + (b[1][1] - a[1][1]) * t;
    return P;
  }

  // Sun from 5.6h to 18.9h, moon the rest of the night. East is on the right: we look north.
  function skyBody(hour, L) {
    var rise = 5.6, set = 18.9, sun = hour >= rise && hour < set;
    var f = sun ? (hour - rise) / (set - rise) : mod(hour - set, 24) / (24 - set + rise);
    var arc = Math.pow(Math.max(0, Math.sin(f * Math.PI)), 0.8);
    var low = L.farY - 9, high = Math.round(L.H * (L.W < 190 ? 0.27 : 0.13));
    return { sun: sun, alt: arc, x: Math.round(L.W * (0.93 - 0.87 * f)), y: Math.round(low - arc * (low - high)) };
  }

  // ---------- drawing helpers ----------
  function makeCanvas(w, h) { var c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
  function context(c) { var g = c.getContext("2d"); g.imageSmoothingEnabled = false; return g; }
  function rect(g, x, y, w, h, col) { g.fillStyle = col; g.fillRect(x, y, w, h); }
  function dot(g, x, y, col) { g.fillStyle = col; g.fillRect(x, y, 1, 1); }
  function disc(g, cx, cy, r, col) {
    g.fillStyle = col;
    for (var dy = -r; dy <= r; dy++) {
      var half = Math.floor(Math.sqrt(r * r + r * 0.8 - dy * dy));
      g.fillRect(cx - half, cy + dy, half * 2 + 1, 1);
    }
  }
  function sprite(g, rows, map, x, y) {
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      for (var i = 0; i < row.length;) {
        var ch = row[i], j = i + 1;
        while (j < row.length && row[j] === ch) j++;
        if (map[ch]) rect(g, x + i, y + r, j - i, 1, map[ch]);
        i = j;
      }
    }
  }
  function glow(g, x, y, col, a) {
    rect(g, x - 1, y - 1, 3, 3, css(col, a * 0.22));
    rect(g, x - 2, y, 5, 1, css(col, a * 0.14));
    rect(g, x, y - 2, 1, 5, css(col, a * 0.14));
  }

  // ---------- sprites (all original) ----------
  var GOPURAM = [
    ".......h.......",
    "....h..g..h....",
    "....g.ggg.g....",
    "....ggggggg....",
    "...GGgGgGgGG...",
    "...GGGGGGGGG...",
    "..hhhhhhhhhhh..",
    "...wkwwkwwkw...",
    "..GGGGGGGGGGG..",
    "..hhhhhhhhhhh..",
    "..wkwwkkkwwkw..",
    ".GGGGGGGGGGGGG.",
    ".hhhhhhhhhhhhh.",
    ".wkwkwkkkwkwkw.",
    "GGGGGGGGGGGGGGG",
    "hhhhhhhhhhhhhhh",
    "wwkwwwkkkwwwkww",
    "wwkwwkkkkkwwkww",
    "wwwwwkkkkkwwwww"
  ];
  var VIMANA = [
    "....h....",
    "....g....",
    "..ggggg..",
    ".gGGhGGg.",
    ".GGGhGGG.",
    "hhhhhhhhh",
    ".wkwwwkw.",
    ".wkwkwkw.",
    ".wwwkwww."
  ];
  var MANDAPAM = [
    ".g..g..g..g.",
    "hhhhhhhhhhhh",
    "GGGGGGGGGGGG",
    "wkwkwkwkwkww",
    "wkwkwkwkwkww"
  ];
  var BUS = ["ooooooooo.", "owowowowoo", "owowowowow", "oooooooooo", ".kk....kk."];
  var AUTO = ["..kkk.", ".yyyy.", "ykyyky", "yyyyyy", ".k..k."];
  var VAN = [".ooooo..", "owwowwo.", "oooooooo", ".k....k."];
  var LOCO = [".....kk.....", "......k.....", ".oooooooooo.", "owwoooooowwo", "oooooooooooo", "cccccccccccc", ".kk.kk.kk.k."];
  var COACH = ["bbbbbbbbbbbbbb", "bwbwbwbwbwbwbb", "bbbbbbbbbbbbbb", "cccccccccccccc", ".kk........kk."];
  var CORACLE = [
    ".....pp......",
    ".....ss....o.",
    "....cccc..o..",
    "....cccccoo..",
    "....cccco....",
    "rrrrrrrrorrrr",
    ".bBbBbBbbBbb.",
    "..bbBbBbbBb..",
    "...bbbbbbb..."
  ];
  var BOAT = [
    ".........pp...................",
    ".........ss...................",
    "...o....cccc..................",
    "....o..ccccc..mmmmmmmmm.......",
    "r....occcccc.mMmMmMmMmMm.....r",
    "rr....o.......m.......m.....rr",
    ".rrrrrrorrrrrrrrrrrrrrrrrrrrr.",
    "..bbbbbbobbbbbbbbbbbbbbbbbbb..",
    "....bbbbbbbbbbbbbbbbbbbbbb...."
  ];

  // ---------- layout: everything that depends only on size ----------
  function lerpPoints(pts, x) {
    if (x <= pts[0][0]) return pts[0][1];
    for (var i = 1; i < pts.length; i++) {
      if (x <= pts[i][0]) {
        var a = pts[i - 1], b = pts[i];
        return a[1] + (b[1] - a[1]) * (x - a[0]) / Math.max(1, b[0] - a[0]);
      }
    }
    return pts[pts.length - 1][1];
  }

  function rng(seed) {
    return function () {
      seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function layoutHill(L, r) {
    var W = L.W, F = L.farY, k = clamp(W / 243, 0.55, 1.35), tx = L.tx, i;
    var sh = L.shoulder = Math.round(F * 0.34);
    var peak = Math.min(tx - 25, Math.round(tx - 34 * k));
    L.hillPts = [[peak - 34 * k, 0], [peak - 21 * k, F * 0.23], [peak - 9 * k, F * 0.44], [peak - 2, F * 0.58], [peak + 3, F * 0.57],
      [tx - 21, sh + 1], [tx - 20, sh], [tx + 20, sh], [tx + 21 + 8 * k, sh * 0.96], [tx + 22 + 17 * k, sh * 0.74],
      [tx + 23 + 27 * k, sh * 0.82], [tx + 24 + 42 * k, sh * 0.42], [tx + 25 + 58 * k, 0]];
    L.hillFrom = Math.floor(L.hillPts[0][0]);
    L.hillTo = Math.ceil(L.hillPts[L.hillPts.length - 1][0]);
    L.hillAt = function (x) {
      var h = lerpPoints(L.hillPts, x);
      if (h <= 0) return 0;
      if (x >= tx - 20 && x <= tx + 20) return sh;
      return Math.round(h + (noise(Math.floor(x / 3), 7) - 0.5) * 2.4);
    };
    L.rocks = [];
    for (i = 0; i < 80; i++) {
      var rx = Math.round(L.hillFrom + r() * (L.hillTo - L.hillFrom));
      L.rocks.push({ x: rx, f: 0.14 + r() * 0.74, w: 1 + Math.floor(r() * 3), big: i < 16 });
    }
    // homes climbing the lower slopes, lit at night
    L.homes = [];
    for (i = 0; i < 46; i++) {
      var hx = Math.round(L.hillFrom + 6 + r() * (L.hillTo - L.hillFrom - 12));
      L.homes.push({ x: hx, up: 2 + Math.floor(Math.pow(r(), 1.6) * F * 0.2), c: Math.floor(r() * 4), lit: r() });
    }
  }

  // Town: a taller row on the right, little houses at the foot of the hill.
  function layoutTown(L, r) {
    var W = L.W, tx = L.tx;
    L.buildings = [];
    function row(from, to, minH, maxH, front) {
      var x = from;
      while (x < to) {
        var w = 6 + Math.floor(r() * 7), h = Math.max(3, Math.round((minH + r() * (maxH - minH)) * L.farY / 47));
        L.buildings.push({ x: x, w: w, h: h, c: Math.floor(r() * 4), tank: r() < 0.4, hut: r() < 0.25, front: front, seed: Math.floor(r() * 997) });
        x += w + (r() < 0.3 ? 2 : 0);
      }
    }
    row(tx + 30, W + M, 7, 15, false);
    row(tx + 16, W + M, 3, 7, true);
    row(-M, tx - 20, 3, 7, true);

    var windows = [];
    L.buildings.forEach(function (b) {
      for (var wy = L.farY - b.h + 2; wy < L.farY - 1; wy += 3) {
        for (var wx = b.x + 1; wx < b.x + b.w - 2; wx += 3) {
          windows.push({ x: wx, y: wy, n: noise(wx, wy + b.seed), front: b.front });
        }
      }
    });
    // Front-row houses cover the back row; drop the hidden windows.
    L.windows = windows.filter(function (w) {
      return w.front || !L.buildings.some(function (b) { return b.front && w.x >= b.x - 1 && w.x <= b.x + b.w && w.y >= L.farY - b.h - 1; });
    });
  }

  function layoutSkyAndRiver(L, r) {
    var W = L.W, H = L.H, k = clamp(W / 243, 0.75, 1.1), i;
    L.stars = [];
    for (i = 0; i < Math.round(W * 0.34); i++) {
      L.stars.push({ x: Math.floor(r() * W), y: Math.floor(Math.pow(r(), 1.3) * L.farY * 0.72), p: r() * 6.3, s: 0.6 + r() * 2.2, big: r() < 0.07 });
    }
    L.glints = [];
    for (i = 0; i < Math.round(W * 0.3); i++) {
      L.glints.push({ x: Math.floor(r() * W), y: L.waterY + 2 + Math.floor(r() * (H - L.waterY - 2)), n: 2 + Math.floor(r() * 4), p: r() * 6.3, s: 0.5 + r() * 1.4 });
    }
    var cl = [[0.06, 0.09, 1.2, 1.1], [0.40, 0.2, 0.7, 0.75], [0.63, 0.07, 1.6, 0.95], [0.84, 0.27, 0.9, 0.7], [0.22, 0.34, 0.5, 0.55]];
    L.clouds = cl.map(function (c, n) { return { x: c[0] * W, y: Math.round(c[1] * H), v: c[2], s: c[3] * k, seed: 31 + n * 17 }; });
  }

  function layout(W, H) {
    var r = rng(1707), L = { W: W, H: H };
    L.farY = Math.round(H * 0.525);
    L.railY = L.farY + 2;
    L.deckY = Math.round(H * 0.672);
    L.waterY = Math.round(H * 0.767);
    L.tx = Math.round(W * (W < 190 ? 0.4 : 0.355));
    layoutHill(L, r);
    layoutTown(L, r);
    layoutSkyAndRiver(L, r);
    L.piers = [];
    for (var px = -M + 2; px < W + M; px += 11) L.piers.push(px);
    return L;
  }

  // ---------- static layers: repainted when the light changes ----------
  function paintSky(g, L, P, body) {
    var W = L.W, H = L.farY + 2, img = g.createImageData(W, H), d = img.data, steps = 18;
    var warm = clamp(1 - body.alt * 2.2, 0, 1) * (body.sun ? 1 : 0);
    var glowCol = [255, 196, 110];
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var b = BAYER[(y % 4) * 4 + (x % 4)];
        var v = clamp(Math.floor(y / L.farY * steps + b) / steps, 0, 1);
        var c = v < 0.55 ? mix(P.top, P.mid, v / 0.55) : mix(P.mid, P.hor, (v - 0.55) / 0.45);
        if (warm > 0) {
          var dx = (x - body.x) / (W * 0.34), dy = (y - body.y) / (L.farY * 0.75);
          var k = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy));
          c = mix(c, glowCol, Math.floor(k * 7 + b) / 7 * warm * 0.65);
        }
        var o = (y * W + x) * 4;
        d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }

  function paintCloud(P, c) {
    var r = rng(c.seed), w = Math.round(38 * c.s), h = Math.round(12 * c.s), cv = makeCanvas(w + 4, h + 4), g = context(cv);
    var blobs = [];
    for (var i = 0; i < 6; i++) {
      var u = i / 5, rad = Math.max(2, Math.round((2 + Math.sin(u * Math.PI) * 4 + r() * 1.5) * c.s));
      blobs.push({ x: Math.round(5 * c.s + u * (w - 10 * c.s)), y: h - Math.round(rad * 0.45), r: rad });
    }
    var floor = h - 1;
    function pass(dx, dy, col) {
      blobs.forEach(function (b) { disc(g, b.x + dx, b.y + dy, b.r, col); });
    }
    pass(0, 0, css(P.cloudSh));
    g.save();
    g.globalCompositeOperation = "source-atop";
    pass(-1, -3, css(P.cloud));
    pass(-3, -6, css(mix(P.cloud, [255, 255, 255], 0.3 * (1 - P.light))));
    g.restore();
    g.clearRect(0, floor + 1, cv.width, cv.height);
    return cv;
  }

  function paintFar(g, L, P) {
    var W = L.W, k = clamp(W / 243, 0.6, 1.3), gx = Math.round(W * 0.83), top = L.farY;
    var col = css(P.far), soft = css(mix(P.far, P.hor, 0.35));
    for (var x = -M; x < W + M; x++) {
      var back = Math.round(9 + 4 * Math.sin(x * 0.034 + 2.2) + 2 * Math.sin(x * 0.11));
      rect(g, x + M, L.farY - back, 1, back, soft);
    }
    for (x = -M; x < W + M; x++) {
      var h = 5 + 2.4 * Math.sin(x * 0.07 + 0.4) + 1.3 * Math.sin(x * 0.19);
      var d = Math.abs(x - gx) / (30 * k);
      if (d < 1) h = Math.max(h, L.farY * 0.36 * Math.pow(Math.cos(d * Math.PI / 2), 0.8));
      h = Math.round(h);
      if (x === gx) top = L.farY - h;
      rect(g, x + M, L.farY - h, 1, h, col);
    }
    // Gandhi Hill stupa: a slim pillar on a stepped base.
    var stone = css(mix(P.far, P.wall, 0.3)), sx = gx + M;
    rect(g, sx - 3, top - 1, 7, 2, stone);
    rect(g, sx - 1, top - 3, 3, 2, stone);
    rect(g, sx, top - 8, 2, 5, stone);
    rect(g, sx, top - 10, 1, 2, stone);
    if (P.light > 0.5) dot(g, sx, top - 11, "#ffd27a");
  }

  function templeMap(P) {
    var night = P.light;
    return {
      w: css(P.wall), G: css(P.gold), g: css(mix(P.gold, P.goldHi, 0.45)), h: css(P.goldHi),
      k: css(mix(mix(P.gate, P.hill, 0.5), [255, 150, 50], night * 0.72))
    };
  }

  function paintHill(g, L, P) {
    var tx = L.tx + M, baseY = L.farY - L.shoulder, walls = [P.city0, P.city1, P.city2, P.city3];
    var base = css(P.hill), shade = css(mix(P.hill, P.deep, 0.36)), lit = css(P.hillHi), half = css(mix(P.hill, P.hillHi, 0.55));
    for (var x = L.hillFrom; x <= L.hillTo; x++) {
      var h = L.hillAt(x);
      if (h <= 0) continue;
      var y = L.farY - h;
      rect(g, x + M, y, 1, h, base);
      // gullies run down the face, ridges catch the light
      var fold = noise(Math.floor((x + h * 0.6) / 4), 3);
      if (fold < 0.3) rect(g, x + M, y + 3, 1, Math.max(0, h - 3), shade);
      else if (fold > 0.82) rect(g, x + M, y + 2, 1, Math.round(h * 0.55), half);
      var rising = L.hillAt(x + 2) - L.hillAt(x - 2);
      rect(g, x + M, y, 1, rising < 0 ? 3 : 2, rising < 0 ? lit : half);
    }
    L.rocks.forEach(function (rk) {
      var h = L.hillAt(rk.x);
      if (h < 7) return;
      var y = L.farY - Math.round(h * rk.f) - 1, x = rk.x + M;
      if (rk.big) {
        rect(g, x + 1, y - 1, rk.w + 1, 1, css(mix(P.rock, P.hor, 0.18)));
        rect(g, x, y, rk.w + 3, 1, css(P.rock));
        rect(g, x, y + 1, rk.w + 3, 1, css(mix(P.rock, P.hill, 0.45)));
        rect(g, x + 1, y + 2, rk.w + 1, 1, shade);
      } else {
        rect(g, x, y, rk.w + 1, 2, css(mix(P.hill, P.leaf, 0.75)));
        rect(g, x, y - 1, Math.max(1, rk.w - 1), 1, css(mix(P.hillHi, P.leafHi, 0.5)));
      }
    });
    L.homes.forEach(function (hm) {
      if (L.hillAt(hm.x) < hm.up + 4) return;
      var y = L.farY - hm.up - 2, x = hm.x + M;
      var c = mix(walls[hm.c], P.hill, 0.3);
      rect(g, x, y, 3, 2, css(c));
      rect(g, x, y - 1, 3, 1, css(mix(c, P.hor, 0.35)));
      dot(g, x + 1, y + 1, css(mix(P.gate, P.deep, 0.4)));
      if (hm.lit < P.light * 0.7) dot(g, x + 1, y + 1, hm.lit < 0.12 ? "#bfe0ff" : "#ffc766");
    });
    // Ghat road: switchbacks up the right flank.
    var road = css(mix(P.rock, P.wall, 0.4));
    ghatRoad(L).forEach(function (pt) {
      dot(g, pt[0] + M, pt[1], road);
      dot(g, pt[0] + M, pt[1] + 1, shade);
    });
    // Steps from the river up to the temple door.
    for (var s = 0; s < L.farY - baseY - 3; s++) {
      rect(g, tx - 2, baseY + 3 + s, 4, 1, css(mix(P.hill, P.wall, s % 2 ? 0.55 : 0.28)));
    }
    paintTemple(g, L, P, tx, baseY);
  }

  function ghatRoad(L) {
    var tx = L.tx, sh = L.shoulder, way = [[tx + 44, L.farY - 1], [tx + 24, L.farY - Math.round(sh * 0.34)],
      [tx + 36, L.farY - Math.round(sh * 0.6)], [tx + 20, L.farY - sh + 2]];
    var pts = [];
    for (var i = 1; i < way.length; i++) {
      var a = way[i - 1], b = way[i], n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      for (var j = 0; j < n; j++) {
        var x = Math.round(a[0] + (b[0] - a[0]) * j / n), y = Math.round(a[1] + (b[1] - a[1]) * j / n);
        if (L.farY - L.hillAt(x) <= y) pts.push([x, y]);
      }
    }
    return pts;
  }

  function paintTemple(g, L, P, tx, baseY) {
    var map = templeMap(P);
    sprite(g, MANDAPAM, map, tx - 19, baseY - MANDAPAM.length - 2);
    sprite(g, VIMANA, map, tx + 9, baseY - VIMANA.length - 2);
    sprite(g, GOPURAM, map, tx - 7, baseY - GOPURAM.length - 2);
    // Red and white striped compound wall, as on temples across Andhra.
    [[-24, 1, 3], [-20, 4, 2], [21, 2, 3], [26, 4, 2], [-27, 5, 2], [13, 5, 2], [-13, 5, 2]].forEach(function (b) {
      disc(g, tx + b[0], baseY + b[1], b[2], css(mix(P.leaf, P.hill, 0.3)));
      rect(g, tx + b[0] - 1, baseY + b[1] - b[2], 2, 1, css(P.leafHi));
    });
    var red = css(mix([176, 62, 44], P.hill, 0.18)), white = css(mix(P.wall, P.hill, 0.08));
    for (var x = tx - 21; x < tx + 21; x++) rect(g, x, baseY - 2, 1, 4, (x - tx + 40) % 4 < 2 ? red : white);
    rect(g, tx - 22, baseY - 3, 44, 1, css(P.gold));
    rect(g, tx - 22, baseY + 2, 44, 1, css(mix(P.rock, P.deep, 0.35)));
    rect(g, tx - 2, baseY - 2, 4, 4, map.k);
  }

  function paintCity(g, L, P) {
    var walls = [P.city0, P.city1, P.city2, P.city3];
    L.buildings.forEach(function (b) {
      var c = b.front ? walls[b.c] : mix(walls[b.c], P.far, 0.13);
      var x = b.x + M, y = L.farY - b.h;
      rect(g, x, y, b.w, b.h, css(c));
      rect(g, x + b.w - 2, y, 2, b.h, css(mix(c, P.deep, 0.3)));
      rect(g, x, y, b.w, 1, css(mix(c, P.hor, 0.4)));
      if (b.hut) {
        rect(g, x + 1, y - 2, 3, 2, css(mix(c, P.deep, 0.15)));
      } else if (b.tank) {
        var tank = css(mix(P.gate, P.deep, 0.5));
        rect(g, x + b.w - 5, y - 3, 3, 2, tank);
        rect(g, x + b.w - 5, y - 1, 1, 1, tank);
        rect(g, x + b.w - 3, y - 1, 1, 1, tank);
      }
    });
    L.windows.forEach(function (w) { rect(g, w.x + M, w.y, 1, 2, css(mix(P.gate, P.deep, 0.35), 0.7)); });
    // the town's overhead water tank
    // shorter on narrow banners so it does not cut across the moon
    var wx = Math.round(L.W * 0.705) + M, wt = L.farY - Math.round((L.W < 190 ? 15 : 21) * L.farY / 47);
    var shell = mix(P.wall, P.far, 0.3);
    rect(g, wx + 1, wt + 5, 1, L.farY - wt - 5, css(mix(shell, P.deep, 0.25)));
    rect(g, wx + 6, wt + 5, 1, L.farY - wt - 5, css(mix(shell, P.deep, 0.4)));
    for (var br = wt + 9; br < L.farY; br += 4) rect(g, wx + 1, br, 6, 1, css(mix(shell, P.deep, 0.3), 0.8));
    rect(g, wx, wt, 8, 5, css(shell));
    rect(g, wx + 6, wt, 2, 5, css(mix(shell, P.deep, 0.25)));
    rect(g, wx + 1, wt - 1, 6, 1, css(mix(shell, P.hor, 0.4)));
    rect(g, wx, wt + 2, 8, 1, css(mix([176, 62, 44], P.deep, P.light * 0.4)));
    // Trees along the bank, in uneven clumps.
    var crown = css(mix(P.leaf, P.city2, 0.08)), tip = css(mix(P.leafHi, P.hor, 0.14));
    for (var x = -M; x < L.W + M;) {
      var n = noise(x, 11), r = 1 + Math.floor(noise(x, 12) * 3);
      if (n > 0.36) {
        var cy = L.farY - r + 1 - (n > 0.86 ? 2 : 0);
        if (n > 0.86) rect(g, x + M, cy, 1, L.farY - cy, crown);
        disc(g, x + M, cy, r, crown);
        rect(g, x + M - 1, cy - r, 2, 1, tip);
        dot(g, x + M - r + 1, cy - r + 1, tip);
      }
      x += 2 + Math.floor(noise(x, 13) * 5);
    }
    rect(g, 0, L.farY, L.W + 2 * M, 1, css(mix(P.bank, P.deckSh, 0.5)));
  }

  function paintRail(g, L, P) {
    var steel = mix(P.deckSh, P.deep, 0.2), pier = css(mix(P.deck, P.deckSh, 0.45));
    var y = L.railY, w = L.W + 2 * M;
    rect(g, 0, y, w, 1, css(mix(P.deck, P.hor, 0.3)));
    rect(g, 0, y + 1, w, 2, css(steel));
    for (var x = 1; x < w; x += 4) dot(g, x, y + 2, css(mix(steel, P.deckHi, 0.45)));
    rect(g, 0, y + 3, w, 1, css(mix(steel, P.deep, 0.35)));
    for (x = 7; x < w; x += 22) {
      rect(g, x - 1, y + 3, 6, 1, pier);
      rect(g, x, y + 4, 4, 4, pier);
      rect(g, x + 3, y + 4, 1, 4, css(P.deckSh));
      rect(g, x - 1, y + 8, 6, 1, css(P.deep, 0.35));
    }
  }

  function paintBarrage(g, L, P) {
    var y = L.deckY, w = L.W + 2 * M, bottom = L.waterY;
    var gateTop = y + 3, gateH = bottom - gateTop;
    var gate = mix(P.gate, P.city1, 0.34), rib = mix(gate, P.deckHi, 0.25);
    rect(g, 0, gateTop, w, gateH, css(gate));
    for (var gy = gateTop + 2; gy < bottom; gy += 2) rect(g, 0, gy, w, 1, css(rib, 0.55));
    rect(g, 0, gateTop, w, 1, css(mix(P.gate, P.deep, 0.5)));
    rect(g, 0, y, w, 1, css(P.deckHi));
    rect(g, 0, y + 1, w, 1, css(P.deck));
    rect(g, 0, y + 2, w, 1, css(P.deckSh));
    L.piers.forEach(function (px) {
      var x = px + M;
      dot(g, x - 1, gateTop, css(P.deck));
      dot(g, x + 3, gateTop, css(P.deck));
      rect(g, x + 3, gateTop + 1, 1, gateH - 1, css(P.gate, 0.6));
      rect(g, x, y + 2, 1, bottom - y - 1, css(P.deckHi));
      rect(g, x + 1, y + 2, 1, bottom - y - 1, css(P.deck));
      rect(g, x + 2, y + 2, 1, bottom - y - 1, css(P.deckSh));
      rect(g, x - 1, bottom - 2, 5, 2, css(P.deck));
      rect(g, x + 2, bottom - 2, 2, 2, css(P.deckSh));
      rect(g, x - 1, bottom - 2, 1, 1, css(P.deckHi));
    });
    rect(g, 0, bottom, w, 1, css(mix(P.deep, P.deckSh, 0.35), 0.8));
  }

  // Hoist frames and lamp posts stand in front of the traffic.
  function paintHoists(g, L, P) {
    var y = L.deckY, steel = css(mix(P.deck, P.leaf, 0.3)), dark = css(mix(P.deckSh, P.leaf, 0.2));
    L.piers.forEach(function (px, i) {
      var x = px + M;
      rect(g, x, y - 3, 1, 3, steel);
      rect(g, x + 2, y - 3, 1, 3, dark);
      rect(g, x, y - 4, 3, 1, css(P.deckHi));
      if (i % 2) rect(g, x + 1, y - 6, 1, 2, dark);
    });
    for (var x = 0; x < L.W + 2 * M; x += 3) rect(g, x, y - 1, 1, 1, css(P.deckHi, 0.7));
  }

  function bankHeight(L, x) {
    var W = L.W, k = L.H / 87;
    var right = clamp((x - W * 0.73) / (W * 0.2), 0, 1), left = clamp((W * 0.2 - x) / (W * 0.12), 0, 1);
    var t = Math.max(right, left);
    return t <= 0 ? 0 : Math.round((1 + Math.sin(t * Math.PI / 2) * 9 + (noise(Math.floor(x / 4), 5) - 0.5) * 2) * k);
  }

  function paintBank(g, L, P) {
    for (var x = -M; x < L.W + M; x++) {
      var h = bankHeight(L, x);
      if (h <= 0) continue;
      var y = L.H - h;
      rect(g, x + M, y, 1, h, css(P.bank));
      dot(g, x + M, y, css(P.leafHi));
      dot(g, x + M, y + 1, css(P.leaf));
      if (noise(x, 21) < 0.22) rect(g, x + M, y - 2, 1, 2, css(P.leafHi));
      if (noise(x, 23) < 0.12) rect(g, x + M, y - 1, 1, 1, css(P.leaf));
      if (noise(x, 25) < 0.14) dot(g, x + M, y + 3 + Math.floor(noise(x, 26) * 5), css(P.leaf));
    }
    // Ghat steps down to the water.
    var sx = Math.round(L.W * 0.765) + M;
    for (var s = 0; s < 4; s++) {
      rect(g, sx + s * 3, L.H - 2 - s * 2, 14 - s * 2, 1, css(mix(P.bank, P.deckHi, 0.55)));
      rect(g, sx + s * 3, L.H - 1 - s * 2, 14 - s * 2, 1, css(mix(P.bank, P.deckSh, 0.5)));
    }
  }

  // ---------- living things ----------
  function palm(g, P, x, y, h, lean, t, phase) {
    var trunk = css(mix(P.bank, P.deep, 0.3)), ring = css(mix(P.bank, P.rock, 0.55));
    for (var i = 0; i <= h; i++) {
      var u = i / h, tx = Math.round(x + lean * u * u);
      rect(g, tx, y - i, u < 0.6 ? 2 : 1, 1, i % 3 === 0 ? ring : trunk);
    }
    var cx = Math.round(x + lean), cy = y - h, size = h / 36;
    // [direction x, direction y, length, lit side]
    var fronds = [[-0.8, 0.35, 11, 0], [0.85, 0.4, 11, 0], [0.05, -0.95, 9, 1], [-1, -0.2, 15, 0], [1, -0.15, 15, 0], [-0.65, -0.75, 13, 1], [0.7, -0.72, 13, 1]];
    fronds.forEach(function (f, n) {
      var len = f[2] * size, sway = Math.sin(t * 1.25 + phase + n * 0.9), steps = Math.ceil(len * 2);
      var col = css(f[3] ? P.leafHi : P.leaf);
      for (var s = 1; s <= steps; s++) {
        var u = s / steps;
        var px = Math.round(cx + f[0] * len * u + sway * u * u * 1.4);
        var py = Math.round(cy + f[1] * len * u + u * u * len * 0.62 + sway * u * 0.5);
        var blade = Math.round(Math.sin(Math.PI * (0.12 + u * 0.88)) * 2.6 * Math.min(1.1, size));
        if (px % 2 === 0) blade = Math.max(0, blade - 1);
        rect(g, px, py, 1, 1 + blade, col);
        if (f[3] && u < 0.8) dot(g, px, py, css(mix(P.leafHi, P.goldHi, 0.25)));
      }
    });
    var nut = css(mix(P.bank, P.gold, 0.4));
    rect(g, cx - 1, cy, 2, 2, nut);
    rect(g, cx + 1, cy + 1, 2, 2, trunk);
  }

  // Palmyra (toddy) palm: straight trunk, round fan crown.
  function palmyra(g, P, x, y, h, t) {
    var trunk = css(mix(P.bank, P.deep, 0.3));
    rect(g, x, y - h, 2, h, trunk);
    for (var i = 2; i < h; i += 3) dot(g, x, y - i, css(mix(P.bank, P.rock, 0.4)));
    var cx = x, cy = y - h - 2, R = Math.max(4, Math.round(h * 0.24));
    for (var a = 0; a < 14; a++) {
      var ang = a / 14 * Math.PI * 2 + Math.sin(t * 0.9 + a) * 0.06, len = R + (a % 2 ? 1 : 0);
      for (var s = 1; s <= len; s++) {
        dot(g, Math.round(cx + Math.cos(ang) * s), Math.round(cy + Math.sin(ang) * s * 0.85), css(a % 2 ? P.leafHi : P.leaf));
      }
    }
    disc(g, cx, cy, 2, css(P.leaf));
  }

  function create(env) {
    var out = context(env.canvas), cssW = env.width, dpr = env.dpr;
    env.canvas.style.imageRendering = "pixelated"; // stays crisp on screens above 2x
    env.canvas.style.touchAction = "pan-y";
    var S, W, H, L, offX, offY, art, ag, above, bg, layers, clouds, P, body, key = null;
    var clock = 8, pending = 0, pointerX = 0, lean = 0, press = null;
    var ripples = [], kites = [], rockets = [], diyas = [];
    var train = { x: null, wait: 1.2 }, fish = { wait: 5, jump: null }, nextBurst = 3.5, star = { wait: 6, at: null };

    function size() {
      S = Math.max(2, Math.round((cssW < 560 ? 2.5 : 3) * dpr));
      var cw = env.canvas.width, ch = env.canvas.height;
      W = Math.max(64, Math.ceil(cw / S)); H = Math.max(48, Math.ceil(ch / S));
      offX = Math.floor((cw - W * S) / 2); offY = ch - H * S;
      L = layout(W, H);
      art = makeCanvas(W, H); ag = context(art);
      above = makeCanvas(W, L.waterY); bg = context(above);
      layers = {};
      ["sky", "far", "hill", "city", "rail", "barrage", "hoists", "bank"].forEach(function (n) {
        layers[n] = makeCanvas(n === "sky" ? W : W + 2 * M, H);
      });
      key = null;
      ripples = []; kites = []; rockets = []; diyas = [];
      train = { x: null, wait: 1.2 };
    }

    function refresh() {
      var hour = TL.hourIST(), k = Math.round(hour * 30);
      if (k === key) return;
      key = k;
      P = paletteAt(hour);
      body = skyBody(hour, L);
      var painters = { sky: paintSky, far: paintFar, hill: paintHill, city: paintCity, rail: paintRail, barrage: paintBarrage, hoists: paintHoists, bank: paintBank };
      Object.keys(painters).forEach(function (n) {
        var g = context(layers[n]);
        g.clearRect(0, 0, layers[n].width, layers[n].height);
        painters[n](g, L, P, body);
      });
      clouds = L.clouds.map(function (c) { return paintCloud(P, c); });
    }

    function isNight() { return P.light > 0.6; }
    function shift(depth) { return Math.round(-lean * depth); }
    function layer(name, depth) { bg.drawImage(layers[name], shift(depth) - M, 0); }

    // ----- sky -----
    function drawStars(t, still) {
      if (P.stars <= 0.02) return;
      L.stars.forEach(function (s) {
        var a = P.stars * (still ? 0.8 : 0.55 + 0.45 * Math.sin(t * s.s + s.p));
        dot(bg, s.x, s.y, "rgba(226,232,255," + a.toFixed(2) + ")");
        if (s.big) {
          var soft = "rgba(226,232,255," + (a * 0.35).toFixed(2) + ")";
          rect(bg, s.x - 1, s.y, 3, 1, soft);
          rect(bg, s.x, s.y - 1, 1, 3, soft);
        }
      });
      var at = star.at;
      if (at && !still) {
        for (var i = 0; i < 9; i++) {
          dot(bg, Math.round(at.x - i * 2 + at.age * 70), Math.round(at.y - i + at.age * 35), "rgba(255,255,255," + (P.stars * (1 - i / 9) * (1 - at.age / 0.8)).toFixed(2) + ")");
        }
      }
    }

    function drawBody() {
      var r = W < 190 ? 4 : 5, x = body.x, y = body.y;
      var col = body.sun ? mix([255, 150, 74], [255, 246, 200], clamp(body.alt * 1.5, 0, 1)) : [244, 241, 220];
      if (!body.sun && P.light < 0.5) return;
      disc(bg, x, y, r + 6, css(col, 0.07));
      disc(bg, x, y, r + 3, css(col, 0.13));
      disc(bg, x, y, r + 1, css(col, 0.22));
      disc(bg, x, y, r, css(col));
      if (body.sun) {
        disc(bg, x - 1, y - 1, r - 2, css(mix(col, [255, 255, 255], 0.45)));
      } else {
        var crater = css(mix(col, P.mid, 0.22));
        rect(bg, x - 2, y - 2, 2, 2, crater);
        rect(bg, x + 1, y + 1, 2, 1, crater);
        dot(bg, x - 1, y + 2, crater);
        dot(bg, x + 2, y - 2, crater);
      }
    }

    function drawClouds(t) {
      L.clouds.forEach(function (c, i) {
        var cv = clouds[i], span = W + cv.width + 20;
        var x = mod(c.x + t * c.v * 1.3 + cv.width, span) - cv.width;
        bg.globalAlpha = 0.93 - P.light * 0.4;
        bg.drawImage(cv, Math.round(x) + shift(0.8), c.y);
      });
      bg.globalAlpha = 1;
    }

    function drawBirds(t) {
      if (P.light > 0.5) return;
      var x = mod(t * 7.5 + W * 0.42, W + 120) - 40, y = Math.round(H * (W < 190 ? 0.27 : 0.2) + Math.sin(t * 0.5) * 3);
      var col = css(mix(P.deep, [10, 16, 30], 0.5), 0.85);
      [[0, 0], [-7, 3], [-6, -4], [-14, 6], [-13, -7], [-21, 8]].forEach(function (o, i) {
        var bx = Math.round(x + o[0]), by = y + o[1] + Math.round(Math.sin(t * 1.7 + i) * 1);
        var up = Math.sin(t * 7 + i * 1.3) > 0;
        rect(bg, bx - 1, by, 3, 1, col);
        dot(bg, bx - 2, by + (up ? -1 : 1), col);
        dot(bg, bx + 2, by + (up ? -1 : 1), col);
      });
    }

    function drawKite(k, t) {
      var age = t - k.born, rise = clamp(age / 1.1, 0, 1), e = 1 - Math.pow(1 - rise, 3);
      var leave = Math.max(0, age - k.life), ax = Math.round(W * 0.86) + shift(5), ay = H - 8;
      var x = Math.round(ax + (k.x - ax) * e + Math.sin(t * 1.1 + k.p) * 5 * e + leave * 14);
      var y = Math.round(ay + (k.y - ay) * e + Math.sin(t * 1.9 + k.p) * 2.5 * e - leave * leave * 9);
      var n = Math.max(Math.abs(ax - x), Math.abs(ay - y));
      if (!leave) {
        for (var i = 4; i < n; i += 2) {
          var u = i / n;
          dot(ag, Math.round(x + (ax - x) * u), Math.round(y + (ay - y) * u + Math.sin(u * Math.PI) * 5), "rgba(255,255,255,0.28)");
        }
      }
      var halves = [0, 1, 2, 3, 3, 2, 1, 0];
      halves.forEach(function (half, row) {
        var yy = y - 3 + row;
        rect(ag, x - half, yy, half, 1, row < 4 ? k.a : k.b);
        rect(ag, x + 1, yy, half, 1, row < 4 ? k.b : k.a);
        dot(ag, x, yy, "rgba(20,16,30,0.75)");
      });
      rect(ag, x - 3, y, 7, 1, "rgba(20,16,30,0.45)");
      for (var s = 1; s <= 10; s++) {
        var tx = Math.round(x + Math.sin(t * 6 - s * 0.75 + k.p) * (0.4 + s * 0.17) - s * 0.45);
        dot(ag, tx, y + 4 + s, s % 3 === 0 ? k.b : k.a);
        if (s % 4 === 0) { dot(ag, tx - 1, y + 4 + s, k.a); dot(ag, tx + 1, y + 4 + s, k.a); }
      }
    }

    function drawKites(t, still) {
      // one neighbour's kite is always up in daylight
      if (P.light <= 0.6) drawKite({ x: Math.round(W * 0.66), y: Math.round(H * (W < 190 ? 0.26 : 0.19)), born: -20, life: 1e9, p: 1.3, a: "#ff5a5f", b: "#ffd23f" }, t);
      if (!still) kites.forEach(function (k) { drawKite(k, t); });
    }

    function burstPoint(f, i, age) {
      var inner = i % 3 === 0;
      var ang = i / f.n * Math.PI * 2 * (inner ? 3 : 1) + noise(i, f.seed) * 0.22;
      var sp = (inner ? 0.52 : 1) * (0.86 + noise(f.seed, i) * 0.22) * f.r;
      var ease = 1 - Math.exp(-age * 3.6);
      return [Math.round(f.x + Math.cos(ang) * sp * ease), Math.round(f.y + Math.sin(ang) * sp * ease + age * age * 3.6)];
    }

    function burstFade(age) { return clamp(age < 0.9 ? 1 : 1 - (age - 0.9) / 0.8, 0, 1); }

    function drawFireworks() {
      bg.globalCompositeOperation = "lighter";
      rockets.forEach(function (f) {
        if (f.age < f.rise) {
          var u = f.age / f.rise, e = 1 - (1 - u) * (1 - u), y = Math.round(L.deckY - 8 + (f.y - L.deckY + 8) * e);
          rect(bg, f.x, y, 1, 2, "#fff3c0");
          rect(bg, f.x, y + 2, 1, 4, "rgba(255,190,90,0.6)");
          dot(bg, f.x + (Math.floor(f.age * 30) % 2 ? 1 : -1), y + 5, "rgba(255,190,90,0.45)");
          return;
        }
        var age = f.age - f.rise, fade = burstFade(age);
        if (age < 0.45) {
          var flash = 1 - age / 0.45;
          disc(bg, f.x, f.y, 3, css([255, 255, 255], 0.7 * flash));
          disc(bg, f.x, f.y, 8, css(f.a, 0.3 * flash));
          rect(bg, 0, 0, W, L.farY, css(f.a, 0.08 * flash));
        }
        for (var i = 0; i < f.n; i++) {
          if (age > 1.05 && noise(i, Math.floor(age * 14)) < 0.3) continue;
          var col = i % 3 === 0 ? f.b : f.a;
          for (var tail = 3; tail >= 1; tail--) {
            var q = burstPoint(f, i, Math.max(0, age - tail * 0.06));
            dot(bg, q[0], q[1], css(col, fade * (0.62 - tail * 0.14)));
          }
          var p = burstPoint(f, i, age);
          rect(bg, p[0], p[1], 1, 1, css(mix(col, [255, 255, 255], age < 0.5 ? 0.5 : 0.1), fade));
          if (age < 0.9) glow(bg, p[0], p[1], col, fade * 0.85);
        }
      });
      bg.globalCompositeOperation = "source-over";
    }

    // their light on the river
    function drawFireworkShine() {
      rockets.forEach(function (f) {
        var age = f.age - f.rise;
        if (age < 0) return;
        var fade = burstFade(age);
        ag.globalCompositeOperation = "lighter";
        for (var i = 0; i < f.n; i++) {
          var p = burstPoint(f, i, age), y = Math.round(L.waterY + 1 + (L.farY - p[1]) * 0.5);
          if (y > L.waterY && y < H) rect(ag, p[0] + Math.round(Math.sin(y * 2 + age * 9)), y, 2, 1, css(i % 3 === 0 ? f.b : f.a, 0.55 * fade));
        }
        if (age < 0.5) rect(ag, 0, L.waterY, W, H - L.waterY, css(f.a, 0.1 * (1 - age / 0.5)));
        ag.globalCompositeOperation = "source-over";
      });
    }

    // ----- land, bridges and traffic -----
    function drawTempleLife(t, still) {
      var x = L.tx + shift(1.8), base = L.farY - L.shoulder;
      // saffron pennant beside the tower
      var fx = x + 8, top = base - 20;
      rect(bg, fx, top, 1, 10, css(mix(P.deckSh, P.gold, 0.35)));
      for (var i = 0; i < 5; i++) {
        var wave = still ? 0 : Math.round(Math.sin(t * 5 - i * 0.9) * 0.8);
        rect(bg, fx + 1 + i, top + wave + Math.floor(i / 2), 1, Math.max(1, 3 - Math.floor(i / 1.8)), css(mix([255, 128, 28], P.hill, 0.12)));
      }
      if (P.light <= 0.05) return;
      var a = P.light;
      bg.globalCompositeOperation = "lighter";
      disc(bg, x, base - 9, 20, "rgba(255,150,40," + (0.055 * a) + ")");
      disc(bg, x, base - 9, 13, "rgba(255,160,50," + (0.065 * a) + ")");
      var bulbs = [[0, -22], [-3, -19], [3, -19], [-4, -15], [4, -15], [-5, -12], [5, -12], [-6, -9], [6, -9], [-7, -6], [7, -6], [-19, -8], [-14, -8], [-9, -8], [13, -12], [17, -6]];
      bulbs.forEach(function (b, i) {
        var f = still ? 1 : 0.65 + 0.35 * Math.sin(t * 2.6 + i * 2.1);
        dot(bg, x + b[0], base + b[1], "rgba(255,232,160," + (a * f) + ")");
      });
      for (var lx = -20; lx <= 20; lx += 5) glow(bg, x + lx, base + 1, [255, 180, 70], a);
      // lamps up the ghat road
      ghatRoad(L).forEach(function (pt, i) {
        if (i % 4 === 0) {
          dot(bg, pt[0] + shift(1.8), pt[1] - 1, "rgba(255,210,120," + a + ")");
          glow(bg, pt[0] + shift(1.8), pt[1] - 1, [255, 170, 60], a * 0.8);
        }
      });
      bg.globalCompositeOperation = "source-over";
    }

    function drawWindows(t) {
      if (P.light <= 0.05) return;
      var off = shift(2), beat = Math.floor(t / 2.5);
      L.windows.forEach(function (w) {
        var n = w.n;
        if (noise(w.x + beat, w.y) < 0.025) n = 1 - n;
        if (n > 0.5 * P.light) return;
        var col = n < 0.09 ? "rgba(170,215,255," : n < 0.3 ? "rgba(255,196,96," : "rgba(255,166,74,";
        rect(bg, w.x + off, w.y, 1, 2, col + Math.min(1, P.light * 1.1) + ")");
      });
    }

    function drawTrain(still) {
      var x = still ? Math.round(W * 0.74) : train.x;
      if (x === null) return;
      var y = L.railY - 7, off = shift(2.4), night = P.light > 0.4;
      var map = {
        o: css(mix([214, 84, 52], P.deep, P.light * 0.35)), c: css(mix([236, 222, 190], P.deep, P.light * 0.45)),
        w: night ? "#ffe39a" : "#27415e", k: css(mix([34, 34, 44], P.deep, 0.3))
      };
      var coach = { b: css(mix([44, 94, 168], P.deep, P.light * 0.3)), c: map.c, w: night ? "#ffd57a" : "#dcecf5", k: map.k };
      var head = Math.round(x) + off;
      sprite(bg, LOCO, map, head, y);
      for (var i = 0; i < 7; i++) {
        var cx = head - 15 * (i + 1);
        sprite(bg, COACH, coach, cx, y + 2);
        rect(bg, cx + 14, y + 4, 1, 1, map.k);
      }
      if (night) {
        bg.globalCompositeOperation = "lighter";
        for (var s = 0; s < 14; s++) rect(bg, head + 12 + s, y + 4 - Math.floor(s / 5), 1, 1 + Math.floor(s / 3), "rgba(255,230,160," + (0.3 * (1 - s / 14)) + ")");
        bg.globalCompositeOperation = "source-over";
      }
    }

    function drawTraffic(t) {
      var night = P.light > 0.4, y = L.deckY, off = shift(3);
      var fleet = [
        { s: BUS, v: 7, at: 0.58, dir: 1, o: [196, 58, 48] },
        { s: AUTO, v: 9.5, at: 0.24, dir: -1, o: [240, 190, 40] },
        { s: VAN, v: 11, at: 0.9, dir: 1, o: [232, 232, 236] },
        { s: AUTO, v: 8, at: 0.76, dir: -1, o: [240, 190, 40] }
      ];
      if (W < 190) fleet = fleet.slice(0, 3);
      fleet.forEach(function (v) {
        var span = W + 90, x = Math.round(mod(v.at * span + t * v.v * v.dir, span) - 45) + off;
        var w = v.s[0].length, top = y - v.s.length + 1;
        var rows = v.dir > 0 ? v.s : v.s.map(function (row) { return row.split("").reverse().join(""); });
        sprite(bg, rows, {
          o: css(mix(v.o, P.deep, P.light * 0.3)), y: css(mix([244, 190, 36], P.deep, P.light * 0.25)),
          w: night ? "#ffdf95" : "#b9dcf0", k: "#15151c"
        }, x, top);
        if (night) {
          var hx = v.dir > 0 ? x + w : x - 1;
          dot(bg, hx, y - 2, "#fff4c8");
          for (var s = 1; s < 9; s++) rect(bg, hx + s * v.dir, y - 2, 1, 2, "rgba(255,236,170," + (0.26 * (1 - s / 9)) + ")");
          dot(bg, v.dir > 0 ? x - 1 : x + w, y - 2, "#ff5a4a");
        }
      });
    }

    function lampPositions() {
      var off = shift(3);
      return L.piers.filter(function (p, i) { return i % 2; }).map(function (p) { return p + 1 + off; });
    }

    function drawBarrageLights(t, still) {
      if (P.light <= 0.05) return;
      var a = P.light, y = L.deckY, off = shift(3);
      bg.globalCompositeOperation = "lighter";
      // coloured gate lighting, drifting slowly along the barrage
      var hues = [[255, 140, 40], [255, 214, 150], [70, 210, 150], [90, 150, 255]];
      L.piers.forEach(function (px, i) {
        var pos = mod(i * 0.22 - (still ? 0 : t * 0.12), hues.length), k = Math.floor(pos);
        var c = mix(hues[k], hues[(k + 1) % hues.length], pos - k);
        rect(bg, px + 4 + off, y + 3, 6, 1, css(c, 0.5 * a));
        rect(bg, px + 4 + off, y + 4, 6, 1, css(c, 0.2 * a));
        rect(bg, px + 5 + off, y + 5, 4, 1, css(c, 0.09 * a));
      });
      lampPositions().forEach(function (x) {
        dot(bg, x, y - 6, "rgba(255,226,150," + a + ")");
        glow(bg, x, y - 6, [255, 180, 70], a * 1.3);
        rect(bg, x - 3, y, 7, 1, "rgba(255,180,80," + (0.34 * a) + ")");
        rect(bg, x - 2, y + 1, 5, 1, "rgba(255,170,70," + (0.22 * a) + ")");
        rect(bg, x - 1, y + 3, 3, L.waterY - y - 4, "rgba(255,170,70," + (0.12 * a) + ")");
      });
      bg.globalCompositeOperation = "source-over";
    }

    // ----- water -----
    function reflectRow(y, src, off) {
      ag.drawImage(above, 0, src, W, 1, off, y, W, 1);
      if (off > 0) ag.drawImage(above, 0, src, 1, 1, 0, y, off, 1);
      else if (off < 0) ag.drawImage(above, W - 1, src, 1, 1, W + off, y, -off, 1);
    }

    function drawFarWater(t) {
      for (var y = L.farY + 1; y < L.deckY + 3; y++) {
        var d = y - L.farY;
        rect(bg, 0, y, W, 1, css(mix(P.water, P.hor, 0.18)));
        var src = Math.max(0, L.farY - 1 - Math.floor(d * 1.3)), wob = Math.round(Math.sin(y * 2.1 + t * 1.5));
        bg.globalAlpha = 0.5;
        bg.drawImage(layers.hill, 0, src, W + 2 * M, 1, shift(1.8) - M + wob, y, W + 2 * M, 1);
        bg.drawImage(layers.city, 0, src, W + 2 * M, 1, shift(2) - M + wob, y, W + 2 * M, 1);
        bg.globalAlpha = 1;
        rect(bg, 0, y, W, 1, css(P.water, 0.3));
      }
      if (P.light > 0.3) {
        var beat = Math.floor(t * 4);
        L.windows.forEach(function (w, i) {
          if (i % 3 || w.n > 0.5 * P.light) return;
          for (var y = L.railY + 5; y < L.deckY - 2; y += 2) {
            if (noise(w.x + y, beat) > 0.35) dot(bg, w.x + shift(2) + Math.round(Math.sin(y + t * 2 + i) * 0.6), y, "rgba(255,184,88," + (0.6 * P.light) + ")");
          }
        });
      }
      for (var x = 3; x < W; x += 13) {
        var gy = L.farY + 2 + (x * 7) % 6;
        rect(bg, x + Math.round(Math.sin(t * 0.8 + x) * 2), gy, 3, 1, css(mix(P.hor, [255, 255, 255], 0.25), 0.3));
      }
    }

    function drawRiver(t, still) {
      var depth = H - L.waterY;
      for (var y = L.waterY; y < H; y++) {
        var d = y - L.waterY, u = d / depth;
        var wob = Math.sin(y * 1.9 + t * 1.7) * Math.min(1.8, 0.35 + d * 0.09) + Math.sin(y * 0.7 - t * 0.9) * 0.6;
        reflectRow(y, Math.max(0, L.waterY - 1 - Math.floor(d * 1.45)), Math.round(wob));
        rect(ag, 0, y, W, 1, css(mix(P.water, P.deep, u), 0.46 + 0.38 * u));
        if (d % 4 === 3) rect(ag, 0, y, W, 1, css(P.deep, 0.14));
      }
      var pale = mix(P.hor, [255, 255, 255], 0.35);
      L.glints.forEach(function (gl) {
        var a = still ? 0.6 : Math.sin(t * gl.s + gl.p);
        if (a > 0.1) rect(ag, gl.x + Math.round(Math.sin(t * 0.4 + gl.p) * 2), gl.y, gl.n, 1, css(pale, a * (0.36 - P.light * 0.18)));
      });
    }

    function drawGlitter(t) {
      if (!body.sun && P.light < 0.5) return;
      var col = body.sun ? mix([255, 170, 80], [255, 250, 220], clamp(body.alt * 1.4, 0, 1)) : [228, 232, 255];
      var x = body.x, beat = Math.floor(t * 4), strength = body.sun ? 0.55 + (1 - body.alt) * 0.35 : 0.65;
      for (var y = L.waterY + 1; y < H; y++) {
        var d = y - L.waterY, spread = 1.5 + d * 0.32;
        for (var i = 0; i < 2; i++) {
          var n = noise(y * 3 + i, beat + i * 17);
          if (n < 0.28) continue;
          var len = 1 + Math.floor(noise(y, beat + i) * 3);
          rect(ag, Math.round(x + (noise(y + i * 9, beat) - 0.5) * 2 * spread), y, len, 1, css(col, strength * n));
        }
      }
    }

    function drawStreaks(t) {
      if (P.light <= 0.1) return;
      var a = P.light, beat = Math.floor(t * 5);
      ag.globalCompositeOperation = "lighter";
      lampPositions().forEach(function (x) {
        var reach = H - L.waterY;
        for (var d = 1; d < reach; d++) {
          if (noise(x + d, beat + d * 3) < 0.16) continue;
          var sway = Math.round(Math.sin(d * 1.1 + t * 2.6 + x) * (0.3 + d * 0.07)), wide = d % 3 === 0 ? 4 : d % 3 === 1 ? 2 : 1;
          rect(ag, x - (wide >> 1) + sway, L.waterY + d, wide, 1, "rgba(255,178,70," + (a * 0.9 * (1 - d / reach * 0.75)) + ")");
        }
      });
      // the temple's gold, broken up on the water
      var tx = L.tx + shift(1.8);
      for (var y = L.waterY + 2; y < H; y += 2) {
        var u = (y - L.waterY) / (H - L.waterY);
        for (var i = 0; i < 4; i++) {
          var off = Math.round((noise(y + i, beat) - 0.5) * 18);
          rect(ag, tx + off, y, 2 + Math.floor(noise(y, i + beat) * 4), 1, "rgba(255,190,64," + (a * 0.6 * (1 - u * 0.55)) + ")");
        }
      }
      ag.globalCompositeOperation = "source-over";
    }

    function drawFoam(t) {
      var off = shift(3), white = mix(P.hor, [255, 255, 255], 0.6 - P.light * 0.4);
      [3, 4, 9, 14, 15, 19].forEach(function (i) {
        var px = L.piers[i];
        if (px === undefined) return;
        var x0 = px + 3 + off;
        for (var x = 0; x < 8; x++) {
          var n = noise(x + i * 11, Math.floor(t * 9));
          rect(ag, x0 + x, L.waterY - 3 + Math.floor(n * 2), 1, 3, css(white, 0.3 + n * 0.45));
          if (n > 0.55) dot(ag, x0 + x, L.waterY + 1 + Math.floor(n * 3), css(white, 0.55));
        }
      });
    }

    function ring(x, y, r, col) {
      var steps = Math.max(8, Math.round(r * 5));
      ag.fillStyle = col;
      for (var i = 0; i < steps; i++) {
        var a = i / steps * Math.PI * 2, py = Math.round(y + Math.sin(a) * r * 0.36);
        if (py > L.waterY && py < H) ag.fillRect(Math.round(x + Math.cos(a) * r), py, 1, 1);
      }
    }

    function drawRipples() {
      var col = mix(P.hor, [255, 255, 255], 0.55);
      ripples.forEach(function (rp) {
        for (var i = 0; i < 3; i++) {
          var age = rp.age - i * 0.22;
          if (age <= 0) continue;
          var a = clamp(1 - age / 1.5, 0, 1) * (rp.soft ? 0.5 : 0.9);
          ring(rp.x, rp.y, 1.5 + age * (rp.soft ? 7 : 12), css(col, a));
        }
      });
    }

    function drawDiya(x, y, t, seed) {
      var flick = Math.sin(t * 11 + seed) > 0.2 ? 1 : 0;
      ag.globalCompositeOperation = "lighter";
      disc(ag, x, y - 1, 4, "rgba(255,150,40,0.13)");
      for (var d = 1; d < 5; d++) if (noise(seed + d, Math.floor(t * 6)) > 0.3) dot(ag, x + (d % 2), y + d + 1, "rgba(255,170,60," + (0.6 - d * 0.11) + ")");
      ag.globalCompositeOperation = "source-over";
      rect(ag, x - 2, y, 5, 1, "#b0582c");
      rect(ag, x - 1, y + 1, 3, 1, "#7a3718");
      rect(ag, x, y - 2 - flick, 1, 1 + flick, "#ffd45e");
      dot(ag, x, y - 1, "#fff3c4");
    }

    function ambientDiyas(t) {
      if (!isNight()) return;
      [[0.5, 0.62], [0.6, 0.3], [0.41, 0.84]].forEach(function (d, i) {
        var x = Math.round(mod(d[0] * W - t * 0.8, W + 20) - 10);
        var y = Math.round(L.waterY + 3 + d[1] * (H - L.waterY - 6) + Math.sin(t * 1.3 + i) * 0.6);
        drawDiya(x, y, t, i * 37 + 5);
      });
    }

    function boat(rows, map, x, y, t) {
      var h = rows.length, w = rows[0].length, top = y - h;
      ag.globalAlpha = 0.24;
      for (var r = 0; r < 6; r++) {
        var yy = y + r;
        if (yy >= H) break;
        sprite(ag, [rows[h - 1 - r]], map, x + Math.round(Math.sin(yy * 1.9 + t * 1.7)), yy);
      }
      ag.globalAlpha = 1;
      sprite(ag, rows, map, x, top);
      var foam = css(mix(P.hor, [255, 255, 255], 0.4), 0.55);
      rect(ag, x - 2, y, 4, 1, foam);
      rect(ag, x + w - 2, y, 5, 1, foam);
      if (isNight()) {
        var lx = x + Math.floor(w * 0.72), ly = top + 3;
        ag.globalCompositeOperation = "lighter";
        disc(ag, lx, ly, 4, "rgba(255,160,50,0.16)");
        ag.globalCompositeOperation = "source-over";
        rect(ag, lx, ly - 1, 1, 2, "#ffd972");
        for (var d = 1; d < 7; d += 2) rect(ag, lx - 1, y + d, 3, 1, "rgba(255,185,80," + (0.55 - d * 0.07) + ")");
      }
    }

    function drawBoats(t) {
      var dim = P.light * 0.5;
      function tone(c) { return css(mix(c, P.deep, dim)); }
      var coracle = { p: tone([232, 120, 44]), s: tone([150, 98, 68]), c: tone([238, 236, 228]), o: tone([96, 64, 40]), r: tone([46, 32, 24]), b: tone([104, 70, 40]), B: tone([156, 112, 62]) };
      var wood = { p: tone([220, 62, 54]), s: coracle.s, c: tone([64, 128, 190]), o: coracle.o, m: tone([214, 168, 82]), M: tone([178, 128, 58]), r: tone([186, 70, 48]), b: tone([74, 46, 30]) };
      var depth = H - L.waterY, span = W + 60;
      function at(start, speed) { return Math.round(mod(start * W - t * speed + 30, span) - 30); }
      function bob(p) { return Math.round(Math.sin(t * 1.4 + p) * 0.55); }
      boat(BOAT, wood, at(0.43, 1.5) + shift(3.5), L.waterY + Math.round(depth * 0.56) + bob(1), t);
      boat(CORACLE, coracle, at(0.655, 0.9) + shift(4), L.waterY + Math.round(depth * 0.84) + bob(2.4), t);
      boat(CORACLE.slice(1), coracle, at(0.76, 1.2) + shift(3.2), L.waterY + Math.round(depth * 0.45) + bob(4), t);
    }

    function drawFish() {
      var j = fish.jump;
      if (!j) return;
      var u = j.age / 0.8, x = Math.round(j.x + u * 10), y = Math.round(j.y - Math.sin(u * Math.PI) * 8);
      var silver = css(mix([214, 230, 240], P.deep, P.light * 0.35));
      var tilt = u < 0.4 ? -1 : u > 0.6 ? 1 : 0;
      rect(ag, x, y, 3, 1, silver);
      dot(ag, x + 3, y + tilt, silver);
      dot(ag, x - 1, y - tilt - 1, silver);
      dot(ag, x - 1, y - tilt + 1, silver);
      if (u < 0.25 || u > 0.75) {
        var sx = u < 0.5 ? j.x : j.x + 10;
        dot(ag, sx - 2, j.y - 1, silver);
        dot(ag, sx + 2, j.y - 2, silver);
      }
    }

    function drawForeground(t) {
      ag.drawImage(layers.bank, shift(5) - M, 0);
      var off = shift(5), k = H / 87;
      var bx = Math.round(W * 0.93) + off;
      palmyra(ag, P, Math.round(W * 0.978) + off, H - 4, Math.round(36 * k), t);
      palm(ag, P, bx, H - 5, Math.round(45 * k), -11 * k, t, 0);
      palm(ag, P, Math.round(W * 0.012) + off, H - 2, Math.round(42 * k), 5 * k, t, 4.1);
      if (!isNight()) return;
      for (var i = 0; i < 9; i++) {
        var on = Math.sin(t * (1.1 + noise(i, 1)) + i * 2.3);
        if (on < 0.2) continue;
        var fx = Math.round(W * (0.77 + noise(i, 2) * 0.2) + Math.sin(t * 0.5 + i) * 5) + off;
        var fy = Math.round(H - 9 - noise(i, 3) * 18 * k + Math.cos(t * 0.7 + i * 1.7) * 3);
        dot(ag, fx, fy, "rgba(214,255,120," + on + ")");
        glow(ag, fx, fy, [190, 240, 90], on * 0.9);
      }
    }

    // ----- state -----
    function addBurst(x, y) {
      var sets = [[[255, 211, 106], [255, 122, 184]], [[126, 231, 255], [255, 255, 255]], [[182, 255, 122], [255, 224, 120]], [[255, 154, 82], [255, 90, 120]], [[198, 160, 255], [126, 231, 255]]];
      var seed = Math.floor(Math.random() * 999), c = sets[seed % sets.length];
      rockets = rockets.slice(-4).concat({ x: Math.round(x), y: Math.round(y), age: 0, rise: 0.55, seed: seed, a: c[0], b: c[1], n: 54, r: clamp(H * 0.26, 14, 25) });
    }

    function addKite(x, y, life) {
      var sets = [["#ff5a5f", "#ffd23f"], ["#92d652", "#ffffff"], ["#ff8a2a", "#3aa0ff"], ["#d45dd6", "#ffe36e"]];
      var c = sets[Math.floor(Math.random() * sets.length)];
      kites = kites.slice(-3).concat({ x: x, y: y, born: clock, life: life, p: Math.random() * 6, a: c[0], b: c[1] });
    }

    function splash(x, y) { ripples = ripples.slice(-7).concat({ x: x, y: y, age: 0, soft: true }); }

    function stepTrain(sec) {
      if (train.x === null) {
        train.wait -= sec;
        if (train.wait <= 0) train.x = -4;
        return;
      }
      train.x += sec * 20;
      if (train.x - 110 > W + M) train = { x: null, wait: 12 + Math.random() * 12 };
    }

    function stepFish(sec) {
      if (fish.jump) {
        fish.jump.age += sec;
        if (fish.jump.age < 0.8) return;
        splash(fish.jump.x + 11, fish.jump.y);
        fish = { wait: 7 + Math.random() * 9, jump: null };
        return;
      }
      fish.wait -= sec;
      if (fish.wait > 0) return;
      var x = Math.round(W * (0.3 + Math.random() * 0.4)), y = Math.round(L.waterY + 6 + Math.random() * (H - L.waterY - 9));
      fish.jump = { x: x, y: y, age: 0 };
      splash(x, y);
    }

    // night only: shooting stars, and now and then the town sets off a firework of its own
    function stepNightSky(sec) {
      if (star.at) {
        star.at.age += sec;
        if (star.at.age > 0.8) star = { wait: 8 + Math.random() * 10, at: null };
      }
      if (!isNight()) return;
      if (!star.at) {
        star.wait -= sec;
        if (star.wait <= 0) star.at = { x: W * (0.1 + Math.random() * 0.45), y: 2 + Math.random() * H * 0.12, age: 0 };
      }
      nextBurst -= sec;
      if (nextBurst <= 0) {
        addBurst(W * (0.55 + Math.random() * 0.2), H * ((W < 190 ? 0.28 : 0.17) + Math.random() * 0.12));
        nextBurst = 14 + Math.random() * 16;
      }
    }

    function older(sec) {
      return function (item) { return Object.assign({}, item, { age: item.age + sec }); };
    }

    function step(dt) {
      var sec = dt / 1000;
      clock += sec;
      lean += (pointerX - lean) * Math.min(1, sec * 4);
      ripples = ripples.map(older(sec)).filter(function (r) { return r.age < 2; });
      rockets = rockets.map(older(sec)).filter(function (f) { return f.age < f.rise + 1.7; });
      kites = kites.filter(function (k) { return clock - k.born < k.life + 2.2; });
      diyas = diyas.map(older(sec)).map(function (d) { return Object.assign({}, d, { x: d.x - sec * 1.1 }); }).filter(function (d) { return d.age < 18; });
      stepTrain(sec);
      stepFish(sec);
      stepNightSky(sec);
    }

    function render(still) {
      var t = still ? 8 : clock;
      if (still) lean = 0;
      bg.clearRect(0, 0, W, L.waterY);
      bg.drawImage(layers.sky, 0, 0);
      drawStars(t, still);
      drawBody();
      drawClouds(t);
      drawBirds(t);
      if (!still) drawFireworks();
      layer("far", 0.8);
      layer("hill", 1.8);
      drawTempleLife(t, still);
      layer("city", 2);
      drawWindows(t);
      drawFarWater(t);
      layer("rail", 2.4);
      drawTrain(still);
      layer("barrage", 3);
      drawTraffic(t);
      layer("hoists", 3);
      drawBarrageLights(t, still);

      ag.clearRect(0, 0, W, H);
      ag.drawImage(above, 0, 0);
      drawRiver(t, still);
      drawGlitter(t);
      drawStreaks(t);
      if (!still) drawFireworkShine();
      drawFoam(t);
      if (!still) drawRipples();
      ambientDiyas(t);
      if (!still) diyas.forEach(function (d) { drawDiya(Math.round(d.x), Math.round(d.y), t, d.seed); });
      drawBoats(t);
      if (!still) drawFish();
      drawForeground(t);
      drawKites(t, still);

      out.imageSmoothingEnabled = false;
      out.setTransform(1, 0, 0, 1, 0, 0);
      out.drawImage(art, offX, offY, W * S, H * S);
    }

    function tap(x, y) {
      if (y >= L.waterY) {
        ripples = ripples.slice(-7).concat({ x: x, y: y, age: 0, soft: false });
        if (isNight()) diyas = diyas.slice(-7).concat({ x: x, y: y, age: 0, seed: Math.floor(Math.random() * 999) });
      } else if (y > L.farY - 6) {
        if (train.x === null) train = { x: -4, wait: 0 };
      } else if (isNight()) {
        addBurst(x, clamp(y, 8, L.farY - 12));
      } else {
        addKite(x, clamp(y, 8, L.farY - 12), 14);
      }
    }

    size();
    refresh();

    return {
      draw: function (timeMs, dt) {
        refresh();
        if (!dt) { render(true); return; }
        step(dt);
        pending += dt;
        // ambient motion reads well at 30 frames a second; effects and parallax get every frame
        var busy = rockets.length || ripples.length || kites.length || Math.abs(pointerX - lean) > 0.02;
        if (!busy && pending < 30 && timeMs !== 0) return;
        pending = 0;
        render(false);
      },
      resize: function (width, height, nextDpr) {
        cssW = width; dpr = nextDpr;
        size();
        refresh();
        render(!TL.motion());
      },
      pointer: function (type, x, y) {
        if (type === "leave") { pointerX = 0; press = null; return; }
        var ax = (x * dpr - offX) / S, ay = (y * dpr - offY) / S;
        if (type === "move") {
          pointerX = clamp(x / cssW * 2 - 1, -1, 1);
        } else if (type === "down") {
          press = { x: x, y: y };
        } else if (type === "up") {
          // a tap, not the start of a swipe
          if (press && Math.abs(press.x - x) < 10 && Math.abs(press.y - y) < 10) tap(Math.round(ax), Math.round(ay));
          press = null;
          if (window.matchMedia && matchMedia("(hover: none)").matches) pointerX = 0;
        }
      },
      destroy: function () { ripples = []; kites = []; rockets = []; diyas = []; }
    };
  }

  TL.cover({ id: "city", label: "Vijayawada on the Krishna", create: create });
})();
;
/* Cover "particles": a few thousand points of light that spell, swirl and reform.
   "Sai Teja" > "tejalogs" > "నమస్తే" > camera lens > flower, then round again.
   Registers with TL.cover() (core.js). WebGL, with a plain 2D canvas fallback. No assets, no network. */
(function () {
  "use strict";

  var TAU = Math.PI * 2;
  var FLIGHT_MS = 1150;                              // one particle's journey between two shapes
  var SPREAD_MS = 430;                               // stagger between first and last to leave
  var FORMED_MS = FLIGHT_MS * 1.15 + SPREAD_MS;      // every particle has landed
  var FONT_WAIT_MS = 1400;                           // drift as a cloud at most this long
  var TAP_HOLD_MS = 2600;                            // keep a tapped shape long enough to reform
  var STRIDE = 6;                                    // x, y, size, brightness, tint, white
  var STILL_CLOCK = 4400;                            // colour phase of the still frame: lime to violet
  var SS = 2;                                        // supersampling of the sampling mask

  function serif(px) { return "italic 400 " + px + 'px "Instrument Serif", Georgia, serif'; }
  function telugu(px) { return "600 " + px + 'px "Noto Serif Telugu", serif'; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function random(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- the glyphs: white paint on an offscreen canvas, later turned into points ---------- */

  // Keeps clear of the clock chip (top right) and the avatar (bottom left).
  function layout(w, h) {
    var top = clamp(h * 0.22, 40, 48), bottom = clamp(h * 0.2, 36, 50), room = h - top - bottom;
    return {
      w: w, h: h,
      text: { cx: w / 2, cy: top + room / 2, w: Math.min(w * 0.76, w - 36), h: room },
      emblem: w < 500 ? { cx: w / 2, cy: h * 0.52, r: h * 0.345 } : { cx: w / 2, cy: h * 0.48, r: h * 0.39 }
    };
  }

  function paintWord(g, text, font, box) {
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    g.font = font(100);
    var m = g.measureText(text);
    var wide = (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) || m.width;
    var tall = (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) || 100;
    var px = 100 * Math.min(box.w / wide, box.h / tall);
    g.font = font(px);
    m = g.measureText(text);
    var x = box.cx - ((m.actualBoundingBoxRight || m.width) - (m.actualBoundingBoxLeft || 0)) / 2;
    var y = box.cy + ((m.actualBoundingBoxAscent || px * 0.7) - (m.actualBoundingBoxDescent || 0)) / 2;
    g.lineWidth = Math.max(0.7, px * 0.009);         // fattens the hairlines so they stay legible
    g.fillText(text, x, y);
    g.strokeText(text, x, y);
  }

  function word(text, font) {
    return function (boxes) {
      var b = boxes.text;
      function paint(g) { paintWord(g, text, font, b); }
      return {
        cx: b.cx, cy: b.cy,
        region: [b.cx - b.w / 2 - 10, b.cy - b.h / 2 - 10, b.w + 20, b.h + 20],
        layers: [
          { share: 0.44, paint: paint, edge: true, bright: 0.98 },
          { share: 0.56, paint: paint, bright: 0.7 }
        ]
      };
    };
  }

  function ring(cx, cy, r, width) {
    return function (g) { g.lineWidth = width; g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.stroke(); };
  }

  function lens(boxes) {
    var cx = boxes.emblem.cx, cy = boxes.emblem.cy, R = boxes.emblem.r;
    function knurl(g) {                              // the focus ring's grip
      g.lineWidth = Math.max(1.1, R * 0.024);
      g.beginPath();
      for (var k = 0; k < 44; k++) {
        var c = Math.cos(k / 44 * TAU), s = Math.sin(k / 44 * TAU);
        g.moveTo(cx + c * R * 0.79, cy + s * R * 0.79);
        g.lineTo(cx + c * R * 0.86, cy + s * R * 0.86);
      }
      g.stroke();
    }
    function iris(g) {                               // six aperture blades around a hexagon
      var inner = R * 0.25, outer = R * 0.6;
      g.lineWidth = Math.max(1.4, R * 0.042);
      g.beginPath();
      for (var k = 0; k < 6; k++) {
        var ax = Math.cos(k / 6 * TAU) * inner, ay = Math.sin(k / 6 * TAU) * inner;
        var bx = Math.cos((k + 1) / 6 * TAU) * inner, by = Math.sin((k + 1) / 6 * TAU) * inner;
        var ux = (bx - ax) / inner, uy = (by - ay) / inner, dot = bx * ux + by * uy;
        var reach = -dot + Math.sqrt(dot * dot - inner * inner + outer * outer);
        g.moveTo(cx + ax, cy + ay);
        g.lineTo(cx + bx + ux * reach, cy + by + uy * reach);
      }
      g.stroke();
    }
    function shine(g) {                              // glass reflections
      g.lineWidth = R * 0.05;
      g.beginPath(); g.arc(cx, cy, R * 0.48, 3.62, 4.36); g.stroke();
      g.beginPath(); g.arc(cx, cy, R * 0.48, 4.55, 4.66); g.stroke();
    }
    return {
      cx: cx, cy: cy, region: [cx - R - 6, cy - R - 6, R * 2 + 12, R * 2 + 12],
      layers: [
        { share: 0.32, paint: ring(cx, cy, R * 0.95, R * 0.085), tint: 0 },
        { share: 0.13, paint: knurl, tint: 0.12, group: 1, bright: 0.75 },
        { share: 0.17, paint: ring(cx, cy, R * 0.69, R * 0.045), tint: 0.2 },
        { share: 0.33, paint: iris, tint: 0.36, group: 2 },
        { share: 0.05, paint: shine, white: 0.7, bright: 0.7 }
      ]
    };
  }

  // Adds `count` pointed petals around (cx, cy) to the current path.
  function petals(g, cx, cy, count, turn, len, wide) {
    g.beginPath();
    for (var k = 0; k < count; k++) {
      var a = turn + k / count * TAU, c = Math.cos(a), s = Math.sin(a);
      var at = function (along, side) { return [cx + c * along - s * side, cy + s * along + c * side]; };
      var base = at(len * 0.12, 0), tip = at(len, 0);
      var p1 = at(len * 0.34, wide), p2 = at(len * 0.8, wide * 0.86), p3 = at(len * 0.8, -wide * 0.86), p4 = at(len * 0.34, -wide);
      g.moveTo(base[0], base[1]);
      g.bezierCurveTo(p1[0], p1[1], p2[0], p2[1], tip[0], tip[1]);
      g.bezierCurveTo(p3[0], p3[1], p4[0], p4[1], base[0], base[1]);
    }
  }

  function flower(boxes) {
    var cx = boxes.emblem.cx, cy = boxes.emblem.cy, R = boxes.emblem.r;
    function outer(g) { petals(g, cx, cy, 8, 0, R, R * 0.29); }
    function inner(g) { petals(g, cx, cy, 8, TAU / 16, R * 0.64, R * 0.19); }
    function hide(g, shape) {                        // nearer petals cover farther ones
      g.globalCompositeOperation = "destination-out";
      shape(g);
      g.lineWidth = R * 0.07; g.stroke(); g.fill();
      g.globalCompositeOperation = "source-over";
    }
    function outerLine(g) { g.lineWidth = Math.max(1.3, R * 0.034); outer(g); g.stroke(); hide(g, inner); }
    function outerFill(g) { outer(g); g.fill(); hide(g, inner); }
    function innerLine(g) {
      g.lineWidth = Math.max(1.2, R * 0.032); inner(g); g.stroke();
      g.globalCompositeOperation = "destination-out";
      g.beginPath(); g.arc(cx, cy, R * 0.25, 0, TAU); g.fill();
      g.globalCompositeOperation = "source-over";
    }
    function seeds(count) {                          // golden angle spiral in the middle
      var xy = [];
      for (var i = 0; i < count; i++) {
        var dot = i % 64, r = R * 0.215 * Math.sqrt((dot + 0.5) / 64), a = dot * 2.39996;
        xy.push(cx + Math.cos(a) * r + (i % 3 - 1) * 0.35, cy + Math.sin(a) * r + (i % 5 - 2) * 0.25);
      }
      return xy;
    }
    return {
      cx: cx, cy: cy, region: [cx - R - 6, cy - R - 6, R * 2 + 12, R * 2 + 12],
      layers: [
        { share: 0.36, paint: outerLine, tint: 0.5, group: 3 },
        { share: 0.16, paint: outerFill, tint: 0.42, group: 3, bright: 0.34 },
        { share: 0.31, paint: innerLine, tint: 0.22, group: 4 },
        { share: 0.17, dots: seeds, tint: 0, white: 0.22, group: 5, bright: 0.8 }
      ]
    };
  }

  var GALAXY = 0, TWIN = 1, RIBBONS = 2;             // how the flight into a shape bends
  var SHAPES = [
    { glyph: word("Sai Teja", serif), hold: 5200, flight: RIBBONS },
    { glyph: word("tejalogs", serif), hold: 4200, flight: TWIN },
    { glyph: word("నమస్తే", telugu), hold: 4200, flight: RIBBONS },
    { glyph: lens, hold: 4600, flight: GALAXY },
    { glyph: flower, hold: 4600, flight: GALAXY }
  ];

  /* ---------- sampling: paint -> points ---------- */

  function shuffle(list, rand) {
    for (var i = list.length - 1; i > 0; i--) {
      var j = (rand() * (i + 1)) | 0, t = list[i];
      list[i] = list[j]; list[j] = t;
    }
    return list;
  }

  // Exactly `count` points, trimming at random or doubling up with a tiny offset.
  function exactly(points, count, rand, fallback) {
    var out = shuffle(points.length ? points : [fallback], rand).slice(0, count);
    for (var i = 0; out.length < count; i++) {
      var p = out[i];
      out.push([p[0] + rand() * 2 - 1, p[1] + rand() * 2 - 1]);
    }
    return out;
  }

  function interior(m, count, rand) {                // jittered hexagonal grid
    var out = [], step = Math.max(1, Math.sqrt(m.area / count * 1.1547)), row = 0;
    for (var y = step / 2; y < m.h; y += step * 0.866, row++) {
      for (var x = row % 2 ? step : step / 2; x < m.w; x += step) {
        var px = x + (rand() - 0.5) * step * 0.4, py = y + (rand() - 0.5) * step * 0.4;
        if (px >= 0 && px < m.w && m.bits[(py | 0) * m.w + (px | 0)]) out.push([px, py]);
      }
    }
    return exactly(out, count, rand, [m.w / 2, m.h / 2]);
  }

  function outline(m, count, rand) {                 // evenly spread along the edges
    var edge = [], W = m.w, b = m.bits;
    for (var y = 1; y < m.h - 1; y++) {
      for (var x = 1; x < W - 1; x++) {
        var i = y * W + x;
        if (b[i] && !(b[i - 1] && b[i + 1] && b[i - W] && b[i + W])) edge.push([x + 0.5, y + 0.5]);
      }
    }
    shuffle(edge, rand);
    var gap = clamp(edge.length / count * 0.8, 1, 14), taken = new Set(), spread = [], rest = [];
    edge.forEach(function (p) {
      var key = ((p[1] / gap) | 0) * 4096 + ((p[0] / gap) | 0);
      if (taken.has(key)) rest.push(p);
      else { taken.add(key); spread.push(p); }
    });
    if (spread.length < count) spread = spread.concat(rest.slice(0, count - spread.length));
    return exactly(spread, count, rand, [m.w / 2, m.h / 2]);
  }

  function createSampler() {
    var canvas = document.createElement("canvas");
    var g = canvas.getContext("2d", { willReadFrequently: true });
    function mask(region, paint) {
      var w = Math.max(2, Math.ceil(region[2] * SS)), h = Math.max(2, Math.ceil(region[3] * SS));
      canvas.width = w; canvas.height = h;
      g.setTransform(SS, 0, 0, SS, -region[0] * SS, -region[1] * SS);
      g.fillStyle = g.strokeStyle = "#fff";
      g.lineCap = g.lineJoin = "round";
      paint(g);
      var rgba = g.getImageData(0, 0, w, h).data, bits = new Uint8Array(w * h), area = 0;
      for (var i = 0; i < bits.length; i++) if (rgba[i * 4 + 3] > 115) { bits[i] = 1; area++; }
      return { bits: bits, w: w, h: h, area: area };
    }
    var lastPaint = null, lastMask = null;           // the edge and fill layers of a word share one mask
    return function (region, paint, count, edge, rand) {
      if (paint !== lastPaint) { lastMask = mask(region, paint); lastPaint = paint; }
      var m = lastMask, xy = [];
      (edge ? outline : interior)(m, count, rand).forEach(function (p) {
        xy.push(region[0] + p[0] / SS, region[1] + p[1] / SS);
      });
      return xy;
    };
  }

  // One target per particle, ordered roughly left to right so flights stay coherent.
  function buildShape(glyph, boxes, n, sample, seed) {
    var rand = random(seed), spec = glyph(boxes), pts = [], used = 0;
    var unit = clamp(boxes.h * 0.0104, 2.1, 2.75);
    spec.layers.forEach(function (layer, k) {
      var count = k === spec.layers.length - 1 ? n - used : Math.round(n * layer.share);
      used += count;
      var xy = layer.dots ? layer.dots(count) : sample(spec.region, layer.paint, count, layer.edge, rand);
      for (var i = 0; i < count; i++) {
        pts.push({ x: xy[i * 2], y: xy[i * 2 + 1], key: xy[i * 2] + (rand() - 0.5) * 70, layer: layer,
          size: unit * (0.8 + rand() * 0.45) * (rand() > 0.985 ? 1.6 : 1) });
      }
    });
    pts.sort(function (a, b) { return a.key - b.key; });
    function column(fn) { var out = new Float32Array(n); for (var i = 0; i < n; i++) out[i] = fn(pts[i]); return out; }
    return {
      cx: spec.cx, cy: spec.cy,
      x: column(function (p) { return p.x; }),
      y: column(function (p) { return p.y; }),
      size: column(function (p) { return p.size; }),
      bright: column(function (p) { return p.layer.bright || 0.9; }),
      tint: column(function (p) { return p.layer.tint || 0; }),
      white: column(function (p) { return p.layer.white || 0; }),
      group: column(function (p) { return p.layer.group || 0; })
    };
  }

  /* ---------- the swarm: choreography plus springy pointer physics ---------- */

  function createSwarm(w, h) {
    var n = Math.round(clamp(w * h / 54, 1600, 3800)), total = n + Math.round(n * 0.07), rand = random(7);
    var S = {
      w: w, h: h, n: n, total: total, data: new Float32Array(total * STRIDE),
      shape: null, index: -1, tau: 0, until: 0, clock: 0, style: GALAXY, dir: 1,
      px: 0, py: 0, magnet: false, mag: 0, radius: clamp(h * 0.32, 50, 84), loose: 0,
      burstX: 0, burstY: 0, burstAge: 9
    };
    ["bx", "by", "ox", "oy", "vx", "vy", "fx", "fy", "fsize", "fbright", "ftint", "fwhite",
      "delay", "dur", "seed", "seed2", "driftX", "driftY"].forEach(function (k) { S[k] = new Float32Array(total); });
    for (var i = 0; i < total; i++) {
      S.seed[i] = rand(); S.seed2[i] = rand();
      S.fx[i] = S.bx[i] = rand() * w;
      S.fy[i] = S.by[i] = rand() * h;
      S.driftX[i] = (rand() - 0.5) * 9;
      S.driftY[i] = -1.5 - rand() * 6;
      S.data.set([S.bx[i], S.by[i], 1.1 + rand() * rand() * 2.6, 0.14 + rand() * 0.34, rand() * 0.35, 0], i * STRIDE);
    }
    return S;
  }

  function morph(S, shape, index) {
    var d = S.data;
    for (var i = 0; i < S.n; i++) {
      var o = i * STRIDE;
      S.fx[i] = S.bx[i]; S.fy[i] = S.by[i];
      S.fsize[i] = d[o + 2]; S.fbright[i] = d[o + 3]; S.ftint[i] = d[o + 4]; S.fwhite[i] = d[o + 5];
      S.delay[i] = SPREAD_MS * clamp(shape.x[i] / S.w * 0.85 + S.seed2[i] * 0.34 - 0.08, 0, 1);
      S.dur[i] = FLIGHT_MS * (0.85 + S.seed[i] * 0.3);
    }
    S.style = S.index < 0 ? GALAXY : SHAPES[index].flight;
    S.shape = shape;
    S.index = index;
    S.tau = 0;
    S.until = SHAPES[index].hold;
    S.dir = -S.dir;
  }

  // Fully formed, at rest: the still frame, and the starting point after a resize.
  function settle(S, shape, index) {
    for (var i = 0; i < S.total; i++) {
      S.ox[i] = S.oy[i] = S.vx[i] = S.vy[i] = 0;
      if (i < S.n) { S.bx[i] = shape.x[i]; S.by[i] = shape.y[i]; }
      var o = i * STRIDE;
      S.data[o] = S.bx[i]; S.data[o + 1] = S.by[i];
      if (i < S.n) S.data.set([shape.size[i], shape.bright[i], shape.tint[i], shape.white[i]], o + 2);
    }
    S.shape = shape;
    S.index = index;
    S.tau = FORMED_MS;
    S.until = SHAPES[index].hold;
    S.clock = STILL_CLOCK;
    S.magnet = false;
    S.mag = S.loose = 0;
    S.burstAge = 9;
  }

  // Live motion inside a formed shape: the focus ring turns, the iris breathes, petals sway.
  var spinA = new Float32Array(6), spinB = new Float32Array(6), point = new Float32Array(2);
  function turnGroup(k, angle, scale) { spinA[k] = Math.cos(angle) * scale; spinB[k] = Math.sin(angle) * scale; }
  function spinGroups(tau) {
    var s = tau / 1000;
    turnGroup(0, 0, 1);
    turnGroup(1, s * 0.24, 1);
    turnGroup(2, 0.42 * Math.sin(s * 1.4 - 1.9), 1 + 0.09 * Math.sin(s * 2.8));
    turnGroup(3, s * 0.08, 1 + 0.028 * Math.sin(s * 2.1));
    turnGroup(4, -s * 0.13, 1 + 0.05 * Math.sin(s * 2.1 + 1.4));
    turnGroup(5, s * 0.4, 1);
  }

  // Bends a flight path. k runs 0 > 1 > 0 over the journey, so both ends stay exact.
  function swirl(S, i, x, y, k) {
    var w = S.w, h = S.h, seed = S.seed[i];
    if (S.style === RIBBONS) {
      point[0] = x + k * w * 0.05 * Math.cos(y * 0.035 + seed * 2.5);
      point[1] = y + k * h * 0.2 * Math.sin(x * 0.019 + seed * 1.3 + S.index * 2);
      return;
    }
    var twin = S.style === TWIN, right = S.shape.x[i] > w / 2;    // one galaxy, or two counter-turning
    var cx = twin ? w * (right ? 0.66 : 0.34) : w / 2, cy = h * 0.48;
    var ax = w * (twin ? 0.2 : 0.4), ay = h * (twin ? 0.36 : 0.42);
    var nx = (x - cx) / ax, ny = (y - cy) / ay, r = Math.sqrt(nx * nx + ny * ny);
    var turn = k * S.dir * (twin && right ? -1 : 1) * Math.max(0.3, 2.1 - r) * (0.75 + seed * 0.55);
    var c = Math.cos(turn), s = Math.sin(turn), grow = 1 + k * (S.seed2[i] - 0.5) * 0.36;
    point[0] = cx + (nx * c - ny * s) * ax * grow;
    point[1] = cy + (nx * s + ny * c) * ay * grow;
  }

  function placeShape(S) {
    var T = S.shape, d = S.data, t = S.clock / 1000;
    spinGroups(S.tau);
    for (var i = 0; i < S.n; i++) {
      var g = T.group[i], dx = T.x[i] - T.cx, dy = T.y[i] - T.cy, seed = S.seed[i];
      var x = g ? T.cx + dx * spinA[g] - dy * spinB[g] : T.x[i];
      var y = g ? T.cy + dx * spinB[g] + dy * spinA[g] : T.y[i];
      var p = clamp((S.tau - S.delay[i]) / S.dur[i], 0, 1);
      var e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(2 - 2 * p, 3) / 2;
      x = S.fx[i] + (x - S.fx[i]) * e;
      y = S.fy[i] + (y - S.fy[i]) * e;
      var bend = 0;
      if (p > 0 && p < 1) { bend = Math.sin(Math.PI * e); swirl(S, i, x, y, bend); x = point[0]; y = point[1]; }
      S.bx[i] = x + Math.sin(t * 1.7 + seed * 50) * 0.3;
      S.by[i] = y + Math.cos(t * 1.4 + S.seed2[i] * 50) * 0.3;
      var o = i * STRIDE, twinkle = 0.86 + 0.14 * Math.sin(t * 3 + seed * 90);
      d[o + 2] = S.fsize[i] + (T.size[i] - S.fsize[i]) * e;
      d[o + 3] = (S.fbright[i] + (T.bright[i] * twinkle - S.fbright[i]) * e) * (1 - 0.3 * bend);
      d[o + 4] = S.ftint[i] + (T.tint[i] - S.ftint[i]) * e;
      d[o + 5] = S.fwhite[i] + (T.white[i] - S.fwhite[i]) * e;
    }
  }

  function placeCloud(S) {                           // before the fonts arrive
    var t = S.clock / 1000;
    for (var i = 0; i < S.n; i++) {
      S.bx[i] = S.fx[i] + Math.sin(t * 0.9 + S.seed[i] * 40) * 16;
      S.by[i] = S.fy[i] + Math.cos(t * 0.7 + S.seed2[i] * 40) * 12;
    }
  }

  function placeDust(S, sdt) {                       // loose motes that never join a shape
    for (var i = S.n; i < S.total; i++) {
      S.bx[i] += S.driftX[i] * sdt;
      S.by[i] += S.driftY[i] * sdt;
      if (S.by[i] < -4) S.by[i] += S.h + 8;
      if (S.bx[i] < -4) S.bx[i] += S.w + 8;
      else if (S.bx[i] > S.w + 4) S.bx[i] -= S.w + 8;
    }
  }

  // The pointer is a magnet with a little spin; every particle springs home afterwards.
  function physics(S, sdt) {
    var spring = 70 * (1 - 0.74 * S.loose), drag = 10.5 * (1 - 0.45 * S.loose);
    var R = S.radius, R2 = R * R, force = 6200 * S.mag, d = S.data;
    for (var i = 0; i < S.total; i++) {
      var x = S.bx[i] + S.ox[i], y = S.by[i] + S.oy[i];
      if (force > 1) {
        var dx = x - S.px, dy = y - S.py, d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          var dist = Math.sqrt(d2) + 0.01, f = 1 - dist / R, k = f * f * force * sdt / dist;
          S.vx[i] += (dx - dy * 0.6 * S.dir) * k;
          S.vy[i] += (dy + dx * 0.6 * S.dir) * k;
        }
      }
      S.vx[i] -= (spring * S.ox[i] + drag * S.vx[i]) * sdt;
      S.vy[i] -= (spring * S.oy[i] + drag * S.vy[i]) * sdt;
      S.ox[i] += S.vx[i] * sdt;
      S.oy[i] += S.vy[i] * sdt;
      d[i * STRIDE] = S.bx[i] + S.ox[i];
      d[i * STRIDE + 1] = S.by[i] + S.oy[i];
    }
  }

  function burst(S, x, y) {
    for (var i = 0; i < S.total; i++) {
      var dx = S.bx[i] + S.ox[i] - x, dy = S.by[i] + S.oy[i] - y, dist = Math.sqrt(dx * dx + dy * dy) + 0.01;
      var kick = 1250 * Math.exp(-dist / 150) * (0.45 + S.seed[i]), skew = (S.seed2[i] - 0.5) * 1.2;
      S.vx[i] += (dx - dy * skew) / dist * kick;
      S.vy[i] += (dy + dx * skew) / dist * kick;
    }
    S.loose = 1;
    S.burstX = x; S.burstY = y; S.burstAge = 0;
    S.until = Math.max(S.until, S.tau + TAP_HOLD_MS);
  }

  function advance(S, dt) {
    var sdt = dt / 1000;
    S.clock += dt;
    S.tau += dt;
    S.burstAge += sdt;
    S.loose *= Math.pow(0.5, dt / 380);
    S.mag += ((S.magnet ? 1 : 0) - S.mag) * Math.min(1, sdt * 12);
    if (S.shape) placeShape(S); else placeCloud(S);
    placeDust(S, sdt);
    physics(S, sdt);
  }

  /* ---------- WebGL: faded trail buffer + additive-style points + quarter-size bloom ---------- */

  var QUAD_VS = "attribute vec2 p;varying vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}";
  var HEAD = "precision mediump float;varying vec2 uv;uniform sampler2D tex;";
  var FADE_FS = HEAD + "uniform float keep;void main(){gl_FragColor=vec4(max(texture2D(tex,uv).rgb*keep-.008,0.),1.);}";
  var DOWN_FS = HEAD + "uniform vec2 step;void main(){vec3 c=texture2D(tex,uv-step).rgb+texture2D(tex,uv+step).rgb"
    + "+texture2D(tex,uv+vec2(step.x,-step.y)).rgb+texture2D(tex,uv+vec2(-step.x,step.y)).rgb;gl_FragColor=vec4(c*.25,1.);}";
  var BLUR_FS = HEAD + "uniform vec2 step;void main(){vec3 c=texture2D(tex,uv).rgb*.227;"
    + "c+=(texture2D(tex,uv+step*1.385).rgb+texture2D(tex,uv-step*1.385).rgb)*.316;"
    + "c+=(texture2D(tex,uv+step*3.231).rgb+texture2D(tex,uv-step*3.231).rgb)*.07;gl_FragColor=vec4(c,1.);}";
  var POINT_VS = [
    "attribute vec2 p;attribute vec4 att;",          // att = size, brightness, tint, white
    "uniform vec2 res;uniform float dpr,time,glint;varying vec3 col;",
    "vec3 hue(float h){float u=1.-abs(fract(h)*2.-1.);",
    " vec3 lime=vec3(.573,.839,.322),cyan=vec3(.16,.80,.96),violet=vec3(.60,.40,1.);",
    " return u<.5?mix(lime,cyan,smoothstep(0.,1.,u*2.)):mix(cyan,violet,smoothstep(0.,1.,u*2.-1.));}",
    "void main(){vec2 n=p/res;",
    " float g=(p.x-glint+(p.y-res.y*.5)*.5)/24.;g=exp(-g*g);",
    " vec3 c=hue(att.z+n.x*.66+n.y*.2-time*.05);",
    " col=mix(c,vec3(1.),clamp(att.w+g*.7,0.,1.))*att.y*(1.+g*.45);",
    " gl_Position=vec4(n.x*2.-1.,1.-n.y*2.,0.,1.);",
    " gl_PointSize=att.x*dpr*(1.+g*.3);}"
  ].join("\n");
  var POINT_FS = "precision mediump float;varying vec3 col;void main(){vec2 d=gl_PointCoord*2.-1.;"
    + "gl_FragColor=vec4(col*smoothstep(1.,.12,dot(d,d)),1.);}";
  var SCENE_FS = [
    HEAD + "uniform sampler2D glow;uniform vec2 res,mouse;uniform float time,mag;uniform vec3 burst;",
    "float blob(vec2 p,vec2 c,float r){vec2 d=(p-c)/r;return exp(-dot(d,d));}",
    "void main(){vec2 p=vec2(uv.x,1.-uv.y)*res;float h=res.y;",
    " vec3 c=vec3(.028,.033,.038);",
    " c+=vec3(.040,.085,.030)*blob(p,vec2(res.x*.15+sin(time*.23)*34.,h*.18),h*.8);",
    " c+=vec3(.070,.040,.150)*blob(p,vec2(res.x*.86+cos(time*.17)*40.,h*.9),h*.85);",
    " c+=vec3(.008,.040,.062)*blob(p,vec2(res.x*.52+sin(time*.13)*70.,h*.5),h*.95);",
    " vec3 bloom=min(texture2D(glow,uv).rgb*1.3,1.);",
    " c=1.-(1.-c)*(1.-texture2D(tex,uv).rgb)*(1.-bloom);",
    " c+=vec3(.35,.72,.55)*blob(p,mouse,48.)*.13*mag;",
    " if(burst.z<.8){float r=(length(p-burst.xy)-burst.z*480.)/(5.+burst.z*44.);",
    "  c+=vec3(.42,.78,1.)*exp(-r*r)*(1.-burst.z/.8)*.4;}",
    " c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.;",
    " gl_FragColor=vec4(c,1.);}"
  ].join("\n");

  function createProgram(gl, vs, fs) {
    var id = gl.createProgram(), cache = {};
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (part) {
      var shader = gl.createShader(part[0]);
      gl.shaderSource(shader, part[1]);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error("particles shader: " + gl.getShaderInfoLog(shader));
      }
      gl.attachShader(id, shader);
      gl.deleteShader(shader);
    });
    gl.bindAttribLocation(id, 0, "p");
    gl.bindAttribLocation(id, 1, "att");
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error("particles link: " + gl.getProgramInfoLog(id));
    }
    return {
      id: id,
      u: function (name) { return name in cache ? cache[name] : (cache[name] = gl.getUniformLocation(id, name)); }
    };
  }

  function createTarget(gl, w, h) {
    var tex = gl.createTexture(), fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
    ].forEach(function (p) { gl.texParameteri(gl.TEXTURE_2D, p[0], p[1]); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex: tex, fbo: fbo, w: w, h: h };
  }

  function createResources(gl) {
    var quad = gl.createBuffer(), points = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    return {
      quad: quad, points: points, targets: [],
      fade: createProgram(gl, QUAD_VS, FADE_FS),
      down: createProgram(gl, QUAD_VS, DOWN_FS),
      blur: createProgram(gl, QUAD_VS, BLUR_FS),
      dots: createProgram(gl, POINT_VS, POINT_FS),
      scene: createProgram(gl, QUAD_VS, SCENE_FS)
    };
  }

  function freeTargets(gl, res) {
    res.targets.forEach(function (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); });
    res.targets = [];
  }

  function allocateTargets(gl, res, width, height) {
    freeTargets(gl, res);
    var w = Math.max(1, width), h = Math.max(1, height), qw = Math.max(1, w >> 2), qh = Math.max(1, h >> 2);
    res.targets = [createTarget(gl, w, h), createTarget(gl, w, h), createTarget(gl, qw, qh), createTarget(gl, qw, qh)];
    res.front = 0;
  }

  // Runs one full-screen pass: program, source texture, destination (null = the screen).
  function pass(gl, res, prog, tex, out) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fbo : null);
    gl.viewport(0, 0, out ? out.w : gl.drawingBufferWidth, out ? out.h : gl.drawingBufferHeight);
    gl.useProgram(prog.id);
    gl.bindBuffer(gl.ARRAY_BUFFER, res.quad);
    gl.enableVertexAttribArray(0);
    gl.disableVertexAttribArray(1);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function drawDots(gl, res, S, dpr, out, still) {
    var prog = res.dots, glint = -999;
    if (!still && S.shape && S.tau > 2100 && S.tau < 3300) glint = -80 + (S.tau - 2100) / 1200 * (S.w + 160);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
    gl.viewport(0, 0, out.w, out.h);
    gl.useProgram(prog.id);
    gl.bindBuffer(gl.ARRAY_BUFFER, res.points);
    gl.bufferData(gl.ARRAY_BUFFER, S.data, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, STRIDE * 4, 0);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, STRIDE * 4, 8);
    gl.uniform2f(prog.u("res"), S.w, S.h);
    gl.uniform1f(prog.u("dpr"), dpr);
    gl.uniform1f(prog.u("time"), S.clock / 1000);
    gl.uniform1f(prog.u("glint"), glint);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);    // "screen": glows without burning out
    gl.drawArrays(gl.POINTS, 0, S.total);
    if (still) gl.drawArrays(gl.POINTS, 0, S.total); // makes up for the missing trail
    gl.disable(gl.BLEND);
  }

  function drawBloom(gl, res, source) {
    var a = res.targets[2], b = res.targets[3];
    gl.useProgram(res.down.id);
    gl.uniform2f(res.down.u("step"), 1 / source.w, 1 / source.h);
    pass(gl, res, res.down, source.tex, a);
    gl.useProgram(res.blur.id);
    [1, 2.2].forEach(function (reach) {
      gl.uniform2f(res.blur.u("step"), reach / a.w, 0);
      pass(gl, res, res.blur, a.tex, b);
      gl.uniform2f(res.blur.u("step"), 0, reach / a.h);
      pass(gl, res, res.blur, b.tex, a);
    });
  }

  function drawScene(gl, res, S, source) {
    var prog = res.scene;
    gl.useProgram(prog.id);
    gl.uniform1i(prog.u("tex"), 0);
    gl.uniform1i(prog.u("glow"), 1);
    gl.uniform2f(prog.u("res"), S.w, S.h);
    gl.uniform2f(prog.u("mouse"), S.px, S.py);
    gl.uniform1f(prog.u("mag"), S.mag);
    gl.uniform1f(prog.u("time"), S.clock / 1000);
    gl.uniform3f(prog.u("burst"), S.burstX, S.burstY, S.burstAge);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, res.targets[2].tex);
    pass(gl, res, prog, source.tex, null);
  }

  function glRenderer(canvas) {
    var gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) return null;
    var res = createResources(gl), dpr = 1, lost = false, restored = function () {};
    function onLost(ev) { ev.preventDefault(); lost = true; }
    function onRestored() {
      res = createResources(gl);
      allocateTargets(gl, res, canvas.width, canvas.height);
      lost = false;
      restored();
    }
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    return {
      onRestore: function (fn) { restored = fn; },
      resize: function (nextDpr) { dpr = nextDpr; if (!lost) allocateTargets(gl, res, canvas.width, canvas.height); },
      render: function (S, dt, still) {
        if (lost) return;
        var from = res.targets[res.front], to = res.targets[1 - res.front];
        var keep = still ? 0 : Math.pow(0.5, dt / (S.tau < FORMED_MS || S.mag > 0.1 ? 58 : 26));
        gl.useProgram(res.fade.id);
        gl.uniform1f(res.fade.u("keep"), keep);
        pass(gl, res, res.fade, from.tex, to);
        drawDots(gl, res, S, dpr, to, still);
        res.front = 1 - res.front;
        drawBloom(gl, res, to);
        drawScene(gl, res, S, to);
      },
      destroy: function () {
        canvas.removeEventListener("webglcontextlost", onLost);
        canvas.removeEventListener("webglcontextrestored", onRestored);
        freeTargets(gl, res);
        var ext = gl.getExtension("WEBGL_lose_context");
        if (ext) ext.loseContext();                  // hand the context back when the cover changes
      }
    };
  }

  /* ---------- fallback when WebGL is unavailable ---------- */

  var FLAT = ["#92d652", "#64d39a", "#29ccf5", "#52a0fa", "#9966ff", "#52a0fa", "#29ccf5", "#64d39a"];

  function flatRenderer(canvas) {
    var g = canvas.getContext("2d");
    if (!g) return null;
    var dpr = 1;
    return {
      onRestore: function () {},
      resize: function (nextDpr) { dpr = nextDpr; },
      render: function (S) {
        var d = S.data, time = S.clock / 1000;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.globalAlpha = 1;
        g.fillStyle = "#080a0c";
        g.fillRect(0, 0, S.w, S.h);
        for (var i = 0; i < S.total; i++) {
          var o = i * STRIDE, size = d[o + 2] * 0.75;
          var h = d[o + 4] + d[o] / S.w * 0.66 + d[o + 1] / S.h * 0.2 - time * 0.05;
          g.globalAlpha = Math.min(1, d[o + 3] * 1.1);
          g.fillStyle = FLAT[((h - Math.floor(h)) * FLAT.length) | 0];
          g.fillRect(d[o] - size / 2, d[o + 1] - size / 2, size, size);
        }
      },
      destroy: function () {}
    };
  }

  /* ---------- the cover ---------- */

  function loadFonts() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    return Promise.all([
      document.fonts.load(serif(100), "Sai Teja tejalogs"),
      document.fonts.load(telugu(100), "నమస్తే")
    ]).catch(function (err) { console.warn("particles: font load failed, using fallback", err); });
  }

  // Changes when a web font replaces its fallback, which means the glyphs need resampling.
  function createFontProbe() {
    var g = document.createElement("canvas").getContext("2d");
    return function () {
      g.font = serif(100);
      var latin = g.measureText("Sai Teja tejalogs").width;
      g.font = telugu(100);
      return latin + ":" + g.measureText("\u0C28\u0C2E\u0C38\u0C4D\u0C24\u0C47").width;
    };
  }

  function create(env) {
    var renderer = glRenderer(env.canvas) || flatRenderer(env.canvas);
    if (!renderer) return null;
    var sample = createSampler(), signature = createFontProbe(), sampledWith = "";
    var S, boxes, shapes, ready = false, frozen = false, alive = true;

    function setup(w, h, dpr) {
      S = createSwarm(w, h);
      boxes = layout(w, h);
      shapes = [];
      renderer.resize(dpr);
    }
    function shapeAt(i) {
      if (!shapes[i]) { sampledWith = signature(); shapes[i] = buildShape(SHAPES[i].glyph, boxes, S.n, sample, 101 + i); }
      return shapes[i];
    }
    function still() {
      frozen = true;
      settle(S, shapeAt(0), 0);
      renderer.render(S, 0, true);
    }
    function refont() {                              // resample once the real fonts are in
      if (!alive) return;
      ready = true;
      shapes = [];
      if (frozen) still();
      else if (S.index >= 0) morph(S, shapeAt(S.index), S.index);
    }
    function onFontsDone() { if (ready && signature() !== sampledWith) refont(); }
    function choreograph() {
      var next = (S.index + 1) % SHAPES.length;
      if (S.index < 0) { if (ready || S.clock > FONT_WAIT_MS) morph(S, shapeAt(0), 0); }
      else if (S.tau >= S.until) morph(S, shapeAt(next), next);
      else if (S.tau > 3350 && !shapes[next]) shapeAt(next);  // after the glint, where a slow frame cannot be seen
    }

    setup(env.width, env.height, env.dpr);
    renderer.onRestore(function () { if (frozen) still(); });
    loadFonts().then(function () {
      refont();
      if (alive && document.fonts) document.fonts.addEventListener("loadingdone", onFontsDone);
    });

    return {
      draw: function (time, dt) {
        if (!dt) { if (!TL.motion()) still(); return; }  // two frames can share a timestamp
        frozen = false;
        choreograph();
        advance(S, dt);
        renderer.render(S, dt, false);
      },
      resize: function (w, h, dpr) {
        var index = S.index;
        setup(w, h, dpr);
        if (index >= 0) settle(S, shapeAt(index), index);
      },
      pointer: function (type, x, y) {
        if (type === "leave") { S.magnet = false; return; }
        S.px = x; S.py = y; S.magnet = true;
        if (type === "down") burst(S, x, y);
      },
      destroy: function () {
        alive = false;
        if (document.fonts) document.fonts.removeEventListener("loadingdone", onFontsDone);
        renderer.destroy();
      }
    };
  }

  TL.cover({ id: "particles", label: "Particles", create: create });
})();
;
// Cover "bloom": a night garden drawn entirely in code.
// Tap or drag to plant, hover to brush through the flowers. Frames come from TL.loop via the cover host.
(function () {
  "use strict";

  var TAU = Math.PI * 2;
  var REF = 32;        // flower heads are painted at this radius, then scaled
  var PAD = 1.45;      // sprite half-size in REF units
  var SEED = 811;
  var STILL_T = 8;     // the moment shown when motion is off (seconds)

  // Most planted flowers kept at once; the oldest fade out beyond this.
  function plantCap(width) { return width < 500 ? 10 : 16; }

  var PALETTES = {
    magenta: { deep: "#7c0d6e", mid: "#ee2a97", tip: "#ffa6da", light: "255,70,170", core: "#ffd34d" },
    cyan: { deep: "#14498f", mid: "#12c2e9", tip: "#c4f8ff", light: "60,220,255", core: "#ffe58a" },
    sun: { deep: "#d4500c", mid: "#ffae1f", tip: "#ffee92", light: "255,190,60", core: "#e8791a" },
    violet: { deep: "#3b1e8f", mid: "#8e5cf7", tip: "#dccbff", light: "160,115,255", core: "#ffd34d" },
    coral: { deep: "#96104f", mid: "#ff4f6d", tip: "#ffc4a3", light: "255,95,110", core: "#ffc247" },
    moon: { deep: "#8271c9", mid: "#e3d8ff", tip: "#ffffff", light: "225,210,255", core: "#ffc32e" }
  };

  var SPECIES = {
    daisy: ["moon", "magenta", "violet", "sun", "cyan"],
    dahlia: ["magenta", "coral", "violet"],
    poppy: ["sun", "coral", "magenta"],
    tulip: ["magenta", "sun", "coral", "cyan"],
    allium: ["cyan", "violet", "magenta"],
    bells: ["cyan", "moon", "violet"]
  };
  var PLANT_ORDER = ["dahlia", "daisy", "allium", "poppy", "tulip", "daisy", "bells", "dahlia", "allium", "poppy", "tulip"];

  // Hand-placed garden: [x, head y (both as fractions), radius, species, palette].
  // The bottom-left (avatar) and top-right (clock chip) stay free of focal blooms.
  var WIDE = [
    [.030, .60, 23, "dahlia", "violet"], [.098, .70, 17, "daisy", "moon"], [.150, .53, 14, "allium", "cyan"],
    [.255, .70, 21, "poppy", "coral"], [.305, .86, 13, "daisy", "sun"], [.345, .57, 20, "tulip", "magenta"],
    [.428, .74, 30, "dahlia", "magenta"], [.508, .60, 15, "bells", "cyan"], [.562, .83, 18, "poppy", "sun"],
    [.625, .63, 25, "daisy", "violet"], [.692, .46, 18, "allium", "magenta"], [.765, .73, 32, "dahlia", "coral"],
    [.822, .54, 17, "tulip", "sun"], [.880, .69, 24, "daisy", "moon"], [.936, .46, 21, "poppy", "sun"],
    [.975, .76, 18, "allium", "cyan"], [.668, .89, 13, "poppy", "magenta"],
    // close to the viewer, cropped by the bottom edge
    [.348, .975, 17, "dahlia", "violet"], [.505, .99, 21, "daisy", "magenta"], [.842, .985, 22, "daisy", "sun"],
    [.992, .945, 30, "dahlia", "magenta"]
  ];
  var NARROW = [
    [.055, .55, 22, "dahlia", "violet"], [.200, .64, 17, "daisy", "moon"], [.325, .53, 14, "allium", "cyan"],
    [.462, .73, 28, "dahlia", "magenta"], [.575, .55, 17, "tulip", "sun"], [.630, .85, 15, "poppy", "coral"],
    [.712, .51, 21, "daisy", "violet"], [.838, .72, 30, "dahlia", "coral"], [.940, .50, 18, "poppy", "sun"],
    [.545, .985, 18, "daisy", "magenta"], [.975, .95, 22, "allium", "cyan"]
  ];

  /* ---------- tiny helpers ---------- */
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function easeOut(t) { var u = 1 - clamp(t, 0, 1); return 1 - u * u * u; }
  function spring(t) { return t <= 0 ? 0 : t > 1.5 ? 1 : 1 - Math.exp(-5.5 * t) * Math.cos(10 * t); }
  function random(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function pick(rand, list) { return list[Math.floor(rand() * list.length)]; }
  function gradient(gr, stops) { stops.forEach(function (s) { gr.addColorStop(s[0], s[1]); }); return gr; }
  function linear(g, x0, y0, x1, y1, stops) { return gradient(g.createLinearGradient(x0, y0, x1, y1), stops); }
  function radial(g, x, y, r0, r1, stops) { return gradient(g.createRadialGradient(x, y, r0, x, y, r1), stops); }
  function rgba(rgb, a) { return "rgba(" + rgb + "," + a + ")"; }
  function disc(g, x, y, r, fill) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = fill; g.fill(); }
  function offscreen(w, h, scale, paint) {
    var c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    var g = c.getContext("2d");
    g.scale(scale, scale);
    paint(g);
    return c;
  }
  function centred(size, scale, paint) {
    return offscreen(size, size, scale, function (g) { g.translate(size / 2, size / 2); paint(g); });
  }

  /* ---------- flower art (all painted at radius REF around 0,0) ---------- */
  var SHAPES = {
    spoon: function (g, l, w) {
      g.moveTo(0, 0);
      g.bezierCurveTo(w * .3, -l * .22, w * 1.2, -l * .66, w * .55, -l * .96);
      g.quadraticCurveTo(w * .22, -l * 1.05, 0, -l * .91);
      g.quadraticCurveTo(-w * .22, -l * 1.05, -w * .55, -l * .96);
      g.bezierCurveTo(-w * 1.2, -l * .66, -w * .3, -l * .22, 0, 0);
    },
    point: function (g, l, w) {
      g.moveTo(0, 0);
      g.bezierCurveTo(w, -l * .25, w * .85, -l * .74, 0, -l);
      g.bezierCurveTo(-w * .85, -l * .74, -w, -l * .25, 0, 0);
    },
    broad: function (g, l, w) {
      g.moveTo(0, 0);
      g.bezierCurveTo(w * .95, -l * .18, w * 1.4, -l * .84, w * .5, -l);
      g.quadraticCurveTo(w * .12, -l * .9, -w * .12, -l * .99);
      g.bezierCurveTo(-w * .95, -l * 1.08, -w * 1.4, -l * .6, 0, 0);
    },
    cup: function (g, l, w) {
      g.moveTo(0, 0);
      g.bezierCurveTo(w * 1.25, -l * .04, w * 1.3, -l * .62, w * .5, -l);
      g.bezierCurveTo(-w * .2, -l * .74, -w * .9, -l * .4, 0, 0);
    }
  };

  // Rings: [shape, petal count, length, half width, turn, shade] as fractions of REF.
  var RINGS = {
    daisy: [["spoon", 13, 1.08, .19, 0, "mid"], ["spoon", 13, .64, .1, .24, "inner"]],
    dahlia: [["point", 13, 1.1, .27, 0, "outer"], ["point", 11, .84, .23, .27, "mid"], ["point", 8, .56, .19, .05, "inner"]],
    poppy: [["broad", 3, 1.04, .52, .3, "outer"], ["broad", 3, .93, .5, 1.35, "mid"]]
  };
  var CENTRES = { daisy: .3, dahlia: .17, poppy: .24 };

  function shadeStops(pal, shade) {
    if (shade === "outer") return [[.1, pal.deep], [1, pal.mid]];
    if (shade === "mid") return [[0, pal.deep], [.45, pal.mid], [1, pal.tip]];
    return [[0, pal.mid], [1, pal.tip]];
  }

  function petal(g, shape, len, wid, fill) {
    g.beginPath();
    SHAPES[shape](g, len, wid);
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = "rgba(255,255,255,.26)";
    g.lineWidth = .8;
    g.stroke();
  }

  function paintRadial(g, kind, pal, open) {
    RINGS[kind].forEach(function (ring) {
      var len = ring[2] * REF * (.5 + .5 * open), wid = ring[3] * REF * (.7 + .3 * open);
      var fill = linear(g, 0, 0, 0, -len, shadeStops(pal, ring[5]));
      for (var i = 0; i < ring[1]; i++) {
        var a = ring[4] + i * TAU / ring[1];
        a = Math.atan2(Math.sin(a), Math.cos(a));
        g.save();
        g.rotate(a * (.14 + .86 * open));
        petal(g, ring[0], len, wid, fill);
        g.beginPath();
        g.moveTo(0, -len * .2);
        g.lineTo(0, -len * .72);
        g.strokeStyle = "rgba(255,255,255,.2)";
        g.stroke();
        g.restore();
      }
    });
    paintCentre(g, kind, pal, open);
  }

  function paintCentre(g, kind, pal, open) {
    var r = CENTRES[kind] * REF * (.6 + .4 * open), dark = kind === "poppy";
    disc(g, 0, 0, r, radial(g, -r * .35, -r * .35, 0, r * 1.5, dark ?
      [[0, "#6a2160"], [1, "#1c0620"]] : [[0, "#fff6b0"], [.5, pal.core], [1, "#a84c06"]]));
    for (var i = 1; i < 20; i++) {
      var d = Math.sqrt(i / 20) * r * .84, a = i * 2.39996;
      disc(g, Math.cos(a) * d, Math.sin(a) * d, r * .075, i % 2 ? "rgba(255,250,205,.85)" : "rgba(130,55,0,.6)");
    }
    if (!dark) return;
    for (var k = 0; k < 13; k++) {
      var t = k * TAU / 13, reach = r * (1.55 + .3 * (k % 2)) * open;
      g.beginPath();
      g.moveTo(Math.cos(t) * r * .7, Math.sin(t) * r * .7);
      g.lineTo(Math.cos(t) * reach, Math.sin(t) * reach);
      g.strokeStyle = "rgba(40,6,40,.8)";
      g.lineWidth = 1.1;
      g.stroke();
      disc(g, Math.cos(t) * reach, Math.sin(t) * reach, 1.7, "#ffe27a");
    }
  }

  function paintTulip(g, pal, open) {
    var h = REF * 1.5, w = REF * .58, spread = .06 + .3 * open;
    g.save();
    g.translate(0, REF * .55);
    petal(g, "point", h * 1.04, w * 1.1, linear(g, 0, 0, 0, -h, [[0, pal.deep], [1, pal.mid]]));
    [-1, 1].forEach(function (side) {
      g.save();
      g.scale(side, 1);
      g.rotate(spread);
      petal(g, "cup", h, w, linear(g, 0, 0, w, -h, [[0, pal.deep], [.55, pal.mid], [1, pal.tip]]));
      g.restore();
    });
    petal(g, "point", h * .78, w * .82, linear(g, 0, 0, 0, -h * .78, [[0, pal.deep], [.6, pal.mid], [1, pal.tip]]));
    g.restore();
  }

  function star(g, x, y, r, fill) {
    g.beginPath();
    for (var k = 0; k < 10; k++) {
      var a = k * TAU / 10 + x, d = k % 2 ? r * .48 : r * 1.3;
      g[k ? "lineTo" : "moveTo"](x + Math.cos(a) * d, y + Math.sin(a) * d);
    }
    g.fillStyle = fill;
    g.fill();
  }

  function paintAllium(g, pal, open) {
    var R = REF * 1.02 * clamp(open, .12, 1.2), count = 46;
    disc(g, 0, 0, R * 1.05, radial(g, 0, 0, 0, R * 1.05, [[0, rgba(pal.light, .45)], [1, rgba(pal.light, 0)]]));
    for (var i = 0; i < count; i++) {          // back florets first
      var z = -.45 + 1.45 * (i + .5) / count, rr = Math.sqrt(Math.max(0, 1 - z * z)), a = i * 2.39996;
      var x = Math.cos(a) * rr * R, y = Math.sin(a) * rr * R;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(x, y);
      g.strokeStyle = rgba(pal.light, .34);
      g.lineWidth = 1;
      g.stroke();
      star(g, x, y, REF * (.11 + .055 * z), z < .05 ? pal.deep : z < .55 ? pal.mid : pal.tip);
      if (i % 5 === 0) disc(g, x, y, REF * .035, "#ffe98a");
    }
  }

  function paintHead(g, kind, pal, open) {
    if (kind === "tulip") paintTulip(g, pal, open);
    else if (kind === "allium") paintAllium(g, pal, open);
    else paintRadial(g, kind, pal, open);
  }

  function paintBell(g, pal) {                 // hangs downward from 0,0
    var h = REF * 1.1, w = REF * .64;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(w * .78, h * .02, w * .5, h * .6, w, h * .9);
    g.quadraticCurveTo(w * .62, h * .84, w * .4, h * 1.05);
    g.quadraticCurveTo(w * .18, h * .88, 0, h * 1.07);
    g.quadraticCurveTo(-w * .18, h * .88, -w * .4, h * 1.05);
    g.quadraticCurveTo(-w * .62, h * .84, -w, h * .9);
    g.bezierCurveTo(-w * .5, h * .6, -w * .78, h * .02, 0, 0);
    g.fillStyle = linear(g, 0, 0, 0, h, [[0, pal.deep], [.45, pal.mid], [1, pal.tip]]);
    g.fill();
    g.strokeStyle = "rgba(255,255,255,.4)";
    g.lineWidth = 1.2;
    g.stroke();
    disc(g, 0, h * 1.12, REF * .13, "#ffe27a");
    disc(g, 0, 1, REF * .17, "#5fae45");
  }

  function paintWing(g) {                      // right-hand pair, body at 0,0
    g.beginPath();
    g.moveTo(1, -1);
    g.bezierCurveTo(4, -15, 19, -19, 19, -9);
    g.quadraticCurveTo(17, 1, 1, 1);
    g.fillStyle = linear(g, 0, 0, 18, -13, [[0, "#3b1e8f"], [.55, "#2fd4f5"], [1, "#e4fdff"]]);
    g.fill();
    g.beginPath();
    g.moveTo(1, 1);
    g.bezierCurveTo(12, 0, 17, 9, 11, 13);
    g.bezierCurveTo(5, 16, 2, 8, 1, 2);
    g.fillStyle = linear(g, 0, 0, 13, 12, [[0, "#3b1e8f"], [.6, "#ff3ea5"], [1, "#ffc9ea"]]);
    g.fill();
    disc(g, 14.5, -10, 1.6, "#fff3a8");
    disc(g, 11, -5, 1.1, "#ffffff");
    disc(g, 9, 9, 1.5, "#fff3a8");
  }

  function paintFern(g, len) {                 // grows upward from 0,0, curling right
    var bend = len * .34;
    for (var i = 1; i < 15; i++) {
      var u = i / 15, x = bend * u * u, y = -len * u, size = len * .17 * (1 - u * .72);
      var lean = Math.atan2(2 * bend * u, len);
      [-1, 1].forEach(function (side) {
        g.save();
        g.translate(x, y);
        g.rotate(lean + side * 1.05);
        g.beginPath();
        SHAPES.point(g, size * 1.5, size * .34);
        g.fillStyle = linear(g, 0, 0, 0, -size * 1.5, [[0, "#14463c"], [1, side < 0 ? "#4f9e62" : "#2f7a55"]]);
        g.fill();
        g.restore();
      });
    }
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(0, -len * .5, bend, -len);
    g.strokeStyle = "#63ab5c";
    g.lineWidth = 1.3;
    g.stroke();
  }

  function glowSprite(size, stops) {
    return centred(size, 1, function (g) { disc(g, 0, 0, size / 2, radial(g, 0, 0, 0, size / 2, stops)); });
  }

  function paintCloud(g) {                     // flat, overlapping puffs so it reads as one wisp
    g.scale(1, .5);
    [[46, 66, 30], [68, 56, 34], [92, 52, 40], [116, 58, 36], [138, 66, 30], [160, 72, 24], [80, 72, 32], [112, 74, 32]].forEach(function (p) {
      disc(g, p[0], p[1], p[2], radial(g, p[0], p[1] - p[2] * .3, 0, p[2],
        [[0, "rgba(200,182,255,.085)"], [.55, "rgba(176,156,245,.055)"], [1, "rgba(160,140,240,0)"]]));
    });
  }

  function makeSprites(scale) {
    var size = REF * PAD * 2, heads = {}, bells = {}, glows = {};
    Object.keys(SPECIES).forEach(function (kind) {
      if (kind === "bells") return;
      SPECIES[kind].forEach(function (name) {
        heads[kind + name] = centred(size, scale, function (g) { paintHead(g, kind, PALETTES[name], 1); });
      });
    });
    Object.keys(PALETTES).forEach(function (name) {
      var light = PALETTES[name].light;
      bells[name] = centred(size * 1.1, scale, function (g) { paintBell(g, PALETTES[name]); });
      glows[name] = glowSprite(96, [[0, rgba(light, .85)], [.3, rgba(light, .34)], [1, rgba(light, 0)]]);
    });
    return {
      heads: heads, bells: bells, glows: glows,
      fly: glowSprite(64, [[0, "rgba(255,255,230,1)"], [.1, "rgba(250,255,120,1)"], [.2, "rgba(208,255,62,.6)"], [.45, "rgba(176,232,60,.2)"], [1, "rgba(146,214,82,0)"]]),
      mist: offscreen(320, 70, 1, function (g) {
        g.scale(1, 70 / 320);
        disc(g, 160, 160, 160, radial(g, 160, 160, 0, 160, [[0, "rgba(150,135,255,.22)"], [1, "rgba(150,135,255,0)"]]));
      }),
      cloud: offscreen(190, 58, 1, paintCloud),
      wing: centred(44, scale * 1.4, paintWing),
      fern: offscreen(90, 110, scale, function (g) { g.translate(30, 106); paintFern(g, 100); })
    };
  }

  /* ---------- sky, moon and distant hills (painted once per size) ---------- */
  function paintSky(g, W, H, s, rand) {
    g.fillStyle = linear(g, 0, 0, 0, H, [[0, "#08051c"], [.36, "#170c48"], [.66, "#3b1e8f"], [.8, "#6d2a9e"], [1, "#1b0f48"]]);
    g.fillRect(0, 0, W, H);
    [[.72, .8, .42, "255,62,165", .34], [.06, .82, .36, "53,224,255", .2], [.46, .2, .3, "142,92,247", .16]].forEach(function (n) {
      var r = W * n[2];
      disc(g, W * n[0], H * n[1], r, radial(g, W * n[0], H * n[1], 0, r, [[0, rgba(n[3], n[4])], [1, rgba(n[3], 0)]]));
    });
    for (var i = 0; i < W * H / 1100; i++) {
      var y = rand() * H * .66, big = rand() > .93;
      disc(g, rand() * W, y, big ? 1.1 : .35 + rand() * .45, "rgba(235,230,255," + (.18 + rand() * .6) * (1 - y / H) + ")");
    }
    paintMoon(g, W * (W < 500 ? .4 : .235), H * (W < 500 ? .32 : .29), 23 * s);
    paintHills(g, W, H, s, rand);
  }

  function paintMoon(g, x, y, r) {
    disc(g, x, y, r * 5.4, radial(g, x, y, r * .8, r * 5.4,
      [[0, "rgba(255,236,200,.34)"], [.22, "rgba(196,160,255,.15)"], [1, "rgba(140,110,255,0)"]]));
    disc(g, x, y, r, radial(g, x - r * .3, y - r * .3, 0, r * 1.5, [[0, "#fffef6"], [.6, "#ffefc0"], [1, "#e4c690"]]));
    g.save();
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.clip();
    [[.28, -.2, .34], [-.3, .28, .26], [.34, .42, .2], [-.12, -.42, .13], [.02, .06, .12]].forEach(function (c) {
      var cx = x + c[0] * r, cy = y + c[1] * r, cr = c[2] * r;
      disc(g, cx, cy, cr, radial(g, cx, cy, 0, cr, [[0, "rgba(176,140,120,.34)"], [.7, "rgba(176,140,120,.22)"], [1, "rgba(176,140,120,0)"]]));
    });
    g.restore();
  }

  function ridge(g, W, H, yAt, fill) {
    g.beginPath();
    g.moveTo(0, H);
    for (var x = 0; x <= W + 8; x += 8) g.lineTo(x, yAt(x));
    g.lineTo(W + 8, H);
    g.fillStyle = fill;
    g.fill();
  }

  function paintHills(g, W, H, s, rand) {
    function far(x) { return H * (.69 + .05 * Math.sin(x * .011 + 1) + .022 * Math.sin(x * .029)); }
    function near(x) { return H * (.8 + .045 * Math.sin(x * .008 + 3.6) + .018 * Math.sin(x * .033 + 1)); }
    ridge(g, W, H, far, linear(g, 0, H * .6, 0, H, [[0, "#35208a"], [1, "#1c1158"]]));
    for (var i = 0; i < W / 11; i++) {          // bushes and far-off blossoms
      var x = rand() * W;
      disc(g, x, far(x) + 2, (2 + rand() * 6) * s, "#2a1872");
      if (i % 2) disc(g, x + rand() * 14 - 7, far(x) + 4 + rand() * 12, .9 + rand(), rgba(PALETTES[pick(rand, ["magenta", "cyan", "sun", "moon"])].light, .6));
    }
    g.fillStyle = linear(g, 0, H * .66, 0, H * .86, [[0, "rgba(160,130,255,0)"], [.6, "rgba(160,130,255,.2)"], [1, "rgba(160,130,255,0)"]]);
    g.fillRect(0, H * .66, W, H * .2);
    ridge(g, W, H, near, linear(g, 0, H * .74, 0, H, [[0, "#1a1152"], [.6, "#0c1c30"], [1, "#061510"]]));
    for (var k = 0; k < W / 9; k++) {
      var bx = rand() * W;
      disc(g, bx, near(bx) + 3, (2 + rand() * 7) * s, "#171049");
    }
  }

  /* ---------- garden layout (seeded, so a resize keeps the same garden) ---------- */
  function makeFlower(o) {
    return {
      kind: o.kind, pal: o.pal, r: o.r, x: o.x, y: o.y, root: o.root, curve: o.curve, phase: o.phase,
      tilt: o.tilt, born: o.born, depth: o.depth, die: null, popped: o.born < 0,
      bend: 0, speed: 0, tipX: o.x, tipY: o.y
    };
  }

  function flowerAt(rand, s, x, y, r, kind, pal, born, depth) {
    return makeFlower({
      kind: kind, pal: pal, r: r, x: x, y: y, born: born, depth: depth,
      root: x + (rand() - .5) * 38 * s, curve: (rand() - .5) * 20 * s,
      phase: rand() * TAU, tilt: (rand() - .5) * .34
    });
  }

  function grassLayer(rand, W, H, s, spec) {
    var blades = [], count = Math.round(W / spec.gap);
    for (var i = 0; i < count; i++) {
      var x = (i + rand()) * W / count, clump = .72 + .28 * Math.sin(x * .045 + spec.gap * 3);
      blades.push({
        x: x, y: H + 3, h: lerp(spec.min, spec.max, rand()) * clump * s,
        w: (1.1 + rand() * 1.5) * s * spec.thick, lean: (rand() - .5) * .42
      });
    }
    return { blades: blades, amp: spec.amp, top: H - spec.max * s, colours: spec.colours };
  }

  function buildGrass(rand, W, H, s) {
    return [
      { gap: 3.6, min: 30, max: 72, thick: 1, amp: .09, colours: ["#2f8078", "#0c2630"] },
      { gap: 4.2, min: 20, max: 54, thick: 1.15, amp: .12, colours: ["#56ae58", "#0b2619"] },
      { gap: 4.8, min: 10, max: 34, thick: 1.3, amp: .15, colours: ["#92d652", "#0f2c14"] }
    ].map(function (spec) { return grassLayer(rand, W, H, s, spec); });
  }

  function buildGarden(W, H) {
    var rand = random(SEED), s = clamp(H / 260, .8, 1.15);
    var main = (W < 500 ? NARROW : WIDE).map(function (f) {
      return flowerAt(rand, s, f[0] * W, f[1] * H, f[2] * s, f[3], f[4], -100, f[1] > .93 ? 2 : 1);
    }).sort(function (a, b) { return a.y - b.y; });
    var back = [], count = Math.round(W / 46);
    for (var i = 0; i < count; i++) {
      var kind = pick(rand, ["daisy", "allium", "daisy", "tulip", "poppy"]);
      back.push(flowerAt(rand, s, (i + .2 + rand() * .6) * W / count, H * (.66 + rand() * .15),
        (6.5 + rand() * 3.5) * s, kind, pick(rand, SPECIES[kind]), -100, 0));
    }
    return {
      s: s, main: main.filter(function (f) { return f.depth === 1; }), near: main.filter(function (f) { return f.depth === 2; }),
      back: back, grass: buildGrass(rand, W, H, s),
      stalks: scatter(Math.round(W / 30), function (i, n) {
        return { x: (i + rand()) * W / n, h: (44 + rand() * 46) * s, lean: (rand() - .5) * .3, phase: rand() * TAU };
      }),
      ferns: [[.012, .9, -.2, 1], [.29, .62, .15, -1], [.585, .72, -.1, 1], [.715, .6, .2, -1], [.992, .95, .1, -1]].map(function (f) {
        return { x: f[0] * W, size: f[1] * s, angle: f[2], flip: f[3], phase: rand() * TAU };
      }),
      tiny: scatter(Math.round(W / 24), function () {
        return { x: rand() * W, y: H - (3 + rand() * 20) * s, r: (1.7 + rand() * 1.7) * s, pal: pick(rand, ["moon", "sun", "magenta", "cyan"]), phase: rand() * TAU };
      }),
      flies: scatter(Math.round(clamp(W / 34, 10, 22)), function (i, n) {
        return { x: (i + rand()) * W / n, y: H * (.34 + rand() * .54), a: rand() * TAU, b: rand() * TAU,
          f: .25 + rand() * .35, blink: 1.1 + rand() * 1.6, size: (16 + rand() * 14) * s, ox: 0, oy: 0, px: 0, py: 0 };
      }),
      twinkles: scatter(Math.round(W / 26), function () {
        return { x: rand() * W, y: rand() * H * .5, r: .7 + rand() * 1.2, f: .8 + rand() * 2, phase: rand() * TAU };
      })
    };
  }

  function scatter(count, make) {
    var list = [];
    for (var i = 0; i < count; i++) list.push(make(i, count));
    return list;
  }

  /* ---------- the cover instance ---------- */
  function create(env) {
    var g = env.canvas.getContext("2d");
    if (!g) return null;
    env.canvas.style.touchAction = "pan-y";

    var W = 0, H = 0, dpr = 1, s = 1;
    var bg = null, art = null, garden = null, grassFill = [];
    var planted = [], sparks = [], petals = [], ripples = [];
    var clock = 0, still = false, planting = 0, interacted = false, hintFade = 1;
    var rand = random(SEED * 7);
    var visit = { x: 0, y: 0, at: -100 };
    var gust = { x: -1e4, next: 2.2 }, shooting = { next: 3.5, t: -1, x: 0, y: 0 };
    var ptr = { x: 0, y: 0, on: false, down: false, dragged: false, sx: 0, sy: 0, lx: 0, ly: 0, push: 0, last: 0 };
    var moth = { x: 0, y: 0, vx: 0, vy: 0, on: null, perched: true, until: 3, flap: 1 };

    function layout(width, height, ratio) {
      W = width; H = height; dpr = ratio;
      garden = buildGarden(W, H);
      s = garden.s;
      bg = offscreen(W, H, dpr, function (c) { paintSky(c, W, H, s, random(SEED + 1)); });
      art = makeSprites(dpr * clamp(s, .9, 1.15));
      grassFill = garden.grass.map(function (layer) {
        return linear(g, 0, layer.top, 0, H, [[0, layer.colours[0]], [1, layer.colours[1]]]);
      });
      perchOn(favourite());
    }

    function favourite() {
      var target = W * (W < 500 ? .835 : .432), best = garden.main[0];
      garden.main.forEach(function (f) { if (Math.abs(f.x - target) < Math.abs(best.x - target)) best = f; });
      return best;
    }
    function perchOn(f) {
      moth.on = f; moth.perched = true; moth.until = clock + 3;
      moth.x = f.tipX + f.r * .2; moth.y = f.tipY - f.r * .45; moth.vx = moth.vy = 0;
    }

    /* ----- simulation ----- */
    function wind(x, t) {
      var w = .62 * Math.sin(1.25 * t - x * .012) + .34 * Math.sin(2.2 * t - x * .029 + 2);
      return still ? w : w + gustAt(x) * 1.9;
    }
    function gustAt(x) {
      var d = (x - gust.x) / 90;
      return d > 3 || d < -3 ? 0 : Math.exp(-d * d);
    }
    function alive() { return planted.filter(function (f) { return f.die === null; }); }

    function plant(x, y, small) {
      var kind = PLANT_ORDER[planting % PLANT_ORDER.length];
      planting++;
      var r = (small ? 12 + rand() * 5 : 19 + rand() * 6) * s;
      if (kind === "bells") r *= .82;
      var head = clamp(y, H * .31, H - 13 * s), px = clamp(x, 10, W - 10);
      var f = flowerAt(rand, s, px, head, r, kind, pick(rand, SPECIES[kind]), clock, 1);
      f.curve = (rand() < .5 ? -1 : 1) * (16 + rand() * 20) * s;
      f.root = px - f.curve * (.5 + rand() * .7);
      planted.push(f);
      var live = alive();
      if (live.length > plantCap(W)) retire(live[0]);
      ripples.push({ x: px, y: head, t: 0 });
      visit = { x: px, y: head, at: clock };
      moth.on = f; moth.perched = false;
    }

    function retire(f) {
      f.die = clock;
      for (var i = 0; i < 6; i++) shed(f.tipX, f.tipY, PALETTES[f.pal].mid, 26);
      if (moth.on === f) { moth.on = favourite(); moth.perched = false; }
    }

    function shed(x, y, colour, force) {
      if (petals.length > 40) petals.shift();
      petals.push({ x: x, y: y, vx: (rand() - .3) * force, vy: -rand() * force * .8, rot: rand() * TAU,
        spin: (rand() - .5) * 6, size: (2.4 + rand() * 2.4) * s, colour: colour, age: 0, life: 2.6 + rand() * 2.4 });
    }

    function burst(f) {
      var pal = PALETTES[f.pal];
      for (var i = 0; i < 16; i++) {
        var a = i * TAU / 16 + rand() * .4, v = (45 + rand() * 80) * s;
        sparks.push({ x: f.tipX, y: f.tipY, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 18, age: 0,
          life: .55 + rand() * .55, size: (7 + rand() * 9) * s, pal: i % 4 ? f.pal : "sun" });
      }
      for (var k = 0; k < 4; k++) shed(f.tipX, f.tipY, pal.tip, 62);
      if (sparks.length > 120) sparks.splice(0, sparks.length - 120);
    }

    function stepWeather(dt) {
      if (clock > gust.next && gust.x < -9000) gust.x = -200;
      if (gust.x > -9000) {
        gust.x += dt * Math.max(230, W * .42);
        if (gust.x > W + 240) { gust.x = -1e4; gust.next = clock + 5 + rand() * 5; }
      }
      if (clock > shooting.next) {
        shooting = { next: clock + 7 + rand() * 7, t: 0, x: W * (.08 + rand() * .42), y: H * (.04 + rand() * .14) };
      }
      if (shooting.t >= 0) shooting.t += dt;
      if (shooting.t > .9) shooting.t = -1;
      if (rand() < dt * (1.1 + (gust.x > -9000 ? 4 : 0))) {
        var f = pick(rand, garden.main);
        shed(f.tipX, f.tipY, PALETTES[f.pal].tip, 14);
      }
    }

    function stepParticles(dt) {
      sparks = sparks.filter(function (p) {
        p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt;
        p.vx *= 1 - 2.6 * dt; p.vy = p.vy * (1 - 2.6 * dt) + 34 * dt;
        return p.age < p.life;
      });
      petals = petals.filter(function (p) {
        p.age += dt;
        p.vx += (wind(p.x, clock) * 26 + 8 - p.vx) * dt * .9;
        p.vy += (13 + Math.sin(p.rot) * 12 - p.vy) * dt * 1.2;
        p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.spin * dt;
        return p.age < p.life && p.y < H + 8;
      });
      ripples = ripples.filter(function (r) { r.t += dt; return r.t < 1.1; });
    }

    function stepFlower(f, dt) {
      var target = 0;
      if (ptr.push > .01) {
        var dx = f.tipX - ptr.x, dy = f.tipY - ptr.y, range = f.r + 40 * s, d = Math.sqrt(dx * dx + dy * dy);
        if (d < range) target = (dx < 0 ? -1 : 1) * (1 - d / range) * 24 * s * ptr.push;
      }
      f.speed += ((target - f.bend) * 80 - f.speed * 5.5) * dt;
      f.bend += f.speed * dt;
      if (!f.popped && clock - f.born > .34) { f.popped = true; burst(f); }
    }

    function stepMoth(dt) {
      var f = moth.on, tx = f.tipX + f.r * .2, ty = f.tipY - f.r * .45;
      if (moth.perched) {
        moth.x = tx; moth.y = ty;
        moth.flap = .72 + .28 * Math.cos(clock * 2.6);
        if (clock < moth.until) return;
        var choices = garden.main.filter(function (o) { return o !== f && o.x > W * .22 && o.r > 12 * s; });
        moth.on = pick(rand, choices.length ? choices : garden.main);
        moth.perched = false;
        moth.vy = -60;
        return;
      }
      var dx = tx - moth.x, dy = ty - moth.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      var v = Math.min(95, 14 + d * 1.7), ease = Math.min(1, dt * 2.6);
      moth.vx += (dx / d * v - moth.vx) * ease;
      moth.vy += (dy / d * v - moth.vy) * ease;
      var flutter = Math.min(1, d / 50);
      moth.x += (moth.vx + Math.sin(clock * 4.3) * 22 * flutter) * dt;
      moth.y += (moth.vy + Math.sin(clock * 9.5) * 46 * flutter) * dt;
      moth.flap = .16 + .84 * Math.abs(Math.cos(clock * 15));
      if (d < 4) { moth.perched = true; moth.until = clock + 4 + rand() * 4; }
    }

    function stepFlies(dt) {
      garden.flies.forEach(function (f) {
        var tx = 0, ty = 0, lure = ptr.on ? ptr : clock - visit.at < 3.5 ? visit : null;
        if (lure) {
          var dx = lure.x - f.px, dy = lure.y - f.py, d = Math.sqrt(dx * dx + dy * dy);
          if (d < 170) { tx = (f.ox + dx + Math.cos(f.a + clock * 2) * 22) * .85; ty = (f.oy + dy + Math.sin(f.a + clock * 2) * 18) * .85; }
        }
        var k = Math.min(1, dt * (lure ? 1.3 : .6));
        f.ox += (tx - f.ox) * k;
        f.oy += (ty - f.oy) * k;
      });
    }

    function step(dt) {
      clock += dt;
      ptr.push = ptr.on ? Math.min(1, ptr.push + dt * 8) : Math.max(0, ptr.push - dt * 4);
      if (interacted) hintFade = Math.max(0, hintFade - dt * 2.5);
      stepWeather(dt);
      planted = planted.filter(function (f) { return f.die === null || clock - f.die < 1.2; });
      garden.back.concat(garden.main, garden.near, planted).forEach(function (f) { stepFlower(f, dt); });
      stepFlies(dt);
      stepMoth(dt);
      stepParticles(dt);
    }

    // Motion off: everything fully open, nothing caught half way.
    function settle() {
      planted = alive();
      planted.forEach(function (f) { f.born = -100; f.popped = true; });
      garden.back.concat(garden.main, garden.near, planted).forEach(function (f) { f.bend = f.speed = 0; });
      garden.flies.forEach(function (f) { f.ox = f.oy = 0; });
      sparks = []; petals = []; ripples = [];
      gust.x = -1e4; shooting.t = -1; ptr.on = ptr.down = false; ptr.push = 0;
    }

    /* ----- drawing ----- */
    function drawGrass(index, t) {
      var layer = garden.grass[index], list = layer.blades;
      g.beginPath();
      for (var i = 0; i < list.length; i++) {
        var b = list[i], off = (b.lean + wind(b.x, t) * layer.amp) * b.h;
        if (ptr.push > .01) {
          var dx = b.x - ptr.x, dy = b.y - b.h * .6 - ptr.y, d = dx * dx + dy * dy;
          if (d < 3600) off += (dx < 0 ? -1 : 1) * (1 - Math.sqrt(d) / 60) * b.h * .7 * ptr.push;
        }
        var tx = b.x + off, ty = b.y - b.h + Math.abs(off) * .2;
        g.moveTo(b.x - b.w, b.y);
        g.quadraticCurveTo(b.x - b.w * .4 + off * .22, b.y - b.h * .66, tx, ty);
        g.quadraticCurveTo(b.x + b.w * .6 + off * .22, b.y - b.h * .56, b.x + b.w, b.y);
      }
      g.fillStyle = grassFill[index];
      g.fill();
    }

    function stemOf(f, t, grow, droop) {
      var base = H + 5, len = base - f.y;
      var sway = wind(f.x + f.phase * 9, t) * len * .045 + Math.sin(t * 1.7 + f.phase) * 1.4 + f.bend;
      var tx = f.x + sway, ty = f.y + sway * sway / (2 * len) + droop;
      function ox(x) { return f.root + (x - f.root) * grow; }
      function oy(y) { return base + (y - base) * grow; }
      return {
        bx: f.root, by: base, ax: ox(f.root), ay: oy(base - len * .5),
        cx: ox(f.x + sway * .3 + f.curve), cy: oy(f.y + len * .34), tx: ox(tx), ty: oy(ty)
      };
    }

    function along(a, b, c, d, u) {
      var v = 1 - u;
      return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;
    }

    function drawStem(f, p, grow) {
      var front = f.depth > 0;
      g.beginPath();
      g.moveTo(p.bx, p.by);
      g.bezierCurveTo(p.ax, p.ay, p.cx, p.cy, p.tx, p.ty);
      g.strokeStyle = front ? "#48963f" : "#2b6a5c";
      g.lineWidth = (front ? 2.3 : 1.4) * s;
      g.lineCap = "round";
      g.stroke();
      if (!front || f.r < 11 * s) return;
      var leaves = [[.4, 1, "#3f8c41"], [.62, -1, "#62ad45"]];
      if (p.by - p.ty > 140 * s) leaves.push([.8, 1, "#62ad45"]);
      leaves.forEach(function (leaf) {
        var u = leaf[0], side = leaf[1] * (f.phase > Math.PI ? 1 : -1), size = f.r * .95 * grow;
        g.save();
        g.translate(along(p.bx, p.ax, p.cx, p.tx, u), along(p.by, p.ay, p.cy, p.ty, u));
        g.rotate(side * (1.15 - .2 * Math.sin(clock * 1.5 + f.phase)));
        g.beginPath();
        SHAPES.point(g, size * 1.15, size * .34);
        g.fillStyle = leaf[2];
        g.fill();
        g.restore();
      });
    }

    function glow(name, x, y, radius, alpha) {
      if (alpha <= .01) return;
      g.globalCompositeOperation = "lighter";
      var before = g.globalAlpha;
      g.globalAlpha = before * Math.min(1, alpha);
      g.drawImage(art.glows[name], x - radius, y - radius, radius * 2, radius * 2);
      g.globalAlpha = before;
      g.globalCompositeOperation = "source-over";
    }

    function glowLevel(f, t) {
      var level = .22 + .1 * Math.sin(t * 1.4 + f.phase) + (still ? 0 : gustAt(f.x) * .34);
      for (var i = 0; i < ripples.length; i++) {
        var r = ripples[i], dx = f.tipX - r.x, dy = f.tipY - r.y;
        var d = (Math.sqrt(dx * dx + dy * dy) - r.t * 260) / 30;
        level += Math.exp(-d * d) * (1 - r.t / 1.1) * .45;
      }
      return level;
    }

    function drawHead(f, p, open, scale, settled) {
      var k = f.r / REF * scale;
      g.save();
      g.translate(p.tx, p.ty);
      g.rotate(Math.atan2(p.tx - p.cx, p.cy - p.ty) * .55 + f.tilt);
      g.scale(k, k * (f.kind === "tulip" || f.kind === "allium" ? 1 : .88));
      if (settled) {
        var half = REF * PAD;
        g.drawImage(art.heads[f.kind + f.pal], -half, -half, half * 2, half * 2);
      } else paintHead(g, f.kind, PALETTES[f.pal], open);
      g.restore();
    }

    // Bell flowers: the stem arches over and the bells hang from the arch, opening one by one.
    function drawBells(f, p, t, age) {
      var side = f.phase > Math.PI ? 1 : -1, reach = f.r * 2.5 * side;
      var ex = p.tx + reach, ey = p.ty + f.r * .85, cx = p.tx + reach * .42, cy = p.ty - f.r * 1.05;
      var grown = easeOut((age - .25) / .4);
      if (grown <= 0) return;
      g.beginPath();
      g.moveTo(p.tx, p.ty);
      g.quadraticCurveTo(lerp(p.tx, cx, grown), lerp(p.ty, cy, grown),
        lerp(p.tx, lerp(cx, ex, grown), grown), lerp(p.ty, lerp(cy, ey, grown), grown));
      g.strokeStyle = "#48963f";
      g.lineWidth = 1.7 * s;
      g.stroke();
      var half = REF * PAD * 1.1;
      [.2, .45, .7, 1].forEach(function (u, i) {
        var open = spring(age - .34 - i * .12);
        if (open <= 0) return;
        var v = 1 - u, k = f.r / REF * (.92 - i * .08) * open;
        g.save();
        g.translate(v * v * p.tx + 2 * v * u * cx + u * u * ex, v * v * p.ty + 2 * v * u * cy + u * u * ey);
        g.rotate(Math.sin(t * 2.1 + f.phase + i) * .16 - wind(f.x, t) * .1 - f.bend * .012);
        g.scale(k, k);
        g.drawImage(art.bells[f.pal], -half, -half, half * 2, half * 2);
        g.restore();
      });
    }

    // part: "stem", "head", or nothing for both.
    function drawFlower(f, t, part) {
      var age = still ? 10 : clock - f.born;
      var fading = f.die === null ? 0 : clamp((clock - f.die) / 1.2, 0, 1);
      var grow = easeOut(age / .42), open = spring(age - .3);
      var p = stemOf(f, t, grow, fading * fading * 34 * s);
      f.tipX = p.tx; f.tipY = p.ty;
      g.globalAlpha = (f.depth ? 1 : .8) * (1 - fading);
      if (part !== "head") drawStem(f, p, grow);
      if (part === "stem") { g.globalAlpha = 1; return; }
      if (f.kind === "bells") {
        glow(f.pal, p.tx + f.r * (f.phase > Math.PI ? 1.3 : -1.3), p.ty + f.r * .5, f.r * 2.8, glowLevel(f, t));
        drawBells(f, p, t, age);
      } else {
        var scale = age < .3 ? .2 * grow : lerp(.2, 1, open);
        glow(f.pal, p.tx, p.ty, f.r * 2.5 * scale, glowLevel(f, t));
        drawHead(f, p, open, scale * (1 - .35 * fading), age > 1.35);
      }
      g.globalAlpha = 1;
    }

    function drawSky(t) {
      g.drawImage(bg, 0, 0, W, H);
      garden.twinkles.forEach(function (w) {
        var a = .5 + .5 * Math.sin(t * w.f + w.phase), r = w.r * (.5 + a);
        g.fillStyle = "rgba(255,246,230," + (.15 + .75 * a * a) + ")";
        g.beginPath();
        g.moveTo(w.x - r * 2, w.y);
        g.quadraticCurveTo(w.x, w.y, w.x, w.y - r * 2);
        g.quadraticCurveTo(w.x, w.y, w.x + r * 2, w.y);
        g.quadraticCurveTo(w.x, w.y, w.x, w.y + r * 2);
        g.quadraticCurveTo(w.x, w.y, w.x - r * 2, w.y);
        g.fill();
      });
      drawShootingStar();
      g.drawImage(art.cloud, (t * 5 + W * .12) % (W + 220) - 190, H * .2, 190 * s, 58 * s);
      var drift = (t * 9) % (W + 340);
      g.drawImage(art.mist, drift - 320, H * .6, 320, 70 * s);
      g.drawImage(art.mist, W - (t * 6 + W * .3) % (W + 340), H * .68, 320, 62 * s);
    }

    function drawShootingStar() {
      if (shooting.t < 0) return;
      var u = shooting.t / .9, x = shooting.x + u * 210, y = shooting.y + u * 70;
      var a = Math.sin(u * Math.PI);
      g.strokeStyle = linear(g, x - 66, y - 22, x, y, [[0, "rgba(255,255,255,0)"], [1, "rgba(255,252,230," + a + ")"]]);
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(x - 66, y - 22);
      g.lineTo(x, y);
      g.stroke();
      disc(g, x, y, 1.6, "rgba(255,255,255," + a + ")");
    }

    function drawFerns(t) {
      garden.ferns.forEach(function (f) {
        g.save();
        g.translate(f.x, H + 4);
        g.scale(f.flip * f.size, f.size);
        g.rotate(f.angle + (wind(f.x, t) * .055 + Math.sin(t + f.phase) * .02) * f.flip);
        g.drawImage(art.fern, -30, -106, 90, 110);
        g.restore();
      });
    }

    // Tall seed grass: thin stalks tipped with a few grains that catch the moonlight.
    function drawStalks(t) {
      g.lineWidth = 1.1 * s;
      garden.stalks.forEach(function (k) {
        var off = (k.lean + wind(k.x, t) * .11 + Math.sin(t * 1.3 + k.phase) * .02) * k.h;
        var tx = k.x + off, ty = H - k.h + Math.abs(off) * .2;
        g.beginPath();
        g.moveTo(k.x, H + 2);
        g.quadraticCurveTo(k.x + off * .2, H - k.h * .6, tx, ty);
        g.strokeStyle = "rgba(120,190,130,.6)";
        g.stroke();
        g.beginPath();
        for (var i = 0; i < 6; i++) {
          var side = i % 2 ? 1 : -1, x = tx - off * i * .035 + side * 2.4 * s, y = ty + i * 3.4 * s;
          g.moveTo(x, y);
          g.ellipse(x, y, 1.5 * s, 3.2 * s, side * .5 + off * .012, 0, TAU);
        }
        g.fillStyle = k.phase > 2 ? "rgba(214,196,255,.72)" : "rgba(196,232,150,.72)";
        g.fill();
      });
    }

    function drawTiny(t) {
      garden.tiny.forEach(function (d) {
        var x = d.x + wind(d.x, t) * 2.6, pal = PALETTES[d.pal], turn = d.phase + wind(d.x, t) * .2;
        g.beginPath();
        for (var k = 0; k < 5; k++) {
          var a = turn + k * TAU / 5, px = x + Math.cos(a) * d.r, py = d.y + Math.sin(a) * d.r * .8;
          g.moveTo(px + d.r * .78, py);
          g.arc(px, py, d.r * .78, 0, TAU);
        }
        g.fillStyle = d.pal === "moon" ? pal.mid : pal.tip;
        g.fill();
        disc(g, x, d.y, d.r * .65, d.pal === "sun" ? "#e8791a" : "#ffc832");
      });
    }

    function drawMoth() {
      var k = 1.18 * s;
      g.save();
      g.translate(moth.x, moth.y);
      glow("cyan", 0, 0, 26 * s, .34);
      g.rotate(moth.perched ? -.16 : clamp(moth.vx * .004, -.4, .4));
      g.scale(k, k);
      [-1, 1].forEach(function (side) {
        g.save();
        g.scale(side * moth.flap, 1);
        g.drawImage(art.wing, -22, -22, 44, 44);
        g.restore();
      });
      g.fillStyle = "#1a0d3d";
      g.beginPath();
      g.ellipse(0, 1, 1.7, 7.5, 0, 0, TAU);
      g.fill();
      g.strokeStyle = "#e8dcff";
      g.lineWidth = .8;
      g.beginPath();
      g.moveTo(0, -6);
      g.quadraticCurveTo(-2, -12, -6, -13);
      g.moveTo(0, -6);
      g.quadraticCurveTo(2, -12, 6, -13);
      g.stroke();
      g.restore();
    }

    function drawParticles() {
      petals.forEach(function (p) {
        g.globalAlpha = Math.min(1, p.age * 5, (p.life - p.age) * 1.4);
        g.fillStyle = p.colour;
        g.beginPath();
        g.ellipse(p.x, p.y, p.size, p.size * (.24 + .3 * Math.abs(Math.sin(p.rot * 1.3))), p.rot, 0, TAU);
        g.fill();
      });
      g.globalAlpha = 1;
      sparks.forEach(function (p) {
        var left = 1 - p.age / p.life;
        glow(p.pal, p.x, p.y, p.size * (.35 + left * .5), left * .6);
        disc(g, p.x, p.y, 1.3 * left, "rgba(255,255,255," + left + ")");
      });
      ripples.forEach(function (r) {
        var fade = 1 - r.t / .8, reach = (1 - Math.pow(1 - Math.min(1, r.t / .8), 2)) * 86 * s;
        if (fade <= 0) return;
        g.fillStyle = "rgba(255,238,190," + .85 * fade * Math.min(1, r.t * 7) + ")";
        g.beginPath();
        for (var i = 0; i < 26; i++) {
          var a = i * TAU / 26 + r.x + Math.sin(i * 9.1) * .12, d = reach * (1 + .26 * Math.sin(i * 5.3));
          var x = r.x + Math.cos(a) * d, y = r.y + Math.sin(a) * d * .74, size = (i % 3 ? .9 : 1.7) * (.4 + fade * .6);
          g.moveTo(x + size, y);
          g.arc(x, y, size, 0, TAU);
        }
        g.fill();
      });
    }

    function drawFlies(t) {
      garden.flies.forEach(function (f) {
        f.px = f.x + Math.sin(t * f.f + f.a) * 30 * s + Math.sin(t * f.f * 2.3 + f.b) * 11 + f.ox;
        f.py = f.y + Math.cos(t * f.f * 1.3 + f.b) * 17 * s + Math.sin(t * f.f * 2.9 + f.a) * 6 + f.oy;
        var beat = .5 + .5 * Math.sin(t * f.blink + f.b * 3), size = f.size * (.75 + .45 * beat);
        g.globalAlpha = .24 + .76 * beat * beat;
        g.drawImage(art.fly, f.px - size / 2, f.py - size / 2, size, size);
      });
      g.globalAlpha = 1;
    }

    function drawHint(t) {
      if (still || hintFade <= 0) return;
      var label = "tap to plant";
      g.save();
      g.globalAlpha = hintFade;
      g.font = "600 " + (W < 500 ? 15 : 17) + "px Caveat, 'Bradley Hand', cursive";
      var width = g.measureText(label).width + 38, height = W < 500 ? 24 : 26;
      var x = 12, y = 12 + Math.sin(t * 2.2) * 1.5;
      g.beginPath();
      var end = height / 2;
      g.moveTo(x + end, y);
      g.arcTo(x + width, y, x + width, y + height, end);
      g.arcTo(x + width, y + height, x, y + height, end);
      g.arcTo(x, y + height, x, y, end);
      g.arcTo(x, y, x + width, y, end);
      g.fillStyle = "rgba(12,6,36,.74)";
      g.fill();
      g.strokeStyle = "rgba(255,255,255,.2)";
      g.lineWidth = 1;
      g.stroke();
      for (var k = 0; k < 5; k++) {
        var a = t * .7 + k * TAU / 5;
        disc(g, x + 15 + Math.cos(a) * 4, y + end + Math.sin(a) * 4, 2.8, "#ff7cc4");
      }
      disc(g, x + 15, y + end, 2.4, "#ffd34d");
      g.fillStyle = "#f6f1ff";
      g.textBaseline = "middle";
      g.textAlign = "left";
      g.fillText(label, x + 27, y + height / 2 + 1);
      g.restore();
    }

    function render(t) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawSky(t);
      drawGrass(0, t);
      garden.back.forEach(function (f) { drawFlower(f, t); });
      drawFerns(t);
      drawStalks(t);
      drawGrass(1, t);
      planted.forEach(function (f) { drawFlower(f, t, "stem"); });
      garden.main.forEach(function (f) { drawFlower(f, t); });
      planted.forEach(function (f) { drawFlower(f, t, "head"); });
      drawGrass(2, t);
      drawTiny(t);
      garden.near.forEach(function (f) { drawFlower(f, t); });
      drawParticles();
      if (still) perchOn(moth.on);
      drawMoth();
      drawFlies(t);
      drawHint(t);
    }

    function draw(timeMs, deltaMs) {
      if (!W || !H) return;
      // The shared loop may deliver one already queued frame after motion is switched off.
      still = !deltaMs || !TL.motion();
      env.canvas.style.cursor = still ? "default" : "pointer";
      if (still) settle();
      else step(deltaMs / 1000);
      render(still ? STILL_T : clock);
    }

    function dragTo(x, y) {
      var dx = x - ptr.lx, dy = y - ptr.ly;
      if (!ptr.dragged) {
        if (Math.abs(x - ptr.sx) + Math.abs(y - ptr.sy) < 12) return;
        ptr.dragged = true;
        interacted = true;
        plant(ptr.sx, ptr.sy, true);
        ptr.last = clock;
        return;
      }
      if (dx * dx + dy * dy < 34 * 34 || clock - ptr.last < .07) return;
      plant(x, y, true);
      ptr.lx = x; ptr.ly = y; ptr.last = clock;
    }

    // Planting happens on release (or once a drag starts), so a finger that only scrolls plants nothing.
    function pointer(type, x, y) {
      if (type === "leave") { ptr.on = ptr.down = false; return; }
      ptr.x = x; ptr.y = y; ptr.on = true;
      if (type === "down") {
        ptr.down = true; ptr.dragged = false;
        ptr.sx = ptr.lx = x; ptr.sy = ptr.ly = y;
      } else if (type === "move" && ptr.down) dragTo(x, y);
      else if (type === "up") {
        if (ptr.down && !ptr.dragged) { interacted = true; plant(x, y, false); }
        ptr.down = false;
      }
    }

    function resize(width, height, ratio) {
      if (!width || !height) return;
      var oldW = W || width, oldH = H || height, oldS = s, keep = alive().slice(-plantCap(width));
      layout(width, height, ratio);
      var grow = s / oldS;
      planted = keep.map(function (f) {
        var x = f.x / oldW * width, y = f.y / oldH * height;
        var copy = makeFlower(f);
        copy.x = copy.tipX = x; copy.y = copy.tipY = y;
        copy.r = f.r * grow; copy.curve = f.curve * grow;
        copy.root = x + (f.root - f.x) * grow; copy.born = -100; copy.popped = true;
        return copy;
      });
      sparks = []; petals = []; ripples = [];
    }

    function destroy() {
      planted = []; sparks = []; petals = []; ripples = [];
      if (bg) bg.width = bg.height = 0;
      bg = art = garden = null;
      W = H = 0;
    }

    layout(env.width, env.height, env.dpr);
    return { draw: draw, resize: resize, pointer: pointer, destroy: destroy };
  }

  TL.cover({ id: "bloom", label: "Night garden", create: create });
})();
;
// Biscuit the puppy, ported from the Second Look app (lib/widgets/biscuit/*.dart).
// Same 200 x 200 grid, palette and kinematics. Exposes window.TLArt.biscuit.
(function () {
  var art = window.TLArt = window.TLArt || {};
  var PI = Math.PI, TAU = PI * 2, DEG = PI / 180, sin = Math.sin, cos = Math.cos;
  var c, S, T; // context, frame state and action progress for the draw in flight

  var TAN = ["#FFDFAF", "#F3B262", "#D58336"], BODY_G = ["#F9C885", "#EA9C4C", "#C87229"];
  var BODY = "#EA9C4C", BODY_DEEP = "#C87229", BODY_LIGHT = "#F9C885", STRIPE = "#7B431D";
  var CREAM_LIGHT = "#FFFDF8", CREAM = "#F5DEC0", INK = "#1A2028", NAVY = "#1E4E7A";
  var SHADOW = "#132F4C", METAL = ["#F9FCFF", "#D0DCE8", "#7D92A8"], MASK = "#3D291E";
  var MOUTH = "#4B1B20", TONGUE = "#F2888A", TONGUE_DEEP = "#D06066", BLUSH = "#F08B72";

  // ── helpers ───────────────────────────────────────────────────────────
  var rgbCache = {};
  function ink(hex, a) {
    var v = rgbCache[hex];
    if (!v) { var n = parseInt(hex.slice(1), 16); v = rgbCache[hex] = (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255); }
    return "rgba(" + v + "," + (a === undefined ? 1 : Math.max(0, Math.min(1, a))) + ")";
  }
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function box(cx, cy, w, h) { return { x: cx - w / 2, y: cy - h / 2, w: w, h: h, cx: cx, cy: cy }; }
  function stops(g, list) { for (var i = 0; i < list.length; i++) g.addColorStop(list[i][0], list[i][1]); return g; }
  // Flutter gradients: alignment inside the rect, radius as a fraction of the shortest side.
  function radial(r, list, ax, ay, rad) {
    var x = r.cx + (ax || 0) * r.w / 2, y = r.cy + (ay || 0) * r.h / 2;
    return stops(c.createRadialGradient(x, y, 0, x, y, (rad || 0.5) * Math.min(r.w, r.h)), list);
  }
  function linear(r, ax0, ay0, ax1, ay1, list) {
    return stops(c.createLinearGradient(r.cx + ax0 * r.w / 2, r.cy + ay0 * r.h / 2, r.cx + ax1 * r.w / 2, r.cy + ay1 * r.h / 2), list);
  }
  function glow(r, hex, a) { return radial(r, [[0, ink(hex, a)], [1, ink(hex, 0)]]); }
  function fill(style, path) { c.fillStyle = style; if (path) c.fill(path); else c.fill(); }
  function stroke(style, w, path) {
    c.strokeStyle = style; c.lineWidth = w; c.lineCap = "round"; c.lineJoin = "round";
    if (path) c.stroke(path); else c.stroke();
  }
  function path(d) { return new Path2D(d); }
  function oval(cx, cy, rx, ry) { c.beginPath(); c.ellipse(cx, cy, Math.abs(rx), Math.abs(ry), 0, 0, TAU); }
  function ellipse(cx, cy, rx, ry, style) { oval(cx, cy, rx, ry); fill(style); }
  function boxOval(r, style) { ellipse(r.cx, r.cy, r.w / 2, r.h / 2, style); }
  function arc(cx, cy, rx, ry, start, sweep, style, w) {
    c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, start, start + sweep); stroke(style, w);
  }
  function rrect(x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function rotateAround(x, y, a) { if (a) { c.translate(x, y); c.rotate(a); c.translate(-x, -y); } }
  function scaleAround(x, y, sx, sy) { c.translate(x, y); c.scale(sx, sy); c.translate(-x, -y); }
  function breathe(x, y, k) { if (S.life.breath) scaleAround(x, y, 1 - k * 0.4 * S.life.breath, 1 + k * S.life.breath); }

  function headPaint(r) { return radial(r, [[0, TAN[0]], [0.56, TAN[1]], [1, TAN[2]]], -0.22, -0.34, 0.85); }
  function bodyPaint(r) { return radial(r, [[0, BODY_G[0]], [0.56, BODY_G[1]], [1, BODY_G[2]]], -0.22, -0.34, 0.85); }
  function creamPaint(r) { return radial(r, [[0, CREAM_LIGHT], [1, CREAM]], -0.22, -0.34, 0.85); }
  function maskPaint(r) { return radial(r, [[0, "#644736"], [0.56, MASK], [1, "#1F130D"]], -0.22, -0.34, 0.85); }
  function shaded(cx, cy, rx, ry, paint) { var r = box(cx, cy, rx * 2, ry * 2); boxOval(r, paint(r)); }

  function softShadow(cx, cy, w, h, a) {
    if (a <= 0.005) return;
    var r = h / 2;
    c.save(); c.translate(cx, cy); c.scale(w / h, 1);
    ellipse(0, 0, r, r, stops(c.createRadialGradient(0, 0, 0, 0, 0, r), [[0, ink(SHADOW, a)], [0.55, ink(SHADOW, a * 0.42)], [1, ink(SHADOW, 0)]]));
    c.restore();
  }
  function groundShadow(cx, cy, rx, coreRx) {
    var lift = clamp((actionHop() + S.lift) / 30, 0, 0.7), s = 1 - 0.18 * lift, x = cx + bodyDx() * 0.6;
    softShadow(x, cy, (rx + 4) * 2 * s, 21 * s, 0.32 * (1 - 0.35 * lift)); ellipse(x, cy, coreRx * s, 3.4 * s, ink(SHADOW, 0.25 * (1 - 0.35 * lift)));
  }
  function dropShadow(list) {
    list.forEach(function (o) { softShadow(o[0], o[1] + 5.5, o[2] + 9, o[3] + 9, 0.20); });
  }
  function velvet(cx, cy, w, h, depth) {
    var r = box(cx, cy, w, h);
    c.save(); oval(cx, cy, w / 2, h / 2); c.clip();
    c.fillStyle = linear(r, -0.75, -0.85, 0.8, 1, [[0, ink("#7D3E12", 0)], [0.52, ink("#7D3E12", 0)], [1, ink("#7D3E12", 0.32 * depth)]]);
    c.fillRect(r.x, r.y, w, h);
    var halo = box(r.x + w * 0.36, r.y + h * 0.24, w * 0.68, h * 0.44);
    boxOval(halo, glow(halo, "#FFF4DE", 0.20 * depth));
    var floor = box(cx, r.y + h, w * 0.85, h * 0.28);
    boxOval(floor, glow(floor, "#FFE2B8", 0.16 * depth)); c.restore();
    arc(cx, cy, w / 2 - 1.2, h / 2 - 1.2, PI * 1.05, PI * 0.55, ink("#FFF6E6", 0.22 * depth), 1.4);
  }

  // ── anatomy ───────────────────────────────────────────────────────────
  function crownTuft(cx, y, s) {
    var p = path("M" + (cx - 11 * s) + " " + (y + 6.5 * s) + "Q" + (cx - 7.5 * s) + " " + (y - 4.2 * s) + " " + (cx - 1.5 * s) + " " + (y + 1.5 * s) +
      "Q" + (cx + 2.8 * s) + " " + (y - 6.8 * s) + " " + (cx + 7.8 * s) + " " + (y + 1.5 * s) +
      "Q" + (cx + 12 * s) + " " + (y - 2.2 * s) + " " + (cx + 11.5 * s) + " " + (y + 7 * s) + "Z");
    fill(headPaint(box(cx, y + 38 * s, 92 * s, 92 * s)), p);
    stroke(ink("#FFF0D4", 0.45), 1.15 * s, path("M" + (cx - 6.5 * s) + " " + (y + 1.2 * s) + "Q" + (cx - 4.5 * s) + " " + (y - 2.5 * s) + " " + (cx - 1.2 * s) + " " + (y + 1.6 * s) +
      "M" + (cx + 0.8 * s) + " " + (y + 0.5 * s) + "Q" + (cx + 3.2 * s) + " " + (y - 4.6 * s) + " " + (cx + 6.8 * s) + " " + (y + 1.4 * s)));
  }
  function cheeks(cx, cy, r) {
    [-1, 1].forEach(function (side) {
      var e = cx + side * r * 0.80, y = cy + r * 0.32;
      var P = function (ox, oy) { return (e + side * r * ox) + " " + (y + r * oy) + " "; };
      fill(headPaint(box(cx, cy, r * 2, r * 2)), path("M" + P(-0.12, -0.26) + "Q" + P(0.24, -0.12) + P(0.15, 0.04) + "Q" + P(0.22, 0.20) + P(0.04, 0.29) + "Q" + P(-0.16, 0.36) + P(-0.28, 0.20) + "Z"));
      stroke(ink("#9B5825", 0.28), 1.4, path("M" + P(0.06, 0.26) + "Q" + P(-0.14, 0.34) + P(-0.26, 0.22)));
      stroke(ink("#FFE7C0", 0.32), 1, path("M" + P(0.10, -0.02) + "Q" + P(0.17, 0.06) + P(0.08, 0.16)));
    });
  }
  function chestTuft(x, y, s) {
    var P = function (dx, dy) { return (x + dx * s) + " " + (y + dy * s) + " "; };
    stroke(ink("#D2AD80", 0.34), 1.45 * s, path("M" + P(-10, -3) + "Q" + P(-5.5, 3.2) + P(-2, -0.5) + "Q" + P(0, 4.8) + P(2.5, -0.5) + "Q" + P(6, 3.2) + P(10, -3)));
    stroke(ink("#D8B78E", 0.28), 1.25 * s, path("M" + P(-6.5, -9) + "Q" + P(-3, -4.5) + P(0, -7.5) + "Q" + P(3, -4.5) + P(6.5, -9)));
  }
  function paw(cx, cy, rx, ry) {
    shaded(cx - rx * 0.46, cy + ry * 0.06, rx * 0.56, ry * 0.84, creamPaint);
    shaded(cx + rx * 0.46, cy + ry * 0.06, rx * 0.56, ry * 0.84, creamPaint); shaded(cx, cy + ry * 0.02, rx * 0.64, ry * 0.96, creamPaint);
    ellipse(cx, cy - ry * 0.30, rx * 0.62, ry * 0.36, ink("#FFFFFF", 0.32)); ellipse(cx, cy + ry * 0.52, rx * 0.78, ry * 0.38, ink("#C1986C", 0.42));
    [-1, 1].forEach(function (s) {
      stroke(ink("#A97B4C", 0.62), 1.35, path("M" + (cx + s * rx * 0.28) + " " + (cy - ry * 0.05) + "Q" + (cx + s * rx * 0.34) + " " + (cy + ry * 0.42) + " " + (cx + s * rx * 0.30) + " " + (cy + ry * 0.82)));
    });
    [-0.52, 0, 0.52].forEach(function (t) { ellipse(cx + rx * t, cy + ry * 0.84, rx * 0.11, ry * 0.14, ink("#6B4C35", 0.55)); });
  }
  function frontLeg(sx, sy, px, py, prx, pry, top, ankle) {
    var ay = py - pry * 0.22, c1 = (sx + px) * 0.5 - ankle * 1.18, c2 = (sx + px) * 0.5 + ankle * 1.18, cyq = (sy + ay) * 0.54;
    var p = path("M" + (sx - top) + " " + sy + "Q" + c1 + " " + cyq + " " + (px - ankle) + " " + ay + "L" + (px + ankle) + " " + ay +
      "Q" + c2 + " " + cyq + " " + (sx + top) + " " + sy + "Z");
    var x0 = Math.min(sx - top, c1, px - ankle) - 4, x1 = Math.max(sx + top, c2, px + ankle) + 4;
    var r = box((x0 + x1) / 2, (sy + ay) / 2, x1 - x0, ay - sy + 8);
    fill(bodyPaint(r), p); c.save(); c.clip(p);
    c.fillStyle = linear(r, -0.7, -0.6, 0.8, 1, [[0, ink("#7D3E12", 0)], [1, ink("#7D3E12", 0.22)]]); c.fillRect(r.x, r.y, r.w, r.h);
    c.restore(); paw(px, py, prx, pry);
  }
  function haunches(bodyY, spread, bl, br) {
    [-1, 1].forEach(function (side) {
      var d = side < 0 ? bl : br, hx = 100 + side * spread + d[0] * 0.45, hy = bodyY + 13 + d[1] * 0.40;
      shaded(hx, hy, 15.5, 13.5, bodyPaint); velvet(hx, hy, 31, 27, 0.55);
      if (!(side > 0 && is("scratch"))) paw(100 + side * (spread + 1.5) + d[0], bodyY + 31 + d[1], 9.6, 6.0);
    });
  }
  function tail(rx, ry, angle, sitting) {
    c.save(); rotateAround(rx, ry, angle);
    var midX = sitting ? rx + 25 : rx + 26, midY = sitting ? ry - 12 : ry - 20;
    var lx = sitting ? rx + 13 : rx + 12, ly = sitting ? ry - 32 : ry - 46;
    var ex = lx - 7 + tailLag() * 10, ey = ly + 7;
    stroke(BODY_DEEP, 12.2, path("M" + rx + " " + ry + "C" + midX + " " + (midY + 8) + " " + (midX + 3) + " " + (ly + 12) + " " + lx + " " + ly +
      "C" + (lx - 7) + " " + (ly - 5) + " " + (ex + 4) + " " + (ey - 6) + " " + ex + " " + ey));
    stroke(ink(STRIPE, 0.48), 3.6, path("M" + (rx + 2) + " " + (ry + 1) + "C" + (midX + 2.5) + " " + (midY + 10) + " " + (midX + 5) + " " + (ly + 12) + " " + (lx + 1) + " " + (ly - 1)));
    stroke(ink(TAN[1], 0.80), 5.4, path("M" + (rx + 1) + " " + (ry - 2) + "C" + (midX - 2) + " " + (midY + 4) + " " + midX + " " + (ly + 8) + " " + (lx - 1) + " " + (ly + 2) +
      "C" + (lx - 5) + " " + (ly - 2) + " " + (ex + 3) + " " + (ey - 4) + " " + ex + " " + ey));
    shaded(ex, ey, 5.6, 5.4, creamPaint); c.restore();
  }
  function zed(x, y, size, a) {
    var w = size * 0.46, h = size * 0.50, t = y + size * 0.42;
    stroke(ink(S.dark ? "#9AC2EB" : NAVY, a), size * 0.15, path("M" + x + " " + t + "h" + w + "l" + (-w) + " " + h + "h" + w));
  }

  // ── face ──────────────────────────────────────────────────────────────
  function faceShading(cx, foreheadY, lx, rx, eyeY, eyeR, scale) {
    var crown = box(cx, foreheadY, 28 * scale, 36 * scale);
    boxOval(crown, radial(crown, [[0, ink("#FFF4DC", 0.52)], [0.55, ink("#FFE5B8", 0.22)], [1, ink("#FFE5B8", 0)]], 0, -0.15, 0.72));
    [lx, rx].forEach(function (ex) {
      var m = box(ex + (cx - ex) * 0.14, eyeY + 2.2 * scale, eyeR * 3.1, eyeR * 2.85);
      boxOval(m, radial(m, [[0, ink("#3A2316", 0.44)], [0.58, ink("#5A3721", 0.18)], [1, ink("#5A3721", 0)]], Math.sign(cx - ex) * 0.12, 0.18, 0.68));
    });
    var bridge = box(cx, eyeY + 7.5 * scale, 18 * scale, 14 * scale);
    boxOval(bridge, glow(bridge, "#4F301D", 0.26));
  }
  function ear(d, b, left, shadow, scale) {
    var p = path(d), r = box(b[0] + b[2] / 2, b[1] + b[3] / 2, b[2], b[3]), k = scale || 1;
    if (shadow) { c.save(); c.translate(left ? 1.8 * k : -1.8 * k, 2.2 * k); fill(ink("#522D15", 0.28), p); c.restore(); }
    fill(linear(r, 0, -1, 0, 1, [[0, "#A96B37"], [0.48, "#693D22"], [1, "#361F13"]]), p); c.save(); c.clip(p);
    var right = r.x + r.w, bottom = r.y + r.h;
    var tip = box(r.cx, bottom - r.h * 0.16, r.w * 1.15, r.h * 0.62);
    boxOval(tip, glow(tip, "#23130B", 0.52));
    var sheen = box(left ? r.x + r.w * 0.30 : right - r.w * 0.30, r.y + r.h * 0.34, r.w * 0.48, r.h * 0.56);
    boxOval(sheen, glow(sheen, "#E3A86E", 0.34));
    var hinge = box(left ? right - r.w * 0.24 : r.x + r.w * 0.24, r.y + r.h * 0.22, r.w * 0.65, r.h * 0.34);
    boxOval(hinge, glow(hinge, "#2B160B", 0.22));
    var top = box(left ? r.x + r.w * 0.45 : right - r.w * 0.45, r.y + r.h * 0.14, r.w * 0.68, r.h * 0.26);
    boxOval(top, glow(top, "#E5AE78", 0.34)); c.restore();
    stroke(ink("#2B170D", 0.30), 0.75 * k, p);
  }
  function muzzle(cx, cy, rx, ry, scale) {
    var halo = box(cx, cy + 1.5 * scale, rx * 2.22, ry * 2.15);
    boxOval(halo, radial(halo, [[0.50, ink(MASK, 0.62)], [0.80, ink(MASK, 0.20)], [1, ink(MASK, 0)]]));
    shaded(cx, cy + 1.6 * scale, rx * 0.98, ry * 0.94, maskPaint); shaded(cx - rx * 0.30, cy + 2.2 * scale, rx * 0.56, ry * 0.72, maskPaint);
    shaded(cx + rx * 0.30, cy + 2.2 * scale, rx * 0.56, ry * 0.72, maskPaint);
    [-1, 1].forEach(function (s) {
      var g = box(cx + s * rx * 0.34, cy - ry * 0.05, rx * 0.56, ry * 0.52);
      boxOval(g, glow(g, "#8C6952", 0.42));
    });
    [-1, 1].forEach(function (s) {
      [[0.44, 0.02], [0.62, 0.14], [0.46, 0.26]].forEach(function (o) { ellipse(cx + s * rx * o[0], cy + ry * o[1], 0.95 * scale, 0.95 * scale, ink("#140C08", 0.72)); });
      var P = function (ox, oy) { return (cx + s * rx * ox) + " " + (cy + ry * oy) + " "; };
      stroke(ink("#2B1B12", 0.42), 0.75 * scale, path("M" + P(0.62, 0.08) + "Q" + P(0.96, 0.02) + P(1.18, 0.10) + "M" + P(0.58, 0.24) + "Q" + P(0.92, 0.24) + P(1.12, 0.36)));
      var mx = cx + s * rx * 1.12, my = cy - ry * 0.16;
      ellipse(mx, my, 1.45 * scale, 1.45 * scale, ink("#1F130D", 0.62));
      stroke(ink("#3E2618", 0.35), 0.65 * scale, path("M" + mx + " " + my + "Q" + (mx + s * 3 * scale) + " " + (my - 0.8 * scale) + " " + (mx + s * 5 * scale) + " " + (my + 0.6 * scale)));
    });
    ellipse(cx, cy + ry * 0.80, rx * 0.56, 3 * scale, ink("#160D08", 0.42)); ellipse(cx, cy + ry * 0.93, rx * 0.38, 2.5 * scale, ink(CREAM, 0.62));
  }
  function browWrinkles(cx, cy) {
    [[8.5, -5.5, -8.6, 1.5, 0.52], [10.5, -11.2, -14.8, 1.6, 0.54], [6.8, -16.8, -19.4, 1.3, 0.42]].forEach(function (w) {
      var p = path("M" + (cx - w[0]) + " " + (cy + w[1]) + "Q" + cx + " " + (cy + w[2]) + " " + (cx + w[0]) + " " + (cy + w[1]));
      c.save(); c.translate(0, -1.3); stroke(ink("#FFE8BE", w[4] * 0.88), w[3] * 0.95, p); c.restore(); stroke(ink("#633617", w[4]), w[3], p);
    });
    stroke(ink("#6E3D1B", 0.30), 1.15, path("M" + cx + " " + (cy - 13) + "L" + cx + " " + (cy - 6.8)));
  }
  function blush(cx, cy, off) {
    var a = blushStrength();
    ellipse(cx - off, cy, 7, 4, ink(BLUSH, a)); ellipse(cx + off, cy, 7, 4, ink(BLUSH, a));
  }
  function eye(cx, cy, r, lift, happy) {
    var shut = clamp(S.life.blink, 0, 1), by = cy - r - 4 - lift;
    stroke(ink("#FFE5B8", 0.45), 1.8, path("M" + (cx - r * 0.56) + " " + (by + 0.6) + "Q" + cx + " " + (by - 1.6) + " " + (cx + r * 0.56) + " " + (by + 0.6)));
    stroke(ink("#6C3B1A", 0.56), 1.6, path("M" + (cx - r * 0.52) + " " + (by + 1.6) + "Q" + cx + " " + (by - 0.5) + " " + (cx + r * 0.52) + " " + (by + 1.6)));
    if (shut > 0.72) {
      var bow = happy ? -r * 0.48 : r * 0.52, y = cy + (happy ? r * 0.14 : 0);
      stroke(INK, r * 0.34, path("M" + (cx - r * 0.92) + " " + y + "Q" + cx + " " + (cy + bow) + " " + (cx + r * 0.92) + " " + y));
      return;
    }
    var ry = r * (1 - 0.85 * shut), b = box(cx, cy, r * 2, ry * 2);
    ellipse(cx, cy, r + 0.95, ry + 0.95, ink("#21140E", 0.78));
    boxOval(b, radial(b, [[0, "#8C5328"], [0.52, "#3E2212"], [1, "#150D09"]], -0.18, 0.32, 0.92));
    if (shut < 0.55) {
      var iris = box(cx - r * 0.12, cy + ry * 0.28, r * 1.18, ry * 0.92);
      boxOval(iris, glow(iris, "#B57239", 0.45)); ellipse(cx, cy, r * 0.57, ry * 0.57, ink("#100C0A", 0.92));
    }
    if (shut < 0.45) {
      c.save(); c.translate(cx + r * 0.33, cy - ry * 0.34); c.rotate(-0.42); ellipse(0, 0, r * 0.36, ry * 0.28, ink("#FFFFFF", 0.96)); c.restore();
      ellipse(cx - r * 0.30, cy + ry * 0.33, r * 0.16, r * 0.16, ink("#FFFFFF", 0.85));
      arc(cx, cy, r * 0.84, Math.max(0.1, ry - r * 0.16), 0.35, 1.5, ink("#FFD8A8", 0.36), r * 0.12);
    }
  }
  function nose(cx, cy, rx, ry) {
    var p = path("M" + cx + " " + (cy - ry * 0.94) + "C" + (cx + rx * 1.2) + " " + (cy - ry * 0.94) + " " + (cx + rx * 1.12) + " " + (cy + ry * 0.46) + " " + cx + " " + (cy + ry * 0.98) +
      "C" + (cx - rx * 1.12) + " " + (cy + ry * 0.46) + " " + (cx - rx * 1.2) + " " + (cy - ry * 0.94) + " " + cx + " " + (cy - ry * 0.94) + "Z");
    fill(radial(box(cx, cy, rx * 2.25, ry * 2.05), [[0, "#565E69"], [0.52, "#252A33"], [1, "#11151B"]], -0.22, -0.46, 0.95), p);
    ellipse(cx - rx * 0.26, cy - ry * 0.38, rx * 0.38, ry * 0.22, ink("#FFFFFF", 0.72));
    ellipse(cx + rx * 0.32, cy - ry * 0.34, rx * 0.16, ry * 0.11, ink("#FFFFFF", 0.36));
    [-1, 1].forEach(function (s) {
      c.save(); c.translate(cx + s * rx * 0.40, cy + ry * 0.08); c.rotate(s * -0.45); ellipse(0, 0, rx * 0.20, ry * 0.26, ink("#07090C", 0.95));
      arc(0, 0, rx * 0.22, ry * 0.27, PI * 0.1, PI * 0.75, ink("#6B7380", 0.42), 0.65); c.restore();
    });
    stroke(ink("#110A06", 0.88), 1.65, path("M" + cx + " " + (cy + ry * 0.88) + "L" + cx + " " + (cy + ry + 3.8)));
  }

  // ── collar and medallion ──────────────────────────────────────────────
  function quad(a, b, d, u) { var t = 1 - u; return t * t * a + 2 * t * u * b + u * u * d; }
  function metal(r) { return linear(r, -1, -1, 1, 1, [[0, METAL[0]], [0.5, METAL[1]], [1, METAL[2]]]); }
  function brandMark(x, y, w, style) {
    var side = w * 0.70, shift = w * 0.30, line = Math.max(1.2, w * 0.10);
    var f = [x, y + shift, side, side], o = [x + shift, y, side, side], i = [x + shift + line, y + line, side - 2 * line, side - 2 * line];
    var part = function (clipRects, draw) {
      c.save(); c.beginPath(); c.rect(x - w, y - w, w * 3, w * 3); clipRects.forEach(function (r) { c.rect(r[0], r[1], r[2], r[3]); });
      c.clip("evenodd"); c.beginPath(); draw.forEach(function (r) { c.rect(r[0], r[1], r[2], r[3]); });
      c.fillStyle = style; c.fill("evenodd"); c.restore();
    };
    part([o, i], [f]); part([f], [o, i]);
  }
  function tag(cx, cy, r, tilt, lug) {
    c.save(); rotateAround(cx, cy - r - 1.2, tilt);
    softShadow(cx + 0.4, cy + 2.1, r * 2.16, r * 2.06, 0.26);
    if (lug) { var l = box(cx, cy - r + 0.2, r * 0.38, r * 0.28); rrect(l.x, l.y, l.w, l.h, r * 0.14); fill(metal(l)); }
    var o = box(cx, cy, r * 2, r * 2);
    ellipse(cx, cy, r, r, linear(o, -1, -1, 1, 1, [[0, METAL[0]], [0.36, METAL[1]], [0.78, METAL[2]], [1, "#B9C8D8"]]));
    stroke(ink(SHADOW, 0.32), 0.6); arc(cx, cy, r - 0.65, r - 0.65, PI * 0.98, PI * 0.62, ink("#FFFFFF", 0.85), 0.95);
    var ir = r * 0.855, face = box(cx, cy, ir * 2, ir * 2);
    ellipse(cx, cy, ir, ir, radial(face, [[0, "#285F94"], [0.56, "#173D63"], [1, "#0D243C"]], -0.34, -0.42, 1.05)); stroke(ink("#091B2E", 0.60), 0.7);
    var m = ir * 1.14, x = cx - m / 2 + m * 0.018, y = cy - m / 2 - m * 0.018;
    brandMark(x, y + 0.55, m, ink("#071626", 0.38)); brandMark(x, y, m, "#FFFFFF");
    c.save(); oval(cx, cy, ir, ir); c.clip();
    var sheen = box(cx - ir * 0.24, cy - ir * 0.56, ir * 1.55, ir * 0.92);
    boxOval(sheen, glow(sheen, "#FFFFFF", 0.24)); arc(cx, cy, ir - 0.8, ir - 0.8, PI * 0.12, PI * 0.42, ink("#8AB8E6", 0.28), 0.85);
    c.restore(); c.restore();
  }
  function collar(cx, y, halfW, front, tagDx, swing, tagR) {
    var top = halfW - 2.2, bot = halfW + 1, drop = 14.5, hs = 7.4, botY = y + hs, ctrl = y + drop + 2 * 10.6 - hs;
    var band = path("M" + (cx - top) + " " + y + "Q" + cx + " " + (y + drop) + " " + (cx + top) + " " + y +
      "Q" + (cx + bot + 1.6) + " " + (y + hs * 0.56) + " " + (cx + bot) + " " + botY + "Q" + cx + " " + ctrl + " " + (cx - bot) + " " + botY +
      "Q" + (cx - bot - 1.6) + " " + (y + hs * 0.56) + " " + (cx - top) + " " + y + "Z");
    c.save(); c.translate(0, 3); fill(ink(SHADOW, 0.22), band); c.restore();
    var x0 = cx - bot - 1.6, r = box(cx, (y + ctrl) / 2, (cx - x0) * 2, ctrl - y);
    c.save(); c.clip(band); c.fillStyle = linear(r, 0, -1, 0, 1, [[0, "#356FA8"], [0.52, NAVY], [1, "#0E2945"]]); c.fillRect(r.x, r.y, r.w, r.h);
    var edge = ink("#081A2E", 0.44), none = ink("#081A2E", 0);
    c.fillStyle = linear(r, -1, 0, 1, 0, [[0, edge], [0.24, none], [0.76, none], [1, edge]]); c.fillRect(r.x, r.y, r.w, r.h);
    stroke(linear(r, -1, 0, 1, 0, [[0, ink("#FFFFFF", 0.04)], [0.5, ink("#FFFFFF", 0.34)], [1, ink("#FFFFFF", 0.04)]]), 1.4,
      path("M" + (cx - top + 2) + " " + (y + 1.7) + "Q" + cx + " " + (y + drop + 1.7) + " " + (cx + top - 2) + " " + (y + 1.7)));
    stroke(ink("#8AB8E6", 0.22), 0.9, path("M" + (cx - bot + 3) + " " + (botY - 2) + "Q" + cx + " " + (ctrl - 2.3) + " " + (cx + bot - 3) + " " + (botY - 2)));
    stroke(ink("#08192B", 0.42), 1.3, path("M" + (cx - bot) + " " + (botY - 0.5) + "Q" + cx + " " + (ctrl - 0.5) + " " + (cx + bot) + " " + (botY - 0.5)));
    c.restore(); stroke(ink("#0C223A", 0.32), 0.65, band);
    if (!front) {
      var mid = (quad(y, y + drop, y, 0.5) + quad(botY, ctrl, botY, 0.5)) / 2, bk = box(cx, mid, 9.2, 5.8);
      rrect(bk.x, bk.y + 1, bk.w, bk.h, 2); fill(ink(SHADOW, 0.28)); rrect(bk.x, bk.y, bk.w, bk.h, 2); fill(metal(bk));
      rrect(bk.x + 1.6, bk.y + 1.6, bk.w - 3.2, bk.h - 3.2, 0.8); fill(NAVY);
      stroke(METAL[0], 1.1, path("M" + cx + " " + (bk.y + 0.6) + "L" + cx + " " + (bk.y + bk.h - 0.6)));
      return;
    }
    var u = clamp(0.5 + tagDx / (2 * halfW), 0.14, 0.86), tx = cx + tagDx;
    var ty0 = quad(y, y + drop, y, u), ty1 = quad(botY, ctrl, botY, u);
    var k = box(tx, (ty0 + ty1) / 2 + 0.05, 4.6, ty1 - ty0 + 0.8);
    rrect(k.x - 0.55, k.y + 0.25, k.w + 1.1, k.h + 1.1, 1.8); fill(ink(SHADOW, 0.28)); rrect(k.x, k.y, k.w, k.h, 1.6);
    fill(linear(k, -1, -1, 1, 1, [[0, "#F1F6FB"], [0.36, METAL[1]], [0.78, METAL[2]], [1, "#B4C4D5"]])); stroke(ink(SHADOW, 0.34), 0.5);
    stroke(ink("#FFFFFF", 0.72), 0.85, path("M" + (tx - 0.85) + " " + (ty0 + 0.5) + "L" + (tx - 0.85) + " " + (ty1 - 0.3)));
    tag(tx, ty1 + 3.1 + tagR, tagR, swing, true);
    c.save(); c.translate(0.35, 0.55); oval(tx, ty1 + 2.2, 1.7, 2.3); stroke(ink(SHADOW, 0.28), 1.35); c.restore();
    oval(tx, ty1 + 2.2, 1.7, 2.3); stroke(METAL[1], 1.35); arc(tx, ty1 + 2.2, 1.7, 2.3, PI * 0.92, PI * 0.72, ink(METAL[0], 0.92), 0.95);
  }
  function sleepCollar() {
    var band = path("M105.5 120.5Q118 134.5 116.5 157.5Q115.5 161.2 111 160.2Q107.8 159.4 108.5 155.8Q110.2 136.5 100.8 124.2Q102 120.8 105.5 120.5Z");
    c.save(); c.translate(1.4, 2.2); fill(ink(SHADOW, 0.22), band); c.restore();
    var r = box(109.5, 141, 18, 41);
    c.save(); c.clip(band); c.fillStyle = linear(r, -1, -1, 1, 1, [[0, "#356FA8"], [0.54, NAVY], [1, "#0E2945"]]); c.fillRect(r.x, r.y, r.w, r.h);
    stroke(ink("#FFFFFF", 0.28), 1.4, path("M105.5 122Q116 135.2 114.8 156.2"));
    stroke(ink("#8AB8E6", 0.22), 0.85, path("M102.8 124.8Q111.8 137 110.4 155.8")); c.restore();
    stroke(ink("#0C223A", 0.30), 0.65, band); c.save(); c.translate(112.8, 154.2); c.rotate(0.20);
    var k = box(0, 0, 8.6, 3.9);
    rrect(k.x + 0.5, k.y + 0.7, k.w, k.h, 1.5); fill(ink(SHADOW, 0.28));
    rrect(k.x, k.y, k.w, k.h, 1.5); fill(metal(k)); stroke(ink(SHADOW, 0.32), 0.45); c.restore();
    c.save(); c.translate(116.8, 157.8); c.rotate(-0.72); oval(0, 0, 1.3, 2.2); stroke(METAL[1], 1.15);
    c.restore(); tag(123.6, 163.2, 9, 0.12, false);
  }

  // ── choreography (from biscuit_actions.dart) ──────────────────────────
  function is(a) { return S.life.action === a; }
  function smooth(x) { var v = clamp(x, 0, 1); return v * v * (3 - 2 * v); }
  function smoother(x) { var v = clamp(x, 0, 1); return v * v * v * (v * (v * 6 - 15) + 10); }
  function band(a, b, fi, fo) { if (T <= a || T >= b) return 0; return Math.min(smooth((T - a) / (fi || 0.16)), smooth((b - T) / (fo || 0.16))); }
  function arch(a, b) { if (T <= a || T >= b) return 0; return sin(PI * (T - a) / (b - a)); }
  function bump() { return smoother(T <= 0.5 ? T * 2 : (1 - T) * 2); }

  function actionHop() {
    if (is("spin")) return T < 0.15 ? -2.2 * arch(0, 0.15) : T < 0.78 ? 22 * Math.pow(arch(0.15, 0.78), 0.78) : 0;
    if (is("woof")) return 9 * arch(0.10, 0.36) + 6 * arch(0.46, 0.72);
    if (is("playBow")) return 5 * arch(0.76, 0.96);
    if (is("wag")) return 3.2 * Math.abs(sin(8 * PI * T)) * band(0, 1, 0.14, 0.22);
    if (is("prance")) return 12.5 * Math.abs(sin(4 * PI * T)) * band(0, 1, 0.14, 0.14);
    if (is("paw")) return 2.5 * arch(0.16, 0.78);
    return 0;
  }
  function bodyDx() {
    if (is("wag")) return 4.2 * sin(8 * PI * T) * band(0, 1, 0.14, 0.22);
    if (is("prance")) return 8.5 * sin(2 * PI * T) * band(0, 1, 0.14, 0.14);
    if (is("paw")) return 2.5 * band(0.05, 0.94, 0.16, 0.18);
    if (is("scratch")) return -3 * band(0.04, 0.84, 0.16, 0.14);
    return 0;
  }
  function gait() {
    if (is("prance")) return sin(6 * PI * T) * band(0, 1, 0.14, 0.14);
    if (is("wag")) return 0.55 * sin(8 * PI * T) * band(0, 1, 0.14, 0.22);
    return 0;
  }
  function stride(front, left) {
    var g = gait();
    if (!g) return [0, 0];
    var p = g * (front === left ? 1 : -1);
    return [p * (front ? 6.5 : 5), -Math.max(0, p) * (is("prance") ? 12 : 9.5)];
  }
  function bodyDy() { return is("sniff") ? 3 * band(0.05, 0.92, 0.18, 0.18) : 0; }
  function bodyTilt() {
    if (is("wag")) return 0.055 * sin(8 * PI * T) * band(0, 1, 0.14, 0.22);
    if (is("prance")) return 0.08 * sin(4 * PI * T) * band(0, 1, 0.14, 0.14);
    if (is("paw")) return 0.045 * band(0.05, 0.94, 0.16, 0.18);
    if (is("scratch")) return -0.07 * band(0.04, 0.84, 0.16, 0.14);
    if (is("lookAround")) return 0.03 * lookCurve();
    return 0;
  }
  function squash() {
    var k;
    if (is("spin")) {
      if (T < 0.15) { k = arch(0, 0.15); return [1 + 0.075 * k, 1 - 0.095 * k]; }
      if (T < 0.78) { k = arch(0.15, 0.78); return [1 - 0.04 * k, 1 + 0.055 * k]; }
      k = arch(0.78, 0.97); return [1 + 0.07 * k, 1 - 0.085 * k];
    }
    if (is("woof")) {
      k = arch(0.10, 0.36) * 0.06 + arch(0.46, 0.72) * 0.04; var dip = arch(0, 0.11) * 0.05;
      return [1 - k * 0.6 + dip * 0.7, 1 + k - dip];
    }
    if (is("yawn")) { var y = 1 + 0.055 * band(0.05, 0.72, 0.22, 0.18) - 0.035 * arch(0.70, 0.94); return [1 - 0.03 * (y - 1) * 18, y]; }
    return [1, 1];
  }
  function lookCurve() {
    if (!is("lookAround") || T < 0.08) return 0;
    if (T < 0.24) return -smoother((T - 0.08) / 0.16);
    if (T < 0.42) return -1;
    if (T < 0.60) return -1 + 2 * smoother((T - 0.42) / 0.18);
    if (T < 0.78) return 1;
    return T < 0.96 ? 1 - smoother((T - 0.78) / 0.18) : 0;
  }
  function gazing() { return (Math.abs(S.gaze) > 0.01 || Math.abs(S.gazeY) > 0.01) && (is("none") || is("lookAround")); }
  function headDx() {
    if (gazing()) return 5.5 * S.gaze;
    if (is("lookAround")) return 6.5 * lookCurve();
    if (is("sniff")) return 3.5 * sin(2 * PI * T) * band(0.05, 0.90, 0.16, 0.16);
    return 0;
  }
  function headDy() {
    if (gazing()) return 2.6 * S.gazeY;
    if (is("sniff")) {
      var u = ((T - 0.16) / 0.62 * 3) % 1, pulse = T < 0.16 || T > 0.78 ? 0 : sin(PI * u) * sin(PI * u);
      return 9 * band(0.06, 0.88, 0.18, 0.18) + 3.2 * pulse;
    }
    if (is("playBow")) return 14 * bowing();
    if (is("yawn")) return -3.5 * band(0.08, 0.76, 0.20, 0.22);
    if (is("woof")) return -2.8 * arch(0.10, 0.36) - 1.8 * arch(0.46, 0.72);
    return 0;
  }
  function headTilt() {
    if (gazing()) return 0.09 * S.gaze;
    if (is("lookAround")) return 0.11 * lookCurve();
    if (is("scratch")) return 0.20 * band(0.04, 0.82, 0.16, 0.12) + 0.11 * sin(10 * PI * (T - 0.82)) * arch(0.82, 0.98);
    if (is("sniff")) return 0.08 * cos(2 * PI * T) * band(0.06, 0.90, 0.16, 0.16);
    if (is("paw")) return 0.10 * band(0.06, 0.92, 0.16, 0.18);
    if (is("yawn")) return -0.09 * band(0.06, 0.76, 0.22, 0.20);
    if (is("woof")) return 0.07 * arch(0.10, 0.36) - 0.05 * arch(0.46, 0.72);
    if (is("wag")) return -0.035 * sin(8 * PI * T) * band(0, 1, 0.14, 0.22);
    return 0;
  }
  function eyeDx() {
    if (gazing()) return 4.2 * S.gaze;
    if (!is("lookAround") || T < 0.05) return 0;
    if (T < 0.19) return -4.2 * smoother((T - 0.05) / 0.14);
    if (T < 0.39) return -4.2;
    if (T < 0.55) return -4.2 + 8.4 * smoother((T - 0.39) / 0.16);
    if (T < 0.77) return 4.2;
    return T < 0.94 ? 4.2 * (1 - smoother((T - 0.77) / 0.17)) : 0;
  }
  function eyeDy() {
    if (gazing()) return 2.6 * S.gazeY;
    if (is("sniff")) return 1.5 * band(0.08, 0.88, 0.16, 0.16);
    return is("playBow") ? -1.5 * bowing() : 0;
  }
  function browLift() {
    if (is("woof")) return 3 * (arch(0.10, 0.36) + 0.7 * arch(0.46, 0.72));
    if (is("lookAround")) return 2.2 * Math.abs(lookCurve());
    if (is("paw")) return 1.8 * pawLift();
    if (is("yawn")) return -1.5 * band(0.15, 0.76);
    return 0;
  }
  function mouthOpen() {
    if (is("yawn")) return band(0.08, 0.82, 0.24, 0.20);
    return is("woof") ? Math.max(arch(0.10, 0.36), 0.78 * arch(0.46, 0.72)) : 0;
  }
  function pawLift() { return is("paw") ? band(0.04, 0.94, 0.18, 0.20) : 0; }
  function pawWave() { return is("paw") ? 0.28 * sin(6 * PI * clamp((T - 0.14) / 0.72, 0, 1)) * band(0.14, 0.86, 0.10, 0.10) : 0; }
  function bowing() {
    if (!is("playBow")) return 0;
    return clamp(band(0.02, 0.90, 0.22, 0.20) + 0.12 * sin(4 * PI * T) * band(0.22, 0.74, 0.08, 0.08), 0, 1);
  }
  function spinAngle() {
    if (!is("spin")) return 0;
    if (T < 0.15) return -0.24 * arch(0, 0.15);
    return T < 0.78 ? -0.24 * (1 - smooth((T - 0.15) / 0.2)) + TAU * smoother((T - 0.15) / 0.63) : 0;
  }
  function earFlap() {
    if (is("scratch")) return 0.28 * sin(14 * PI * T) * band(0.16, 0.78, 0.08, 0.08) + 0.18 * sin(12 * PI * (T - 0.82)) * arch(0.82, 0.98);
    if (is("prance")) return 0.14 * Math.abs(gait());
    if (is("woof")) return -0.10 * (arch(0.10, 0.36) + arch(0.46, 0.72));
    if (is("wag")) return 0.05 * sin(8 * PI * T) * band(0, 1, 0.14, 0.22);
    if (is("yawn")) return 0.12 * band(0.10, 0.76, 0.20, 0.20);
    return 0;
  }
  function extraWag() {
    if (is("prance")) return 0.36 * sin(12 * PI * T) * band(0, 1, 0.10, 0.12);
    if (is("wag")) return 0.45 * sin(10 * PI * T) * band(0, 1, 0.12, 0.20);
    if (is("playBow") || is("woof") || is("paw")) return 0.38 * sin(10 * PI * T) * bump();
    return 0;
  }
  function tailLag() {
    if (is("wag")) return -0.22 * cos(10 * PI * T) * band(0, 1, 0.12, 0.20);
    return -0.10 * (S.life.wag + extraWag());
  }
  function tagSwing() { var t = bodyTilt(), g = gait(); return !t && !g ? 0 : clamp(-t * 1.15 - g * 0.06, -0.22, 0.22); }
  function blushStrength() { return is("wag") || is("paw") || is("woof") || is("playBow") ? 0.22 + 0.14 * bump() : 0.22; }
  function moveBody(groundY) {
    var sq = squash();
    c.translate(bodyDx(), bodyDy() - actionHop()); rotateAround(100, groundY, bodyTilt());
    if (sq[0] !== 1 || sq[1] !== 1) scaleAround(100, groundY, sq[0], sq[1]);
    var yaw = spinAngle();
    if (!yaw) return true;
    scaleAround(100, 0, 0.36 + 0.64 * Math.abs(cos(yaw)), 1);
    return cos(yaw) >= 0;
  }
  function moveHead(cx, cy) { c.translate(headDx(), headDy()); rotateAround(cx, cy, headTilt()); }
  function openMouth(cx, cy) {
    var m = mouthOpen(); if (m < 0.08) return;
    var yawn = is("yawn"), rx = yawn ? 6.5 + 5.5 * m : 6 + 4.5 * m, ry = yawn ? 3 + 10.5 * m : 2.5 + 6.5 * m;
    ellipse(cx, cy + 2.5 * m, rx, ry, MOUTH); ellipse(cx, cy + 3 * m + ry * 0.45, rx * 0.62, ry * 0.42, TONGUE);
    stroke(ink(TONGUE_DEEP, 0.8), 1.3, path("M" + (cx - rx * 0.28) + " " + (cy + 3 * m + ry * 0.25) + "Q" + cx + " " + (cy + 3 * m + ry * 0.55) + " " + (cx + rx * 0.28) + " " + (cy + 3 * m + ry * 0.25)));
  }
  function forearm(sx, sy, px, py, r, wave) {
    var ex = sx - (sx - px) * 0.45 - 6, ey = sy + 10;
    stroke(BODY, 13.5 * r, path("M" + sx + " " + sy + "Q" + ex + " " + ey + " " + px + " " + (py + 2)));
    stroke(ink(BODY_DEEP, 0.35), 10.5 * r, path("M" + sx + " " + (sy + 1) + "Q" + (ex + 1) + " " + (ey + 1) + " " + px + " " + (py + 3)));
    c.save(); rotateAround(px, py, wave); shaded(px, py, 13 * r, 9.5 * r, creamPaint);
    ellipse(px, py + 1.5 * r, 4.2 * r, 3.2 * r, ink("#E7AE9E", 0.75));
    [-4.5, 0, 4.5].forEach(function (dx) { ellipse(px + dx * r, py - 2.6 * r, 1.8 * r, 2 * r, ink("#E7AE9E", 0.78)); }); c.restore();
  }
  function scratchLeg(hx, hy, earX, earY) {
    if (!is("scratch")) return;
    var reach = band(0.04, 0.84, 0.16, 0.14); if (reach < 0.02) return;
    var thump = 6.5 * sin(14 * PI * T) * band(0.16, 0.78, 0.08, 0.08);
    var px = hx + (earX - hx) * reach, py = hy + (earY - hy) * reach + thump;
    var kx = Math.max(hx, px) + 18 * reach, ky = (hy + py) * 0.5;
    stroke(BODY_DEEP, 11.5 * reach + 4, path("M" + hx + " " + hy + "Q" + kx + " " + ky + " " + px + " " + (py + 2)));
    stroke(ink(BODY_LIGHT, 0.65), 7 * reach + 2, path("M" + (hx - 1) + " " + (hy - 1) + "Q" + (kx - 2) + " " + (ky - 1) + " " + px + " " + (py + 1)));
    c.save(); rotateAround(px, py, -0.35 * reach); shaded(px, py, 9.5, 7, creamPaint);
    stroke(ink("#C69D71", 0.6), 1.3, path("M" + (px - 3) + " " + (py - 5) + "L" + (px - 2) + " " + (py - 1) + "M" + (px + 2) + " " + (py - 5) + "L" + (px + 2) + " " + (py - 1)));
    c.restore();
  }

  // ── poses (from biscuit_poses.dart) ───────────────────────────────────
  function bowPitch() { var b = bowing(); if (b > 0) scaleAround(100, 186, 1 + 0.08 * b, 1 - 0.16 * b); }
  function hyper() {
    var bounce = S.bounce;
    groundShadow(100, 196, 48, 30); c.save();
    c.translate(0, -6 - S.lift); rotateAround(100, 120, -3.5 * DEG);
    breathe(100, 186, 0.018);
    var front = moveBody(186), yaw = sin(spinAngle()), b = bowing();
    dropShadow([[100, 148, 98, 70], [100, 80, 95, 95]]);
    if (front) tail(145, 142 - 12 * b, S.life.wag + extraWag() - 0.35 * b, false);
    var bl = stride(false, true), br = stride(false, false), fl = stride(true, true), fr = stride(true, false), spread = 7 * b;
    var lift = pawLift();
    if (lift <= 0.02) frontLeg(75, 158, 73 - spread + fl[0], 191 + 2 * b + fl[1], 13.5, 8.8, 10.5, 8.6);
    frontLeg(125, 158, 127 + spread + fr[0], 191 + 2 * b + fr[1], 13.5, 8.8, 10.5, 8.6); c.save(); bowPitch();
    haunches(148, 35, bl, br); shaded(100, 148, 49, 35, bodyPaint);
    velvet(100, 148, 98, 70, 0.85);
    c.restore();
    if (front) {
      c.save(); bowPitch();
      softShadow(100, 125, 80, 17, 0.26);
      shaded(100, 155, 28.5, 22.5, creamPaint);
      chestTuft(100, 169, 0.82);
      ellipse(100, 124, 38, 8.5, ink("#9C5F2C", 0.28));
      c.restore();
    }
    if (lift <= 0.02) paw(73 - spread + fl[0], 191 + 2 * b + fl[1], 13.5, 8.8);
    paw(127 + spread + fr[0], 191 + 2 * b + fr[1], 13.5, 8.8);
    if (!front) tail(108, 154, S.life.wag + extraWag(), false);
    if (front) scratchLeg(136, 166, 154, 78);
    collar(100, 119.5 + 10.5 * b, 32, front, 13 * yaw, tagSwing(), 11.4);

    c.save();
    rotateAround(100, 120, S.life.sway);
    moveHead(100, 120);
    var fx = front ? 18 * yaw : 0;
    if (front) cheeks(100, 80, 47.5);
    var hr = box(100, 80, 95, 95); boxOval(hr, headPaint(hr));
    velvet(100, 80, 95, 95, 1);
    crownTuft(100 + fx * 0.25, 32.5, 1);
    var flap = earFlap();
    c.save(); rotateAround(63, 48, flap * 0.30);
    ear("M63 46C45 48 38 72 44 96C48 107 62 107 68 93C74 79 72 58 63 46Z", [38, 46, 36, 61], true, front);
    c.restore();
    c.save(); rotateAround(137, 48, -flap);
    ear("M137 46C155 48 162 72 156 96C152 107 138 107 132 93C126 79 128 58 137 46Z", [126, 46, 36, 61], false, front);
    c.restore();
    if (front) {
      var ex = eyeDx(), ey = eyeDy();
      faceShading(100 + fx * 0.76, 57, 79 + fx + ex, 121 + fx + ex, 77 + ey, 10.2, 1);
      muzzle(100 + fx, 99, 28, 20, 1);
      browWrinkles(100 + fx, 84);
      blush(100 + fx, 91, 24);
      var happy = is("paw") || is("yawn") || is("scratch");
      eye(79 + fx + ex, 77 + ey, 10.2, browLift(), happy);
      eye(121 + fx + ex, 77 + ey, 10.2, browLift(), happy);
      nose(100 + fx * 1.1, 91.5, 7.6, 5.4);
      if (mouthOpen() < 0.08) {
        var P = function (x, y) { return (x + fx) + " " + y + " "; };
        fill(MOUTH, path("M" + P(85, 99) + "Q" + P(92.5, 104) + P(100, 99) + "Q" + P(107.5, 104) + P(115, 99) + "Q" + P(100, 116) + P(85, 99) + "Z"));
        stroke(ink("#7D5A44", 0.45), 1.15, path("M" + P(85.5, 98.4) + "Q" + P(92.5, 103.2) + P(100, 98.4) + "Q" + P(107.5, 103.2) + P(114.5, 98.4)));
        fill(TONGUE, path("M" + P(94, 103.5) + "C" + P(93, 118.5) + P(107, 118.5) + P(106, 103.5) + "Z"));
        stroke(TONGUE_DEEP, 1.5, path("M" + P(100, 105) + "L" + P(100, 113.5)));
        ellipse(97.6 + fx, 109.2, 1.8, 3, ink("#FFFFFF", 0.34));
      } else openMouth(100 + fx, 104);
    }
    c.restore();
    if (lift > 0.02) forearm(74, 134, 73 - 21 * lift, 178 - 54 * lift, 1, pawWave());
    if (front) {
      var swing = S.still ? 0.85 : 0.35 + 0.55 * clamp(Math.abs(S.life.wag) / (16 * DEG), 0, 1);
      var mk = S.dark ? "#9AC2EB" : NAVY;
      stroke(ink(mk, (S.dark ? 0.65 : 0.42) * swing), 2.7, path("M178 90l8.5 -6.5M183 106l10.5 -1.8M180 120l8.5 3.8"));
      stroke(ink(mk, S.dark ? 0.58 : 0.38), 2.7, path("M39 46l-7.5 -5.5M35 62l-9.5 0M150 21l3.8 -8.5"));
    }
    c.restore();
  }

  function listen() {
    groundShadow(100, 197, 46, 30);
    c.save();
    c.translate(0, -S.lift);
    dropShadow([[100, 152, 88, 76], [100, 80, 93, 93]]);
    breathe(100, 190, 0.016);
    var front = moveBody(190), yaw = sin(spinAngle());
    if (front) tail(138, 172, -(S.life.wag + extraWag()), true);
    var bl = stride(false, true), br = stride(false, false), fl = stride(true, true), fr = stride(true, false), lift = pawLift();
    if (lift <= 0.02) frontLeg(85, 162, 84 + fl[0], 192 + fl[1], 12, 8, 9.2, 7.6);
    frontLeg(115, 162, 116 + fr[0], 192 + fr[1], 12, 8, 9.2, 7.6);
    haunches(154, 31, bl, br);
    shaded(100, 152, 44, 37.5, bodyPaint);
    velvet(100, 152, 88, 75, 0.85);
    if (front) {
      softShadow(100, 126, 76, 17, 0.26);
      shaded(100, 159, 26.5, 24.5, creamPaint);
      chestTuft(100, 171, 0.82);
      ellipse(100, 124, 36, 8.5, ink("#9C5F2C", 0.28));
    }
    if (lift <= 0.02) paw(84 + fl[0], 192 + fl[1], 12, 8);
    paw(116 + fr[0], 192 + fr[1], 12, 8);
    collar(100, 118, 30.5, front, 11 * yaw, tagSwing(), 11);
    if (!front) tail(104, 168, -(S.life.wag + extraWag()), true);
    if (front) scratchLeg(132, 168, 156, 84);

    c.save();
    rotateAround(100, 82, -10.5 * DEG + S.life.sway);
    moveHead(100, 82);
    var fx = front ? 17 * yaw : 0;
    if (front) cheeks(100, 80, 46.5);
    var hr = box(100, 80, 93, 93); boxOval(hr, headPaint(hr));
    velvet(100, 80, 93, 93, 1);
    crownTuft(100 + fx * 0.25, 33.5, 1);
    var flap = earFlap();
    c.save(); rotateAround(63, 50, flap * 0.25);
    ear("M63 48C45 52 38 76 45 102C50 112 64 110 69 96C74 82 72 60 63 48Z", [38, 48, 36, 64], true, front);
    c.restore();
    c.save(); rotateAround(137, 50, -S.life.ear - flap);
    ear("M137 48C155 52 162 76 155 102C150 112 136 110 131 96C126 82 128 60 137 48Z", [126, 48, 36, 64], false, front);
    c.restore();
    if (front) {
      var ex = eyeDx(), ey = eyeDy();
      faceShading(100 + fx * 0.76, 58, 80 + fx + ex, 120 + fx + ex, 78 + ey, 9.8, 1);
      muzzle(100 + fx, 99, 27, 19, 1);
      browWrinkles(100 + fx, 84);
      blush(100 + fx, 91, 23);
      var happy = is("paw") || is("yawn") || is("scratch");
      eye(80 + fx + ex, 78 + ey, 9.8, browLift(), happy);
      eye(120 + fx + ex, 78 + ey, 9.8, browLift(), happy);
      nose(100 + fx * 1.1, 91.5, 7.2, 5.2);
      if (mouthOpen() < 0.08) {
        var smile = path("M" + (90 + fx) + " 100.5Q" + (95 + fx) + " 105 " + (100 + fx) + " 101.5Q" + (105 + fx) + " 105 " + (110 + fx) + " 100.5");
        c.save(); c.translate(0, 1.3); stroke(ink("#E8C8A0", 0.58), 1.6, smile); c.restore();
        stroke("#120B07", 2.4, smile);
      } else openMouth(100 + fx, 104);
    }
    c.restore();
    if (lift > 0.02) forearm(78, 138, 84 - 24 * lift, 180 - 54 * lift, 0.92, pawWave());
    c.restore();
  }

  function cushion() {
    var top = box(104, 176, 176, 44);
    softShadow(104, 192, 180, 22, 0.30);
    ellipse(104, 182, 88, 22, "#143556");
    boxOval(top, radial(top, [[0, "#3F79B0"], [0.55, NAVY], [1, "#173E63"]], -0.3, -0.6, 0.9));
    oval(104, 176, 85, 19); stroke(ink("#FFFFFF", 0.16), 1.2);
    [56, 104, 152].forEach(function (x) { ellipse(x, 172, 3.2, 2.1, ink("#0E2640", 0.58)); });
  }

  function sleeping() {
    cushion();
    c.save();
    c.translate(0, -12);
    softShadow(102, 186, 158, 26, 0.30);
    ellipse(102, 186, 52, 4, ink(SHADOW, 0.22));
    dropShadow([[108, 152, 126, 62], [80, 143, 71, 71]]);
    c.save();
    breathe(104, 186, 0.03);
    rotateAround(104, 186, 3 * DEG * S.bounce);
    shaded(108, 152, 63, 31, bodyPaint);
    velvet(108, 152, 126, 62, 0.85);
    shaded(106, 174, 28, 7.5, creamPaint);
    c.save(); rotateAround(100, 184, S.life.wag);
    stroke(BODY_DEEP, 12.5, path("M164 159C175 181 134 191 98 183"));
    stroke(ink("#EBB475", 0.72), 5.5, path("M163 157C171 175 136 186 104 180"));
    shaded(98, 183, 6, 5.5, creamPaint);
    c.restore();
    fill(ink("#361F13", 0.85), path("M86 110Q96 105 104 115Z"));
    paw(63, 173, 11.5, 6.2);
    ellipse(95, 168, 30, 6.5, ink("#9C5F2C", 0.24));
    var hr = box(80, 143, 71, 71); boxOval(hr, headPaint(hr));
    velvet(80, 143, 71, 71, 1);
    crownTuft(77, 107.5, 0.78);
    sleepCollar();
    ear("M51 125C34 128 33 157 47 166C56 160 59 142 58 129Z", [33, 125, 26, 41], true, true, 0.78);
    faceShading(78.5, 126, 68, 91, 142, 7.4, 0.76);
    muzzle(74, 158.5, 23, 14.5, 0.76);
    c.save(); c.translate(79, 142); c.scale(0.76, 0.76); browWrinkles(0, 0); c.restore();
    ellipse(58, 152, 5.2, 3.2, ink(BLUSH, 0.20));
    ellipse(92, 152, 5.2, 3.2, ink(BLUSH, 0.20));
    stroke(INK, 2.4, path("M62 142Q68 147.5 74 142M85 142Q91 147.5 97 142"));
    nose(74, 153, 5.9, 4.3);
    var smile = path("M69.5 161.5Q74 164.5 78.5 161.5");
    c.save(); c.translate(0, 1.1); stroke(ink("#E8C8A0", 0.55), 1.35, smile); c.restore();
    stroke(ink("#120B07", 0.88), 1.9, smile);
    c.restore();
    c.restore();
    var strong = S.dark ? 0.84 : 0.65;
    if (S.still) { zed(114, 86, 20, strong); zed(130, 72, 14, strong * 0.75); return; }
    [S.life.z, (S.life.z + 0.5) % 1].forEach(function (p) {
      var fade = sin(PI * p);
      if (fade > 0.02) zed(108 + 22 * p, 96 - 40 * p, 12 + 10 * p, strong * fade);
    });
  }

  // ── life: breathing, blinks, tail, ears (from biscuit_life.dart) ──────
  function lid(x) { return x < 0 || x > 0.16 ? 0 : sin(PI * x / 0.16); }
  function blinkAt(t, offset) {
    var gaps = [3.4, 4.6, 2.2, 5.1, 3.9], x = (t + offset) % 19.2;
    for (var i = 0; i < gaps.length; i++) {
      if (x < gaps[i]) return Math.max(lid(x), i === 2 ? lid(x - 0.28) : 0);
      x -= gaps[i];
    }
    return 0;
  }
  function burstAt(t, every, len) { var x = t % every; return x > len ? 0 : sin(PI * x / len); }
  function lifeAt(pose, t) {
    var l = { breath: 0, blink: 0, wag: 0, ear: 0, sway: 0, z: 0, action: "none" };
    if (pose === "hyper") {
      l.breath = sin(TAU * t / 0.9); l.blink = blinkAt(t, 0.3); l.wag = 16 * DEG * sin(TAU * t * 2.4); l.sway = 1.5 * DEG * sin(TAU * t / 2.6);
    } else if (pose === "listen") {
      l.breath = sin(TAU * t / 3.2); l.blink = blinkAt(t, 1.7); l.wag = 10 * DEG * sin(TAU * t * 2.2) * burstAt(t, 6.5, 1.4);
      l.ear = 9 * DEG * burstAt(t + 2.1, 5.3, 0.35); l.sway = 3 * DEG * sin(TAU * t / 5);
    } else {
      l.breath = sin(TAU * t / 4.2); l.z = (t / 3.4) % 1; l.wag = 6 * DEG * sin(TAU * t * 3) * burstAt(t + 4, 11, 0.6);
    }
    return l;
  }
  function envelope(t, fi, fo) {
    var a = clamp(t / fi, 0, 1), b = clamp((1 - t) / fo, 0, 1);
    return Math.min(a * a * (3 - 2 * a), b * b * (3 - 2 * b));
  }
  // A move on top of the life; yawns and scratches squint the eyes shut.
  function doing(life, action, t) {
    var u = clamp(t, 0, 1), blink = life.blink;
    if (action === "yawn") blink = Math.max(blink, 0.92 * envelope(u, 0.16, 0.18));
    if (action === "scratch") blink = Math.max(blink, 0.85 * envelope(u, 0.16, 0.18));
    return { breath: life.breath, blink: blink, wag: life.wag, ear: life.ear, sway: life.sway, z: life.z, action: action, t: u };
  }

  // ── reward bursts: hearts, sparkles, paws (biscuit_reactions.dart) ────
  function spawn(now, count, dark) {
    var colors = dark ? ["#FF8898", "#F6C465", "#7CB4EE"] : ["#E86A7A", "#E8A43C", "#2B6CB0"], out = [];
    for (var i = 0; i < count; i++) {
      var spread = count <= 1 ? 0 : (i / (count - 1)) * 2 - 1;
      var angle = -PI / 2 + spread * 0.95 + (Math.random() - 0.5) * 0.28, speed = 44 + Math.random() * 34, kind = i % 3;
      out.push({ kind: kind, born: now + i * 0.035, life: 0.78 + Math.random() * 0.28, color: colors[kind],
        x: 100 + spread * 28 + (Math.random() - 0.5) * 10, y: 56 + Math.random() * 24,
        dx: cos(angle) * speed, dy: sin(angle) * speed - 18,
        size: kind === 1 ? 8.5 + Math.random() * 4.5 : 10 + Math.random() * 4, spin: (Math.random() - 0.5) * 0.65 });
    }
    return out;
  }
  function easeOutBack(x) { var k = 1.70158, u = x - 1; return 1 + (k + 1) * u * u * u + k * u * u; }
  function drawParticles(ctx, list, now) {
    c = ctx;
    list.forEach(function (p) {
      var t = (now - p.born) / p.life;
      if (t < 0 || t >= 1) return;
      var ease = 1 - Math.pow(1 - t, 3), scale = t < 0.22 ? easeOutBack(t / 0.22) : 1 - 0.18 * ((t - 0.22) / 0.78);
      var a = (t < 0.14 ? t / 0.14 : t > 0.62 ? 1 - (t - 0.62) / 0.38 : 1) * 0.92, s = p.size;
      c.save();
      c.translate(p.x + p.dx * ease + sin(t * PI * 2.5) * 4, p.y + p.dy * ease);
      c.rotate(p.spin * ease);
      c.scale(clamp(scale, 0, 1.35), clamp(scale, 0, 1.35));
      var col = ink(p.color, a);
      if (p.kind === 0) {
        var h = s * 0.55, q = function (x, y) { return (h * x) + " " + (h * y) + " "; };
        fill(col, path("M" + q(0, 0.85) + "C" + q(-1.15, 0.15) + q(-1.15, -0.75) + q(-0.45, -0.85) + "C" + q(-0.12, -0.90) + q(0, -0.55) + q(0, -0.38) +
          "C" + q(0, -0.55) + q(0.12, -0.90) + q(0.45, -0.85) + "C" + q(1.15, -0.75) + q(1.15, 0.15) + q(0, 0.85) + "Z"));
      } else if (p.kind === 1) {
        var r = s * 0.65, k = r * 0.26;
        fill(col, path("M0 " + (-r) + "Q" + k + " " + (-k) + " " + r + " 0Q" + k + " " + k + " 0 " + r + "Q" + (-k) + " " + k + " " + (-r) + " 0Q" + (-k) + " " + (-k) + " 0 " + (-r) + "Z"));
      } else {
        var u = s * 0.28;
        ellipse(0, u * 0.75, u * 1.05, u * 0.8, col);
        [[-1.05, -0.45, 0.55], [-0.35, -0.95, 0.58], [0.35, -0.95, 0.58], [1.05, -0.45, 0.55]].forEach(function (d) { ellipse(u * d[0], u * d[1], u * d[2], u * d[2], col); });
      }
      c.restore();
    });
  }

  // state: { pose, life, dark, gaze, gazeY, bounce, lift, squish (-1..1), still }
  function draw(ctx, state) {
    c = ctx;
    S = state;
    T = clamp(S.life.t || 0, 0, 1);
    var pose = S.pose;
    if (S.life.action === "prance") pose = "hyper";
    c.save();
    if (S.squish) scaleAround(100, 198, 1 + 0.11 * S.squish, 1 - 0.10 * S.squish);
    if (pose === "hyper") hyper(); else if (pose === "listen") listen(); else sleeping();
    c.restore();
  }

  art.biscuit = { draw: draw, lifeAt: lifeAt, doing: doing, spawn: spawn, particles: drawParticles };
})();
;
// Bloomie, ported from the Bloom app (ui/components/BloomieMascot*.kt). Exposes window.TLArt.bloomie.
// The four sparkles around her come from the app's launcher vector (ic_launcher_foreground.xml).
(function () {
  var art = window.TLArt = window.TLArt || {};
  var PI = Math.PI, TAU = PI * 2, DEG = PI / 180, sin = Math.sin, cos = Math.cos;
  var c, s; // context and frame state for the draw in flight

  var rgbCache = {};
  function ink(hex, a) {
    var v = rgbCache[hex];
    if (!v) { var n = parseInt(hex.slice(1), 16); v = rgbCache[hex] = (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255); }
    return "rgba(" + v + "," + (a === undefined ? 1 : Math.max(0, Math.min(1, a))) + ")";
  }
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function radial(x, y, r, colors) {
    var g = c.createRadialGradient(x, y, 0, x, y, Math.max(0.1, r));
    colors.forEach(function (col, i) { g.addColorStop(i / (colors.length - 1), col); });
    return g;
  }
  function vertical(y0, y1, colors) {
    var g = c.createLinearGradient(0, y0, 0, y1);
    colors.forEach(function (col, i) { g.addColorStop(i / (colors.length - 1), col); });
    return g;
  }
  function oval(x, y, rx, ry, style) { c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.fillStyle = style; c.fill(); }
  function circle(x, y, r, style) { oval(x, y, r, r, style); }
  function stroke(style, w) { c.strokeStyle = style; c.lineWidth = w; c.lineCap = "round"; c.lineJoin = "round"; c.stroke(); }
  function line(x0, y0, x1, y1, style, w) { c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); stroke(style, w); }
  // Closed or happy eyes: the top of an oval, 195 degrees for 150.
  function arch(x, y, w, h, style, sw) { c.beginPath(); c.ellipse(x, y, w / 2, h, 0, 195 * DEG, 345 * DEG); stroke(style, sw); }
  function star(x, y, r, style) {
    c.beginPath(); c.moveTo(x, y - r);
    c.quadraticCurveTo(x, y, x + r, y); c.quadraticCurveTo(x, y, x, y + r);
    c.quadraticCurveTo(x, y, x - r, y); c.quadraticCurveTo(x, y, x, y - r);
    c.closePath(); c.fillStyle = style; c.fill();
  }
  function rotateAround(x, y, deg) { if (deg) { c.translate(x, y); c.rotate(deg * DEG); c.translate(-x, -y); } }

  function bodyPath(g) {
    var cx = g.cx, cy = g.cy, w = g.bw, h = g.bh;
    c.beginPath(); c.moveTo(cx, g.top);
    c.bezierCurveTo(cx + w * 0.38, g.top, cx + w * 0.54, cy - h * 0.14, cx + w * 0.52, cy + h * 0.22);
    c.bezierCurveTo(cx + w * 0.50, g.bottom + g.S * 0.01, cx - w * 0.50, g.bottom + g.S * 0.01, cx - w * 0.52, cy + h * 0.22);
    c.bezierCurveTo(cx - w * 0.54, cy - h * 0.14, cx - w * 0.38, g.top, cx, g.top);
    c.closePath();
  }

  function base(g) {
    var dark = s.dark, S = g.S, cx = g.cx, cy = g.cy, w = g.bw, h = g.bh;
    // Drop shadow: stays on the ground while she jumps.
    var shW = w * 0.46, shH = h * 0.16, shY = g.ground + S * 0.012, shA = (dark ? 0.35 : 0.18) * clamp(1 + s.bounce * 1.8, 0.35, 1);
    var shC = dark ? "#030712" : "#4F46E5";
    oval(cx, shY, shW, shH, radial(cx, shY, shW, [ink(shC, shA), ink(shC, shA * 0.4), ink(shC, 0)]));
    // Ambient halo.
    var k = s.glow * (s.mood === "excited" ? 1.25 : s.mood === "determined" ? 1.15 : 1), aura = S * 0.45;
    circle(cx, cy, aura, radial(cx, cy, aura, dark
      ? [ink("#818CF8", 0.28 * k), ink("#A78BFA", 0.14 * k), ink("#38BDF8", 0.05 * k), ink("#38BDF8", 0)]
      : [ink("#818CF8", 0.22 * k), ink("#38BDF8", 0.10 * k), ink("#A78BFA", 0.05 * k), ink("#A78BFA", 0)]));
    // Body.
    bodyPath(g);
    c.fillStyle = vertical(g.top, g.bottom, dark ? ["#EDE9FE", "#DDD6FE", "#C4B5FD"] : ["#DDD6FE", "#C4B5FD", "#FBCFE8"]);
    c.fill();
    var a = dark ? 0.65 : 0.85;
    c.beginPath(); c.moveTo(cx - w * 0.26, g.top + h * 0.16);
    c.bezierCurveTo(cx - w * 0.38, g.top + h * 0.32, cx - w * 0.37, cy + h * 0.05, cx - w * 0.25, cy + h * 0.18);
    stroke(vertical(g.top, cy + h * 0.18, [ink("#FFFFFF", a), ink("#FFFFFF", a * 0.3), ink("#FFFFFF", 0)]), clamp(S * 0.032, 2, 4.5));
    var ra = dark ? 0.28 : 0.40;
    c.beginPath(); c.moveTo(cx + w * 0.22, g.top + h * 0.18);
    c.bezierCurveTo(cx + w * 0.34, g.top + h * 0.30, cx + w * 0.33, cy + h * 0.04, cx + w * 0.23, cy + h * 0.14);
    stroke(vertical(g.top, cy + h * 0.14, [ink("#FFFFFF", ra), ink("#FFFFFF", ra * 0.2), ink("#FFFFFF", 0)]), clamp(S * 0.018, 1.2, 2.6));
    var ba = dark ? 0.22 : 0.32;
    oval(cx, g.bottom - h * 0.035, w * 0.34, h * 0.055, radial(cx, g.bottom, w * 0.34, [ink("#FFFFFF", ba), ink("#DDD6FE", ba * 0.45), ink("#DDD6FE", 0)]));
    bodyPath(g);
    stroke(vertical(g.top, g.bottom, dark
      ? [ink("#FFFFFF", 0.95), ink("#FFFFFF", 0.35), ink("#A78BFA", 0.45)]
      : [ink("#6366F1", 0.70), ink("#818CF8", 0.60), ink("#EC4899", 0.50)]),
      dark ? clamp(S * 0.024, 1.5, 3.8) : clamp(S * 0.030, 2, 4.2));
    sprout(g);
  }

  function sprout(g) {
    var dark = s.dark, S = g.S, x = g.cx, y = g.top + S * 0.015, sh = S * 0.14;
    var stem = dark ? "#6EE7B7" : "#059669";
    oval(x, y, S * 0.019, S * 0.008, ink(stem, 0.85));
    c.save();
    rotateAround(x, y, s.sprout + clamp(-s.bounce * 50 + s.drag, -18, 18));
    c.beginPath(); c.moveTo(x, y);
    c.bezierCurveTo(x - S * 0.02, y - sh * 0.4, x + S * 0.015, y - sh * 0.7, x, y - sh);
    stroke(stem, clamp(S * 0.024, 1.6, 3.4));
    var by = y - sh, gr = S * 0.12 * s.glow, core = Math.max(S * 0.032, 2.5);
    circle(x, by, gr, radial(x, by, gr, dark
      ? [ink("#FDE047", 0.95), ink("#FB923C", 0.50), ink("#FB923C", 0)]
      : [ink("#F59E0B", 0.95), ink("#EA580C", 0.50), ink("#EA580C", 0)]));
    circle(x, by, core, dark ? "#FEF08A" : "#FDE047");
    circle(x - core * 0.32, by - core * 0.32, core * 0.36, "#FFFFFF");
    c.restore();
  }

  function cheeks(g) {
    var S = g.S, r = S * 0.078, y = g.cy + g.bh * 0.13, off = g.bw * 0.28, col = s.dark ? "#FB7185" : "#F43F5E";
    var m = s.mood, smiling = m === "happy" || m === "awake" || m === "excited" || m === "wink";
    var a = m === "wink" || m === "sneezing" ? 0.95 : smiling ? (s.dark ? 0.82 : 0.92) : (s.dark ? 0.50 : 0.60);
    [-1, 1].forEach(function (side) {
      var x = g.cx + side * off;
      circle(x, y, r * 1.4, radial(x, y, r * 1.4, [ink(col, a), ink(col, 0)]));
    });
    if (smiling) {
      var w = clamp(S * 0.012, 1.2, 2), len = r * 0.45;
      [[-off, -0.6, -0.2], [-off, 0.1, 0.5], [off, -0.5, -0.1], [off, 0.2, 0.6]].forEach(function (t) {
        line(g.cx + t[0] + len * t[1], y - len * 0.5, g.cx + t[0] + len * t[2], y + len * 0.5, ink(col, 0.85), w);
      });
    }
    if (m === "sneezing") {
      var ny = g.cy + g.bh * 0.07;
      circle(g.cx, ny, r * 0.85, radial(g.cx, ny, r * 0.85, [ink(col, 0.85), ink(col, 0)]));
    }
  }

  function brows(g) {
    var S = g.S, ey = g.cy + g.bh * 0.02, ox = g.bw * 0.20, r = S * 0.064, by = ey - r * 1.25, w = r * 1.15;
    var L = g.cx - ox, R = g.cx + ox, m = s.mood, lift, drop;
    // Each brow: start x, start y, control x, control y, end x, end y (offsets from the eye and browY).
    var set;
    if (m === "curious") {
      lift = r * 0.42;
      set = [[-0.5 * w, -lift, 0, -lift - w * 0.35, 0.5 * w, -lift + w * 0.06], [-0.5 * w, w * 0.02, 0, -w * 0.12, 0.5 * w, w * 0.12]];
    } else if (m === "excited") {
      lift = r * 0.38;
      set = [[-0.5 * w, -lift, 0, -lift - w * 0.30, 0.5 * w, -lift - w * 0.05], [-0.5 * w, -lift - w * 0.05, 0, -lift - w * 0.30, 0.5 * w, -lift]];
    } else if (m === "determined") {
      set = [[-0.55 * w, -w * 0.20, 0, w * 0.03, 0.55 * w, w * 0.26], [-0.55 * w, w * 0.26, 0, w * 0.03, 0.55 * w, -w * 0.20]];
    } else if (m === "sneezing") {
      drop = r * 0.15;
      set = [[-0.5 * w, drop - w * 0.08, 0, drop + w * 0.18, 0.5 * w, drop + w * 0.28], [-0.5 * w, drop + w * 0.28, 0, drop + w * 0.18, 0.5 * w, drop - w * 0.08]];
    } else if (m === "sleepy") {
      drop = r * 0.22;
      set = [[-0.45 * w, drop, 0, drop - w * 0.12, 0.45 * w, drop + w * 0.06], [-0.45 * w, drop + w * 0.06, 0, drop - w * 0.12, 0.45 * w, drop]];
    } else if (m === "waking") {
      lift = r * 0.25;
      set = [[-0.45 * w, w * 0.08, 0, -w * 0.10, 0.45 * w, w * 0.12], [-0.45 * w, -lift, 0, -lift - w * 0.22, 0.45 * w, -lift]];
    } else {
      set = [[-0.5 * w, w * 0.10, -0.05 * w, -w * 0.24, 0.5 * w, -w * 0.04], [-0.5 * w, -w * 0.04, 0.05 * w, -w * 0.24, 0.5 * w, w * 0.10]];
    }
    var col = s.dark ? "#1E1B4B" : "#0F172A", sw = clamp(S * 0.019, 1.8, 3);
    [L, R].forEach(function (x, i) {
      var p = set[i];
      c.beginPath(); c.moveTo(x + p[0], by + p[1]); c.quadraticCurveTo(x + p[2], by + p[3], x + p[4], by + p[5]); stroke(col, sw);
    });
  }

  function normalEye(x, y, gx, gy, r) {
    var px = x + gx, py = y + gy;
    circle(px, py, r, "#0F172A");
    var iy = py + r * 0.45;
    oval(px, py + r * 0.10 + r * 0.475, r * 0.75, r * 0.475, radial(px, iy, r * 0.75, [ink("#6366F1", 0.55), ink("#818CF8", 0.28), ink("#818CF8", 0)]));
    var hx = x + gx * 0.35, hy = y + gy * 0.35;
    circle(hx + r * 0.26, hy - r * 0.26, r * 0.46, "#FFFFFF");
    circle(hx - r * 0.32, hy + r * 0.30, r * 0.22, ink("#FFFFFF", 0.90));
    circle(hx + r * 0.20, hy + r * 0.32, r * 0.14, ink("#FFFFFF", 0.65));
  }

  function eyes(g) {
    var S = g.S, y = g.cy + g.bh * 0.02, ox = g.bw * 0.20, r = S * 0.064, sw = clamp(S * 0.024, 1.8, 3.6);
    var col = s.dark ? "#1E1B4B" : "#0F172A", gx = s.gazeX * r * 0.6, gy = s.gazeY * r * 0.48; // wider than the app, so the cursor-follow reads at page size
    var L = g.cx - ox, R = g.cx + ox, aw = S * 0.10, ah = S * 0.038, m = s.mood;
    if (s.blink || m === "sleepy") { arch(L, y, aw, ah, col, sw); arch(R, y, aw, ah, col, sw); return; }
    if (m === "wink") {
      normalEye(L, y, gx, gy, r);
      arch(R, y, aw, ah, col, sw);
      star(R + aw * 0.52, y - ah * 0.2, Math.max(S * 0.026, 2.8), s.dark ? "#FDE047" : "#F59E0B");
      return;
    }
    if (m === "happy") {
      [[L, -1], [R, 1]].forEach(function (e) {
        arch(e[0], y, aw, ah, col, sw * 1.25);
        line(e[0] + e[1] * aw * 0.44, y + ah * 0.10, e[0] + e[1] * aw * 0.62, y - ah * 0.25, col, sw);
      });
    } else if (m === "sneezing") {
      var w = r * 0.85, h = r * 0.70;
      [[L, -1], [R, 1]].forEach(function (e) {
        var x = e[0], d = e[1];
        c.beginPath(); c.moveTo(x + d * w, y - h); c.lineTo(x - d * w * 0.70, y); c.lineTo(x + d * w, y + h); stroke(col, sw * 1.25);
        line(x + d * w * 1.35, y - h * 0.30, x + d * w * 1.15, y + h * 0.30, ink(col, 0.60), sw * 0.75);
      });
    } else if (m === "excited") {
      var er = r * 1.10;
      [L, R].forEach(function (x) {
        circle(x, y, er, col);
        star(x + er * 0.28, y - er * 0.26, er * 0.52, "#FFFFFF");
        circle(x - er * 0.32, y + er * 0.32, er * 0.22, ink("#FFFFFF", 0.90));
      });
    } else if (m === "curious") {
      normalEye(L, y, gx, gy, r * 1.12); normalEye(R, y, gx, gy, r * 0.94);
    } else if (m === "determined") {
      var d = r * 0.96;
      line(L - d * 1.20, y - d * 0.45, L + d * 1.20, y - d * 0.05, col, sw * 1.20);
      line(R - d * 1.20, y - d * 0.05, R + d * 1.20, y - d * 0.45, col, sw * 1.20);
      [L, R].forEach(function (x) {
        circle(x - d * 0.12 + gx * 0.5, y + d * 0.10, d, col);
        circle(x - d * 0.02 + gx * 0.5, y - d * 0.08, d * 0.42, "#FFFFFF");
      });
    } else if (m === "waking") {
      arch(L, y, aw, ah, col, sw); normalEye(R, y, gx, gy, r * 0.90);
    } else {
      normalEye(L, y, gx, gy, r); normalEye(R, y, gx, gy, r);
    }
  }

  function mouth(g) {
    var S = g.S, x = g.cx, y = g.cy + g.bh * 0.14, w = S * 0.09, h = S * 0.048, sw = clamp(S * 0.018, 1.4, 2.6);
    var col = s.dark ? "#1E1B4B" : "#0F172A", m = s.mood;
    if (m === "excited") {
      c.beginPath(); c.moveTo(x, y); c.ellipse(x, y, w / 2, h / 2, 0, 0, PI); c.closePath(); c.fillStyle = "#E11D48"; c.fill();
      oval(x, y + h * 0.225, w * 0.28, h * 0.225, "#FDA4AF");
    } else if (m === "curious") {
      c.beginPath(); c.ellipse(x, y + h * 0.336, w * 0.32, h * 0.42, 0, 0, TAU); stroke(col, sw);
    } else if (m === "sneezing") {
      var ww = w * 0.48;
      c.beginPath(); c.moveTo(x - ww, y); c.bezierCurveTo(x - ww * 0.45, y - h * 0.45, x + ww * 0.05, y + h * 0.45, x + ww, y - h * 0.10); stroke(col, sw * 1.2);
    } else if (m === "determined") {
      var sm = w * 0.48;
      c.beginPath(); c.moveTo(x - sm * 0.85, y + h * 0.15); c.quadraticCurveTo(x, y + h * 0.35, x + sm, y - h * 0.25); stroke(col, sw * 1.15);
    } else if (m === "waking") {
      var yw = w * 0.65, yh = h * 1.30;
      oval(x, y, yw / 2, yh / 2, "#E11D48");
      oval(x, y + yh * 0.20, yw * 0.32, yh * 0.20, "#FDA4AF");
    } else if (m === "sleepy") {
      circle(x, y, Math.max(S * 0.012, 1.2), s.dark ? "#64748B" : "#475569");
    } else {
      var hw = w * 0.5;
      c.beginPath(); c.moveTo(x - hw, y - h * 0.12);
      c.quadraticCurveTo(x - hw * 0.5, y + h * 0.52, x, y + h * 0.06);
      c.quadraticCurveTo(x + hw * 0.5, y + h * 0.52, x + hw, y - h * 0.12);
      stroke(col, sw * 1.15);
      circle(x, y + h * 0.36, sw * 0.75, ink("#FB7185", s.dark ? 0.35 : 0.45));
    }
  }

  function sparkles(g) {
    var S = g.S, t = s.time, y = g.ground - g.bh * 0.49 + s.bounce * S * 0.35;
    var tw = function (p) { return 0.78 + 0.22 * sin(t * TAU / 2.6 + p); };
    var gold = s.dark ? "#FDE047" : "#F59E0B", cyan = s.dark ? "#67E8F9" : "#0EA5E9";
    star(g.cx + S * 0.34, y - S * 0.35, S * 0.058 * tw(0), gold);
    circle(g.cx + S * 0.34, y - S * 0.35, S * 0.018, "#FFFFFF");
    star(g.cx - S * 0.34, y - S * 0.33, S * 0.046 * tw(2.4), cyan);
    circle(g.cx - S * 0.34, y - S * 0.33, S * 0.013, "#FFFFFF");
    circle(g.cx - S * 0.40, y + S * 0.01 + S * 0.014 * sin(t * 1.9), S * 0.026 * tw(1.2), "#34D399");
    circle(g.cx + S * 0.39, y - S * 0.01 + S * 0.014 * sin(t * 1.6 + 2), S * 0.026 * tw(3.6), "#C084FC");
  }

  function atmosphere(g) {
    var S = g.S;
    if (s.mood === "sleepy") {
      for (var i = 0; i < 2; i++) {
        var p = (s.sleepPhase + i * 0.5) % 1, a = clamp(sin(p * PI), 0, 1) * 0.70;
        if (s.still) a = 0.7;
        var zx = g.cx + g.bw * (0.34 + p * 0.18) + i * S * 0.04, zy = g.top - S * 0.04 - p * S * 0.24, z = Math.max(S * (0.032 + i * 0.012), 3);
        c.beginPath();
        c.moveTo(zx - z * 0.4, zy - z * 0.4); c.lineTo(zx + z * 0.4, zy - z * 0.4);
        c.lineTo(zx - z * 0.4, zy + z * 0.4); c.lineTo(zx + z * 0.4, zy + z * 0.4);
        stroke(ink(s.dark ? "#A5B4FC" : "#6366F1", a), clamp(S * 0.012, 1.2, 2.4));
      }
    }
    var t = s.particle;
    if (t <= 0 || t >= 1) return;
    var alpha = 1 - t, dist = S * 0.44 * t, n = s.burst ? 10 : 7;
    var colors = ["#FDE047", "#38BDF8", "#A78BFA", "#FB7185", "#34D399", "#FEF08A", "#E0E7FF"];
    for (var j = 0; j < n; j++) {
      var ang = (j * (s.burst ? 36 : 51.4) + 12) * DEG, px = g.cx + cos(ang) * dist, py = g.cy + sin(ang) * dist;
      var sr = Math.max(S * 0.038 * (1 - t * 0.4), 2.5);
      c.save(); rotateAround(px, py, t * 220 + j * 36);
      star(px, py, sr, ink(colors[j % colors.length], alpha * 0.95));
      star(px, py, sr * 0.45, ink("#FFFFFF", alpha));
      c.restore();
    }
  }

  // state: { size, dark, mood, hover, bounce, breath, glow, sprout, drag, lean, flip, squashX, squashY,
  //          gazeX, gazeY, blink, sleepPhase, particle, burst, time, still }
  // Draws into the app's own square canvas of `size` px; overflow above it (jumps) is expected.
  function draw(ctx, state) {
    c = ctx;
    s = state;
    var S = s.size;
    var g = { S: S, cx: S * 0.5, cy: S * (0.54 + s.hover + s.bounce), bw: S * 0.64, bh: S * 0.55 };
    g.top = g.cy - g.bh * 0.49;
    g.bottom = g.cy + g.bh * 0.49;
    g.ground = S * (0.54 + s.hover * 0.3) + g.bh * 0.49;
    c.save();
    rotateAround(g.cx, g.bottom, s.lean);
    c.save();
    rotateAround(g.cx, g.cy, s.flip);
    var py = g.cy + g.bh * 0.30;
    c.translate(g.cx, py); c.scale(s.breath * s.squashX, s.breath * s.squashY); c.translate(-g.cx, -py);
    rotateAround(g.cx, g.cy, s.mood === "curious" ? 5.5 : 0);
    base(g);
    // She turns a little toward what she is watching.
    c.translate(s.gazeX * S * 0.024, s.gazeY * S * 0.016);
    cheeks(g);
    brows(g);
    eyes(g);
    mouth(g);
    c.restore();
    sparkles(g);
    atmosphere(g);
    c.restore();
  }

  art.bloomie = { draw: draw };
})();
;
// Bloomie and Biscuit on the page: placement, behaviour and speech bubbles.
// Needs core.js (window.TL), mascot-biscuit-art.js and mascot-bloomie-art.js. See mascots.css.
(function () {
  "use strict";
  var TL = window.TL, art = window.TLArt;
  if (!TL || !art || !art.biscuit || !art.bloomie || window.TLMascots) {
    if (!window.TLMascots) console.warn("mascots: load core.js and both mascot art files first");
    return;
  }
  var FLOAT = window.matchMedia("(min-width: 1100px)"), root = document.documentElement;
  var pointer = { x: 0, y: 0, at: -1e9 }, lastActive = performance.now(), critters = [];

  function rand(a, b) { return a + Math.random() * (b - a); }
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function ease(p) { return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(2 - 2 * p, 3) / 2; }
  function spring(p) { return p >= 1 ? 1 : 1 - Math.exp(-6 * p) * Math.cos(9 * p); }
  function yoyo(t, d) { var p = (t / d) % 2; return ease(p > 1 ? 2 - p : p); }
  function isDark() { return root.dataset.theme !== "light"; }

  // A value that plays through [target, milliseconds, easing] steps.
  function channel(rest) { return { v: rest, from: rest, steps: [], t: 0 }; }
  function play(ch, steps) { ch.from = ch.v; ch.steps = steps; ch.t = 0; }
  function advance(ch, dt) {
    if (!ch.steps.length) return false;
    var step = ch.steps[0];
    ch.t += dt;
    var p = Math.min(1, ch.t / step[1]);
    ch.v = ch.from + (step[0] - ch.from) * (step[2] || ease)(p);
    if (p >= 1) { ch.from = ch.v = step[0]; ch.t -= step[1]; ch.steps = ch.steps.slice(1); }
    return true;
  }

  function node(tag, cls, attrs) {
    var el = document.createElement(tag);
    el.className = cls;
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }

  // The shared body of a mascot: host box, canvas, real button and speech bubble.
  // o.view is the canvas area as multiples of the box: x, y = overflow left / above; w, h = total.
  function critter(o) {
    var host = node("div", "mascot mascot-" + o.id);
    var canvas = node("canvas", "mascot-canvas", { "aria-hidden": "true" });
    var hit = node("button", "mascot-hit", { type: "button", "aria-label": o.label });
    var say = node("span", "mascot-say", { "aria-live": "polite" });
    var ctx = canvas.getContext("2d"), size = 0, dpr = 1, closeTimer = 0, api = null;
    host.appendChild(canvas); host.appendChild(hit); host.appendChild(say);

    function measure() {
      size = host.clientWidth || o.fallback;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      var v = o.view;
      canvas.style.left = -v.x * size + "px";
      canvas.style.top = -v.y * size + "px";
      canvas.style.width = v.w * size + "px";
      canvas.style.height = v.h * size + "px";
      canvas.width = Math.round(v.w * size * dpr);
      canvas.height = Math.round(v.h * size * dpr);
      if (api) api.stale = true; // resizing cleared it: the next tick must draw
    }
    function paint(draw) {
      if (!size) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, o.view.x * size * dpr, o.view.y * size * dpr);
      draw(ctx, size);
    }
    // Floating companion on wide screens, parked in its slot on narrow ones.
    function place() {
      var float = FLOAT.matches, parent = float ? document.body : document.getElementById(o.slot);
      if (!parent) { host.remove(); return; }
      if (host.parentNode !== parent) {
        // Floating Bloomie sits top-left, so she also comes first in the tab order.
        if (float && o.floatFirst) parent.insertBefore(host, parent.firstChild); else parent.appendChild(host);
      }
      host.classList.toggle("is-float", float);
      host.classList.toggle("is-slot", !float);
      measure();
    }
    function arm() {
      clearTimeout(closeTimer);
      closeTimer = setTimeout(function () {
        if (say.matches(":hover") || say.contains(document.activeElement)) arm(); else hush();
      }, 7000);
    }
    function talk() {
      critters.forEach(function (other) { if (other.host !== host) other.hush(); });
      if (!say.firstChild) {
        var link = node("a", "mascot-bubble", { href: o.href });
        link.innerHTML = o.line + '<span aria-hidden="true">&nbsp;&rarr;</span>';
        say.appendChild(link);
      }
      host.classList.add("is-talking");
      arm();
    }
    function hush() {
      clearTimeout(closeTimer);
      if (say.contains(document.activeElement)) hit.focus({ preventScroll: true });
      say.textContent = "";
      host.classList.remove("is-talking");
    }
    // Where the pointer is, as -1..1 from a point inside the box.
    function lookAt(fx, fy) {
      var r = host.getBoundingClientRect();
      return [clamp((pointer.x - r.left - r.width * fx) / 260, -1, 1), clamp((pointer.y - r.top - r.height * fy) / 240, -1, 1)];
    }
    api = { host: host, hit: hit, stale: true, place: place, paint: paint, talk: talk, hush: hush, lookAt: lookAt };
    return api;
  }

  // ── Bloomie ───────────────────────────────────────────────────────────
  function bloomie() {
    var me = critter({ id: "bloomie", slot: "bloomie-slot", fallback: 124, floatFirst: true,
      view: { x: 0.2, y: 0.5, w: 1.4, h: 1.58 }, label: "Say hi to Bloomie, the Bloom mascot",
      href: "/bloom/", line: "Hi, I'm Bloomie. I live in <u>Bloom</u>." });
    var bounce = channel(0), sx = channel(1), sy = channel(1), flip = channel(0);
    var t = 0, acc = 0, taps = 0, gx = 0, gy = 0, vel = 0, hovering = false, asleep = false;
    var temp = null, particle = null, blinkAt = 1.8, blinkEnd = 0, glanceAt = 5, glance = null, sneezeAt = rand(30, 55);
    var IDLE_SLEEP = 45000;

    function feel(mood, ms, then) { temp = { mood: mood, until: performance.now() + ms, then: then }; }
    function burst(dur, big) { particle = { t: 0, dur: dur, big: big }; }
    function jump() {
      play(sx, [[1.16, 70], [0.88, 180], [1.12, 90], [1, 320, spring]]);
      play(sy, [[0.84, 70], [1.14, 180], [1, 360, spring]]);
      play(bounce, [[0, 70], [-0.25, 190], [0, 420, spring]]);
      burst(650, false); feel("excited", 1650);
    }
    function backflip() {
      play(bounce, [[-0.34, 260], [-0.34, 200], [0, 420, spring]]);
      play(flip, [[0, 60], [360, 480]]);
      play(sy, [[1, 540], [0.82, 80], [1, 340, spring]]);
      burst(750, true); feel("excited", 1750);
    }
    function tickle() {
      play(sx, [[1.10, 60], [0.92, 60], [1.10, 60], [0.92, 60], [1.10, 60], [0.92, 60], [1, 320, spring]]);
      feel("wink", 1600);
    }
    function sneeze() {
      feel("sneezing", 1100, function () {
        play(bounce, [[-0.09, 110], [0, 300, spring]]);
        play(sy, [[0.82, 90], [1, 360, spring]]);
        burst(600, false); feel("happy", 1100);
      });
    }
    function wakeUp() {
      if (!asleep) return;
      asleep = false;
      play(sy, [[1.1, 260], [1, 420, spring]]);
      feel("waking", 1100);
    }
    function mood() {
      if (temp) return temp.mood;
      if (asleep) return "sleepy";
      if (hovering) return "happy";
      return glance ? "curious" : "awake";
    }
    function stillState() {
      return { dark: isDark(), mood: "awake", hover: 0, bounce: 0, breath: 1, glow: 0.92, sprout: 3, drag: 0, lean: 0, flip: 0,
        squashX: 1, squashY: 1, gazeX: 0, gazeY: 0, blink: false, sleepPhase: 0.3, particle: 0, burst: false, time: 0, still: true };
    }
    function render(state) {
      me.paint(function (ctx, size) { state.size = size; art.bloomie.draw(ctx, state); });
    }

    function tick(ms, dt) {
      var now = performance.now(), sec = dt / 1000;
      t += sec; acc += dt;
      var moving = [advance(bounce, dt), advance(sx, dt), advance(sy, dt), advance(flip, dt)].some(Boolean);
      if (!flip.steps.length) flip.from = flip.v = 0;
      if (temp && now > temp.until) { var next = temp.then; temp = null; if (next) next(); }
      if (particle) { particle.t += dt; if (particle.t >= particle.dur) particle = null; }
      if (!asleep && !temp && now - lastActive > IDLE_SLEEP) { asleep = true; glance = null; }
      if (asleep && now - lastActive < 500) wakeUp();

      if (t > blinkAt) { blinkEnd = t + 0.12; blinkAt = t + (Math.random() < 0.25 ? 0.21 : rand(2.4, 4.5)); }
      var watching = now - pointer.at < 3500;
      if (glance && (t > glance.until || watching)) glance = null;
      if (!watching && !asleep && !temp && !glance && t > glanceAt) {
        glance = { x: [-0.65, 0.65, 0][Math.floor(rand(0, 3))], y: rand(-0.25, 0.25), until: t + 1.6 };
        glanceAt = t + rand(3.8, 6.5);
      }
      if (!asleep && !temp && t > sneezeAt) { sneezeAt = t + rand(45, 80); sneeze(); }

      // Scrolling: she leans against it, her sprout trails, a fast flick sets off the zoomies.
      vel *= Math.exp(-dt / 140);
      var rushing = FLOAT.matches ? vel : 0;
      if (Math.abs(rushing) > 3 && !temp && !asleep) feel("determined", 750);

      var aim = watching ? me.lookAt(0.5, 0.54) : glance ? [glance.x, glance.y] : [0, 0];
      if (Math.abs(rushing) > 0.15) aim = [aim[0], clamp(rushing * 1.4, -1, 1)];
      var k = 1 - Math.exp(-dt / 110), dx = (aim[0] - gx) * k, dy = (aim[1] - gy) * k;
      gx += dx; gy += dy;

      var busy = moving || particle || temp || Math.abs(dx) + Math.abs(dy) > 0.006 || Math.abs(rushing) > 0.05;
      if (!busy && !me.stale && acc < 31) return;
      acc = 0; me.stale = false;
      var m = mood(), shiver = m === "sneezing" ? Math.sin(t * 60) * 0.018 : 0;
      render({ dark: isDark(), mood: m,
        hover: -0.04 + 0.08 * yoyo(t, 2.4) + clamp(rushing * 0.025, -0.06, 0.06),
        bounce: bounce.v * (FLOAT.matches ? 1 : 0.55), // parked: low hops, so she stays under her bubble
        breath: 0.985 + 0.03 * yoyo(t, 2.2), glow: 0.70 + 0.30 * yoyo(t, 1.8), sprout: -5 + 10 * yoyo(t, 1.7),
        drag: clamp(rushing * 16, -18, 18), lean: clamp(-rushing * 5, -11, 11), flip: flip.v,
        squashX: sx.v + shiver, squashY: sy.v - shiver, gazeX: gx, gazeY: gy,
        blink: t < blinkEnd && m !== "excited" && m !== "sneezing", sleepPhase: (t / 2.8) % 1,
        particle: particle ? Math.max(0.001, ease(particle.t / particle.dur)) : 0, burst: !!(particle && particle.big), time: t, still: false });
    }

    me.hit.addEventListener("click", function () {
      lastActive = performance.now();
      me.talk();
      if (!TL.motion()) return;
      asleep = false; glance = null;
      [jump, backflip, tickle][taps++ % 3]();
    });
    me.hit.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") hovering = true; });
    me.hit.addEventListener("pointerleave", function () { hovering = false; });

    me.still = function () { render(stillState()); };
    me.tick = tick;
    me.scrolled = function (v) { vel = clamp(vel * 0.6 + v * 0.4, -6, 6); };
    // Biscuit woke up: she looks his way and gives a little hop.
    me.cheer = function () {
      if (!TL.motion() || !FLOAT.matches || temp) return;
      asleep = false;
      glance = { x: 1, y: 0.8, until: t + 2.6 }; glanceAt = t + 6;
      play(bounce, [[0, 250], [-0.14, 190], [0, 420, spring]]);
      play(sy, [[1, 250], [1.1, 160], [0.9, 160], [1, 320, spring]]);
    };
    me.debug = { jump: jump, backflip: backflip, tickle: tickle, sneeze: sneeze, scroll: me.scrolled,
      sleep: function () { asleep = true; lastActive = -IDLE_SLEEP; } };
    return me;
  }

  // ── Biscuit ───────────────────────────────────────────────────────────
  var STORE = "https://play.google.com/store/apps/details?id=com.trysecondlook.app";
  var MOVES = { lookAround: 2100, wag: 1500, playBow: 1650, scratch: 1950, sniff: 1650, yawn: 2000, prance: 1850, spin: 1050, paw: 1450 };
  var IDLE_MOVES = ["lookAround", "wag", "playBow", "scratch", "sniff", "yawn", "prance", "lookAround"];
  var TRICKS = ["", "paw", "spin", "playBow", "wag"];

  function biscuit(onWake) {
    var me = critter({ id: "biscuit", slot: "biscuit-slot", fallback: 156, floatFirst: false,
      view: { x: 0.12, y: 0.22, w: 1.24, h: 1.25 }, label: "Wake Biscuit, the Second Look puppy",
      href: STORE, line: "Hi, I'm Biscuit. I live in <u>Second Look</u>." });
    var t = 0, acc = 0, asleep = true, gx = 0, gy = 0, taps = 0, hop = null, squish = null, move = null, nextMove = 4, particles = [];
    var NAP_AFTER = 300000;

    function label() {
      me.hit.setAttribute("aria-label", (asleep && TL.motion() ? "Wake" : "Say hi to") + " Biscuit, the Second Look puppy");
      me.host.classList.toggle("is-asleep", asleep && TL.motion());
    }
    function act(name) { move = name ? { name: name, t: 0, dur: MOVES[name] } : null; }
    function celebrate(count) {
      hop = { t: 0 }; squish = { t: 0 };
      particles = particles.concat(art.biscuit.spawn(t, count, isDark())).slice(-24);
    }
    function wake(fromTap) {
      if (!asleep) return;
      asleep = false;
      lastActive = performance.now();
      label();
      nextMove = t + 5;
      if (!TL.motion()) { me.still(); return; }
      if (fromTap) celebrate(5);
      else { act("yawn"); move.then = function () { celebrate(4); }; }
      onWake();
    }
    function poke() {
      lastActive = performance.now();
      me.talk();
      if (!TL.motion()) return;
      if (asleep) { wake(true); return; }
      act(TRICKS[taps++ % TRICKS.length]);
      celebrate(5);
      nextMove = t + 6;
    }
    function render(state) {
      me.paint(function (ctx, size) {
        ctx.scale(size / 200, size / 200);
        art.biscuit.draw(ctx, state);
        if (particles.length) art.biscuit.particles(ctx, particles, t);
      });
    }
    function still() {
      particles = []; hop = null; squish = null; move = null;
      var life = { breath: 0, blink: 0, wag: 0, ear: 0, sway: 0, z: 0, action: "none", t: 0 };
      // Awake and looking out, whatever he was doing: the still page should look finished.
      render({ pose: "listen", life: life, dark: isDark(), gaze: 0, gazeY: 0, bounce: 0, lift: 0, squish: 0, still: true });
      label();
    }

    function tick(ms, dt) {
      var sec = dt / 1000;
      t += sec; acc += dt;
      if (!asleep && performance.now() - lastActive > NAP_AFTER) { asleep = true; move = null; hop = null; label(); }
      if (move) {
        move.t += dt;
        if (move.t >= move.dur) { var then = move.then; move = null; if (then) then(); nextMove = t + rand(3.2, 6.8); }
      } else if (!asleep && !hop && t > nextMove && performance.now() - pointer.at > 2500 && !me.host.classList.contains("is-talking")) {
        // Idle tricks wait while the cursor is moving, so that he follows it.
        act(IDLE_MOVES[Math.floor(rand(0, IDLE_MOVES.length))]);
      }
      var bounce = 0, sq = 0;
      if (hop) {
        hop.t += dt / 2100;
        if (hop.t >= 1) hop = null; else bounce = Math.abs(Math.sin(hop.t * 3 * Math.PI)) * (1 - 0.6 * hop.t);
      }
      if (squish) {
        squish.t += dt / 340;
        if (squish.t >= 1) squish = null; else sq = Math.sin(squish.t * 2 * Math.PI) * (1 - squish.t);
      }
      particles = particles.filter(function (p) { return t < p.born + p.life; });

      var watching = !asleep && performance.now() - pointer.at < 3500;
      var aim = watching ? me.lookAt(0.5, 0.4) : [0, 0];
      var k = 1 - Math.exp(-dt / 130), dx = (aim[0] - gx) * k, dy = (aim[1] - gy) * k;
      gx += dx; gy += dy;

      var busy = hop || squish || move || particles.length || Math.abs(dx) + Math.abs(dy) > 0.006;
      if (!busy && !me.stale && acc < (asleep ? 48 : 31)) return;
      acc = 0; me.stale = false;

      var name = move ? move.name : "none";
      var happy = hop || name === "playBow" || name === "wag" || name === "spin" || name === "prance";
      var pose = asleep ? "sleep" : happy && name !== "paw" && name !== "yawn" ? "hyper" : "listen";
      var life = art.biscuit.lifeAt(pose, t);
      if (move) life = art.biscuit.doing(life, name, move.t / move.dur);
      render({ pose: pose, life: life, dark: isDark(), gaze: gx, gazeY: gy, bounce: asleep ? 0 : bounce,
        lift: asleep ? 0 : bounce * 15, squish: sq, still: false });
    }

    me.hit.addEventListener("click", poke);
    me.still = still;
    me.tick = tick;
    me.wake = wake;
    me.sleeping = function () { return asleep; };
    me.label = label;
    me.debug = { wake: function () { wake(false); }, poke: poke, act: function (name) { asleep = false; label(); act(name); nextMove = t + 6; } };
    return me;
  }

  // ── wiring ────────────────────────────────────────────────────────────
  function init() {
    var bloom = bloomie(), pup = biscuit(function () { bloom.cheer(); });
    critters = [bloom, pup];
    var wakeTimer = 0, scrollY = window.scrollY, scrollAt = performance.now();

    function redraw() { if (!TL.motion()) critters.forEach(function (m) { m.still(); }); }
    function layout() {
      critters.forEach(function (m) {
        m.place();
        if (!TL.motion()) m.still(); else m.tick(0, 16.7);
      });
      pup.label();
    }
    function wakeSoon(ms) {
      if (wakeTimer || !pup.sleeping()) return;
      wakeTimer = setTimeout(function () { wakeTimer = 0; pup.wake(false); }, ms);
    }
    // Wide screens: he wakes when the projects section comes up.
    function checkApps() {
      if (!FLOAT.matches) return;
      var apps = document.getElementById("apps");
      if (!apps) { wakeSoon(4000); return; }
      if (apps.getBoundingClientRect().top < window.innerHeight * 0.7) wakeSoon(700);
    }

    layout();
    critters.forEach(function (m) { TL.loop(m.host, m.tick); });
    // Narrow screens: he wakes a moment after his corner scrolls into view.
    var slot = document.getElementById("biscuit-slot");
    if (slot) TL.inView(slot, function (seen) { if (seen && !FLOAT.matches) wakeSoon(900); });
    checkApps();

    window.addEventListener("pointermove", function (e) {
      pointer.x = e.clientX; pointer.y = e.clientY; pointer.at = lastActive = performance.now();
    }, { passive: true });
    window.addEventListener("pointerdown", function (e) {
      pointer.x = e.clientX; pointer.y = e.clientY; pointer.at = lastActive = performance.now();
      critters.forEach(function (m) { if (!m.host.contains(e.target)) m.hush(); });
    }, { passive: true });
    window.addEventListener("keydown", function (e) {
      lastActive = performance.now();
      if (e.key === "Escape") critters.forEach(function (m) { m.hush(); });
    });
    window.addEventListener("scroll", function () {
      var now = performance.now(), dy = window.scrollY - scrollY, gap = Math.max(16, Math.min(now - scrollAt, 100));
      scrollY = window.scrollY; scrollAt = lastActive = now;
      if (TL.motion()) bloom.scrolled(dy / gap);
      checkApps();
    }, { passive: true });
    var resizeTimer = 0;
    window.addEventListener("resize", function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(function () { layout(); checkApps(); }, 120); });
    if (FLOAT.addEventListener) FLOAT.addEventListener("change", layout); else FLOAT.addListener(layout);
    TL.onMotion(function (on) { critters.forEach(function (m) { if (!on) m.still(); }); pup.label(); });
    new MutationObserver(redraw).observe(root, { attributes: true, attributeFilter: ["data-theme"] });

    window.TLMascots = { bloomie: bloom.debug, biscuit: pup.debug };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
;
// Page life for tejalogs.github.io: greeting, reveals, project cards, dock, theme, role, tech stack,
// GitHub numbers, clock, latest posts and the cover button. Replaces home.js (the banner shader is gone).
// Needs core.js (window.TL). Every effect is optional: without this file the page reads complete.
(function () {
  "use strict";

  const TL = window.TL;
  if (!TL) { console.warn("fx: core.js must load first"); return; }

  const root = document.documentElement;
  const $ = (selector, from) => (from || document).querySelector(selector);
  const $$ = (selector, from) => Array.from((from || document).querySelectorAll(selector));
  const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
  const canObserve = "IntersectionObserver" in window;
  const stillers = []; // each puts one effect in its finished state (motion switched off, printing)
  let cover = null;

  /* ── helpers ───────────────────────────────────────────────────────── */
  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }
  function hidden(node) { node.setAttribute("aria-hidden", "true"); return node; }
  function settleAll() { stillers.forEach((fn) => fn()); }
  function onScreen(node) { return node.getBoundingClientRect().top < window.innerHeight; }
  // Runs fn the first time the node is on screen.
  function once(node, fn, margin) {
    let done = false;
    TL.inView(node, (seen) => { if (seen && !done) { done = true; fn(); } }, margin);
  }
  // fn(true) while the node is on screen in a visible tab, fn(false) otherwise.
  function whileSeen(node, fn) {
    let seen = false;
    const tell = () => fn(seen && !document.hidden);
    TL.inView(node, (value) => { seen = value; tell(); });
    document.addEventListener("visibilitychange", tell);
  }
  function framed(fn) {
    let frame = 0;
    return () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; fn(); }); };
  }

  /* ── first-visit greeting ──────────────────────────────────────────── */
  const HELLOS = ["నమస్తే", "नमस्ते", "Hello"];
  function greeted() {
    try {
      if (sessionStorage.getItem("greeted")) return true;
      sessionStorage.setItem("greeted", "1");
      return false;
    } catch (e) { return false; } // storage blocked: greet, there is nowhere to remember it
  }
  function greet() {
    if (!TL.motion() || location.hash || document.hidden || greeted()) return;
    // On a slow link the page is already being read by now, so covering it would interrupt.
    const painted = window.performance && performance.getEntriesByType("paint")[0];
    if (painted && performance.now() - painted.startTime > 300) return;
    const screen = hidden(make("div", "intro"));
    let turn = 0, timer = 0, gone = false;
    const show = () => {
      while (screen.firstChild) screen.removeChild(screen.firstChild);
      screen.appendChild(make("span", "intro-word", HELLOS[turn]));
    };
    const leave = () => {
      if (gone) return;
      gone = true;
      clearInterval(timer);
      window.removeEventListener("keydown", leave);
      screen.classList.add("done");
      setTimeout(() => screen.remove(), 650);
    };
    show();
    document.body.appendChild(screen);
    timer = setInterval(() => { turn += 1; if (turn < HELLOS.length) show(); else leave(); }, 340);
    screen.addEventListener("click", leave);
    screen.addEventListener("pointercancel", leave);
    window.addEventListener("keydown", leave);
  }

  /* ── role typewriter ───────────────────────────────────────────────── */
  const ROLES = ["growth marketer", "content strategist", "founder"];
  function initRole() {
    const box = $("#role");
    if (!box) return;
    const typed = hidden(make("span", "fx-typed"));
    const text = make("span", "", ROLES[0]);
    typed.append(text, make("i", "fx-caret"));
    // Invisible copies of every role hold the widest width, so nothing after the box ever moves.
    const sizers = ROLES.map((role) => hidden(make("span", "fx-sizer", role)));
    box.textContent = "";
    box.classList.add("fx-role");
    box.append(...sizers, typed, make("span", "fx-sr", ROLES[0]));
    typewriter(box, text);
  }
  function typewriter(box, text) {
    let role = 0, length = ROLES[0].length, deleting = true, timer = 0, on = false;
    const rest = (value) => box.classList.toggle("fx-resting", value);
    const step = () => {
      timer = 0;
      if (!on || !TL.motion()) return;
      let wait = deleting ? 34 : 60 + Math.random() * 55;
      length += deleting ? -1 : 1;
      text.textContent = ROLES[role].slice(0, length);
      if (deleting && length === 0) { deleting = false; role = (role + 1) % ROLES.length; wait = 280; }
      else if (!deleting && length === ROLES[role].length) { deleting = true; wait = 2000; }
      rest(wait > 500);
      timer = setTimeout(step, wait);
    };
    const wake = () => { if (on && TL.motion() && !timer) timer = setTimeout(step, 1600); };
    const halt = () => { clearTimeout(timer); timer = 0; };
    const reset = () => {
      halt();
      role = 0; length = ROLES[0].length; deleting = true;
      text.textContent = ROLES[0];
      rest(true);
    };
    rest(true);
    whileSeen(box, (value) => { on = value; box.classList.toggle("fx-off", !value); if (value) wake(); else halt(); });
    TL.onMotion((motion) => { if (motion) wake(); else reset(); });
    stillers.push(reset);
  }

  /* ── projects: show all, list / grid ───────────────────────────────── */
  function initProjects() {
    const grid = $("#projects"), more = $("#show-all");
    if (!grid) return;
    if (more) {
      grid.classList.add("collapsed");
      more.hidden = false;
      more.addEventListener("click", (event) => showAll(grid, more, event.detail === 0));
    }
    const buttons = $$(".views button");
    buttons.forEach((button) => button.addEventListener("click", () => setView(grid, buttons, button.dataset.view)));
  }
  function showAll(grid, more, byKeyboard) {
    const extra = $$(".card", grid).slice(4); // the CSS collapses from the fifth card on
    grid.classList.remove("collapsed");
    more.remove();
    if (TL.motion()) extra.forEach((card, i) => enter(card, i * 90));
    const link = byKeyboard && extra[0] ? $("h3 a", extra[0]) : null;
    if (link) link.focus({ preventScroll: true }); // the button is gone; keep the keyboard user's place
  }
  function setView(grid, buttons, view) {
    if (grid.classList.contains(view)) return;
    grid.classList.toggle("list", view === "list");
    grid.classList.toggle("grid", view === "grid");
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
    // The cards settle into the new layout one after another.
    if (TL.motion()) $$(".card", grid).filter((c) => c.offsetParent).forEach((card, i) => { settle(card); enter(card, Math.min(i, 5) * 60); });
  }

  /* ── project cards: live flag, spotlight and tilt ──────────────────── */
  function initCards() {
    $$(".card").forEach((card) => {
      TL.inView(card, (seen) => card.classList.toggle("live", seen));
      bindPointer(card);
    });
  }
  function bindPointer(card) {
    let x = 0, y = 0, inside = false;
    const flat = () => { card.style.removeProperty("--rx"); card.style.removeProperty("--ry"); };
    const paint = framed(() => {
      if (!inside || !TL.motion()) return; // still: the CSS shows an even border instead
      const box = card.getBoundingClientRect();
      const px = x - box.left, py = y - box.top;
      const most = Math.min(5, 1700 / box.width); // wide list cards lean less than grid cards
      card.style.setProperty("--mx", px.toFixed(0) + "px");
      card.style.setProperty("--my", py.toFixed(0) + "px");
      card.style.setProperty("--rx", ((0.5 - py / box.height) * most).toFixed(2) + "deg");
      card.style.setProperty("--ry", ((px / box.width - 0.5) * most).toFixed(2) + "deg");
    });
    const move = (event) => {
      if (event.pointerType === "touch" || !mouse.matches) return;
      x = event.clientX; y = event.clientY; inside = true;
      card.classList.add("fx-hot");
      paint();
    };
    card.addEventListener("pointerenter", move);
    card.addEventListener("pointermove", move);
    card.addEventListener("pointerleave", () => { inside = false; card.classList.remove("fx-hot"); flat(); });
    stillers.push(flat);
  }

  /* ── tech stack: two rows drifting opposite ways ───────────────────── */
  const DOTS = {
    "Claude Code": "#d97757", "Kotlin": "#a97bff", "Jetpack Compose": "#4285f4", "Flutter": "#47c5fb",
    "CameraX": "#3ddc84", "GLSL shaders": "#e879f9", "Firebase": "#ffa000", "Gemini": "#8ab4f8",
    "Python": "#ffd43b", "FastAPI": "#0aa394", "Playwright": "#e2574c", "TypeScript": "#3178c6",
    "Next.js": "var(--ink)", "Apify": "#97d700", "OpenClaw": "#ff5a4e"
  };
  function chips(names) {
    const list = make("ul");
    names.forEach((name) => {
      const item = make("li"), dot = hidden(make("i"));
      dot.style.background = DOTS[name] || "var(--accent)";
      item.append(dot, name);
      list.appendChild(item);
    });
    return list;
  }
  function marqueeRow(names, reverse) {
    const row = make("div", reverse ? "marquee reverse" : "marquee");
    row.append(chips(names), hidden(chips(names)));
    return row;
  }
  function initStack() {
    const single = $("#stack .marquee");
    if (!single || !$("ul", single)) return;
    const names = $$("li", $("ul", single)).map((li) => li.textContent.trim());
    if (names.length < 4) return;
    const half = Math.ceil(names.length / 2);
    const rows = [marqueeRow(names.slice(0, half), false), marqueeRow(names.slice(half), true)];
    single.replaceWith(...rows);
    // Same speed in pixels per second for both rows, whatever their length.
    const pace = () => rows.forEach((row) => $$("ul", row).forEach((list) => {
      if (list.offsetWidth) list.style.animationDuration = (list.offsetWidth / 28).toFixed(1) + "s";
    }));
    pace();
    if (document.fonts) document.fonts.ready.then(pace);
    TL.onMotion((on) => { if (on) pace(); });
    rows.forEach((row) => whileSeen(row, (seen) => row.classList.toggle("off", !seen)));
  }

  /* ── GitHub: numbers count up, dots pop in as a wave ───────────────── */
  function initStats() {
    const list = $(".stats");
    // Anything already on screen (tall windows, crawlers) keeps its real numbers.
    if (!list || !TL.motion() || !canObserve || onScreen(list)) return;
    const figures = $$("dd", list).map((dd) => {
      const node = dd.firstChild, text = node.nodeValue;
      const digits = text.match(/^[\d,]+/);
      return digits ? { node, text, value: Number(digits[0].replace(/,/g, "")), tail: text.slice(digits[0].length) } : null;
    }).filter(Boolean);
    const finish = () => figures.forEach((f) => { f.node.nodeValue = f.text; });
    let counted = false;
    // Zero the figures only as the panel is about to scroll in, so they never sit at 0 unseen.
    once(list, () => { if (!counted) figures.forEach((f) => { f.node.nodeValue = "0" + f.tail; }); }, "0px 0px 240px 0px");
    once(list, () => { if (!counted) { counted = true; countUp(figures); } }, "0px 0px -24px 0px");
    stillers.push(() => { counted = true; finish(); });
  }
  function countUp(figures) {
    let start = 0;
    const tick = (now) => {
      start = start || now;
      const done = TL.motion() ? Math.min(1, (now - start) / 1400) : 1;
      const eased = 1 - Math.pow(1 - done, 3);
      figures.forEach((f) => { f.node.nodeValue = done === 1 ? f.text : Math.round(f.value * eased) + f.tail; });
      if (done < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  function initGraph() {
    const scroller = $(".graph-scroll"), graph = $(".graph");
    if (!scroller || !graph) return;
    scroller.scrollLeft = scroller.scrollWidth; // newest weeks first on narrow screens
    if (window.ResizeObserver) { // and again after a rotation, which clamps the scroll to the oldest week
      let width = scroller.clientWidth;
      new ResizeObserver(() => {
        if (scroller.clientWidth === width) return;
        width = scroller.clientWidth;
        scroller.scrollLeft = scroller.scrollWidth;
      }).observe(scroller);
    }
    if (!TL.motion() || !canObserve || onScreen(graph)) return;
    let waved = false;
    const clear = () => graph.classList.remove("fx-pre", "fx-wave");
    graph.classList.add("fx-pre");
    once(graph, () => { if (!waved) { waved = true; wave(scroller, graph); } }, "0px 0px -48px 0px");
    stillers.push(() => { waved = true; clear(); });
  }
  function wave(scroller, graph) {
    if (!TL.motion()) return;
    const first = Math.max(0, Math.floor(scroller.scrollLeft / 13) - 1); // 10px dot + 3px gap
    const dots = Array.from(graph.children);
    let last = 0;
    dots.forEach((dot, i) => {
      const delay = Math.max(0, Math.floor(i / 7) - first) * 20 + (i % 7) * 30;
      dot.style.animationDelay = delay + "ms";
      last = Math.max(last, delay);
    });
    graph.classList.add("fx-wave");
    graph.classList.remove("fx-pre");
    setTimeout(() => {
      graph.classList.remove("fx-wave");
      dots.forEach((dot) => { dot.style.animationDelay = ""; });
    }, last + 700);
  }

  /* ── latest posts: the blog publisher rewrites /blog/, not this page ─ */
  function postItem(post) {
    const item = make("li"), link = make("a");
    link.href = post.href;
    link.append(make("h3", "", post.title), make("p", "", post.desc));
    const time = make("time", "", post.date);
    if (/^\d{4}-\d\d-\d\d$/.test(post.date)) {
      time.dateTime = post.date;
      time.textContent = new Date(post.date + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
    }
    link.append(time, make("span", "more", "Read more"));
    item.appendChild(link);
    return item;
  }
  function renderPosts(html) {
    const list = $("#posts"), latest = $("#latest");
    const page = new DOMParser().parseFromString(html, "text/html");
    const found = $$("a[href] > .t", page).slice(0, 3).map((title) => {
      const a = title.parentElement, date = $(".d", a), desc = $(".x", a);
      return { href: a.getAttribute("href"), title: title.textContent, date: date ? date.textContent : "", desc: desc ? desc.textContent : "" };
    });
    if (!list || found.length < 3) return;
    while (list.firstChild) list.removeChild(list.firstChild);
    found.forEach((post) => list.appendChild(postItem(post)));
    if (latest) { latest.href = found[0].href; $("b", latest).textContent = found[0].title; }
  }
  function refreshPosts() {
    if (!window.fetch || location.protocol === "file:") return;
    fetch("/blog/").then((res) => (res.ok ? res.text() : "")).then(renderPosts)
      .catch((err) => console.warn("latest posts not refreshed", err));
  }

  /* ── India time ────────────────────────────────────────────────────── */
  function initClock() {
    const clock = $("#ist-clock");
    if (!clock) return;
    let timer = 0;
    const paint = () => {
      const total = Math.round(TL.hourIST() * 60) % 1440;
      const hour = Math.floor(total / 60), minute = String(total % 60).padStart(2, "0");
      clock.textContent = "Vijayawada " + (hour % 12 || 12) + ":" + minute + (hour < 12 ? " am" : " pm");
      clock.dataset.day = hour >= 6 && hour < 18 ? "day" : "night";
      clearTimeout(timer);
      timer = setTimeout(paint, 60050 - (Date.now() % 60000));
    };
    paint();
    document.addEventListener("visibilitychange", () => { if (!document.hidden) paint(); });
  }

  /* ── dock: tooltips, magnify, current section, motion switch ───────── */
  function tip(node, text) {
    node.dataset.tip = text;
    node.removeAttribute("title"); // one tooltip, not the browser's on top of ours
  }
  function initDock() {
    const dock = $(".dock");
    if (!dock) return;
    const items = $$("a, button", dock);
    items.forEach((item) => tip(item, item.getAttribute("title") || item.getAttribute("aria-label") || ""));
    initMagnify(dock, items);
    initSpy(dock);
    initMotionSwitch();
  }
  function initMagnify(dock, items) {
    let rest = null, pointer = 0;
    const shrink = () => { rest = null; dock.classList.remove("fx-mag"); items.forEach((n) => n.style.removeProperty("--s")); };
    // Centres of the icons at rest, measured from the dock's middle, which never moves.
    const measure = () => {
      const box = dock.getBoundingClientRect(), middle = box.left + box.width / 2;
      return items.map((n) => { const r = n.getBoundingClientRect(); return r.left + r.width / 2 - middle; });
    };
    const paint = framed(() => {
      if (!rest) return;
      const box = dock.getBoundingClientRect(), offset = pointer - (box.left + box.width / 2);
      items.forEach((item, i) => {
        const near = Math.max(0, 1 - Math.abs(offset - rest[i]) / 130);
        item.style.setProperty("--s", (1 + 0.45 * near * near * (3 - 2 * near)).toFixed(3));
      });
    });
    dock.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse" || !mouse.matches || !TL.motion()) return;
      if (!rest) { rest = measure(); dock.classList.add("fx-mag"); }
      pointer = event.clientX;
      paint();
    });
    dock.addEventListener("pointerleave", shrink);
    stillers.push(shrink);
  }
  function initSpy(dock) {
    const spots = $$('a[href^="#"]', dock)
      .map((link) => ({ link, target: document.getElementById(link.getAttribute("href").slice(1)) }))
      .filter((spot) => spot.target);
    if (!spots.length) return;
    let current = null;
    const update = framed(() => {
      const line = window.innerHeight * 0.55;
      const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= root.scrollHeight - 4;
      const tops = spots.map((spot) => ({ spot, top: spot.target.getBoundingClientRect().top }));
      const passed = tops.filter((t) => t.top <= line).sort((a, b) => b.top - a.top);
      const next = atEnd ? spots[spots.length - 1] : passed.length ? passed[0].spot : spots[0];
      if (next === current) return;
      if (current) current.link.removeAttribute("aria-current");
      next.link.setAttribute("aria-current", "true");
      current = next;
    });
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();
  }
  function initMotionSwitch() {
    const button = $("#motion");
    if (!button) return;
    const paint = () => {
      button.setAttribute("aria-pressed", String(TL.motion()));
      tip(button, TL.motion() ? "Animations on" : "Animations off");
    };
    button.hidden = false;
    button.addEventListener("click", () => TL.setMotion(!TL.motion()));
    TL.onMotion(paint);
    paint();
  }

  /* ── theme: the new one spreads from the button ────────────────────── */
  const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/>';
  const MOON = '<path d="M20 14.5A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z"/>';
  function paintTheme(button) {
    const light = root.dataset.theme === "light";
    const icon = $("svg", button), meta = $('meta[name="theme-color"]');
    if (icon) icon.innerHTML = light ? MOON : SUN;
    if (meta) meta.setAttribute("content", light ? "#f6f3ea" : "#0a0a0a");
    button.setAttribute("aria-label", light ? "Switch to the dark theme" : "Switch to the light theme");
    tip(button, light ? "Dark theme" : "Light theme");
  }
  // Flips whatever is current at the moment it runs, so two quick clicks always cancel out.
  function flipTheme(button) {
    const next = root.dataset.theme === "light" ? "dark" : "light";
    root.dataset.theme = next;
    TL.write("theme", next);
    paintTheme(button);
    if (cover) cover.redraw();
  }
  let reveal = null, circle = null; // the view transition now running and its circle animation
  function switchTheme(button) {
    // Never stack a second view transition on a running circle: Chrome can freeze. Finish it and flip at once.
    if (reveal) { reveal.skipTransition(); flipTheme(button); return; }
    if (!TL.motion() || !document.startViewTransition) { flipTheme(button); return; }
    const box = button.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const reach = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    root.classList.add("fx-theming");
    const transition = document.startViewTransition(() => flipTheme(button));
    const done = () => {
      // A circle animation left over from this transition freezes Chrome on the next one.
      if (circle) circle.cancel();
      circle = null;
      reveal = null;
      root.classList.remove("fx-theming");
    };
    reveal = transition;
    transition.ready.then(() => {
      circle = root.animate({ clipPath: ["circle(0px at " + x + "px " + y + "px)", "circle(" + reach + "px at " + x + "px " + y + "px)"] },
        { duration: 600, easing: "cubic-bezier(.55,0,.25,1)", pseudoElement: "::view-transition-new(root)" });
    }).catch((err) => { if (err.name !== "AbortError") console.warn("theme reveal failed", err); });
    transition.finished.then(done, done);
    // The class switches CSS transitions off, so a stalled circle must not keep it.
    setTimeout(() => { if (reveal === transition) transition.skipTransition(); }, 2500);
  }
  function initTheme() {
    const button = $("#theme");
    if (!button) return;
    paintTheme(button);
    button.addEventListener("click", () => switchTheme(button));
  }

  /* ── headings and timelines draw their accent line ─────────────────── */
  function initLines() {
    $$("main h2").forEach((h) => h.classList.add("fx-h"));
    if (!TL.motion() || !canObserve) return;
    $$("main h2, main .timeline").forEach((node) => {
      node.classList.add("fx-undrawn");
      once(node, () => node.classList.remove("fx-undrawn"), "0px 0px -32px 0px");
    });
    stillers.push(() => $$(".fx-undrawn").forEach((node) => node.classList.remove("fx-undrawn")));
  }

  /* ── reveal on scroll ──────────────────────────────────────────────── */
  const REVEAL = [
    "main > .buttons", "main > .social", "main > .latest", "main > section:not(.about) > h2", "main > section > .head",
    ".about > p", ".about > .proof", "#stack .marquee", "#projects > .card", "#show-all", ".tiles > .tile", ".rail > li", ".before",
    "#github > .panel", "#posts > li", "#writing > .btn", "#writing > .favs", ".dict", ".rows > a",
    "main > .quote", ".contact > *", "main > .bar", "main > .thanks", "main > .namaste"
  ].join(",");
  function settle(node) {
    node.classList.remove("rv", "rv-in");
    node.style.removeProperty("--rd");
  }
  function enter(node, delay) {
    if (!node.classList.contains("rv")) { node.classList.add("rv"); void node.offsetWidth; }
    node.style.setProperty("--rd", delay + "ms");
    node.classList.add("rv-in");
    setTimeout(() => settle(node), delay + 900);
  }
  // Only what is still below the fold is ever hidden, and only while motion is on.
  function initReveal() {
    if (!TL.motion() || !canObserve) return;
    const waiting = $$(REVEAL).filter((node) => !onScreen(node));
    // The huge top margin counts anything already scrolled past as seen, so a jump never leaves gaps.
    const watcher = new IntersectionObserver((entries) => {
      let order = 0;
      entries.filter((e) => e.isIntersecting).forEach((entry) => {
        watcher.unobserve(entry.target);
        if (entry.boundingClientRect.bottom <= 0) { settle(entry.target); return; } // jumped past: just show it
        enter(entry.target, Math.min(order, 5) * 60);
        order += 1;
      });
    }, { rootMargin: "100000px 0px -32px 0px" });
    waiting.forEach((node) => { node.classList.add("rv"); watcher.observe(node); });
    document.addEventListener("focusin", (event) => {
      const node = event.target.closest ? event.target.closest(".rv") : null;
      if (node) { watcher.unobserve(node); settle(node); }
    });
    stillers.push(() => { watcher.disconnect(); $$(".rv").forEach(settle); });
  }

  /* ── soft light that follows the mouse ─────────────────────────────── */
  function initGlow() {
    const glow = hidden(make("div", "fx-glow"));
    let tx = 0, ty = 0, x = 0, y = 0, frame = 0, lit = false;
    const step = () => {
      x += (tx - x) * 0.14;
      y += (ty - y) * 0.14;
      glow.style.transform = "translate3d(" + x.toFixed(1) + "px," + y.toFixed(1) + "px,0)";
      frame = Math.abs(tx - x) + Math.abs(ty - y) > 0.6 ? requestAnimationFrame(step) : 0;
    };
    const dim = () => { lit = false; glow.classList.remove("on"); cancelAnimationFrame(frame); frame = 0; };
    document.body.appendChild(glow);
    window.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse" || !mouse.matches || !TL.motion()) return;
      tx = event.clientX; ty = event.clientY;
      if (!lit) { lit = true; x = tx; y = ty; glow.classList.add("on"); }
      if (!frame) frame = requestAnimationFrame(step);
    }, { passive: true });
    root.addEventListener("pointerleave", dim);
    stillers.push(dim);
  }

  /* ── small signs of life ───────────────────────────────────────────── */
  function initExtras() {
    // Looping dots rest while they are off screen.
    $$(".id-row, main > .bar").forEach((node) => whileSeen(node, (seen) => node.classList.toggle("fx-off", !seen)));
    $$(".art").forEach((art) => whileSeen(art, (seen) => art.classList.toggle("fx-off", !seen)));
    const namaste = $(".namaste");
    if (!namaste) return;
    const sweep = () => { if (TL.motion()) namaste.classList.add("fx-sweep"); };
    namaste.addEventListener("animationend", () => namaste.classList.remove("fx-sweep"));
    namaste.addEventListener("pointerenter", sweep);
    once(namaste, sweep, "0px 0px -80px 0px");
    stillers.push(() => namaste.classList.remove("fx-sweep"));
  }

  /* ── cover: mount, and cycle from the button ───────────────────────── */
  function initCover() {
    const banner = $(".banner");
    if (!banner) return;
    cover = TL.mountCover(banner);
    const button = $("#cover-next");
    if (!cover || !button) return;
    const label = make("span", "cover-label");
    label.setAttribute("role", "status");
    banner.appendChild(label);
    let timer = 0, turns = 0;
    const fade = () => { timer = setTimeout(() => label.classList.remove("on"), 2600); };
    button.hidden = false;
    button.addEventListener("click", () => {
      const next = cover.next();
      if (!next) return;
      turns += 1;
      button.style.setProperty("--turn", turns * 180 + "deg");
      label.textContent = next.label;
      label.classList.add("on");
      clearTimeout(timer);
      // A heavy cover can hold the first frame back; count the label's time from when it is painted.
      const turn = turns;
      requestAnimationFrame(() => requestAnimationFrame(() => { if (turn === turns) fade(); }));
    });
  }

  /* ── start ─────────────────────────────────────────────────────────── */
  function run(name, fn) {
    try { fn(); } catch (err) { console.warn("fx: " + name + " failed", err); }
  }
  // Order matters: whatever changes layout runs before the reveal measures it.
  [["greeting", greet], ["projects", initProjects], ["stack", initStack], ["role", initRole], ["clock", initClock],
   ["graph", initGraph], ["stats", initStats], ["cards", initCards], ["dock", initDock], ["theme", initTheme],
   ["lines", initLines], ["reveal", initReveal], ["glow", initGlow], ["extras", initExtras], ["posts", refreshPosts]
  ].forEach((part) => run(part[0], part[1]));
  // Covers register from their own scripts, so wait until every script on the page has run.
  const mount = () => run("cover", initCover);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();

  TL.onMotion((on) => { if (!on) settleAll(); });
  window.addEventListener("beforeprint", settleAll);
})();
;
// Small touches that sit on top of fx.js: copy the email, draw the quote underline, tuck the dock away.
(function () {
  var copy = document.getElementById("copy-mail"), said = document.getElementById("copied");
  if (copy && said) {
    copy.hidden = false;
    copy.addEventListener("click", function () {
      var mail = copy.dataset.mail;
      var done = function () { said.textContent = "Copied. Talk soon!"; };
      var failed = function () { said.textContent = "Could not copy. The address is " + mail; };
      if (!navigator.clipboard) { failed(); return; }
      navigator.clipboard.writeText(mail).then(done, failed);
    });
  }

  // Visitors whose system asks for less motion get a still page, plus one obvious way to start it.
  var play = document.getElementById("play-motion");
  if (play && window.TL) {
    play.hidden = false;
    play.addEventListener("click", function () { TL.setMotion(true); });
  }

  var quote = document.querySelector(".quote");
  if (quote && window.TL && TL.motion() && "IntersectionObserver" in window && quote.getBoundingClientRect().top > window.innerHeight) {
    quote.classList.add("pre");
    var seen = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) { quote.classList.add("drawn"); seen.disconnect(); }
    }, { threshold: 0.6 });
    seen.observe(quote);
  }

  // The dock steps aside when it would cover the two main buttons, and on small screens while reading down.
  var dock = document.querySelector(".dock"), cta = document.querySelector("main > .buttons");
  var small = window.matchMedia("(max-width: 640px), (max-height: 500px)"), last = window.scrollY;
  if (dock) {
    var tuck = function () {
      var y = window.scrollY;
      var atEnd = y + window.innerHeight >= document.documentElement.scrollHeight - 80;
      var top = window.innerHeight - dock.offsetHeight - 14, half = dock.offsetWidth / 2, mid = document.documentElement.clientWidth / 2;
      var clash = !!cta && Array.prototype.some.call(cta.children, function (b) {
        var r = b.getBoundingClientRect();
        return r.top < window.innerHeight && r.bottom > top && r.right > mid - half && r.left < mid + half;
      });
      if (clash) dock.classList.add("away");
      else if (!small.matches || y < 500 || atEnd || y < last - 6) dock.classList.remove("away");
      else if (y > last + 6) dock.classList.add("away");
      if (Math.abs(y - last) > 6) last = y;
    };
    window.addEventListener("scroll", tuck, { passive: true });
    window.addEventListener("resize", tuck);
    window.addEventListener("load", tuck);
    if (document.fonts) document.fonts.ready.then(tuck);
    tuck();
  }
})();
