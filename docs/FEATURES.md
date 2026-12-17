# Project Hail Mary: what it does now

(`CURRENT_FEATURES.md` is the record of the original single-file app, kept for reference.)

## The companion
- After the intro, a star splits into gold dust that flies out and returns to form him:
  a figure made of tens of thousands of stars, opaque, with expressive eyes.
- He sleeps until the cursor comes near, follows it across every screen, looks at the
  button you hover, and reacts to each screen's animation. Clicking him replays his entrance.
- His words appear above him in quotes. He speaks aloud unless the voice is off.
- He understands typed or spoken commands (say *help*), all on the device:
  - **Plans:** reserve days, add or finish agenda items, record examinations, paste a whole study plan.
  - **Files:** open study files.
  - **Sound:** music, ambience.
  - **Focus timer.**
  - **Screens:** move between them.
  - **Undo.**
  - **The new commands:** calendar export, docking and carry over.

## Daily ritual
- His welcome follows the time of day. Morning: the plan and where to begin. Afternoon: a
  check-in with focus time. Evening: a review, what is left, and tomorrow. Late at night: a nudge to rest.
- *Carry over* moves unfinished items to tomorrow (evening) or brings overdue ones into today
  (earlier). *Undo* reverses it.

## Screens
- **Today:** the agenda, a focus session timer, and what is pinned to the day.
- **Plan:** a calendar board from today to the end of the season, examinations,
  preparation settings, an automatically composed study plan, and *Add to my calendar*.
- **Files:** a linked study folder (read in place, never copied), search, a reader with its
  own reading timer, and files pinned to agenda items and days.
- **Music:** Spotify now playing (read-only; it never pretends to control what it can't),
  local audio files, and the Ambience panel.
- **Progress:** completion, sessions and streaks.
- **Settings:** profile, backup and restore, *Your phone* (docking), and the companion's dials.

## The record player
Top right of his screen. When a Spotify song is playing it shows that song and its album art.
Otherwise it plays brown, pink or white noise or rain, generated on the device and looping seamlessly.

## Without a server
- **Calendar file (.ics):** examinations remind a day and two hours before; agenda items remind at 8 am.
- **Docking:** a QR code (data inside the link's `#` part) or a `.hailmary` file. It merges,
  never overwrites: newer edits win and nothing is lost. Study files stay on each device.
- **Hosting:** free on GitHub Pages; see `PUBLISHING.md`. Installable, and works offline.
