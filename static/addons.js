/* Addons · Name designs: type the couple's names (and, if wanted, the date and place) and four
   designs redraw live. Everything happens in this browser: no AI, no upload. Downloads are a
   see-through PNG (4K wide, trimmed to the design) and an SVG with the fonts inside it.
   No inline JS (CSP): the page only carries data- attributes. */
(function () {
  "use strict";
  var doc = document, root = doc.querySelector("[data-namedesign]");
  if (!root) return;
  var FONTS = JSON.parse(root.getAttribute("data-fonts") || "{}");
  var W = 1200, H = 600, CX = W / 2;
  var KEY = "studio.namedesign";
  var state = {a: "", b: "", join: "&", show_date: false, date: "", fmt: "dots", show_place: false, place: "",
               color: "gold", bg: "dark", v: {monogram: 0, script: 0, classic: 0, modern: 0}};
  try { var saved = JSON.parse(localStorage.getItem(KEY) || "null"); if (saved) Object.assign(state, saved, {v: Object.assign(state.v, saved.v || {})}); } catch (e) { /* private window */ }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* fine */ } }

  /* ---------------- measuring text (fonts must be loaded first) ---------------- */
  var mctx = doc.createElement("canvas").getContext("2d");
  function textW(text, fam, size, weight, spacing) {
    mctx.font = (weight || 400) + " " + size + "px \"" + fam + "\"";
    return mctx.measureText(text).width + (spacing || 0) * Math.max(0, text.length - 1);
  }
  /* biggest size up to `max` at which the text fits `room` wide (spacing given in em) */
  function fit(text, fam, room, max, weight, spacingEm) {
    var w = textW(text, fam, max, weight, (spacingEm || 0) * max);
    return w > room ? max * room / w : max;
  }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function T(x, y, text, fam, size, o) {
    o = o || {};
    var sp = o.spacing ? o.spacing * size : 0;
    var anchor = o.anchor || "middle", dx = anchor === "middle" ? sp / 2 : anchor === "end" ? sp : 0;
    return '<text x="' + (x + dx).toFixed(1) + '" y="' + y.toFixed(1) + '" text-anchor="' + anchor + '" font-family="' + esc(fam) + '" font-size="' +
      size.toFixed(1) + '"' + (o.weight ? ' font-weight="' + o.weight + '"' : "") + (o.italic ? ' font-style="italic"' : "") +
      (sp ? ' letter-spacing="' + sp.toFixed(1) + '"' : "") + ' fill="FILL"' + (o.opacity ? ' opacity="' + o.opacity + '"' : "") + ">" + esc(text) + "</text>";
  }
  function stroke(d, w, o) { return '<path d="' + d + '" fill="none" stroke="FILL" stroke-width="' + w + '" stroke-linecap="round"' + (o ? ' opacity="' + o + '"' : "") + "/>"; }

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
    if (sample && !date && !place && (state.show_date || state.show_place)) { date = state.show_date ? "12 · 12 · 2026" : ""; place = state.show_place ? "Udaipur" : ""; }
    var join = state.join === "and" ? "and" : state.join === "weds" ? "weds" : state.join === "♥" ? "♥" : "&";
    return {a: a, b: b, both: !!(a && b), join: join, date: date, place: place,
            sub: [date, place].filter(Boolean).join("   ·   "), sample: sample};
  }

  /* ---------------- colours ---------------- */
  function paint(id) {
    if (state.color === "gold") {
      return {fill: "url(#" + id + ")", defs: '<linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="200" y1="120" x2="1000" y2="480">' +
        '<stop offset="0" stop-color="#9c6d27"/><stop offset=".28" stop-color="#e9cd8e"/><stop offset=".5" stop-color="#b98b3e"/>' +
        '<stop offset=".72" stop-color="#f4e0ad"/><stop offset="1" stop-color="#a1712b"/></linearGradient>'};
    }
    return {fill: {white: "#ffffff", black: "#141414", blush: "#e8b4b0"}[state.color] || "#ffffff", defs: ""};
  }

  /* ---------------- the four styles (each with several looks) ---------------- */
  var SCRIPTS = ["Great Vibes", "Alex Brush", "Pinyon Script", "Allura", "Parisienne"];
  var STYLES = {
    monogram: {
      looks: [
        {name: "Cinzel · ring", font: "Cinzel", amp: "Great Vibes", frame: "ring"},
        {name: "Cormorant · double ring", font: "Cormorant Garamond", amp: "Pinyon Script", frame: "double", weight: 500},
        {name: "Playfair · diamond", font: "Playfair Display", amp: "Alex Brush", frame: "diamond"},
        {name: "Cinzel · arch", font: "Cinzel", amp: "Parisienne", frame: "arch"},
        {name: "Cormorant · laurel", font: "Cormorant Garamond", amp: "Allura", frame: "laurel", weight: 500}
      ],
      draw: function (w, k) {
        var cy = w.sub ? 215 : 235, r = 135, out = [];
        if (k.frame === "ring") out.push('<circle cx="600" cy="' + cy + '" r="' + r + '" fill="none" stroke="FILL" stroke-width="3"/>');
        if (k.frame === "double") out.push('<circle cx="600" cy="' + cy + '" r="' + (r + 8) + '" fill="none" stroke="FILL" stroke-width="2.5"/><circle cx="600" cy="' + cy + '" r="' + (r - 6) + '" fill="none" stroke="FILL" stroke-width="1"/>');
        if (k.frame === "diamond") out.push(stroke("M600 " + (cy - r - 20) + " L" + (600 + r + 20) + " " + cy + " L600 " + (cy + r + 20) + " L" + (600 - r - 20) + " " + cy + " Z", 2.5));
        if (k.frame === "arch") out.push(stroke("M" + (600 - r) + " " + (cy + r) + " L" + (600 - r) + " " + (cy - 20) + " A" + r + " " + r + " 0 0 1 " + (600 + r) + " " + (cy - 20) + " L" + (600 + r) + " " + (cy + r), 2.5) + stroke("M" + (600 - r - 25) + " " + (cy + r) + " L" + (600 + r + 25) + " " + (cy + r), 1.5));
        if (k.frame === "laurel") {
          for (var side = -1; side <= 1; side += 2) {
            out.push(stroke("M600 " + (cy + r + 5) + " C" + (600 + side * 150) + " " + (cy + r - 20) + " " + (600 + side * 175) + " " + (cy - 60) + " " + (600 + side * 95) + " " + (cy - r + 5), 2));
            for (var i = 0; i < 7; i++) {
              var t = 0.12 + i * 0.12, ang = (-90 + side * (100 - i * 26)) * Math.PI / 180;
              var lx = 600 + side * (40 + 120 * Math.sin(Math.PI * t)), ly = cy + r - 10 - t * (2 * r - 10);
              var dx = Math.cos(ang) * 22, dy = Math.sin(ang) * 22;
              out.push('<ellipse cx="' + (lx + dx / 2).toFixed(1) + '" cy="' + (ly + dy / 2).toFixed(1) + '" rx="13" ry="5" transform="rotate(' + (Math.atan2(dy, dx) * 180 / Math.PI).toFixed(1) + " " + (lx + dx / 2).toFixed(1) + " " + (ly + dy / 2).toFixed(1) + ')" fill="FILL" opacity=".85"/>');
            }
          }
        }
        var ia = (w.a[0] || "").toUpperCase(), ib = (w.b[0] || "").toUpperCase(), size = 150, base = cy + size * 0.35;
        if (w.both) {
          // the initials sit either side of a small "&", all inside the frame
          var ampW = 34, wa = textW(ia, k.font, size, k.weight), wb = textW(ib, k.font, size, k.weight);
          var span = wa + wb + ampW * 2, s1 = span > 2 * r - 40 ? size * (2 * r - 40) / span : size;
          base = cy + s1 * 0.35;
          out.push(T(600 - ampW * s1 / size, base, ia, k.font, s1, {weight: k.weight, anchor: "end"}));
          out.push(T(600 + ampW * s1 / size, base, ib, k.font, s1, {weight: k.weight, anchor: "start"}));
          out.push(T(600, cy + s1 * 0.2, w.join === "♥" ? "♥" : "&", w.join === "♥" ? "Cormorant Garamond" : k.amp, s1 * 0.42, {opacity: ".95"}));
        } else out.push(T(600, base, ia || ib, k.font, size * 1.1, {weight: k.weight}));
        var full = (w.both ? w.a + "  " + (w.join === "♥" ? "♥" : w.join) + "  " + w.b : w.a || w.b).toUpperCase();
        var ny = cy + r + (k.frame === "diamond" ? 75 : 62), ns = fit(full, k.font, 760, 34, k.weight, 0.28);
        out.push(T(600, ny, full, k.font, ns, {weight: k.weight, spacing: 0.28}));
        if (w.sub) out.push(T(600, ny + 46, w.sub.toUpperCase(), "Cormorant Garamond", fit(w.sub.toUpperCase(), "Cormorant Garamond", 720, 26, 600, 0.3), {weight: 600, spacing: 0.3, opacity: ".9"}));
        return out.join("");
      }
    },
    script: {
      looks: SCRIPTS.map(function (f) { return {name: f + " · one line", font: f, stack: false}; })
        .concat(SCRIPTS.map(function (f) { return {name: f + " · stacked", font: f, stack: true}; })),
      draw: function (w, k) {
        var out = [], f = k.font, sub = w.sub;
        if (!k.stack || !w.both) {
          var line = w.both ? w.a + " " + w.join + " " + w.b : (w.a || w.b), s = fit(line, f, 1040, 190);
          var y = sub ? 285 : 315;
          out.push(T(600, y, line, f, s));
          var half = Math.min(470, textW(line, f, s) / 2 + 20);
          out.push(stroke("M" + (600 - half) + " " + (y + 48) + " C" + (600 - half / 2) + " " + (y + 20) + " " + (600 + half / 3) + " " + (y + 78) + " " + (600 + half) + " " + (y + 40), 2.2, ".9"));
          out.push('<circle cx="' + (600 + half) + '" cy="' + (y + 40) + '" r="4" fill="FILL"/>');
          if (sub) out.push(T(600, y + 128, sub.toUpperCase(), "Cormorant Garamond", fit(sub.toUpperCase(), "Cormorant Garamond", 760, 30, 600, 0.32), {weight: 600, spacing: 0.32}));
        } else {
          var sa = fit(w.a, f, 900, 150), sb = fit(w.b, f, 900, 150), s2 = Math.min(sa, sb), top = sub ? 170 : 190;
          out.push(T(600, top, w.a, f, s2));
          out.push(T(600, top + 100, w.join, w.join === "♥" ? "Cormorant Garamond" : f, s2 * 0.55, {opacity: ".9"}));
          out.push(T(600, top + 220, w.b, f, s2));
          if (sub) out.push(T(600, top + 330, sub.toUpperCase(), "Cormorant Garamond", fit(sub.toUpperCase(), "Cormorant Garamond", 760, 28, 600, 0.32), {weight: 600, spacing: 0.32}));
        }
        return out.join("");
      }
    },
    classic: {
      looks: [
        {name: "Cinzel · diamond rule", font: "Cinzel", weight: 500, orn: "diamond", amp: "Great Vibes"},
        {name: "Cormorant · dotted rule", font: "Cormorant Garamond", weight: 600, orn: "dots", amp: "Pinyon Script"},
        {name: "Playfair · double rule", font: "Playfair Display", weight: 500, orn: "double", amp: "Alex Brush"},
        {name: "Cormorant italic · thin rule", font: "Cormorant Garamond", weight: 500, orn: "thin", italic: true, amp: "Allura"}
      ],
      draw: function (w, k) {
        var out = [], sp = 0.14, A = k.italic ? w.a : w.a.toUpperCase(), B = k.italic ? w.b : w.b.toUpperCase();
        var size = Math.min(fit(A, k.font, 900, 96, k.weight, sp), w.both ? fit(B, k.font, 900, 96, k.weight, sp) : 999);
        var top = w.sub ? 160 : 190, o = {weight: k.weight, spacing: sp, italic: k.italic};
        if (!w.both) { out.push(T(600, top + 70, A || B, k.font, size, o)); top += 70; }
        else {
          out.push(T(600, top, A, k.font, size, o));
          var my = top + 78, half = 230;
          if (k.orn === "diamond") {
            out.push(stroke("M" + (600 - half) + " " + my + " L560 " + my, 1.5) + stroke("M640 " + my + " L" + (600 + half) + " " + my, 1.5));
            [600 - half - 12, 600 + half + 12].forEach(function (x) { out.push('<path d="M' + x + " " + (my - 7) + " L" + (x + 7) + " " + my + " L" + x + " " + (my + 7) + " L" + (x - 7) + " " + my + 'Z" fill="FILL"/>'); });
          }
          if (k.orn === "dots") out.push(stroke("M" + (600 - half) + " " + my + " L555 " + my, 1.2) + stroke("M645 " + my + " L" + (600 + half) + " " + my, 1.2) + '<circle cx="572" cy="' + my + '" r="3" fill="FILL"/><circle cx="628" cy="' + my + '" r="3" fill="FILL"/>');
          if (k.orn === "double") out.push(stroke("M" + (600 - half) + " " + (my - 4) + " L555 " + (my - 4), 1.2) + stroke("M" + (600 - half) + " " + (my + 4) + " L555 " + (my + 4), 1.2) + stroke("M645 " + (my - 4) + " L" + (600 + half) + " " + (my - 4), 1.2) + stroke("M645 " + (my + 4) + " L" + (600 + half) + " " + (my + 4), 1.2));
          if (k.orn === "thin") out.push(stroke("M" + (600 - half) + " " + my + " L555 " + my, 1) + stroke("M645 " + my + " L" + (600 + half) + " " + my, 1));
          out.push(T(600, my + 9, w.join === "♥" ? "♥" : w.join, w.join === "♥" ? "Cormorant Garamond" : k.amp, w.join === "&" ? 40 : 32));
          out.push(T(600, my + 44 + size * 0.72, B, k.font, size, o));
          top = my + 44 + size * 0.72;
        }
        if (w.sub) out.push(T(600, top + 78, w.sub.toUpperCase(), k.font === "Cinzel" ? "Cinzel" : "Cormorant Garamond", fit(w.sub.toUpperCase(), "Cormorant Garamond", 720, 28, 600, 0.35), {weight: 600, spacing: 0.35, opacity: ".9"}));
        return out.join("");
      }
    },
    modern: {
      looks: [
        {name: "Montserrat light · bar", weight: 300, lay: "bar"},
        {name: "Montserrat thin · stacked", weight: 200, lay: "stack"},
        {name: "Montserrat · dash", weight: 400, lay: "dash"},
        {name: "Montserrat + script", weight: 300, lay: "mix"}
      ],
      draw: function (w, k) {
        var out = [], f = "Montserrat", sp = 0.42, A = w.a.toUpperCase(), B = w.b.toUpperCase(), o = {weight: k.weight, spacing: sp};
        var y = w.sub ? 280 : 310;
        if (!w.both) out.push(T(600, y, A || B, f, fit(A || B, f, 980, 84, k.weight, sp), o));
        else if (k.lay === "bar" || k.lay === "dash") {
          var mid = k.lay === "bar" ? "  |  " : "  —  ", line = A + mid + B;
          out.push(T(600, y, line, f, fit(line, f, 1040, 70, k.weight, sp), o));
        } else if (k.lay === "stack") {
          var s = Math.min(fit(A, f, 940, 92, k.weight, sp), fit(B, f, 940, 92, k.weight, sp));
          out.push(T(600, y - 70, A, f, s, o));
          out.push(stroke("M520 " + (y - 22) + " L680 " + (y - 22), 1.4));
          out.push(T(600, y + 60, B, f, s, o));
          y += 60;
        } else {
          var s3 = Math.min(fit(A, f, 420, 64, k.weight, sp), fit(B, f, 420, 64, k.weight, sp));
          var gap = 70, wa = textW(A, f, s3, k.weight, sp * s3), wb = textW(B, f, s3, k.weight, sp * s3);
          out.push(T(600 - gap - wa / 2, y, A, f, s3, o));
          out.push(T(600 + gap + wb / 2, y, B, f, s3, o));
          out.push(T(600, y + 14, w.join === "♥" ? "♥" : "&", w.join === "♥" ? "Cormorant Garamond" : "Great Vibes", 96, {opacity: ".95"}));
        }
        if (w.sub) out.push(T(600, y + 80, w.sub.toUpperCase(), f, fit(w.sub.toUpperCase(), f, 760, 23, 400, 0.5), {weight: 400, spacing: 0.5, opacity: ".85"}));
        return out.join("");
      }
    }
  };

  function svgFor(key, forExport) {
    var st = STYLES[key], look = st.looks[((state.v[key] % st.looks.length) + st.looks.length) % st.looks.length];
    var w = words(), p = paint("g-" + key), body = st.draw(w, look).replace(/FILL/g, p.fill);
    var fonts = forExport ? forExport : "";
    return {look: look, sample: w.sample, words: w,
            svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + " " + H + '" width="' + W + '" height="' + H + '">' +
                 "<defs>" + fonts + p.defs + "</defs>" + body + "</svg>"};
  }

  /* ---------------- drawing the cards ---------------- */
  var cards = Array.prototype.slice.call(root.querySelectorAll("[data-card]"));
  function draw(fade, only) {
    cards.forEach(function (card) {
      var key = card.getAttribute("data-card");
      if (only && only !== key) return;
      var r = svgFor(key), stage = card.querySelector("[data-stage]");
      var put = function () {
        r = svgFor(key);                  // the latest choices, even if changed during the fade
        stage.innerHTML = r.svg + (r.sample ? '<span class="ad-sample">Sample · type the names above</span>' : "");
        var svg = stage.querySelector("svg"); if (svg) svg.style.opacity = r.sample ? ".4" : "";
        stage.classList.remove("fading");
      };
      card.querySelector("[data-variant-name]").textContent = r.look.name;
      Array.prototype.forEach.call(card.querySelectorAll("[data-dl]"), function (b) { b.disabled = r.sample; b.title = r.sample ? "Type the names first" : ""; });
      if (fade) { stage.classList.add("fading"); setTimeout(put, 140); } else put();
    });
  }
  var queued = false;
  function redraw() { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; draw(false); }); }

  /* ---------------- controls ---------------- */
  function field(name) { return root.querySelector('[name="' + name + '"]'); }
  function toForm() {
    ["a", "b", "join", "date", "fmt", "place"].forEach(function (n) { var el = field(n); if (el) el.value = state[n] || el.value; });
    field("show_date").checked = !!state.show_date; field("show_place").checked = !!state.show_place;
    if (window.StudioDatePicker) window.StudioDatePicker.refresh(field("date"));     // the app's date picker shows it
    root.classList.toggle("no-date", !state.show_date); root.classList.toggle("no-place", !state.show_place);
    Array.prototype.forEach.call(root.querySelectorAll("[data-color]"), function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-color") === state.color ? "true" : "false"); });
    Array.prototype.forEach.call(root.querySelectorAll("[data-bg]"), function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-bg") === state.bg ? "true" : "false"); });
    cards.forEach(function (c) { var s = c.querySelector("[data-stage]"); s.className = "ad-stage bg-" + state.bg; });
  }
  root.addEventListener("input", function (e) {
    var el = e.target; if (!el.name || !el.hasAttribute("data-in")) return;
    if (el.type === "checkbox") state[el.name] = el.checked;
    else {
      state[el.name] = el.value;
      // typing a date or place turns it on
      if ((el.name === "date" || el.name === "fmt") && el.value && !state.show_date) { state.show_date = true; field("show_date").checked = true; }
      if (el.name === "place" && el.value.trim() && !state.show_place) { state.show_place = true; field("show_place").checked = true; }
    }
    root.classList.toggle("no-date", !state.show_date); root.classList.toggle("no-place", !state.show_place);
    save(); redraw();
  });
  root.addEventListener("change", function (e) {
    var el = e.target;
    if (el.name === "date" && el.value && !state.show_date) { state.show_date = true; field("show_date").checked = true; }
    if (el.tagName === "SELECT" || el.name === "date") { state[el.name] = el.value; save(); redraw(); }
  });
  root.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("button"); if (!b || !root.contains(b)) return;
    if (b.hasAttribute("data-color")) { state.color = b.getAttribute("data-color"); toForm(); save(); draw(false); }
    else if (b.hasAttribute("data-bg")) { state.bg = b.getAttribute("data-bg"); toForm(); save(); }
    else if (b.hasAttribute("data-shuffle")) { Object.keys(state.v).forEach(function (k) { state.v[k]++; }); save(); draw(true); }
    else if (b.hasAttribute("data-next")) { var key = b.closest("[data-card]").getAttribute("data-card"); state.v[key]++; save(); draw(true, key); }
    else if (b.hasAttribute("data-couple")) {
      state.a = b.getAttribute("data-a"); state.b = b.getAttribute("data-b");
      var d = b.getAttribute("data-date"); if (d) { state.date = d; state.show_date = true; }
      toForm(); save(); draw(true);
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
    var used = Object.keys(FONTS).filter(function (f) { return svg.indexOf('font-family="' + f + '"') >= 0; });
    return Promise.all(used.map(function (f) {
      if (fontData[f]) return Promise.resolve();
      return fetch(FONTS[f], {credentials: "same-origin"}).then(function (r) { return r.arrayBuffer(); })
        .then(function (buf) { fontData[f] = "data:font/woff2;base64," + b64(buf); });
    })).then(function () {
      return "<style>" + used.map(function (f) { return "@font-face{font-family:\"" + f + "\";src:url(" + fontData[f] + ") format(\"woff2\");font-weight:100 900}"; }).join("") + "</style>";
    });
  }
  function fileName(key, ext) {
    var w = words(), n = [w.a, w.b].filter(Boolean).join("-").replace(/[^A-Za-z0-9À-ſ-]+/g, "") || "names";
    return n + "_" + key + "." + ext;
  }
  function save_(blob, name) {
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
      if (kind === "svg") { save_(new Blob([svg], {type: "image/svg+xml"}), fileName(key, "svg")); return; }
      return new Promise(function (res, rej) {
        var img = new Image(), scale = 3840 / W;
        img.onload = function () {
          setTimeout(function () {           // let the embedded fonts settle before drawing
            var c = doc.createElement("canvas"); c.width = W * scale; c.height = H * scale;
            c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
            trim(c).toBlob(function (blob) { if (!blob) return rej(new Error("no image")); save_(blob, fileName(key, "png")); res(); }, "image/png");
          }, 120);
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

  /* ---------------- start: wait for the fonts so measuring is right ---------------- */
  toForm();
  draw(false);
  Promise.all(Object.keys(FONTS).map(function (f) { return doc.fonts.load("400 40px \"" + f + "\"", "AaBb&"); }))
    .then(function () { return doc.fonts.ready; })
    .then(function () { draw(false); })
    .catch(function () { draw(false); });
})();
