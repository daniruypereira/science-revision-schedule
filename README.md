# Science Revision Schedule

A responsive GCSE revision web app built for **AQA Combined Science: Trilogy (8464)** students and their tutors, hosted on GitHub Pages:

**Live App:** https://daniruypereira.github.io/science-revision-schedule/

## Features

- **Topic-by-Topic AQA 8464 Checklist**
  - Complete Biology (4.1–4.7), Chemistry (5.1–5.10), and Physics (6.1–6.7) syllabus — 225 sub-topics and all 21 Required Practicals.
  - Higher & Foundation Tier toggle (automatically hides `HT only` topics in Foundation mode).
  - Live June 2027 Paper 1 exam countdown (`8464/B/1` 11 May · `8464/C/1` 17 May · `8464/P/1` 25 May).
  - Instant confidence rating from **0★ (Not confident at all)** to **3★ (Very confident)**.
- **Revision Priorities & Tutor Overview**
  - Automatically calculates a ranked revision priority list from the student's 0–3 star ratings, weighted by Paper 1 exam proximity and Required Practicals.
  - Tutor At-a-Glance subject readiness bars and weakest syllabus units ranked lowest-confidence first.
  - One-click **Tutor Share Link** (`#share=...`) and **Print / PDF** summary.
- **GCSE Pomodoro Revision Timetable (17:00 – 22:00 Bedtime)**
  - Protects school mornings (`08:30 – 17:00`) and enforces **22:00 bedtime**.
  - **Mandatory Day Off**: Students must choose either **Saturday** or **Sunday** as a protected rest day.
  - Schedules **25-minute Pomodoro** slots (+ 5-minute breaks) across **every GCSE subject** the student studies, automatically attaching top-priority Science topics to Biology, Chemistry, and Physics slots.
  - Built-in interactive 25:00 / 05:00 Pomodoro focus timer.
- **Automatic Saving**
  - All ratings, GCSE subjects, and timetable edits auto-save in the browser (`localStorage`) every time the student accesses the page, with JSON backup/restore included.
