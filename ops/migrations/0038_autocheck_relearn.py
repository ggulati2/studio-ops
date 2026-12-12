"""Until QC Helper 1.5.2 a check read only the first few comments of the earlier version, so AutoCheck
took most of its own flags for ones QC had deleted and raised its limits. Everything learnt so far came
from such reads: start the limits again (one a founder locked keeps its value) and let the daily read
go over the last month's films properly. QC's comments on Frame.io are untouched."""
from django.db import migrations

REASON = ("Started again: older QC Helpers read only the first few comments, so flags QC had kept were "
          "counted as deleted. AutoCheck reads those films again in full.")


def relearn(apps, schema_editor):
    Run = apps.get_model("ops", "AutoCheckRun")
    Tuning = apps.get_model("ops", "AutoCheckTuning")
    Lesson = apps.get_model("ops", "AutoCheckLesson")
    for row in Tuning.objects.all():
        if not row.locked and abs(row.factor - 1.0) > 0.005:
            Lesson.objects.create(tuning=row, old_factor=row.factor, new_factor=1.0, reason=REASON)
            row.factor = 1.0
        row.samples = []
        row.right = row.wrong = row.missed = row.subtle = 0
        row.save()
    for run in Run.objects.all():
        rep = dict(run.report or {})
        if not ({"feedback", "learnt"} & set(rep)):
            continue
        if rep.pop("feedback", None) is not None:
            run.fb_read_at = None
        rep.pop("learnt", None)
        run.report = rep
        run.save(update_fields=["report", "fb_read_at"])


class Migration(migrations.Migration):
    dependencies = [("ops", "0037_autocheck_undo_empty_reads")]
    operations = [migrations.RunPython(relearn, migrations.RunPython.noop)]
