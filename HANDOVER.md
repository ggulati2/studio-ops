# Handover · Studio Ops (Red Wed Films)

Read this first when you start working on Studio Ops from a new Claude account or a new session. It covers where everything runs, how changes are made, how the owner likes to work, and the open ideas. The README documents every feature and business rule. DEPLOY.md covers hosting from scratch, and CONTRIBUTING.md covers the code rules.

*Written 20 Nov 2026 at commit `24991f5` (71 commits; the latest is AutoCheck per event).*

---

## 1. The business in one paragraph

**Red Wed Films** (RWF, "elevating love stories", brand colour red) is a wedding-film editing studio: an outsourced editing service for wedding photography agencies, plus some events and ads. The legal entity is **Rigger Films LLP**, and invoices go out under that name with the Rigger Films logo.

- **Owner:** AG, also called GG (Gourav Gulati). He's a founder and uses Studio Ops as admin.
- **Team:**
  - 2 founders
  - three pods, each with a team lead and one editor: Nikhil + Pratik, Soham + Himanshu, Harsh + Shabnam
  - 1 freelance editor
  - 1 QC person (Teena)
  - a drive desk
- **How the work runs:** the team edits in Premiere Pro, and each editor owns one film at a time. Revisions come in alongside, taking anywhere from hours to days.
- **Main clients:** BadalRaja Company (Delhi) and Weddings By Shooting Star (US), at almost the same pricing. Also Elysia Films (US), Happy Frames (Mumbai) and Cheesecake Films (Mumbai). Smaller amounts come from Qurbat Films, Shutter Magik Films and Dream Diaries.
- **Reviews:** happen on **Frame.io**. The agency's own comments appear as "Rigger Films".
- **Staff policies:**
  - 2 free leaves a month; beyond that, a day's pay is deducted
  - 9-hour office day including a 1-hour break, which counts as 8 productive hours
  - 6-day week
  - **Trailblazer of the Month** award: a ₹1,000 Amazon voucher card
- **Workload and delivery rules:**
  - An editor with all 6 days assigned in the Planner is "Full"; fewer assigned days means they can take more.
  - A film is on time if it's sent to the agency by the agency's deadline. Client revisions never count as late.

## 2. Where everything lives

| What | Where | Notes |
|---|---|---|
| Code | GitHub **`ggulati2/studio-ops`** (private), branch `main` | The only thing a new Claude session needs access to. |
| App | **Render**, free web service `studio-ops`, Singapore, 512 MB | Auto-deploys from `main` **after CI passes**. Build is `build.sh` (migrate, cache table, Supabase lock-down, deploy checks, founder login). |
| Database | **Supabase** Postgres, Singapore, Session pooler (port 5432) | Free tier: 500 MB, pauses after a week idle (the daily cron prevents that). Photos are stored in the database too. |
| Domain | **redwed.in** / **www.redwed.in** (GoDaddy DNS → Render) | The onrender.com address works too. |
| Scheduled calls | **cron-job.org**: `/health/` every 10 min (keeps Render awake), `/cron/daily/` at 03:00 IST with `Authorization: Bearer <CRON_SECRET>` | |
| Backups | GitHub Actions **Backup** workflow: Sundays 02:00 IST, encrypted with `BACKUP_PASSPHRASE`, kept 90 days | Restore steps are in DEPLOY.md. |
| CI | GitHub Actions **CI** (`.github/workflows/ci.yml`): tests on Postgres, deploy checks, dependency audit | Render waits for it. |
| QC Helper | Chrome extension in **`qc_helper/`**, downloaded from the portal at `/qc/helper/` | Not in the Chrome Web Store. Installed with "Load unpacked". See §6. |

**Secrets are never in the repo.** They live in Render → Environment and GitHub → Settings → Secrets:
- `SECRET_KEY`, `DATABASE_URL`, `CRON_SECRET`, `FOUNDER_USERNAME`, `FOUNDER_PASSWORD`
- optional: `FOUNDER_RESET_PASSWORD`, `FOUNDER_RESET_2FA`, `STUDIO_DOMAINS`, `ALLOWED_HOSTS`, `TIME_ZONE`, `ADMIN_IDLE_MINUTES`, `STAFF_IDLE_MINUTES`, `HSTS_PRELOAD`, `SECURE_SSL_REDIRECT`
- GitHub only: `SUPABASE_DB_URL`, `BACKUP_PASSPHRASE`

Moving accounts changes none of this, because Render, Supabase and cron-job.org are tied to GitHub and the owner's logins, not to Claude.

## 3. Starting a new Claude session

