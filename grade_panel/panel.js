/* Red Wed Grade panel (Premiere Pro, CEP). Grades the open sequence where it is:
   1. lists the clips (host.jsx rwClips) and plans stills where each clip is the one you see
      (not covered by a clip above it), 3 per clip (1 in Quick);
   2. puts the clips' Lumetri basics back to neutral (remembered for Undo), switches titles,
      graphics and adjustment layers off for a moment, and has Premiere save the stills;
   3. the shared engine (js/rwgrade.js, same as Studio Ops) finds the scenes and solves every
      clip's values toward one look; they're written as real Lumetri settings;
   4. with "Check in Premiere": the stills are taken again, what real Lumetri made of the values
      is compared with the engine's model, and every clip is solved again with that difference.
   5. Use a LUT: any .cube / .3dl / .look from the computer goes into Lumetri's own LUT folders.
   Needs Node in the panel (manifest: --enable-nodejs --mixed-context) for files. */
(function () {
  "use strict";
  var cep = window.__adobe_cep__, E = window.RWGrade, TICKS = 254016000000;
  var req = typeof window.require === "function" ? window.require : (window.cep_node && window.cep_node.require);
  var fs = req && req("fs"), pathM = req && req("path"), os = req && req("os");
  var $ = function (id) { return document.getElementById(id); };
  var S = {shots: [], groups: null, hero: null, busy: false, stop: false, undo: null, info: null, pw: 96, ph: 54,
           nudge: {strength: 100, warmth: 0, bright: 0, contrast: 0, sat: 0}, mood: 10};
  var COLORS = ["#e4572e", "#17bebb", "#ffc914", "#76b041", "#9b5de5", "#f15bb5", "#00bbf9", "#fee440", "#c9ada7", "#8ac926"];

  function status(html, cls) { $("status").className = cls || ""; $("status").innerHTML = html || ""; }
  function bar(f) { $("barBox").hidden = f == null; $("bar").style.width = Math.round((f || 0) * 100) + "%"; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]; }); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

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
      var a = c.visible[0], b = c.visible[1], m = Math.min(fr * 2, (b - a) * 0.1), fracs = quick || b - a < 0.9 ? [0.5] : [0.25, 0.5, 0.75];
      var ft = Math.round(fr * TICKS);
      return {id: c.id, name: c.name, start: c.start, end: c.end, track: c.track, lum: c.lum, sel: c.sel,
              times: fracs.map(function (f) { var t = a + m + (b - a - 2 * m) * f; return String(Math.floor(t / fr) * ft); })};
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
    if (!file) throw new Error("Premiere didn't save the still. Update Premiere, or tell the Studio Ops team your version.");
    var bytes = new Uint8Array(fs.readFileSync(file));
    try { fs.unlinkSync(file); } catch (e) { /* fine */ }
    var url = URL.createObjectURL(new Blob([bytes], {type: "image/png"}));
    try {
      return await new Promise(function (res, rej) { var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { rej(new Error("Couldn't read a still from Premiere.")); }; im.src = url; });
    } finally { setTimeout(function () { URL.revokeObjectURL(url); }, 1000); }
  }
  /* each shot's probe: its stills stacked (the same three moments every time), plus a thumbnail */
  async function capture(shots, label, from, to, thumbs) {
    var pw = S.pw, ph = S.ph, c = document.createElement("canvas"), g = c.getContext("2d", {willReadFrequently: true});
    c.width = pw; c.height = ph * 3;
    var tc = document.createElement("canvas"); tc.width = 160; tc.height = Math.round(160 * ph / pw); var tg = tc.getContext("2d");
    var total = shots.reduce(function (t, sh) { return t + sh.times.length; }, 0), done = 0, n = 0, t0 = Date.now(), out = [];
    for (var i = 0; i < shots.length; i++) {
      var sh = shots[i];
      g.clearRect(0, 0, pw, ph * 3);
      for (var k = 0; k < 3; k++) {
        if (S.stop) throw new Error("Stopped.");
        if (k < sh.times.length) {
          var im = await still(sh.times[k], n++);
          g.drawImage(im, 0, ph * k, pw, ph);
          if (thumbs && k === Math.floor((sh.times.length - 1) / 2)) { tg.drawImage(im, 0, 0, tc.width, tc.height); sh.thumb = tc.toDataURL("image/jpeg", 0.8); }
          done++;
        } else g.drawImage(c, 0, 0, pw, ph, 0, ph * k, pw, ph);     // one still: repeat it
      }
      out.push(g.getImageData(0, 0, pw, ph * 3));
      var left = (Date.now() - t0) / done * (total - done) / 1000;
      bar(from + (to - from) * done / total);
      status(label + " " + (i + 1) + " of " + shots.length + (done > 3 ? " · about " + (left > 90 ? Math.round(left / 60) + " min" : Math.round(left) + " s") + " left" : ""));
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

  /* ---------------- grading ---------------- */
  function values(sh) { return E.final(sh.base, S.nudge); }
  function writeAll() {
    var list = S.shots.filter(function (sh) { return sh !== S.hero; }).map(function (sh) { return {id: sh.id, v: values(sh)}; });
    return host("rwWrite", list);
  }
  async function run(useHero) {
    if (S.busy) return;
    if (!fs) return status("This panel needs Premiere Pro 2021 or newer.", "err");
    S.busy = true; S.stop = false; $("cancel").hidden = false; ["grade", "match"].forEach(function (b) { $(b).disabled = true; });
    var t0 = Date.now(), wasReset = false, written = false, before = null;
    try {
      bar(0.01); status("Reading the sequence…");
      var info = await refreshSeq(), p = plan(info, $("onlySel").checked, $("quick").checked), hero = null;
      S.pw = 96; S.ph = Math.max(24, Math.min(170, Math.round(96 * info.h / info.w)));
      if (useHero) {
        var sel = p.shots.filter(function (sh) { return sh.sel; });
        if (sel.length !== 1) throw new Error(sel.length ? "Select just one clip: the one that looks right." : "Select the clip that looks right first (click it in the timeline).");
        hero = sel[0];
        if ($("onlySel").checked) p = plan(info, false, $("quick").checked), hero = p.shots.filter(function (sh) { return sh.id === hero.id; })[0];
      }
      if (!p.shots.length) throw new Error($("onlySel").checked ? "Select the clips to grade first." : "No footage clips in this sequence.");
      var targets = p.shots.filter(function (sh) { return !hero || sh.id !== hero.id; });
      // remember the Lumetri values now (Undo), then start every clip from neutral
      before = await host("rwRead", targets.map(function (sh) { return sh.id; }));
      var reset = targets.filter(function (sh) { return before[sh.id]; }).map(function (sh) { return {id: sh.id, v: E.identity()}; });
      if (reset.length) { wasReset = true; await host("rwWrite", reset); }
      var verify = $("verify").checked;
      var probes = await withCleanTimeline(p.others, function () { return capture(p.shots, "Looking at clip", 0.02, verify ? 0.47 : 0.92, true); });
      p.shots.forEach(function (sh, i) { sh.probe = probes[i]; E.prepare(sh, S.pw, S.ph); });
      S.shots = p.shots; S.hero = hero; S.groups = null; S.gain = S.gain || null; S.landed = null; S.heroReal = null;   // what we learnt about this Premiere's Lumetri stays for the session
      status("Matching the clips…"); await wait(20);
      S.groups = E.grade(S.shots, {hero: hero, mood: S.mood, gain: S.gain});
      var w = await writeAll(); written = true; S.undo = before;
      if (verify) await check(0.5, 0.97);
      bar(1);
      var secs = Math.round((Date.now() - t0) / 1000);
      status("Done: <b>" + targets.length + "</b> clips graded in " + (secs > 90 ? Math.round(secs / 60) + " min" : secs + " s") +
             (hero ? ", matched to <b>" + esc(hero.name) + "</b>" : "") + (w.added ? " (" + w.added + " got a new Lumetri Color)" : "") +
             (p.hidden ? ". " + p.hidden + " clips are hidden under others and were left alone" : "") + "." +
             (w.missing && w.missing.length ? '<br><span class="err">Couldn\'t find these Lumetri sliders: ' + esc(w.missing.join(", ")) + ". Tell the Studio Ops team your Premiere version.</span>" : "") +
             '<br><span class="muted">Every clip has real Lumetri values now: change any of them. Undo puts back what was there.</span>', "ok");
      $("after").hidden = false; showShots();
    } catch (e) {
      bar(null);
      var msg = esc(e.message);
      if (wasReset && !written) {                       // stopped half way: the clips get their own values back
        try { await host("rwWrite", Object.keys(before).map(function (id) { return {id: id, v: before[id] || E.identity()}; })); msg += " The clips are as they were."; }
        catch (e2) { msg += " Couldn't put the old Lumetri values back: check the clips."; }
      }
      status(msg, "err");
      if (written) $("after").hidden = false;
    } finally {
      S.busy = false; $("cancel").hidden = true; ["grade", "match"].forEach(function (b) { $(b).disabled = false; });
      cleanTmp();
    }
  }
  /* what did real Lumetri do? take the stills again and measure every clip. Two things are learnt:
     how strongly this Premiere's Lumetri acts compared with the engine's model (gain, the same for
     every clip), and what each clip did differently on top of that (its own error). Every clip is
     solved again with both, written, and looked at once more: a clip that came out further from
     where it should be than before gets its earlier values back. */
  async function check(from, to) {
    var info = await refreshSeq(), others = plan(info, false, true).others, mid = from + (to - from) / 2;
    var list = S.shots.filter(function (sh) { return sh !== S.hero; }), idx = function (sh) { return S.shots.indexOf(sh); };
    var outs = await withCleanTimeline(others, function () { return capture(S.shots, "Checking clip", from, mid, true); });
    S.gain = E.calibrate(list, list.map(function (sh) { return outs[idx(sh)]; }), values);
    E.residual(list, list.map(function (sh) { return outs[idx(sh)]; }), values, S.gain);
    if (S.hero) S.heroReal = E.realLook(S.hero, outs[idx(S.hero)]);      // the reference as Premiere really shows it
    var before = list.map(function (sh) { return {base: sh.base, err: sh.err, real: sh.real, thumb: sh.thumb, vals: values(sh)}; });
    status("Correcting every clip…"); await wait(20);
    S.groups = E.grade(S.shots, {hero: S.hero, mood: S.mood, groups: S.groups, gain: S.gain, heroReal: S.heroReal});
    await writeAll();
    var outs2 = await withCleanTimeline(others, function () { return capture(S.shots, "Checking the correction, clip", mid, to, true); });
    var back = [], landed = 0;
    list.forEach(function (sh, i) {
      var b = before[i], now = E.realLook(sh, outs2[idx(sh)]), m1 = E.miss(b.real, sh.goal), m2 = E.miss(now, sh.goal);
      b.vals2 = values(sh); b.real2 = now;
      if (m2 > m1 * 1.05) {                       // worse than before: put the earlier values back
        sh.base = b.base; sh.err = b.err; sh.real = b.real; sh.thumb = b.thumb; sh.miss = m1; back.push(sh);
      } else {
        E.residual([sh], [outs2[idx(sh)]], values, S.gain); sh.miss = m2;
      }
      if (sh.miss < 1) landed++;
    });
    if (back.length) await host("rwWrite", back.map(function (sh) { return {id: sh.id, v: values(sh)}; }));
    // one more round for the clips still visibly off: each has been seen twice now, which shows how
    // strongly Lumetri acts on that clip; aim from there. Each clip keeps the best of its three tries.
    var again = list.filter(function (sh) { return sh.miss >= 1; });
    if (again.length && !S.stop) {
      var keep = again.map(function (sh) { return {base: sh.base, err: sh.err, real: sh.real, thumb: sh.thumb, miss: sh.miss}; });
      status("Fine-tuning " + again.length + " clips…"); await wait(20);
      again.forEach(function (sh) { var b = before[list.indexOf(sh)]; sh.base = E.solve(sh, E.secant(sh, b.vals, b.real, b.vals2, b.real2, S.gain)); });
      await host("rwWrite", again.map(function (sh) { return {id: sh.id, v: values(sh)}; }));
      var outs3 = await withCleanTimeline(others, function () { return capture(again, "Fine-tuning clip", to, to, true); });
      var undo3 = [];
      again.forEach(function (sh, i) {
        var r3 = E.realLook(sh, outs3[i]), m3 = E.miss(r3, sh.goal);
        if (m3 > keep[i].miss) { sh.base = keep[i].base; sh.err = keep[i].err; sh.real = keep[i].real; sh.thumb = keep[i].thumb; undo3.push(sh); }
        else { E.residual([sh], [outs3[i]], values, S.gain); sh.miss = m3; if (m3 < 1) landed++; }
      });
      if (undo3.length) await host("rwWrite", undo3.map(function (sh) { return {id: sh.id, v: values(sh)}; }));
    }
    S.landed = {n: landed, of: list.length};
  }
  function showShots() {
    var box = $("shots"); box.innerHTML = "";
    S.shots.forEach(function (sh) {
      var b = document.createElement("button"); b.className = "shot" + (sh === S.hero ? " ref" : ""); b.title = sh.name;
      b.innerHTML = (sh.thumb ? '<img alt="" src="' + sh.thumb + '">' : "") + '<i style="background:' + COLORS[sh.group % COLORS.length] + '"></i>';
      b.addEventListener("click", function () { host("rwPlayhead", sh.times[Math.floor((sh.times.length - 1) / 2)]).catch(function () {}); });
      box.appendChild(b);
    });
    $("summary").textContent = S.shots.length + " clips in " + S.groups.length + " scenes" + (S.hero ? " · matched to " + S.hero.name : " · matched to the film's look") +
      (S.landed ? " · checked in Premiere: " + S.landed.n + " of " + S.landed.of + " clips land within a just-visible difference" : "");
  }

  /* sliders: no new stills needed, only the sums and the Lumetri values */
  var tmr = 0;
  function regrade(full) {
    clearTimeout(tmr);
    tmr = setTimeout(function () {
      if (S.busy || !S.shots.length) return;
      if (full) S.groups = E.grade(S.shots, {hero: S.hero, mood: S.mood, groups: S.groups, gain: S.gain, heroReal: S.heroReal});
      writeAll().then(function () { status("Updated.", "ok"); showShots(); }).catch(function (e) { status(esc(e.message), "err"); });
    }, 350);
  }
  $("mood").addEventListener("input", function () { S.mood = +this.value; $("o-mood").textContent = this.value + "%"; regrade(true); });
  Array.prototype.forEach.call(document.querySelectorAll("[data-nudge]"), function (el) {
    el.addEventListener("input", function () {
      S.nudge[el.id] = +el.value;
      $("o-" + el.id).textContent = el.id === "strength" ? el.value + "%" : (el.value > 0 ? "+" : "") + el.value;
      regrade(false);
    });
  });
  $("grade").addEventListener("click", function () { run(false); });
  $("match").addEventListener("click", function () { run(true); });
  $("cancel").addEventListener("click", function () { S.stop = true; status("Stopping…"); });
  $("recheck").addEventListener("click", async function () {
    if (S.busy || !S.shots.length) return;
    S.busy = true; S.stop = false; $("cancel").hidden = false;
    try { await check(0.02, 0.97); bar(1); status("Checked and corrected.", "ok"); }
    catch (e) { bar(null); status(esc(e.message), "err"); }
    finally { S.busy = false; $("cancel").hidden = true; cleanTmp(); }
  });
  $("undo").addEventListener("click", function () {
    if (!S.undo || S.busy) return;
    var list = Object.keys(S.undo).map(function (id) { return {id: id, v: S.undo[id] || E.identity()}; });
    host("rwWrite", list).then(function () {
      S.undo = null; S.shots = []; $("after").hidden = true; bar(null);
      status("Put back as it was before.", "ok");
    }).catch(function (e) { status(esc(e.message), "err"); });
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
    var box = $("luts"); box.innerHTML = "";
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
      });
    });
    if (!n) box.innerHTML = '<p class="muted">No LUTs of yours in Lumetri yet.</p>';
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

  /* ---------------- a grade file made on the Colour first round web page ---------------- */
  var gradeFile = null;
  $("file").addEventListener("change", function () {
    var f = this.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        gradeFile = JSON.parse(rd.result);
        if (gradeFile.tool !== "Red Wed Grade" || !gradeFile.shots) throw new Error("no");
        $("fileSummary").innerHTML = "<b>" + gradeFile.shots.length + "</b> shots · " + esc(gradeFile.source || f.name);
        $("apply").disabled = false; $("fileStatus").textContent = "";
      } catch (e) { gradeFile = null; $("apply").disabled = true; $("fileStatus").innerHTML = '<span class="err">That isn\'t a Red Wed grade file.</span>'; }
    };
    rd.readAsText(f);
  });
  $("apply").addEventListener("click", function () {
    if (!gradeFile) return;
    cep.evalScript("rwApply(" + JSON.stringify(gradeFile) + "," + ($("onlySel").checked ? "true" : "false") + ")", function (r) {
      var p = String(r || "").split("|");
      $("fileStatus").innerHTML = p[0] === "OK" ? '<span class="ok">Done: <b>' + p[1] + "</b> clips graded.</span>" : '<span class="err">' + esc(p[1] || r) + "</span>";
    });
  });
  $("remove").addEventListener("click", function () {
    if (!window.confirm("Reset Temperature, Tint, Exposure, Contrast, Highlights, Shadows, Whites, Blacks and Saturation on " + ($("onlySel").checked ? "the selected clips" : "every clip in this sequence") + "?")) return;
    cep.evalScript("rwRemove(" + ($("onlySel").checked ? "true" : "false") + ")", function (r) {
      var p = String(r || "").split("|"); $("fileStatus").textContent = p[0] === "OK" ? "Reset " + p[1] + " clips." : (p[1] || r);
    });
  });

  /* ---------------- start ---------------- */
  (function start() {
    var cfg = {};
    try {
      var ext = decodeURI(String(cep.getSystemPath("extension")).replace(/^file:\/{2,3}/, process.platform === "win32" ? "" : "/"));
      cfg = JSON.parse(fs.readFileSync(pathM.join(ext, "config.json"), "utf8"));
    } catch (e) { /* not in Premiere, or no config */ }
    $("ver").textContent = "Red Wed Grade " + (cfg.version || "");
    listLuts();
    if (!cep) { status("This only works inside Premiere Pro (Window → Extensions → Red Wed Grade).", "err"); return; }
    refreshSeq().catch(function () {});
    window.addEventListener("focus", function () { if (!S.busy) refreshSeq().catch(function () {}); });
  })();
})();
