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
  var STYLE_KEYS = ["film", "script", "classic", "modern", "poster", "editorial"];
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
  /* Title-card capitals: every word starts with a taller letter */
  function capsRuns(text, size) {
    var out = [];
    text.toUpperCase().split(/\s+/).filter(Boolean).forEach(function (word, i) {
      var cs = Array.from(word);
      out.push({t: cs[0], s: size, gap: i ? 0.45 : 0});
      if (cs.length > 1) out.push({t: cs.slice(1).join(""), s: size * 0.74, gap: 0});
    });
    return out;
  }
  function capsW(text, f, size, sp) {
    return capsRuns(text, size).reduce(function (t, r) { return t + r.gap * size + textW(r.t, f, r.s, wt(f, 500), sp * size) + sp * size; }, 0) - sp * size;
  }
  function capsFit(text, f, room, max, sp) { var w = capsW(text, f, max, sp); return w > room ? max * room / w : max; }
  function caps(x, y, text, f, size, sp) {        // x = left edge
    return capsRuns(text, size).map(function (r) {
      x += r.gap * size;
      var out = T(x, y, r.t, f, r.s, {weight: 500, anchor: "start", spacing: sp * size / r.s});
      x += textW(r.t, f, r.s, wt(f, 500), sp * size) + sp * size;
      return out;
    }).join("");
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
    film: {
      mix: true,
      parts: function () { return [["one line", "stacked", "wide screen"], pool(["serif", "display"]), ["", "The wedding of", "The wedding film of"], pool(["script"]), [0.06, 0.14, 0.22]]; },
      name: function (p) { return p[1].family + " · " + p[0] + (p[2] ? " · with intro" : ""); },
      draw: function (w, p) {
        var lay = p[0], F = p[1], intro = w.both ? p[2].toUpperCase() : "", amp = p[3], sp = p[4], SF = subFont(F, 0), o = [];
        var heart = w.join === "♥", jf = heart ? SERIF_FALLBACK : amp, jt = joinGlyph(w), top, bottom;
        if (w.both && lay === "stacked") {
          var s = Math.min(capsFit(w.a, F, 860, 150, sp), capsFit(w.b, F, 860, 150, sp)), y1 = 270, y2 = y1 + s * 0.92 + 62, my = (y1 + y2 - s * 0.74) / 2, js = w.join === "&" ? 58 : 46;
          o.push(caps(600 - capsW(w.a, F, s, sp) / 2, y1, w.a, F, s, sp));
          o.push(T(600, my + js * 0.3, jt, jf, js));
          [-1, 1].forEach(function (d) { o.push(line("M" + (600 + d * 64) + " " + my + " L" + (600 + d * 230) + " " + my, 1.2, ".8")); });
          o.push(caps(600 - capsW(w.b, F, s, sp) / 2, y2, w.b, F, s, sp));
          top = y1 - s * 0.74; bottom = y2;
        } else {
          var y = 330, room = lay === "wide screen" ? 900 : 1060, one = !w.both, size = 130, js2, jw, gap, total;
          for (var k = 0; k < 3; k++) {          // names and the joining word together fill the width
            js2 = size * (w.join === "&" ? 0.82 : 0.6); jw = one ? 0 : textW(jt, jf, js2); gap = one ? 0 : size * 0.3;
            total = capsW(one ? w.a || w.b : w.a, F, size, sp) + (one ? 0 : jw + 2 * gap + capsW(w.b, F, size, sp));
            if (total <= room) break;
            size *= room / total;
          }
          var x = 600 - total / 2;
          o.push(caps(x, y, one ? w.a || w.b : w.a, F, size, sp));
          if (!one) {
            x += capsW(w.a, F, size, sp) + gap;
            o.push(T(x + jw / 2, y - size * 0.04, jt, jf, js2, {opacity: ".95"}));
            o.push(caps(x + jw + gap, y, w.b, F, size, sp));
          }
          top = y - size * 0.74; bottom = y;
        }
        if (lay === "wide screen") {             // a thin line above and below, right across; the small text sits in it
          var band = function (yy, text) {
            var sz = text ? fit(text, SF, 700, 24, 500, 0.42) : 0, half = text ? textW(text, SF, sz, 500, 0.42 * sz) / 2 + 26 : 0;
            if (!half) return line("M80 " + yy + " L1120 " + yy, 1.3);
            return line("M80 " + yy + " L" + (600 - half).toFixed(1) + " " + yy, 1.3) + line("M" + (600 + half).toFixed(1) + " " + yy + " L1120 " + yy, 1.3) +
              T(600, yy + sz * 0.34, text, SF, sz, {weight: 500, spacing: 0.42});
          };
          o.push(band(top - 52, intro) + band(bottom + 58, w.sub.toUpperCase()));
        } else {
          if (intro) o.push(T(600, top - 44, intro, SF, 24, {weight: 500, spacing: 0.46, opacity: ".9"}));
          o.push(subLine(w, SF, bottom + 74, {max: 26, spacing: 0.4}));
        }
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
    poster: {
      mix: true,
      parts: function () { return [["block", "left", "banner"], pool(["serif", "sans"]), [400, 600], ["", "A wedding film", "The wedding film of"], pool(["script"])]; },
      name: function (p) { return p[1].family + " · " + p[0] + (p[3] ? " · with intro" : ""); },
      draw: function (w, p) {
        var lay = p[0], F = p[1], wg = p[2], intro = w.both ? p[3].toUpperCase() : "", amp = p[4], SF = subFont(F, 1), o = [];
        var names = (w.both ? [w.a, w.b] : [w.a || w.b]).map(function (t) { return t.toUpperCase(); }), heart = w.join === "♥";
        var JF = heart ? SERIF_FALLBACK : amp, jt = joinGlyph(w), cap = 0.7;
        var small = function (x, y, t, anchor, max, room) { var z = fit(t, SF, room || 420, max || 24, 500, 0.34); return T(x, y, t, SF, z, {weight: 500, spacing: 0.34, anchor: anchor, opacity: ".92"}); };
        var wide = function (t, size, sp) { return textW(t, F, size, wt(F, wg), sp * size); };
        if (lay === "left") {                     // both names the same size, from one edge, beside a tall line
          var sL = Math.min.apply(null, names.map(function (t) { return Math.min(150, 150 * 800 / wide(t, 150, 0.05)); }));
          var jw = w.both ? textW(jt, JF, sL * 0.62) + sL * 0.26 : 0, wd = Math.max(wide(names[0], sL, 0.05), w.both ? jw + wide(names[1], sL, 0.05) : 0);
          if (wd > 860) { sL *= 860 / wd; jw *= 860 / wd; wd = 860; }
          var H = sL * cap * names.length + (w.both ? sL * 0.42 : 0) + (intro ? 58 : 0) + (w.sub ? 66 : 0), x0 = 600 - wd / 2 + 24, y = 300 - H / 2;
          o.push(line("M" + (x0 - 46).toFixed(1) + " " + (y - 6).toFixed(1) + " L" + (x0 - 46).toFixed(1) + " " + (y + H + 6).toFixed(1), 2.4));
          if (intro) { o.push(small(x0 + 3, y + 18, intro, "start", 24, 700)); y += 58; }
          y += sL * cap; o.push(T(x0, y, names[0], F, sL, {weight: wg, spacing: 0.05, anchor: "start"}));
          if (w.both) {
            y += sL * (cap + 0.42);
            o.push(T(x0, y, jt, JF, sL * 0.62, {anchor: "start", opacity: ".95"}) + T(x0 + jw, y, names[1], F, sL, {weight: wg, spacing: 0.05, anchor: "start"}));
          }
          if (w.sub) o.push(small(x0 + 3, y + 66, w.sub.toUpperCase(), "start", 24, 760));
          return o.join("");
        }
        // block, banner: every name stretched to the same width, like a poster
        var base = 120, W = Math.min(900, Math.max(430, Math.max.apply(null, names.map(function (t) { return wide(t, base, 0.04); }))));
        var rows, HH, mid = w.both ? 104 : 0, foot = w.sub ? 74 : 0;
        for (var k = 0; k < 4; k++) {
          rows = names.map(function (t) {
            var n = Array.from(t).length, sz = Math.min(W / wide(t, 1000, 0.04) * 1000, 185);
            var sp = n > 1 ? Math.min(0.7, 0.04 + (W - wide(t, sz, 0.04)) / (n - 1) / sz) : 0;
            return {t: t, s: sz, sp: sp};
          });
          HH = rows.reduce(function (t, q) { return t + q.s * cap; }, 0) + mid + foot + (intro ? 62 : 0);
          if (HH <= 470) break;
          W *= 0.88;
        }
        var a = 600 - W / 2, b = 600 + W / 2, yy = 300 - HH / 2;
        var rail = function (yl, gap) { return gap ? line("M" + a.toFixed(1) + " " + yl.toFixed(1) + " L" + (600 - gap).toFixed(1) + " " + yl.toFixed(1), 1.5) + line("M" + (600 + gap).toFixed(1) + " " + yl.toFixed(1) + " L" + b.toFixed(1) + " " + yl.toFixed(1), 1.5) : line("M" + a.toFixed(1) + " " + yl.toFixed(1) + " L" + b.toFixed(1) + " " + yl.toFixed(1), 1.5); };
        if (intro) { o.push(small(600, yy + 18, intro, "middle", 24, W)); yy += 62; }
        rows.forEach(function (q, i) {
          yy += q.s * cap;
          o.push(T(600, yy, q.t, F, q.s, {weight: wg, spacing: q.sp}));
          if (!i && w.both) {
            var my = yy + mid / 2, js = w.join === "&" ? 62 : heart ? 40 : 50;
            if (lay === "banner" && w.sub && !heart) {       // the date sits between the names, the joining word with it
              var pair = [w.date, w.place].filter(Boolean).map(function (t) { return t.toUpperCase(); }), g = textW(jt, JF, js) / 2 + 26;
              o.push(T(600, my + js * 0.24, jt, JF, js));
              if (pair.length === 2) o.push(small(a + 2, my + 8, pair[0], "start", 24, W / 2 - g) + small(b, my + 8, pair[1], "end", 24, W / 2 - g));
              else o.push(rail(my, g));
            } else o.push(T(600, my + js * 0.24, jt, JF, js) + rail(my, textW(jt, JF, js) / 2 + 24));
            yy += mid;
          }
        });
        if (w.sub && !(lay === "banner" && w.both && !heart && w.date && w.place)) {
          o.push(rail(yy + 34));
          if (w.date && w.place) o.push(small(a + 2, yy + 72, w.date.toUpperCase(), "start", 24, W / 2 - 20) + small(b, yy + 72, w.place.toUpperCase(), "end", 24, W / 2 - 20));
          else o.push(small(600, yy + 72, w.sub.toUpperCase(), "middle", 24, W));
        }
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
  var MIX = [0.6180339887, 0.4142135623, 0.7320508075, 0.2360679775];
  function lookOf(key, n) {
    var st = STYLES[key], parts = st.parts(), total = parts.reduce(function (t, p) { return t * Math.max(1, p.length); }, 1);
    var x = ((n * 7919) % total + total) % total, pick = [], sig = [];
    parts.forEach(function (p, k) {
      var i = x % p.length; x = Math.floor(x / p.length);
      if (st.mix && k) i = Math.floor(((n + 1) * MIX[k - 1]) % 1 * p.length);      // neighbours differ in every part, not just the layout
      pick.push(p[i]); sig.push(p[i] && p[i].family ? p[i].family : String(p[i]));
    });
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
