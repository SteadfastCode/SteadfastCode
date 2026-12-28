# Go-live: fill-in-only documents and question types (2026-12-28)

Branch `claude/project-thread-tga3b6-forms`. Shared documents can be shared to fill in (the
client's people tick and answer, but can't change the words) or so they can edit too, and
questions come in four kinds: `??` short, `???` long, `[A, B]` tick all that apply, `(Yes, No)`
pick one. One new column, `project_docs.client_edits`.

## 1. Before the merge: the migration (box only, the Cloudflare token is on the box)

```bash
set -a; . ~/.config/steadfast-ai/cloudflare.env; set +a
~/repos/steadfast-analytics/node_modules/.bin/wrangler d1 execute steadfast-intake --remote --file migrations/0036_doc_fill_in.sql
~/repos/steadfast-analytics/node_modules/.bin/wrangler d1 execute steadfast-intake --remote --command "SELECT COUNT(*) AS n, SUM(client_edits) AS editable FROM project_docs"
```

Check: the second command answers, and `n` equals `editable` (every existing document keeps
the old, editable way). The code also copes if the merge lands first: documents read as editable
and choosing "Share to fill in" says the migration is missing, so nothing shares open by mistake.

## 2. The merge

Merge the branch into `main` with `--no-ff`. Pushing `main` deploys.

## 3. After the deploy

- `curl -s https://steadfastcode.tech/intake/markdown.js | grep -c MANY_CHOICES` prints a number
  above 0.
- In `/admin`, open a project's Shared documents card: an unshared document shows "Share to fill
  in" and "Share, they can edit". A shared one shows its mode on the badge and a button to switch.
- Open the client's page for that project with a fill-in-only document: no Edit button, no
  pencils, the boxes still tick and the questions still save.

## Rollback

Revert the merge commit on `main`. The column can stay; old code never reads it.

## Last

Delete this file on `main`.
