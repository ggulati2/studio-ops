/* Red Wed Grade 2.2 · the matching engine of the Premiere panel (Premiere only; the colour page
   on the web keeps its own older copy).

   A clip is read from a "probe": five small stills of it stacked (ImageData). prepare() reads it:
   where to look (weights: the middle counts more, black bars and flash / fade stills not at all),
   the light as a curve (seven brightness levels from deep shadow to brightest highlight), colour
   (linear log ratios on midtones, on things that should be grey, and on skin), saturation.
   grade() finds the scenes, gives every clip a target (a look option, or a reference clip, with a
   little of each scene's own mood) and solve() works out the clip's Lumetri Basic Correction
   values together until the model of Lumetri (render) lands on it. In Premiere the panel then
   measures what real Lumetri made of it: calibrate() (how strongly Lumetri acts, all clips),
   residual() (what each clip did differently), secant() (a clip seen twice: its own response).
   Plain ES5, no DOM except ImageData. */
(function (global) {
  "use strict";
  var KEYS = ["temperature", "tint", "exposure", "contrast", "highlights", "shadows", "whites", "blacks", "saturation"];
  function identity() { return {temperature: 0, tint: 0, exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, saturation: 100}; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s.length ? s[Math.floor(s.length / 2)] : 0; }

  /* ---------------- LUTs (for the moodboard preview) ---------------- */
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

  /* ---------------- the model of Lumetri Basic Correction ---------------- */
  var LIN = new Float32Array(256); for (var i0 = 0; i0 < 256; i0++) LIN[i0] = Math.pow(i0 / 255, 2.2);
  var GAM = new Float32Array(4097); for (var i1 = 0; i1 <= 4096; i1++) GAM[i1] = Math.pow(i1 / 4096, 1 / 2.2);
  function gam(x) { return x >= 1 ? 1 : GAM[(x * 4096) | 0]; }
  function sm(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function tone(x, v) {
    x = (x - 0.5) * (1 + v.contrast / 100 * 0.6) + 0.5;
    x += v.highlights / 100 * 0.22 * sm(0.45, 1, x);
    x += v.shadows / 100 * 0.22 * (1 - sm(0, 0.55, x));
    x += v.whites / 100 * 0.12 * sm(0.7, 1, x);
    x += v.blacks / 100 * 0.12 * (1 - sm(0, 0.3, x));
    return x;
  }
  /* ---------------- Lumetri as measured in this Premiere (learn) ----------------
     A slider moved a known amount on one clip, a still before and after: for every input level and
     channel, what came out. That's the slider's real curve; the model then uses these curves
     (scaled with the value, one after the other in Lumetri's order) instead of the guessed one. */
  var CAL = null, CAL_ORDER = ["temperature", "tint", "exposure", "contrast", "highlights", "shadows", "whites", "blacks"];
  var LEARN = [["exposure", 1], ["exposure", -1], ["contrast", 50], ["contrast", -50], ["highlights", 50], ["highlights", -50],
               ["shadows", 50], ["shadows", -50], ["whites", 50], ["whites", -50], ["blacks", 50], ["blacks", -50],
               ["temperature", 40], ["temperature", -40], ["tint", 40], ["tint", -40], ["saturation", 150]];
  /* pooled (2.5.3, the tone sliders): one curve from all three channels, used for each of them. Read per
     channel, a level that is rare in one channel (little blue in warm footage) was filled in by guessing,
     so Exposure or Shadows were "learnt" as also shifting the colour; the solver then fought that with
     Temperature / Tint, and real Lumetri came out bluer and more magenta. Temperature / Tint stay per channel. */
  /* gain (2.5.3, Temperature / Tint): white balance is a multiplier per channel, so it is learnt as one gain
     per channel fitted over all the pixels (no level-by-level guessing where warm footage has little blue),
     then written as a curve so the rest of the model is unchanged. */
  function learnGain(img0, img1) {
    var a = img0.data, b = img1.data, out = [];
    for (var c = 0; c < 3; c++) {
      var num = 0, den = 0;
      for (var i = 0; i < a.length; i += 4) { var x = a[i + c], y = b[i + c]; if (x > 8 && x < 240 && y < 250) { num += x * y; den += x * x; } }
      var k = den ? num / den : 1, d = [];
      for (var l = 0; l < 256; l++) d.push(Math.round((Math.min(255, l * k) - l) / 255 * 10000) / 10000);
      out.push(d);
    }
    return out;
  }
  function learnCurve(img0, img1, pooled) {   // mean output for each input level (as a change), gaps filled, smoothed
    if (pooled === "gain") return learnGain(img0, img1);
    var a = img0.data, b = img1.data, out = [];
    for (var c = 0; c < 3; c++) {
      if (pooled && c > 0) { out.push(out[0].slice()); continue; }
      var sum = new Float64Array(256), n = new Float64Array(256), d = new Float32Array(256), i;
      for (i = 0; i < a.length; i += 4) {
        if (pooled) { for (var cc = 0; cc < 3; cc++) { sum[a[i + cc]] += b[i + cc]; n[a[i + cc]]++; } }
        else { sum[a[i + c]] += b[i + c]; n[a[i + c]]++; }
      }
      var known = [];
      for (i = 0; i < 256; i++) if (n[i] >= 2) { d[i] = (sum[i] / n[i] - i) / 255; known.push(i); }
      if (!known.length) { out.push(Array.prototype.slice.call(d)); continue; }
      for (i = 0; i < 256; i++) {
        if (n[i] >= 2) continue;
        var lo = -1, hi = -1;
        for (var j = 0; j < known.length; j++) { if (known[j] < i) lo = known[j]; else { hi = known[j]; break; } }
        d[i] = lo < 0 ? d[hi] : hi < 0 ? d[lo] : d[lo] + (d[hi] - d[lo]) * (i - lo) / (hi - lo);
      }
      var sm2 = new Float32Array(256);
      for (i = 0; i < 256; i++) { var t = 0, m = 0; for (var k = Math.max(0, i - 3); k <= Math.min(255, i + 3); k++) { t += d[k]; m++; } sm2[i] = t / m; }
      out.push(Array.prototype.map.call(sm2, function (x) { return Math.round(x * 10000) / 10000; }));
    }
    return out;
  }
  function learnSat(img0, img1, value) { // how much the colour (distance from grey) grows per step of Saturation
    var a = img0.data, b = img1.data, num = 0, den = 0;
    for (var i = 0; i < a.length; i += 4) {
      var Y0 = luma(a, i), Y1 = luma(b, i);
      for (var c = 0; c < 3; c++) { var x0 = a[i + c] - Y0, x1 = b[i + c] - Y1; if (Math.abs(x0) > 6 && b[i + c] > 3 && b[i + c] < 252) { num += x1 * x0; den += x0 * x0; } }
    }
    var f = den ? num / den : 1;
    return clamp((f - 1) / ((value - 100) / 100), 0.2, 3);
  }
  /* stills: {base: ImageData at neutral, [slider, value, ImageData], …} → the calibration */
  function learn(base, shots) {
    var cal = {sliders: {}, sat: 1};
    shots.forEach(function (x) {
      if (x[0] === "saturation") { cal.sat = learnSat(base, x[2], x[1]); return; }
      var sl = cal.sliders[x[0]] || (cal.sliders[x[0]] = {});
      sl[x[1] > 0 ? "pos" : "neg"] = {v: Math.abs(x[1]), d: learnCurve(base, x[2], x[0] === "temperature" || x[0] === "tint" ? "gain" : true)};
    });
    cal.ok = learnOk(cal);
    return cal;
  }
  /* is what was learnt believable? Exposure +1 must brighten the mids clearly (−1 darken them), and
     every slider must have changed the picture. If not (a still that didn't update, a clip that hides
     the change), the built-in model is used instead: a slider "learnt" as doing nothing would be
     pushed to its limit. */
  function midMove(side) {
    var t = 0, n = 0;
    side.d.forEach(function (ch) { for (var i = 50; i <= 200; i++) { t += ch[i]; n++; } });
    return t / n;
  }
  function spreadMove(side) {
    var t = 0, n = 0;
    side.d.forEach(function (ch) { for (var i = 20; i <= 235; i++) { t += Math.abs(ch[i]); n++; } });
    return t / n;
  }
  function learnOk(cal) {
    var s = cal.sliders;
    if (!s.exposure || !s.exposure.pos || !s.exposure.neg) return false;
    if (!(midMove(s.exposure.pos) > 0.04 && midMove(s.exposure.neg) < -0.04)) return false;
    for (var k in s) for (var side in s[k]) if (!(spreadMove(s[k][side]) > 0.003)) return false;
    return cal.sat > 0.3 && cal.sat < 2.5;
  }
  function learnSummary(cal) {           // for the report: how much each learnt move changed mids / overall
    var o = {}; if (!cal || !cal.sliders) return o;
    for (var k in cal.sliders) for (var side in cal.sliders[k]) o[k + "_" + side] = [Math.round(midMove(cal.sliders[k][side]) * 1000) / 1000, Math.round(spreadMove(cal.sliders[k][side]) * 1000) / 1000];
    return o;
  }
  function setCalibration(c) { CAL = c && c.sliders && c.ok !== false ? c : null; }
  function calLuts(v) {                  // 3 × 256: what Lumetri makes of each input level with these values
    var luts = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
    for (var c = 0; c < 3; c++) for (var i = 0; i < 256; i++) {
      var x = i / 255;
      for (var s2 = 0; s2 < CAL_ORDER.length; s2++) {
        var key = CAL_ORDER[s2], val = v[key], sl = CAL.sliders[key];
        if (!val || !sl) continue;
        var side = val > 0 ? sl.pos : sl.neg; if (!side) continue;
        var f = x * 255, i0 = Math.max(0, Math.min(254, Math.floor(f))), fr = f - i0, dd = side.d[c];
        x += (dd[i0] + (dd[i0 + 1] - dd[i0]) * fr) * Math.abs(val) / side.v;
        x = clamp(x, 0, 1);
      }
      luts[c][i] = x;
    }
    return luts;
  }
  function renderCal(src, v, out, L, mix) {
    var d = src.data, o = out.data, N = d.length / 4, lu = calLuts(v), k = 1 + CAL.sat * (v.saturation - 100) / 100;
    mix = mix == null ? 1 : mix;
    for (var i = 0; i < N; i++) {
      var r = lu[0][d[i * 4]], g = lu[1][d[i * 4 + 1]], b = lu[2][d[i * 4 + 2]], Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = clamp(Y + (r - Y) * k, 0, 1); g = clamp(Y + (g - Y) * k, 0, 1); b = clamp(Y + (b - Y) * k, 0, 1);
      if (L && mix > 0) { var q = lutAt(L, r, g, b); r = r + (q[0] - r) * mix; g = g + (q[1] - g) * mix; b = b + (q[2] - b) * mix; }
      o[i * 4] = r * 255; o[i * 4 + 1] = g * 255; o[i * 4 + 2] = b * 255; o[i * 4 + 3] = 255;
    }
    return out;
  }
  function render(src, v, out, L, mix) {
    if (CAL) return renderCal(src, v, out, L, mix);
    var d = src.data, o = out.data, N = d.length / 4, ek = Math.pow(2, v.exposure), wt = v.temperature * 0.0035, wm = v.tint * 0.003;
    var gr = ek * (1 + wt), gg = ek * (1 - wm), gb = ek * (1 - wt), sat = v.saturation / 100;
    mix = mix == null ? 1 : mix;
    for (var i = 0; i < N; i++) {
      var r = tone(gam(LIN[d[i * 4]] * gr), v), g = tone(gam(LIN[d[i * 4 + 1]] * gg), v), b = tone(gam(LIN[d[i * 4 + 2]] * gb), v);
      var Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = clamp(Y + (r - Y) * sat, 0, 1); g = clamp(Y + (g - Y) * sat, 0, 1); b = clamp(Y + (b - Y) * sat, 0, 1);
      if (L && mix > 0) { var q = lutAt(L, r, g, b); r = r + (q[0] - r) * mix; g = g + (q[1] - g) * mix; b = b + (q[2] - b) * mix; }
      o[i * 4] = r * 255; o[i * 4 + 1] = g * 255; o[i * 4 + 2] = b * 255; o[i * 4 + 3] = 255;
    }
    return out;
  }
  function colourShift(v) {              // what these temperature / tint values do to the log ratios (as render() applies them)
    var wt = v.temperature * 0.0035, wm = v.tint * 0.003;
    return {t: Math.log((1 - wt) / (1 + wt)), g: Math.log((1 - wm) / Math.sqrt((1 - wt) * (1 + wt)))};
  }
  var WB = {t: 100, g: 100};
  function wbFor(dt, dg) {               // the temperature / tint values that shift the log ratios by dt, dg
    var wt = clamp((1 - Math.exp(dt)) / (1 + Math.exp(dt)), -WB.t * 0.0035, WB.t * 0.0035);
    var wm = clamp(1 - Math.exp(dg) * Math.sqrt(1 - wt * wt), -WB.g * 0.003, WB.g * 0.003);
    return {temperature: wt / 0.0035, tint: wm / 0.003};
  }

  /* ---------------- seeing a clip ---------------- */
  var QS = [0.02, 0.10, 0.25, 0.50, 0.75, 0.90, 0.98], QK = ["q02", "q10", "q25", "q50", "q75", "q90", "q98"];
  var MKEYS = QK.concat(["sat", "t", "g"]);
  function luma(d, p) { return 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2]; }
  /* where to look: 0 for black bars (letterbox / pillarbox) and for stills on a flash or a fade,
     otherwise more in the middle of the frame (where the subject usually is) than at the edges */
  function weights(img, w, h, k) {
    var d = img.data, W = new Float32Array(w * h * k), fm = [], f, x, y;
    for (f = 0; f < k; f++) { var s = 0; for (var p = f * w * h; p < (f + 1) * w * h; p++) s += luma(d, p * 4); fm.push(s / (w * h) / 255); }
    var mm = median(fm), okF = fm.map(function (m) { return k < 3 || Math.abs(m - mm) < 0.15; });
    function rowDark(yy) { for (var ff = 0; ff < k; ff++) for (var xx = 0; xx < w; xx++) if (luma(d, ((ff * h + yy) * w + xx) * 4) > 10) return false; return true; }
    function colDark(xx) { for (var ff = 0; ff < k; ff++) for (var yy = 0; yy < h; yy++) if (luma(d, ((ff * h + yy) * w + xx) * 4) > 10) return false; return true; }
    var top = 0, bot = 0, lef = 0, rig = 0;
    while (top < h * 0.2 && rowDark(top)) top++;
    while (bot < h * 0.2 && rowDark(h - 1 - bot)) bot++;
    while (lef < w * 0.2 && colDark(lef)) lef++;
    while (rig < w * 0.2 && colDark(w - 1 - rig)) rig++;
    if (top + bot > h * 0.35 && mm < 0.05) top = bot = 0;           // a black frame, not bars
    var iw = w - lef - rig, ih = h - top - bot, any = 0;
    for (f = 0; f < k; f++) for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var i = (f * h + y) * w + x;
      if (!okF[f] || y < top || y >= h - bot || x < lef || x >= w - rig) continue;
      var dx = ((x - lef) / iw - 0.5) * 2, dy = ((y - top) / ih - 0.5) * 2;
      W[i] = 1 - 0.5 * Math.min(1, (dx * dx + dy * dy) / 2); any++;
    }
    if (!any) for (var j = 0; j < W.length; j++) W[j] = 1;
    return {W: W, bars: top + bot + lef + rig > 0, dropped: okF.filter(function (o) { return !o; }).length};
  }
  function masks(img, W) {               // midtones; things that turn grey once the overall cast is out; skin
    var d = img.data, N = d.length / 4, aR = 0, aG = 0, aB = 0, am = 0, i, tot = 0;
    for (i = 0; i < N; i++) { if (!W[i]) continue; tot++; var Y = luma(d, i * 4); if (Y > 38 && Y < 230) { aR += d[i * 4]; aG += d[i * 4 + 1]; aB += d[i * 4 + 2]; am++; } }
    var mm = (aR + aG + aB) / 3 / Math.max(1, am), gR = mm / (aR / Math.max(1, am) || 1), gG = mm / (aG / Math.max(1, am) || 1), gB = mm / (aB / Math.max(1, am) || 1);
    var grey = [], mid = [], skin = [];
    for (i = 0; i < N; i++) {
      if (!W[i]) continue;
      var r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], Y2 = luma(d, i * 4);
      if (Y2 <= 12 || Y2 >= 243) continue;
      mid.push(i);
      var cb = 128 - 0.1482 * r - 0.291 * g + 0.4392 * b, cr = 128 + 0.4392 * r - 0.3678 * g - 0.0714 * b;
      if (Y2 > 50 && Y2 < 235 && cb > 77 && cb < 127 && cr > 133 && cr < 173) skin.push(i);
      if (Y2 <= 38 || Y2 >= 230) continue;
      var c1 = r * gR, c2 = g * gG, c3 = b * gB;
      if (Math.max(c1, c2, c3) - Math.min(c1, c2, c3) < 20) grey.push(i);
    }
    tot = Math.max(1, tot);
    return {mid: mid.length > tot * 0.05 ? mid : null, grey: grey.length > tot * 0.03 ? grey : null, skin: skin.length > tot * 0.06 ? skin : null};
  }
  function colour(img, list) {
    if (!list) return null;
    var d = img.data, R = 0, G = 0, B = 0;
    for (var j = 0; j < list.length; j++) { var q = list[j] * 4; R += LIN[d[q]]; G += LIN[d[q + 1]]; B += LIN[d[q + 2]]; }
    R = R || 1e-6; G = G || 1e-6; B = B || 1e-6;
    return {t: Math.log(B / R), g: Math.log(G / Math.sqrt(R * B))};
  }
  function look(img, W) {                // the light as a curve (7 levels) and saturation, weighted
    var d = img.data, N = d.length / 4, hist = new Float64Array(256), tot = 0, sat = 0, sw = 0;
    for (var i = 0; i < N; i++) {
      var w = W[i]; if (!w) continue;
      var r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      hist[Math.min(255, luma(d, i * 4) | 0)] += w; tot += w;
      if (mx > 5) sat += (mx - mn) / mx * w; sw += w;
    }
    var out = {sat: sat / Math.max(1e-6, sw)}, acc = 0, k = 0;
    QS.forEach(function (p, qi) {
      var t = tot * p;
      while (k < 255 && acc + hist[k] < t) { acc += hist[k]; k++; }
      out[QK[qi]] = (k + (t - acc) / Math.max(1e-6, hist[k])) / 255;
    });
    return out;
  }
  function measureImg(view, img) {
    var m = look(img, view.W), mc = colour(img, view.masks.mid) || {t: 0, g: 0}, gc = colour(img, view.masks.grey || view.masks.mid) || mc, sk = colour(img, view.masks.skin);
    m.t = mc.t; m.g = mc.g; m.nt = gc.t; m.ng = gc.g;
    if (sk) { m.st = sk.t; m.sg = sk.g; }
    return m;
  }
  function signature(img, w, h, k) {     // layout of light, blind to exposure and white balance (to find the scenes)
    var d = img.data, out = [], bw = w / 8, bh = h / 4;
    for (var f = 0; f < k; f++) for (var by = 0; by < 4; by++) for (var bx = 0; bx < 8; bx++) {
      var Y = 0, n = 0;
      for (var y = Math.floor(f * h + by * bh); y < Math.floor(f * h + (by + 1) * bh); y += 2) for (var x = Math.floor(bx * bw); x < Math.floor((bx + 1) * bw); x += 2) { Y += luma(d, (y * w + x) * 4); n++; }
      out.push(Math.log(1 + Y / n));
    }
    var m = out.reduce(function (t, x) { return t + x; }, 0) / out.length, sd = Math.sqrt(out.reduce(function (t, x) { return t + (x - m) * (x - m); }, 0) / out.length) || 1;
    return out.map(function (x) { return (x - m) / sd; });
  }
  function corr(a, b) { var s = 0, n = Math.min(a.length, b.length); for (var i = 0; i < n; i++) s += a[i] * b[i]; return s / n; }
  function shrink(img, w, h) {           // every other pixel: the solver works on a quarter of the probe
    var w2 = w >> 1, h2 = h >> 1, o = new ImageData(w2, h2), d = img.data, od = o.data;
    for (var y = 0; y < h2; y++) for (var x = 0; x < w2; x++) { var p = ((y * 2) * w + x * 2) * 4, q = (y * w2 + x) * 4; od[q] = d[p]; od[q + 1] = d[p + 1]; od[q + 2] = d[p + 2]; od[q + 3] = 255; }
    return o;
  }
  /* read a clip's probe (k stills of w × h stacked) */
  function prepare(sh, w, h, k) {
    var wf = weights(sh.probe, w, h, k);
    sh.k = k; sh.full = {W: wf.W, masks: masks(sh.probe, wf.W)};
    var sp = shrink(sh.probe, w, h * k), ws = weights(sp, w >> 1, h >> 1, k);    // h is even, so each still stays whole
    sh.small = {img: sp, W: ws.W, masks: masks(sp, ws.W)};
    sh.sig = signature(sh.probe, w, h, k);
    sh.in = measureImg(sh.small, sp);
    sh.bars = wf.bars; sh.dropped = wf.dropped;
    // log footage (S-Log, V-Log, C-Log … with no Input LUT): very flat, grey shadows, little colour
    sh.logLike = sh.in.q98 - sh.in.q02 < 0.55 && sh.in.q02 > 0.07 && sh.in.sat < 0.22;
    return sh;
  }

  var OUT = {};
  function measureWith(sh, v) {
    var s = sh.small.img, key = s.width + "x" + s.height, o = OUT[key] || (OUT[key] = new ImageData(s.width, s.height));
    render(s, v, o);
    return measureImg(sh.small, o);
  }
  function realLook(sh, img) { return measureImg(sh.full, img); }

  /* ---------------- solving one clip ---------------- */
  // tone sliders solved together: [key, step, low, high, scale (how big a move is "a lot")]
  var TONE = [["exposure", 0.1, -3, 3, 1], ["contrast", 5, -70, 100, 50], ["highlights", 5, -100, 70, 60],
              ["shadows", 5, -70, 100, 60], ["whites", 5, -80, 100, 60], ["blacks", 5, -100, 80, 60]];
  /* how far each look may move a clip: Natural is a light touch, a reference clip may need more.
     [low, high] per slider, saturation, temperature / tint (±), and the pull towards 0 (lam) */
  var RANGES = {
    natural: {exposure: [-0.5, 0.5], contrast: [-15, 15], highlights: [-25, 20], shadows: [-20, 20], whites: [-20, 20], blacks: [-15, 15], sat: [100, 100], temperature: 12, tint: 8, lam: 0.03},   // 2.5.5: light by construction: Saturation stays 100 (warming with Temperature then taking colour out with Saturation made warm films cooler and magenta), small tone moves
    cinematic: {exposure: [-1.5, 1.5], contrast: [-40, 55], highlights: [-70, 40], shadows: [-40, 60], whites: [-50, 50], blacks: [-60, 50], sat: [60, 125], temperature: 50, tint: 35, lam: 0.02},
    reference: {exposure: [-2.5, 2.5], contrast: [-60, 80], highlights: [-90, 60], shadows: [-60, 90], whites: [-70, 80], blacks: [-90, 70], sat: [45, 155], temperature: 90, tint: 80, lam: 0.012}
  };
  var SAT = [35, 165], QW = [0.6, 0.9, 1, 1.3, 1, 0.9, 0.6], LAM = 0.012, LIMIT_NAMES = {exposure: "exposure", contrast: "contrast", highlights: "highlights", shadows: "shadows", whites: "whites", blacks: "blacks", saturation: "saturation", temperature: "warmth", tint: "tint"};
  function linSolve(A, b) {              // small dense system, partial pivoting
    var n = b.length, M = A.map(function (r, i) { return r.concat([b[i]]); });
    for (var c = 0; c < n; c++) {
      var p = c; for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      var t = M[c]; M[c] = M[p]; M[p] = t;
      if (Math.abs(M[c][c]) < 1e-12) continue;
      for (var r2 = 0; r2 < n; r2++) { if (r2 === c) continue; var f = M[r2][c] / M[c][c]; for (var k = c; k <= n; k++) M[r2][k] -= f * M[c][k]; }
    }
    return M.map(function (r, i) { return Math.abs(r[i]) < 1e-12 ? 0 : r[n] / r[i]; });
  }
  /* temperature / tint: a Newton step on the model itself (how far each slider really moves the colour,
     measured), damped and kept in range. (2.3 assumed a fixed strength; Premiere's tint is about twice
     that, so the colour swung from side to side until it hit the limit.) */
  function colourStep(sh, v, tgt) {
    var o = measureWith(sh, v), rt = tgt.t - o.t, rg = tgt.g - o.g, J = [];
    [["temperature", 4], ["tint", 4]].forEach(function (p) {
      var x0 = v[p[0]], h = x0 + p[1] > WB[p[0] === "temperature" ? "t" : "g"] ? -p[1] : p[1];
      v[p[0]] = x0 + h; var o1 = measureWith(sh, v); v[p[0]] = x0;
      J.push([(o1.t - o.t) / h, (o1.g - o.g) / h]);
    });
    var a = J[0][0], b = J[1][0], c = J[0][1], d = J[1][1], reg = 1e-6, det = (a * a + c * c + reg) * (b * b + d * d + reg) - (a * b + c * d) * (a * b + c * d);
    if (Math.abs(det) < 1e-12) return;
    var g1 = a * rt + c * rg, g2 = b * rt + d * rg;          // least squares on the 2 × 2 Jacobian
    var dT = ((b * b + d * d + reg) * g1 - (a * b + c * d) * g2) / det, dN = ((a * a + c * c + reg) * g2 - (a * b + c * d) * g1) / det;
    v.temperature = clamp(v.temperature + clamp(dT, -25, 25) * 0.8, -WB.t, WB.t);
    v.tint = clamp(v.tint + clamp(dN, -25, 25) * 0.8, -WB.g, WB.g);
  }
  function solve(sh, tgt) {
    var R = RANGES[sh.range] || RANGES.natural, lamS = R.lam;
    WB.t = R.temperature; WB.g = R.tint; SAT = R.sat;
    var T = TONE.map(function (p) { return [p[0], p[1], R[p[0]][0], R[p[0]][1], p[4]]; });
    var wb = wbFor(tgt.t - sh.in.t, tgt.g - sh.in.g), v = identity();
    v.temperature = wb.temperature; v.tint = wb.tint;
    for (var it = 0; it < 6; it++) {
      // the light: all tone sliders at once (Levenberg–Marquardt, a little pull towards 0 so no slider goes wild)
      var f0 = measureWith(sh, v), r0 = QK.map(function (k, i) { return (tgt[k] - f0[k]) * QW[i]; }), J = [];
      T.forEach(function (p) {
        var x0 = v[p[0]], hh = x0 + p[1] > p[3] ? -p[1] : p[1];
        v[p[0]] = x0 + hh; var f1 = measureWith(sh, v); v[p[0]] = x0;
        J.push(QK.map(function (k, i) { return (f1[k] - f0[k]) / hh * QW[i]; }));
      });
      var n = T.length, A = [], b = [];
      for (var a = 0; a < n; a++) {
        A.push([]);
        var reg = Math.pow(lamS / T[a][4], 2), s = 0;
        for (var c = 0; c < n; c++) { var t = 0; for (var q = 0; q < QK.length; q++) t += J[a][q] * J[c][q]; A[a].push(t); }
        A[a][a] = A[a][a] * 1.15 + reg + 1e-9;
        for (var q2 = 0; q2 < QK.length; q2++) s += J[a][q2] * r0[q2];
        b.push(s - reg * v[T[a][0]]);
      }
      var dx = linSolve(A, b);
      T.forEach(function (p, j) { v[p[0]] = clamp(v[p[0]] + clamp(dx[j], -(p[3] - p[2]) / 4, (p[3] - p[2]) / 4), p[2], p[3]); });
      // saturation
      var s0 = measureWith(sh, v).sat; v.saturation += 8; var s1 = measureWith(sh, v).sat; v.saturation -= 8;
      var sl = (s1 - s0) / 8;
      if (Math.abs(sl) > 1e-6) v.saturation = clamp(v.saturation + clamp((tgt.sat - s0) / sl, -40, 40) * 0.9, SAT[0], SAT[1]);
      // colour, as it comes out (contrast and saturation move it a little too)
      colourStep(sh, v, tgt);
    }
    var lim = [];                        // sliders that ended at their limit: the clip may not reach the look
    T.forEach(function (p) { if (v[p[0]] <= p[2] + (p[3] - p[2]) * 0.01 || v[p[0]] >= p[3] - (p[3] - p[2]) * 0.01) lim.push(LIMIT_NAMES[p[0]]); });
    if (SAT[1] - SAT[0] > 2 && (v.saturation <= SAT[0] + 1 || v.saturation >= SAT[1] - 1)) lim.push("saturation");
    if (Math.abs(v.temperature) >= WB.t - 0.5) lim.push("warmth");
    if (Math.abs(v.tint) >= WB.g - 0.5) lim.push("tint");
    sh.limit = lim;
    return v;
  }

  /* ---------------- scenes and targets ---------------- */
  function spread(m) { return m.q90 - m.q10; }
  function scenes(shots) {               // shots of the same moment: same layout (any exposure or colour), or same light and colour; same camera file helps
    var groups = [];
    shots.forEach(function (sh) {
      var best = null, bs = 0;
      groups.forEach(function (gp) {
        var c = gp.list.reduce(function (t, o) { return t + corr(o.sig, sh.sig); }, 0) / gp.list.length, o = gp.list[0].in, x = sh.in;
        var same = sh.src && gp.list.some(function (o2) { return o2.src === sh.src; });
        var near = Math.abs(o.q50 - x.q50) < 0.05 && Math.abs(o.nt - x.nt) < 0.11 && Math.abs(o.ng - x.ng) < 0.066 && Math.abs(o.sat - x.sat) < 0.05 && Math.abs(spread(o) - spread(x)) < 0.07;
        var score = c > (same ? 0.6 : 0.82) ? c : near ? 0.81 : 0;
        if (score > bs) { bs = score; best = gp; }
      });
      if (best) best.list.push(sh); else groups.push({list: [sh]});
    });
    groups.forEach(function (gp, i) {
      gp.list.forEach(function (sh) { sh.group = i; });
      gp.in = {}; MKEYS.concat(["nt", "ng"]).forEach(function (k) { gp.in[k] = median(gp.list.map(function (sh) { return sh.in[k]; })); });
      var sk = gp.list.filter(function (sh) { return sh.in.st != null; });
      gp.skin = sk.length * 3 >= gp.list.length * 2 ? {t: median(sk.map(function (sh) { return sh.in.st; })), g: median(sk.map(function (sh) { return sh.in.sg; }))} : null;
    });
    return groups;
  }
  /* the looks offered on the moodboard: a brightness curve to aim at (how much of it vs the film's
     own), saturation, and warmth (t: blue:red, lower = warmer) */
  /* the looks offered on the moodboard. The film's own look is the start; a look moves it part of
     the way (pull) towards its curve, never more than cap per level; saturation as a ratio of the
     film's own; warm: lower t = warmer; cast: how much of a colour cast is taken out, at most castCap */
  var OPTIONS = {
    natural: {name: "Natural", about: "a light touch: your footage's own look, evened out, with casts and skin corrected",
              curve: [0.035, 0.10, 0.22, 0.42, 0.63, 0.80, 0.93], pull: 0.3, cap: 0.06, satAim: 0.30, satPow: 0.3, satRange: [0.88, 1.12], warm: 0, cast: 0.6, castCap: 0.15,
              light: {mid: 0.3, pow: 0.3, gain: [0.88, 1.15], satAim: 0.32, satPow: 0.2, sat: [0.92, 1.1], within: 0.25, blacks: 0.01}},
    cinematic: {name: "Cinematic", about: "richer contrast, deeper shadows, softer highlights, a little warmer and less saturated",
                curve: [0.015, 0.05, 0.14, 0.33, 0.54, 0.74, 0.89], pull: 0.6, cap: 0.12, satAim: 0.22, satPow: 0.5, satRange: [0.75, 1.0], warm: -0.08, cast: 0.8, castCap: 0.3}
  };
  // within a scene: how much of a clip's own difference from the scene is taken out (framing changes
  // the picture: a wide window shot and a close-up of a scarf shouldn't be forced to the same numbers)
  var PULL = {q02: 0.3, q10: 0.3, q25: 0.4, q50: 0.5, q75: 0.4, q90: 0.3, q98: 0.3, sat: 0.25};
  function monotone(o) { for (var i = 1; i < QK.length; i++) o[QK[i]] = Math.max(o[QK[i]], o[QK[i - 1]] + 0.008); for (var j = 0; j < QK.length; j++) o[QK[j]] = clamp(o[QK[j]], 0, 0.995); return o; }
  /* every clip's target. A scene gets one change (its look); each clip in it gets that same change,
     plus a part of the way to the scene for its own brightness, light curve and saturation, and for
     colour, what makes the things that should match really match: skin, or else grey / white things. */
  function aim(shots, groups, opts) {
    var hero = opts.hero, mood = (opts.mood == null ? 10 : opts.mood) / 100, opt = OPTIONS[opts.option] || OPTIONS.natural;
    var film = {}, ref, from, hs = hero && groups[hero.group];
    MKEYS.concat(["nt", "ng"]).forEach(function (k) { film[k] = median(shots.map(function (sh) { return sh.in[k]; })); });
    if (hero) { ref = opts.heroReal || measureWith(hero, hero.base); from = hs.in; }
    else {
      from = film; ref = {};
      QK.forEach(function (k, i) { ref[k] = film[k] + clamp((opt.curve[i] - film[k]) * opt.pull, -opt.cap, opt.cap); });
      monotone(ref);
      ref.sat = film.sat * clamp(Math.pow(opt.satAim / Math.max(0.03, film.sat), opt.satPow), opt.satRange[0], opt.satRange[1]);
      // keep the film's warmth; only part-correct a film that is clearly too blue / orange / green / magenta
      var keepTone = opt.light ? 0 : 0.5;    // Natural keeps the film's own warmth and tint (2.5.1: it used to cool warm films)
      ref.nt = film.nt - clamp((film.nt - clamp(film.nt, -0.66, 0.05)) * keepTone, -0.2, 0.2) + opt.warm;
      ref.ng = film.ng - clamp((film.ng - clamp(film.ng, -0.09, 0.066)) * keepTone, -0.08, 0.08);
    }
    var castCap = hero ? 0.6 : opt.castCap, cast = hero ? 1 : opt.cast;
    // the scene's colour change: its neutrals towards the look (less in dark scenes; less when little in it is truly grey) …
    groups.forEach(function (gp) {
      var sc = gp.in, tr = clamp(sc.q50 / 0.25, 0.35, 1), sure = gp.list.filter(function (sh) { return sh.full.masks.grey; }).length / gp.list.length * 0.3 + 0.7;
      if (hero && gp === hs) { gp.dt = ref.t - hero.in.t; gp.dg = ref.g - hero.in.g; return; }
      gp.dt = ((ref.nt + (sc.nt - from.nt) * mood) - sc.nt) * tr * sure * cast;
      gp.dg = ((ref.ng + (sc.ng - from.ng) * mood) - sc.ng) * tr * sure * cast;
    });
    // … and skin: faces come out the same colour in every scene (half the say, where there are faces)
    var heroSkin = hero && opts.heroReal && opts.heroReal.st != null ? {t: opts.heroReal.st, g: opts.heroReal.sg} : null;
    var land = groups.filter(function (gp) { return gp.skin; }).map(function (gp) { return {t: gp.skin.t + gp.dt, g: gp.skin.g + gp.dg}; });
    var skinAim = heroSkin || (land.length ? {t: median(land.map(function (x) { return x.t; })), g: median(land.map(function (x) { return x.g; }))} : null);
    groups.forEach(function (gp) {
      var sc = gp.in, dt = gp.dt, dg = gp.dg;
      if (!(hero && gp === hs) && skinAim && gp.skin) { dt += clamp((skinAim.t - (gp.skin.t + dt)) * 0.3, -0.12, 0.12); dg += clamp((skinAim.g - (gp.skin.g + dg)) * 0.3, -0.05, 0.05); }
      if (!(hero && gp === hs)) { dt = clamp(dt, -castCap, castCap); dg = clamp(dg, -castCap / 3, castCap / 3); }
      gp.aim = {t: sc.t + dt, g: sc.g + dg};
      gp.skinAfter = gp.skin ? {t: gp.skin.t + dt, g: gp.skin.g + dg} : null;
      if (hero && gp === hs) { QK.forEach(function (k) { gp.aim[k] = ref[k]; }); gp.aim.sat = ref.sat; gp.base = hero.in; return; }
      if (opt.light && !hero) {        // Natural: the scene keeps its own light curve; only a too dark / too bright scene is eased
        var L = opt.light, keep = 1 - mood, f = clamp(Math.pow(L.mid / Math.max(0.03, sc.q50), L.pow * keep), L.gain[0], L.gain[1]);
        QK.forEach(function (k) { gp.aim[k] = sc[k] * f; });
        gp.aim.q98 = Math.min(gp.aim.q98, Math.max(sc.q98, 0.95)); gp.aim.q90 = Math.min(gp.aim.q90, Math.max(sc.q90, 0.9));
        monotone(gp.aim);
        gp.aim.sat = sc.sat * clamp(Math.pow(L.satAim / Math.max(0.03, sc.sat), L.satPow * keep), L.sat[0], L.sat[1]);
        gp.base = sc;
        return;
      }
      var rel = Math.pow(Math.max(0.02, sc.q50) / Math.max(0.02, from.q50), mood * 0.6);
      QK.forEach(function (k) { gp.aim[k] = ref[k] * rel; });
      monotone(gp.aim);
      gp.aim.sat = ref.sat * Math.pow(Math.max(0.03, sc.sat) / Math.max(0.03, from.sat), mood * 0.6);
      gp.base = sc;
    });
    shots.forEach(function (sh) {
      var gp = groups[sh.group], a = gp.aim, b = gp.base, t = {}, ratio = a.sat / Math.max(0.02, b.sat), ownS = sh.in.sat * ratio;
      if (opt.light && !hero) {
        // Natural: the scene's change as a ratio (the clip keeps its own curve: no lifted blacks, no flattened
        // windows), and a part of the brightness gap to the scene closed like an exposure move
        var own = {}; QK.forEach(function (k) { own[k] = sh.in[k] * a[k] / Math.max(0.005, b[k]); });
        var ex = Math.pow(Math.max(0.02, a.q50) / Math.max(0.02, own.q50), opt.light.within);
        QK.forEach(function (k) { t[k] = own[k] * ex; });
        t.q98 = Math.min(t.q98, Math.max(sh.in.q98, 0.95)); t.q90 = Math.min(t.q90, Math.max(sh.in.q90, 0.9));
        t.q02 = Math.min(t.q02, sh.in.q02 + opt.light.blacks);      // 2.5.1: a dark, moody shot keeps its blacks
        t.q10 = Math.min(t.q10, sh.in.q10 + opt.light.blacks * 2);
        monotone(t);
        t.sat = clamp(ownS, sh.in.sat * 0.9, sh.in.sat * 1.12 + 0.005);
      } else {
        // light: the scene's change, then part of the way to the scene
        QK.forEach(function (k) { var own2 = sh.in[k] + (a[k] - b[k]); t[k] = own2 + (a[k] - own2) * PULL[k]; });
        monotone(t);
        t.sat = clamp(ownS + (a.sat - ownS) * PULL.sat, sh.in.sat * 0.82, sh.in.sat * 1.2 + 0.01);
      }
      // colour: the scene's change, then this clip's skin (or its grey things) onto the scene's
      var dt = a.t - b.t, dg = a.g - b.g, ct = 0, cg = 0;
      if (sh.in.st != null && gp.skinAfter) { ct = (gp.skinAfter.t - (sh.in.st + dt)) * 0.5; cg = (gp.skinAfter.g - (sh.in.sg + dg)) * 0.5; }
      else if (sh.full.masks.grey) { ct = (b.nt - sh.in.nt) * 0.5; cg = (b.ng - sh.in.ng) * 0.5; }
      var tr = clamp(sh.in.q50 / 0.2, 0.4, 1);            // a very dark clip: its colour reading is shaky
      t.t = sh.in.t + (dt + clamp(ct, -0.12, 0.12)) * tr; t.g = sh.in.g + (dg + clamp(cg, -0.05, 0.05)) * tr;
      sh.target = t;
    });
  }

  /* ---------------- Premiere's answer ---------------- */
  var TOL = {q02: 0.02, q10: 0.015, q25: 0.012, q50: 0.012, q75: 0.012, q90: 0.015, q98: 0.02, sat: 0.015, t: 0.035, g: 0.025};
  var EPS = {q02: 0.006, q10: 0.006, q25: 0.006, q50: 0.006, q75: 0.006, q90: 0.006, q98: 0.006, sat: 0.006, t: 0.02, g: 0.012};
  function miss(a, goal) { var e = 0; MKEYS.forEach(function (k) { var d = (a[k] - goal[k]) / TOL[k]; e += d * d; }); return Math.sqrt(e / MKEYS.length); }
  function why(a, goal) {                // what's still off, in words
    function d(k) { return (a[k] - goal[k]) / TOL[k]; }
    var parts = {brightness: Math.abs(d("q50")), contrast: Math.sqrt((d("q02") * d("q02") + d("q10") * d("q10") + d("q90") * d("q90") + d("q98") * d("q98")) / 4),
                 colour: Math.sqrt((d("t") * d("t") + d("g") * d("g")) / 2), saturation: Math.abs(d("sat"))};
    var k = Object.keys(parts).sort(function (x, y) { return parts[y] - parts[x]; })[0], dir = "";
    if (k === "brightness") dir = d("q50") > 0 ? "too bright" : "too dark";
    else if (k === "contrast") dir = (a.q90 - a.q10) > (goal.q90 - goal.q10) ? "too contrasty" : "too flat";
    else if (k === "colour") dir = Math.abs(d("t")) > Math.abs(d("g")) ? (d("t") > 0 ? "too blue" : "too warm") : (d("g") > 0 ? "too green" : "too magenta");
    else dir = d("sat") > 0 ? "too saturated" : "too washed out";
    return dir;
  }
  function predictedWith(sh, v, gain) {  // the model's change, times how strongly real Lumetri acts, plus what this clip did differently last time
    var m = measureWith(sh, v);
    if (gain) MKEYS.forEach(function (k) { if (gain[k]) m[k] = sh.in[k] + (m[k] - sh.in[k]) * gain[k]; });
    if (sh.err) MKEYS.forEach(function (k) { m[k] += sh.err[k] || 0; });
    return m;
  }
  function predicted(sh, gain) { return predictedWith(sh, sh.base, gain); }
  /* how strongly real Lumetri acts compared with the model, per measure, over all clips at once */
  function calibrate(shots, outs, vals) {
    var acc = {}, gain = {};
    MKEYS.forEach(function (k) { acc[k] = [0, 0]; });
    shots.forEach(function (sh, i) {
      sh.err = null;
      if (!outs[i]) return;
      var real = realLook(sh, outs[i]), model = measureWith(sh, vals(sh));
      MKEYS.forEach(function (k) {
        var md = model[k] - sh.in[k], rd = real[k] - sh.in[k];
        if (Math.abs(md) > EPS[k] * 1.5) { acc[k][0] += rd * md; acc[k][1] += md * md; }
      });
    });
    MKEYS.forEach(function (k) { gain[k] = acc[k][1] > 0 ? clamp(acc[k][0] / acc[k][1], 0.6, 1.7) : 1; });   // a wild reading must not make the next grade wild
    return gain;
  }
  /* per clip: what real Lumetri made of it that the model (with the gain) didn't expect */
  function residual(shots, outs, vals, gain) {
    shots.forEach(function (sh, i) {
      if (!outs[i]) return;
      var real = realLook(sh, outs[i]); sh.err = null;
      var pred = predictedWith(sh, vals(sh), gain), e = {};
      MKEYS.forEach(function (k) { e[k] = clamp((real[k] - pred[k]) * 0.85, -0.25, 0.25); });
      sh.err = e; sh.real = real; sh.miss = sh.goal ? miss(real, sh.goal) : null;
    });
  }
  function toModel(sh, t, gain) {        // the model target that should make real Lumetri land on t
    var o = {}; Object.keys(t).forEach(function (k) {
      var want = t[k] - (sh.err && sh.err[k] || 0);
      o[k] = gain && gain[k] ? sh.in[k] + (want - sh.in[k]) / gain[k] : want;
    });
    return o;
  }
  /* a clip seen twice (values v1 → picture r1, v2 → r2): how strongly Lumetri acts on this clip,
     per measure; aim from the better of the two */
  function secant(sh, v1, r1, v2, r2, gain) {
    var m1 = measureWith(sh, v1), m2 = measureWith(sh, v2), o = {};
    MKEYS.forEach(function (k) {
      var dm = m2[k] - m1[k], dr = r2[k] - r1[k];
      var slope = Math.abs(dm) > EPS[k] && dr * dm > 0 ? clamp(dr / dm, 0.5, 2.2) : (gain && gain[k]) || 1;
      var b = Math.abs(r1[k] - sh.goal[k]) < Math.abs(r2[k] - sh.goal[k]) ? [m1[k], r1[k]] : [m2[k], r2[k]];
      o[k] = b[0] + clamp((sh.goal[k] - b[1]) / slope, -0.3, 0.3);
    });
    return o;
  }

  /* opts: {option ("natural" | "cinematic"), hero, heroReal, mood (0-100), groups (reuse), gain} */
  function grade(shots, opts) {
    var hero = opts.hero || null, groups = opts.groups || scenes(shots), gain = opts.gain || null;
    if (hero) hero.base = hero.base || identity();
    aim(shots, groups, {hero: hero, heroReal: opts.heroReal, mood: opts.mood, option: opts.option});
    shots.forEach(function (sh) {
      sh.range = hero ? "reference" : (OPTIONS[opts.option] ? opts.option : "natural");
      sh.goal = {}; Object.keys(sh.target).forEach(function (k) { sh.goal[k] = sh.target[k]; });
      sh.target = toModel(sh, sh.target, gain);
      if (sh !== hero) sh.base = solve(sh, sh.target);
    });
    return groups;
  }
  /* how heavy a grade is (0 = untouched): to prefer the gentler of two equally good tries */
  function heavy(v) {
    return Math.abs(v.exposure) + Math.abs(v.contrast) / 50 + Math.abs(v.highlights) / 60 + Math.abs(v.shadows) / 60 + Math.abs(v.whites) / 60 +
           Math.abs(v.blacks) / 60 + Math.abs(v.saturation - 100) / 30 + Math.abs(v.temperature) / 50 + Math.abs(v.tint) / 50;
  }
  function final(base, nd) {             // a clip's values after the nudges (strength, warmth, brightness, contrast, saturation)
    var k = nd.strength / 100, v = {};
    KEYS.forEach(function (key) { v[key] = key === "saturation" ? 100 + (base.saturation - 100) * k : base[key] * k; });
    v.temperature += nd.warmth || 0; v.exposure += (nd.bright || 0) / 50; v.contrast += nd.contrast || 0; v.saturation += nd.sat || 0;
    var R = {temperature: [-100, 100], tint: [-100, 100], exposure: [-4, 4], contrast: [-100, 100], highlights: [-100, 100], shadows: [-100, 100], whites: [-100, 100], blacks: [-100, 100], saturation: [0, 200]};
    KEYS.forEach(function (key) { var dec = key === "exposure" ? 100 : 10; v[key] = Math.round(clamp(v[key], R[key][0], R[key][1]) * dec) / dec; });
    return v;
  }

  global.RWGrade = {VERSION: "2.5.6", heavy: heavy, aim: aim, LEARN: LEARN, learn: learn, learnSummary: learnSummary, setCalibration: setCalibration, calibrated: function () { return !!CAL; }, KEYS: KEYS, MKEYS: MKEYS, OPTIONS: OPTIONS, LIN: LIN, identity: identity, parseCube: parseCube, prepare: prepare,
                    grade: grade, solve: solve, measureWith: measureWith, realLook: realLook, render: render, final: final, clamp: clamp,
                    median: median, calibrate: calibrate, residual: residual, predicted: predicted, miss: miss, why: why,
                    forModel: toModel, secant: secant};
  if (typeof module !== "undefined" && module.exports) module.exports = global.RWGrade;
})(typeof window !== "undefined" ? window : globalThis);
