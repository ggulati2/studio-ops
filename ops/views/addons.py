"""Addons for editors and team leads: name designs for a couple, drawn in the browser.
Founders keep the font library fresh: switch fonts off, upload new ones."""
import json
import re

from django.conf import settings
from django.contrib import messages
from django.db.models import Q
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render

from .. import addons as A
from ..audit import record
from ..models import AddonFont, AddonLut, Agency, PanelKey, Project
from ..rbac import has_perm, requires, requires_any, requires_panel_key

__all__ = ["addons", "addon_font", "addons_library", "addons_colour", "addon_luts", "addon_lut", "addons_audio",
           "grade_panel", "grade_panel_zip", "panel_luts", "panel_lut"]

MAX_FONT = 3 * 1024 * 1024


@requires("addons.use")
def addons(request):
    """Name designs: the couples of their open films one tap away; every font that's on."""
    films = (Project.objects.filter(Q(editor=request.user) | Q(spells__user=request.user)).exclude(status=Project.CLOSED)
             .select_related("client", "agency").distinct().order_by("deadline"))
    seen, couples = set(), []
    for p in films:
        name = (p.client.name if p.client_id else p.couple).strip()
        if name.lower() in seen:
            continue
        seen.add(name.lower())
        parts = [x.strip() for x in re.split(r"\s*(?:&|\+|\band\b|\bweds\b|\bwith\b|/)\s*", name, maxsplit=1, flags=re.I) if x.strip()]
        when = p.client.wedding_date if p.client_id and p.client.wedding_date else None
        couples.append({"label": name, "a": parts[0] if parts else name, "b": parts[1] if len(parts) > 1 else "",
                        "date": when.isoformat() if when else ""})
    styles = [("monogram", "Monogram"), ("script", "Script signature"), ("classic", "Classic serif"),
              ("modern", "Modern minimal"), ("seal", "Seal"), ("editorial", "Editorial")]
    lib = A.library()
    return render(request, "team/addons.html", {"couples": couples[:12], "fonts_json": json.dumps(lib), "styles": styles,
                                                "n_fonts": len(lib)})


@requires_any("addons.use", "addons.manage")
def addon_font(request, pk):
    """A font a founder uploaded (the built-in ones are static files)."""
    f = get_object_or_404(AddonFont.objects.filter(builtin=False), pk=pk)
    if not f.active and not has_perm(request.user, "addons.manage"):
        return HttpResponse(status=404)
    etag = f'"font-{f.pk}-{f.version}"'
    if etag in request.headers.get("If-None-Match", ""):
        resp = HttpResponse(status=304)
    else:
        resp = HttpResponse(bytes(f.data or b""), content_type=f.content_type or "application/octet-stream")
    resp["ETag"] = etag
    resp["Cache-Control"] = "private, max-age=31536000, immutable"
    resp["X-Content-Type-Options"] = "nosniff"
    return resp


def _say(request, level, text, **extra):
    if request.headers.get("X-Requested-With") == "fetch":
        return JsonResponse({"ok": level != "error", "messages": [{"level": level, "text": text}], **extra})
    getattr(messages, level)(request, text)
    return redirect("addons_library")


