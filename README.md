# Studio Ops · Red Wed Films

Private web app for running the editing studio: projects, planner, deadlines, daily logs, QC, delivery, hard drives, invoices, payroll, extra work, and Trailblazer of the Month. Founders, team leads, editors, QC and the drive desk each log in and see only what their role allows.

> New to this repo, or picking it up from another Claude account? Start with **[HANDOVER.md](HANDOVER.md)**: where it runs, how changes are made, how the owner works, AutoCheck internals and the parked ideas.

Deploying it for ₹0 (Render + Supabase): **[DEPLOY.md](DEPLOY.md)**.

---

## Architecture

```
 Phones / laptops ──HTTPS──▶  Render, Singapore (free web service)      Supabase Postgres, Singapore (free)
                              Django 5 · gunicorn · WhiteNoise   ──TLS──▶ all records incl. photos
                                                                           (session pooler, port 5432)
 cron-job.org ──▶ /health/ every 10 min (keeps Render awake, no DB hit)
              └─▶ /cron/daily/ 03:00 IST (overdue invoices, expired sessions, keeps Supabase active)
 GitHub Actions ──▶ tests on every push · encrypted pg_dump every Sunday
```

| Decision | Choice | Why |
|---|---|---|
| Framework | **Django 5** monolith, server-rendered HTML | Login, sessions, CSRF, permissions, database migrations and an admin back office come built in. One deployable unit, no separate frontend to host. Works on any phone browser. |
| Hosting | **Render free web service** (Starter, about $7/month, when it becomes critical) | ₹0, deploys from GitHub after CI passes, HTTPS included, no credit card. It sleeps after 15 min idle, so a free pinger keeps it awake. |
| Database | **Supabase Postgres** through the session pooler (SQLite locally) | Free 500 MB that doesn't expire. The pooler is IPv4, which Render needs. Supabase's auto-generated public API is locked out of every table at each deploy. |
| Region | **Both in Singapore** | Render has no India region. Keeping the database beside the app avoids a cross-region round-trip on every query. |
| Files / photos | **Shrunk in the browser, re-compressed on the server, stored in the database** | Free hosts have no permanent disk. Photos end up at roughly 150–300 KB. |
| Film files | **Links to the company Google Drive** | Project files and MP4s stay on Drive. The app stores links, never video. |
| PDFs | **Print-ready HTML pages** → browser "Save as PDF" | No PDF libraries to break. Invoices, status reports and payslips each have a Download / Print button. |
| Backups | **Weekly encrypted `pg_dump` in GitHub Actions** + in-app records download | Supabase Free has no backups. |

### Roles and permissions (RBAC)

Access is defined in one table, `ops/rbac.py`. Each view declares what it needs with `@requires("permission")`, and the menu is built from the same table, so a link is shown only when the server would also allow the page. Founders can see the live table in the app under **Settings → Who can see what**.

| Role | Can open |
|---|---|
| **Founder** (admin) | Everything: dashboard, projects, planner, deadlines, delivered, reports, invoices, payroll, team and attendance, value vs salary, extra work, Trailblazer of the Month, agencies, settings, audit log, backup, back office. Can also use the drive desk, pod review and QC screens. |
| **Team lead** | Their pod's jobs and reviews (only editors in their own pod), plus their own Today, month, jobs, extra work, payslips and the leaderboard. |
| **Intern** | Their own Today, calendar, jobs, payslips and the leaderboard. No paid extra work. Can be assigned films and planned like editors. |
| **Editor** | Their own Today, month calendar, jobs (send for review, close with Drive links), extra work, payslips and the leaderboard. |
| **QC** | The QC dashboard: the queue with checklist, pass/fail and history, a status board of every film that reached QC (waiting, back for re-check, sent back, passed, delivered), plus the leaderboard. |
| **Drive desk** | The drive register (receive with photos) and send-back records. Nothing else. |

Rules that hold on every request:
- **Private data is founders-only.** Invoices, payroll, salaries, attendance-vs-value, client rates, people management, the audit log and backups are marked `SENSITIVE`. The code refuses to start, and the tests fail, if any other role is given one of them.
- **Records are scoped by owner.** Editors can only open their own jobs, extra work and finalized payslips. Team leads can only review films from their own pod. Drive photos are visible only to the drive desk and founders.
- **Every page has a guard.** A test walks every URL and fails if a view has no `@requires(...)`.

### How things flow

```
New project (one job per deliverable, agency's usual rate) ─▶ Needs an editor queue ─▶ assigned
Editor logs days ─▶ sends cut ─▶ TL review ─▶ QC (checklist) ─▶ pass ─▶ editor pastes Drive
project + MP4 links ─▶ Closed/Delivered ─▶ Generate invoice ─▶ payment status in the row
Drive: received (photos) ─▶ jobs closed ─▶ "Ready to send back" ─▶ send-back recorded
Month end: Payroll draft (salary − unpaid leave + extra work ± adjustment) ─▶ Finalize ─▶ payslips
```

