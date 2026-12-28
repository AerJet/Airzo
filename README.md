# Airzo
Airzo is a fast, lightweight AI study companion that converts class notes, documents, and videos into smart flashcards and active-recall quizzes. It an website that actually works, Open Source. Made by an Student , for a student. So why wait? **[Get it here!](https://airzo.vercel.app/)**

## v1.3 highlights
- **Workspaces**: Student / Personal / Company spaces with a navbar switcher and tailored starter packs.
- **Tracker tab**: Exams & Assignments (Goals & Projects for Personal, Deadlines & Onboarding for Company) with multi-deck/note pinning, auto-paced daily targets, checklist sub-tasks, and a 48-hour cram mode.
- **Calendar tab**: Month view for classes, deadlines, and drag-and-drop study blocks, `.ics` export with VALARM reminders, and 15-minute heads-up notifications (with snooze).
- **Infinite notes**: `[[Page Links]]` nested sub-pages with breadcrumbs, zen canvas (`⌘\`), and two-way line ↔ card sync.
- **Study upgrades**: Cram mode (`#/review/<deck>/cram`) that never changes due dates, timed-quiz combo multipliers with audio feedback, expanded `⌘K` palette, and offline PWA support (manifest + service worker).
- **Sync**: debounced Supabase sync with `updated_at` merging and soft deletes for workspaces, tracker items, and calendar events. Apply `supabase/migrations/006_v13.sql` to enable the new tables.
