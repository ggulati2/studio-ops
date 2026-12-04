"""Data model for Red Wed Films Studio Ops.

Design notes
- One Django app keeps deployment simple; models are grouped by area below.
- Money is stored as integer rupees/dollars (whole units) — studio invoices
  never use paise, and integers avoid float rounding.
- Business rules (hour splitting, leave deductions, value per editor) live
  in services.py, not in views, so they are testable in one place.
"""
from datetime import date, datetime, timedelta

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.utils import timezone

User = settings.AUTH_USER_MODEL


# --------------------------------------------------------------------------
# Studio-wide settings and people
# --------------------------------------------------------------------------
class StudioSettings(models.Model):
    """Single row of studio-wide configuration (always id=1)."""
    brand_name = models.CharField(max_length=80, default="Red Wed Films")
    legal_name = models.CharField(max_length=120, default="Rigger Films LLP")
    address = models.TextField(default="1501, Zenith, Marathon Nexzone,\nPanvel, Raigad, Navi Mumbai,\nMaharashtra, 410206")
    phone = models.CharField(max_length=80, blank=True, default="9892964561 / 9884496942")
    email = models.EmailField(blank=True)
    pan = models.CharField(max_length=20, blank=True)
    bank_account_name = models.CharField(max_length=120, blank=True, default="Rigger Films LLP")
    bank_account_no = models.CharField(max_length=40, blank=True)
    bank_ifsc = models.CharField(max_length=20, blank=True)
    bank_name = models.CharField(max_length=80, blank=True)
    upi_id = models.CharField(max_length=80, blank=True)
    gst_percent = models.PositiveSmallIntegerField(default=0, help_text="0 = no GST line on invoices")
    tracking_start = models.DateField(
        "Tracking started on", null=True, blank=True, default=date(2026, 11, 1),
        help_text="The day the studio started using this portal. The financial-year estimate on the Dashboard "
                  "doesn't count months before it.")
    monthly_overheads = models.PositiveIntegerField(
        "Studio rent + electricity (₹ per month)", default=25000,
        help_text="Used for Estimated profit on the Dashboard. Include anything else fixed you pay every month.")
    free_leaves_per_month = models.DecimalField(max_digits=4, decimal_places=1, default=2)
    day_pay_basis = models.CharField(
        max_length=10, default="calendar",
        choices=[("calendar", "Salary ÷ days in month"), ("26", "Salary ÷ 26 working days")])
    shift_start = models.TimeField(default="10:00")
    late_after_minutes = models.PositiveSmallIntegerField(default=15)
    hours_per_day = models.DecimalField("Productive hours per day", max_digits=4, decimal_places=1, default=8,
                                        help_text="Used for planning and capacity.")
    office_hours_per_day = models.DecimalField("Office hours per day", max_digits=4, decimal_places=1, default=9,
                                               help_text="Time in office including breaks.")
    break_minutes = models.PositiveSmallIntegerField("Break (lunch etc.) minutes", default=60,
                                                     help_text="Taken off each day longer than 5 hours to get productive hours.")
    working_weekdays = models.CharField(max_length=20, default="0,1,2,3,4,5",
                                        help_text="Mon=0 … Sun=6, comma separated")
    eotm_voucher_amount = models.PositiveIntegerField(default=1000)
    report_buffer_days = models.PositiveSmallIntegerField(default=3)

    class Meta:
        verbose_name_plural = "Studio settings"

    def __str__(self):
        return "Studio settings"

    @classmethod
    def get(cls):
        """The single settings row. Read once per request (it's used in every hours and
        calendar calculation, often hundreds of times per page)."""
        from .perf import memo
        return memo("settings", lambda: cls.objects.get_or_create(pk=1)[0])

    @property
    def weekdays(self):
        return {int(x) for x in self.working_weekdays.split(",") if x.strip().isdigit()}


class Pod(models.Model):
    name = models.CharField(max_length=40, unique=True)
    lead = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="led_pods")

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class Profile(models.Model):
    ADMIN, TL, EDITOR, INTERN, QC, DRIVE = "admin", "tl", "editor", "intern", "qc", "drive"
    ROLES = [(EDITOR, "Editor"), (TL, "Team lead"), (INTERN, "Intern"), (QC, "QC"), (DRIVE, "Drive desk"),
             (ADMIN, "Founder (full access)")]
    COLORS = ["#7C3AED", "#0F766E", "#B45309", "#1D4ED8", "#BE185D", "#0E7490", "#4D7C0F", "#9333EA"]

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="profile")
    role = models.CharField(max_length=10, choices=ROLES, default=EDITOR)
    pod = models.ForeignKey(Pod, null=True, blank=True, on_delete=models.SET_NULL, related_name="members")
    phone = models.CharField(max_length=30, blank=True)
    monthly_salary = models.PositiveIntegerField(default=0)
    joined_on = models.DateField(null=True, blank=True)
    color = models.CharField(max_length=9, blank=True)
    active = models.BooleanField(default=True)
    # Employment
    FULL_TIME, CONTRACT = "full_time", "contract"
    EMPLOYMENT = [(FULL_TIME, "Full-time employee"), (CONTRACT, "Contract-based")]
    BASIS = [("project", "Per film (fee set on each film)"), ("hour", "Per hour logged"), ("day", "Per day worked"),
             ("month", "Fixed monthly retainer")]
    employment = models.CharField(max_length=10, choices=EMPLOYMENT, default=FULL_TIME)
    contract_basis = models.CharField("Paid", max_length=8, choices=BASIS, blank=True)
    contract_rate = models.PositiveIntegerField("Rate (₹)", default=0,
                                                help_text="₹ per hour, per day or per month. For per-film, set the fee on each film.")
    must_change_password = models.BooleanField(default=False,
                                               help_text="Forces a new password at next login (set when a founder sets/resets it)")

    def __str__(self):
        return self.name

    @property
    def name(self):
        return self.user.get_full_name() or self.user.username

    @property
    def initial(self):
        return (self.name or "?")[:1].upper()

    def save(self, *args, **kwargs):
        if not self.color:
            self.color = self.COLORS[(self.user_id or 0) % len(self.COLORS)]
        super().save(*args, **kwargs)

    @property
    def is_contract(self):
        return self.employment == self.CONTRACT

    @property
    def does_editing(self):
        return self.role in (self.TL, self.EDITOR, self.INTERN)


class Holiday(models.Model):
    FULL, HALF, OPTIONAL = "full", "half", "optional"
    KINDS = [(FULL, "Full day"), (HALF, "Half day"), (OPTIONAL, "Optional")]
    date = models.DateField(unique=True)
    name = models.CharField(max_length=80)
    kind = models.CharField(max_length=10, choices=KINDS, default=FULL)

    class Meta:
        ordering = ["date"]

    def __str__(self):
        return f"{self.date:%d %b %Y} · {self.name}"