### Business rules (all in `ops/services.py`)

- **Hours per job:** typed hours are kept. Blank ones share what's left of the in/out time equally. Shifts past midnight count correctly.
- **Usual hours:** the average hours of your own delivered films for each deliverable. Until a type has history, starting estimates are used (e.g. Trailer 20 h).
- **Capacity:** usual hours minus hours already logged on each open film, compared with that week's free hours. Leave, holidays and half days are taken out.
- **Leave:** each full leave counts 1 and each half day counts 0.5 (a studio half-day holiday isn't counted). Free leaves per month come from Settings (default 2). Anything beyond is deducted at salary ÷ days in the month, or ÷ 26 if you choose that in Settings.
- **Extra work:** hourly jobs pay hours × rate as soon as they're logged. Fixed jobs count in the month the film is first sent to the agency (it doesn't need to be marked Delivered; client revisions and the later Delivered don't count it again). Entries that overlap office time are flagged for a look but still counted.
- **Value of work:** each INR film's invoice is shared by the hours each editor spent on it. A film's hourly value = invoice ÷ max(actual hours, usual hours).
- **Value of work vs cost** (Team & attendance): from the days **actually worked** — a film's INR invoice (+ any paid revision charge) is spread over every day anyone logged on it, revision days included, part days in proportion (4 h of an 8 h day = ½ day; extra-work hours ÷ productive hours per day), each day credited to whoever logged it. A running film is spread over at least its planned days (start → editor's deadline) and settles once done; a film nobody has logged uses its planned days. The hover shows plan vs worked per film (e.g. plan 8 d · worked 10 d +2) and revision days; cards show days worked and days over plan. Cost = salary (payroll figures where run) + extra-work pay. Month / financial year / overall switch without a reload.
- **Start date is required** when adding a film (new project, couple block, drive folders one by one or in bulk) and can't be cleared. Open films still missing one are tagged, filterable ("No start date" chip) and counted on the Dashboard.
- **Drives ↔ projects**: on Receive a drive / a drive's page, type a couple in Contents and pick its films (or "All films of …") — they're linked to the drive (unpicking unlinks); the register shows 🎬 the linked films. Adding a film: as the couple's name is typed, drives that hold it (a listed folder, other films of that couple, or the drive's note) are suggested; picking one sets Footage on (and the agency and the folder's films if empty), and a listed folder is marked as added.
- **Fluid full forms**: Receive a drive, drive details, New project and project edit save in the background (`data-live-page` + `data-live-region`); errors and messages appear in place without a reload.
- **Editors see their drive** (view only): on Today, My jobs, Close job and QC, a film's footage shows as "💾 Footage on HDD-01 · kept at Rack B · 📷 2"; clicking it shows the drive's details and photos. Drive photos open for the drive desk, QC, a team lead for their pod's films, and anyone who edits or is planned on a film on that drive; send-back photos stay with the drive desk.
- **Two editors on a film**: the film form (new and edit) has an **Editors** block — Editor 1 and an optional Editor 2, each with From / Until dates (blank = film's start / until it's done). A junior can start and a senior take over, or both work on it. Each editor's value of work counts their own days (shared days are split), the Planner plans each on their dates, and Projects shows "👥 Nikhil start–15 Nov · Pratik 16 Nov–end". Changing the editor in the Projects dropdown after the previous one has logged time records a hand-over from today.
- **Dashboard money hidden by default**: revenue, profit, outstanding invoices and the Agencies panel are left empty on every visit; the 👁 eye button (or clicking an empty card) shows them, clicking it again empties them.
- **Event-wise review**: on My jobs, Full Film / Traditional Film / Event Video jobs have an **Events** box — send one event (Haldi, Mehendi, Sangeet, Wedding, Reception… or any name) with its link for review and carry on with the next; it goes to the TL first (straight to QC for a TL), like the whole film. The editor sees each event's status and the notes when one is sent back, then resends it. The QC queue has **one entry per film** ("2 events waiting"); opening it shows every event as a collapsible row with its status, and the waiting ones carry the checklist and Pass / Fail. TLs get the same per-film list on My pod. No event dates are tracked.
- **QC earnings**: the QC role no longer has the Leaderboard; it has **My earnings** — films they **Close from QC** count in that month (month view with ← →, plus Overall month by month), and "Checked by you, not closed yet" lists films to close. Founders set each film's **QC fee** inline on the QC page (it differs by agency and film), see each QC person's month total, and can **Edit** a film's QC entries (result, comments, delete), its closed date / by whom, or remove it from "Where every film stands" (asks first). Removing deletes its QC entries, and a film (or event) still waiting for QC goes back to the editor as *In progress* (an event sent only for QC is cleared), with any queued AutoCheck cancelled, so it really leaves the list. Deleting a single entry of a film that is still waiting says so, since the film stays until it's checked or removed. The QC checklist was removed (comments + Pass / Fail only). Founders now have **QC dashboard** in their menu.
- **QC & contract editors** share one item in the founders' menu, with **QC | Contract editors** tabs at the top of both pages (QC staff still see their own QC dashboard).
- **Founders send for QC**: "+ Send a film for QC" on the QC page — pick the film, optionally an event, paste the link; it goes straight to QC for an editor who forgot. The whole-film review no longer has a link box (just an Open film link when there is one).
- **Film status follows its events**: sending any event for review moves the film to TL review / **In QC** automatically (Projects, Planner, dashboards); when nothing is waiting any more it goes back to Revisions (an event was sent back) or In progress. A film sent as a whole is tracked separately (`whole_review`), so the QC page knows whether to show the whole-film review. Forms that save in place (e.g. Send a film for QC) can be used again straight away.
- **AutoCheck** (QC page, for founders and QC): paste the **V1** and **V2** Frame.io links and click **AutoCheck**. The free Chrome extension **Red Wed QC Helper** (download and install steps under *QC Helper*, `/qc/helper/`) opens both files in the QC person's own Chrome, reads every V1 comment, lines V1 up with V2, and checks each comment (fixed / not fixed / needs a person). A quick pass over the whole film (180p) is followed by an HD pass (1080p) on every cut and shot for jump cuts, flash and black frames, colour jumps between shots, camera shake and out-of-focus shots, plus crushed blacks, blown highlights, Media Offline / broken frames, black bars or wrong framing, audio near 0 dB, distorted (clipped) audio, uneven loudness, pops, sudden silence and music cut off at the end. Fades and dips to / from black are style, never flagged as black frames (each black stretch's edges are checked in HD). Results are posted straight on V2 as public comments starting **[Hygiene]**; anything uncertain reads "<QC person> needs to check: …". The run's report (each V1 comment's verdict, new issues, parts added or removed in V2) is kept on the portal. **AutoCheck rules** (tab next to QC) set length limits, sensitivity and which checks run, per agency and film type. Nothing costs money: no AI service, all the work happens in the browser.
- **AutoCheck runs by itself, per event**: every review link sent (editor's event or whole film, a founder's "Send for QC", or a new link set in a review) is kept as a version: V1, V2, V3… When it's a Frame.io link, an AutoCheck is queued at once (V1 alone on the first send: hygiene pass; afterwards the previous version vs the new one; an older queued check is replaced). Any QC person's Chrome with the QC Helper and Studio Ops open (any page, even in the background) picks queued checks up one at a time; the check runs in its own window and posts on the new version before QC opens it. A check that stops responding for 30 minutes is queued again (twice at most). On the QC page each event (and the whole film) has its own AutoCheck box: both versions, status, the result (fixed / not fixed / to check / new issues) with the report, **Change links**, and **Run now here / Run again**. Sending the same link again is flagged (a version stacked on one Frame.io link can't be compared). Results the portal hasn't saved yet (tab closed) are kept by the helper and saved the next time Studio Ops opens. Editors never see AutoCheck in the portal (the [Hygiene] comments on Frame.io are public).
- **Comments that didn't post:** AutoCheck only posts a comment once Frame.io's player is really at that moment (it waits for the moment to load, nudges the player, and tries again at the end of the run), so it never lands at the wrong time. Any that still didn't post are listed on the report with **Post them again**, which posts just those (no new check).
- **AutoCheck learns from QC (no buttons, no AI):** every flag carries a strength (1 = just at its limit). When the editor sends the next version, the helper reads every comment on the version QC reviewed: a [Hygiene] comment QC **deleted**, or answered "not an issue" / "intended", was wrong; QC's own note about the same thing next to it, or the editor fixing it, means it was right; a QC note about something AutoCheck measures ("shaky", "out of focus", "distorted") where it flagged nothing is a miss (with the strength it saw there, if any). Each kind of flag keeps its recent examples per agency + film type, per agency and studio-wide; after 10 examples its limit moves (x1.25 at most per step, never switched off) to where it best separates right from wrong, and each run uses the most specific limit with enough evidence. **AutoCheck learnt** (tab next to AutoCheck rules, founders) shows each limit, QC agreed / removed / missed, accuracy, every change with its reason (**Undo** puts the old limit back and locks it; **Lock**, **Reset**), and what QC notes most that AutoCheck can't measure yet. Each report shows what it learnt from the previous version. Our own earlier flags are re-checked by running the same check again ("Still there from V1"); flags a QC note already covers are measured but not posted twice.
- **Client report dates:** your deadline plus N working days (skipping holidays), unless you override the stage or date for that film. Overrides are remembered.
- **Invoices:** numbered by date like your current ones (DDMMYYYY, `-2` for a second invoice the same day). A Sent invoice past its due date becomes Overdue automatically.
- **Planner, automatically:** creating or assigning a film with an editor and deadline plans enough working days for it (from its usual hours) on that editor's empty days before the deadline. Nothing already planned is overwritten, and a warning shows if it doesn't fit. Reassigning moves the future plan, and approving a delay extends it. **⤓** copies a planner cell to the next N working days, skipping weekly offs, holidays and leave.
- **Statuses:** Not started → In progress → TL review (fail → **TL revisions**) → In QC (fail → **QC revisions**) → QC passed → **Sent to agency** → Delivered. Sending to the agency counts as our delivery: on time or late is judged on that date, the film stops showing as overdue, and it counts in this month's delivered films and revenue. **Client revision** reopens a delivered film.
- **Client revisions:** founders reopen a delivered film with the client's changes, a revision due date and an editor. It goes back through review and QC and is closed again. The first delivery date and whether it was on time never change, so revisions never make a film "late". Each round is kept on the job.
- **Delivery tag:** on time / late is worked out from the first delivery vs the deadline at that time. Founders can override it on the Delivered page or the job: *On time*, *Delivered late*, or *Late due to client approval* (not counted against the studio), with a note.
- **Agency nickname:** up to 3 letters, unique (e.g. BRC). It's added to the end of every project name: "Riya & Arjun – Teaser – BRC".
- **Hours:** office hours are 9 a day including a 1-hour break; **productive hours** = in/out time minus the break (only on days longer than 5 h), so 9 h in office = 8 h productive. Productive hours drive task splitting, capacity, value and hourly contract pay. Both are adjustable in Settings.
- **Projects without reloads:** filter chips, dropdowns, search, Clear, the List/grouped switch and Back/Forward all redraw in place (a thin red line shows progress; only what changed is redrawn); a couple's films are fetched while the pointer rests on it so it opens instantly, and folders open and close with a smooth animation. every edit in the list (status, editor, deadlines, invoice) and Assign in *Needs an editor* saves in the background; only that row is redrawn, with a confirmation and Undo. Filters, status chips and search (as you type) update the list in place and keep the link bookmarkable.
- **Project folders on drives:** on a drive's page, paste its folder names (one per line; Windows *Copy as path* or Mac Finder ⌘C both work). Couple names, film types (Teaser, Trailer, Reels…) and event dates are read from each name. Each folder then waits in **New folders from drives** on Projects: *Add as project* (pick films, editor, deadlines → films are created under that couple, linked to the drive, Planner filled) or *Decline* (it just stays listed on the drive; *Review again* brings it back). Tick several to add or decline together. Films a couple already has aren't added twice. The Drive register search finds folder names, couples and drives; couples on Projects show which drive(s) their footage is on. The drive desk can add folders; only founders decide.
- **Drive register, fluid:** search as you type across drive IDs, agencies, serials, locations, folder names, couples and films (every word must match; matches are highlighted), status chips with counts (In studio, each status, All), and filters for agency (or studio's own), type, folders (waiting / projects / declined / none) and sort, all without reloading, Back/Forward included. A drive's folder list and the *New folders from drives* inbox filter instantly as you type, by status or drive; *Tick all shown* selects the filtered folders for a bulk decision.
- **Needs an editor, folded:** on Projects the box is one line (count, agencies, nearest deadline) until you open it; inside, agency → couple, each couple with its films and *Give all to … · Assign* (Planner filled), or *One by one*. What's open is remembered.
- **Footage editable on Projects:** the Footage column is a dropdown: –, ☁ Cloud, this agency's drives, other drives (in studio). Saves at once, with Undo.
- **Financial-year estimate (Dashboard):** *Revenue estimated · FY* = invoice value of every film logged in the financial year (delivered or not). The year runs 1 April – 31 March but never starts before Settings › *Tracking started on* (1 Nov 2026), so FY 2026–27 counts Nov–Mar. *Estimated profit · FY* = that minus salaries for each month of the period (payroll actuals where run), extra-work pay, contract-editor fees and rent + electricity (Settings, ₹25,000/month) for each month. Hover for the breakdown. The *Agencies* panel shows each agency's share of that financial-year revenue (films logged), with what was delivered this month.
- **My deliveries (editors and team leads, on Today and My month):** highlighted boxes for the month: *Films done* (first sent to the agency, or delivered, that month), *Delivered on time*, *Delivered late* and, for the current month, *Past your deadline now* (open films past the editor's deadline). Judged on the **editor's deadline only**, never the agency's: a film is late if the editor logged work on it (daily log or extra hours) on any day after their deadline, up to the day it was sent. Client-change entries and anything logged after sending are revisions and never make it late; a film with no editor's deadline is shown as *No deadline set* and left out of the on-time %. My month lists each film with its deadline, sent date, the last day worked after the deadline and how many days late.
- **Extra work: pay per film.** The Extra work page lists each extra-work film of the month (editor, status, extra hours). Type the money for the film and click away to save; it's paid with the payroll of the month the film is first sent to the agency (no need to mark it Delivered). Hover the film name to see every extra-hours entry (date, time, stage, hours, note). Hourly films keep paying monthly by hours until an amount is typed. Totals and payroll update straight away; audited. Editors don't accept extra jobs: every extra job given to them, and any film they log extra hours on, shows on their Extra work page straight away with its amount, and their earnings card shows *Coming when sent to the agency* for amounts not earned yet. Amount boxes save a moment after you stop typing, and still save if you leave the page straight away.
- **Work log (founders):** Team & attendance → click an editor's name (or *Work log*). Pick the editor and month (no reload). One row per day of the month: day type, in–out, productive hours, every film worked on with stage and hours, after-hours extra work, what the Planner had (flagged when different), notes; not-logged days in red. Above it: month totals and **Hours by film**. *Download CSV* for payroll checks.
- **Start date:** every film can have a start date (Projects list column, editable in place; job page; New project; couple *Add a film*; folder inbox). The Planner plans the editor's days from the start date to the editor's deadline, and moving either date moves the planned days (days outside the new window are cleared). The Planner shows **▶ Start** on the start day and **Due** on the deadline for that editor (and counts per day); chips show *starts … · due …* on hover. Sort Projects by start date; a couple's *Move* can shift start dates too. The start date can't be after the editor's deadline.
- **Drive data and views:** each drive records **Data Available (GB)** (old TB values were converted ×1000) with a usage bar against its capacity; sort by data available (most or least first). Switch between **Cards** and **List**: in the list, hovering a drive shows its photos. **Delete any photo** (drive, send-back or Trailblazer) with the 🗑 on it; drive photos need drive access, Trailblazer photos need the Trailblazer page access.
- **Receive a drive** opens from the button at the top of the Drive register: the drive's details plus a box to paste its project folders, saved together. Founders can **delete** a drive entry (🗑 on its card, or on its page); its folder list and send-back records go with it, and its films stay on Projects without a drive.
- **Planner and Projects agree on the editor:** changing a film's editor moves its Planner days to the new editor (extra work too). Planning a film that has no editor makes that person its editor (Undo reverses both). A film planned for someone who isn't its editor gets a ⚠ on its Planner chip, a strip at the top of the Planner lists every such film with *Make X the editor* / *Move the days to Y*, and the Projects list shows *⚠ Planner: X* under the editor. Revisions given to someone else are never flagged. When a film is sent, delivered, put on hold or unassigned, its Planner days ahead are cleared (past days and planned revisions stay).
- **On time / late:** a film is on time when it was sent to the agency on or before the **agency's** deadline (the editor's deadline if no agency deadline is set). Only the first delivery counts. A film in **Client revision** is never shown as overdue, late or delayed.
- **Sent to agency date:** picking *Sent to agency* (in the Projects list, a couple's *Set status*, or the job page) asks for the date it was really sent (default today, no future dates), because editors sometimes log it a day late. The row shows *sent 12 Nov*; click it to correct the date (until the film has been back with the client).
- **Team load this week (Dashboard)** comes straight from the Planner: for each editor, Mon–Sun shows which working days have a film or revisions planned. Every working day assigned = **Full**; any day with nothing or Back-up = **Can take more** (with how many days are free). Leave, holidays and weekly offs don't count as free. Hover a day to see what's planned.
- **Projects by agency → couple → films (default view):** each agency is a folder showing its couples, open and overdue films, films that need an editor and value; open it to see its couples, each with films delivered (e.g. 2/4), next deadline, editors and value. Open a couple to see its films (loaded only then) and edit them in place. Couple actions: assign every open film to one editor (fills the Planner), set the status of all, move deadlines by N days, add another film (agency rate by default), and edit the couple (rename for every film, wedding date, notes). Films already in the portal were grouped automatically (same agency + same couple name, however it's spelt: "Amit & Tanya" = "amit and tanya"); look-alike names get a *Same couple?* hint with Merge. What's open is remembered in the browser; *List* switches back to one row per film. Filters and search work in both views.
- **Agency column** on Projects shows the agency's nickname (hover for the full name).
- **Edit from the list:** on Projects, status is a dropdown that saves as soon as you pick (Delivered also records the delivery date); editor's deadline, agency's deadline and invoice amount are editable in place and save when you leave the field or press Enter (Esc undoes). The editor's deadline can't go past the agency's, a new editor's deadline updates the Planner, filters are kept, and every change is in the audit log.
- **Projects filters:** quick chips (Open, Past deadline, Any revisions, each status) plus search (couple, agency, nickname, drive, brief), agency, editor (or unassigned), film type, deadline window (overdue / today / this week / 14 days / this month / editor's date after agency's / none), footage source, extra work / had a delay / had client revisions, and sort. Filters live in the link, so a filtered view can be bookmarked.
- **Advance leave:** editors apply under **My leave** (from tomorrow onward; half day for a single date; up to 31 days). Nothing reaches the calendar until a founder approves under **Leave requests** (badge in the menu, alert on the dashboard), which shows the editor's deadlines, planned work and who else is off on those dates. Approving marks each working day as Leave or Half day (weekly offs and studio holidays skipped) and clears planned work; declining or cancelling an approved leave keeps it on record. Leave on a future day can't be picked on the Today page without approval.
- **Addons (editors and team leads) · Name designs:** a menu tab for editors and team leads. Type the two names (joined by &, and, weds or ♥), optionally the date (4 styles) and the place, and four designs redraw live: *Monogram*, *Script signature*, *Classic serif* and *Modern minimal*, each with several looks (*Another look* per card, *More options* for all). Colour gold / white / black / blush; preview on dark, footage, light or see-through. The couples of the editor's open films are one tap away (wedding date included when it's on the couple). *Download PNG* gives a see-through 4K PNG trimmed to the design (ready for Premiere); *SVG* carries its fonts inside. All drawn in the browser (no AI, nothing uploaded); the nine wedding fonts are free OFL fonts in `static/fonts/addons/` (licence included), loaded on that page only. The last names typed are remembered in that browser.
- **Editors set their film's footage:** each job on *My jobs* has a *Footage* picker (that agency's drives first, then other drives in the studio, or *Cloud* with a box for the download link). It saves as soon as it's picked, without a reload, and the drive pill (where it's kept, photos) updates in place. Only the editor of the film (or one with editor dates on it) can change it; every change is in the audit log, marked "by the editor".
- **Delete a film (founders):** every film row on Projects (list and couple view) has a 🗑 that asks first, and each couple has *Delete films* (all films shown, with a tick to confirm). A film's own page has *Delete this film*, which lists exactly what goes with it. Deleting removes the film with the work logged on it (daily-log entries, extra hours and their pay, reviews and QC, events, AutoChecks, Planner days); invoices keep their line and amount; a couple left with no films (and no drive folders) is removed too. Every deletion is in the audit log. It can't be undone.
- **Drive sent-back date:** a drive's page has *Sent back on* under its status, and the Drive register list has *+ Sent back date* (or *Change date*) in the Sent back column, which saves in place. Setting the date makes the drive *Sent back* and records it in its history: it corrects the latest send-back record, or creates one (to the agency) if there isn't one. It can't be in the future or before the drive was received. Choosing *Sent back* without a date asks for one; older drives already marked sent without a date show *Date missing*. A warning appears if the drive still has open films. Drive desk and founders only; audited.
- **AutoCheck page (left menu, QC and founders):** check any film or one of its events on its own: search the film as you type, pick the event, and the earlier version and the version to check fill in from its link history (editable; leave the earlier one empty for a hygiene pass only). Lists the last 60 checks (versions, status, result, report, *Check again*), what's queued or running, and a small *QC Helper x.y.z* download link for the latest build.
- **QC links stay visible:** after a film or event is passed or sent back it leaves the queue, but its review links don't disappear: the status board has a *Links* column (the latest version of the whole film and of each event, e.g. *V2 ↗*, *Haldi V3 ↗*), and clicking a film's name opens it in place, right under its row (smooth fold; click again to close; several can be open and they stay open when the board is redrawn), with every version (V1, V2, V3…), its events, AutoCheck, the last QC result and the full history (nothing to pass or fail there until it's sent again).
- **QC status board:** below the queue, every film that reached QC in the last 4 months with its state (Waiting for QC, Back for re-check, Sent back, Passed, Delivered), filters including "Failed at least once", QC rounds, the latest result with reviewer and issues, and a first-time-pass mark.
- **Day colours:** Leave red, Half day amber (split cell), Holiday blue, WFH green, Downtime violet, Weekly off grey stripes, each with a coloured left edge so they read apart in light and dark mode. Delivery days keep their red underline on top.
- **Revenue estimated vs delivered:** the dashboard shows the value of every film logged this month the moment it is added (INR, with other currencies listed alongside), next to revenue delivered, the share of the estimate already delivered and the INR value still sitting in open films.
- **Contract editors have no login.** Adding a contract person skips the login ID and password; they appear in the Planner, on films and in the editor dropdowns, and can't sign in (even an older contract login is refused). Founders log their days or hours on their Contract editors page (hourly: start and end time; daily: full or half day), set per-film fees and record payments there.
- **Projects list editing:** status, editor (dropdown, re-plans the Planner), editor's and agency's deadlines and the invoice amount are all changed in place. Columns can be dragged to a new position and resized from their edge (double-click the edge to fit); the layout is remembered in that browser, with a Reset columns button.
- **Date picker:** one calendar for every date and month field: Monday-first weeks, today ringed, Sundays marked, out-of-range days greyed out, quick picks (Today, Tomorrow, +1 week, Clear), full keyboard support, and a bottom sheet on phones. Dates can also be typed: `12 nov`, `12/11`, `12/11/26`, `tomorrow`, `+3`, `+2w`, `fri`.
- **Planner:** two editable views, **4 weeks** (a row per day) and **Month** (a row per editor). Click a cell to open a picker with search (that editor's own films listed first), main work or *alongside*, Copy to next N working days, and Clear. Drag a film to another cell or person to move it (hold Alt/Option to copy; a busy day takes it alongside). Every change saves in the background without reloading, with a confirmation and Undo. Arrow keys move between cells, Enter opens, Delete clears. Each film keeps one colour everywhere. Leave days are locked.
- **Two things at once:** each planner day has a main slot and an **alongside** slot (a second film, or *Revisions* on a delivered film). Today and My month show both. Auto-planning uses empty days first, then goes alongside other work if the days before the deadline are full. Clearing the main slot promotes the second one.
- **Two deadlines per film:** the **editor's deadline** (what editors see and work to) and the **agency's deadline** (founders only, never sent to any editor page; a test checks this). The editor's deadline can't be after the agency's. Client reports use the agency's deadline unless you override it, and delay requests show whether the new date still meets it.
- **New project:** one job per ticked film, each with its own editor's deadline, agency's deadline and invoice amount (blank = the shared value or the agency's usual rate). Footage can be on a hard drive or **Cloud / online** with the download link, which editors see on their job.
- **Delivery days** are marked in red on the deadlines calendar, each editor's month calendar and the planner (day count plus a "Due" tag in the editor's cell).
- **Delays:** an editor reports a delay from their job with a new date, a reason and a note. Founders approve (optionally with a different date) or decline. Approving moves the deadline, keeps the first deadline on record and updates the planner. The Delays page tracks pending requests, late films with no update, reasons, editors and on-time delivery against the first deadline.
- **Contract editors** are paid per film, hour, day or monthly retainer instead of through payroll. Earnings come from delivered films (with the per-film fee), logged hours or days worked. Founders record payments, and the balance due is tracked. Contract editors see their own statement under My payments.
- **Trailblazer of the Month:** the winner for month M is celebrated during month M+1. They get the gold look; everyone else gets a congrats banner.

### Code map

```
config/settings.py     environment-driven settings (security on when DEBUG is off)
ops/rbac.py            roles → permissions table, @requires decorator, pod scope
ops/middleware.py      security headers (CSP), forced password change, founder idle sign-out, audit of every change
ops/audit.py           audit log writer + sign-in/out signals
ops/models.py          data model
ops/services.py        business rules (hours, leave, payroll, capacity, value, invoice numbers, images)
ops/views/             admin.py · team.py · money.py · drives.py · common.py
ops/tests/             test_access.py · test_flows.py · test_security.py
templates/             base + per-area pages; templates/print/ = invoice, reports, payslip
static/                app.css (design system) · app.js (no inline scripts anywhere) · icons.svg
ops/management/commands/seed_demo.py      demo data (empty databases only)
ops/management/commands/ensure_founder.py founder login from env vars at deploy
ops/management/commands/secure_supabase.py locks Supabase's Data API out of all tables
render.yaml · build.sh                    Render service and deploy steps: migrate, cache table, lockdown, checks, founder
.github/workflows/ci.yml                  tests on Postgres + deploy checks + dependency audit on every push
.github/workflows/backup.yml              weekly encrypted database backup
```

### Security

| Area | What's in place |
|---|---|
| Accounts | Invite-only, with no sign-up page. Passwords are hashed with scrypt and must be 8+ characters, not common, not only numbers and not close to the name. A password a founder sets must be replaced by the person at their next sign-in. |
| Sign-in | A login name is locked for 15 min after 8 wrong passwords, and an IP after 30. Counters are stored in the database so every server process shares them. Every success, failure and lockout is logged. |
| Sessions | HttpOnly, SameSite=Lax and Secure cookies. Team sessions last 7 days (sliding). Founders are signed out after 2 idle hours (`ADMIN_IDLE_MINUTES`). |
| Authorisation | RBAC table plus per-record ownership checks (see above). The back office (`/backoffice/`) is open to founder (superuser) accounts only, and role changes keep that in sync. The last active founder can't be demoted or deactivated, and founders can't remove their own access. |
| Browser | HTTPS-only with HSTS (1 year). Content-Security-Policy with `script-src 'self'` (the templates contain no inline JavaScript), `frame-ancestors 'none'`, Permissions-Policy, nosniff, a same-origin referrer policy, and `no-store` caching on signed-in pages. CSRF protection on every form. |
| Uploads | Photos are decoded with Pillow to check they're real (JPEG/PNG/WebP/HEIC), limited to 10 MB / 40 MP / 6 per upload, then re-encoded, which strips any embedded payload. They're stored in the database and served only to permitted roles. |
| Audit log | Append-only: sign-ins, lockouts, blocked pages, people and role changes, backups, and every saved change (who, screen, record, non-secret values, IP). Founders read it at **Settings → Audit log**. Nobody can edit or delete entries, even in the back office. |
| Database | TLS-only connection. Supabase's REST/GraphQL Data API is denied on every table (row level security on, `anon`/`authenticated` privileges revoked), re-applied on every deploy. Weekly dumps are AES-256 encrypted before they leave the runner. |
| Supply chain | Dependabot (weekly) and `pip-audit` in CI. `manage.py check --deploy` must pass before every deploy. |

How to report a problem: see [SECURITY.md](SECURITY.md).

### Testing

```bash
DEBUG=1 python manage.py test ops
```

41 tests in four groups:
- **Access:** every role opens its own pages and gets 403 on the rest, the menu matches permissions, and every URL has a guard.
- **Flows:** the day-log hour split, TL review → QC → close (including rejecting a non-Drive link), invoice totals and payment states, the payroll leave deduction, extra pay, holidays reducing capacity, Trailblazer of the Month, drive photos and the send-back guard, client-report overrides, and new projects.
- **Hosting:** Supabase pooler settings, the Render blueprint and build steps, trusted client IPs behind Cloudflare, the cron secret, the backup file, and the Data API lockdown (on Postgres in CI).
- **Security:** headers and CSP, no inline scripts, lockout, forced password change, weak passwords, founder idle timeout, role-to-back-office sync, the last-founder guard, fake and oversized uploads, photo permissions, and audit entries.

GitHub Actions runs the same suite on Postgres with production settings on every push and pull request.

### Working on the code (changes and features)

See [CONTRIBUTING.md](CONTRIBUTING.md). In short: one branch per change → pull request → CI must be green → merge to `main` → Render deploys automatically.

### What it doesn't do (yet)

- **Sending:** it doesn't send email or WhatsApp itself. Every report, invoice and payslip opens as a PDF page you download or share from your phone. This keeps you in control of what gets sent.
- **Drive link check:** it only confirms a link is a Google Drive link. Proving it sits in the *company* Drive needs the Google Drive API, which is a possible next step.

### Running it locally

```bash
pip install -r requirements.txt
export DEBUG=1
python manage.py migrate
python manage.py seed_demo          # optional demo data; logins: ag / nikhil / pratik / qc / drives, password demo-pass-123
python manage.py runserver
```

## Performance

- **Database round-trips are budgeted.** Every main page runs a fixed, small number of queries (Team 17, Dashboard 25, Planner 12), independent of how many films or logged days exist. `ops/tests/test_performance.py` fails CI if a page goes over its budget or starts growing with the data.
- **Per-request memo** (`ops/perf.py`): studio settings, holidays, a month's day logs and extra work are read once per request. Any save clears it.
- **Shared caches** (database cache): every film's hours and the menu badges, dropped automatically on any related change (`ops/signals.py`) and on each deploy.
- **Sessions** are written at most every 5 minutes; database connections are kept for 10 minutes; indexes cover the list filters and date ranges.
- **Front end:** Geist is served by the app (no Google Fonts), static files are Brotli-compressed with far-future caching, Chrome/Edge preload a page when you hover a link (`/speculation-rules.json`), Projects shows 100 rows at a time with *Show more*, and date pickers in long tables are built as rows scroll into view.
- **Slow requests** (over 0.8 s) are logged in Render's logs with the page and query count.

## Security hardening (November 2026 review)

- **Two-step sign-in** (authenticator app, TOTP) for anyone, nudged for founders; 10 one-time recovery codes stored hashed; codes can't be replayed; 5 wrong codes restart sign-in, 10 per 15 min lock the second step. Founders can reset someone's two-step sign-in; `FOUNDER_RESET_2FA=1` recovers the founder (DEPLOY.md).
- **Back office login** (`/backoffice/login/`) redirects to the normal, throttled login, so it can't be used to guess passwords or skip two-step sign-in.
- **No state change from a link:** payroll save is POST-only (a GET used to reset the month's adjustments).
- **Links:** review links must be http(s) web addresses; "company Drive" links are checked on the exact host name; "go back to" redirects stay on this site.
- **Backup download** asks for the founder's password again (5 tries per 15 min) and leaves password hashes out of the file.
- **Sessions:** founders signed out after 2 h idle, everyone else after 12 h (`STAFF_IDLE_MINUTES`), so shared studio PCs don't stay signed in overnight.
- **Dependencies pinned** to exact versions; Dependabot proposes updates and CI runs pip-audit.