1. In the new Claude account, connect GitHub and make sure it can reach `ggulati2/studio-ops` (same GitHub login, or add the account as a collaborator).
2. Start a session on the repo and paste something like:

   > This is Studio Ops, the web app for my editing studio Red Wed Films. Read HANDOVER.md, README.md and CONTRIBUTING.md first. Work the way HANDOVER.md §4 describes: implement, test, commit and push to main, wait for CI (Render deploys after it). Today I want: …

3. To test anything on Frame.io (AutoCheck), the session needs **Claude in Chrome** (the user's own Chrome). The cloud sandbox can't reach Frame.io.

## 4. How changes are made (the working routine)

- **Routine:** implement → run the tests → commit → **push straight to `main`** → wait for CI to go green → Render deploys by itself. (CONTRIBUTING.md describes branches and PRs. In practice the owner has had changes pushed to `main` once tests pass.)
- **Git identity:** `Gourav Gulati <ggulati2@users.noreply.github.com>`.
- **Commit messages:** a plain-English first line about what changed for the studio (e.g. "QC: founders can send a film or event for QC on the editor's behalf"), an optional body, then the attribution trailer the session asks for (so far `Co-Authored-By: Claude …` plus a `Claude-Session:` link).
- **Tests:** `DEBUG=1 SECRET_KEY=x python manage.py test ops` (240-odd tests). `SECRET_KEY` must be set or settings refuse to load.
- **Local run:**
  ```bash
  export DEBUG=1 SECRET_KEY=x
  python manage.py migrate && python manage.py createcachetable
  python manage.py seed_demo          # only on an empty DB; logins ag / nikhil / pratik / qc / drives, password demo-pass-123
  ALLOWED_HOSTS=127.0.0.1,localhost python manage.py runserver 127.0.0.1:8765
  ```
  `seed_demo` refuses a non-empty database. Delete `db.sqlite3` (git-ignored) to start over. The demo QC person is "Ritika (QC)".
- **Guard rails the tests enforce:**
  - Every URL needs `@requires("perm")` from `ops/rbac.py` (a URL-guard test).
  - Per-page **query budgets** live in `ops/tests/test_performance.py`. Avoid N+1 queries; use `select_related` / `prefetch_related` / annotate.
  - Model changes need a committed migration (CI checks). The latest is `0029_autocheck_learning`.
  - Anything touching money, salaries, clients or people stays founder-only (`SENSITIVE` in `rbac.py`).
- **Front-end rules:**
  - **CSP: no inline JS.** Behaviour goes in `static/*.js` and is driven by `data-` attributes.
  - The owner wants everything **fluid (no page reloads)**:
    - `data-live` forms post JSON.
    - `data-live-page` forms inside a `[data-live-region]` are sent with an `X-Live-Page` header; the server redirects back to the page and the regions are swapped in place.
    - `window.StudioToast(text, {level})` shows a toast.
    - `StudioLive.reload` exists only on filter pages.
- **Hosting limits to respect:** Render free has 512 MB, so watch memory (an earlier fix: `ef01e7d`). Keep Supabase egress low (`cca7788`).

## 5. How the owner likes to work

- **Comprehensive, expert-level features.** Don't build the minimal version.
- **Don't ask about obviously useful next steps.** Do them.
- **"Suggest" / "don't implement" / "tell me the plan first" means give the plan and wait.** "build" / "implement" / "go" means do it, commit and push.
- **He reviews every email before it's sent.** Never send one automatically.
- **Plain language** in the UI, QC comments and replies: short sentences, no jargon.
- **Fluid UI**, no reloads.
- **Money is hidden on the dashboard** behind an icon-only eye. Amounts are left empty, not blurred.
- **Explain calculations with a worked example** when he asks how something is calculated (e.g. value of work vs cost).

## 6. AutoCheck & the Red Wed QC Helper (the newest and most delicate part)

**What it does.** It checks a new version of a film on Frame.io against the QC comments on the previous version (fixed / not fixed / "Teena needs to check"). It also looks for new issues:
- crushed blacks, blown highlights, black or flash frames
- jump cuts, colour jumps, camera shake
- audio near 0 dB, uneven loudness, pops, sudden silence
- length outside the rules
- since 1.3.0: Media Offline / broken frames, black bars / wrong framing, out-of-focus shots, distorted (clipped) audio, music cut off at the end. Fades to / from black are never black-frame flags.

It then posts **public** comments on the new version starting with `[Hygiene]` (it used `[AutoCheck]` before 1.3.0; both are recognised as its own). It costs nothing: no AI service, and everything runs in the QC person's Chrome.

**Flow (since `24991f5`):**
1. Every link sent (an editor's event or whole film, a founder's "Send a film for QC", or a new link set in a review) is stored as a **`CutLink`** with a round number: V1, V2, V3… (`services.note_cut_link`).
2. If it's a Frame.io link, an **`AutoCheckRun`** is queued at once (`auto=True`):
   - **Round 1:** only the hygiene pass, on V1.
   - **Later rounds:** the previous version vs the new one.
   - An older queued run for the same event is replaced.
   - The same link sent again creates nothing new, and the QC page flags it.
3. A QC-role user's Chrome with the helper and **any Studio Ops page open** polls `POST /qc/autocheck/claim/` every 60 s (`static/autocheck.js`):
   - It runs one check at a time per person.
   - A check silent for 30 min is re-queued, twice at most.
   - Founders never claim automatically, but can click **Run now here**.
4. The extension opens the run in **its own unfocused window** (`runner.html`). The window comes forward for a few seconds while the Frame.io tabs load.
5. Progress, the result and the report go back to the portal tab (`autocheck:*` messages via `bridge.js`). Results are kept in `chrome.storage` until the portal confirms it saved them, so a closed tab doesn't lose them.
6. The QC page shows an **AutoCheck box inside each event** (and the whole-film review): both versions, status, the result, the report link, Change links and Run now / Run again. Editors never see AutoCheck in the portal.
7. Founders set rules (length, sensitivity, which checks run) per agency and film type under **QC → AutoCheck rules**.
8. **Daily feedback read (since helper 1.5.0).** When a claim finds no check to run, it may hand out a read-only job instead (`_feedback_job`, `job.feedback`): re-read the comments on a version checked 12 h to 30 days ago, about once a day (`learning.needs_read`).
   - Only helpers at version 1.5.3 or later get one (`FEEDBACK_HELPER`). The claim sends `helper`; a helper before 1.5.0 would treat the job as a full check and post comments.
   - Frame.io only loads the comment list on a tab that is on screen. 1.5.0 read in a background tab and always got 0 comments, which the server took as "QC removed every flag". From 1.5.1, `readFeedback` brings its window forward and shows the tab (`fioPrepare` first, like a full check), then puts the user's window back. A read with no comments at all is treated as failed and retried the next day, because our own flags are always there. Migration 0037 forgot the empty reads made by 1.5.0.
   - Full checks had the same fault until 1.5.2: the earlier version was read in a background tab, so only the first screen of comments (about 8) was followed up, and the rest of our flags were taken for deleted ones. `readComments` (used by both) now shows the tab and compares with the number of dots on the timeline (`fioCommentCount`). The report carries `seen_complete`; `learn` ignores partial reads (`_partial`), and the daily read covers that version instead. Migration 0038 reset everything learnt before this.
   - 1.5.3: comments on a stretch of time ("start - end") were skipped, so a complete read looked partial. `fioComments` uses their start. A film taken off its link ("Empty Share") is reported as `gone:` and never opened again (`film_gone`).
   - The runner only opens the link and reads the comments (`readFeedback`), then sends `autocheck:feedback`. The portal saves it with `type: "feedback"`, accepted only from the person the job was handed to.
   - `learning.read_feedback` learns once QC has finished with the version: QC did something (a note, or a flag gone), and the comments are unchanged for 20 h, or 10 days have passed. It learns through the same `judge` / `_teach` as the next-version check and sets `report.feedback`, so that version never teaches twice.
   - Skipped: versions the next version's check already compares against, posts with nothing on them, and reposts.
   - The report shows "Learnt from QC's comments on V…".
   - Frame.io shows the avatar's initials ("RF") on their own line in each comment. `fioComments` skips that line, and `ours()` / `OURS` also accept initials before `[Hygiene]`. Before 1.5.0, our own flags read as "RF [Hygiene] …" were taken for QC's notes ("QC noted the same thing").

**Code:**

| Area | Files |
|---|---|
| Models | `AutoCheckRule`, `AutoCheckRun`, `CutLink` in `ops/models.py` |
| Views | `ops/views/autocheck.py` (start, claim, update, report, rules, helper page and zip) |
| QC page assembly | `_autocheck_units` in `ops/views/team.py` |
| Templates | `team/_autocheck.html`, `_autocheck_helper.html`, `autocheck_report.html`, `autocheck_rules.html`, `qc_helper.html` |
| Portal JS | `static/autocheck.js` |
| Extension | `qc_helper/`: `manifest.json` (version **1.5.3**), `background.js`, `bridge.js`, `runner.js`, `analyse.js` (measuring), `checks.js` (the hygiene checks, pure functions), `fio.js` |
| Learning | `ops/learning.py` (judging QC's reaction, fitting limits), models `AutoCheckTuning` / `AutoCheckLesson`, page `team/autocheck_learnt.html` |
| JS tests | `ops/tests/js/test_checks.js` (node; the Django suite runs it when node is installed) |

**Releasing a helper change:**
1. Bump `version` in `qc_helper/manifest.json`. The portal compares it and shows "update available".
2. Teena removes the old extension in `chrome://extensions`, downloads the zip from `/qc/helper/` and loads it unpacked.

**Frame.io facts the helper relies on.** Frame.io's page can change, so re-check these first if it breaks.

- **Share page** is `next.frame.io`, with stable `data-testid` attributes:
  - player: `overlay-play-button`, `play-button`, `timecode`, `time-display`
  - composer: `create-comment-comment-composer` (contenteditable), `create-comment-composer-container`, `composer-submit-button`
  - comments: `comment-cell-<uuid>`, `comment-prefix-timestamp`, `comment-author-name`, `comment-tab-container`
- **Media:**
  - HLS fMP4 on `sahls.frame.io/.../<rendition>/N.m4s` plus `init.mp4`, with 2-second segments numbered from 1.
  - Renditions: `h264_1080_best`, `h264_360`, …; audio is `aac_cha2`.
  - All renditions share one token path.
  - URLs only appear in `performance` entries after pressing play (`fioPrepare`).
  - The 180p proxy is often not loaded, so the quick pass reads the **360p** stream (`AC.quickPassHLS`).
  - The stream server sometimes stalls on a segment. `AC.get` adds a time limit and retries.
- **Reading frames:** since 1.3.3 the helper parses the fMP4 itself (`AC.mp4Init` / `AC.mp4Samples`) and decodes with **WebCodecs** (`AC.decodeFrames`). This runs at full speed in a hidden or covered window. Checks that start by themselves run in a window behind the editor's work, and macOS Chrome marks a covered window hidden. There, the old `<video>` path (MSE + seeking, 16× playback) slowed to a crawl and never finished a full film. That path is kept as `framesMSE` / `sample`, used only if WebCodecs fails on a stream. Canvas reads of decoded frames aren't tainted.
- **Progress:** the runner tells Studio Ops its progress at least every 30 s during long steps (`bar()` in `runner.js`). Before 1.3.3 a long film's quick pass was silent past `STALE` (30 min), so the portal re-queued a check that was still running.
- **Posting a comment:**
  1. Seek, click the timecode, press Escape, focus the composer.
  2. Type through `InputEvent('beforeinput', {inputType: 'insertText'})`. `execCommand` doesn't update the editor.
  3. Avoid `#` in comment text, because it turns into a link.
  4. Since 1.3.1 the helper waits until the player has really loaded that moment (up to ~10 s), nudges it with a blink of play if it sticks on the old spot, then clicks Frame.io's timeline (`[role=slider]`) as a last resort; a comment is only posted when the composer shows the right time (±1 s). Ones that still fail get a second try at the end, and the report has **Post them again** (`/qc/autocheck/<id>/repost/`, helper job with `repost`), which posts only the missing ones. Since 1.3.2 every comment is posted (it was capped at the first 60, so long films stopped early); only past 400 are the least important kept back and listed as not posted. `missing_posts()` also offers flags an older helper never tried.

**Calibration** (real V1/V2 pair, 19 Nov: `https://f.io/uVO4cwDv` → `https://f.io/5o99v9JU`, 36 min, 18 comments):
- **Verdicts matched a human look:**
  - font changed
  - exposure ~35% adjusted
  - blacks still crushed
  - speech section re-edited (+15 s)
  - trim done
  - shake at 8:54 still there
  - jump at 10:05 re-edited
- **Titles** are judged by the most-changed 8×6 region (`AC.blocks`, ≥12 = changed).
- **Shake threshold** is 0.75 × sensitivity (shots sampled at 320 px, 1.6 s at 12.5 fps).
- **Shake measure (since 1.4.0, `AC.shakeInfo`):** the camera's motion between frames is found to a fraction of a pixel. It uses a coarse search at 1/4 size (±40 px) and 12 regions refined, taking the median, so people moving don't count. Shake is the wobble around a running median of that motion (5 samples). A smooth gimbal move, speed ramp or whip stops counting; back-and-forth wobble still does. A shot is judged only if at least 60% of its frame pairs can be measured.
  - Calibration, synthetic moves on a real still: pans up to 600 px/s, an eased orbit, a push-in and 24p cadence scored ≤ 0.27. Handheld wobble of 4 px or more scored ≥ 0.91, still camera or moving. 2 px scored 0.21.
  - Real check: the Wedding run of 22 Nov (Gyan & Surbhi) flagged 98 shake shots. The old measure was fooled by speed ramps and moves that start or stop suddenly. The new one keeps 28 at normal sensitivity, and 22 can't be measured reliably.
  - Limits learnt on the old measure were reset (migration `0030`). Reports from helpers older than 1.4.0 don't teach the shake limit (`learning.REMEASURED`).
- **Loudness** flags a spread over 15 dB × sensitivity.
- **Audio glitches** too subtle to measure in V1 go to "needs to check".
- **No false jump, colour or flash flags** came up in 213 cuts.
- **Runtime** is about 15–30 min per film, depending on whether the runner window is visible.

**Self-learning (1.3.0):** every flag has a strength `sev` (1 = at its limit); near misses (0.4 up to the limit) are kept as `cands`. The next round's report carries `seen` (every comment on the earlier version, ours marked) and `followup` (whether each earlier flag is still there). `learning.learn()` labels each earlier flag (deleted / "not an issue" = wrong; QC's own note on the same thing or the editor's fix = right; QC's note where nothing was flagged = missed) and refits limits once there are 10 examples (steps of x1.25, kept between 0.4 and 2.5). `_job` sends `rules.tune` (limit per flag kind) and `prev_issues`. Teena only has to delete wrong [Hygiene] comments on Frame.io.

**Testing the helper without Frame.io:** build a test film with ffmpeg (fades, a hard black cut, a red Media Offline frame, a pillarboxed clip, a blurred shot, clipped audio, music stopping dead), cut it into 2-second fMP4 segments (`-f hls -hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4 -start_number 1 -hls_segment_filename media/h264_360/%d.m4s`, same for `aac_cha2`), serve it locally and load `runner.html` with a small mock of `chrome.*` and the `fio*` functions pointing at it. That runs the real runner end to end in Playwright's Chromium.

**Known limits / ideas:**
- A version stacked on the same Frame.io link can't be compared yet. Reading the version stack would fix that.
- [AutoCheck] comments are public on Frame.io, so editors see them there.
- It only runs while a QC person's Chrome has Studio Ops open.

## 7. What's been built recently (newest first)

The details for each are in the README.

- **AutoCheck** (19 Nov): the helper extension, per-event boxes, automatic queue on send.
- **Value of work vs cost**:
  - based on days actually worked from daily logs; revisions included; part days counted in proportion; plan vs worked and overrun shown
  - month / FY / overall switch
  - cost = salary + extra pay
  - films shown on hover
- **Dashboard money** hidden behind an icon-only eye. FY revenue estimate and estimated profit (FY 2026-27 counted from 1 Nov 2026).
- **Event-wise QC** for long films (Haldi, Sangeet… sent one by one). The film's status follows its events (`whole_review` flag + `sync_film_status`).
- **QC:**
  - **My earnings**: close from QC, a founder-set fee per film
  - founders edit or delete QC entries, and send a film or event for QC on an editor's behalf
  - QC checklist and QC leaderboard removed
  - QC and Contract editors merged into one founders' menu item with tabs
- **Two editors on a film:** Editor 1 / Editor 2 with from–until dates (`EditorSpell`). Value, Planner and Projects follow.
- **Drives ↔ projects:** pick films in a drive's Contents; footage suggested when adding a film; editors see their drive and photos (view only).
- **Planner:** revisions can be planned for Client revision films. Team load comes from the Planner.
- **Start date is required** everywhere a film is added. Missing ones show as a chip on Projects and a dashboard KPI.
- **Extra work:** paid per film, no accepting needed. The `revision_charge` field holds a paid revision's charge.

**Addons (editors and team leads):** `ops/views/addons.py` (page, font library, uploaded-font serving), `ops/addons.py` (the built-in font catalogue), model `AddonFont` (switches and uploads), `templates/team/addons.html`, `templates/founder/addons_library.html`, `static/addons.js` (the design engine: each style in `STYLES` lists its parts; `lookOf()` turns a number into a look, `fresh()` skips looks the browser has seen; fonts registered with the FontFace API and loaded on demand; PNG/SVG export embeds fonts as data URLs, which the CSP allows), `static/addons_library.js`, `static/addons.css`, fonts in `static/fonts/addons/` (subset to Latin with fonttools; Cinzel, Cinzel Decorative and Montserrat without ligatures/alternates, or names get odd joined or lowercase-looking letters). Permissions `addons.use` (editors, team leads), `addons.manage` (founders). Tabs in `templates/team/_addons_tabs.html`.

**Colour first round:** (**Off since December 2026:** `EXTRA_TOOLS` in `ops/views/addons.py`; old links go to Name designs.) `addons_colour` / `addon_luts` / `addon_lut` / `grade_panel` / `grade_panel_zip` in `ops/views/addons.py`, model `AddonLut` (`.cube` text, checked by `lut_size()`), `templates/team/addons_colour.html`, `templates/team/grade_panel.html`, `static/addons_colour.js` (shot detection by block signature + colour jump; three small frames per shot (`probe`); `scenes()` groups shots by exposure-blind layout (`signature`/`corr`) or near-identical light; `aim()` gives every scene a target (middle brightness, black level, contrast spread, saturation, colour as linear log ratios) from the film's look made healthy, or from the reference shot, keeping "scene mood" (0–100%) of each scene's own difference; `solve()` works out temperature/tint directly (`wbFor`, white balance is a per-channel multiplier) and steers exposure/contrast/blacks/saturation by measuring the rendered probe; a second pass makes each scene's shots meet at what all of them can reach. Colour moves of a whole scene are capped (warm décor isn't a cast). `render()` is the preview model of Lumetri + trilinear LUT; the solver measures with it, so Premiere's result follows it only as far as the model matches Lumetri). The grade file is JSON (`tool: "Red Wed Grade"`, shots with start/end seconds and Lumetri values). The matching engine is `static/rwgrade.js` (`window.RWGrade`, plain ES5): `prepare`, `grade(shots, {hero, mood, groups, gain})`, `solve`, `render`, `calibrate`, `final`; the page and the Premiere panel both use it (the panel download bundles it as `js/rwgrade.js`, plus `config.json` with the version only). The Premiere panel is `grade_panel/` (CEP 2.x, Node enabled with `--enable-nodejs --mixed-context`). `host.jsx` (ExtendScript, ES3, no JSON: answers `OK|<json>` via `rwJson`): `rwClips` (tracks, clips with `nodeId`, kind media/other: footage and nested sequences vs titles, graphics, adjustment layers), `rwFrame` (moves the playhead and saves a PNG still through QE `exportFramePNG`, undocumented), `rwRead`/`rwWrite` (Lumetri basics by display name; adds Lumetri Color through QE), `rwDisable` (switches overlay clips off while stills are taken), `rwPlayhead`; `rwApply`/`rwRemove` for grade files. `panel.js`: plans stills where each clip is the visible one, resets the target clips' Lumetri basics (kept for Undo; restored automatically on Stop/error), captures 3 stills per clip (1 in Quick) into probes, grades, writes; the check captures again: `calibrate()` fits, over all clips, how strongly real Lumetri acts per measure versus the model (`gain`, kept for the session) and `residual()` stores each clip's own leftover error (`sh.err`), which `grade()` subtracts from that clip's goal (`sh.goal` = the real-space target; `forModel`/`toModel` turn it into a model target); every clip is written and captured again, and a clip that came out further from its goal (`miss()`, 1 ≈ just visible) gets its earlier values back; clips still ≥ 1 get one more round from `secant()` (per-clip response from their two measurements), captured once more, best try kept. With *Match to selected clip* the reference is the hero's real still (`heroReal`), not the model's guess. Ranges: exposure ±2, contrast −35..40, blacks ±35, saturation 45–145; scene colour moves capped at ±0.6 (t) / ±0.2 (g); scene mood 10% by default. Tested only against a simulated Premiere (mismatched Lumetri on purpose); the first real run needs Premiere. *Use a LUT*: the panel writes any `.cube`/`.3dl`/`.look` the editor picks into the user LUT folders (Windows `%APPDATA%\Adobe\Common\LUTs\Creative|Technical`, Mac `~/Library/Application Support/Adobe/Common/LUTs/Creative|Technical`), lists and removes them; no connection to Studio Ops (the panel key and its API were removed in migration 0036). Bump `ExtensionBundleVersion` in the manifest when the panel changes; the page shows it. Scripts can't load a LUT into Lumetri, so the LUT goes on an adjustment layer. The CSP allows `blob:` for img and media (local video).

**Red Wed Grade 2.2 (Premiere only):** `premiere_panel/RedWedGrade/` is a standalone copy of the panel that Studio Ops does **not** serve (the portal's Grade panel page still serves 2.1 from `grade_panel/`). Build the zip with `python premiere_panel/build_zip.py [folder]` and send it to editors; `ops/tests/test_premiere_panel.py` checks it builds, is complete and never talks to Studio Ops. Its engine (`js/rwgrade.js`, its own copy) matches each clip's light as a curve (seven brightness levels, 2–98%) by solving Exposure, Contrast, Highlights, Shadows, Whites and Blacks together (Levenberg–Marquardt with a small pull to 0), with wider ranges (contrast −70..100, temperature/tint ±100); it reads five stills per clip, weights the middle of the frame, ignores black bars and flash/fade stills (`weights`), solves on a quarter-size probe, anchors skin colour across scenes, groups clips from the same camera file more easily (`src` from `rwClips`), and flags log-looking clips (`logLike`) and sliders at their limit (`sh.limit`). Moodboard: after the stills, two looks (`OPTIONS.natural` / `OPTIONS.cinematic`: a target curve, saturation, warmth) are solved with the model only and shown on one still per scene (plus Before, optional .cube preview); nothing is written until one is picked (Cancel restores). The check: look 1 (all clips) → `calibrate` + `residual` → regrade → look 2 (all) → up to two fine-tune looks for clips still ≥ 1 via `secant` from their two best tries → each clip keeps its best try; `why()` names what's still off. *Save a report* writes the measurements (no images) as JSON on the Desktop. No grade-file or Studio Ops code. Tested only against the simulated Premiere.

**Red Wed Grade 2.3 (Premiere only, same folder):** fixes from the first real report (Natural too strong, wide/close-up of one scene drifting apart, exposure hitting +3). `RANGES` per look (Natural exposure ±1.5, contrast −40..50, saturation 70–135, temperature ±60, tint ±50); `aim()` gives each scene one change: the film's median pulled part-way (`pull`, capped by `cap`) towards the look's curve, and each clip keeps its own difference from its scene, pulled only partly together (`PULL`); colour moves per clip via skin (only when ≥2/3 of the scene's clips show skin, 6% of the frame) or grey things, capped. `heavy()` in the engine + `best()` in the panel: among tries within ~15% of the best match, the gentlest values win. Learning Lumetri: on the first grade (no `rw.lumetri.v1` in localStorage) `learnPremiere()` writes each `LEARN` value on one wide-range clip, takes a still, resets it; `learn()` turns those into per-slider, per-channel curves (`learnCurve`) and a saturation factor (`learnSat`); `setCalibration()` makes `render()` use them (`renderCal`) instead of the built-in model, and the check's gain starts at 1. *Learn my Premiere again* clears it. Checked on the user's report: Natural now asks for about a third of 2.2's change (e.g. saturation ×1.0–1.4 instead of ×1.5–5). Still tested only against the simulated Premiere.

**Red Wed Grade 2.4 (Premiere only, same folder):** from the second real report (tint pinned at ±50 → magenta/green, saturation pinned at 70, Natural still heavy). Temperature/tint are now solved by `colourStep()` (a damped least-squares Newton step on the model's measured response) instead of the fixed-strength `wbFor` iteration, which swung from side to side and hit the limits when real Tint was ~2× stronger. Natural ranges tightened (exposure ±1, contrast −25..30, highlights −40..30, shadows −30..40, whites/blacks ±35, saturation 85–120, temperature ±30, tint ±20; Cinematic in between); scene colour casts capped harder (`castCap` 0.15 / 0.3). The check always adds an "as shot" try (`asShot()`), and `best()` picks the lowest `miss + weight × heavy()` (weight 0.15 Natural, 0.08 Cinematic, 0.03 reference), so a heavy grade wins only when clearly closer; clips kept as shot are flagged. Learning: a 250 ms wait after each write before the still; `learnOk()` rejects readings where Exposure ±1 doesn't move the mids by >0.04 or any slider changed nothing (then the built-in model is used and `learnFailed` goes in the report); localStorage key moved to `rw.lumetri.v2` so 2.3 readings are relearnt; the report includes `learnt.moves`. Log gate: after the first stills, clips with `logLike` (flat, lifted blacks, little colour: range < 0.55, q02 > 0.07, sat < 0.22) or whose Premiere colour space (`projectItem.getColorSpace().name`, from `rwClips` as `cs`) says log and look flat stop the run before the moodboard (`showGate`): *Select them* (`rwSelect`), *Set it on these clips* (`rwInputLut`: tries `setValue` on Lumetri's "Input LUT" with a LUT path from the Technical folder; undocumented, reports whether the value changed, otherwise selects the clips and says what to do), *look again* (re-analyses; Undo still goes back to the original values via `S.keepBefore`), *grade the rest without them* (their values restored, left out), *they're not log*. Simulated Premiere with Tint 2.3× stronger: tint no longer at the limit, values ~30% lighter (heavy 4.6 → 3.3), max exposure 1.

**Red Wed Grade 2.5:** the third real report (log converted by then) showed Natural's targets were the problem: pulling every clip's light curve towards the film/scene curve lifted blacks (q02 .024 → .205 on a dark scene) and flattened backlit window shots, because the tone sliders had to reshape them. Natural now uses `OPTIONS.natural.light`: each scene's quantiles are scaled by one factor `f = (mid / scene q50)^(pow × (1 − mood))`, clamped 0.8–1.3, highlights not pushed past max(as shot, 0.95); each clip gets the same ratio plus `within` (0.25) of the log brightness gap to its scene, as a uniform scale (an exposure-like move); saturation ×0.9–1.12; colour as before. Cinematic and Match keep the curve-reshaping path. Simulated Premiere (Tint 2.3×, weak exposure): 12 of 16 clips land (2.4: 0), heavy 2.1 (2.4: 3.3).

**Red Wed Grade 2.5.1–2.5.6 (tested in real Premiere Pro 2026, on a copy "OBMI Trailer - RW test.prproj", sequence FILM_1 V8, 20 clips cut from one graded mp4):** first run in real Premiere, by computer use. 2.5 Natural measured light in brightness but cooled every shot (log(b/r) −0.86 → −0.74) and lifted dark scenes. LUT test (2.5.1, `rwLutTry` in host.jsx + *Test: can the panel set a LUT?*): `setValue` on Lumetri's "Input LUT" and "Look" is refused with "Illegal Parameter type" and the picture doesn't change, so per-clip computed .cube LUTs are not possible; keep solving sliders. Fixes: Natural keeps the film's warmth/tint (`keepTone` 0 when `opt.light`), scene gain 0.88–1.15, q02 at most +0.01 / q10 +0.02 over as shot (2.5.2); learnt tone sliders pooled across channels (2.5.3) and Temperature/Tint learnt as a per-channel gain (`learnGain`, 2.5.4), `CAL_KEY` now `rw.lumetri.v4` so it relearns once; per-level per-channel curves had to guess levels missing in warm footage (no bright blue). The real cause of the cooling was the check loop: it walked Temperature up and Saturation down together (shot 1: Temperature +28.8, Tint −9.7, Saturation 84.9), and real Lumetri desaturation cools warm footage far more than modelled. So 2.5.5 weights heaviness 0.5 for Natural in `best()`, and 2.5.6 fixes Natural's `RANGES` to saturation 100 (locked; the "at the limit of saturation" flag is skipped when the range is fixed), temperature ±12, tint ±8, exposure ±0.5, contrast ±15, highlights −25..20, shadows/whites ±20, blacks ±15. Result on 10 sampled frames vs as shot: warmth within 0.03–0.07 (2.5.5: up to 0.12 cooler), mids +0.01–0.03, 13 of 20 clips within a just-visible difference; the dark corridor shot (13s) is still brought up towards the brighter shot in its scene (q50 .09 → .126). Cinematic is unchanged since 2.5.

**Audio mix:** (**Off since December 2026:** `EXTRA_TOOLS` in `ops/views/addons.py`; old links go to Name designs.) `addons_audio` + `templates/team/addons_audio.html` + `static/addons_audio.js`, all in the browser: decode at 48 kHz, dialogue chain on an `OfflineAudioContext` (high-pass, EQ, compressor), loudness = BS.1770 (exact K-weighting biquads, 400 ms blocks, −70/−10 gates), speech found from 50 ms RMS against the dialogue's own noise floor, music dip envelope (0.12 s down, 0.6 s up), master gain + look-ahead peak limiter at −1.2 dB, 24-bit WAV writer, store-only zip. The Premiere XML is FCP7 xmeml v5: each stem one stereo track (two exploded tracks), stems written at their mix level so Audio Levels sit at 0 dB, music dips as keyframes; it has no limiter, so the README in the zip says to add Hard Limiter if levels change.

## 8. Parked ideas (discussed; the owner said "don't implement" for now)

1. **Daily tasks as a PDF on WhatsApp every day.** Each person's planned and logged work for the day, as one PDF sent to the owner's WhatsApp each evening. Options were discussed (WhatsApp Cloud API needs a Meta business number and approved templates; free paths are more manual). Needs a decision on the sending route before building.
2. **Flow & efficiency analytics: "Time to Value" and "Time to Operationalisation".** How long from footage received → editing started → first cut → QC passed → sent to agency, per film, editor and agency, with bottlenecks shown. The data mostly exists already: start dates, review history, sent dates, `CutLink` rounds.
3. **Editor performance page / meter.** Films done, delivered on time vs late, QC first-time pass rate and revision rounds for each editor, possibly shown as a meter. Decide whether editors see their own page or only founders do.

## 9. Gotchas worth knowing

- `config/settings.py` raises an error without `SECRET_KEY`. With `DATABASE_URL` set, it adds `sslmode` (don't point it at SQLite).
- `seed_demo` needs an empty DB and the cache table (`createcachetable`).
- Django multi-line comments need `{% comment %}…{% endcomment %}`. A multi-line `{# #}` renders as text.
- Don't nest forms. The whole-film QC review card is itself a `<form>`, so the AutoCheck box sits in its own card above it.
- CSRF cookie is HttpOnly. JS that posts reads the token from `<meta name="ac-csrf">` (QC and admin pages) or the form's hidden input.
- The demo data has fixed users. The test helper logs in with `self.login("qc")`, etc.
