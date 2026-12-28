# Airzo
Airzo is a fast, lightweight AI study companion that converts class notes, documents, and videos into smart flashcards and active-recall quizzes. It an website that actually works, Open Source. Made by an Student , for a student. So why wait? **[Get it here!](https://airzo.vercel.app/)**

## v1.3 highlights
- **Workspaces**: Student / Personal / Company spaces with a navbar switcher and tailored starter packs.
- **Tracker tab**: Exams & Assignments (Goals & Projects for Personal, Deadlines & Onboarding for Company) with multi-deck/note pinning, auto-paced daily targets, checklist sub-tasks, and a 48-hour cram mode.
- **Calendar tab**: Month view for classes, deadlines, and drag-and-drop study blocks, `.ics` export with VALARM reminders, and 15-minute heads-up notifications (with snooze).
- **Infinite notes**: `[[Page Links]]` nested sub-pages with breadcrumbs, zen canvas (`⌘\`), and two-way line ↔ card sync.
- **Study upgrades**: Cram mode (`#/review/<deck>/cram`) that never changes due dates, timed-quiz combo multipliers with audio feedback, expanded `⌘K` palette, and offline PWA support (manifest + service worker).
- **Sync**: debounced Supabase sync with `updated_at` merging and soft deletes for workspaces, tracker items, and calendar events. Apply `supabase/migrations/006_v13.sql` to enable the new tables.

## v1.4 study home and paper studio
- **Study Home**: pinned decks, notes, and web sources, continue-study shortcuts, due-card recommendations, energy-based focus sessions, voice start, and offline pack saving.
- **Rewards**: student profiles, avatar and theme cosmetics, subject mastery, rest-day tracking, and rotating weekly/monthly challenges with claimable XP.
- **Paper Studio**: text-based PDF annotation, timed past-paper practice, saved attempt history, and revision-card creation.
- **AI marking**: the Supabase function includes a `mark` action for suggested marks and feedback. The browser requires explicit human review before saving; scanned documents still need OCR.
- **Browser companion**: load `extension/` as an unpacked Manifest V3 extension for web clipping and focus-time site blocking. See `extension/README.md` for setup.

New bookmarks, paper attempts, annotations, profiles, and challenge claims are local-first. They are not included in the existing Supabase table sync. The AI marking function must be deployed separately before authenticated marking is available.

## Checks
- `node --test tests/v2.test.mjs`
- `node --check app.js`, `node --check v2.js`, and `node --check engine.js`
