# Go-live: shared documents on a project (2026-12-23)

Branch `claude/project-thread-g06ceg`. A project gets a "Shared documents" card on `/admin`, and the
same documents on the client's Documents tab: Markdown pages both sides can read, edit and tick off.

**The merge is safe before the migration.** Until the tables exist the project pages open as before,
with no documents, and starting one says the migration hasn't been run. Run it first anyway.

## 1. The migration (box)

```bash
set -a; . ~/.config/steadfast-ai/cloudflare.env; set +a
W=~/repos/steadfast-analytics/node_modules/.bin/wrangler
cd ~/repos/SteadfastCode && git fetch origin claude/project-thread-g06ceg
git show origin/claude/project-thread-g06ceg:migrations/0034_project_docs.sql > /tmp/0034_project_docs.sql
$W d1 execute steadfast-intake --remote --file /tmp/0034_project_docs.sql
```

Check: `$W d1 execute steadfast-intake --remote --command "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'project_doc%'"`
returns `project_docs` and `project_doc_versions`.

## 2. The merge

Merge the PR; `main` deploys on its own.

## 3. After the deploy

`curl -s -o /dev/null -w '%{http_code}' https://steadfastcode.tech/intake/markdown.js` answers 200.
Then Daniel, signed in: a project on `/admin` shows the Shared documents card. The first document
goes in with "Start from a .md file", and stays a draft until he presses "Share with them".

## Roll back

Revert the merge commit on `main`. The tables can stay; nothing else reads them.

## Last

Delete this file on `main`.
