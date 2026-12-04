"""Addons · name designs: the font library.

Built-in fonts are free (SIL Open Font License) wedding fonts kept in static/fonts/addons/.
Founders can switch any of them off and upload more (AddonFont rows); the name-design page
uses every font that's on, grouped by kind, so the designs keep changing."""
from django.templatetags.static import static
from django.urls import reverse

SCRIPT, SERIF, SANS, DISPLAY = "script", "serif", "sans", "display"
KINDS = [(SCRIPT, "Script (handwritten)"), (SERIF, "Serif (classic)"), (SANS, "Sans (modern)"), (DISPLAY, "Decorative")]

# (family, file in static/fonts/addons, kind, (lightest, boldest) weight it has)
BUILTIN = [
    ("Great Vibes", "GreatVibes-Regular", SCRIPT, (400, 400)),
    ("Alex Brush", "AlexBrush-Regular", SCRIPT, (400, 400)),
    ("Pinyon Script", "PinyonScript-Regular", SCRIPT, (400, 400)),
    ("Parisienne", "Parisienne-Regular", SCRIPT, (400, 400)),
    ("Allura", "Allura-Regular", SCRIPT, (400, 400)),
    ("Tangerine", "Tangerine-Regular", SCRIPT, (400, 400)),
    ("Italianno", "Italianno-Regular", SCRIPT, (400, 400)),
    ("Monsieur La Doulaise", "MonsieurLaDoulaise-Regular", SCRIPT, (400, 400)),
    ("Mrs Saint Delafield", "MrsSaintDelafield-Regular", SCRIPT, (400, 400)),
    ("Herr Von Muellerhoff", "HerrVonMuellerhoff-Regular", SCRIPT, (400, 400)),
    ("Rouge Script", "RougeScript-Regular", SCRIPT, (400, 400)),
    ("Petit Formal Script", "PetitFormalScript-Regular", SCRIPT, (400, 400)),
    ("Sacramento", "Sacramento-Regular", SCRIPT, (400, 400)),
    ("Imperial Script", "ImperialScript-Regular", SCRIPT, (400, 400)),
    ("Ballet", "Ballet", SCRIPT, (400, 400)),
    ("WindSong", "WindSong-Regular", SCRIPT, (400, 400)),
    ("Corinthia", "Corinthia-Regular", SCRIPT, (400, 400)),
    ("Ephesis", "Ephesis-Regular", SCRIPT, (400, 400)),
    ("Birthstone", "Birthstone-Regular", SCRIPT, (400, 400)),
    ("The Nautigal", "TheNautigal-Regular", SCRIPT, (400, 400)),
    ("Luxurious Script", "LuxuriousScript-Regular", SCRIPT, (400, 400)),
    ("Fleur De Leah", "FleurDeLeah-Regular", SCRIPT, (400, 400)),
    ("Dancing Script", "DancingScript", SCRIPT, (400, 700)),
    ("Mea Culpa", "MeaCulpa-Regular", SCRIPT, (400, 400)),
    ("Love Light", "LoveLight-Regular", SCRIPT, (400, 400)),
    ("Cormorant Garamond", "CormorantGaramond", SERIF, (300, 700)),
    ("Cormorant Infant", "CormorantInfant", SERIF, (300, 700)),
    ("Cinzel", "Cinzel", SERIF, (400, 900)),
    ("Playfair Display", "PlayfairDisplay", SERIF, (400, 900)),
    ("Playfair Display SC", "PlayfairDisplaySC-Regular", SERIF, (400, 400)),
    ("Bodoni Moda", "BodoniModa", SERIF, (400, 900)),
    ("Marcellus", "Marcellus-Regular", SERIF, (400, 400)),
    ("Gilda Display", "GildaDisplay-Regular", SERIF, (400, 400)),
    ("Italiana", "Italiana-Regular", SERIF, (400, 400)),
    ("Prata", "Prata-Regular", SERIF, (400, 400)),
    ("Forum", "Forum-Regular", SERIF, (400, 400)),
    ("Bellefair", "Bellefair-Regular", SERIF, (400, 400)),
    ("Libre Caslon Display", "LibreCaslonDisplay-Regular", SERIF, (400, 400)),
    ("EB Garamond", "EBGaramond", SERIF, (400, 800)),
    ("Della Respira", "DellaRespira-Regular", SERIF, (400, 400)),
    ("Cinzel Decorative", "CinzelDecorative-Regular", DISPLAY, (400, 400)),
    ("Limelight", "Limelight-Regular", DISPLAY, (400, 400)),
    ("Montserrat", "Montserrat", SANS, (100, 900)),
    ("Josefin Sans", "JosefinSans", SANS, (100, 700)),
    ("Raleway", "Raleway", SANS, (100, 900)),
    ("Jost", "Jost", SANS, (100, 900)),
    ("Poiret One", "PoiretOne-Regular", SANS, (400, 400)),
    ("Tenor Sans", "TenorSans-Regular", SANS, (400, 400)),
    ("Questrial", "Questrial-Regular", SANS, (400, 400)),
]
BUILTIN_NAMES = {f[0].lower() for f in BUILTIN}

# what a font file starts with -> its CSS format
MAGIC = [(b"wOF2", "woff2", "font/woff2"), (b"wOFF", "woff", "font/woff"), (b"OTTO", "opentype", "font/otf"),
         (b"\x00\x01\x00\x00", "truetype", "font/ttf"), (b"true", "truetype", "font/ttf")]


def sniff(data):
    """(css format, content type) of a font file, or None if it isn't one."""
    for head, fmt, ctype in MAGIC:
        if data[:4] == head:
            return fmt, ctype
    return None


def library(include_off=False):
    """Every font for the name designs: [{family, url, kind, w: [min, max], fmt, builtin, on, pk}]."""
    from .models import AddonFont
    rows = {r.family.lower(): r for r in AddonFont.objects.defer("data")}
    out = []
    for fam, f, kind, w in BUILTIN:
        r = rows.get(fam.lower())
        on = r.active if r else True
        if on or include_off:
            out.append({"family": fam, "url": static(f"fonts/addons/{f}.woff2"), "kind": kind, "w": list(w),
                        "fmt": "woff2", "builtin": True, "on": on, "pk": r.pk if r else None})
    for r in rows.values():
        if r.builtin or (not r.active and not include_off):
            continue
        out.append({"family": r.family, "url": reverse("addon_font", args=[r.pk]) + f"?v={r.version}", "kind": r.kind,
                    "w": [r.weight_min, r.weight_max], "fmt": r.fmt, "builtin": False, "on": r.active, "pk": r.pk,
                    "by": r.uploaded_by.profile.name if r.uploaded_by_id and hasattr(r.uploaded_by, "profile") else ""})
    return out