# --------------------------------------------------------------------------
# Clients and drives
# --------------------------------------------------------------------------
class Agency(models.Model):
    name = models.CharField(max_length=120, unique=True)
    code = models.CharField("Nickname", max_length=3, unique=True, null=True, blank=True,
                            help_text="Up to 3 letters, e.g. BRC. Added to the end of every project name.")
    city = models.CharField(max_length=80, blank=True)
    contact_person = models.CharField(max_length=80, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    invoice_emails = models.CharField(max_length=250, blank=True, help_text="Comma separated")
    billing_address = models.TextField(blank=True)
    currency = models.CharField(max_length=3, choices=[("INR", "INR ₹"), ("USD", "USD $")], default="INR")
    payment_terms_days = models.PositiveSmallIntegerField(default=15)
    gstin = models.CharField(max_length=20, blank=True)
    pan = models.CharField(max_length=20, blank=True)
    notes = models.TextField(blank=True)
    active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "agencies"

    def __str__(self):
        return self.name

    @property
    def symbol(self):
        return "$" if self.currency == "USD" else "₹"

    @property
    def missing_fields(self):
        return [label for field, label in (("billing_address", "billing address"),
                                           ("invoice_emails", "invoice email"))
                if not getattr(self, field)]


class AgencyRate(models.Model):
    agency = models.ForeignKey(Agency, on_delete=models.CASCADE, related_name="rates")
    deliverable = models.CharField(max_length=30)
    amount = models.PositiveIntegerField()

    class Meta:
        unique_together = ("agency", "deliverable")


class _NoBlobManager(models.Manager):
    """Lists of photos never pull the image bytes; they load only when a photo is actually served."""
    def get_queryset(self):
        return super().get_queryset().defer("data")


class StoredImage(models.Model):
    """Small JPEG kept in the database so free hosts need no disk."""
    data = models.BinaryField()
    objects = _NoBlobManager()
    content_type = models.CharField(max_length=40, default="image/jpeg")
    created = models.DateTimeField(auto_now_add=True)


class HardDrive(models.Model):
    STATUS = [("in_use", "In use"), ("idle", "Not in use"), ("backup_done", "Backup done"), ("ready", "Ready to send back"),
              ("sent", "Sent back"), ("damaged", "Damaged / issue")]
    code = models.CharField("Drive ID", max_length=20, unique=True)
    kind = models.CharField(max_length=12, choices=[("HDD", "HDD"), ("SSD", "SSD"), ("Card", "Memory card")], default="HDD")
    agency = models.ForeignKey(Agency, null=True, blank=True, on_delete=models.SET_NULL, related_name="drives")
    studio_owned = models.BooleanField("Studio's own drive", default=False)
    contents = models.CharField(max_length=200, blank=True)
    brand_model = models.CharField(max_length=80, blank=True)
    serial = models.CharField(max_length=80, blank=True)
    capacity_tb = models.DecimalField("Capacity (TB)", max_digits=5, decimal_places=1, null=True, blank=True)
    data_gb = models.DecimalField("Data Available (GB)", max_digits=8, decimal_places=1, null=True, blank=True)
    received_on = models.DateField(default=date.today)
    received_via = models.CharField(max_length=20, choices=[("courier", "Courier"), ("hand", "Hand delivery")], default="courier")
    tracking = models.CharField(max_length=80, blank=True)
    location = models.CharField("Kept at", max_length=80, blank=True)
    damaged_on_arrival = models.BooleanField(default=False)
    status = models.CharField(max_length=12, choices=STATUS, default="in_use")
    photos = models.ManyToManyField(StoredImage, blank=True, related_name="drives")
    notes = models.TextField(blank=True)

    class Meta:
        ordering = ["code"]

    def __str__(self):
        return self.code

    @property
    def open_jobs(self):
        return self.projects.exclude(status=Project.CLOSED)


class DriveReturn(models.Model):
    METHODS = [("courier", "Courier"), ("hand", "Hand delivery"), ("pickup", "Agency picks up")]
    STATUS = [("transit", "In transit"), ("delivered", "Delivered"), ("confirmed", "Agency confirmed")]
    drive = models.ForeignKey(HardDrive, on_delete=models.CASCADE, related_name="returns")
    sent_on = models.DateField(default=date.today)
    sent_to = models.CharField(max_length=120)
    method = models.CharField(max_length=10, choices=METHODS, default="courier")
    courier = models.CharField(max_length=60, blank=True)
    tracking = models.CharField(max_length=80, blank=True)
    collected_by = models.CharField(max_length=80, blank=True)
    condition_ok = models.BooleanField("Same condition as received", default=True)
    notes = models.TextField(blank=True)
    status = models.CharField(max_length=10, choices=STATUS, default="transit")
    photos = models.ManyToManyField(StoredImage, blank=True)
    recorded_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["-sent_on"]


class DriveFolder(models.Model):
    """A project folder found on a drive. Founders decide: it becomes films on Projects
    (accepted) or just stays listed on the drive (declined). Searchable either way."""
    PENDING, ACCEPTED, DECLINED = "pending", "accepted", "declined"
    STATUS = [(PENDING, "Waiting for a decision"), (ACCEPTED, "Project"), (DECLINED, "Declined")]
    drive = models.ForeignKey(HardDrive, on_delete=models.CASCADE, related_name="folders")
    path = models.CharField("Folder", max_length=300)
    name = models.CharField(max_length=200)
    couple_guess = models.CharField(max_length=120, blank=True)
    films_guess = models.CharField(max_length=200, blank=True)
    event_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=STATUS, default=PENDING)
    client = models.ForeignKey("Couple", null=True, blank=True, on_delete=models.SET_NULL, related_name="folders")
    added_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    added_on = models.DateTimeField(auto_now_add=True)
    decided_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    decided_on = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["path"]
        constraints = [models.UniqueConstraint(fields=["drive", "path"], name="folder_unique_per_drive")]
        indexes = [models.Index(fields=["status"])]

    def __str__(self):
        return f"{self.drive.code}: {self.path}"

    @property
    def films_list(self):
        return [f for f in self.films_guess.split(",") if f]


# --------------------------------------------------------------------------
# Projects (one row = one film / deliverable)
# --------------------------------------------------------------------------
def couple_key(name):
    """How two spellings of the same couple are matched: case, '&'/'and'/'+',
    punctuation and spacing don't matter ("Amit & Tanya" == "amit and tanya")."""
    import re
    s = (name or "").lower().replace("&", " and ").replace("+", " and ")
    s = re.sub(r"[^a-z0-9\u0900-\u097f]+", " ", s)
    return " ".join(w for w in s.split() if w not in ("and", "weds", "w")) or (name or "").strip().lower()


