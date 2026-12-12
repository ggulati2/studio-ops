"""QC Helper 1.5.0 read QC's comments in a tab that wasn't on screen, where Frame.io doesn't load
them: every daily read found 0 comments, and after 10 days a few films were marked as learnt from
with nothing learnt. Forget those reads so the films are read again (properly, from 1.5.1)."""
from django.db import migrations


def undo(apps, schema_editor):
    Run = apps.get_model("ops", "AutoCheckRun")
    for run in Run.objects.exclude(fb_read_at=None):
        rep = dict(run.report or {})
        fb = rep.get("fb") or {}
        if fb.get("comments"):
            continue
        rep.pop("fb", None)
        if (rep.get("feedback") or {}).get("daily"):
            rep.pop("feedback")
        run.report = rep
        run.fb_read_at = run.fb_claim_at = run.fb_claim_by = None
        run.save(update_fields=["report", "fb_read_at", "fb_claim_at", "fb_claim_by"])


class Migration(migrations.Migration):
    dependencies = [("ops", "0036_remove_panel_key")]
    operations = [migrations.RunPython(undo, migrations.RunPython.noop)]
