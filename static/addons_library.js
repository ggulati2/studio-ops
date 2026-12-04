/* Name design fonts (founders): show each font's sample in its own face (loaded only as it
   scrolls into view), and switch fonts on / off in place. No inline JS (CSP). */
(function () {
  "use strict";
  var doc = document, root = doc.querySelector("[data-fontlib]");
  if (!root) return;
  var lib = JSON.parse(root.getAttribute("data-fonts") || "[]"), faces = {};
  lib.forEach(function (f) {
    try { faces[f.family] = new FontFace(f.family, "url(" + f.url + ")", {weight: f.w[0] + " " + f.w[1]}); doc.fonts.add(faces[f.family]); } catch (e) { /* bad file */ }
  });
  function paint(el) {
    var fam = el.getAttribute("data-sample"), face = faces[fam];
    if (!face || el.dataset.done) return;
    el.dataset.done = "1";
    face.load().then(function () { el.style.fontFamily = '"' + fam + '"'; el.classList.add("ready"); })
      .catch(function () { el.textContent = "This font file won't load"; });
  }
  function watch() {
    var items = root.querySelectorAll("[data-sample]");
    if (!("IntersectionObserver" in window)) { Array.prototype.forEach.call(items, paint); return; }
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { paint(e.target); io.unobserve(e.target); } }); }, {rootMargin: "200px"});
    Array.prototype.forEach.call(items, function (el) { io.observe(el); });
  }
  watch();
  doc.addEventListener("studio:parts", watch);
  // a card redrawn after switching it on / off: show its sample again
  new MutationObserver(function () { watch(); }).observe(root, {childList: true, subtree: true});
})();