@requires("addons.manage")
def addons_library(request):
    """Founders: every font the name designs can use, with a sample. Switch any off (it stops
    appearing in new designs), switch it back on, upload a new font, or remove an uploaded one."""
    if request.method == "POST":
        P, op = request.POST, request.POST.get("op")
        if op == "toggle":
            fam = (P.get("family") or "").strip()
            known = {f[0].lower(): f for f in A.BUILTIN}
            row = AddonFont.objects.filter(family__iexact=fam).first()
            if not row and fam.lower() in known:
                b = known[fam.lower()]
                row = AddonFont.objects.create(family=b[0], kind=b[2], builtin=True, active=True)
            if not row:
                return _say(request, "error", "That font isn't in the library any more.")
            row.active = not row.active
            row.save(update_fields=["active"])
            record(request, "addons.font", row.family, "on" if row.active else "off")
            from django.template.loader import render_to_string
            f = next((x for x in A.library(include_off=True) if x["family"].lower() == row.family.lower()), None)
            swap = [{"sel": f'[data-font-item="{row.family}"]', "mode": "outer",
                     "html": render_to_string("founder/_font_item.html", {"f": f}, request=request)}] if f else []
            return _say(request, "success", f"{row.family} " + ("is back in the designs." if row.active else
                                                                  "won't be used in new designs."), swap=swap)
        if op == "upload":
            fam = re.sub(r"\s+", " ", (P.get("family") or "").strip())[:60]
            kind = P.get("kind") if P.get("kind") in dict(A.KINDS) else A.SCRIPT
            up = request.FILES.get("file")
            if not fam or not re.match(r"^[A-Za-z0-9][A-Za-z0-9 \-']*$", fam):
                return _say(request, "error", "Give the font a plain name (letters, numbers, spaces), e.g. Bonheur Royale.")
            if fam.lower() in A.BUILTIN_NAMES or AddonFont.objects.filter(family__iexact=fam, builtin=False).exists():
                return _say(request, "error", f"There's already a font called {fam}.")
            if not up:
                return _say(request, "error", "Choose the font file (.woff2, .woff, .ttf or .otf).")
            if up.size > MAX_FONT:
                return _say(request, "error", "That file is too big (3 MB at most).")
            data = up.read()
            kindof = A.sniff(data)
            if not kindof:
                return _say(request, "error", "That isn't a font file. Use .woff2, .woff, .ttf or .otf.")
            try:
                lo, hi = int(P.get("weight_min") or 400), int(P.get("weight_max") or P.get("weight_min") or 400)
            except ValueError:
                lo, hi = 400, 400
            lo, hi = max(100, min(lo, 900)), max(100, min(max(lo, hi), 900))
            AddonFont.objects.create(family=fam, kind=kind, data=data, fmt=kindof[0], content_type=kindof[1],
                                     weight_min=lo, weight_max=hi, uploaded_by=request.user)
            record(request, "addons.font_upload", fam, f"{kind}, {len(data) // 1024} KB")
            return _say(request, "success", f"{fam} added. It's in the name designs now.")
        if op == "delete":
            row = AddonFont.objects.filter(pk=P.get("pk") or 0, builtin=False).first()
            if row:
                record(request, "addons.font_delete", row.family)
                row.delete()
                return _say(request, "success", f"{row.family} removed.")
            return _say(request, "error", "That font isn't there any more.")
        return redirect("addons_library")
    lib = A.library(include_off=True)
    groups = [(label, [f for f in lib if f["kind"] == k]) for k, label in A.KINDS]
    return render(request, "founder/addons_library.html", {
        "groups": groups, "kinds": A.KINDS, "fonts_json": json.dumps(lib),
        "n_on": sum(1 for f in lib if f["on"]), "n_all": len(lib)})


# ---------------------------------------------------------------- colour: first round + LUTs
GRADE_DIR = __import__("pathlib").Path(__import__("django.conf", fromlist=["settings"]).settings.BASE_DIR) / "grade_panel"
MAX_LUT = 6 * 1024 * 1024


def panel_version():
    try:
        import re as _re
        m = _re.search(r'ExtensionBundleVersion="([^"]+)"', (GRADE_DIR / "CSXS" / "manifest.xml").read_text())
        return m.group(1) if m else "?"
    except OSError:
        return "?"


def lut_size(text):
    """Grid size of a .cube 3D LUT, or None if it isn't one."""
    m = re.search(r"^\s*LUT_3D_SIZE\s+(\d+)", text, flags=re.M)
    if not m:
        return None
    n = int(m.group(1))
    if not 2 <= n <= 65:
        return None
    rows = sum(1 for ln in text.splitlines() if re.match(r"^\s*-?[\d.]+(e-?\d+)?\s+-?[\d.]+(e-?\d+)?\s+-?[\d.]+(e-?\d+)?\s*$", ln, flags=re.I))
    return n if rows >= n ** 3 else None


def _luts_json():
    return json.dumps([{"id": x.pk, "name": x.name, "agency": x.agency.code or x.agency.name if x.agency_id else "",
                        "size": x.size} for x in AddonLut.objects.select_related("agency").defer("data")])


@requires("addons.use")
def addons_colour(request):
    """Colour first round: the editor drops in an exported teaser / trailer (it stays on their
    computer), picks an agency look (LUT), and gets a grade file the Red Wed Grade panel applies
    in Premiere as real Lumetri settings on each clip."""
    return render(request, "team/addons_colour.html", {
        "luts_json": _luts_json(), "agencies": Agency.objects.filter(active=True).order_by("name"),
        "panel_version": panel_version()})


