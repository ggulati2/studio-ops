/* Addons · Colour first round. The editor drops in an exported teaser / trailer / highlight; it
   never leaves the computer (played from a local blob: URL). We find every shot, read three
   frames of each, group shots of the same scene, then match every shot to one look (the film's
   own, made healthy, or a reference shot the editor picks): each shot's Lumetri Basic
   Correction values are solved until its picture lands on the target, so shots end up alike.
   The matching itself is static/rwgrade.js (shared with the Premiere panel, which does all of
   this inside Premiere). The preview shows it (with the agency LUT on top); the grade file it
   downloads is applied in Premiere by the Red Wed Grade panel as editable Lumetri settings.
   No inline JS (CSP). */
(function () {
  "use strict";
  var doc = document, root = doc.querySelector("[data-colour]");
  if (!root) return;
  var $ = function (s) { return root.querySelector(s); };
  var csrf = root.getAttribute("data-csrf"), lutUrl = root.getAttribute("data-lut-url");
  var luts = JSON.parse(root.getAttribute("data-luts") || "[]");
  var E = window.RWGrade, parseCube = E.parseCube, KEYS = E.KEYS;   // the matching engine (static/rwgrade.js), shared with the Premiere panel
  function final(sh) { return E.final(sh.base, state.nudge); }
  function render(img, v, out) { return E.render(img, v, out, state.lut, state.nudge.lutmix / 100); }
  function grade(hero) { state.groups = E.grade(state.shots, {hero: hero, mood: state.mood, groups: state.groups}); return state.groups.length; }
  var state = {file: null, dur: 0, shots: [], sel: 0, lut: null, lutName: "", nudge: {strength: 100, warmth: 0, bright: 0, contrast: 0, sat: 0, lutmix: 100}, mood: 30, hero: null, groups: null};
  function say(t, l) { if (window.StudioToast) window.StudioToast(t, {level: l || "info"}); }
  function tc(s) { s = Math.max(0, s); var m = Math.floor(s / 60), x = s - m * 60; return m + ":" + (x < 10 ? "0" : "") + x.toFixed(1); }

  /* ---------------- LUTs (.cube) ---------------- */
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
      E.prepare(sh, PW, PH);
      if (si % 5 === 0) progress(0.65 + 0.3 * si / shots.length, "Measuring shot " + (si + 1) + " of " + shots.length + "…");
    }
    var url = v.src; v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url);
    return shots;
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
