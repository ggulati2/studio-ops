/* Addons · Colour first round. The editor drops in an exported teaser / trailer / highlight; it
   never leaves the computer (played from a local blob: URL). We find every shot, read three
   frames of each, group shots of the same scene, then match every shot to one look (the film's
   own, made healthy, or a reference shot the editor picks): each shot's Lumetri Basic
   Correction values are solved until its picture lands on the target, so shots end up alike.
   The preview shows it (with the agency LUT on top); the grade file it downloads is applied in
   Premiere by the Red Wed Grade panel as real, editable Lumetri settings on each clip.
   No inline JS (CSP). */
(function () {
  "use strict";
  var doc = document, root = doc.querySelector("[data-colour]");
  if (!root) return;
  var $ = function (s) { return root.querySelector(s); };
  var csrf = root.getAttribute("data-csrf"), lutUrl = root.getAttribute("data-lut-url");
  var luts = JSON.parse(root.getAttribute("data-luts") || "[]");
  var state = {file: null, dur: 0, shots: [], sel: 0, lut: null, lutName: "", nudge: {strength: 100, warmth: 0, bright: 0, contrast: 0, sat: 0, lutmix: 100}, mood: 30, hero: null, groups: null};
  function say(t, l) { if (window.StudioToast) window.StudioToast(t, {level: l || "info"}); }
  function tc(s) { s = Math.max(0, s); var m = Math.floor(s / 60), x = s - m * 60; return m + ":" + (x < 10 ? "0" : "") + x.toFixed(1); }

  /* ---------------- LUTs (.cube) ---------------- */
  function parseCube(text) {
    var size = 0, min = [0, 0, 0], max = [1, 1, 1], vals = [];
    text.split(/\r?\n/).forEach(function (ln) {
      ln = ln.trim(); if (!ln || ln[0] === "#") return;
      var m;
      if ((m = /^LUT_3D_SIZE\s+(\d+)/i.exec(ln))) size = +m[1];
      else if ((m = /^DOMAIN_MIN\s+(\S+)\s+(\S+)\s+(\S+)/i.exec(ln))) min = [+m[1], +m[2], +m[3]];
      else if ((m = /^DOMAIN_MAX\s+(\S+)\s+(\S+)\s+(\S+)/i.exec(ln))) max = [+m[1], +m[2], +m[3]];
      else if (/^-?[\d.]/.test(ln)) { var p = ln.split(/\s+/); if (p.length >= 3) vals.push(+p[0], +p[1], +p[2]); }
    });
    if (!size || vals.length < size * size * size * 3) throw new Error("That isn't a 3D .cube LUT.");
    return {size: size, min: min, max: max, data: Float32Array.from(vals.slice(0, size * size * size * 3))};
  }
  function lutAt(L, r, g, b) {          // trilinear, red varies fastest
    var n = L.size - 1, d = L.data;
    var x = Math.min(n, Math.max(0, (r - L.min[0]) / (L.max[0] - L.min[0]) * n)),
        y = Math.min(n, Math.max(0, (g - L.min[1]) / (L.max[1] - L.min[1]) * n)),
        z = Math.min(n, Math.max(0, (b - L.min[2]) / (L.max[2] - L.min[2]) * n));
    var x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z), x1 = Math.min(n, x0 + 1), y1 = Math.min(n, y0 + 1), z1 = Math.min(n, z0 + 1);
    var fx = x - x0, fy = y - y0, fz = z - z0, S = L.size, out = [0, 0, 0];
    function at(i, j, k, c) { return d[((k * S + j) * S + i) * 3 + c]; }
    for (var c = 0; c < 3; c++) {
      var c00 = at(x0, y0, z0, c) * (1 - fx) + at(x1, y0, z0, c) * fx, c10 = at(x0, y1, z0, c) * (1 - fx) + at(x1, y1, z0, c) * fx;
      var c01 = at(x0, y0, z1, c) * (1 - fx) + at(x1, y0, z1, c) * fx, c11 = at(x0, y1, z1, c) * (1 - fx) + at(x1, y1, z1, c) * fx;
      out[c] = (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
    }
    return out;
  }
  function fillLutPick() {
    var sel = $("[data-lut-pick]"), keep = sel.value;
    while (sel.options.length > 1) sel.remove(1);
    luts.forEach(function (l) { var o = doc.createElement("option"); o.value = l.id; o.textContent = (l.agency ? l.agency + " · " : "") + l.name; sel.appendChild(o); });
    sel.value = keep;
  }
  fillLutPick();
  $("[data-lut-pick]").addEventListener("change", function () {
    var id = this.value;
    if (!id) { state.lut = null; state.lutName = ""; $("[data-lut-save]").hidden = true; redrawAll(); return; }
    fetch(lutUrl + id + "/", {credentials: "same-origin"}).then(function (r) { return r.text(); }).then(function (t) {
      state.lut = parseCube(t); state.lutName = this.options[this.selectedIndex].textContent;
      $("[data-lut-save]").hidden = true; $("[data-lut-in]").value = ""; redrawAll();
    }.bind(this)).catch(function (e) { say("Couldn't load that look: " + e.message, "error"); });
  });
  var lutText = "";
  $("[data-lut-in]").addEventListener("change", function () {
    var f = this.files[0]; if (!f) return;
    f.text().then(function (t) {
      state.lut = parseCube(t); lutText = t; state.lutName = f.name.replace(/\.cube$/i, "");
      $("[data-lut-pick]").value = ""; $("[data-lut-save]").hidden = false;
      $("[data-lut-name]").textContent = f.name; $("[data-lut-save-name]").value = state.lutName;
      redrawAll(); say("Look loaded: " + f.name, "success");
    }).catch(function (e) { say(e.message, "error"); });
  });
  $("[data-lut-save-btn]").addEventListener("click", function () {
    var fd = new FormData(); fd.append("name", $("[data-lut-save-name]").value); fd.append("agency", $("[data-lut-save-agency]").value); fd.append("data", lutText);
    fetch(lutUrl, {method: "POST", credentials: "same-origin", headers: {"X-CSRFToken": csrf}, body: fd}).then(function (r) { return r.json(); }).then(function (d) {
      if (!d.ok) return say(d.error, "error");
      luts = d.luts; fillLutPick(); $("[data-lut-pick]").value = d.id; $("[data-lut-save]").hidden = true; say(d.messages[0].text, "success");
      state.lutName = $("[data-lut-pick]").options[$("[data-lut-pick]").selectedIndex].textContent;
    });
  });

  /* ---------------- reading the film ---------------- */
  function seek(v, t) { return new Promise(function (res) { var done = false, fin = function () { if (!done) { done = true; res(); } }; v.addEventListener("seeked", fin, {once: true}); setTimeout(fin, 3000); v.currentTime = t; }); }
  function progress(frac, text) { $("[data-progress]").hidden = false; $("[data-bar]").style.width = Math.round(frac * 100) + "%"; if (text) $("[data-status]").textContent = text; }

  async function analyse(file) {
    var v = doc.createElement("video"); v.muted = true; v.preload = "auto"; v.src = URL.createObjectURL(file);
    await new Promise(function (res, rej) { v.onloadedmetadata = res; v.onerror = function () { rej(new Error("This browser can't open that file. Export an H.264 MP4 and try again.")); }; });
    var dur = v.duration; state.dur = dur;
    if (!isFinite(dur) || dur <= 0) throw new Error("Couldn't read the length of that file.");
    if (dur > 25 * 60) throw new Error("That's over 25 minutes. Colour first round is for teasers, trailers and highlights.");
    var step = dur > 600 ? 0.5 : 0.25, n = Math.floor(dur / step);
    var sc = doc.createElement("canvas"); sc.width = 32; sc.height = 18; var sg = sc.getContext("2d", {willReadFrequently: true});
    var sigs = [], prev = null, diffs = [], cols = [], prevCol = null;
    for (var i = 0; i < n; i++) {
      await seek(v, i * step + 0.02);
      sg.drawImage(v, 0, 0, 32, 18);
      var d = sg.getImageData(0, 0, 32, 18).data, blk = new Float32Array(32), m = 0, sd = 0, k, cR = 0, cG = 0, cB = 0;
      for (var pi = 0; pi < d.length; pi += 4) { cR += d[pi]; cG += d[pi + 1]; cB += d[pi + 2]; }
      var col = [cR / 576, cG / 576, cB / 576];
      for (var by = 0; by < 4; by++) for (var bx = 0; bx < 8; bx++) {
        var s = 0, c = 0;
        for (var y = Math.floor(by * 4.5); y < Math.floor((by + 1) * 4.5); y++) for (var x = bx * 4; x < bx * 4 + 4; x++) { var p = (y * 32 + x) * 4; s += 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2]; c++; }
        blk[by * 8 + bx] = s / c;
      }
      for (k = 0; k < 32; k++) m += blk[k]; m /= 32;
      for (k = 0; k < 32; k++) sd += (blk[k] - m) * (blk[k] - m); sd = Math.sqrt(sd / 32) + 4;
      for (k = 0; k < 32; k++) blk[k] = (blk[k] - m) / sd;
      var df = 0; if (prev) { for (k = 0; k < 32; k++) df += Math.abs(blk[k] - prev[k]); df /= 32; }
      // a sudden change of colour or brightness is a cut too (same framing, different shot); fades change slowly
      var dc = prevCol ? Math.max(Math.abs(col[0] - prevCol[0]), Math.abs(col[1] - prevCol[1]), Math.abs(col[2] - prevCol[2])) : 0;
      diffs.push(df); cols.push(dc); prev = blk; prevCol = col; sigs.push(m);
      if (i % 20 === 0) progress(0.05 + 0.6 * i / n, "Finding the shots… " + tc(i * step) + " of " + tc(dur));
    }
    var cuts = [0];
    for (var j = 1; j < n; j++) {
      var jump = cols[j] > 14 && cols[j] > 3 * Math.max(cols[j - 1] || 0, cols[j + 1] || 0, 2);
      if ((diffs[j] > 0.55 || jump) && j * step - cuts[cuts.length - 1] > 0.5) cuts.push(j * step - step / 2);
    }
    cuts.push(dur);
    var shots = [];
    for (var q = 1; q < cuts.length; q++) if (cuts[q] - cuts[q - 1] >= 0.3) shots.push({start: cuts[q - 1], end: cuts[q]});
    var W = 320, H = 180, fc = doc.createElement("canvas"); fc.width = W; fc.height = H; var fg = fc.getContext("2d", {willReadFrequently: true});
    var PW = 96, PH = 54, pc = doc.createElement("canvas"); pc.width = PW; pc.height = PH * 3; var pg = pc.getContext("2d", {willReadFrequently: true});
    for (var si = 0; si < shots.length; si++) {
      var sh = shots[si], len = sh.end - sh.start, at = len > 0.9 ? [0.25, 0.5, 0.75] : [0.5, 0.5, 0.5];
      pg.clearRect(0, 0, PW, PH * 3);
      for (var fi = 0; fi < 3; fi++) {               // three moments of the shot: one odd frame doesn't decide its grade
        if (fi === 0 || at[fi] !== at[fi - 1]) await seek(v, sh.start + len * at[fi]);
        if (fi === 1) { fg.drawImage(v, 0, 0, W, H); sh.img = fg.getImageData(0, 0, W, H); }
        pg.drawImage(v, 0, PH * fi, PW, PH);
      }
      sh.probe = pg.getImageData(0, 0, PW, PH * 3);
      sh.stats = measure(sh.probe);
      sh.sig = signature(sh.probe, PW, PH);
      if (si % 5 === 0) progress(0.65 + 0.3 * si / shots.length, "Measuring shot " + (si + 1) + " of " + shots.length + "…");
    }
    var url = v.src; v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url);
    return shots;
  }

  /* ---------------- measuring a shot ---------------- */
  function measure(img) {
    var d = img.data, N = d.length / 4, hist = new Uint32Array(256), nR = 0, nG = 0, nB = 0, nn = 0, aR = 0, aG = 0, aB = 0, am = 0;
    var skinN = 0, skinCr = 0, skinCb = 0, satSum = 0;
    for (var i = 0; i < N; i++) {
      var r = d[i * 4] / 255, g = d[i * 4 + 1] / 255, b = d[i * 4 + 2] / 255, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      hist[Math.min(255, Math.round(Y * 255))]++;
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      satSum += mx > 0.02 ? (mx - mn) / mx : 0;
      if (Y > 0.15 && Y < 0.9) { aR += r; aG += g; aB += b; am++; }
      var cb = 128 - 37.797 * r - 74.203 * g + 112 * b, cr = 128 + 112 * r - 93.786 * g - 18.214 * b;
      if (Y > 0.2 && Y < 0.92 && cb > 77 && cb < 127 && cr > 133 && cr < 173) { skinN++; skinCr += cr; skinCb += cb; }
    }
    // the cast: first a rough one from all midtones, then the areas that turn grey once it's removed
    // (things that should be grey) tell the real one. Picking "grey" pixels before removing the cast
    // would only find pixels that happen to be grey in the cast picture, and miss the cast.
    var mR = aR / Math.max(1, am), mG = aG / Math.max(1, am), mB = aB / Math.max(1, am), mm = (mR + mG + mB) / 3 || 1;
    var gR = mm / (mR || 1), gG = mm / (mG || 1), gB = mm / (mB || 1);
    for (var j = 0; j < N; j++) {
      var r2 = d[j * 4] / 255, g2 = d[j * 4 + 1] / 255, b2 = d[j * 4 + 2] / 255, Y2 = 0.2126 * r2 + 0.7152 * g2 + 0.0722 * b2;
      if (Y2 <= 0.15 || Y2 >= 0.9) continue;
      var cr2 = r2 * gR, cg2 = g2 * gG, cb2 = b2 * gB;
      if (Math.max(cr2, cg2, cb2) - Math.min(cr2, cg2, cb2) < 0.08) { nR += r2; nG += g2; nB += b2; nn++; }
    }
    function pct(p) { var t = N * p, acc = 0; for (var k = 0; k < 256; k++) { acc += hist[k]; if (acc >= t) return k / 255; } return 1; }
    var useN = nn > N * 0.02;
    var R = useN ? nR / nn * 0.7 + mR * 0.3 : mR, G = useN ? nG / nn * 0.7 + mG * 0.3 : mG, B = useN ? nB / nn * 0.7 + mB * 0.3 : mB;
    var dark = 0; for (var k2 = 0; k2 < 8; k2++) dark += hist[k2];
    var bright = 0; for (var k3 = 250; k3 < 256; k3++) bright += hist[k3];
    return {p1: pct(0.01), p5: pct(0.05), p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), R: R, G: G, B: B, neutral: useN,
            dark: dark / N, bright: bright / N, sat: satSum / N, skin: skinN > N * 0.01 ? {cr: skinCr / skinN, cb: skinCb / skinN, share: skinN / N} : null};
  }

  /* ---------------- matching every shot to one look ----------------
     Each shot gets a target (the film's look, or the hero shot's), and its Lumetri values are
     solved until its picture lands there: same middle brightness, same contrast, same colour on
     neutral things, same saturation. Measured on the result, so shots from different cameras or
     light end up alike. "Keep scene mood" lets whole scenes stay a little darker / warmer. */
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s.length ? s[Math.floor(s.length / 2)] : 0; }
  var KEYS = ["temperature", "tint", "exposure", "contrast", "highlights", "shadows", "whites", "blacks", "saturation"];
  function signature(img, w, h) {        // layout of light and colour, blind to exposure and white balance
    var d = img.data, out = [], bw = w / 8, bh = h / 4;
    for (var f = 0; f < 3; f++) for (var by = 0; by < 4; by++) for (var bx = 0; bx < 8; bx++) {
      var Y = 0, n = 0;
      for (var y = Math.floor(f * h + by * bh); y < Math.floor(f * h + (by + 1) * bh); y += 2) for (var x = Math.floor(bx * bw); x < Math.floor((bx + 1) * bw); x += 2) {
        var p = (y * w + x) * 4; Y += 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2]; n++;
      }
      out.push(Math.log(1 + Y / n));
    }
    var m = out.reduce(function (t, x) { return t + x; }, 0) / out.length, sd = Math.sqrt(out.reduce(function (t, x) { return t + (x - m) * (x - m); }, 0) / out.length) || 1;
    return out.map(function (x) { return (x - m) / sd; });
  }
  function corr(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s / a.length; }
  /* what we steer: computed on the shot's own "should be neutral" pixels (chosen once, from the
     original), so the colour reading moves smoothly as the values change */
  /* Colour is read in linear light as log ratios (blue:red for temperature, green:magenta for
     tint), always on the same pixels of the shot. White balance is a multiplier per channel, so
     the values that move a shot's colour by a given amount are worked out directly (wbFor); a
     few rounds take care of what contrast and saturation do to the colour on top. */
  function masks(img) {                  // midtones; and among them, the things that turn grey once the overall cast is taken out
    var d = img.data, N = d.length / 4, aR = 0, aG = 0, aB = 0, am = 0, i;
    for (i = 0; i < N; i++) { var Y = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]; if (Y > 38 && Y < 230) { aR += d[i * 4]; aG += d[i * 4 + 1]; aB += d[i * 4 + 2]; am++; } }
    var mm = (aR + aG + aB) / 3 / Math.max(1, am), gR = mm / (aR / Math.max(1, am) || 1), gG = mm / (aG / Math.max(1, am) || 1), gB = mm / (aB / Math.max(1, am) || 1), grey = [], mid = [];
    for (i = 0; i < N; i++) {
      var r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], Y2 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (Y2 <= 12 || Y2 >= 243) continue;
      mid.push(i);
      if (Y2 <= 38 || Y2 >= 230) continue;
      var cr = r * gR, cg = g * gG, cb = b * gB;
      if (Math.max(cr, cg, cb) - Math.min(cr, cg, cb) < 20) grey.push(i);
    }
    return {mid: mid.length > N * 0.05 ? mid : null, grey: grey.length > N * 0.03 ? grey : null};
  }
  function colour(img, list) {
    if (!list) return {t: 0, g: 0};
    var d = img.data, R = 0, G = 0, B = 0;
    for (var j = 0; j < list.length; j++) { var q = list[j] * 4; R += LIN[d[q]]; G += LIN[d[q + 1]]; B += LIN[d[q + 2]]; }
    R = R || 1e-6; G = G || 1e-6; B = B || 1e-6;
    return {t: Math.log(B / R), g: Math.log(G / Math.sqrt(R * B))};
  }
  function look(img) {                   // p50, p5, contrast spread, saturation (of the picture as it would come out)
    var d = img.data, N = d.length / 4, hist = new Uint32Array(64), sat = 0, i;
    for (i = 0; i < N; i++) {
      var r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      hist[(0.2126 * r + 0.7152 * g + 0.0722 * b) >> 2]++; sat += mx > 5 ? (mx - mn) / mx : 0;
    }
    function pct(p) { var t = N * p, acc = 0; for (var k = 0; k < 64; k++) { var h = hist[k]; if (acc + h >= t) return (k + (t - acc) / Math.max(1, h)) / 64; acc += h; } return 1; }
    var p5 = pct(0.05);
    return {p50: pct(0.5), p5: p5, spread: pct(0.95) - p5, sat: sat / N};
  }
  function colourShift(v) {              // what these temperature / tint values do to the log ratios (as render() applies them)
    var wt = v.temperature * 0.0035, wm = v.tint * 0.003;
    return {t: Math.log((1 - wt) / (1 + wt)), g: Math.log((1 - wm) / Math.sqrt((1 - wt) * (1 + wt)))};
  }
  function wbFor(dt, dg) {               // the temperature / tint values that shift the log ratios by dt, dg
    var wt = clamp((1 - Math.exp(dt)) / (1 + Math.exp(dt)), -50 * 0.0035, 50 * 0.0035);
    var wm = clamp(1 - Math.exp(dg) * Math.sqrt(1 - wt * wt), -30 * 0.003, 30 * 0.003);
    return {temperature: wt / 0.0035, tint: wm / 0.003};
  }
  function scenes(shots) {               // shots of the same moment: the same layout (any exposure or colour), or the same light and colour
    var groups = [];
    shots.forEach(function (sh) {
      var best = null, bs = 0;
      groups.forEach(function (gp) {
        var c = gp.list.reduce(function (t, o) { return t + corr(o.sig, sh.sig); }, 0) / gp.list.length, o = gp.list[0].in, x = sh.in;
        var near = Math.abs(o.p50 - x.p50) < 0.05 && Math.abs(o.nt - x.nt) < 0.11 && Math.abs(o.ng - x.ng) < 0.066 && Math.abs(o.sat - x.sat) < 0.05 && Math.abs(o.spread - x.spread) < 0.08;
        var score = c > 0.82 ? c : near ? 0.81 : 0;
        if (score > bs) { bs = score; best = gp; }
      });
      if (best) best.list.push(sh); else groups.push({list: [sh]});
    });
    groups.forEach(function (gp, i) {
      gp.list.forEach(function (sh) { sh.group = i; });
      gp.in = {}; ["p50", "p5", "spread", "t", "g", "nt", "ng", "sat"].forEach(function (k) { gp.in[k] = median(gp.list.map(function (sh) { return sh.in[k]; })); });
    });
    return groups;
  }
  function tones(sh) {                   // highlight / shadow recovery from the original, smooth (no jumps between similar shots)
    var s = sh.stats;
    return {highlights: -clamp((s.p99 - 0.92) * 500, 0, 45), whites: -clamp(s.bright * 800, 0, 30), shadows: clamp((s.dark - 0.02) * 250, 0, 25), blacks: 0};
  }
  var PROBE_OUT = {};
  function measureWith(sh, v) {
    var o = PROBE_OUT[sh.probe.width + "x" + sh.probe.height] || (PROBE_OUT[sh.probe.width + "x" + sh.probe.height] = new ImageData(sh.probe.width, sh.probe.height));
    render(sh.probe, v, o, true);
    var m = look(o), mc = colour(o, sh.masks.mid), gc = colour(o, sh.masks.grey || sh.masks.mid);
    m.t = mc.t; m.g = mc.g; m.nt = gc.t; m.ng = gc.g;       // colour as it finally comes out (contrast and saturation move it a little too)
    return m;
  }
  var STEER = [["exposure", "p50", 0.15, -1.5, 1.5], ["contrast", "spread", 6, -30, 35], ["blacks", "p5", 8, -30, 30], ["saturation", "sat", 8, 65, 140]];
  function solve(sh, tgt) {
    var wb = wbFor(tgt.t - sh.in.t, tgt.g - sh.in.g);
    var v = {temperature: wb.temperature, tint: wb.tint, exposure: 0, contrast: 0, saturation: 100}, tn = tones(sh);
    Object.keys(tn).forEach(function (k) { v[k] = tn[k]; });
    for (var it = 0; it < 4; it++) {
      STEER.forEach(function (st) {
        var key = st[0], mk = st[1], h = st[2];
        var f0 = measureWith(sh, v)[mk];
        v[key] += h; var f1 = measureWith(sh, v)[mk]; v[key] -= h;
        var slope = (f1 - f0) / h;
        if (Math.abs(slope) < 1e-6) return;
        v[key] = clamp(v[key] + clamp((tgt[mk] - f0) / slope, -(st[4] - st[3]) / 3, (st[4] - st[3]) / 3) * 0.9, st[3], st[4]);
      });
      var out = measureWith(sh, v), cs = colourShift(v), w2 = wbFor(cs.t + (tgt.t - out.t), cs.g + (tgt.g - out.g));
      v.temperature = w2.temperature; v.tint = w2.tint;
    }
    return v;
  }
  function aim(shots, groups, hero) {     // each shot's target
    var mood = state.mood / 100, film = {}, ref, from, hs = hero && groups[hero.group];
    ["p50", "p5", "spread", "nt", "ng", "sat"].forEach(function (k) { film[k] = median(shots.map(function (sh) { return sh.in[k]; })); });
    if (hero) { ref = measureWith(hero, hero.base); from = hs.in; }
    else {
      from = film;
      ref = {                                          // a healthy version of the film's own look
        p50: clamp(0.43 * 0.6 + film.p50 * 0.4, 0.34, 0.48),
        p5: clamp(0.06 * 0.5 + film.p5 * 0.5, 0.03, 0.1),
        spread: clamp(0.72 * 0.6 + film.spread * 0.4, 0.6, 0.82),
        nt: film.nt - (film.nt - clamp(film.nt, -0.66, 0.05)) * 0.5,   // keep the film's warmth; only half-correct a film that is clearly too blue / orange
        ng: film.ng - (film.ng - clamp(film.ng, -0.09, 0.066)) * 0.5,
        sat: clamp(0.3 * 0.5 + film.sat * 0.5, 0.2, 0.42)};
    }
    var rel = function (k, lo) { return function (sc) { return Math.pow(Math.max(lo, sc[k]) / Math.max(lo, from[k]), mood * 0.6); }; };
    groups.forEach(function (gp) {
      var sc = gp.in, tr = clamp(sc.p50 / 0.25, 0.35, 1);
      if (hero && gp === hs) gp.aim = {t: ref.t, g: ref.g};    // the hero's own scene: exactly the hero's colour
      else {
        // how far the scene's neutrals should move (all of it, or part in dark scenes), applied to the scene as a whole.
        // Warm décor or a red stage isn't a cast: a scene moves a limited way, and less when little in it is truly grey.
        var wantT = ref.nt + (sc.nt - from.nt) * mood, wantG = ref.ng + (sc.ng - from.ng) * mood;
        var sure = gp.list.filter(function (sh) { return sh.masks.grey; }).length / gp.list.length * 0.5 + 0.5;
        gp.aim = {t: sc.t + clamp((wantT - sc.nt) * tr * sure, -0.45, 0.45), g: sc.g + clamp((wantG - sc.ng) * tr * sure, -0.15, 0.15)};
      }
      gp.aim.p50 = clamp(ref.p50 * rel("p50", 0.02)(sc), 0.18, 0.55);
      gp.aim.p5 = clamp(ref.p5 * rel("p5", 0.01)(sc), 0.0, 0.16);
      gp.aim.spread = clamp(ref.spread * rel("spread", 0.05)(sc), 0.45, 0.9);
      gp.aim.sat = clamp(ref.sat * rel("sat", 0.03)(sc), 0.12, 0.5);
      var sk = gp.list.map(function (sh) { return sh.stats.skin && sh.stats.skin.cr; }).filter(Boolean);
      if (sk.length && median(sk) > 160) gp.aim.t += (median(sk) - 160) * 0.009;   // skin far too orange / red
    });
    shots.forEach(function (sh) {
      var a = groups[sh.group].aim, tr = clamp(sh.stats.p50 / 0.2, 0.4, 1);         // a very dark frame: its colour reading is shaky
      sh.target = {p50: a.p50, p5: a.p5, spread: a.spread, sat: a.sat, t: sh.in.t + (a.t - sh.in.t) * tr, g: sh.in.g + (a.g - sh.in.g) * tr};
    });
  }
  function grade(hero) {
    var shots = state.shots;
    shots.forEach(function (sh) {
      if (sh.in) return;
      sh.masks = masks(sh.probe);
      var all = look(sh.probe), mc = colour(sh.probe, sh.masks.mid), gc = colour(sh.probe, sh.masks.grey || sh.masks.mid);
      all.t = mc.t; all.g = mc.g; all.nt = gc.t; all.ng = gc.g; sh.in = all;
    });
    var groups = state.groups || (state.groups = scenes(shots));
    aim(shots, groups, hero);
    shots.forEach(function (sh) { if (sh !== hero) sh.base = solve(sh, sh.target); });
    // shots of one scene first match each other: where some couldn't reach the aim (a value at its
    // limit), the scene aims at what all of them reached instead, and they're solved again
    groups.forEach(function (gp) {
      var list = gp.list.filter(function (sh) { return sh !== hero; });
      if (gp.list.length < 2 || !list.length) return;
      var got = gp.list.map(function (sh) { return measureWith(sh, sh.base); }), aim = {};
      ["p50", "p5", "spread", "sat", "t", "g"].forEach(function (k) {
        aim[k] = hero && hero.group === gp.list[0].group ? got[gp.list.indexOf(hero)][k] : median(got.map(function (x) { return x[k]; }));
      });
      var off = gp.list.some(function (sh, i) { return Math.abs(got[i].t - aim.t) > 0.03 || Math.abs(got[i].g - aim.g) > 0.02 || Math.abs(got[i].p50 - aim.p50) > 0.01 || Math.abs(got[i].sat - aim.sat) > 0.015; });
      if (off) list.forEach(function (sh) { sh.target = aim; sh.base = solve(sh, aim); });
    });
    return groups.length;
  }
  function final(sh) {                   // the values for this shot after the nudges
    var nd = state.nudge, k = nd.strength / 100, v = {};
    KEYS.forEach(function (key) { v[key] = key === "saturation" ? 100 + (sh.base.saturation - 100) * k : sh.base[key] * k; });
    v.temperature += nd.warmth; v.exposure += nd.bright / 50; v.contrast += nd.contrast; v.saturation += nd.sat;
    var R = {temperature: [-100, 100], tint: [-100, 100], exposure: [-4, 4], contrast: [-100, 100], highlights: [-100, 100], shadows: [-100, 100], whites: [-100, 100], blacks: [-100, 100], saturation: [0, 200]};
    KEYS.forEach(function (key) { v[key] = Math.round(clamp(v[key], R[key][0], R[key][1]) * (key === "exposure" ? 10 : 1)) / (key === "exposure" ? 10 : 1); });
    return v;
  }

  /* ---------------- preview (an approximation of Lumetri, then the LUT) ---------------- */
  var LIN = new Float32Array(256); for (var i0 = 0; i0 < 256; i0++) LIN[i0] = Math.pow(i0 / 255, 2.2);
  function sm(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function tone(x, v) {
    x = (x - 0.5) * (1 + v.contrast / 100 * 0.6) + 0.5;
    x += v.highlights / 100 * 0.22 * sm(0.45, 1, x);
    x += v.shadows / 100 * 0.22 * (1 - sm(0, 0.55, x));
    x += v.whites / 100 * 0.12 * sm(0.7, 1, x);
    x += v.blacks / 100 * 0.12 * (1 - sm(0, 0.3, x));
    return x;
  }
  function render(src, v, out, noLut) {
    var d = src.data, o = out.data, N = d.length / 4, ek = Math.pow(2, v.exposure), wt = v.temperature * 0.0035, wm = v.tint * 0.003;
    var gr = ek * (1 + wt), gg = ek * (1 - wm), gb = ek * (1 - wt), sat = v.saturation / 100, L = noLut ? null : state.lut, mix = state.nudge.lutmix / 100;
    for (var i = 0; i < N; i++) {
      var r = Math.pow(Math.min(1, LIN[d[i * 4]] * gr), 1 / 2.2), g = Math.pow(Math.min(1, LIN[d[i * 4 + 1]] * gg), 1 / 2.2), b = Math.pow(Math.min(1, LIN[d[i * 4 + 2]] * gb), 1 / 2.2);
      r = tone(r, v); g = tone(g, v); b = tone(b, v);
      var Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = clamp(Y + (r - Y) * sat, 0, 1); g = clamp(Y + (g - Y) * sat, 0, 1); b = clamp(Y + (b - Y) * sat, 0, 1);
      if (L && mix > 0) { var q = lutAt(L, r, g, b); r = r + (q[0] - r) * mix; g = g + (q[1] - g) * mix; b = b + (q[2] - b) * mix; }
      o[i * 4] = r * 255; o[i * 4 + 1] = g * 255; o[i * 4 + 2] = b * 255; o[i * 4 + 3] = 255;
    }
    return out;
  }
  var COLORS = ["#e4572e", "#17bebb", "#ffc914", "#76b041", "#9b5de5", "#f15bb5", "#00bbf9", "#fee440", "#c9ada7", "#8ac926"];
  function drawThumb(sh) {
    var c = sh.thumb, g = c.getContext("2d"), out = g.createImageData(sh.img.width, sh.img.height);
    g.putImageData(sh.skip ? sh.img : render(sh.img, final(sh), out), 0, 0);
  }
  function drawMain() {
    var sh = state.shots[state.sel]; if (!sh) return;
    var a = $("[data-after]"), b = $("[data-before]");
    a.width = b.width = sh.img.width; a.height = b.height = sh.img.height;
    b.getContext("2d").putImageData(sh.img, 0, 0);
    var g = a.getContext("2d"); g.putImageData(sh.skip ? sh.img : render(sh.img, final(sh), g.createImageData(sh.img.width, sh.img.height)), 0, 0);
    var v = final(sh), lab = {temperature: "Temperature", tint: "Tint", exposure: "Exposure", contrast: "Contrast", highlights: "Highlights", shadows: "Shadows", whites: "Whites", blacks: "Blacks", saturation: "Saturation"};
    $("[data-values]").innerHTML = "<span>Shot " + (state.sel + 1) + " · " + tc(sh.start) + "–" + tc(sh.end) + "</span>" + KEYS.map(function (k) {
      var x = v[k]; return "<span>" + lab[k] + " <b>" + (k === "saturation" ? x : (x > 0 ? "+" : "") + x) + "</b></span>"; }).join("") + (sh.skip ? " <span><b>left as it is</b></span>" : "");
  }
  var pending = false;
  function redrawAll() {
    if (pending || !state.shots.length) return; pending = true;
    requestAnimationFrame(function () { pending = false; drawMain(); state.shots.forEach(drawThumb); });
  }
  function buildStrip() {
    var strip = $("[data-strip]"); strip.innerHTML = "";
    state.shots.forEach(function (sh, i) {
      var b = doc.createElement("button"); b.type = "button"; b.className = "cc-shot" + (i === state.sel ? " on" : ""); b.setAttribute("data-shot", i);
      sh.thumb = doc.createElement("canvas"); sh.thumb.width = sh.img.width; sh.thumb.height = sh.img.height;
      var meta = doc.createElement("span"); meta.className = "small";
      meta.innerHTML = '<span><span class="grp" style="background:' + COLORS[sh.group % COLORS.length] + '"></span> ' + tc(sh.start) + '</span><label title="Grade this shot"><input type="checkbox" data-keep="' + i + '"' + (sh.skip ? "" : " checked") + "> grade</label>";
      b.appendChild(sh.thumb); b.appendChild(meta); strip.appendChild(b);
    });
  }
  root.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-shot]");
    if (b && !e.target.closest("label")) { state.sel = +b.getAttribute("data-shot"); Array.prototype.forEach.call(root.querySelectorAll(".cc-shot"), function (x) { x.classList.toggle("on", x === b); }); drawMain(); showHero(); }
    if (e.target.closest("[data-reset]")) { state.nudge = {strength: 100, warmth: 0, bright: 0, contrast: 0, sat: 0, lutmix: 100}; Array.prototype.forEach.call(root.querySelectorAll("[data-nudge]"), function (el) { el.value = state.nudge[el.getAttribute("data-nudge")]; showNudge(el); }); redrawAll(); }
  });
  root.addEventListener("change", function (e) {
    var k = e.target.getAttribute && e.target.getAttribute("data-keep");
    if (k != null) { var sh = state.shots[+k]; sh.skip = !e.target.checked; sh.thumb.parentNode.classList.toggle("skip", sh.skip); drawThumb(sh); if (+k === state.sel) drawMain(); }
  });
  function showNudge(el) {
    var k = el.getAttribute("data-nudge"), out = root.querySelector('[data-out="' + k + '"]'), v = +el.value;
    out.textContent = k === "strength" || k === "lutmix" ? v + "%" : (v > 0 ? "+" : "") + v;
  }
  Array.prototype.forEach.call(root.querySelectorAll("[data-nudge]"), function (el) {
    el.addEventListener("input", function () { state.nudge[el.getAttribute("data-nudge")] = +el.value; showNudge(el); redrawAll(); });
  });
  $("[data-split]").addEventListener("input", function () { $("[data-before]").style.clipPath = "inset(0 " + (100 - this.value) + "% 0 0)"; });

  /* ---------------- run ---------------- */
  function summary() {
    $("[data-summary]").textContent = state.shots.length + " shots · " + state.groups.length + " scenes (same colour dot = same scene) · " + tc(state.dur) +
      (state.hero ? " · matched to shot " + (state.shots.indexOf(state.hero) + 1) : " · matched to the film's look");
  }
  function showHero() {
    var h = state.hero, b = $("[data-hero]"), a = $("[data-auto]");
    if (b) b.hidden = !!(h && state.shots[state.sel] === h);
    if (a) a.hidden = !h;
    Array.prototype.forEach.call(root.querySelectorAll(".cc-shot"), function (x) { x.classList.toggle("hero", !!h && state.shots[+x.getAttribute("data-shot")] === h); });
  }
  function regrade() {
    progress(0.5, "Matching the shots…");
    setTimeout(function () { grade(state.hero); progress(1, "Matched."); summary(); showHero(); redrawAll(); }, 20);
  }
  root.addEventListener("click", function (e) {
    if (!state.shots.length) return;
    if (e.target.closest("[data-hero]")) { state.hero = state.shots[state.sel]; regrade(); say("Every shot now matches shot " + (state.sel + 1) + ". Adjust it with the nudges, then match again if you like.", "success"); }
    if (e.target.closest("[data-auto]")) { state.hero = null; regrade(); }
  });
  var moodT = 0;
  root.addEventListener("input", function (e) {
    if (!e.target.matches || !e.target.matches("[data-mood]")) return;
    state.mood = +e.target.value; root.querySelector('[data-out="mood"]').textContent = e.target.value + "%";
    clearTimeout(moodT); moodT = setTimeout(function () { if (state.shots.length) regrade(); }, 250);
  });
  $("[data-video-in]").addEventListener("change", function () {
    var f = this.files[0]; if (!f) return;
    state.file = f; $("[data-video-name]").textContent = f.name + " · " + Math.round(f.size / 1048576) + " MB";
    $("[data-results]").hidden = true; progress(0.02, "Opening " + f.name + "…");
    state.groups = null; state.hero = null; showHero();
    analyse(f).then(function (shots) {
      state.shots = shots; state.sel = 0;
      progress(0.97, "Matching the shots…");
      return new Promise(function (r) { setTimeout(r, 20); });
    }).then(function () {
      var shots = state.shots, n = grade(null);
      shots.forEach(function (sh) { sh.skip = false; });
      progress(1, "Done: " + shots.length + " shots in " + n + " scenes.");
      summary();
      $("[data-results]").hidden = false; buildStrip(); redrawAll();
    }).catch(function (e) { progress(0, e.message); say(e.message, "error"); });
  });

  /* ---------------- downloads ---------------- */
  function saveBlob(blob, name) { var a = doc.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; doc.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
  $("[data-dl-grade]").addEventListener("click", function () {
    if (!state.shots.length) return;
    var base = (state.file ? state.file.name.replace(/\.[^.]+$/, "") : "film");
    var grade = {tool: "Red Wed Grade", version: 1, made: new Date().toISOString(), source: state.file ? state.file.name : "", duration: Math.round(state.dur * 100) / 100,
                 look: state.lut ? {name: state.lutName, strength: state.nudge.lutmix} : null,
                 shots: state.shots.filter(function (sh) { return !sh.skip; }).map(function (sh) {
                   return {start: Math.round(sh.start * 100) / 100, end: Math.round(sh.end * 100) / 100, scene: sh.group + 1, lumetri: final(sh)}; })};
    saveBlob(new Blob([JSON.stringify(grade, null, 1)], {type: "application/json"}), base + "_grade.json");
    say("Grade file downloaded. In Premiere: Window → Extensions → Red Wed Grade → Apply.", "success");
  });
  $("[data-dl-lut]").addEventListener("click", function () {
    if (!lutText && !$("[data-lut-pick]").value) return;
    var go = function (t) { saveBlob(new Blob([t], {type: "text/plain"}), (state.lutName || "look").replace(/[^\w .-]+/g, "") + ".cube"); };
    if (lutText) go(lutText); else fetch(lutUrl + $("[data-lut-pick]").value + "/", {credentials: "same-origin"}).then(function (r) { return r.text(); }).then(go);
  });
  var mo = new MutationObserver(function () { $("[data-dl-lut]").hidden = !state.lut; });
  mo.observe($("[data-lut-save]"), {attributes: true});
  $("[data-lut-pick]").addEventListener("change", function () { setTimeout(function () { $("[data-dl-lut]").hidden = !state.lut; }, 400); });
  $("[data-lut-in]").addEventListener("change", function () { setTimeout(function () { $("[data-dl-lut]").hidden = !state.lut; }, 400); });
})();