@requires("addons.use")
def addon_luts(request):
    """Save a LUT for everyone (usually an agency's look)."""
    if request.method != "POST":
        return JsonResponse({"ok": True, "luts": json.loads(_luts_json())})
    P = request.POST
    name = re.sub(r"\s+", " ", (P.get("name") or "").strip())[:80]
    text = P.get("data") or ""
    if not name:
        return JsonResponse({"ok": False, "error": "Give the look a name, e.g. BRC warm."})
    if len(text) > MAX_LUT:
        return JsonResponse({"ok": False, "error": "That LUT is too big (6 MB at most)."})
    n = lut_size(text)
    if not n:
        return JsonResponse({"ok": False, "error": "That isn't a 3D .cube LUT."})
    agency = Agency.objects.filter(pk=P.get("agency") or 0).first()
    lut = AddonLut.objects.create(name=name, agency=agency, data=text, size=n, uploaded_by=request.user)
    record(request, "addons.lut", name, agency.code if agency else "")
    return JsonResponse({"ok": True, "id": lut.pk, "luts": json.loads(_luts_json()),
                         "messages": [{"level": "success", "text": f"Saved {name}" + (f" for {agency.code or agency.name}" if agency else "") + "."}]})


@requires_any("addons.use", "addons.manage")
def addon_lut(request, pk):
    """A saved LUT's .cube text; or remove it (whoever saved it, or a founder)."""
    lut = get_object_or_404(AddonLut, pk=pk)
    if request.method == "POST" and request.POST.get("op") == "delete":
        if lut.uploaded_by_id != request.user.pk and not has_perm(request.user, "addons.manage"):
            return JsonResponse({"ok": False, "error": "Only the person who saved it (or a founder) can remove it."}, status=403)
        record(request, "addons.lut_delete", lut.name)
        lut.delete()
        return JsonResponse({"ok": True, "luts": json.loads(_luts_json())})
    resp = HttpResponse(lut.data, content_type="text/plain; charset=utf-8")
    resp["Cache-Control"] = "private, max-age=3600"
    return resp


@requires("addons.use")
def addons_audio(request):
    """Audio mix: dialogue, music and SFX stems in (they stay on the computer), one mixed WAV out,
    and optionally a Premiere XML with the three tracks and the mix as keyframes."""
    return render(request, "team/addons_audio.html", {})


@requires("addons.use")
def grade_panel(request):
    """The Premiere panel: download, how to use it, and the person's panel key (for agency LUTs).
    POST op=make: a new key (shown once, the old one stops working); op=revoke: no key."""
    new_key = None
    if request.method == "POST":
        op = request.POST.get("op")
        PanelKey.objects.filter(user=request.user).delete()
        if op == "make":
            import hashlib
            import secrets
            new_key = "rwg_" + secrets.token_urlsafe(24)
            PanelKey.objects.create(user=request.user, digest=hashlib.sha256(new_key.encode()).hexdigest(), hint=new_key[-4:])
            record(request, "addons.panel_key", "made")
        else:
            record(request, "addons.panel_key", "removed")
            messages.success(request, "Panel key removed. The panel can't read LUTs until you make a new one.")
            return redirect("grade_panel")
    key = PanelKey.objects.filter(user=request.user).first()
    return render(request, "team/grade_panel.html", {"version": panel_version(), "new_key": new_key, "key": key})


@requires_panel_key("addons.use")
def panel_luts(request):
    """The panel's list of agency LUTs."""
    return JsonResponse({"ok": True, "luts": json.loads(_luts_json())})


@requires_panel_key("addons.use")
def panel_lut(request, pk):
    lut = get_object_or_404(AddonLut, pk=pk)
    return HttpResponse(lut.data, content_type="text/plain; charset=utf-8")


@requires("addons.use")
def grade_panel_zip(request):
    import io
    import zipfile
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(GRADE_DIR.rglob("*")):
            if f.is_file() and not any(part.startswith(".") for part in f.relative_to(GRADE_DIR).parts):
                info = zipfile.ZipInfo("RedWedGrade/" + str(f.relative_to(GRADE_DIR)).replace("\\", "/"))
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = (0o755 if f.suffix == ".command" else 0o644) << 16    # the Mac installer stays runnable
                z.writestr(info, f.read_bytes())
        # the matching engine is shared with the Colour first round page: one copy, in static/
        z.write(settings.BASE_DIR / "static" / "rwgrade.js", "RedWedGrade/js/rwgrade.js")
        # where Studio Ops lives (for agency LUTs); no key in here, that's pasted in the panel
        z.writestr("RedWedGrade/config.json", json.dumps({"server": request.build_absolute_uri("/"), "version": panel_version()}))
    resp = HttpResponse(buf.getvalue(), content_type="application/zip")
    resp["Content-Disposition"] = f'attachment; filename="RedWedGrade-{panel_version()}.zip"'
    return resp
