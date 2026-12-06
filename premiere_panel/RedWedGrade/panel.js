/* Red Wed Grade 2.5 (Premiere Pro, CEP). Grades the open sequence where it is:
   1. lists the clips (host.jsx rwClips) and plans stills where each clip is the one you see
      (not covered by a clip above it): 5 per clip (1 in Quick);
   2. puts the clips' Lumetri basics back to neutral (remembered for Undo / Cancel), switches
      titles, graphics and adjustment layers off for a moment, and has Premiere save the stills;
   3. the engine (js/rwgrade.js) reads every clip and makes two looks (Natural: a light touch;
      Cinematic); the moodboard shows one still per scene in each, and nothing is written until one
      is picked. A scene gets one change; within it, only skin / grey things / the subject's
      brightness are matched, so a wide shot and a close-up of the same moment stay alike;
   4. the picked look is solved for every clip and written as real Lumetri settings;
   5. "Check in Premiere": the stills are taken again and every clip is corrected from what
      Premiere really shows (how strongly Lumetri acts, and each clip's own difference), checked
      again, and the clips still off are fine-tuned twice more; each clip keeps its best try.
   Use a LUT: any .cube / .3dl / .look from the computer goes into Lumetri's own LUT folders.
   Needs Node in the panel (manifest: --enable-nodejs --mixed-context) for files. */
