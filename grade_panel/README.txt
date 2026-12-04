Red Wed Grade · Premiere Pro panel

Install (once):
  Windows: double-click install-windows.bat
  Mac:     right-click install-mac.command → Open
Then restart Premiere Pro and open Window → Extensions → Red Wed Grade.
Needs Premiere Pro 2021 (15.0) or newer.

Round one, inside Premiere:
  1. Open the teaser / trailer / highlight sequence (click its timeline).
  2. Press "Grade sequence". The panel takes stills of every clip, finds the scenes and matches
     every clip to one look: Lumetri Color values (Temperature, Tint, Exposure, Contrast,
     Highlights, Shadows, Whites, Blacks, Saturation) on each clip. Change anything: that's round two.
     "Check in Premiere and correct" takes the stills again and fixes any clip that didn't land.
  3. Prefer one clip's look? Select it (grade it by hand first if you like) and press
     "Match to selected clip".
  4. Keep scene mood / Strength / Warmth … change every clip at once. Undo puts back what was there.

While it works, titles, graphics and adjustment layers are switched off for a moment and come back
on by themselves. Clips' existing Lumetri basics are replaced (Undo restores them).

Agency looks (LUTs): Studio Ops → Addons → Colour first round → Premiere panel → Make a panel key.
Paste it in the panel's "Agency looks" section, press "Add to Lumetri", restart Premiere, then put an
Adjustment Layer over the sequence → Lumetri Color → Creative → Look → choose it.

The installers only copy this folder into Adobe's extensions folder and allow Premiere to load
private (unsigned) panels for this user.
