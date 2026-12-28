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

The app remains local-first and offline-capable. For authenticated users, `supabase/migrations/007_v14.sql` adds an RLS-protected `airzo_v2_state` table for timestamped sync of the v2 document and focus log. The v2 document uses last-write-wins; focus entries are merged by timestamp. Apply that migration before using remote sync; this change does not apply it automatically.

The TypeScript core lives in `src/engine.ts` and compiles to the existing browser `engine.js` with `npm run build`. The Python AI worker in `python/` supports validated marking responses and an authenticated HTTP entrypoint that defaults to loopback. Set `AIRZO_PYTHON_WORKER_URL` and `AIRZO_WORKER_TOKEN` in the Supabase function environment to proxy marking to that worker; without them, the existing direct AI path is used. Neither the worker nor the migration is deployed by this change.

## Checks
- `npm install`
- `npm run check`
- `npm run test:python`
