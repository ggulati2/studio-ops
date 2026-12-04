/* Addons · Name designs: type the couple's names (and, if wanted, the date and place) and six
   designs redraw live. Each design is put together from parts (layout, fonts from the studio's
   font library, frame, ornament, spacing), so there are thousands of looks; "Another look" and
   "More options" prefer ones this browser hasn't shown yet. Everything happens in the browser:
   no AI, no upload. Downloads: a see-through PNG (4K wide, trimmed) and an SVG with its fonts.
   No inline JS (CSP): the page only carries data- attributes. */
(function () {
  "use strict";
  var doc = document, root = doc.querySelector("[data-namedesign]");
  if (!root) return;
  var LIB = JSON.parse(root.getAttribute("data-fonts") || "[]");
  var VB = {x: 0, y: -60, w: 1200, h: 720};             // room above and below for tall swashes
  var KEY = "studio.namedesign", SEEN = "studio.namedesign.seen";
  var STYLE_KEYS = ["monogram", "script", "classic", "modern", "seal", "editorial"];
  var state = {a: "", b: "", join: "&", show_date: false, date: "", fmt: "dots", show_place: false, place: "",
               color: "gold", bg: "dark", n: {}};
  try { var saved = JSON.parse(localStorage.getItem(KEY) || "null"); if (saved) { Object.assign(state, saved); state.n = saved.n || {}; } } catch (e) { /* private window */ }
  var seen = {};
  try { seen = JSON.parse(localStorage.getItem(SEEN) || "{}") || {}; } catch (e) { seen = {}; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); localStorage.setItem(SEEN, JSON.stringify(seen)); } catch (e) { /* fine */ } }

  /* ---------------- the font library (loaded only when a design uses a font) ---------------- */
  var BY = {}, POOL = {script: [], serif: [], sans: [], display: []}, faces = {}, loading = {};
  LIB.forEach(function (f) {
    BY[f.family] = f;
    (POOL[f.kind] || POOL.script).push(f);
    try { faces[f.family] = new FontFace(f.family, "url(" + f.url + ")", {weight: f.w[0] + " " + f.w[1]}); doc.fonts.add(faces[f.family]); } catch (e) { /* bad file */ }
  });
  function pool(kinds) { var out = []; kinds.forEach(function (k) { out = out.concat(POOL[k] || []); }); return out.length ? out : LIB; }
  function want(f) {
    if (!f || !faces[f.family]) return Promise.resolve();
    return loading[f.family] || (loading[f.family] = faces[f.family].load().catch(function () { /* fall back */ }));
  }
  function wt(f, w) { return f.w[0] !== f.w[1] ? Math.max(f.w[0], Math.min(f.w[1], w)) : null; }      // only real weights
  var SERIF_FALLBACK = BY["Cormorant Garamond"] || pool(["serif"])[0], SANS_FALLBACK = BY["Montserrat"] || pool(["sans"])[0];

  /* ---------------- measuring and drawing text ---------------- */
  var mctx = doc.createElement("canvas").getContext("2d");
  function textW(text, f, size, weight, spacing) {
    mctx.font = (weight || 400) + " " + size + "px \"" + f.family + "\"";
    return mctx.measureText(text).width + (spacing || 0) * Math.max(0, text.length - 1);
  }
  function fit(text, f, room, max, weight, spacingEm) {
    var w = textW(text, f, max, weight, (spacingEm || 0) * max);
    return w > room ? max * room / w : max;
  }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function T(x, y, text, f, size, o) {
    o = o || {};
    var sp = o.spacing ? o.spacing * size : 0, anchor = o.anchor || "middle", dx = anchor === "middle" ? sp / 2 : anchor === "end" ? sp : 0;
    var weight = o.weight ? wt(f, o.weight) : null;
    return '<text x="' + (x + dx).toFixed(1) + '" y="' + y.toFixed(1) + '" text-anchor="' + anchor + '" font-family="' + esc(f.family) + '" font-size="' +
      size.toFixed(1) + '"' + (weight ? ' font-weight="' + weight + '"' : "") + (sp ? ' letter-spacing="' + sp.toFixed(1) + '"' : "") +
      ' fill="FILL"' + (o.opacity ? ' opacity="' + o.opacity + '"' : "") + ">" + esc(text) + "</text>";
  }
  function line(d, w, o) { return '<path d="' + d + '" fill="none" stroke="FILL" stroke-width="' + w + '" stroke-linecap="round" stroke-linejoin="round"' + (o ? ' opacity="' + o + '"' : "") + "/>"; }
  function dot(x, y, r) { return '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + r + '" fill="FILL"/>'; }
  function diamond(x, y, s) { return '<path d="M' + x + " " + (y - s) + " L" + (x + s) + " " + y + " L" + x + " " + (y + s) + " L" + (x - s) + " " + y + 'Z" fill="FILL"/>'; }
  function leaf(x, y, ang, len) {
    var dx = Math.cos(ang) * len, dy = Math.sin(ang) * len;
    return '<ellipse cx="' + (x + dx / 2).toFixed(1) + '" cy="' + (y + dy / 2).toFixed(1) + '" rx="' + (len / 2).toFixed(1) + '" ry="' + (len / 5).toFixed(1) +
      '" transform="rotate(' + (ang * 180 / Math.PI).toFixed(1) + " " + (x + dx / 2).toFixed(1) + " " + (y + dy / 2).toFixed(1) + ')" fill="FILL" opacity=".85"/>';
  }

  /* ---------------- words ---------------- */
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function ordinal(n) { var s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  function dateText(iso, fmt) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
    if (!m) return "";
    var y = +m[1], mo = +m[2], d = +m[3], p2 = function (n) { return String(n).padStart(2, "0"); };
    if (fmt === "long") return ordinal(d) + " " + MONTHS[mo - 1] + " " + y;
    if (fmt === "month") return MONTHS[mo - 1] + " " + d + ", " + y;
    if (fmt === "short") return p2(d) + "." + p2(mo) + "." + String(y).slice(2);
    return p2(d) + " · " + p2(mo) + " · " + y;
  }
  function words() {
    var a = state.a.trim(), b = state.b.trim(), sample = !a && !b;
    if (sample) { a = "Ananya"; b = "Rohit"; }
    var date = state.show_date ? dateText(state.date, state.fmt) : "", place = state.show_place ? state.place.trim() : "";
    if (sample && !date && !place) { date = state.show_date ? "12 · 12 · 2026" : ""; place = state.show_place ? "Udaipur" : ""; }
    var join = {and: "and", weds: "weds", "♥": "♥"}[state.join] || "&";
    return {a: a, b: b, both: !!(a && b), join: join, date: date, place: place, sub: [date, place].filter(Boolean).join("   ·   "), sample: sample};
  }
  function joinGlyph(w) { return w.join === "♥" ? "♥" : w.join; }

  /* ---------------- colours ---------------- */
  var GOLDS = [["#9c6d27", "#e9cd8e", "#b98b3e", "#f4e0ad", "#a1712b"], ["#8a6a3b", "#d9c39b", "#a8875a", "#efe1c2", "#8f6c3e"],
               ["#b07b2c", "#f7e3a3", "#c9963f", "#fff0c4", "#b37c2a"]];
  function paint(id, look) {
    if (state.color === "gold") {
      var g = GOLDS[(look.n || 0) % GOLDS.length];
      return {fill: "url(#" + id + ")", defs: '<linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="200" y1="80" x2="1000" y2="520">' +
        g.map(function (c, i) { return '<stop offset="' + (i / 4) + '" stop-color="' + c + '"/>'; }).join("") + "</linearGradient>"};
    }
    return {fill: {white: "#ffffff", black: "#141414", blush: "#e8b4b0", ivory: "#f3ead8"}[state.color] || "#ffffff", defs: ""};
  }

  /* ---------------- parts ---------------- */
  var FRAMES = ["ring", "double", "dotted", "diamond", "arch", "laurel", "hexagon", "oval", "square", "corners", "crest", "none"];
  function frame(kind, cx, cy, r) {
    var o = [], i;
    if (kind === "ring") o.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="FILL" stroke-width="3"/>');
    if (kind === "double") o.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + (r + 8) + '" fill="none" stroke="FILL" stroke-width="2.5"/><circle cx="' + cx + '" cy="' + cy + '" r="' + (r - 6) + '" fill="none" stroke="FILL" stroke-width="1"/>');
    if (kind === "dotted") { for (i = 0; i < 72; i++) { var a = i / 72 * Math.PI * 2; o.push(dot(cx + Math.cos(a) * r, cy + Math.sin(a) * r, i % 6 ? 2 : 3.6)); } }
    if (kind === "diamond") o.push(line("M" + cx + " " + (cy - r - 22) + " L" + (cx + r + 22) + " " + cy + " L" + cx + " " + (cy + r + 22) + " L" + (cx - r - 22) + " " + cy + " Z", 2.5) +
                                   line("M" + cx + " " + (cy - r - 8) + " L" + (cx + r + 8) + " " + cy + " L" + cx + " " + (cy + r + 8) + " L" + (cx - r - 8) + " " + cy + " Z", 1, ".7"));
    if (kind === "arch") o.push(line("M" + (cx - r) + " " + (cy + r) + " L" + (cx - r) + " " + (cy - 20) + " A" + r + " " + r + " 0 0 1 " + (cx + r) + " " + (cy - 20) + " L" + (cx + r) + " " + (cy + r), 2.5) +
                                line("M" + (cx - r - 25) + " " + (cy + r) + " L" + (cx + r + 25) + " " + (cy + r), 1.5));
    if (kind === "laurel") {
      for (var side = -1; side <= 1; side += 2) {
        o.push(line("M" + cx + " " + (cy + r + 5) + " C" + (cx + side * 150) + " " + (cy + r - 20) + " " + (cx + side * 175) + " " + (cy - 60) + " " + (cx + side * 95) + " " + (cy - r + 5), 2));
        for (i = 0; i < 7; i++) {
          var t = 0.12 + i * 0.12, lx = cx + side * (40 + 120 * Math.sin(Math.PI * t)), ly = cy + r - 10 - t * (2 * r - 10);
          o.push(leaf(lx, ly, (-90 + side * (100 - i * 26)) * Math.PI / 180, 26));
        }
      }
    }
    if (kind === "hexagon") { var pts = []; for (i = 0; i < 6; i++) { var ah = Math.PI / 6 + i * Math.PI / 3; pts.push((cx + Math.cos(ah) * (r + 10)).toFixed(1) + " " + (cy + Math.sin(ah) * (r + 10)).toFixed(1)); } o.push(line("M" + pts.join(" L") + " Z", 2.5)); }
    if (kind === "oval") o.push('<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + (r * 1.3) + '" ry="' + r + '" fill="none" stroke="FILL" stroke-width="2.5"/><ellipse cx="' + cx + '" cy="' + cy + '" rx="' + (r * 1.3 - 9) + '" ry="' + (r - 9) + '" fill="none" stroke="FILL" stroke-width="1" opacity=".7"/>');
    if (kind === "square") o.push('<rect x="' + (cx - r) + '" y="' + (cy - r) + '" width="' + (2 * r) + '" height="' + (2 * r) + '" fill="none" stroke="FILL" stroke-width="2.5"/><rect x="' + (cx - r + 9) + '" y="' + (cy - r + 9) + '" width="' + (2 * r - 18) + '" height="' + (2 * r - 18) + '" fill="none" stroke="FILL" stroke-width="1" opacity=".7"/>');
    if (kind === "corners") { var c = 46, s = r + 10; [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (q) { o.push(line("M" + (cx + q[0] * s) + " " + (cy + q[1] * (s - c)) + " L" + (cx + q[0] * s) + " " + (cy + q[1] * s) + " L" + (cx + q[0] * (s - c)) + " " + (cy + q[1] * s), 2.5)); o.push(dot(cx + q[0] * (s - 12), cy + q[1] * (s - 12), 3)); }); }
    if (kind === "crest") o.push(line("M" + (cx - r) + " " + (cy - r + 10) + " L" + (cx + r) + " " + (cy - r + 10) + " L" + (cx + r) + " " + (cy + 10) + " C" + (cx + r) + " " + (cy + r * 0.75) + " " + (cx + 30) + " " + (cy + r) + " " + cx + " " + (cy + r + 25) +
                                 " C" + (cx - 30) + " " + (cy + r) + " " + (cx - r) + " " + (cy + r * 0.75) + " " + (cx - r) + " " + (cy + 10) + " Z", 2.5));
    return o.join("");
  }
  var RULES = ["diamonds", "dots", "double", "thin", "leaves", "wave", "triple", "none"];
  function rule(kind, cx, y, half, gap) {     // a divider with a gap in the middle (for "&")
    var o = [], a = cx - half, b = cx + half, g1 = cx - gap, g2 = cx + gap;
    if (kind === "none") return "";
    if (kind === "double") { [-4, 4].forEach(function (d) { o.push(line("M" + a + " " + (y + d) + " L" + g1 + " " + (y + d), 1.1) + line("M" + g2 + " " + (y + d) + " L" + b + " " + (y + d), 1.1)); }); return o.join(""); }
    if (kind === "wave") { var wv = function (x0, x1) { var d = "M" + x0 + " " + y; for (var x = x0; x < x1; x += 20) d += " q5 -6 10 0 t10 0"; return line(d, 1.2); }; return wv(a, g1 - 4) + wv(g2 + 4, b); }
    o.push(line("M" + a + " " + y + " L" + g1 + " " + y, kind === "thin" ? 1 : 1.4) + line("M" + g2 + " " + y + " L" + b + " " + y, kind === "thin" ? 1 : 1.4));
    if (kind === "diamonds") o.push(diamond(a - 12, y, 7) + diamond(b + 12, y, 7));
    if (kind === "dots") o.push(dot(g1 + 14, y, 3) + dot(g2 - 14, y, 3) + dot(a - 10, y, 2.2) + dot(b + 10, y, 2.2));
    if (kind === "triple") o.push(diamond(a - 10, y, 5) + diamond(a - 24, y, 4) + diamond(b + 10, y, 5) + diamond(b + 24, y, 4));
    if (kind === "leaves") { o.push(leaf(a, y, Math.PI * 0.85, 22) + leaf(a, y, Math.PI * 1.15, 22) + leaf(b, y, Math.PI * 0.15, 22) + leaf(b, y, -Math.PI * 0.15, 22)); }
    return o.join("");
  }
  var FLOURISH = ["swash", "double", "curl", "dots", "none"];
  function flourish(kind, cx, y, half) {
    if (kind === "none") return "";
    if (kind === "dots") return dot(cx - 30, y + 30, 3) + dot(cx, y + 30, 4) + dot(cx + 30, y + 30, 3);
    if (kind === "curl") return line("M" + (cx - half) + " " + (y + 40) + " C" + (cx - half / 2) + " " + (y + 70) + " " + (cx + half / 2) + " " + (y + 10) + " " + (cx + half - 40) + " " + (y + 40) +
                                     " c20 16 40 0 30 -14 c-8 -10 -22 -4 -18 6", 2.2, ".9");
    var s = line("M" + (cx - half) + " " + (y + 48) + " C" + (cx - half / 2) + " " + (y + 20) + " " + (cx + half / 3) + " " + (y + 78) + " " + (cx + half) + " " + (y + 40), 2.2, ".9") + dot(cx + half, y + 40, 4);
    if (kind === "double") s += line("M" + (cx - half + 60) + " " + (y + 62) + " C" + (cx - half / 3) + " " + (y + 40) + " " + (cx + half / 4) + " " + (y + 86) + " " + (cx + half - 70) + " " + (y + 56), 1.2, ".7");
    return s;
  }
  function subLine(w, f, y, o) {
    if (!w.sub) return "";
    var up = w.sub.toUpperCase(), sp = (o && o.spacing) || 0.32, max = (o && o.max) || 28;
    return T(600, y, up, f, fit(up, f, 760, max, 500, sp), {weight: 500, spacing: sp, opacity: ".9"});
  }
  function subFont(main, n) {
    if (main && (main.kind === "serif" || main.kind === "sans")) return main;
    return n % 2 ? SANS_FALLBACK : SERIF_FALLBACK;
  }

  /* ---------------- the styles: each a list of parts; a look picks one of each ---------------- */
  var STYLES = {
    monogram: {
      parts: function () { return [["side", "stacked", "overlap"], FRAMES, pool(["serif", "display"]), pool(["script"])]; },
      name: function (p) { return p[2].family + " · " + p[1] + (p[0] !== "side" ? " · " + p[0] : ""); },
      draw: function (w, p, n) {
        var lay = p[0], fr = p[1], F = p[2], amp = p[3], cy = w.sub ? 205 : 225, r = 132, o = [frame(fr, 600, cy, r)];
        var ia = (w.a[0] || "").toUpperCase(), ib = (w.b[0] || "").toUpperCase(), size = 150;
        if (!w.both) o.push(T(600, cy + size * 0.38, ia || ib, F, size * 1.1, {weight: 500}));
        else if (lay === "stacked") {
          var s2 = 104;
          o.push(T(600, cy - 12, ia, F, s2, {weight: 500}));
          o.push(T(600, cy + 18, joinGlyph(w) === "♥" ? "♥" : "&", w.join === "♥" ? SERIF_FALLBACK : amp, 40, {opacity: ".95"}));
          o.push(T(600, cy + 18 + s2 * 0.78, ib, F, s2, {weight: 500}));
        } else if (lay === "overlap") {
          o.push(T(600 - 28, cy + size * 0.33, ia, F, size * 1.05, {weight: 500}));
          o.push(T(600 + 42, cy + size * 0.5, ib, amp, size * 0.95, {opacity: ".9"}));
        } else {
          var ampW = 34, span = textW(ia, F, size) + textW(ib, F, size) + ampW * 2, s1 = span > 2 * r - 40 ? size * (2 * r - 40) / span : size;
          o.push(T(600 - ampW * s1 / size, cy + s1 * 0.35, ia, F, s1, {weight: 500, anchor: "end"}));
          o.push(T(600 + ampW * s1 / size, cy + s1 * 0.35, ib, F, s1, {weight: 500, anchor: "start"}));
          o.push(T(600, cy + s1 * 0.2, joinGlyph(w) === "♥" ? "♥" : "&", w.join === "♥" ? SERIF_FALLBACK : amp, s1 * 0.42, {opacity: ".95"}));
        }
        var full = (w.both ? w.a + "  " + joinGlyph(w) + "  " + w.b : w.a || w.b).toUpperCase(), sf = subFont(F, n);
        var ny = cy + r + (fr === "diamond" || fr === "crest" ? 80 : fr === "none" ? 30 : 64);
        o.push(T(600, ny, full, sf, fit(full, sf, 760, 34, 500, 0.28), {weight: 500, spacing: 0.28}));
        o.push(subLine(w, sf, ny + 46, {max: 24}));
        return o.join("");
      }
    },
    script: {
      parts: function () { return [["line", "stacked", "steps"], pool(["script"]), FLOURISH, pool(["serif", "sans"])]; },
      name: function (p) { return p[1].family + " · " + {line: "one line", stacked: "stacked", steps: "steps"}[p[0]]; },
      draw: function (w, p) {
        var lay = p[0], F = p[1], fl = p[2], SF = p[3], o = [];
        if (lay === "line" || !w.both) {
          var txt = w.both ? w.a + " " + w.join + " " + w.b : (w.a || w.b), s = fit(txt, F, 1040, 190), y = w.sub ? 280 : 310;
          o.push(T(600, y, txt, F, s));
          o.push(flourish(fl, 600, y, Math.min(470, textW(txt, F, s) / 2 + 20)));
          o.push(subLine(w, SF, y + 128, {max: 30}));
        } else if (lay === "stacked") {
          var s2 = Math.min(fit(w.a, F, 900, 150), fit(w.b, F, 900, 150)), top = w.sub ? 165 : 190;
          o.push(T(600, top, w.a, F, s2));
          o.push(T(600, top + 100, w.join, w.join === "♥" ? SERIF_FALLBACK : F, s2 * 0.55, {opacity: ".9"}));
          o.push(T(600, top + 220, w.b, F, s2));
          o.push(subLine(w, SF, top + 330, {max: 28}));
        } else {
          var s3 = Math.min(fit(w.a, F, 640, 150), fit(w.b, F, 640, 150)), t3 = w.sub ? 175 : 200;
          o.push(T(600 - 120, t3, w.a, F, s3));
          o.push(T(600, t3 + 75, w.join, w.join === "♥" ? SERIF_FALLBACK : F, s3 * 0.5, {opacity: ".9"}));
          o.push(T(600 + 120, t3 + 180, w.b, F, s3));
          o.push(subLine(w, SF, t3 + 290, {max: 26}));
        }
        return o.join("");
      }
    },
    classic: {
      parts: function () { return [["stacked", "line", "framed"], pool(["serif", "display"]), RULES, pool(["script"]), [0.08, 0.16, 0.26]]; },
      name: function (p) { return p[1].family + " · " + p[2] + " rule" + (p[0] !== "stacked" ? " · " + p[0] : ""); },
      draw: function (w, p) {
        var lay = p[0], F = p[1], rk = p[2], amp = p[3], sp = p[4], A = w.a.toUpperCase(), B = w.b.toUpperCase(), o = [], ops = {weight: 500, spacing: sp};
        if (!w.both || lay === "line") {
          var txt = w.both ? A + "  " + joinGlyph(w).toUpperCase() + "  " + B : A || B, s = fit(txt, F, 1000, 96, 500, sp), y = w.sub ? 270 : 300;
          o.push(rule(rk === "none" ? "thin" : rk, 600, y - s - 10, 260, 0));
          o.push(T(600, y, txt, F, s, ops));
          o.push(rule(rk === "none" ? "thin" : rk, 600, y + 34, 260, 0));
          o.push(subLine(w, subFont(F, 0), y + 100));
          return o.join("");
        }
        var size = Math.min(fit(A, F, 900, 96, 500, sp), fit(B, F, 900, 96, 500, sp)), top = w.sub ? 160 : 190, my = top + 78;
        if (lay === "framed") o.push('<rect x="170" y="' + (top - size - 30) + '" width="860" height="' + (size * 1.6 + 200) + '" fill="none" stroke="FILL" stroke-width="1.5"/><rect x="182" y="' + (top - size - 18) + '" width="836" height="' + (size * 1.6 + 176) + '" fill="none" stroke="FILL" stroke-width=".8" opacity=".6"/>');
        o.push(T(600, top, A, F, size, ops));
        o.push(rule(rk, 600, my, 230, 40));
        o.push(T(600, my + 9, joinGlyph(w), w.join === "♥" ? SERIF_FALLBACK : amp, w.join === "&" ? 40 : 30));
        var by = my + 44 + size * 0.72;
        o.push(T(600, by, B, F, size, ops));
        o.push(subLine(w, subFont(F, 1), by + 78));
        return o.join("");
      }
    },
    modern: {
      parts: function () { return [["bar", "stack", "dash", "mix", "slash", "boxed", "dot"], pool(["sans"]), [200, 300, 400, 500], [0.3, 0.45, 0.6]]; },
      name: function (p) { return p[1].family + " · " + p[0]; },
      draw: function (w, p) {
        var lay = p[0], F = p[1], wgt = p[2], sp = p[3], A = w.a.toUpperCase(), B = w.b.toUpperCase(), o = [], ops = {weight: wgt, spacing: sp};
        var y = w.sub ? 280 : 310;
        if (!w.both) o.push(T(600, y, A || B, F, fit(A || B, F, 980, 84, wgt, sp), ops));
        else if (lay === "stack") {
          var s = Math.min(fit(A, F, 940, 92, wgt, sp), fit(B, F, 940, 92, wgt, sp));
          o.push(T(600, y - 70, A, F, s, ops)); o.push(line("M520 " + (y - 22) + " L680 " + (y - 22), 1.4)); o.push(T(600, y + 60, B, F, s, ops)); y += 60;
        } else if (lay === "mix") {
          var s3 = Math.min(fit(A, F, 420, 64, wgt, sp), fit(B, F, 420, 64, wgt, sp)), gap = 70;
          o.push(T(600 - gap - textW(A, F, s3, wgt, sp * s3) / 2, y, A, F, s3, ops));
          o.push(T(600 + gap + textW(B, F, s3, wgt, sp * s3) / 2, y, B, F, s3, ops));
          o.push(T(600, y + 14, joinGlyph(w) === "♥" ? "♥" : "&", w.join === "♥" ? SERIF_FALLBACK : pool(["script"])[0], 96, {opacity: ".95"}));
        } else {
          var mid = {bar: "  |  ", dash: "  —  ", slash: "  /  ", boxed: "   ", dot: "  ·  "}[lay], txt = A + mid + B, s2 = fit(txt, F, 1000, 70, wgt, sp);
          if (lay === "boxed") {
            var tw = textW(txt, F, s2, wgt, sp * s2);
            o.push('<rect x="' + (600 - tw / 2 - 40).toFixed(1) + '" y="' + (y - s2 - 22).toFixed(1) + '" width="' + (tw + 80).toFixed(1) + '" height="' + (s2 + 52).toFixed(1) + '" fill="none" stroke="FILL" stroke-width="1.5"/>');
          }
          o.push(T(600, y, txt, F, s2, ops));
        }
        o.push(w.sub ? T(600, y + 80, w.sub.toUpperCase(), F, fit(w.sub.toUpperCase(), F, 760, 23, 400, 0.5), {weight: 400, spacing: 0.5, opacity: ".85"}) : "");
        return o.join("");
      }
    },
    seal: {
      parts: function () { return [["ring", "double", "dotted", "ticks"], pool(["serif", "display", "script"]), pool(["serif", "sans"]), [0.18, 0.3]]; },
      name: function (p) { return p[1].family + " · " + p[0] + " seal"; },
      draw: function (w, p, n, key) {
        var rk = p[0], F = p[1], TF = p[2], sp = p[3], cx = 600, cy = 300, R = 230, o = [];
        if (rk === "ring" || rk === "double") o.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + R + '" fill="none" stroke="FILL" stroke-width="2.5"/>');
        if (rk === "double") o.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + (R - 12) + '" fill="none" stroke="FILL" stroke-width="1"/>');
        if (rk === "dotted") for (var i = 0; i < 90; i++) { var a = i / 90 * Math.PI * 2; o.push(dot(cx + Math.cos(a) * R, cy + Math.sin(a) * R, 2.2)); }
        if (rk === "ticks") for (var k = 0; k < 120; k++) { var b = k / 120 * Math.PI * 2, r1 = R - (k % 5 ? 6 : 12); o.push(line("M" + (cx + Math.cos(b) * r1).toFixed(1) + " " + (cy + Math.sin(b) * r1).toFixed(1) + " L" + (cx + Math.cos(b) * R).toFixed(1) + " " + (cy + Math.sin(b) * R).toFixed(1), 1.2)); }
        o.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + (R - 78) + '" fill="none" stroke="FILL" stroke-width="1.2" opacity=".8"/>');
        var top = (w.both ? w.a + " " + joinGlyph(w) + " " + w.b : w.a || w.b).toUpperCase(), rt = R - 46, id = "arc-" + key;
        var ts = Math.min(40, fit(top, TF, Math.PI * rt * 0.82, 40, 500, sp));
        o.push('<path id="' + id + 't" d="M' + (cx - rt) + " " + cy + " A" + rt + " " + rt + " 0 0 1 " + (cx + rt) + " " + cy + '" fill="none"/>');
        o.push('<text font-family="' + esc(TF.family) + '" font-size="' + ts.toFixed(1) + '"' + (wt(TF, 500) ? ' font-weight="500"' : "") + ' letter-spacing="' + (sp * ts).toFixed(1) + '" fill="FILL"><textPath href="#' + id + 't" startOffset="50%" text-anchor="middle">' + esc(top) + "</textPath></text>");
        if (w.sub) {
          var rb = R - 30, bs = Math.min(26, fit(w.sub.toUpperCase(), TF, Math.PI * rb * 0.7, 26, 500, 0.3));
          o.push('<path id="' + id + 'b" d="M' + (cx - rb) + " " + cy + " A" + rb + " " + rb + " 0 0 0 " + (cx + rb) + " " + cy + '" fill="none"/>');
          o.push('<text font-family="' + esc(TF.family) + '" font-size="' + bs.toFixed(1) + '" letter-spacing="' + (0.3 * bs).toFixed(1) + '" fill="FILL" opacity=".9"><textPath href="#' + id + 'b" startOffset="50%" text-anchor="middle">' + esc(w.sub.toUpperCase()) + "</textPath></text>");
        }
        o.push(diamond(cx - R + 46, cy, 6) + diamond(cx + R - 46, cy, 6));
        var ini = w.both ? (w.a[0] + (F.kind === "script" ? "&" : " & ") + w.b[0]).toUpperCase() : (w.a || w.b)[0].toUpperCase();
        if (F.kind === "script" && w.both) ini = w.a[0].toUpperCase() + "&" + w.b[0].toUpperCase();
        var is = fit(ini, F, 2 * (R - 100), 120, 500);
        o.push(T(cx, cy + is * 0.35, ini, F, is, {weight: 500}));
        return o.join("");
      }
    },
    editorial: {
      parts: function () { return [["center", "split", "line"], pool(["script", "serif"]), pool(["serif", "sans", "display"]), [0.14, 0.2, 0.26]]; },
      name: function (p) { return p[2].family + " over " + p[1].family + " &"; },
      draw: function (w, p) {
        var lay = p[0], AF = p[1], NF = p[2], op = p[3], o = [], sp = 0.22;
        var big = w.join === "♥" ? "♥" : "&";
        o.push(T(600, 450, big, w.join === "♥" ? SERIF_FALLBACK : AF, 560, {opacity: String(op)}));
        var A = w.a.toUpperCase(), B = w.b.toUpperCase();
        if (!w.both) o.push(T(600, 320, A || B, NF, fit(A || B, NF, 900, 110, 500, sp), {weight: 500, spacing: sp}));
        else if (lay === "split") {
          var s = Math.min(fit(A, NF, 460, 92, 500, sp), fit(B, NF, 460, 92, 500, sp));
          o.push(T(560, 250, A, NF, s, {weight: 500, spacing: sp, anchor: "end"}));
          o.push(T(640, 380, B, NF, s, {weight: 500, spacing: sp, anchor: "start"}));
        } else if (lay === "line") {
          var txt = A + "  " + B, s2 = fit(txt, NF, 1040, 92, 500, sp);
          o.push(T(600, 330, txt, NF, s2, {weight: 500, spacing: sp}));
        } else {
          var s3 = Math.min(fit(A, NF, 900, 104, 500, sp), fit(B, NF, 900, 104, 500, sp));
          o.push(T(600, 255, A, NF, s3, {weight: 500, spacing: sp}));
          o.push(T(600, 255 + s3 * 1.15, B, NF, s3, {weight: 500, spacing: sp}));
        }
        o.push(subLine(w, subFont(NF, 0), w.both && lay === "center" ? 500 : 470, {max: 26}));
        return o.join("");
      }
    }
  };

  /* ---------------- choosing looks: many parts, fresh ones first ---------------- */
  function lookOf(key, n) {
    var st = STYLES[key], parts = st.parts(), total = parts.reduce(function (t, p) { return t * Math.max(1, p.length); }, 1);
    var x = ((n * 7919) % total + total) % total, pick = [], sig = [];
    parts.forEach(function (p) { var i = x % p.length; x = Math.floor(x / p.length); pick.push(p[i]); sig.push(p[i] && p[i].family ? p[i].family : String(p[i])); });
    return {parts: pick, sig: sig.join("|"), name: st.name(pick), total: total, n: n};
  }
  var hist = {};
  function fresh(key, step) {        // the next look this browser hasn't shown yet
    var list = seen[key] = seen[key] || [], n = state.n[key] == null ? Math.floor(Math.random() * 100000) : state.n[key];
    if (state.n[key] != null) (hist[key] = hist[key] || []).push(state.n[key]);
    for (var tries = 0; tries < 60; tries++) {
      n += step || 1;
      var lk = lookOf(key, n);
      if (list.indexOf(lk.sig) < 0) break;
    }
    state.n[key] = n;
    return n;
  }
  function markSeen(key, sig) {
    var list = seen[key] = seen[key] || [];
    if (list.indexOf(sig) < 0) { list.push(sig); if (list.length > 400) list.splice(0, list.length - 400); }
  }
  STYLE_KEYS.forEach(function (k) { if (state.n[k] == null) fresh(k, 1); });

  function fontsOf(look) {
    var fs = look.parts.filter(function (p) { return p && p.family; });
    return fs.concat([SERIF_FALLBACK, SANS_FALLBACK, pool(["script"])[0]]);
  }
  function svgFor(key, embedded) {
    var lk = lookOf(key, state.n[key]), w = words(), p = paint("g-" + key, lk);
    var body = STYLES[key].draw(w, lk.parts, lk.n, key).replace(/FILL/g, p.fill);
    return {look: lk, sample: w.sample, words: w,
            svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + [VB.x, VB.y, VB.w, VB.h].join(" ") + '" width="' + VB.w + '" height="' + VB.h + '">' +
                 "<defs>" + (embedded || "") + p.defs + "</defs>" + body + "</svg>"};
  }

  /* ---------------- drawing the cards ---------------- */
  var cards = Array.prototype.slice.call(root.querySelectorAll("[data-card]"));
  function draw(fade, only) {
    cards.forEach(function (card) {
      var key = card.getAttribute("data-card");
      if (only && only !== key) return;
      var stage = card.querySelector("[data-stage]"), lk = lookOf(key, state.n[key]);
      if (fade) stage.classList.add("fading");
      Promise.all(fontsOf(lk).map(want)).then(function () {
        var r = svgFor(key);                       // the latest choices, even if changed while fonts loaded
        markSeen(key, r.look.sig);
        stage.innerHTML = r.svg + (r.sample ? '<span class="ad-sample">Sample · type the names above</span>' : "");
        var svg = stage.querySelector("svg"); if (svg) svg.style.opacity = r.sample ? ".4" : "";
        card.querySelector("[data-variant-name]").textContent = r.look.name;
        Array.prototype.forEach.call(card.querySelectorAll("[data-dl]"), function (b) { b.disabled = r.sample; b.title = r.sample ? "Type the names first" : ""; });
        setTimeout(function () { stage.classList.remove("fading"); }, fade ? 60 : 0);
      });
    });
    save();
  }
  var queued = false;
  function redraw() { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; draw(false); }); }

  /* ---------------- controls ---------------- */
  function field(name) { return root.querySelector('[name="' + name + '"]'); }
  function toForm() {
    ["a", "b", "join", "date", "fmt", "place"].forEach(function (n) { var el = field(n); if (el) el.value = state[n] || el.value; });
    field("show_date").checked = !!state.show_date; field("show_place").checked = !!state.show_place;
    if (window.StudioDatePicker) window.StudioDatePicker.refresh(field("date"));
    root.classList.toggle("no-date", !state.show_date); root.classList.toggle("no-place", !state.show_place);
    Array.prototype.forEach.call(root.querySelectorAll("[data-color]"), function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-color") === state.color ? "true" : "false"); });
    Array.prototype.forEach.call(root.querySelectorAll("[data-bg]"), function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-bg") === state.bg ? "true" : "false"); });
    cards.forEach(function (c) { c.querySelector("[data-stage]").className = "ad-stage bg-" + state.bg; });
  }
  root.addEventListener("input", function (e) {
    var el = e.target; if (!el.name || !el.hasAttribute("data-in")) return;
    if (el.type === "checkbox") state[el.name] = el.checked;
    else {
      state[el.name] = el.value;
      if ((el.name === "date" || el.name === "fmt") && el.value && !state.show_date) { state.show_date = true; field("show_date").checked = true; }
      if (el.name === "place" && el.value.trim() && !state.show_place) { state.show_place = true; field("show_place").checked = true; }
    }
    root.classList.toggle("no-date", !state.show_date); root.classList.toggle("no-place", !state.show_place);
    redraw();
  });
  root.addEventListener("change", function (e) {
    var el = e.target;
    if (el.name === "date" && el.value && !state.show_date) { state.show_date = true; field("show_date").checked = true; }
    if (el.tagName === "SELECT" || el.name === "date") { state[el.name] = el.value; redraw(); }
  });
  root.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("button"); if (!b || !root.contains(b)) return;
    if (b.hasAttribute("data-color")) { state.color = b.getAttribute("data-color"); toForm(); draw(false); }
    else if (b.hasAttribute("data-bg")) { state.bg = b.getAttribute("data-bg"); toForm(); save(); }
    else if (b.hasAttribute("data-shuffle")) { STYLE_KEYS.forEach(function (k) { fresh(k, 1); }); draw(true); }
    else if (b.hasAttribute("data-next")) { var key = b.closest("[data-card]").getAttribute("data-card"); fresh(key, 1); draw(true, key); }
    else if (b.hasAttribute("data-prev")) {
      var k2 = b.closest("[data-card]").getAttribute("data-card"), h = hist[k2] || [];
      if (!h.length) { if (window.StudioToast) window.StudioToast("That's the first look you've seen here. Try ↻ Another look.", {level: "info"}); return; }
      state.n[k2] = h.pop(); draw(true, k2);
    }
    else if (b.hasAttribute("data-couple")) {
      state.a = b.getAttribute("data-a"); state.b = b.getAttribute("data-b");
      var d = b.getAttribute("data-date"); if (d) { state.date = d; state.show_date = true; }
      toForm(); draw(true);
    } else if (b.hasAttribute("data-dl")) download(b.closest("[data-card]").getAttribute("data-card"), b.getAttribute("data-dl"), b);
  });

  /* ---------------- downloads ---------------- */
  var fontData = {};
  function b64(buf) {
    var bytes = new Uint8Array(buf), s = "", CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function embed(svg) {          // @font-face for the fonts this design uses, carried inside the file
    var used = LIB.filter(function (f) { return svg.indexOf('font-family="' + esc(f.family) + '"') >= 0; });
    return Promise.all(used.map(function (f) {
      if (fontData[f.family]) return Promise.resolve();
      return fetch(f.url, {credentials: "same-origin"}).then(function (r) { return r.arrayBuffer(); })
        .then(function (buf) { fontData[f.family] = "data:font/" + (f.fmt === "truetype" ? "ttf" : f.fmt === "opentype" ? "otf" : f.fmt) + ";base64," + b64(buf); });
    })).then(function () {
      return "<style>" + used.map(function (f) { return "@font-face{font-family:\"" + f.family + "\";src:url(" + fontData[f.family] + ") format(\"" + f.fmt + "\");font-weight:" + f.w[0] + " " + f.w[1] + "}"; }).join("") + "</style>";
    });
  }
  function fileName(key, ext) {
    var w = words(), n = [w.a, w.b].filter(Boolean).join("-").replace(/[^A-Za-z0-9À-ſ-]+/g, "") || "names";
    return n + "_" + key + "." + ext;
  }
  function saveBlob(blob, name) {
    var a = doc.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    doc.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  function trim(canvas) {         // cut away the empty edges, keep a little air around the design
    var g = canvas.getContext("2d"), w = canvas.width, h = canvas.height, d = g.getImageData(0, 0, w, h).data;
    var x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (var y = 0; y < h; y += 2) for (var x = 0; x < w; x += 2) if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return canvas;
    var pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.04);
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w, x1 + pad); y1 = Math.min(h, y1 + pad);
    var c = doc.createElement("canvas"); c.width = x1 - x0; c.height = y1 - y0;
    c.getContext("2d").drawImage(canvas, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
    return c;
  }
  function download(key, kind, btn) {
    var r0 = svgFor(key); if (r0.sample) return;
    btn.disabled = true; var label = btn.textContent; btn.textContent = "Preparing…";
    embed(r0.svg).then(function (style) {
      var svg = svgFor(key, style).svg;
      if (kind === "svg") { saveBlob(new Blob([svg], {type: "image/svg+xml"}), fileName(key, "svg")); return; }
      return new Promise(function (res, rej) {
        var img = new Image(), scale = 3840 / VB.w;
        img.onload = function () {
          setTimeout(function () {
            var c = doc.createElement("canvas"); c.width = VB.w * scale; c.height = VB.h * scale;
            c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
            trim(c).toBlob(function (blob) { if (!blob) return rej(new Error("no image")); saveBlob(blob, fileName(key, "png")); res(); }, "image/png");
          }, 150);
        };
        img.onerror = function () { rej(new Error("couldn't draw the design")); };
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      });
    }).then(function () {
      if (window.StudioToast) window.StudioToast("Downloaded " + fileName(key, kind) + ".", {level: "success"});
    }).catch(function (e) {
      if (window.StudioToast) window.StudioToast("Couldn't make the file: " + e.message, {level: "error"});
    }).then(function () { btn.disabled = false; btn.textContent = label; });
  }

  toForm();
  draw(false);
})();