class Couple(models.Model):
    """A client of an agency (usually a wedding couple) with all the films made for them."""
    agency = models.ForeignKey("Agency", on_delete=models.PROTECT, related_name="couples")
    name = models.CharField("Couple / project", max_length=120)
    key = models.CharField(max_length=140, editable=False)
    wedding_date = models.DateField("Wedding / event date", null=True, blank=True)
    notes = models.CharField(max_length=300, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        constraints = [models.UniqueConstraint(fields=["agency", "key"], name="couple_unique_per_agency")]

    def save(self, *args, **kwargs):
        self.name = " ".join(self.name.split())
        self.key = couple_key(self.name)
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name

    @staticmethod
    def key_for(name):
        return couple_key(name)

    @classmethod
    def for_name(cls, agency, name):
        obj, _ = cls.objects.get_or_create(agency=agency, key=couple_key(name), defaults={"name": " ".join(name.split())})
        return obj


START_REQUIRED = "Add the start date — it's needed to plan the film and to work out its value."


class Project(models.Model):
    NOT_STARTED, IN_PROGRESS, TL_REVIEW, QC, REVISIONS, QC_PASSED, CLOSED, ON_HOLD = (
        "not_started", "in_progress", "tl_review", "qc", "revisions", "qc_passed", "closed", "on_hold")
    TL_REVISIONS, CLIENT_REV, SENT_AGENCY = "tl_revisions", "client_rev", "sent_agency"
    QC_REVISIONS = REVISIONS            # stored as "revisions" (existing data), shown as "QC revisions"
    STATUSES = [(NOT_STARTED, "Not started"), (IN_PROGRESS, "In progress"), (TL_REVIEW, "TL review"),
                (TL_REVISIONS, "TL revisions"), (QC, "In QC"), (REVISIONS, "QC revisions"), (QC_PASSED, "QC passed"),
                (SENT_AGENCY, "Sent to agency"), (CLOSED, "Delivered"), (CLIENT_REV, "Client revision"), (ON_HOLD, "On hold")]
    WORKABLE = (NOT_STARTED, IN_PROGRESS, TL_REVISIONS, REVISIONS, CLIENT_REV)   # editor can send these for review
    TIMING = [("", "Automatic (from dates)"), ("on_time", "On time"), ("late", "Delivered late"),
              ("client_delay", "Late due to client approval (not our delay)")]
    DELIVERABLES = ["Teaser", "Highlight", "Trailer", "Full Film", "Traditional Film", "Reels",
                    "Same Day Edit", "Event Video", "Ad / Corporate", "Cleanup Shots", "Other"]
    CLIENT_STAGES = ["Scheduled", "Editing", "Final checks", "Changes in progress", "Delivered"]

    couple = models.CharField("Couple / project", max_length=120)
    client = models.ForeignKey(Couple, null=True, blank=True, on_delete=models.PROTECT, related_name="films",
                               verbose_name="couple record")
    deliverable = models.CharField(max_length=30, choices=[(d, d) for d in DELIVERABLES])
    agency = models.ForeignKey(Agency, on_delete=models.PROTECT, related_name="projects")
    editor = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="projects")
    received_on = models.DateField(default=date.today)
    start_date = models.DateField("Start date", null=True, blank=True,
                                  help_text="When editing starts. The Planner fills days from here to the editor's deadline.")
    deadline = models.DateField("Editor's deadline", null=True, blank=True,
                                help_text="The date the editor works to. Editors see only this date.")
    agency_deadline = models.DateField("Agency's deadline", null=True, blank=True,
                                       help_text="The date promised to the agency. Founders only; never shown to editors.")
    status = models.CharField(max_length=12, choices=STATUSES, default=NOT_STARTED)
    invoice_amount = models.PositiveIntegerField(default=0, help_text="In the agency's currency")
    whole_review = models.BooleanField(default=False, editable=False,
                                       help_text="The whole film (not only events) is waiting for TL review / QC")
    qc_closed_on = models.DateField("Closed from QC on", null=True, blank=True,
                                    help_text="QC finished with this film; counts in that month's QC earnings")
    qc_closed_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="qc_closed")
    qc_fee = models.PositiveIntegerField("QC fee (₹)", default=0, help_text="What the QC person earns for this film. "
                                                                          "Set by a founder; can differ by agency and film.")
    revision_charge = models.PositiveIntegerField("Paid revision charge", default=0,
                                                  help_text="Only if the agency pays extra for changes. Counted as value, "
                                                            "shared by the revision hours logged.")
    drive = models.ForeignKey(HardDrive, null=True, blank=True, on_delete=models.SET_NULL, related_name="projects")
    received_online = models.BooleanField("Footage received online (cloud)", default=False)
    cloud_link = models.URLField("Download link (cloud)", blank=True,
                                 help_text="WeTransfer / Google Drive / Dropbox link the agency sent")
    brief = models.TextField(blank=True)
    cut_link = models.URLField("Final film / review link", blank=True)
    project_file_link = models.URLField(blank=True)
    final_mp4_link = models.URLField(blank=True)
    closed_on = models.DateField(null=True, blank=True)
    # Extra (freelance) work done outside office hours by a full-timer
    is_extra = models.BooleanField("Given as extra work", default=False)
    extra_basis = models.CharField(max_length=6, choices=[("fixed", "Fixed per job"), ("hourly", "Per hour")], default="fixed")
    extra_rate = models.PositiveIntegerField("Extra pay (₹ fixed or ₹/hr)", default=0)
    extra_accepted = models.BooleanField(null=True, blank=True)
    # What the client sees in status reports (overrides; blank = derived)
    client_stage = models.CharField(max_length=30, blank=True, choices=[(s, s) for s in CLIENT_STAGES])
    client_date = models.DateField(null=True, blank=True)
    client_hidden = models.BooleanField("Leave out of the agency report", default=False)
    # Contract editors: what we pay them for this film (founders only)
    contractor_fee = models.PositiveIntegerField("Pay to contract editor (₹)", default=0,
                                                 help_text="Only for contract editors paid per film.")
    # First deadline, kept when a delay moves it
    original_deadline = models.DateField(null=True, blank=True)
    # First delivery, kept through client revisions (revisions never make a film "late")
    first_delivered_on = models.DateField(null=True, blank=True)
    deadline_at_delivery = models.DateField(null=True, blank=True)
    timing_override = models.CharField("Delivery tag", max_length=12, choices=TIMING, blank=True,
                                       help_text="Change if the dates don't tell the real story, e.g. waiting on client approval.")
    timing_note = models.CharField("Why", max_length=200, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["deadline", "couple"]
        # The lists filter and sort on these; cheap now, essential at thousands of films
        indexes = [models.Index(fields=["status", "deadline"], name="proj_status_deadline"),
                   models.Index(fields=["deadline"], name="proj_deadline"),
                   models.Index(fields=["agency_deadline"], name="proj_agency_deadline"),
                   models.Index(fields=["first_delivered_on"], name="proj_first_delivered"),
                   models.Index(fields=["closed_on"], name="proj_closed_on"),
                   models.Index(fields=["created"], name="proj_created")]

    def __str__(self):
        code = self.agency.code if self.agency_id and self.agency.code else ""
        return f"{self.couple} – {self.deliverable}" + (f" – {code}" if code else "")

    @classmethod
    def from_db(cls, db, field_names, values):
        obj = super().from_db(db, field_names, values)
        if "editor_id" in obj.__dict__:
            obj._editor_was = obj.editor_id                     # to spot a hand-over on save
        if "status" in obj.__dict__:
            obj._status_was = obj.status
        return obj

    def save(self, *args, **kwargs):
        from django.utils import timezone as tz
        # TL review / In QC because the whole film was sent, or only because events were (see sync_film_status)
        if "status" in self.__dict__:
            whole = self.whole_review
            if self.status in (self.QC, self.TL_REVIEW):
                if not getattr(self, "_by_events", False) and getattr(self, "_status_was", None) != self.status:
                    whole = True
            else:
                whole = False
            if whole != self.whole_review:
                self.whole_review = whole
                if kwargs.get("update_fields") is not None:
                    kwargs["update_fields"] = list(set(kwargs["update_fields"]) | {"whole_review"})
        # Every film belongs to a couple record (same agency + same couple name = same couple)
        if self.agency_id and self.couple and (not self.client_id or self.client.agency_id != self.agency_id
                                               or self.client.key != couple_key(self.couple)):
            self.client = Couple.for_name(self.agency, self.couple)
            if kwargs.get("update_fields") is not None:
                kwargs["update_fields"] = list(set(kwargs["update_fields"]) | {"client"})
        if self.status == self.SENT_AGENCY and not self.first_delivered_on:
            # Sending the film to the agency is our delivery: on time / late is judged on this date
            self.first_delivered_on, self.deadline_at_delivery = tz.localdate(), self.deadline
            if kwargs.get("update_fields") is not None:
                kwargs["update_fields"] = list(set(kwargs["update_fields"]) | {"first_delivered_on", "deadline_at_delivery"})
        if self.status == self.CLOSED:
            self.closed_on = self.closed_on or tz.localdate()
            if not self.first_delivered_on:
                self.first_delivered_on, self.deadline_at_delivery = self.closed_on, self.deadline
            if "update_fields" in kwargs and kwargs["update_fields"] is not None:
                kwargs["update_fields"] = list(set(kwargs["update_fields"]) | {"closed_on", "first_delivered_on",
                                                                                "deadline_at_delivery"})
        super().save(*args, **kwargs)
        was = getattr(self, "_editor_was", None)
        if was != self.editor_id and "editor_id" in self.__dict__ and hasattr(self, "_editor_was"):
            from .services import editor_changed
            self.handed_over = editor_changed(self, was, getattr(self, "_handover_on", None),
                                              getattr(self, "_handover_force", False))
        self._editor_was = self.editor_id
        if "status" in self.__dict__:
            self._status_was = self.status
        if self.status == self.CLOSED and self.pk:      # a client revision just went back out
            self.client_revisions.filter(completed_on__isnull=True).update(completed_on=tz.localdate())
        self.unplan_future()

    def unplan_future(self):
        """Keep the Planner honest: a film that is out (sent / delivered), on hold or has no
        editor isn't planned for anyone in the days ahead. Past days stay as history, and
        planned revisions (on delivered films) are left alone."""
        from django.utils import timezone as tz
        today = tz.localdate()
        if self.status in (self.CLOSED, self.SENT_AGENCY, self.ON_HOLD):
            when = models.Q(date__gt=today)
        elif not self.editor_id:
            when = models.Q(date__gte=today)
        else:
            return 0
        return PlanEntry.objects.filter(when, project_id=self.pk).exclude(label="Revisions").delete()[0]

    @property
    def can_submit(self):
        # also while only some events are in review: the whole film can still be sent
        return self.status in self.WORKABLE or (self.status in (self.QC, self.TL_REVIEW) and not self.whole_review)

    @property
    def delivered_late(self):
        """True / False for delivered films (first delivery vs the deadline then; client
        revisions don't count; your tag wins). None if not delivered or no deadline."""
        if self.timing_override:
            return self.timing_override == "late"
        first = self.first_delivered_on or (self.closed_on if self.status == self.CLOSED else None)
        if self.status == self.CLIENT_REV:      # back with the client's changes: never "late"
            return False if first else None
        # On time = sent to the agency on or before the agency's deadline (the editor's if none was set)
        due = self.agency_deadline or self.deadline_at_delivery or self.deadline
        if not (first and due):
            return None
        return first > due

    @property
    def timing_label(self):
        if self.timing_override == "client_delay":
            return "Late – client approval"
        late = self.delivered_late
        if late is None:
            return "Delivered" if (self.first_delivered_on or self.status == self.CLOSED) else ""
        return "Delivered late" if late else "Delivered on time"

    @property
    def is_open(self):
        return self.status not in (self.CLOSED, self.ON_HOLD)

    @property
    def source_label(self):
        """Where the footage is: a hard drive code, 'Cloud', or ''."""
        if self.drive_id:
            return str(self.drive)
        return "Cloud" if self.received_online else ""

    @property
    def days_left(self):
        if not self.deadline or not self.is_open or self.status in (self.SENT_AGENCY, self.CLIENT_REV):
            return None     # sent, or with the client's changes: never counted as overdue
        return (self.deadline - timezone.localdate()).days

    @property
    def flag(self):
        d = self.days_left
        if self.status == self.CLOSED:
            return self.timing_label or "Delivered"
        if self.status == self.SENT_AGENCY:
            return (self.timing_label or "Delivered").replace("Delivered", "Sent", 1)
        if not self.editor_id and self.is_open:
            return "Needs an editor"
        if d is None:
            return ""
        if d < 0:
            return "Overdue"
        if d <= 3:
            return "Due soon"
        return "On track"



class EditorSpell(models.Model):
    """Who edited a film when, once it changed hands (a junior starts, a senior takes over).
    A film that never changed hands has no spells: its editor had it throughout."""
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="spells")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="editor_spells")
    start = models.DateField(null=True, blank=True, help_text="Blank = from the film's start")
    end = models.DateField(null=True, blank=True, help_text="Blank = still editing it")
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["project", "id"]

    def __str__(self):
        return f"{self.user} on {self.project} {self.start or '…'}–{self.end or 'now'}"

