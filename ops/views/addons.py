"""Addons for editors and team leads: name designs for a couple, drawn in the browser.
Founders keep the font library fresh: switch fonts off, upload new ones."""
import json
import re

from django.contrib import messages
from django.db.models import Q
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render

from .. import addons as A
from ..audit import record
from ..models import AddonFont, Project
from ..rbac import has_perm, requires, requires_any

__all__ = ["addons", "addon_font", "addons_library"]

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
