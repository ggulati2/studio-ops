/* Red Wed Grade · the matching engine, shared by Studio Ops (Addons → Colour first round, in the
   browser) and the Red Wed Grade panel inside Premiere Pro (the download bundles this file).

   A shot is read from a "probe": three small frames stacked (sh.probe, ImageData). prepare() reads
   it; grade() finds the scenes, gives every shot a target (the film's look made healthy, or a
   reference shot's look; "scene mood" keeps part of each scene's own difference) and solves each
   shot's Lumetri Basic Correction values until its picture lands there. render() is the model of
   Lumetri used for that (and for the browser preview). In Premiere the panel then measures what
   real Lumetri made of it (calibrate → gain) and solves again, so the model's mistakes cancel.
   Plain ES5, no DOM except ImageData. */
(function (global) {
  "use strict";
  function identity() { return {temperature: 0, tint: 0, exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, saturation: 100}; }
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
    render(sh.probe, v, o);
    var m = look(o), mc = colour(o, sh.masks.mid), gc = colour(o, sh.masks.grey || sh.masks.mid);
    m.t = mc.t; m.g = mc.g; m.nt = gc.t; m.ng = gc.g;       // colour as it finally comes out (contrast and saturation move it a little too)
    return m;
  }
  var STEER = [["exposure", "p50", 0.15, -2, 2], ["contrast", "spread", 6, -35, 40], ["blacks", "p5", 8, -35, 35], ["saturation", "sat", 8, 45, 145]];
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
  function aim(shots, groups, hero, mood, heroReal) {     // each shot's target (heroReal: the reference clip as Premiere really shows it)
    mood = mood / 100;
    var film = {}, ref, from, hs = hero && groups[hero.group];
    ["p50", "p5", "spread", "nt", "ng", "sat"].forEach(function (k) { film[k] = median(shots.map(function (sh) { return sh.in[k]; })); });
    if (hero) { ref = heroReal || measureWith(hero, hero.base); from = hs.in; }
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
        var sure = gp.list.filter(function (sh) { return sh.masks.grey; }).length / gp.list.length * 0.3 + 0.7;
        gp.aim = {t: sc.t + clamp((wantT - sc.nt) * tr * sure, -0.6, 0.6), g: sc.g + clamp((wantG - sc.ng) * tr * sure, -0.2, 0.2)};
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
  function prepare(sh, w, h) {           // read a shot's probe (three frames stacked): stats, layout, masks, starting look
    sh.stats = measure(sh.probe);
    sh.sig = signature(sh.probe, w, h);
    sh.masks = masks(sh.probe);
    var all = look(sh.probe), mc = colour(sh.probe, sh.masks.mid), gc = colour(sh.probe, sh.masks.grey || sh.masks.mid);
    all.t = mc.t; all.g = mc.g; all.nt = gc.t; all.ng = gc.g; sh.in = all;
    return sh;
  }
  /* opts: {hero, mood (0-100), groups (reuse), gain (from calibrate: how strongly real Lumetri
     acts compared with the model; the model is asked for less or more so Premiere lands on target)} */
  var MKEYS = ["p50", "p5", "spread", "sat", "t", "g"];
  function predictedWith(sh, v, gain) { // what these values will look like in Premiere: the model's change, times how strongly real Lumetri does it, plus what this clip did differently last time
    var m = measureWith(sh, v);
    if (gain) MKEYS.forEach(function (k) { if (gain[k]) m[k] = sh.in[k] + (m[k] - sh.in[k]) * gain[k]; });
    if (sh.err) MKEYS.forEach(function (k) { m[k] += sh.err[k] || 0; });
    return m;
  }
  function predicted(sh, gain) { return predictedWith(sh, sh.base, gain); }
  function realLook(sh, img) { var r = look(img), mc = colour(img, sh.masks.mid), gc = colour(img, sh.masks.grey || sh.masks.mid); r.t = mc.t; r.g = mc.g; r.nt = gc.t; r.ng = gc.g; return r; }
  /* how far a clip's picture is from where it should be (one number; 1 ≈ just visible) */
  var TOL = {p50: 0.012, p5: 0.012, spread: 0.025, sat: 0.015, t: 0.035, g: 0.025};
  function miss(a, goal) { var e = 0; MKEYS.forEach(function (k) { var d = (a[k] - goal[k]) / TOL[k]; e += d * d; }); return Math.sqrt(e / MKEYS.length); }
  /* per clip: what real Lumetri made of this clip that the model (with the gain) didn't expect.
     The next grade asks the model for that much less, so this clip lands where it should. */
  function residual(shots, outs, vals, gain) {
    shots.forEach(function (sh, i) {
      if (!outs[i]) return;
      var real = realLook(sh, outs[i]), old = sh.err; sh.err = null;
      var pred = predictedWith(sh, vals(sh), gain), e = {};
      MKEYS.forEach(function (k) { e[k] = clamp((real[k] - pred[k]) * 0.85, -0.25, 0.25); });
      sh.err = e; sh.real = real; sh.miss = sh.goal ? miss(real, sh.goal) : null;
    });
  }
  /* After Premiere has applied the values: compare what real Lumetri did with what the model
     expected, over all clips at once. Lumetri differs from the model by a factor (its Temperature
     may act 1.4x as strongly, say), the same for every clip; that factor per measure is the gain.
     outs[i]: shot i's probe as Premiere rendered it (same moments); vals(sh): the values applied. */
  function calibrate(shots, outs, vals) {
    var acc = {}, gain = {};
    shots.forEach(function (sh) { sh.err = null; });
    MKEYS.forEach(function (k) { acc[k] = [0, 0]; });
    var EPS = {p50: 0.01, p5: 0.008, spread: 0.02, sat: 0.01, t: 0.03, g: 0.02};
    shots.forEach(function (sh, i) {
      if (!outs[i]) return;
      var real = look(outs[i]), mc = colour(outs[i], sh.masks.mid), model = measureWith(sh, vals(sh));
      real.t = mc.t; real.g = mc.g; sh.real = real;
      MKEYS.forEach(function (k) {
        var md = model[k] - sh.in[k], rd = real[k] - sh.in[k];
        if (Math.abs(md) > EPS[k]) { acc[k][0] += rd * md; acc[k][1] += md * md; }
      });
    });
    MKEYS.forEach(function (k) { gain[k] = acc[k][1] > 0 ? clamp(acc[k][0] / acc[k][1], 0.4, 2.5) : 1; });
    return gain;
  }
  function toModel(sh, t, gain) {        // the target the model must reach so that real Lumetri reaches t (gain, and this clip's own error)
    var o = {}; Object.keys(t).forEach(function (k) {
      var want = t[k] - (sh.err && sh.err[k] || 0);
      o[k] = gain && gain[k] ? sh.in[k] + (want - sh.in[k]) / gain[k] : want;
    });
    return o;
  }
  /* a clip seen twice in Premiere (values v1 → picture r1, values v2 → picture r2): how strongly
     Lumetri acts on this clip, per measure, from the two; the model target that should put it on
     its goal (sh.goal). Like a person nudging a slider: it moved this much last time, so … */
  var STEP_EPS = {p50: 0.006, p5: 0.005, spread: 0.012, sat: 0.006, t: 0.02, g: 0.012};
  function secant(sh, v1, r1, v2, r2, gain) {
    var m1 = measureWith(sh, v1), m2 = measureWith(sh, v2), o = {};
    MKEYS.forEach(function (k) {
      var dm = m2[k] - m1[k], dr = r2[k] - r1[k];
      var slope = Math.abs(dm) > STEP_EPS[k] && dr * dm > 0 ? clamp(dr / dm, 0.35, 3) : (gain && gain[k]) || 1;
      var bestM = Math.abs(r1[k] - sh.goal[k]) < Math.abs(r2[k] - sh.goal[k]) ? [m1[k], r1[k]] : [m2[k], r2[k]];
      o[k] = bestM[0] + clamp((sh.goal[k] - bestM[1]) / slope, -0.3, 0.3);
    });
    return o;
  }
  function grade(shots, opts) {
    var hero = opts.hero || null, groups = opts.groups || scenes(shots);
    if (hero) hero.base = hero.base || identity();
    aim(shots, groups, hero, opts.mood == null ? 10 : opts.mood, opts.heroReal);
    var gain = opts.gain || null;
    function forModel(sh, t) { sh.goal = {}; Object.keys(t).forEach(function (k) { sh.goal[k] = t[k]; }); return toModel(sh, t, gain); }
    shots.forEach(function (sh) { sh.target = forModel(sh, sh.target); });
    shots.forEach(function (sh) { if (sh !== hero) sh.base = solve(sh, sh.target); });
    // shots of one scene first match each other: where some couldn't reach the aim (a value at its
    // limit), the scene aims at what all of them reached instead, and they're solved again
    groups.forEach(function (gp) {
      var list = gp.list.filter(function (sh) { return sh !== hero; });
      if (gp.list.length < 2 || !list.length) return;
      var got = gp.list.map(function (sh) { return predicted(sh, gain); }), aim = {};
      ["p50", "p5", "spread", "sat", "t", "g"].forEach(function (k) {
        aim[k] = hero && hero.group === gp.list[0].group ? (opts.heroReal || got[gp.list.indexOf(hero)])[k] : median(got.map(function (x) { return x[k]; }));
      });
      var off = gp.list.some(function (sh, i) { return Math.abs(got[i].t - aim.t) > 0.03 || Math.abs(got[i].g - aim.g) > 0.02 || Math.abs(got[i].p50 - aim.p50) > 0.01 || Math.abs(got[i].sat - aim.sat) > 0.015; });
      if (off) list.forEach(function (sh) { sh.target = forModel(sh, aim); sh.base = solve(sh, sh.target); });
    });
    return groups;
  }
  function final(base, nd) {             // a shot's values after the nudges (strength, warmth, brightness, contrast, saturation)
    var k = nd.strength / 100, v = {};
    KEYS.forEach(function (key) { v[key] = key === "saturation" ? 100 + (base.saturation - 100) * k : base[key] * k; });
    v.temperature += nd.warmth || 0; v.exposure += (nd.bright || 0) / 50; v.contrast += nd.contrast || 0; v.saturation += nd.sat || 0;
    var R = {temperature: [-100, 100], tint: [-100, 100], exposure: [-4, 4], contrast: [-100, 100], highlights: [-100, 100], shadows: [-100, 100], whites: [-100, 100], blacks: [-100, 100], saturation: [0, 200]};
    KEYS.forEach(function (key) { v[key] = Math.round(clamp(v[key], R[key][0], R[key][1]) * (key === "exposure" ? 10 : 1)) / (key === "exposure" ? 10 : 1); });
    return v;
  }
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
  function render(src, v, out, L, mix) {
    var d = src.data, o = out.data, N = d.length / 4, ek = Math.pow(2, v.exposure), wt = v.temperature * 0.0035, wm = v.tint * 0.003;
    var gr = ek * (1 + wt), gg = ek * (1 - wm), gb = ek * (1 - wt), sat = v.saturation / 100;
    mix = mix == null ? 1 : mix;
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

  global.RWGrade = {KEYS: KEYS, LIN: LIN, identity: identity, parseCube: parseCube, measure: measure, signature: signature, masks: masks,
                    colour: colour, look: look, prepare: prepare, grade: grade, solve: solve, measureWith: measureWith, render: render,
                    final: final, clamp: clamp, median: median, calibrate: calibrate, predicted: predicted, residual: residual, realLook: realLook, miss: miss, forModel: toModel, secant: secant};
  if (typeof module !== "undefined" && module.exports) module.exports = global.RWGrade;
})(typeof window !== "undefined" ? window : globalThis);
