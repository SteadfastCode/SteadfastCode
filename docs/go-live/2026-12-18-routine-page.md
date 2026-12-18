# Go-live: /admin/routine (2026-12-18)

Branch `claude/project-thread-nnakoo`. The page reads the routine from the Kol Emet server, so it
goes live after the kol-emet and steadfast-ai branches of the same name, and after the
`ROUTINE_VIEW_TOKEN` secret is on this Pages project.

The whole checklist, covering all three repos, is in steadfast-ai:
`git show origin/claude/project-thread-nnakoo:docs/go-live/2026-12-18-routine-page.md` there.

Before this merge: kol-emet is merged and deployed, and `ROUTINE_VIEW_TOKEN` is set as a secret on
the Pages project `steadfastcode` (Production). After it: `/admin/routine` shows usage and the repos.
Roll back by reverting the merge. Last, delete this file on `main`.
