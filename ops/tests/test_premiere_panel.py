"""Red Wed Grade 2.2: the Premiere-only panel in premiere_panel/ (sent to editors as a zip, not
served by Studio Ops). It must build, be complete, and never talk to Studio Ops."""
import importlib.util
import tempfile
import zipfile
from pathlib import Path

from django.conf import settings
from django.test import SimpleTestCase

ROOT = Path(settings.BASE_DIR) / "premiere_panel"


class PremierePanel(SimpleTestCase):
    def _build(self):
        spec = importlib.util.spec_from_file_location("build_zip", ROOT / "build_zip.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        out = Path(tempfile.mkdtemp())
        return mod, zipfile.ZipFile(mod.build(out))

    def test_zip_is_complete(self):
        mod, z = self._build()
        self.assertEqual(mod.version(), "2.5.6")
        names = z.namelist()
        for f in ("CSXS/manifest.xml", "host.jsx", "index.html", "panel.js", "js/rwgrade.js",
                  "install-windows.bat", "install-mac.command", "README.txt"):
            self.assertIn("RedWedGrade/" + f, names)
        self.assertTrue(z.getinfo("RedWedGrade/install-mac.command").external_attr >> 16 & 0o111)
        manifest = z.read("RedWedGrade/CSXS/manifest.xml").decode()
        self.assertIn('ExtensionBundleId="in.redwed.grade"', manifest)      # replaces older installs
        self.assertIn("--enable-nodejs", manifest)

    def test_premiere_only(self):
        _, z = self._build()
        text = "".join(z.read(n).decode("utf-8", "ignore") for n in z.namelist() if n.endswith((".js", ".jsx", ".html", ".json")))
        for word in ("Authorization", "http://", "https://", "Studio Ops", "config.json", "rwApply"):
            self.assertNotIn(word, text, word)

    def test_moodboard_and_engine(self):
        _, z = self._build()
        page = z.read("RedWedGrade/index.html").decode()
        for bit in ('data-pick="natural"', 'data-pick="cinematic"', 'id="mb-before"', 'id="boardCancel"', 'id="report"', 'id="logWarn"'):
            self.assertIn(bit, page)
        engine = z.read("RedWedGrade/js/rwgrade.js").decode()
        for fn in ("function weights(", "function solve(", "function secant(", "function why(", "cinematic:"):
            self.assertIn(fn, engine)
        host = z.read("RedWedGrade/host.jsx").decode()
        self.assertIn("getMediaPath", host)                                  # same camera file helps find scenes
        self.assertIn("function rwLutTry(", host)                            # 2.5.1: can a script set a LUT?
        self.assertIn('id="lutTest"', page)

    def test_portal_does_not_serve_it(self):
        src = (Path(settings.BASE_DIR) / "ops" / "views" / "addons.py").read_text()
        self.assertNotIn("premiere_panel", src)
