/* Red Wed Grade: runs inside Premiere Pro (ExtendScript, ES3). The panel (panel.js) grades the open
   sequence itself: it lists the clips (rwClips), takes stills of the timeline (rwFrame, through
   Premiere's QE scripting: exportFramePNG), and writes real Lumetri Color values per clip
   (rwWrite). Nothing is baked in: every slider can be changed afterwards (round two).
   rwApply still applies a grade file from Studio Ops (Addons → Colour first round).
   ExtendScript has no JSON: answers are "OK|<json>" made by rwJson; inputs arrive as literals. */

var RW_NAMES = {
  temperature: ["Temperature"], tint: ["Tint"], exposure: ["Exposure"], contrast: ["Contrast"],
  highlights: ["Highlights"], shadows: ["Shadows"], whites: ["Whites"], blacks: ["Blacks"], saturation: ["Saturation"]
};
var RW_DEFAULTS = {temperature: 0, tint: 0, exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, saturation: 100};

function rwLumetri(clip) {
  var comps = clip.components;
  for (var i = 0; i < comps.numItems; i++) {
    var c = comps[i];
    if (c.displayName == "Lumetri Color" || c.matchName == "AE.ADBE Lumetri") return c;
  }
  return null;
}

/* adding an effect needs the QE side of Premiere's scripting; find the same clip there */
function rwAddLumetri(qseq, trackIndex, clip) {
  var effect = qe.project.getVideoEffectByName("Lumetri Color");
  if (!effect) return false;
  var t = qseq.getVideoTrackAt(trackIndex), want = clip.start.seconds;
  for (var i = 0; i < t.numItems; i++) {
    var it = t.getItemAt(i);
    if (!it || it.type == "Empty") continue;
    var secs = (it.start && it.start.secs !== undefined) ? it.start.secs : NaN;
    if (it.name == clip.name && Math.abs(secs - want) < 0.06) { it.addVideoEffect(effect); return true; }
  }
  return false;
}

function rwSet(comp, vals) {
  var props = comp.properties, set = 0, missing = [];
  for (var key in vals) {
    if (!RW_NAMES[key]) continue;
    var done = false;
    for (var i = 0; i < props.numItems && !done; i++) {      // the first match is Basic Correction (it comes first)
      var p = props[i];
      for (var n = 0; n < RW_NAMES[key].length; n++) {
        if (p.displayName == RW_NAMES[key][n]) {
          try { p.setValue(vals[key], true); set++; } catch (e) { /* keep going */ }
          done = true; break;
        }
      }
    }
    if (!done) missing.push(key);
  }
  return {set: set, missing: missing};
}

function rwIsMedia(clip) {          // skip titles, graphics, adjustment layers, colour mattes
  try {
    var pi = clip.projectItem;
    if (!pi) return false;
    if (pi.getMediaPath && !pi.getMediaPath()) return false;
    return true;
  } catch (e) { return false; }
}

function rwEachClip(fn, onlySelected) {
  var seq = app.project.activeSequence;
  for (var t = 0; t < seq.videoTracks.numTracks; t++) {
    var tr = seq.videoTracks[t];
    for (var c = 0; c < tr.clips.numItems; c++) {
      var cl = tr.clips[c];
      if (onlySelected && !(cl.isSelected && cl.isSelected())) continue;
      if (!rwIsMedia(cl)) continue;
      fn(cl, t);
    }
  }
}

function rwApply(grade, onlySelected) {
  var seq = app.project.activeSequence;
  if (!seq) return "ERR|Open the sequence you exported first (click its timeline).";
  if (!grade || !grade.shots || !grade.shots.length) return "ERR|That grade file has no shots.";
  app.enableQE();
  var qseq = qe.project.getActiveSequence();
  var applied = 0, added = 0, skipped = 0, miss = {}, shots = grade.shots;
  rwEachClip(function (cl, t) {
    var a = cl.start.seconds, b = cl.end.seconds, best = null, bestO = 0;
    for (var s = 0; s < shots.length; s++) {
      var o = Math.min(b, shots[s].end) - Math.max(a, shots[s].start);
      if (o > bestO) { bestO = o; best = shots[s]; }
    }
    if (!best) { skipped++; return; }
    var lum = rwLumetri(cl);
    if (!lum && rwAddLumetri(qseq, t, cl)) { added++; lum = rwLumetri(cl); }
    if (!lum) { skipped++; return; }
    var r = rwSet(lum, best.lumetri);
    if (r.set) applied++;
    for (var m = 0; m < r.missing.length; m++) miss[r.missing[m]] = 1;
  }, onlySelected);
  var list = [];
  for (var k in miss) list.push(k);
  return "OK|" + applied + "|" + added + "|" + skipped + "|" + list.join(",");
}

function rwRemove(onlySelected) {
  if (!app.project.activeSequence) return "ERR|Open the sequence first.";
  var reset = 0;
  rwEachClip(function (cl) {
    var lum = rwLumetri(cl);
    if (lum && rwSet(lum, RW_DEFAULTS).set) reset++;
  }, onlySelected);
  return "OK|" + reset;
}

function rwPing() {
  var seq = app.project.activeSequence;
  return "OK|" + (seq ? seq.name : "");
}

/* ---------------------------------------------------------------- grading inside Premiere */
var RW_TICKS = 254016000000;