class TaskStage(models.TextChoices):
    SYNC = "Ingest & Sync"
    SELECTS = "Selects"
    ASSEMBLY = "Assembly"
    ROUGH = "Rough Cut"
    EDIT = "Edit"
    COLOR = "Color"
    SOUND = "Sound"
    CLIENT = "Client Changes"
    REVISIONS = "Revisions"
    QCFIX = "QC Fixes"
    EXPORT = "Export & Upload"
    OTHER = "Other"


# --------------------------------------------------------------------------
# Daily logging, attendance, planning
# --------------------------------------------------------------------------
class DayLog(models.Model):
    OFFICE, WFH, HALF, LEAVE, HOLIDAY, OFF, DOWNTIME = "office", "wfh", "half", "leave", "holiday", "off", "downtime"
    DAY_TYPES = [(OFFICE, "Office"), (WFH, "WFH"), (HALF, "Half day"), (LEAVE, "Leave"),
                 (HOLIDAY, "Holiday"), (OFF, "Weekly off"), (DOWNTIME, "Downtime")]
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="daylogs")
    date = models.DateField()
    day_type = models.CharField(max_length=10, choices=DAY_TYPES, default=OFFICE)
    time_in = models.TimeField(null=True, blank=True)
    time_out = models.TimeField(null=True, blank=True)
    notes = models.CharField(max_length=300, blank=True)

    class Meta:
        unique_together = ("user", "date")
        ordering = ["-date"]
        indexes = [models.Index(fields=["date", "day_type"], name="daylog_date_type")]

    def __str__(self):
        return f"{self.user} {self.date}"

    BREAK_AFTER_HOURS = 5   # the break is only taken off days longer than this

    @property
    def office_hours(self):
        """Time between in and out (past midnight handled)."""
        if not (self.time_in and self.time_out):
            return 0.0
        start = datetime.combine(self.date, self.time_in)
        end = datetime.combine(self.date, self.time_out)
        if end <= start:  # worked past midnight
            end += timedelta(days=1)
        return round((end - start).total_seconds() / 3600, 2)

    @property
    def break_hours(self):
        return (StudioSettings.get().break_minutes / 60) if self.office_hours > self.BREAK_AFTER_HOURS else 0.0

    @property
    def hours(self):
        """Productive hours: office time minus the break (e.g. 10:00–19:00 = 9 h office = 8 h productive)."""
        return round(max(self.office_hours - self.break_hours, 0.0), 2)

    @property
    def is_late(self):
        if not self.time_in or self.day_type not in (self.OFFICE, self.HALF):
            return False
        s = StudioSettings.get()
        limit = (datetime.combine(self.date, s.shift_start) + timedelta(minutes=s.late_after_minutes)).time()
        return self.time_in > limit