(function () {
  "use strict";
  var cep = window.__adobe_cep__, E = window.RWGrade, TICKS = 254016000000, K = 5;
  var req = typeof window.require === "function" ? window.require : (window.cep_node && window.cep_node.require);
  var fs = req && req("fs"), pathM = req && req("path"), os = req && req("os");
  var $ = function (id) { return document.getElementById(id); };
  var S = {shots: [], groups: null, hero: null, busy: false, stop: false, undo: null, info: null, pw: 128, ph: 72, option: "natural",
           nudge: {strength: 100, warmth: 0, bright: 0, contrast: 0, sat: 0}, mood: 10, gain: null, heroReal: null, board: false, blut: null};
  var COLORS = ["#e4572e", "#17bebb", "#ffc914", "#76b041", "#9b5de5", "#f15bb5", "#00bbf9", "#fee440", "#c9ada7", "#8ac926"];

  function status(html, cls) { $("status").className = cls || ""; $("status").innerHTML = html || ""; }
  function bar(f) { $("barBox").hidden = f == null; $("bar").style.width = Math.round((f || 0) * 100) + "%"; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]; }); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function mins(secs) { return secs > 90 ? Math.round(secs / 60) + " min" : Math.round(secs) + " s"; }

  /* ---------------- talking to Premiere ---------------- */
  function host(fn) {
    var args = Array.prototype.slice.call(arguments, 1).map(function (a) { return JSON.stringify(a); }).join(",");
    return new Promise(function (res, rej) {
      if (!cep) return rej(new Error("This only works inside Premiere Pro (Window → Extensions → Red Wed Grade)."));
      cep.evalScript(fn + "(" + args + ")", function (r) {
        r = String(r == null ? "" : r);
        var i = r.indexOf("|"), head = i < 0 ? r : r.slice(0, i), body = i < 0 ? "" : r.slice(i + 1);
        if (head === "OK") { try { res(body && /^[[{]/.test(body) ? JSON.parse(body) : body); } catch (e) { rej(new Error("Premiere sent something unexpected.")); } }
        else rej(new Error(head === "ERR" ? body : "Premiere said: " + (r || "nothing") + ". Restart Premiere and try again."));
      });
    });
  }
  function refreshSeq() {
    return host("rwClips").then(function (info) { S.info = info; $("seq").textContent = "Sequence: " + info.name; return info; })
      .catch(function (e) { $("seq").textContent = e.message; throw e; });
  }

  /* ---------------- which clips, and when to look at them ---------------- */
  function plan(info, onlySel, quick) {
    var tracks = info.tracks.filter(function (t) { return !t.muted; }), media = [], others = [], fr = info.frame;
    tracks.forEach(function (t) { t.clips.forEach(function (c) { if (c.off) return; c.track = t.index; (c.kind === "media" ? media : others).push(c); }); });
    media.forEach(function (c) {            // the parts of the clip no clip above it covers
      var free = [[c.start, c.end]];
      media.forEach(function (o) {
        if (o.track <= c.track || o.end <= c.start || o.start >= c.end) return;
        var next = [];
        free.forEach(function (iv) {
          if (o.end <= iv[0] || o.start >= iv[1]) { next.push(iv); return; }
          if (o.start > iv[0]) next.push([iv[0], o.start]);
          if (o.end < iv[1]) next.push([o.end, iv[1]]);
        });
        free = next;
      });
      var best = free.sort(function (a, b) { return (b[1] - b[0]) - (a[1] - a[0]); })[0];
      c.visible = best && best[1] - best[0] >= fr * 1.5 ? best : null;
    });
    var shots = media.filter(function (c) { return c.visible && (!onlySel || c.sel); }).map(function (c) {
      var a = c.visible[0], b = c.visible[1], len = b - a, m = Math.min(fr * 2, len * 0.1);
      var fracs = quick || len < 0.9 ? [0.5] : len < 2 ? [0.25, 0.5, 0.75] : [0.12, 0.31, 0.5, 0.69, 0.88];
      var ft = Math.round(fr * TICKS);
      return {id: c.id, name: c.name, src: c.src || "", cs: c.cs || "", start: c.start, end: c.end, track: c.track, lum: c.lum, sel: c.sel,
              times: fracs.map(function (f) { var t = a + m + (len - 2 * m) * f; return String(Math.floor(t / fr) * ft); })};
    }).sort(function (x, y) { return x.start - y.start || y.track - x.track; });
    return {shots: shots, others: others.map(function (c) { return c.id; }), hidden: media.filter(function (c) { return !c.visible; }).length};
  }

  /* ---------------- stills ---------------- */
  var tmp = null;
  function cleanTmp() {
    if (!tmp) return;
    try { if (fs.rmSync) fs.rmSync(tmp, {recursive: true, force: true}); else { fs.readdirSync(tmp).forEach(function (f) { fs.unlinkSync(pathM.join(tmp, f)); }); fs.rmdirSync(tmp); } } catch (e) { /* fine */ }
    tmp = null;
  }
  function tmpDir() {
    if (!tmp) { tmp = pathM.join(os.tmpdir(), "redwed-grade-" + Date.now().toString(36)); fs.mkdirSync(tmp, {recursive: true}); }
    return tmp;
  }
  function findFile(base) {
    var c = [base, base + ".png", base + ".PNG", base + ".jpg"];
    for (var i = 0; i < c.length; i++) if (fs.existsSync(c[i])) return c[i];
    return null;
  }
  async function still(ticks, n) {
    var base = pathM.join(tmpDir(), "f" + n);
    await host("rwFrame", ticks, base);
    var t0 = Date.now(), file = null, last = -1;
    while (Date.now() - t0 < 20000) {                    // Premiere may still be writing it
      file = findFile(base);
      if (file) { var sz = fs.statSync(file).size; if (sz > 0 && sz === last) break; last = sz; }
      await wait(file ? 60 : 40);
    }
    if (!file) throw new Error("Premiere didn't save the still. Update Premiere, or send the team your Premiere version.");
    var bytes = new Uint8Array(fs.readFileSync(file));
    try { fs.unlinkSync(file); } catch (e) { /* fine */ }
    var url = URL.createObjectURL(new Blob([bytes], {type: "image/png"}));
    try {
      return await new Promise(function (res, rej) { var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { rej(new Error("Couldn't read a still from Premiere.")); }; im.src = url; });
    } finally { setTimeout(function () { URL.revokeObjectURL(url); }, 1000); }
  }
  /* each clip's probe: its stills stacked (the same moments every time), plus a thumbnail;
     the first time, the thumbnail is also kept as pixels for the moodboard */
  async function capture(shots, label, from, to, thumbs) {
    var pw = S.pw, ph = S.ph, c = document.createElement("canvas"), g = c.getContext("2d", {willReadFrequently: true});
    c.width = pw; c.height = ph * K;
    var tc = document.createElement("canvas"); tc.width = 240; tc.height = Math.round(240 * ph / pw); var tg = tc.getContext("2d", {willReadFrequently: true});
    var total = shots.reduce(function (t, sh) { return t + sh.times.length; }, 0), done = 0, n = 0, t0 = Date.now(), out = [];
    for (var i = 0; i < shots.length; i++) {
      var sh = shots[i], have = sh.times.length;
      g.clearRect(0, 0, pw, ph * K);
      for (var k = 0; k < K; k++) {
        if (S.stop) throw new Error("Stopped.");
        if (k < have) {
          var im = await still(sh.times[k], n++);
          g.drawImage(im, 0, ph * k, pw, ph);
          if (thumbs && k === Math.floor((have - 1) / 2)) {
            tg.drawImage(im, 0, 0, tc.width, tc.height); sh.thumb = tc.toDataURL("image/jpeg", 0.8);
            if (!sh.thumbImg) sh.thumbImg = tg.getImageData(0, 0, tc.width, tc.height);
          }
          done++;
        } else g.drawImage(c, 0, ph * (k % have), pw, ph, 0, ph * k, pw, ph);     // fewer stills: repeat them
      }
      out.push(g.getImageData(0, 0, pw, ph * K));
      var left = (Date.now() - t0) / done * (total - done) / 1000;
      bar(from + (to - from) * done / total);
      status(label + " " + (i + 1) + " of " + shots.length + (done > 3 ? " · about " + mins(left) + " left" : ""));
    }
    return out;
  }
  /* stills with titles / graphics / adjustment layers off, then everything back as it was */
  async function withCleanTimeline(others, fn) {
    var cti = S.info.cti;
    if (others.length) await host("rwDisable", others, true);
    try { return await fn(); }
    finally {
      try { if (others.length) await host("rwDisable", others, false); } catch (e) { /* reported below */ }
      try { await host("rwPlayhead", cti); } catch (e2) { /* fine */ }
    }
  }

  /* ---------------- buttons on / off ---------------- */
  function lock(on, stoppable) {
    S.busy = on; S.stop = false;
    $("cancel").hidden = !(on && stoppable);
    ["grade", "match"].forEach(function (b) { $(b).disabled = on || S.board; });
    Array.prototype.forEach.call(document.querySelectorAll("[data-pick]"), function (b) { b.disabled = on; });
    $("boardCancel").disabled = on;
  }
  function values(sh) { return E.final(sh.base, S.nudge); }
  function writeAll() {
    var list = S.shots.filter(function (sh) { return sh !== S.hero; }).map(function (sh) { return {id: sh.id, v: values(sh)}; });
    return host("rwWrite", list);
  }
  async function restore(before) {
    await host("rwWrite", Object.keys(before).map(function (id) { return {id: id, v: before[id] || E.identity()}; }));
  }

  /* ---------------- 0. learn how this Premiere's Lumetri really behaves (once) ---------------- */
  var CAL_KEY = "rw.lumetri.v4";                  // v4: 2.5.4 tone sliders as one curve for all channels, Temperature / Tint as a gain per channel (v2/v3 could invent colour shifts)
  function loadCal() {
    try { var c = JSON.parse(localStorage.getItem(CAL_KEY) || "null"); E.setCalibration(c); S.cal = c; } catch (e) { S.cal = null; }
    showVer();
  }
  function showVer() {
    $("ver").textContent = "Red Wed Grade " + E.VERSION + (S.cal ? " · knows your Premiere's Lumetri (learnt " + new Date(S.cal.made).toLocaleDateString() + ")" : " · will learn your Premiere's Lumetri on the first grade");
  }
  /* on the clip with the widest range of light and some colour: each slider moved a known amount,
     a still each time; the engine reads every slider's real curve from them */
  async function learnPremiere(shots, others, from, to) {
    var cand = shots.filter(function (sh) { return sh !== S.hero && !sh.logLike; })
                    .sort(function (a, b) { return (b.in.q98 - b.in.q02 + b.in.sat) - (a.in.q98 - a.in.q02 + a.in.sat); })[0] || shots.filter(function (sh) { return sh !== S.hero; })[0];
    if (!cand) return;
    var t = cand.times[Math.floor((cand.times.length - 1) / 2)], c = document.createElement("canvas"); c.width = 192; c.height = Math.round(192 * S.ph / S.pw);
    var g = c.getContext("2d", {willReadFrequently: true}), n = 0, base = null, list = [], total = E.LEARN.length + 1;
    async function grab(v) {
      if (S.stop) throw new Error("Stopped.");
      await host("rwWrite", [{id: cand.id, v: v}]);
      await wait(250);                                   // let Premiere redraw the frame with the new values
      var im = await still(t, "L" + (n++));
      g.drawImage(im, 0, 0, c.width, c.height);
      bar(from + (to - from) * n / total);
      status("First time only: learning how your Premiere's Lumetri works (" + n + " of " + total + ")…");
      return g.getImageData(0, 0, c.width, c.height);
    }
    await withCleanTimeline(others, async function () {
      base = await grab(E.identity());
      for (var i = 0; i < E.LEARN.length; i++) { var x = E.identity(); x[E.LEARN[i][0]] = E.LEARN[i][1]; list.push([E.LEARN[i][0], E.LEARN[i][1], await grab(x)]); }
      await host("rwWrite", [{id: cand.id, v: E.identity()}]);
    });
    var cal = E.learn(base, list); cal.made = new Date().toISOString(); cal.version = E.VERSION; cal.clip = cand.name;
    if (!cal.ok) {                                       // not believable: keep the built-in model, try again next time
      E.setCalibration(null); S.cal = null; S.learnFailed = true;
      status("Couldn't learn your Premiere's Lumetri reliably this time; using the built-in model."); await wait(600);
      return;
    }
    E.setCalibration(cal); S.cal = cal;
    try { localStorage.setItem(CAL_KEY, JSON.stringify(cal)); } catch (e) { /* kept for this session only */ }
    S.gain = null;                                       // what was learnt before was about the guessed model
    showVer();
  }

  /* ---------------- 1. look at every clip ---------------- */
  async function analyse(useHero) {
    if (S.busy || S.board) return;
    if (!fs) return status("This panel needs Premiere Pro 2021 or newer.", "err");
    lock(true, true);
    var t0 = Date.now(), before = null, wasReset = false, handedOn = false;
    try {
      bar(0.01); status("Reading the sequence…");
      $("after").hidden = true;
      var info = await refreshSeq(), quick = $("quick").checked, p = plan(info, $("onlySel").checked, quick), hero = null;
      S.pw = 128; S.ph = Math.max(24, Math.min(170, Math.round(128 * info.h / info.w / 2) * 2));   // even: the solver halves it
      if (useHero) {
        var sel = p.shots.filter(function (sh) { return sh.sel; });
        if (sel.length !== 1) throw new Error(sel.length ? "Select just one clip: the one that looks right." : "Select the clip that looks right first (click it in the timeline).");
        hero = sel[0];
        if ($("onlySel").checked) { p = plan(info, false, quick); hero = p.shots.filter(function (sh) { return sh.id === hero.id; })[0]; }
      }
      if (!p.shots.length) throw new Error($("onlySel").checked ? "Select the clips to grade first." : "No footage clips in this sequence.");
      var targets = p.shots.filter(function (sh) { return !hero || sh.id !== hero.id; });
      // remember the Lumetri values now (Undo / Cancel), then start every clip from neutral
      before = await host("rwRead", targets.map(function (sh) { return sh.id; }));
      if (S.keepBefore) { Object.keys(S.keepBefore).forEach(function (id) { if (id in before) before[id] = S.keepBefore[id]; }); S.keepBefore = null; }   // looked again after converting log: Undo still goes back to the start
      var reset = targets.filter(function (sh) { return before[sh.id]; }).map(function (sh) { return {id: sh.id, v: E.identity()}; });
      if (reset.length) { wasReset = true; await host("rwWrite", reset); }
      var learnNow = !S.cal && !S.learnFailed;
      var probes = await withCleanTimeline(p.others, function () { return capture(p.shots, "Looking at clip", 0.02, learnNow ? 0.6 : hero ? 0.3 : 0.9, true); });
      status("Reading the clips…"); await wait(20);
      p.shots.forEach(function (sh, i) {
        sh.probe = probes[i]; sh.thumb0 = sh.thumb; E.prepare(sh, S.pw, S.ph, K);
        // Premiere's own colour space for the file (2022+) saying log, and the picture still flat: log too
        if (!sh.logLike && /log/i.test(sh.cs) && sh.in.q98 - sh.in.q02 < 0.7) sh.logLike = true;
      });
      var st = {p: p, hero: hero, before: before, t0: t0, learnNow: learnNow, useHero: useHero};
      handedOn = true;
      var logs = p.shots.filter(function (sh) { return sh.logLike && sh !== hero; });
      if (logs.length) { showGate(st, logs); return; }   // log first: convert to Rec.709, then grade
      await proceed(st);
    } catch (e) {
      bar(null);
      var msg = esc(e.message);
      if (wasReset && !handedOn) {                       // stopped half way: the clips get their own values back
        try { await restore(before); msg += " The clips are as they were."; } catch (e2) { msg += " Couldn't put the old Lumetri values back: check the clips."; }
      }
      status(msg, "err");
    } finally {
      if (S.busy) lock(false);
      cleanTmp();
    }
  }

  async function proceed(st) {
    var p = st.p, hero = st.hero;
    S.hero = hero;
    if (st.learnNow) await learnPremiere(p.shots, p.others, 0.6, 0.9);
    S.shots = p.shots; S.hero = hero; S.groups = null; S.heroReal = null; S.landed = null; S.undo = st.before; S.hidden = p.hidden; S.t0 = st.t0;
    if (hero) { lock(false); await gradeWith(null); return; }
    await showBoard();
    bar(1); status("Looked at " + S.shots.length + " clips in " + mins((Date.now() - st.t0) / 1000) + ". Pick a look below.", "ok");
  }

  /* ---------------- 1b. log footage: to Rec.709 before grading ----------------
     Grading log with the basic sliders only stretches it; a log clip needs its camera's conversion
     (an Input LUT, or Premiere's colour management) first. The panel stops here until that's done. */
  function showGate(st, logs) {
    S.gate = {st: st, logs: logs}; S.board = true;
    $("gateList").textContent = logs.slice(0, 8).map(function (sh) { return sh.name + (sh.cs ? " (" + sh.cs + ")" : ""); }).join(", ") + (logs.length > 8 ? " and " + (logs.length - 8) + " more" : "");
    $("gateCount").textContent = logs.length + " clip" + (logs.length > 1 ? "s look" : " looks");
    gateLuts();
    var tech = document.querySelector('input[name="lutKind"][value="Technical"]'); if (tech) tech.checked = true;   // "Load LUT…" now adds an input LUT
    $("gate").hidden = false;
    bar(1); status("Some clips look like log footage: convert them to Rec.709 first (see below).", "err");
  }
  function gateLuts() {                  // the editor's input LUTs (Lumetri's Technical folder)
    var sel = $("gateLut"), keep = sel.value; sel.innerHTML = "";
    var files = []; try { files = fs.readdirSync(lutDir("Technical")).filter(function (f) { return LUT_EXT.test(f); }).sort(); } catch (e) { /* none yet */ }
    files.forEach(function (f) { var o = document.createElement("option"); o.value = pathM.join(lutDir("Technical"), f); o.textContent = f.replace(LUT_EXT, ""); sel.appendChild(o); });
    if (keep) sel.value = keep;
    $("gateLutRow").hidden = !files.length; $("gateNoLut").hidden = !!files.length;
  }
  function closeGate() { S.gate = null; S.board = false; $("gate").hidden = true; ["grade", "match"].forEach(function (b) { $(b).disabled = false; }); }
  function gateIds(g) { return (g || S.gate).logs.map(function (sh) { return sh.id; }); }
  async function gateLookAgain() {
    var g = S.gate; S.keepBefore = g.st.before; closeGate();
    await analyse(g.st.useHero);
  }
  async function gateGo(withoutLogs) {
    var g = S.gate; if (!g || S.busy) return;
    lock(true, true);
    try {
      closeGate(); S.board = false;
      if (withoutLogs) {                                 // those clips go back to how they were and aren't graded
        var ids = gateIds(g), back = {};
        ids.forEach(function (id) { back[id] = g.st.before[id]; delete g.st.before[id]; });
        await restore(back);
        g.st.p.shots = g.st.p.shots.filter(function (sh) { return ids.indexOf(sh.id) < 0; });
        if (!g.st.p.shots.filter(function (sh) { return sh !== g.st.hero; }).length) throw new Error("Nothing left to grade without the log clips.");
      } else g.st.p.shots.forEach(function (sh) { sh.logLike = false; });   // the editor says they aren't log
      await proceed(g.st);
    } catch (e) {
      status(esc(e.message), "err");
      try { await restore(g.st.before); } catch (e2) { /* reported above */ }
    } finally { if (S.busy) lock(false); }
  }
  $("gateSelect").addEventListener("click", function () {
    host("rwSelect", gateIds()).then(function (n) { status("Selected " + n + " log clip" + (n == 1 ? "" : "s") + " in the timeline.", "ok"); }).catch(function (e) { status(esc(e.message), "err"); });
  });
  $("gateSet").addEventListener("click", async function () {
    var path = $("gateLut").value; if (!path || S.busy) return;
    try {
      var r = await host("rwInputLut", gateIds(), path);
      if (r.set) { status("Input LUT set on " + r.set + " clip" + (r.set > 1 ? "s" : "") + ". Looking again…", "ok"); await gateLookAgain(); return; }
      await host("rwSelect", gateIds());
      status("Premiere didn't let the panel set the Input LUT. The log clips are selected: in Lumetri → Basic Correction → Input LUT, pick " + esc($("gateLut").selectedOptions[0].textContent) + ", then press “I've converted them: look again”.", "err");
    } catch (e) { status(esc(e.message), "err"); }
  });
  $("gateAgain").addEventListener("click", function () { if (!S.busy) gateLookAgain(); });
  $("gateSkip").addEventListener("click", function () { gateGo(true); });
  $("gateAnyway").addEventListener("click", function () { gateGo(false); });
  $("gateCancel").addEventListener("click", async function () {
    var g = S.gate; if (!g || S.busy) return;
    closeGate();
    try { await restore(g.st.before); status("Cancelled: the clips are as they were.", "ok"); } catch (e) { status("Couldn't put the old Lumetri values back: check the clips.", "err"); }
    bar(null);
  });

  /* ---------------- 2. the moodboard ---------------- */
  var OPTS = ["natural", "cinematic"];
  function reps() {                      // one clip per scene (the most typical one), biggest scenes first; up to 8
    var order = S.groups.slice().sort(function (a, b) { return b.list.length - a.list.length; }), out = [];
    order.forEach(function (gp) {
      var m = gp.in.q50, best = gp.list.slice().sort(function (a, b) { return Math.abs(a.in.q50 - m) - Math.abs(b.in.q50 - m); });
      gp.ranked = best;
    });
    for (var round = 0; out.length < 8 && round < 4; round++) order.forEach(function (gp) { if (out.length < 8 && gp.ranked[round]) out.push(gp.ranked[round]); });
    return out.sort(function (a, b) { return a.start - b.start; });
  }
  function preview(sh, v) {
    var src = sh.thumbImg, c = document.createElement("canvas"); c.width = src.width; c.height = src.height;
    var o = new ImageData(src.width, src.height);
    E.render(src, v, o, S.blut, 1);
    c.getContext("2d").putImageData(o, 0, 0);
    return c.toDataURL("image/jpeg", 0.85);
  }
  function fill(id, shots, vals) {
    var box = $(id); box.innerHTML = "";
    shots.forEach(function (sh) {
      var im = document.createElement("img"); im.alt = sh.name; im.title = sh.name;
      im.src = vals ? preview(sh, vals(sh)) : sh.thumb;
      box.appendChild(im);
    });
  }
  async function buildLooks() {
    // the previews show the look itself (the engine's own model, no Premiere corrections)
    S.looks = {};
    for (var i = 0; i < OPTS.length; i++) {
      status("Making the " + E.OPTIONS[OPTS[i]].name + " look…"); await wait(20);
      S.groups = E.grade(S.shots, {option: OPTS[i], mood: S.mood, groups: S.groups});
      S.looks[OPTS[i]] = S.shots.map(function (sh) { return sh.base; });
    }
  }
  function drawBoard() {
    var r = reps(), at = function (o) { return function (sh) { return E.final(S.looks[o][S.shots.indexOf(sh)], {strength: 100}); }; };
    fill("mb-before", r, S.blut ? function () { return E.identity(); } : null);
    OPTS.forEach(function (o) { fill("mb-" + o, r, at(o)); $("about-" + o).textContent = E.OPTIONS[o].about; });
  }
  async function showBoard() {
    await buildLooks();
    var logs = S.shots.filter(function (sh) { return sh.logLike; });
    $("logWarn").hidden = !logs.length;
    if (logs.length) $("logWarn").innerHTML = "<b>" + logs.length + " clip" + (logs.length > 1 ? "s look" : " looks") + " like log footage</b> (very flat and grey): " +
      esc(logs.slice(0, 6).map(function (sh) { return sh.name; }).join(", ")) + (logs.length > 6 ? "…" : "") +
      ". They're graded as they are (you chose that): the sliders can only stretch them so far.";
    S.board = true; $("board").hidden = false; lock(false);
    drawBoard();
    $("bmood").value = S.mood; $("o-bmood").textContent = S.mood + "%";
  }
  var btmr = 0;
  $("bmood").addEventListener("input", function () {
    S.mood = +this.value; $("o-bmood").textContent = this.value + "%"; $("mood").value = S.mood; $("o-mood").textContent = S.mood + "%";
    clearTimeout(btmr);
    btmr = setTimeout(async function () { if (!S.board || S.busy) return; lock(true); try { await buildLooks(); drawBoard(); status("Looks updated.", "ok"); } finally { lock(false); } }, 400);
  });
  $("boardLut").addEventListener("change", function () {
    var f = this.value;
    S.blut = null;
    if (f) { try { S.blut = E.parseCube(fs.readFileSync(f, "utf8")); } catch (e) { status("Couldn't read that LUT for the preview.", "err"); } }
    if (S.board) drawBoard();
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-pick]"), function (b) {
    b.addEventListener("click", function () { gradeWith(b.getAttribute("data-pick")); });
  });
  $("boardCancel").addEventListener("click", async function () {
    if (S.busy) return;
    lock(true);
    try { await restore(S.undo); S.undo = null; S.shots = []; closeBoard(); bar(null); status("Cancelled: the clips are as they were.", "ok"); }
    catch (e) { status(esc(e.message), "err"); }
    finally { lock(false); }
  });
  function closeBoard() { S.board = false; $("board").hidden = true; ["grade", "match"].forEach(function (b) { $(b).disabled = false; }); }

  /* ---------------- 3. grade with the picked look (or the reference clip) ---------------- */
  async function gradeWith(option) {
    if (S.busy) return;
    if (option) S.option = option;
    closeBoard(); lock(true, true);
    var verify = $("verify").checked, t0 = Date.now();
    try {
      status("Grading every clip" + (S.hero ? " to " + esc(S.hero.name) : " to the " + E.OPTIONS[S.option].name + " look") + "…"); bar(verify ? 0.05 : 0.5); await wait(20);
      S.groups = E.grade(S.shots, {option: S.option, hero: S.hero, mood: S.mood, groups: S.groups, gain: S.gain});
      var w = await writeAll();
      S.shots.forEach(function (sh) { sh.miss = null; sh.real = null; });
      if (verify) await check(0.08, 0.98);
      bar(1);
      var list = S.shots.filter(function (sh) { return sh !== S.hero; });
      status("Done: <b>" + list.length + "</b> clips graded " + (S.hero ? "to <b>" + esc(S.hero.name) + "</b>" : "with the <b>" + E.OPTIONS[S.option].name + "</b> look") +
             " in " + mins((Date.now() - (S.t0 || t0)) / 1000) + (w.added ? " (" + w.added + " got a new Lumetri Color)" : "") +
             (S.hidden ? ". " + S.hidden + " clips are hidden under others and were left alone" : "") + "." +
             (w.missing && w.missing.length ? '<br><span class="err">Couldn\'t find these Lumetri sliders: ' + esc(w.missing.join(", ")) + ". Send the team your Premiere version.</span>" : "") +
             '<br><span class="muted">Every clip has real Lumetri values now: change any of them. Undo puts back what was there.</span>', "ok");
      $("after").hidden = false; showShots();
    } catch (e) {
      bar(null); status(esc(e.message) + " The clips keep what was written so far; Undo puts back what was there before.", "err");
      $("after").hidden = false; showShots();
    } finally { lock(false); cleanTmp(); }
  }

  /* ---------------- 4. check in Premiere ---------------- */
  /* the try to keep: how close it came, plus a cost for heavy values (Natural should stay light), so
     a big grade only wins when it is clearly closer. "As shot" (no grade) is always one of the tries. */
  var WEIGHT = {natural: 0.5, cinematic: 0.08, reference: 0.03};   // 2.5.4: Natural strongly prefers gentle values / as shot over a closer but heavy try
  function best(sh) {
    var w = S.hero ? WEIGHT.reference : (WEIGHT[S.option] || 0.15);
    function cost(t) { return t.miss + w * E.heavy(t.vals); }
    return sh.tries.reduce(function (a, b) { return cost(b) < cost(a) ? b : a; });
  }
  function asShot(sh) {                  // the clip untouched, as first seen
    var v = E.identity();
    return {base: v, vals: values({base: v}), real: E.realLook(sh, sh.probe), err: null, thumb: sh.thumb0 || sh.thumb, miss: E.miss(E.realLook(sh, sh.probe), sh.goal), shot: true};
  }
  function addTry(sh, img) {
    var real = E.realLook(sh, img);
    E.residual([sh], [img], values, S.gain);
    sh.tries.push({base: sh.base, vals: values(sh), real: real, err: sh.err, thumb: sh.thumb, miss: E.miss(real, sh.goal)});
  }
  async function check(from, to) {
    var info = await refreshSeq(), others = plan(info, false, true).others, span = to - from;
    var cut = [from, from + span * 0.4, from + span * 0.8, from + span * 0.9, to];
    var list = S.shots.filter(function (sh) { return sh !== S.hero; }), idx = function (sh) { return S.shots.indexOf(sh); };
    // look 1, every clip: how strongly this Premiere's Lumetri acts, and what each clip did differently
    var outs = await withCleanTimeline(others, function () { return capture(S.shots, "Checking clip", cut[0], cut[1], true); });
    var mine = list.map(function (sh) { return outs[idx(sh)]; });
    S.gain = E.calibrate(list, mine, values);
    E.residual(list, mine, values, S.gain);
    if (S.hero) S.heroReal = E.realLook(S.hero, outs[idx(S.hero)]);       // the reference as Premiere really shows it
    list.forEach(function (sh, i) { sh.tries = [{base: sh.base, vals: values(sh), real: E.realLook(sh, mine[i]), err: sh.err, thumb: sh.thumb}]; });
    status("Correcting every clip…"); await wait(20);
    S.groups = E.grade(S.shots, {option: S.option, hero: S.hero, mood: S.mood, groups: S.groups, gain: S.gain, heroReal: S.heroReal});
    list.forEach(function (sh) { sh.tries[0].miss = E.miss(sh.tries[0].real, sh.goal); sh.tries.push(asShot(sh)); });
    await writeAll();
    // look 2, every clip
    var outs2 = await withCleanTimeline(others, function () { return capture(S.shots, "Checking the correction, clip", cut[1], cut[2], true); });
    list.forEach(function (sh) { addTry(sh, outs2[idx(sh)]); });
    // looks 3 and 4, only the clips still visibly off: each has been seen at least twice, which shows how Lumetri acts on that clip
    for (var r = 0; r < 2; r++) {
      var again = list.filter(function (sh) { return best(sh).miss >= 1; });
      if (!again.length || S.stop) break;
      status("Fine-tuning " + again.length + " clip" + (again.length > 1 ? "s" : "") + "…"); await wait(20);
      again.forEach(function (sh) {
        var t = sh.tries.slice().sort(function (a, b) { return a.miss - b.miss; });
        sh.err = null;
        sh.base = E.solve(sh, E.secant(sh, t[1].vals, t[1].real, t[0].vals, t[0].real, S.gain));
      });
      await host("rwWrite", again.map(function (sh) { return {id: sh.id, v: values(sh)}; }));
      var o3 = await withCleanTimeline(others, function () { return capture(again, "Fine-tuning clip", cut[2 + r], cut[3 + r], true); });
      again.forEach(function (sh, i) { addTry(sh, o3[i]); });
    }
    // every clip keeps its best try
    var fix = [];
    list.forEach(function (sh) {
      var b = best(sh), cur = sh.tries[sh.tries.length - 1];
      sh.base = b.base; sh.err = b.err; sh.real = b.real; sh.thumb = b.thumb; sh.miss = b.miss; sh.keptShot = !!b.shot;
      if (b !== cur) fix.push(sh);
    });
    if (fix.length) await host("rwWrite", fix.map(function (sh) { return {id: sh.id, v: values(sh)}; }));
    S.landed = {n: list.filter(function (sh) { return sh.miss < 1; }).length, of: list.length};
  }

  /* ---------------- results ---------------- */
  function flagsFor(sh) {
    var f = [];
    if (sh === S.hero) return f;
    if (sh.logLike) f.push("looks like log footage: set its Input LUT, then grade again");
    if (sh.keptShot) { f.push("left as shot: grading it didn't bring it closer to its scene"); return f; }
    if (sh.miss != null && sh.miss >= 1 && sh.real) f.push("still off: " + E.why(sh.real, sh.goal));
    if (sh.limit && sh.limit.length && (sh.miss == null || sh.miss >= 1)) f.push("at the limit of " + sh.limit.join(", "));
    return f;
  }
  function showShots() {
    var box = $("shots"); box.innerHTML = "";
    var flagged = [];
    S.shots.forEach(function (sh) {
      var f = flagsFor(sh), b = document.createElement("button");
      b.className = "shot" + (sh === S.hero ? " ref" : "") + (f.length ? " off" : "");
      b.title = sh.name + (f.length ? ": " + f.join("; ") : "");
      b.innerHTML = (sh.thumb ? '<img alt="" src="' + sh.thumb + '">' : "") + '<i style="background:' + COLORS[sh.group % COLORS.length] + '"></i>';
      b.addEventListener("click", function () { host("rwPlayhead", sh.times[Math.floor((sh.times.length - 1) / 2)]).catch(function () {}); });
      box.appendChild(b);
      if (f.length) flagged.push("<li><b>" + esc(sh.name) + "</b>: " + esc(f.join("; ")) + "</li>");
    });
    $("flagBox").hidden = !flagged.length; $("flags").innerHTML = flagged.slice(0, 12).join("") + (flagged.length > 12 ? "<li>… and " + (flagged.length - 12) + " more</li>" : "");
    $("summary").textContent = S.shots.length + " clips in " + S.groups.length + " scenes" + (S.hero ? " · matched to " + S.hero.name : " · " + E.OPTIONS[S.option].name + " look") +
      (S.landed ? " · checked in Premiere: " + S.landed.n + " of " + S.landed.of + " clips land within a just-visible difference" : "");
  }

  /* sliders: no new stills needed, only the sums and the Lumetri values */
  var tmr = 0;
  function regrade(full) {
    clearTimeout(tmr);
    tmr = setTimeout(function () {
      if (S.busy || !S.shots.length || S.board) return;
      if (full) S.groups = E.grade(S.shots, {option: S.option, hero: S.hero, mood: S.mood, groups: S.groups, gain: S.gain, heroReal: S.heroReal});
      writeAll().then(function () { status("Updated." + (full ? " Press Check again in Premiere to correct it." : ""), "ok"); showShots(); }).catch(function (e) { status(esc(e.message), "err"); });
    }, 350);
  }
  $("mood").addEventListener("input", function () { S.mood = +this.value; $("o-mood").textContent = this.value + "%"; $("bmood").value = S.mood; $("o-bmood").textContent = S.mood + "%"; regrade(true); });
  Array.prototype.forEach.call(document.querySelectorAll("[data-nudge]"), function (el) {
    el.addEventListener("input", function () {
      S.nudge[el.id] = +el.value;
      $("o-" + el.id).textContent = el.id === "strength" ? el.value + "%" : (el.value > 0 ? "+" : "") + el.value;
      regrade(false);
    });
  });
  $("grade").addEventListener("click", function () { analyse(false); });
  $("match").addEventListener("click", function () { analyse(true); });
  $("cancel").addEventListener("click", function () { S.stop = true; status("Stopping…"); });
  $("recheck").addEventListener("click", async function () {
    if (S.busy || !S.shots.length) return;
    lock(true, true);
    try { await check(0.02, 0.97); bar(1); status("Checked and corrected.", "ok"); showShots(); }
    catch (e) { bar(null); status(esc(e.message), "err"); }
    finally { lock(false); cleanTmp(); }
  });
  $("undo").addEventListener("click", function () {
    if (!S.undo || S.busy) return;
    restore(S.undo).then(function () {
      S.undo = null; S.shots = []; $("after").hidden = true; bar(null);
      status("Put back as it was before.", "ok");
    }).catch(function (e) { status(esc(e.message), "err"); });
  });
  $("report").addEventListener("click", function () {
    if (!S.shots.length) return;
    function r3(o) { if (!o) return o; var x = {}; Object.keys(o).forEach(function (k) { x[k] = typeof o[k] === "number" ? Math.round(o[k] * 1000) / 1000 : o[k]; }); return x; }
    var rep = {tool: "Red Wed Grade", version: E.VERSION, made: new Date().toISOString(), sequence: S.info && S.info.name, look: S.hero ? "match: " + S.hero.name : S.option,
               mood: S.mood, nudge: S.nudge, gain: r3(S.gain), landed: S.landed, scenes: S.groups.length, learnt: S.cal ? {made: S.cal.made, clip: S.cal.clip, sat: S.cal.sat, moves: E.learnSummary(S.cal)} : null, learnFailed: !!S.learnFailed,
               clips: S.shots.map(function (sh) { return {name: sh.name, start: sh.start, scene: sh.group, reference: sh === S.hero, measured: r3(sh.in), goal: r3(sh.goal), real: r3(sh.real),
                                                          values: sh === S.hero ? null : values(sh), miss: sh.miss == null ? null : Math.round(sh.miss * 100) / 100, flags: flagsFor(sh),
                                                          bars: sh.bars, droppedStills: sh.dropped}; })};
    var dir = pathM.join(os.homedir(), "Desktop"), name = "RedWedGrade report " + String((S.info && S.info.name) || "sequence").replace(/[\\/:*?"<>|]+/g, " ") + " " + new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-") + ".json";
    try { if (!fs.existsSync(dir)) dir = os.homedir(); fs.writeFileSync(pathM.join(dir, name), JSON.stringify(rep, null, 1)); status("Report saved: <b>" + esc(pathM.join(dir, name)) + "</b>. Send it to the team with a word on what looks wrong.", "ok"); }
    catch (e) { status("Couldn't save the report: " + esc(e.message), "err"); }
  });

  /* ---------------- any LUT → Lumetri's lists ---------------- */
  // Lumetri reads the user's LUT folders: Creative (the Look list) and Technical (Input LUT list)
  function lutDir(kind) {
    var base = process.platform === "win32" ? pathM.join(process.env.APPDATA || pathM.join(os.homedir(), "AppData", "Roaming"), "Adobe", "Common", "LUTs")
                                            : pathM.join(os.homedir(), "Library", "Application Support", "Adobe", "Common", "LUTs");
    return pathM.join(base, kind);
  }
  var LUT_EXT = /\.(cube|3dl|look)$/i, KINDS = {Creative: "Look", Technical: "Input LUT"};
  function lutStatus(t, cls) { $("lutStatus").className = cls || "muted"; $("lutStatus").innerHTML = t; }
  function lutKind() { var r = document.querySelector('input[name="lutKind"]:checked'); return r ? r.value : "Creative"; }
  function safeName(n) { return n.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim(); }
  function checkLut(name, text) {          // a quick look that it really is a LUT (Premiere shows broken ones as an error)
    if (/\.cube$/i.test(name)) { E.parseCube(text); return; }
    if (/\.3dl$/i.test(name) && !/^\s*\d+(\s+\d+){2,}/m.test(text)) throw new Error("no");
    if (/\.look$/i.test(name) && !/<look/i.test(text)) throw new Error("no");
  }
  function listLuts() {
    var box = $("luts"), sel = $("boardLut"), keep = sel.value; box.innerHTML = "";
    sel.innerHTML = '<option value="">None</option>';
    if (!fs) return;
    var n = 0;
    Object.keys(KINDS).forEach(function (kind) {
      var dir = lutDir(kind), files = [];
      try { files = fs.readdirSync(dir).filter(function (f) { return LUT_EXT.test(f); }).sort(); } catch (e) { /* no folder yet */ }
      files.forEach(function (f) {
        n++;
        var row = document.createElement("div"); row.className = "lut";
        row.innerHTML = '<span><span class="tag">' + KINDS[kind] + "</span>" + esc(f.replace(LUT_EXT, "")) + "</span>";
        var b = document.createElement("button"); b.className = "small"; b.textContent = "Remove";
        b.addEventListener("click", function () {
          if (!window.confirm("Remove " + f + " from Lumetri's " + KINDS[kind] + " list? (Clips using it keep their look until Premiere restarts.)")) return;
          try { fs.unlinkSync(pathM.join(dir, f)); lutStatus("Removed " + esc(f) + "."); } catch (e) { lutStatus("Couldn't remove it: " + esc(e.message), "err"); }
          listLuts();
        });
        row.appendChild(b); box.appendChild(row);
        if (kind === "Creative" && /\.cube$/i.test(f)) { var o = document.createElement("option"); o.value = pathM.join(dir, f); o.textContent = f.replace(LUT_EXT, ""); sel.appendChild(o); }
      });
    });
    if (keep && Array.prototype.some.call(sel.options, function (o) { return o.value === keep; })) sel.value = keep;
    if (!n) box.innerHTML = '<p class="muted">No LUTs of yours in Lumetri yet.</p>';
    if (S.gate) gateLuts();
  }
  $("lutPick").addEventListener("click", function () { $("lutFile").click(); });
  $("lutFile").addEventListener("change", function () {
    var files = Array.prototype.slice.call(this.files), kind = lutKind(), added = [], bad = [];
    this.value = "";
    if (!fs) return lutStatus("This panel needs Premiere Pro 2021 or newer.", "err");
    Promise.all(files.map(function (f) {
      return new Promise(function (res, rej) { var rd = new FileReader(); rd.onload = function () { res(rd.result); }; rd.onerror = rej; rd.readAsText(f); }).then(function (text) {
        if (!LUT_EXT.test(f.name)) throw new Error("no");
        checkLut(f.name, text);
        fs.mkdirSync(lutDir(kind), {recursive: true});
        fs.writeFileSync(pathM.join(lutDir(kind), safeName(f.name)), text);
        added.push(f.name.replace(LUT_EXT, ""));
      }).catch(function () { bad.push(f.name); });
    })).then(function () {
      var msg = added.length ? "Added <b>" + esc(added.join(", ")) + "</b> to Lumetri's " + KINDS[kind] + " list. <b>Restart Premiere</b> to see " + (added.length > 1 ? "them" : "it") + "." : "";
      if (bad.length) msg += (msg ? "<br>" : "") + '<span class="err">' + esc(bad.join(", ")) + (bad.length > 1 ? " aren't" : " isn't") + " a LUT Premiere can read.</span>";
      lutStatus(msg, added.length ? "ok" : "err");
      listLuts();
    });
  });
  $("openLuts").addEventListener("click", function () {
    var dir = lutDir(lutKind());
    try { fs.mkdirSync(dir, {recursive: true}); req("child_process").exec((process.platform === "win32" ? "explorer " : "open ") + JSON.stringify(dir)); }
    catch (e) { lutStatus(esc(dir)); }
  });

  /* ---------------- LUT test (2.5.1): can a script set a clip's LUT? ----------------
     Writes a strongly blue test LUT, puts it on one clip (the selected one, else the first) as
     Input LUT and as Look by script, takes a still each time and checks the picture really went
     blue, then puts the clip's old values back. The answer decides whether grades can be per-clip LUTs. */
  function blueCube() {
    var t = ["TITLE \"Red Wed Grade test (blue)\"", "LUT_3D_SIZE 2"];
    for (var b = 0; b < 2; b++) for (var g = 0; g < 2; g++) for (var r = 0; r < 2; r++) t.push((r * 0.4).toFixed(2) + " " + (g * 0.55).toFixed(2) + " " + (0.35 + b * 0.65).toFixed(2));
    return t.join("\n") + "\n";
  }
  function blueness(im) {
    var c = document.createElement("canvas"); c.width = 64; c.height = 36;
    var g = c.getContext("2d", {willReadFrequently: true}); g.drawImage(im, 0, 0, 64, 36);
    var d = g.getImageData(0, 0, 64, 36).data, r = 0, b = 0;
    for (var i = 0; i < d.length; i += 4) { r += d[i]; b += d[i + 2]; }
    return Math.log((b + 64) / (r + 64));
  }
  async function lutTest() {
    if (S.busy || !fs) return;
    lock(true, false);
    var lines = [], rep = {tool: "Red Wed Grade LUT test", version: E.VERSION, made: new Date().toISOString(), tries: []};
    try {
      lutStatus("Testing… (about 10 s)");
      var info = await refreshSeq(), p = plan(info, false, true);
      var sh = p.shots.filter(function (s) { return s.sel; })[0] || p.shots[0];
      if (!sh) throw new Error("No clip to test on: open a sequence with footage.");
      var name = "Red Wed Grade test (blue).cube", text = blueCube(), paths = {};
      ["Technical", "Creative"].forEach(function (k) { fs.mkdirSync(lutDir(k), {recursive: true}); paths[k] = pathM.join(lutDir(k), name); fs.writeFileSync(paths[k], text); });
      var t = sh.times[0], before = await host("rwRead", [sh.id]), b0 = blueness(await still(t, "T0"));
      rep.clip = sh.name;
      var tries = [["Input LUT", paths.Technical], ["Look", paths.Creative]];
      for (var i = 0; i < tries.length; i++) {
        var r = await host("rwLutTry", sh.id, tries[i][0], tries[i][1]);
        await wait(400);
        var b1 = blueness(await still(t, "T" + (i + 1))), moved = b1 - b0 > 0.15;
        rep.tries.push({property: tries[i][0], found: r.found, type: r.type, was: r.was, now: r.now, error: r.error, blueBefore: Math.round(b0 * 1000) / 1000, blueAfter: Math.round(b1 * 1000) / 1000, pictureChanged: moved});
        if (!rep.props) rep.props = r.props;
        lines.push("<b>" + esc(tries[i][0]) + "</b>: " + (!r.found ? "Premiere doesn't show it to scripts." :
          (moved ? '<span class="ok">YES: the picture changed</span>' : (r.now !== r.was ? "the value changed (" + esc(String(r.now).slice(0, 60)) + ") but the picture didn't" : "no: Premiere ignored it" + (r.error ? " (" + esc(r.error) + ")" : "")))));
        if (r.found && r.now !== r.was) await host("rwLutTry", sh.id, tries[i][0], r.type === "number" ? Number(r.was) : r.was);   // put it back
      }
      if (before && before[sh.id]) await host("rwWrite", [{id: sh.id, v: before[sh.id]}]);
      var dir = pathM.join(os.homedir(), "Desktop"); if (!fs.existsSync(dir)) dir = os.homedir();
      var file = pathM.join(dir, "RedWedGrade LUT test " + new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-") + ".json");
      try { fs.writeFileSync(file, JSON.stringify(rep, null, 1)); } catch (e) { file = ""; }
      lutStatus("LUT test on <b>" + esc(sh.name) + "</b>:<br>" + lines.join("<br>") + (file ? "<br>Details: " + esc(file) : ""), "ok");
    } catch (e) { lutStatus("LUT test: " + esc(e.message), "err"); }
    finally {
      ["Technical", "Creative"].forEach(function (k) { try { fs.unlinkSync(pathM.join(lutDir(k), "Red Wed Grade test (blue).cube")); } catch (e2) { /* not there */ } });
      cleanTmp(); lock(false); listLuts();
    }
  }
  $("lutTest").addEventListener("click", lutTest);

  /* ---------------- start ---------------- */
  (function start() {
    loadCal();
    listLuts();
    if (!cep) { status("This only works inside Premiere Pro (Window → Extensions → Red Wed Grade).", "err"); return; }
    refreshSeq().catch(function () {});
    window.addEventListener("focus", function () { if (!S.busy) { refreshSeq().catch(function () {}); listLuts(); } });
    $("relearn").addEventListener("click", function () {
      try { localStorage.removeItem(CAL_KEY); } catch (e) { /* fine */ }
      E.setCalibration(null); S.cal = null; S.learnFailed = false; S.gain = null; showVer();
      status("The panel will learn your Premiere's Lumetri again on the next grade (about a minute, once).", "ok");
    });
  })();
})();