function rwJson(v) {
  if (v === null || v === undefined) return "null";
  var t = typeof v;
  if (t == "number") return isFinite(v) ? String(v) : "null";
  if (t == "boolean") return v ? "true" : "false";
  if (t == "string") return '"' + v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t").replace(/[\x00-\x1f]/g, "") + '"';
  if (v instanceof Array) { var a = []; for (var i = 0; i < v.length; i++) a.push(rwJson(v[i])); return "[" + a.join(",") + "]"; }
  var o = [];
  for (var k in v) if (v.hasOwnProperty(k)) o.push(rwJson(String(k)) + ":" + rwJson(v[k]));
  return "{" + o.join(",") + "}";
}

function rwKind(clip) {             // "media" (footage, stills, nested sequences: gets graded) or "other" (titles, graphics, adjustment layers, mattes)
  try {
    var pi = clip.projectItem;
    if (!pi) return "other";
    if (pi.isSequence && pi.isSequence()) return "media";
    if (pi.isAdjustmentLayer && pi.isAdjustmentLayer()) return "other";
    if (pi.getMediaPath && !pi.getMediaPath()) return "other";
    return "media";
  } catch (e) { return "other"; }
}

function rwFind(id) {
  var seq = app.project.activeSequence;
  if (!seq) return null;
  for (var t = 0; t < seq.videoTracks.numTracks; t++) {
    var tr = seq.videoTracks[t];
    for (var c = 0; c < tr.clips.numItems; c++) {
      var cl = tr.clips[c];
      if (String(cl.nodeId) == String(id)) return {clip: cl, track: t};
    }
  }
  return null;
}

/* everything the panel needs to plan the stills: the sequence, its tracks and clips */
function rwClips() {
  var seq = app.project.activeSequence;
  if (!seq) return "ERR|Open your sequence first (click its timeline).";
  var out = {name: seq.name, w: Number(seq.frameSizeHorizontal) || 1920, h: Number(seq.frameSizeVertical) || 1080,
             frame: Number(seq.timebase) / RW_TICKS || 1 / 25, cti: String(seq.getPlayerPosition().ticks), tracks: []};
  for (var t = 0; t < seq.videoTracks.numTracks; t++) {
    var tr = seq.videoTracks[t], muted = false, list = [];
    try { muted = tr.isMuted ? !!tr.isMuted() : false; } catch (e) { /* older Premiere */ }
    for (var c = 0; c < tr.clips.numItems; c++) {
      var cl = tr.clips[c], sel = false, off = false;
      try { sel = !!cl.isSelected(); } catch (e2) { /* ignore */ }
      try { off = cl.disabled === true; } catch (e3) { /* ignore */ }
      list.push({id: String(cl.nodeId), name: String(cl.name), start: cl.start.seconds, end: cl.end.seconds,
                 kind: rwKind(cl), sel: sel, off: off, lum: !!rwLumetri(cl)});
    }
    out.tracks.push({index: t, muted: muted, clips: list});
  }
  return "OK|" + rwJson(out);
}

/* a still of the timeline at this time, as Premiere shows it (all effects), saved as a PNG */
function rwFrame(ticks, path) {
  var seq = app.project.activeSequence;
  if (!seq) return "ERR|The sequence was closed.";
  seq.setPlayerPosition(String(ticks));
  app.enableQE();
  var q = qe.project.getActiveSequence();
  if (!q || !q.exportFramePNG) return "ERR|This Premiere can't export stills to the panel.";
  var tc = q.CTI.timecode;
  q.exportFramePNG(tc, path);
  return "OK|" + tc;
}

function rwPlayhead(ticks) {
  var seq = app.project.activeSequence;
  if (seq) seq.setPlayerPosition(String(ticks));
  return "OK";
}

/* the clips' Lumetri basics now (to put them back with Undo); null where a clip has no Lumetri */
function rwRead(ids) {
  var out = {};
  for (var i = 0; i < ids.length; i++) {
    var f = rwFind(ids[i]), lum = f && rwLumetri(f.clip);
    if (!lum) { out[ids[i]] = null; continue; }
    var vals = {}, props = lum.properties;
    for (var key in RW_NAMES) {
      for (var p = 0; p < props.numItems; p++) {
        if (props[p].displayName == RW_NAMES[key][0]) { try { vals[key] = Number(props[p].getValue()); } catch (e) { /* ignore */ } break; }
      }
    }
    out[ids[i]] = vals;
  }
  return "OK|" + rwJson(out);
}

/* write values: [{id, v: {temperature: …}}]; adds Lumetri Color where a clip has none */
function rwWrite(list) {
  var seq = app.project.activeSequence;
  if (!seq) return "ERR|The sequence was closed.";
  app.enableQE();
  var qseq = qe.project.getActiveSequence(), set = 0, added = 0, lost = 0, miss = {};
  for (var i = 0; i < list.length; i++) {
    var f = rwFind(list[i].id);
    if (!f) { lost++; continue; }
    var lum = rwLumetri(f.clip);
    if (!lum && rwAddLumetri(qseq, f.track, f.clip)) { added++; lum = rwLumetri(f.clip); }
    if (!lum) { lost++; continue; }
    var r = rwSet(lum, list[i].v);
    if (r.set) set++;
    for (var m = 0; m < r.missing.length; m++) miss[r.missing[m]] = 1;
  }
  var names = [];
  for (var k in miss) names.push(k);
  return "OK|" + rwJson({set: set, added: added, lost: lost, missing: names});
}

/* switch clips off / back on (titles, graphics and adjustment layers while the stills are taken) */
function rwDisable(ids, off) {
  var n = 0;
  for (var i = 0; i < ids.length; i++) {
    var f = rwFind(ids[i]);
    if (!f) continue;
    try { f.clip.disabled = !!off; n++; } catch (e) { /* older Premiere: can't */ }
  }
  return "OK|" + n;
}