class TaskEntry(models.Model):
    """A job worked on during a logged day. Hours optional: blanks share
    whatever is left of the day's in/out hours (see services.split_hours)."""
    daylog = models.ForeignKey(DayLog, on_delete=models.CASCADE, related_name="tasks")
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="task_entries")
    stage = models.CharField(max_length=20, choices=TaskStage.choices, default=TaskStage.EDIT)
    hours = models.DecimalField(max_digits=4, decimal_places=2, null=True, blank=True)


class ExtraEntry(models.Model):
    """Hours a full-timer logged on extra (freelance) work outside office hours."""
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="extra_entries")
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="extra_entries")
    date = models.DateField(default=date.today)
    start = models.TimeField()
    end = models.TimeField()
    stage = models.CharField(max_length=20, choices=TaskStage.choices, default=TaskStage.EDIT)
    note = models.CharField(max_length=200, blank=True)
    amount = models.PositiveIntegerField("Pay for this task (₹)", null=True, blank=True,
                                         help_text="Set by a founder. Blank = worked out from the job's rate.")

    class Meta:
        ordering = ["-date", "-start"]
        indexes = [models.Index(fields=["date"], name="extra_date")]

    @property
    def hours(self):
        a = datetime.combine(self.date, self.start)
        b = datetime.combine(self.date, self.end)
        if b <= a:
            b += timedelta(days=1)
        return round((b - a).total_seconds() / 3600, 2)

    @property
    def auto_pay(self):
        """What the job's rate gives for this task: hours x rate for hourly jobs, nothing for fixed-price jobs."""
        p = self.project
        return int(round(self.hours * p.extra_rate)) if p.extra_basis == "hourly" else 0

    @property
    def pay(self):
        """The money for this task: the amount a founder set, else the job's rate."""
        return self.amount if self.amount is not None else self.auto_pay

    @property
    def overlaps_office(self):
        log = DayLog.objects.filter(user=self.user, date=self.date).first()
        if not log or not (log.time_in and log.time_out):
            return False
        return self.start < log.time_out and self.end > log.time_in and self.end > self.start


class PlanEntry(models.Model):
    """One cell of the planner: what someone is planned to do on a day."""
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="plan_entries")
    date = models.DateField()
    slot = models.PositiveSmallIntegerField(default=1, help_text="1 = main work, 2 = alongside (second film or revisions)")
    project = models.ForeignKey(Project, null=True, blank=True, on_delete=models.CASCADE)
    label = models.CharField(max_length=80, blank=True,
                             help_text="Free text when not a project (e.g. Back-up), or 'Revisions' with a delivered film")
    MAX_SLOTS = 2

    class Meta:
        unique_together = ("user", "date", "slot")
        ordering = ["date", "slot"]
        indexes = [models.Index(fields=["date"], name="plan_date")]

    @property
    def is_revision(self):
        return bool(self.project_id and self.label == "Revisions")

    @property
    def text(self):
        if self.project_id:
            return f"Revisions: {self.project}" if self.is_revision else str(self.project)
        return self.label

    @property
    def value(self):
        """The planner select value for this entry."""
        if self.project_id:
            return f"r:{self.project_id}" if self.is_revision else f"p:{self.project_id}"
        return self.label


# --------------------------------------------------------------------------
# QC
# --------------------------------------------------------------------------
QC_CHECKLIST = [
    "Audio levels consistent, no clipping",
    "Music / song as approved, no cut-offs",
    "Colour matches across cameras, skin tones natural",
    "Names, dates and titles spelled correctly",
    "No flash frames, black frames or jump errors",
    "Agency logo / end card as per brief",
    "Duration and aspect ratio match the brief",
    "Export settings correct (resolution, codec, bitrate)",
    "Previous QC comments fixed",
    "Agency-specific notes followed",
]


