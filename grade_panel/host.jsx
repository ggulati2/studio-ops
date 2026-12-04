/* Red Wed Grade: runs inside Premiere Pro (ExtendScript, ES3). Applies a grade file from Studio Ops
   (Addons → Colour first round) as real Lumetri Color settings on the clips of the open sequence.
   Each clip gets the values of the shot it overlaps most. Nothing is baked in: every slider can be
   changed afterwards (round two). */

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
