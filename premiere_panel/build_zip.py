"""Makes RedWedGrade-<version>.zip from premiere_panel/RedWedGrade (the Premiere-only panel; not
served by Studio Ops). Usage: python premiere_panel/build_zip.py [output folder]"""
import re
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE / "RedWedGrade"


def version():
    m = re.search(r'ExtensionBundleVersion="([^"]+)"', (SRC / "CSXS" / "manifest.xml").read_text())
    return m.group(1)


def build(out_dir):
    out = Path(out_dir) / f"RedWedGrade-{version()}.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(SRC.rglob("*")):
            if not f.is_file() or any(p.startswith(".") for p in f.relative_to(SRC).parts):
                continue
            info = zipfile.ZipInfo("RedWedGrade/" + f.relative_to(SRC).as_posix())
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = (0o755 if f.suffix == ".command" else 0o644) << 16   # the Mac installer stays runnable
            z.writestr(info, f.read_bytes())
    return out


if __name__ == "__main__":
    print(build(sys.argv[1] if len(sys.argv) > 1 else HERE))