class AutoCheckRule(models.Model):
    """What AutoCheck looks for, per agency and film type (blank = any). The most specific
    matching rule wins; with none, the defaults below apply."""
    SENS = [("low", "Low (fewer flags)"), ("medium", "Medium"), ("high", "High (more flags)")]
    agency = models.ForeignKey("Agency", null=True, blank=True, on_delete=models.CASCADE, related_name="autocheck_rules",
                               help_text="Blank = every agency")
    deliverable = models.CharField("Film type", max_length=40, blank=True, help_text="Blank = every film type")
    min_seconds = models.PositiveIntegerField("Shortest allowed (seconds)", null=True, blank=True)
    max_seconds = models.PositiveIntegerField("Longest allowed (seconds)", null=True, blank=True)
    sensitivity = models.CharField(max_length=8, choices=SENS, default="medium")
    check_blacks = models.BooleanField("Crushed blacks / too dark", default=True)
    check_highlights = models.BooleanField("Blown highlights", default=True)
    check_black_frames = models.BooleanField("Black, flash and frozen frames", default=True)
    check_audio_peaks = models.BooleanField("Audio hitting 0 dB", default=True)
    check_loudness = models.BooleanField("Uneven loudness between sections", default=True)
    check_pops = models.BooleanField("Audio pops and clicks", default=True)
    check_silence = models.BooleanField("Sudden silences", default=True)
    check_shake = models.BooleanField("Camera shake", default=True)
    check_jump_cuts = models.BooleanField("Jump cuts", default=True,
                                          help_text="Switch off for films where jump cuts are a style (often trailers)")
    check_colour_jumps = models.BooleanField("Colour / exposure jumps between shots", default=True)
    check_media_offline = models.BooleanField("Media Offline / broken frames", default=True)
    check_clipping = models.BooleanField("Distorted (clipped) audio", default=True)
    check_music_end = models.BooleanField("Music cut off at the end", default=True)
    check_framing = models.BooleanField("Black bars / wrong framing", default=True)
    check_blur = models.BooleanField("Out-of-focus shots", default=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["agency", "deliverable"], name="one_autocheck_rule_per_scope")]

    def __str__(self):
        return f"{self.agency.code if self.agency_id else 'All agencies'} · {self.deliverable or 'all films'}"

    CHECKS = ["blacks", "highlights", "black_frames", "audio_peaks", "loudness", "pops", "silence", "shake",
              "jump_cuts", "colour_jumps", "media_offline", "clipping", "music_end", "framing", "blur"]

    def as_dict(self):
        return {"min_seconds": self.min_seconds, "max_seconds": self.max_seconds, "sensitivity": self.sensitivity,
                **{c: getattr(self, "check_" + c) for c in self.CHECKS}}

    @classmethod
    def for_project(cls, p):
        rules = list(cls.objects.filter(models.Q(agency=p.agency_id) | models.Q(agency__isnull=True),
                                        models.Q(deliverable=p.deliverable) | models.Q(deliverable="")))
        rules.sort(key=lambda r: (r.agency_id is not None, r.deliverable != ""), reverse=True)
        return rules[0] if rules else cls()


class AutoCheckRun(models.Model):
    """One AutoCheck: V2 checked against V1's comments plus a hygiene pass, run by the
    Red Wed QC Helper in the QC person's Chrome; findings are posted on V2 in Frame.io."""
    QUEUED, RUNNING, DONE, FAILED = "queued", "running", "done", "failed"
    STATUS = [(QUEUED, "Queued"), (RUNNING, "Running"), (DONE, "Done"), (FAILED, "Failed")]
    project = models.ForeignKey("Project", on_delete=models.CASCADE, related_name="autochecks")
    v1_link = models.URLField("V1 link (reviewed)", max_length=500, blank=True)
    v2_link = models.URLField("V2 link (to check)", max_length=500)
    status = models.CharField(max_length=10, choices=STATUS, default=QUEUED)
    progress = models.CharField(max_length=200, blank=True)
    started_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name="autochecks")
    started_at = models.DateTimeField(auto_now_add=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    report = models.JSONField(default=dict, blank=True)
    posted = models.PositiveIntegerField(default=0)
    helper_version = models.CharField(max_length=20, blank=True)
    # set when it was queued by itself as the editor sent a link (one per event / whole film and round)
    event = models.ForeignKey("FilmEvent", null=True, blank=True, on_delete=models.CASCADE, related_name="autochecks")
    round = models.PositiveSmallIntegerField(default=0)
    auto = models.BooleanField(default=False)
    attempts = models.PositiveSmallIntegerField(default=0)
    updated = models.DateTimeField(auto_now=True)
    # daily feedback read: a QC person's helper re-reads the comments on the version this check
    # posted on, so AutoCheck learns from what QC did without waiting for the next version
    fb_read_at = models.DateTimeField("feedback last read", null=True, blank=True)
    fb_claim_at = models.DateTimeField(null=True, blank=True)
    fb_claim_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-started_at"]

    def __str__(self):
        return f"AutoCheck {self.project} {self.started_at:%d %b %H:%M}"

    @property
    def counts(self):
        r = self.report or {}
        v = [c.get("verdict") for c in r.get("comments", [])]
        return {"fixed": v.count("fixed"), "not_fixed": v.count("not_fixed"), "check": v.count("check"),
                "new": sum(1 for x in r.get("issues", []) if not x.get("covered"))}


class AutoCheckTuning(models.Model):
    """What AutoCheck has learnt about one kind of flag, for one agency + film type (or an agency,
    or the whole studio): the limit it flags at (1 = as built; higher = flags less often) and the
    evidence, i.e. what QC kept, removed or found that AutoCheck missed. Rows whose kind starts
    with "note:" only count QC notes AutoCheck has no check for."""
    agency = models.ForeignKey("Agency", null=True, blank=True, on_delete=models.CASCADE, related_name="autocheck_tunings")
    deliverable = models.CharField(max_length=40, blank=True)
    kind = models.CharField("flag", max_length=30)
    factor = models.FloatField(default=1.0)
    locked = models.BooleanField(default=False, help_text="A founder fixed this limit: it no longer changes by itself")
    right = models.PositiveIntegerField(default=0)
    wrong = models.PositiveIntegerField(default=0)
    missed = models.PositiveIntegerField(default=0)
    subtle = models.PositiveIntegerField(default=0, help_text="Missed and too faint to measure at all")
    samples = models.JSONField(default=list, blank=True, help_text="Recent [strength, real?] pairs the limit is fitted to")
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["agency", "deliverable", "kind"], name="one_tuning_per_scope")]

    def __str__(self):
        return f"{self.kind} · {self.agency.code if self.agency_id else 'studio'} · {self.deliverable or 'all films'}"


