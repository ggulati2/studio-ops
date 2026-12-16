"""Clear plan: empty one film's editor, dates and Planner days to plan it again."""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.utils import timezone

from ops import services as S
from ops.models import Agency, AuditEvent, DayLog, DelayReport, PlanEntry, Project, TaskEntry

from .base import SeededTestCase

FETCH = {"HTTP_X_REQUESTED_WITH": "fetch"}
ALL = ["editor", "start_date", "deadline", "agency_deadline"]


class ClearPlan(SeededTestCase):
    def setUp(self):
        self.f = self.login("ag")
        self.today = timezone.localdate()
        self.eds = [u for u in S.team() if u.profile.role == "editor" and not u.profile.is_contract][:2]
        self.ed = self.eds[0]
        PlanEntry.objects.filter(user__in=self.eds, date__gte=self.today).delete()
        mk = lambda d: Project.objects.create(couple="Plan & Again", deliverable=d, agency=Agency.objects.get(code="BRC"),
                                              editor=self.ed, start_date=self.today, deadline=self.today + timedelta(days=20),
                                              agency_deadline=self.today + timedelta(days=25))
        self.p, self.other = mk("Trailer"), mk("Teaser")
        S.auto_plan(self.p)
        S.auto_plan(self.other)
        self.past = PlanEntry.objects.create(user=self.ed, date=self.today - timedelta(days=200), project=self.p)
        self.url = f"/projects/{self.p.pk}/clear-plan/"

    def ahead(self, p=None):
        return sorted(PlanEntry.objects.filter(project=p or self.p, date__gte=self.today).values_list("user_id", "date", "slot", "label"))

    def clear(self, fields=ALL):
        return self.f.post(self.url, {"clear": fields, "next": "/projects/"}, **FETCH).json()

    def work(self, days_ago=3):
        log = DayLog.objects.filter(user=self.ed, date=self.today - timedelta(days=days_ago)).first() or \
            DayLog.objects.create(user=self.ed, date=self.today - timedelta(days=days_ago))
        TaskEntry.objects.create(daylog=log, project=self.p, stage="edit", hours=4)

    def test_clears_one_film_everywhere_and_undo_puts_it_back(self):
        plan, other = self.ahead(), self.ahead(self.other)
        self.assertTrue(plan and other)
        r = self.clear()
        self.assertTrue(r["ok"] and r["refresh"], r)
        self.p.refresh_from_db()
        self.assertEqual((self.p.editor, self.p.start_date, self.p.deadline, self.p.agency_deadline), (None,) * 4)
        self.assertEqual(self.ahead(), [])
        self.assertTrue(PlanEntry.objects.filter(pk=self.past.pk).exists())        # history stays
        self.assertEqual(self.ahead(self.other), other)                            # only this film
        self.assertFalse(self.p.spells.exists())                                   # never worked on it
        ed = self.login(self.ed.username)
        self.assertNotContains(ed.get(self.jobs_url()), "Plan &amp; Again – Trailer")
        self.assertIn(self.p.pk, [x.pk for x in self.f.get("/planner/").context["tray"]])
        self.assertContains(self.f.get("/projects/?q=Plan"), "Needs an editor")
        self.assertTrue(AuditEvent.objects.filter(action="project.plan_clear").exists())
        r = self.f.post(r["undo_url"], r["undo"], **FETCH).json()
        self.assertTrue(r["ok"], r)
        self.p.refresh_from_db()
        self.assertEqual((self.p.editor_id, self.p.start_date, self.p.deadline), (self.ed.pk, self.today, self.today + timedelta(days=20)))
        self.assertEqual(self.ahead(), plan)
        self.assertFalse(self.p.spells.exists())

    def jobs_url(self):
        from django.urls import reverse
        return reverse("my_jobs")

    def test_only_what_is_ticked(self):
        self.assertTrue(self.clear(["deadline"])["ok"])
        self.p.refresh_from_db()
        self.assertEqual((self.p.editor_id, self.p.start_date, self.p.deadline), (self.ed.pk, self.today, None))
        self.assertIsNotNone(self.p.agency_deadline)
        self.assertEqual(self.ahead(), [])
        self.assertFalse(self.clear([])["ok"])

    def test_plan_again_with_someone_else(self):
        self.work()
        self.clear()
        self.p.refresh_from_db()
        sp = self.p.spells.get()
        self.assertEqual((sp.user_id, sp.end), (self.ed.pk, self.today - timedelta(days=1)))     # keeps the days worked
        start = self.today + timedelta(days=5)
        post = lambda **d: self.f.post(f"/projects/{self.p.pk}/status/", d, **FETCH).json()
        for d in ({"editor": self.eds[1].pk}, {"start_date": start.isoformat()},
                  {"deadline": (start + timedelta(days=10)).isoformat()}):
            self.assertTrue(post(**d)["ok"])
        rows = self.ahead()
        self.assertTrue(rows)
        self.assertEqual({r[0] for r in rows}, {self.eds[1].pk})
        self.assertGreaterEqual(min(r[1] for r in rows), start)
        # undo after planning again changes nothing
        self.assertEqual(S.restore_plan({"pk": self.p.pk, "after": [None, None, None, None]})[1], None)

    def test_two_editors(self):
        S.set_editors(self.p, [(self.ed.pk, None, self.today + timedelta(days=4)), (self.eds[1].pk, self.today + timedelta(days=5), None)])
        self.work()
        S.auto_plan(self.p)
        spells, plan = list(self.p.spells.values_list("user_id", "start", "end")), self.ahead()
        r = self.clear()
        self.assertEqual(list(self.p.spells.values_list("user_id", "end")), [(self.ed.pk, self.today - timedelta(days=1))])
        self.assertTrue(self.f.post(r["undo_url"], r["undo"], **FETCH).json()["ok"])
        self.assertEqual((list(self.p.spells.values_list("user_id", "start", "end")), self.ahead()), (spells, plan))

    def test_waiting_delay_is_closed_and_comes_back(self):
        d = DelayReport.objects.create(project=self.p, reported_by=self.ed, deadline_then=self.p.deadline,
                                       proposed_date=self.p.deadline + timedelta(days=2), reason="client")
        r = self.clear()
        d.refresh_from_db()
        self.assertEqual(d.status, "declined")
        self.f.post(r["undo_url"], r["undo"], **FETCH)
        d.refresh_from_db()
        self.assertEqual((d.status, d.decided_on), ("pending", None))

    def test_not_for_sent_films_editors_or_forged_undo(self):
        self.assertEqual(self.login(self.ed.username).post(self.url, {"clear": ALL}).status_code, 403)
        self.assertFalse(self.f.post(self.url, {"restore": "made-up"}, **FETCH).json()["ok"])
        self.assertContains(self.f.get(f"/projects/{self.p.pk}/"), "Clear the plan")
        self.p.status = Project.SENT_AGENCY
        self.p.save()
        self.assertFalse(self.clear()["ok"])
        self.p.refresh_from_db()
        self.assertEqual(self.p.editor_id, self.ed.pk)
        self.assertNotContains(self.f.get(f"/projects/{self.p.pk}/"), "Clear the plan")
