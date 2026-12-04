/* Red Wed Grade panel: reads a grade file and asks Premiere (host.jsx) to apply it. */
(function () {
  "use strict";
  var cep = window.__adobe_cep__, grade = null, text = "";
  var $ = function (id) { return document.getElementById(id); };
  function run(script, cb) {
    if (!cep) { $("status").innerHTML = '<span class="err">This only works inside Premiere Pro (Window → Extensions → Red Wed Grade).</span>'; return; }
    cep.evalScript(script, cb || function () {});
  }
  function status(html, cls) { $("status").className = cls || ""; $("status").innerHTML = html; }
  run("rwPing()", function (r) { var p = String(r || "").split("|"); $("seq").textContent = p[1] ? "Open sequence: " + p[1] : "Open a sequence to apply a grade."; });
  $("file").addEventListener("change", function () {
    var f = this.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        grade = JSON.parse(rd.result); text = JSON.stringify(grade);
        if (grade.tool !== "Red Wed Grade" || !grade.shots) throw new Error("not a grade file");
        $("summary").innerHTML = "<b>" + grade.shots.length + "</b> shots · " + (grade.source || f.name) + " · " + Math.round(grade.duration || 0) + " s";
        $("apply").disabled = false;
        $("lookbox").hidden = !grade.look;
        if (grade.look) $("look").textContent = grade.look.name + (grade.look.strength != null && grade.look.strength !== 100 ? " at " + grade.look.strength + "%" : "");
        status("");
      } catch (e) { grade = null; $("apply").disabled = true; status("That isn't a Red Wed grade file. Download it from Studio Ops → Addons → Colour first round.", "err"); }
    };
    rd.readAsText(f);
  });
  $("apply").addEventListener("click", function () {
    if (!grade) return;
    $("apply").disabled = true; status("Applying…");
    run("rwApply(" + text + "," + ($("sel").checked ? "true" : "false") + ")", function (r) {
      $("apply").disabled = false;
      var p = String(r || "").split("|");
      if (p[0] !== "OK") return status(p[1] || ("Premiere said: " + r), "err");
      var msg = "Done: <b>" + p[1] + "</b> clips graded" + (+p[2] ? " (" + p[2] + " got a new Lumetri Color)" : "") + (+p[3] ? ", " + p[3] + " left as they were" : "") + ".";
      if (p[4]) msg += '<br><span class="err">Couldn\'t find these Lumetri sliders: ' + p[4] + ". Tell the Studio Ops team your Premiere version.</span>";
      status(msg + '<br><span class="muted">Open Lumetri on any clip to see and change the values. To start again, press Remove.</span>', "ok");
    });
  });
  $("remove").addEventListener("click", function () {
    if (!window.confirm("Reset Temperature, Tint, Exposure, Contrast, Highlights, Shadows, Whites, Blacks and Saturation on " + ($("sel").checked ? "the selected clips" : "every clip in this sequence") + "?")) return;
    run("rwRemove(" + ($("sel").checked ? "true" : "false") + ")", function (r) {
      var p = String(r || "").split("|");
      status(p[0] === "OK" ? "Reset " + p[1] + " clips." : (p[1] || r), p[0] === "OK" ? "ok" : "err");
    });
  });
})();