class AutoCheckLesson(models.Model):
    """One change AutoCheck made to a limit (or a founder's undo), with the reason in plain words."""
    tuning = models.ForeignKey(AutoCheckTuning, on_delete=models.CASCADE, related_name="lessons")
    old_factor = models.FloatField()
    new_factor = models.FloatField()
    reason = models.CharField(max_length=300)
    run = models.ForeignKey(AutoCheckRun, null=True, blank=True, on_delete=models.SET_NULL, related_name="lessons")
    by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    undone = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


class CutLink(models.Model):
    """Every review link an editor (or a founder) sends, per event or for the whole film, so
    AutoCheck knows V1 (the version QC commented on) and V2 (the new one) without anyone pasting them."""
    project = models.ForeignKey("Project", on_delete=models.CASCADE, related_name="cut_links")
    event = models.ForeignKey("FilmEvent", null=True, blank=True, on_delete=models.CASCADE, related_name="cut_links")
    link = models.URLField(max_length=500)
    round = models.PositiveSmallIntegerField(default=1)
    sent_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    sent_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["round", "sent_at"]
        indexes = [models.Index(fields=["project", "event", "round"])]

    def __str__(self):
        return f"V{self.round} {self.link}"


class FilmEvent(models.Model):
    """One event of a long film (Haldi, Sangeet, Wedding, Reception…) sent for review on its own,
    so the editor can carry on with the next event while it's checked. No dates are tracked."""
    NAMES = ["Haldi", "Mehendi", "Sangeet", "Engagement", "Cocktail", "Wedding", "Reception"]
    TL_REVIEW, QC, REVISIONS, PASSED = "tl_review", "qc", "revisions", "passed"
    STATUS = [(TL_REVIEW, "TL review"), (QC, "In QC"), (REVISIONS, "Sent back"), (PASSED, "QC passed")]
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="events")
    name = models.CharField(max_length=40)
    status = models.CharField(max_length=12, choices=STATUS, default=QC)
    cut_link = models.URLField(max_length=500, blank=True)
    sent_on = models.DateTimeField(null=True, blank=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["project", "id"]
        constraints = [models.UniqueConstraint(fields=["project", "name"], name="one_event_name_per_film")]

    def __str__(self):
        return f"{self.project} · {self.name}"

    @property
    def tag(self):
        return {self.TL_REVIEW: "qc", self.QC: "qc", self.REVISIONS: "bad", self.PASSED: "ok"}[self.status]


class Review(models.Model):
    TL, QC = "tl", "qc"
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="reviews")
    event = models.ForeignKey(FilmEvent, null=True, blank=True, on_delete=models.CASCADE, related_name="reviews",
                              help_text="Set when one event of the film was reviewed, not the whole film")
    kind = models.CharField(max_length=2, choices=[(TL, "TL review"), (QC, "QC")])
    passed = models.BooleanField()
    issues = models.JSONField(default=list, blank=True, help_text="Checklist items marked as issues")
    comments = models.TextField(blank=True, help_text="One per line, start with a timecode e.g. 00:12")
    reviewer = models.ForeignKey(User, null=True, on_delete=models.SET_NULL)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


# --------------------------------------------------------------------------
# Money
# --------------------------------------------------------------------------
class Invoice(models.Model):
    STATUS = [("draft", "Draft"), ("sent", "Sent"), ("part", "Part-paid"), ("paid", "Paid"), ("overdue", "Overdue")]
    number = models.CharField(max_length=30, unique=True)
    agency = models.ForeignKey(Agency, on_delete=models.PROTECT, related_name="invoices")
    issued_on = models.DateField(default=date.today)
    due_on = models.DateField(null=True, blank=True)
    currency = models.CharField(max_length=3, default="INR")
    gst_percent = models.PositiveSmallIntegerField(default=0)
    status = models.CharField(max_length=8, choices=STATUS, default="draft")
    received = models.PositiveIntegerField(default=0)
    received_on = models.DateField(null=True, blank=True)
    notes = models.CharField(max_length=250, blank=True)

    class Meta:
        ordering = ["-issued_on", "-id"]

    def __str__(self):
        return self.number

    @property
    def symbol(self):
        return "$" if self.currency == "USD" else "₹"

    @property
    def subtotal(self):
        return sum(l.amount for l in self.lines.all())

    @property
    def gst(self):
        return round(self.subtotal * self.gst_percent / 100)

    @property
    def total(self):
        return self.subtotal + self.gst

    @property
    def balance(self):
        return max(self.total - self.received, 0)

    @property
    def is_overdue(self):
        return self.status in ("sent", "part") and self.due_on and self.due_on < timezone.localdate()


class InvoiceLine(models.Model):
    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name="lines")
    project = models.OneToOneField(Project, null=True, blank=True, on_delete=models.SET_NULL, related_name="invoice_line")
    couple = models.CharField(max_length=120)
    film = models.CharField(max_length=60)
    amount = models.PositiveIntegerField()

    class Meta:
        ordering = ["couple", "id"]


class PayrollMonth(models.Model):
    month = models.DateField(unique=True, help_text="First day of the month")
    finalized = models.BooleanField(default=False)
    finalized_on = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-month"]


class Payslip(models.Model):
    payroll = models.ForeignKey(PayrollMonth, on_delete=models.CASCADE, related_name="slips")
    user = models.ForeignKey(User, on_delete=models.PROTECT)
    salary = models.PositiveIntegerField()
    leaves_taken = models.DecimalField(max_digits=4, decimal_places=1)
    unpaid_leaves = models.DecimalField(max_digits=4, decimal_places=1)
    leave_deduction = models.PositiveIntegerField()
    extra_pay = models.PositiveIntegerField()
    other = models.IntegerField(default=0)
    other_note = models.CharField(max_length=100, blank=True)
    net = models.IntegerField()

    class Meta:
        unique_together = ("payroll", "user")


