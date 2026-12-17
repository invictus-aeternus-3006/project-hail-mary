# PROJECT HAIL MARY — Baseline Feature Documentation

This document records the exact functionality present in `backup/original-hail-mary.html` prior to modularization and offline-first PWA migration.

## 1. Cinematic Intro (`#intro`)
- Sequence on initial load (skipped within the same tab session via `sessionStorage['bh-intro-seen']`):
  1. Single white `.seed-star` launches from center to top-right (`1.25s`).
  2. `seedStarStreams()` spawns 46 streaking stars in white/gold/orange.
  3. At `3.5s`, `#blackhole` and `.deep-stars` fade in (`reveal-hole`).
  4. At `5.9s`, `.intro-copy` fades in and `typeMissionTitle()` types `PROJECT\nHAIL MARY`.
  5. Live D-Day countdown (`updateDDay()`) to `2026-12-22T09:30:00+05:30`.
  6. Motto in `Special Elite` + subline + liquid-glass `LAUNCH MISSION` button (`#enterBtn`) with internal animated currents.
  7. Clicking `#enterBtn` runs a `1550ms` 4-panel `#irisClose` transition before entering `#app` (or `#onboardOverlay` if no profile exists).

## 2. Pilot Identification (`#onboardOverlay`)
- Prompts for Callsign (validated by `validCallsign`: 3–16 chars, starts with a letter, rejects placeholders and repeated chars) and B.Tech branch.
- Saves `state.profile` and navigates to `calendar`.

## 3. Mission Control (`#page-overview`)
- Displays 4 KPI cards: Mission Completion %, Missions Cleared / Total, Exams Locked In, and Active Streak (distinct dates with >= 1 completed task).
- Displays countdown to the next upcoming exam (`>= today`).
- Displays Today's Mission Brief with inline completion checkboxes, Upcoming Deployments list (top 5), and Mission Signal readiness bar.

## 4. Mission Log (`#page-missions`)
- Search by title/subject, filter by `all` / `pending` / `done`.
- Add Objective modal (`#taskModal`): title, subject, due date, stage (`Exploration`, `Systems Testing`, `Final Countdown`, `Deployment`, `Custom`), estimated minutes.
- Date-grouped task list with completion toggle and delete.

## 5. Deployment Calendar (`#page-calendar`)
- 10 hardcoded date tiles (`2026-12-22` to `2026-12-31`).
- Select a date tile to add/update/delete an exam (`date`, `name`, `course`, `time`).
- Displays `CONTINUE TO PROTOCOL` button once at least one exam is saved.

## 6. Protocol (`#page-protocol`)
- Two liquid-glass cards with pointer-tracking tilt: `Default Protocol` (auto-generates tasks from `prepStart` to day before first exam) and `Free Navigation` (opens custom task modal).
- Mission parameters: `prepStart` date, `dailyHours` (1–16), and `RECALCULATE ROUTE` button.

## 7. AI Navigator (`#page-ai`)
- Local rule-based keyword responder (`answer(q)`) with quick-prompt buttons (`TODAY'S FOCUS`, `READINESS CHECK`, `RECOVERY PLAN`).
- Optional browser `SpeechRecognition` (`en-IN`) voice command parser.

## 8. Systems (`#page-systems`)
- Edit profile (`profileName`, `profileBranch`).
- Export JSON backup (`hail-mary-mission-backup.json`), Import JSON backup, Reset all local data.
- Simulated integration toggles (`calendar`, `ai`, `reminders`).
