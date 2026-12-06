Red Wed Grade 2.5.6 · Premiere Pro panel (colour round one)

Install (once):
  Windows: double-click install-windows.bat
  Mac:     right-click install-mac.command → Open (macOS asks to confirm the first time)
Then restart Premiere Pro and open Window → Extensions → Red Wed Grade.
Needs Premiere Pro 2021 (15.0) or newer. Installing 2.5.6 replaces any older Red Wed Grade.

New in 2.5.6 (tested in real Premiere Pro 2026 on a copy of the OBMI trailer):
  - Natural keeps your film's colour. It no longer cools a warm film: on the trailer every shot stays
    within a hair of its own warmth, and same-room reverse shots match. Example: before, a golden
    close-up came out cooler and more magenta; now it looks as shot, a touch brighter.
  - Natural never changes Saturation (it stays 100) and uses small moves only: Temperature ±12, Tint ±8,
    Exposure ±0.5, the other light sliders about ±15–25. Before, it warmed with Temperature and then took
    the colour back out with Saturation; on warm footage that made shots cooler and magenta.
  - A shot Natural can't match cleanly is left close to as shot rather than graded heavily.
  - A dark shot keeps its blacks; a scene is brightened at most about 15%.
  - The panel learns your Premiere's Lumetri again once (about a minute, on the first grade). It now
    learns the light sliders as one curve for all colours and Temperature / Tint as white balance, so it
    no longer invents colour shifts on footage with little blue in it.
  - "Test: can the panel set a LUT?" (under Use a LUT) puts a blue test LUT on one clip by script and
    checks whether the picture changed, then puts the clip back. In Premiere 2026 the answer is no:
    scripts can't set Input LUT or Look, so set LUTs in Lumetri yourself.

New in 2.5:
  - Natural keeps each shot's own light curve. It only eases a scene that is clearly too dark or too
    bright (at most about a third brighter or a fifth darker), evens out brightness within a scene like
    an exposure change, and corrects colour casts and skin. It no longer reshapes contrast, so no more
    lifted blacks, washed-out dark scenes or flattened windows. Cinematic still reshapes the curve.

New in 2.4:
  - Log footage first: if clips look like log (S-Log, V-Log, C-Log, LogC…, or Premiere says the file is
    log), the panel stops before grading and lists them. "Select them" selects them in the timeline; pick
    your camera's input LUT and "Set it on these clips" (if Premiere lets the panel; otherwise set
    Lumetri → Basic Correction → Input LUT yourself), then "I've converted them: look again". Or grade
    the rest without them, or say they aren't log.
  - Fixed: colours swinging to magenta / green with Tint at +50 or −50 (Premiere's Tint is stronger than
    the panel assumed). The panel now measures how far Temperature and Tint move the colour.
  - Natural is lighter still: exposure ±1, contrast −25..30, saturation 85–120, temperature ±30, tint ±20.
  - "As shot" is always one of the tries: if grading a clip doesn't clearly bring it closer, it is left
    as shot (marked "left as shot" in the list). Heavy values only win when they are clearly better.
  - The learning step checks what it learnt; if it doesn't make sense (e.g. a still didn't update), it
    uses the built-in model instead of a wrong reading. It learns again once after updating to 2.4.

New in 2.3:
  - The first grade learns how YOUR Premiere's Lumetri behaves (about a minute, once): it moves each
    slider on one clip, looks at the result and puts the clip back. Grades are worked out from what it
    learned, so values come out much smaller. "Learn my Premiere again" redoes it (after a Premiere update).
  - Natural is a light touch now: each scene gets one gentle change towards a clean, healthy look
    (it keeps most of how it was shot); Cinematic goes further.
  - Shots in the same scene (wide and close-up) are matched on skin or grey things and on the scene
    as a whole, not forced to the same frame average, so close-ups don't swing warm or cool.
  - Among tries that look the same, the one with gentler values wins.

Grading:
  1. Open the teaser / trailer / highlight sequence (click its timeline).
     Log footage (S-Log, V-Log, C-Log…)? Set its Input LUT first (Lumetri → Basic Correction).
  2. Press "Show me the looks". The panel takes five stills of every clip and shows a moodboard:
     one still per scene as shot, as "A · Natural" and as "B · Cinematic". Nothing is changed
     yet. "Keep scene mood" and "Preview a look LUT on top" change the previews.
  3. Press "Use Natural" or "Use Cinematic". Every clip gets Lumetri Color values (Temperature,
     Tint, Exposure, Contrast, Highlights, Shadows, Whites, Blacks, Saturation) that match it to
     the look: same light curve (deep shadows to brightest highlights), colour, skin and
     saturation. With "Check in Premiere and correct" on, the panel then looks at every clip as
     Premiere shows it, corrects each one, checks again and fine-tunes the ones still off; each
     clip keeps its best try. Cancel on the moodboard puts the clips back.
  4. Clips it couldn't get right are listed (and marked ! on the thumbnails) with the reason:
     still too flat / too blue …, a slider at its limit, or footage that looks like log.
  5. Prefer one clip's look? Select it (grade it by hand first if you like) and press
     "Match to selected clip": every other clip is matched to it (no moodboard).
  6. Keep scene mood / Strength / Warmth / Brightness / Contrast / Saturation change every clip at
     once. Undo puts back what was there before. "Save a report" puts a small file of the panel's
     measurements (no pictures) on your Desktop: send it when a grade looks wrong.

While it works, titles, graphics and adjustment layers are switched off for a moment and come back
on by themselves. Clips' existing Lumetri basics are replaced (Undo restores them); curves, the
Creative look and masks stay.

Use a LUT: "Load LUT…" takes any .cube / .3dl / .look from your computer and puts it in Lumetri's
own list (your user LUT folder), for every project. "As a look": Lumetri → Creative → Look, on an
Adjustment Layer over the graded clips. "As an input LUT": Lumetri → Basic Correction → Input LUT,
for log footage, set on those clips before grading. Restart Premiere once to see new LUTs.

The installers only copy this folder into Adobe's extensions folder and allow Premiere to load
private (unsigned) panels for this user.