# --------------------------------------------------------------------------
# Recognition
# --------------------------------------------------------------------------
class EmployeeOfMonth(models.Model):
    month = models.DateField(unique=True, help_text="First day of the month being celebrated")
    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="eotm_wins")
    reason = models.TextField()
    voucher_amount = models.PositiveIntegerField(default=1000)
    handed_over_on = models.DateField(null=True, blank=True)
    photo = models.ForeignKey(StoredImage, null=True, blank=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["-month"]
        verbose_name = "Trailblazer of the month"
        verbose_name_plural = "Trailblazers of the month"

    def __str__(self):
        return f"{self.month:%B %Y} – {self.user}"

    def clean(self):
        if self.month and self.month.day != 1:
            raise ValidationError("Month must be the first day of the month.")


class Congrats(models.Model):
    award = models.ForeignKey(EmployeeOfMonth, on_delete=models.CASCADE, related_name="congrats")
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    message = models.CharField(max_length=200, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("award", "user")


# --------------------------------------------------------------------------
# Audit trail
# --------------------------------------------------------------------------
class AuditEvent(models.Model):
    """Append-only record of sensitive actions (who, what, when, from where)."""
    created = models.DateTimeField(auto_now_add=True, db_index=True)
    user = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    username = models.CharField(max_length=150, blank=True, help_text="Kept even if the user is deleted")
    action = models.CharField(max_length=60, db_index=True)
    target = models.CharField(max_length=200, blank=True)
    detail = models.CharField(max_length=500, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)

    class Meta:
        ordering = ["-created"]

    def __str__(self):
        return f"{self.created:%Y-%m-%d %H:%M} {self.username} {self.action} {self.target}"


# --------------------------------------------------------------------------
# Contract editors: payments made to them
# --------------------------------------------------------------------------
class ContractPayment(models.Model):
    METHODS = [("bank", "Bank transfer"), ("upi", "UPI"), ("cash", "Cash"), ("other", "Other")]
    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="contract_payments")
    paid_on = models.DateField(default=date.today)
    amount = models.PositiveIntegerField()
    method = models.CharField(max_length=6, choices=METHODS, default="bank")
    reference = models.CharField(max_length=80, blank=True, help_text="UTR / UPI ref / cheque no.")
    note = models.CharField(max_length=200, blank=True)
    created_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name="+")
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-paid_on", "-id"]


# --------------------------------------------------------------------------
# Delays: an editor says a film will miss its deadline; a founder decides
# --------------------------------------------------------------------------
class DelayReport(models.Model):
    PENDING, APPROVED, DECLINED = "pending", "approved", "declined"
    STATUSES = [(PENDING, "Waiting for decision"), (APPROVED, "New date approved"), (DECLINED, "Declined")]
    REASONS = [("footage", "Footage / files late or missing"), ("client", "Client changes or extra requests"),
               ("workload", "Too much work at once"), ("revisions", "More QC / review fixes than expected"),
               ("technical", "Technical problem (system, render, drive)"), ("leave", "Leave or illness"),
               ("other", "Other")]
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="delays")
    reported_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name="+")
    reported_on = models.DateTimeField(auto_now_add=True)
    deadline_then = models.DateField(help_text="Deadline at the time of the report")
    proposed_date = models.DateField("New expected date")
    reason = models.CharField(max_length=10, choices=REASONS)
    note = models.TextField("What's happening", blank=True)
    status = models.CharField(max_length=10, choices=STATUSES, default=PENDING)
    decided_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    decided_on = models.DateTimeField(null=True, blank=True)
    approved_date = models.DateField(null=True, blank=True)
    founder_note = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["-reported_on"]

    @property
    def days_slip(self):
        target = self.approved_date or self.proposed_date
        return (target - self.deadline_then).days if target and self.deadline_then else 0


# --------------------------------------------------------------------------
# Client revisions: a delivered film reopened because the client asked for changes
# --------------------------------------------------------------------------
class ClientRevision(models.Model):
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="client_revisions")
    round = models.PositiveSmallIntegerField(default=1)
    requested_on = models.DateField(default=date.today)
    changes = models.TextField("What the client wants changed")
    due_date = models.DateField("Revision due (editor)")
    editor = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    completed_on = models.DateField(null=True, blank=True)
    created_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-round"]


# --------------------------------------------------------------------------
# Advance leave: asked for ahead of time, approved by a founder
# --------------------------------------------------------------------------
class LeaveRequest(models.Model):
    PENDING, APPROVED, DECLINED, CANCELLED = "pending", "approved", "declined", "cancelled"
    STATUSES = [(PENDING, "Waiting for approval"), (APPROVED, "Approved"), (DECLINED, "Declined"), (CANCELLED, "Cancelled")]
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="leave_requests")
    start = models.DateField("From")
    end = models.DateField("To (including)")
    half_day = models.BooleanField("Half day", default=False, help_text="Only for a single day")
    reason = models.CharField(max_length=200)
    status = models.CharField(max_length=10, choices=STATUSES, default=PENDING)
    created = models.DateTimeField(auto_now_add=True)
    decided_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    decided_on = models.DateTimeField(null=True, blank=True)
    founder_note = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["-created"]

    def __str__(self):
        return f"{self.user} {self.start}–{self.end} ({self.status})"

    @property
    def days(self):
        return 0.5 if self.half_day else (self.end - self.start).days + 1


class TwoFactor(models.Model):
    """Two-step sign-in with an authenticator app (TOTP, RFC 6238)."""
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="two_factor")
    secret = models.CharField(max_length=64)               # base32
    enabled_on = models.DateTimeField(null=True, blank=True)
    last_step = models.BigIntegerField(default=0)          # a code can't be used twice
    recovery_codes = models.JSONField(default=list)        # salted hashes of one-time codes

    @property
    def enabled(self):
        return self.enabled_on is not None

    def __str__(self):
        return f"Two-step sign-in for {self.user}"


class AddonFont(models.Model):
    """A font for the name designs (Addons). Rows are either a founder's on/off switch for a
    built-in font (builtin=True, no file) or a font a founder uploaded (with its file)."""
    family = models.CharField(max_length=60, unique=True)
    kind = models.CharField(max_length=10, default="script",
                            choices=[("script", "Script"), ("serif", "Serif"), ("sans", "Sans"), ("display", "Decorative")])
    builtin = models.BooleanField(default=False)
    active = models.BooleanField(default=True)
    data = models.BinaryField(null=True, blank=True, editable=False)
    fmt = models.CharField(max_length=10, blank=True)
    content_type = models.CharField(max_length=30, blank=True)
    weight_min = models.PositiveSmallIntegerField(default=400)
    weight_max = models.PositiveSmallIntegerField(default=400)
    version = models.PositiveIntegerField(default=1)
    uploaded_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["kind", "family"]

    def __str__(self):
        return self.family


class PanelKey(models.Model):
    """The key the Red Wed Grade panel (inside Premiere) uses to read agency LUTs. One per person;
    only a hash is stored, the key is shown once. Read-only access to LUTs, nothing else."""
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="panel_key")
    digest = models.CharField(max_length=64, unique=True)
    hint = models.CharField(max_length=8, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    last_used = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return f"Panel key of {self.user}"


class AddonLut(models.Model):
    """A colour look (.cube LUT) saved for the colour first round, usually an agency's look.
    Kept as text; editors and team leads pick it instead of uploading the file each time."""
    name = models.CharField(max_length=80)
    agency = models.ForeignKey("Agency", null=True, blank=True, on_delete=models.CASCADE, related_name="luts")
    data = models.TextField()
    size = models.PositiveSmallIntegerField(default=33, help_text="Grid size of the 3D LUT (e.g. 33)")
    uploaded_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["agency__name", "name"]

    def __str__(self):
        return self.name
