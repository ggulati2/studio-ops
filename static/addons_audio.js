/* Addons · Audio mix. Dialogue, music and SFX stems in (they never leave the computer), one mixed
   file out, and optionally a Premiere XML with the three tracks, their levels and the music dips
   as keyframes. Steps: clean the dialogue (rumble cut, clarity, even levels), find where people
   talk, dip the music there, level the SFX, master to the loudness target (gated LUFS, BS.1770)
   with a peak limiter at -1 dB. No inline JS (CSP). */
(function () {
  "use strict";
  var doc = document, root = doc.querySelector("[data-audio]");
  if (!root) return;
  var $ = function (s) { return root.querySelector(s); };
  var SR = 48000, WIN = 0.05, MAX_SEC = 15 * 60;
  var files = {}, R = null;                      // R: the last mix
  function say(t, l) { if (window.StudioToast) window.StudioToast(t, {level: l || "info"}); }
  function progress(f, t) { $("[data-progress]").hidden = false; $("[data-bar]").style.width = Math.round(f * 100) + "%"; if (t) $("[data-status]").textContent = t; }
  function tc(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
  function db(x) { return 20 * Math.log10(Math.max(1e-9, x)); }
  function lin(d) { return Math.pow(10, d / 20); }
  function set(name) { var el = root.querySelector('[data-set="' + name + '"]'); return el ? el.value : null; }
  var tick = function () { return new Promise(function (r) { setTimeout(r, 0); }); };

  /* ---------------- reading the stems ---------------- */
  Array.prototype.forEach.call(root.querySelectorAll("[data-stem]"), function (inp) {
    inp.addEventListener("change", function () {
      var k = inp.getAttribute("data-stem"), f = inp.files[0];
      files[k] = f || null;
      root.querySelector('[data-stem-info="' + k + '"]').textContent = f ? f.name + " · " + Math.round(f.size / 1048576 * 10) / 10 + " MB" : "";
      $("[data-mix]").disabled = !(files.dialogue || files.music);
    });
  });
  Array.prototype.forEach.call(root.querySelectorAll('input[type=range][data-set]'), function (el) {
    el.addEventListener("input", function () { root.querySelector('[data-out="' + el.getAttribute("data-set") + '"]').textContent = (el.value > 0 ? "+" : "") + el.value + " dB"; });
  });
  function decode(file) {
    return file.arrayBuffer().then(function (buf) {
      var ctx = new OfflineAudioContext(2, SR, SR);
      return ctx.decodeAudioData(buf);
    }).then(function (ab) {
      if (ab.duration > MAX_SEC) throw new Error(file.name + " is longer than 15 minutes. The audio mix is for teasers, trailers and highlights.");
      var L = ab.getChannelData(0), Rr = ab.numberOfChannels > 1 ? ab.getChannelData(1) : ab.getChannelData(0);
      return {L: new Float32Array(L), R: new Float32Array(Rr), name: file.name};
    }).catch(function (e) { throw new Error(e.message && e.message.indexOf("15 minutes") >= 0 ? e.message : "Couldn't read " + file.name + ". Export it as WAV or MP3 and try again."); });
  }
  function padTo(s, n) { if (!s) return null; if (s.L.length === n) return s; var L = new Float32Array(n), Rr = new Float32Array(n); L.set(s.L.subarray(0, n)); Rr.set(s.R.subarray(0, n)); return {L: L, R: Rr, name: s.name}; }

  /* ---------------- filters, through the browser's own audio engine ---------------- */
  function render(stem, build) {
    var n = stem.L.length, ctx = new OfflineAudioContext(2, n, SR), buf = ctx.createBuffer(2, n, SR);
    buf.copyToChannel(stem.L, 0); buf.copyToChannel(stem.R, 1);
    var src = ctx.createBufferSource(); src.buffer = buf;
    build(ctx, src).connect(ctx.destination); src.start();
    return ctx.startRendering().then(function (out) { return {L: out.getChannelData(0), R: out.getChannelData(1), name: stem.name}; });
  }
  function biquad(ctx, type, f, q, gain) { var b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q != null) b.Q.value = q; if (gain != null) b.gain.value = gain; return b; }
  function chain(ctx, nodes) { for (var i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; }
  function cleanDialogue(stem, how) {
    if (how === "off") return Promise.resolve(stem);
    var strong = how === "strong";
    return render(stem, function (ctx, src) {
      var comp = ctx.createDynamicsCompressor();
      comp.threshold.value = strong ? -32 : -26; comp.knee.value = 10; comp.ratio.value = strong ? 4.5 : 3; comp.attack.value = 0.005; comp.release.value = 0.22;
      return chain(ctx, [src, biquad(ctx, "highpass", strong ? 100 : 80, 0.707), biquad(ctx, "peaking", 250, 1, strong ? -3 : -1.5),
                         biquad(ctx, "peaking", 3200, 0.9, strong ? 3 : 2), biquad(ctx, "highshelf", 8500, null, strong ? -2.5 : -1.5), comp]);
    });
  }

  /* ---------------- loudness (ITU BS.1770: K-weighting, 400 ms blocks, gates) ---------------- */
  function kweight(x) {                      // the exact BS.1770 pre-filter + RLB high-pass at 48 kHz
    var y = new Float32Array(x.length), st = [[1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
                                              [1, -2, 1, -1.99004745483398, 0.99007225036621]], src = x;
    st.forEach(function (c) {
      var x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (var i = 0; i < src.length; i++) { var v = src[i], o = c[0] * v + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o; }
      src = y;
    });
    return y;
  }
  function loudness(stem) {
    var kL = kweight(stem.L), kR = kweight(stem.R), blk = Math.round(0.4 * SR), hop = Math.round(0.1 * SR), z = [];
    for (var s = 0; s + blk <= kL.length; s += hop) {
      var e = 0; for (var i = s; i < s + blk; i++) e += kL[i] * kL[i] + kR[i] * kR[i];
      z.push(e / blk);
    }
    var L = function (ms) { return -0.691 + 10 * Math.log10(Math.max(1e-12, ms)); };
    var abs = z.filter(function (x) { return L(x) > -70; });
    if (!abs.length) return Promise.resolve(-70);
    var rel = L(abs.reduce(function (a, b) { return a + b; }, 0) / abs.length) - 10;
    var g = abs.filter(function (x) { return L(x) > rel; });
    return Promise.resolve(L(g.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, g.length)));
  }

  /* ---------------- where people talk ---------------- */
  function speech(stem) {
    var w = Math.round(WIN * SR), n = Math.floor(stem.L.length / w), e = new Float32Array(n);
    for (var i = 0; i < n; i++) { var s = 0; for (var j = i * w; j < (i + 1) * w; j++) s += stem.L[j] * stem.L[j] + stem.R[j] * stem.R[j]; e[i] = db(Math.sqrt(s / (2 * w))); }
    var sorted = Array.from(e).sort(function (a, b) { return a - b; }), floor = sorted[Math.floor(n * 0.1)] || -90, top = sorted[Math.floor(n * 0.98)] || -20;
    var thr = Math.max(floor + 10, top - 32, -55), on = new Uint8Array(n);
    for (var k = 0; k < n; k++) on[k] = e[k] > thr ? 1 : 0;
    var hold = Math.round(0.3 / WIN), gap = Math.round(0.5 / WIN), min = Math.round(0.25 / WIN), segs = [], a = -1, last = -999;
    for (var t = 0; t < n; t++) {
      if (on[t]) { if (a < 0) a = t; last = t; }
      else if (a >= 0 && t - last > hold) { segs.push([a, last + 1]); a = -1; }
    }
    if (a >= 0) segs.push([a, last + 1]);
    var merged = [];
    segs.forEach(function (s) { if (merged.length && s[0] - merged[merged.length - 1][1] <= gap) merged[merged.length - 1][1] = s[1]; else merged.push(s.slice()); });
    return {n: n, segs: merged.filter(function (s) { return s[1] - s[0] >= min; }).map(function (s) { return [s[0] * WIN, s[1] * WIN]; })};
  }
  /* music gain (dB) per 50 ms window: down by `depth` while people talk, eased in and out */
  function duckEnvelope(n, segs, depth) {
    var want = new Float32Array(n), env = new Float32Array(n);
    segs.forEach(function (s) { for (var i = Math.max(0, Math.floor(s[0] / WIN)); i < Math.min(n, Math.ceil(s[1] / WIN)); i++) want[i] = -depth; });
    var lead = Math.round(0.15 / WIN);                       // start dipping just before the first word
    for (var i = 0; i < n; i++) if (want[i] < 0) for (var b = 1; b <= lead && i - b >= 0; b++) if (!want[i - b]) want[i - b] = -depth * (1 - b / (lead + 1));
    var down = 1 - Math.exp(-WIN / 0.12), up = 1 - Math.exp(-WIN / 0.6), g = 0;
    for (var k = 0; k < n; k++) { g += (want[k] - g) * (want[k] < g ? down : up); env[k] = g; }
    return env;
  }

  /* ---------------- the mix ---------------- */
  function peakLimit(L, Rr, ceiling) {        // look-ahead peak limiter: never above the ceiling, smooth release
    var n = L.length, look = Math.round(0.005 * SR), need = new Float32Array(n), rel = 1 - Math.exp(-1 / (0.12 * SR));
    for (var i = 0; i < n; i++) { var p = Math.max(Math.abs(L[i]), Math.abs(Rr[i])); need[i] = p > ceiling ? ceiling / p : 1; }
    var g = 1, hit = 0;
    var mins = new Float32Array(n);                            // smallest gain needed in this block and the next
    for (var s = 0; s < n; s += look) { var mm = 1; for (var t = s; t < Math.min(n, s + 2 * look); t++) if (need[t] < mm) mm = need[t]; for (var u = s; u < Math.min(n, s + look); u++) mins[u] = mm; }
    for (var j = 0; j < n; j++) {
      var target = mins[j];
      g = target < g ? target : g + (target - g) * rel;
      if (g < 0.999) hit++;
      L[j] *= g; Rr[j] *= g;
    }
    return hit / n;
  }
  function peakDb(L, Rr) { var p = 0; for (var i = 0; i < L.length; i++) { var a = Math.abs(L[i]), b = Math.abs(Rr[i]); if (a > p) p = a; if (b > p) p = b; } return db(p); }

  async function mix() {
    var target = +set("target"), depth = +set("duck"), clean = set("clean"), mAdj = +set("music"), sAdj = +set("sfx");
    progress(0.03, "Reading the files…");
    var raw = {};
    for (var k of ["dialogue", "music", "sfx"]) if (files[k]) { raw[k] = await decode(files[k]); progress(0.05 + 0.1 * Object.keys(raw).length, "Read " + files[k].name); }
    var n = Math.max.apply(null, Object.keys(raw).map(function (k) { return raw[k].L.length; }));
    Object.keys(raw).forEach(function (k) { raw[k] = padTo(raw[k], n); });
    progress(0.35, raw.dialogue ? "Cleaning the dialogue…" : "Measuring…");
    var dia = raw.dialogue ? await cleanDialogue(raw.dialogue, clean) : null;
    await tick();
    progress(0.5, "Measuring loudness…");
    var Ld = dia ? await loudness(dia) : null, Lm = raw.music ? await loudness(raw.music) : null, Ls = raw.sfx ? await loudness(raw.sfx) : null;
    // levels: dialogue near the target, music a touch under it between lines, SFX well under
    var gd = Ld != null && Ld > -69 ? lin(target - 1 - Ld) : 1, gm = Lm != null && Lm > -69 ? lin(target - (dia ? 3 : 0) - Lm + mAdj) : 1, gs = Ls != null && Ls > -69 ? lin(target - 9 - Ls + sAdj) : 1;
    progress(0.6, dia ? "Finding where people talk…" : "Mixing…");
    var sp = dia ? speech(dia) : {n: Math.floor(n / Math.round(WIN * SR)), segs: []};
    var env = duckEnvelope(sp.n, sp.segs, raw.music && dia ? depth : 0);
    await tick();
    progress(0.7, "Mixing…");
    var w = Math.round(WIN * SR), outL = new Float32Array(n), outR = new Float32Array(n);
    var musL = raw.music ? new Float32Array(n) : null, musR = raw.music ? new Float32Array(n) : null;
    for (var i = 0; i < n; i++) {
      var wi = i / w, i0 = Math.min(sp.n - 1, Math.floor(wi)), i1 = Math.min(sp.n - 1, i0 + 1), f = wi - Math.floor(wi);
      var dg = env.length ? lin(env[i0] * (1 - f) + env[i1] * f) : 1;
      var l = 0, r = 0;
      if (dia) { l += dia.L[i] * gd; r += dia.R[i] * gd; }
      if (raw.music) { var ml = raw.music.L[i] * gm * dg, mr = raw.music.R[i] * gm * dg; musL[i] = ml; musR[i] = mr; l += ml; r += mr; }
      if (raw.sfx) { l += raw.sfx.L[i] * gs; r += raw.sfx.R[i] * gs; }
      outL[i] = l; outR[i] = r;
    }
    progress(0.82, "Mastering to " + target + " LUFS…");
    var before = await loudness({L: outL, R: outR});
    var master = before > -69 ? lin(target - before) : 1;
    for (var j = 0; j < n; j++) { outL[j] *= master; outR[j] *= master; }
    var limited = peakLimit(outL, outR, lin(-1.2));
    var after = await loudness({L: outL, R: outR});
    if (Math.abs(after - target) > 0.4 && after > -69) {          // the limiter took a little off: one more nudge
      var g2 = lin(target - after); for (var q = 0; q < n; q++) { outL[q] *= g2; outR[q] *= g2; }
      peakLimit(outL, outR, lin(-1.2)); after = await loudness({L: outL, R: outR});
    }
    progress(1, "Done.");
    return {n: n, target: target, depth: depth, raw: raw, dia: dia, env: env, segs: sp.segs, gains: {d: gd, m: gm, s: gs, master: master},
            mix: {L: outL, R: outR}, music: musL ? {L: musL, R: musR} : null, lufs: after, peak: peakDb(outL, outR), limited: limited};
  }

  /* ---------------- showing it ---------------- */
  function drawWave() {
    var c = $("[data-wave]"), W = c.clientWidth * 2, H = 280; c.width = W; c.height = H;
    var g = c.getContext("2d"), n = R.n, step = Math.max(1, Math.floor(n / W)), dur = n / SR;
    g.clearRect(0, 0, W, H);
    R.segs.forEach(function (s) { g.fillStyle = "rgba(23,190,187,.18)"; g.fillRect(s[0] / dur * W, 0, (s[1] - s[0]) / dur * W, H); });
    if (R.music && R.depth) {
      g.fillStyle = "rgba(165,28,36,.28)";
      for (var x = 0; x < W; x++) { var wi = Math.min(R.env.length - 1, Math.floor(x / W * R.env.length)); var d = -R.env[wi] / Math.max(1, R.depth); if (d > 0.05) g.fillRect(x, H - d * 30, 1, d * 30); }
    }
    g.fillStyle = getComputedStyle(doc.documentElement).getPropertyValue("--ink") || "#222";
    for (var px = 0; px < W; px++) {
      var mx = 0; for (var i = px * step; i < Math.min(n, (px + 1) * step); i += 4) { var a = Math.abs(R.mix.L[i]); if (a > mx) mx = a; }
      var h = mx * (H / 2 - 6); g.fillRect(px, H / 2 - h, 1, h * 2 || 1);
    }
    if (playAt != null) { g.fillStyle = "#a51c24"; g.fillRect(playAt / dur * W, 0, 2, H); }
  }
  var actx = null, src = null, startedAt = 0, offset = 0, playAt = null, solo = "mix", raf = 0;
  function bufferFor(which) {
    var s = which === "mix" ? R.mix : which === "dialogue" ? (R.dia && {L: R.dia.L.map(function (x) { return x * R.gains.d * R.gains.master; }), R: R.dia.R.map(function (x) { return x * R.gains.d * R.gains.master; })})
          : which === "music" ? (R.music && {L: R.music.L.map(function (x) { return x * R.gains.master; }), R: R.music.R.map(function (x) { return x * R.gains.master; })})
          : (R.raw.sfx && {L: R.raw.sfx.L.map(function (x) { return x * R.gains.s * R.gains.master; }), R: R.raw.sfx.R.map(function (x) { return x * R.gains.s * R.gains.master; })});
    if (!s) return null;
    var b = actx.createBuffer(2, s.L.length, SR); b.copyToChannel(s.L, 0); b.copyToChannel(s.R, 1); return b;
  }
  var cache = {};
  function stop() { if (src) { try { src.stop(); } catch (e) { /* done */ } src = null; } cancelAnimationFrame(raf); $("[data-play]").textContent = "▶ Play"; }
  function play(from) {
    actx = actx || new AudioContext({sampleRate: SR});
    var b = cache[solo] || (cache[solo] = bufferFor(solo));
    if (!b) return say("There's no " + solo + " in this mix.", "info");
    stop(); src = actx.createBufferSource(); src.buffer = b; src.connect(actx.destination);
    offset = from || 0; startedAt = actx.currentTime; src.start(0, offset);
    src.onended = function () { if (src && actx.currentTime - startedAt + offset >= b.duration - 0.05) { stop(); playAt = null; drawWave(); } };
    $("[data-play]").textContent = "❚❚ Pause";
    var loop = function () { playAt = actx.currentTime - startedAt + offset; $("[data-time]").textContent = tc(playAt) + " / " + tc(R.n / SR); drawWave(); raf = requestAnimationFrame(loop); };
    loop();
  }
  $("[data-play]").addEventListener("click", function () { if (src) { offset = actx.currentTime - startedAt + offset; stop(); } else play(playAt || 0); });
  $("[data-wave]").addEventListener("click", function (e) { if (!R) return; var r = this.getBoundingClientRect(); var t = (e.clientX - r.left) / r.width * R.n / SR; playAt = t; if (src) play(t); else drawWave(); });
  root.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-solo]"); if (!b) return;
    solo = b.getAttribute("data-solo");
    Array.prototype.forEach.call(root.querySelectorAll("[data-solo]"), function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
    if (src) play(actx.currentTime - startedAt + offset);
  });

  $("[data-mix]").addEventListener("click", function () {
    var btn = this; btn.disabled = true; stop(); cache = {}; playAt = null;
    mix().then(function (res) {
      R = res;
      var parts = [R.dia ? "dialogue" : "", R.music ? "music" : "", R.raw.sfx ? "SFX" : ""].filter(Boolean).join(" + ");
      $("[data-summary]").textContent = parts + " · " + tc(R.n / SR) + " · " + R.lufs.toFixed(1) + " LUFS (target " + R.target + ") · peak " + R.peak.toFixed(1) + " dB" +
        (R.segs.length ? " · speech in " + R.segs.length + " place" + (R.segs.length > 1 ? "s" : "") : "");
      $("[data-result]").hidden = false; drawWave();
      say("Mixed: " + R.lufs.toFixed(1) + " LUFS, peak " + R.peak.toFixed(1) + " dB.", "success");
    }).catch(function (e) { progress(0, e.message); say(e.message, "error"); }).then(function () { btn.disabled = false; });
  });

  /* ---------------- files out ---------------- */
  function wav(L, Rr) {                       // 24-bit stereo PCM
    var n = L.length, data = n * 6, buf = new ArrayBuffer(44 + data), v = new DataView(buf), o = 44;
    function str(p, s) { for (var i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)); }
    str(0, "RIFF"); v.setUint32(4, 36 + data, true); str(8, "WAVE"); str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, 2, true); v.setUint32(24, SR, true); v.setUint32(28, SR * 6, true); v.setUint16(32, 6, true); v.setUint16(34, 24, true);
    str(36, "data"); v.setUint32(40, data, true);
    for (var i = 0; i < n; i++) for (var c = 0; c < 2; c++) {
      var s = Math.max(-1, Math.min(1, c ? Rr[i] : L[i])), x = Math.round(s < 0 ? s * 0x800000 : s * 0x7FFFFF);
      v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255); o += 3;
    }
    return new Uint8Array(buf);
  }
  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { var c = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(entries) {                     // stored (no compression): WAVs barely compress anyway
    var parts = [], central = [], off = 0, enc = new TextEncoder();
    entries.forEach(function (e) {
      var name = enc.encode(e.name), data = e.data, crc = crc32(data), h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    });
    var csize = central.reduce(function (t, p) { return t + p.length; }, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, csize, true); end.setUint32(16, off, true);
    return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), {type: "application/zip"});
  }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  /* Premiere XML (FCP 7 xmeml v5, as Premiere exports it): one stereo track per layer (written as two
     "exploded" mono tracks Premiere joins again), Audio Levels as linear gain keyframes */
  function xml(name, layers, fpsStr) {
    var fps = +fpsStr, ntsc = Math.abs(fps - Math.round(fps)) > 0.001, tb = Math.round(fps), frames = Math.round(R.n / SR * fps), id = 0;
    var rate = "<rate><timebase>" + tb + "</timebase><ntsc>" + (ntsc ? "TRUE" : "FALSE") + "</ntsc></rate>";
    function level(keys) {
      var g0 = Math.min(3.98109, keys[0][1]);
      return '<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory><effecttype>audiolevels</effecttype><mediatype>audio</mediatype>' +
        '<parameter authoringApp="PremierePro"><parameterid>level</parameterid><name>Level</name><valuemin>0</valuemin><valuemax>3.98109</valuemax><value>' + g0.toFixed(5) + "</value>" +
        (keys.length > 1 ? keys.map(function (k) { return "<keyframe><when>" + k[0] + "</when><value>" + Math.min(3.98109, k[1]).toFixed(5) + "</value></keyframe>"; }).join("") : "") +
        "</parameter></effect></filter>";
    }
    var tracks = [];
    layers.forEach(function (ly, li) {
      var fid = "file-" + (li + 1);
      for (var ch = 1; ch <= 2; ch++) {
        id++;
        var file = ch === 1 ? '<file id="' + fid + '"><name>' + esc(ly.file) + "</name><pathurl>" + encodeURI(ly.file) + "</pathurl>" + rate + "<duration>" + frames + "</duration>" +
          "<media><audio><samplecharacteristics><depth>24</depth><samplerate>" + SR + "</samplerate></samplecharacteristics><channelcount>2</channelcount></audio></media></file>" : '<file id="' + fid + '"/>';
        var clip = '<clipitem id="clipitem-' + id + '" premiereChannelType="stereo"><masterclipid>masterclip-' + (li + 1) + "</masterclipid><name>" + esc(ly.file) + "</name><enabled>TRUE</enabled><duration>" + frames +
          "</duration>" + rate + "<start>0</start><end>" + frames + "</end><in>0</in><out>" + frames + "</out>" + file +
          "<sourcetrack><mediatype>audio</mediatype><trackindex>" + ch + "</trackindex></sourcetrack>" + level(ly.keys) + "</clipitem>";
        tracks.push('<track currentExplodedTrackIndex="' + (ch - 1) + '" totalExplodedTrackCount="2" premiereTrackType="Stereo">' + clip + "<enabled>TRUE</enabled><locked>FALSE</locked></track>");
      }
    });
    return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="5"><sequence id="sequence-1"><name>' + esc(name) + "</name><duration>" + frames + "</duration>" + rate +
      "<media><video><format><samplecharacteristics>" + rate + "<width>1920</width><height>1080</height></samplecharacteristics></format></video>" +
      "<audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>24</depth><samplerate>" + SR + "</samplerate></samplecharacteristics></format>" +
      tracks.join("") + "</audio></media></sequence></xmeml>\n";
  }
  function musicKeys(fps, gain) {             // the dips as keyframes: only where the level changes
    var keys = [], step = Math.max(1, Math.round(0.1 / WIN)), last = null;
    for (var i = 0; i < R.env.length; i += step) {
      var gdb = R.env[i];
      if (last === null || Math.abs(gdb - last) > 0.75 || (i + step >= R.env.length)) { keys.push([Math.round(i * WIN * fps), gain * lin(gdb)]); last = gdb; }
    }
    return keys.length ? keys : [[0, gain]];
  }
  function save(blob, name) { var a = doc.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; doc.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 8000); }
  function base() { var f = files.dialogue || files.music || files.sfx; return (f ? f.name.replace(/\.[^.]+$/, "") : "mix").replace(/[^\w-]+/g, "_"); }
  $("[data-dl-wav]").addEventListener("click", function () {
    if (!R) return; save(new Blob([wav(R.mix.L, R.mix.R)], {type: "audio/wav"}), base() + "_mix_" + Math.round(R.target) + "LUFS.wav");
  });
  $("[data-dl-xml]").addEventListener("click", function () {
    if (!R) return;
    var btn = this; btn.disabled = true; btn.textContent = "Preparing…";
    setTimeout(function () {
      var fps = +set("fps"), m = R.gains.master, layers = [], entries = [];
      // each stem is written already at its mix level (so the Premiere levels sit near 0 dB); only what
      // would clip in the file stays on the Audio Levels keyframes, along with the music dips
      function layer(file, st, gain, music) {
        var p = 0; for (var i = 0; i < st.L.length; i++) p = Math.max(p, Math.abs(st.L[i]), Math.abs(st.R[i]));
        var bake = Math.min(gain, 0.98 / Math.max(1e-9, p)), rest = gain / bake;
        layers.push({file: file, keys: music ? musicKeys(fps, rest) : [[0, rest]]});
        entries.push({name: file, data: wav(st.L.map(function (x) { return x * bake; }), st.R.map(function (x) { return x * bake; }))});
      }
      if (R.dia) layer("Dialogue_clean.wav", R.dia, R.gains.d * m);
      if (R.raw.music) layer("Music.wav", R.raw.music, R.gains.m * m, true);
      if (R.raw.sfx) layer("SFX.wav", R.raw.sfx, R.gains.s * m);
      var name = base() + " mix";
      entries.unshift({name: name.replace(/\s+/g, "_") + ".xml", data: new TextEncoder().encode(xml(name, layers, set("fps")))});
      entries.push({name: "Mix_" + Math.round(R.target) + "LUFS.wav", data: wav(R.mix.L, R.mix.R)});
      entries.push({name: "READ ME.txt", data: new TextEncoder().encode(
        "In Premiere: File > Import > " + name.replace(/\s+/g, "_") + ".xml\r\n" +
        "You get a sequence with " + layers.map(function (l) { return l.file.replace(".wav", ""); }).join(", ") + " on their own tracks. The levels and the music dips are keyframes (Audio Levels): move them as you like.\r\n" +
        "If Premiere asks where a file is, point it at this folder.\r\n" +
        "The finished mix is in Mix_" + Math.round(R.target) + "LUFS.wav. The sequence doesn't include the final peak limiter: put Hard Limiter (-1 dB) on the Mix track if you change the levels.\r\n")});
      save(zip(entries), base() + "_premiere.zip");
      btn.disabled = false; btn.textContent = "Download for Premiere (XML + stems)";
    }, 30);
  });
})();
