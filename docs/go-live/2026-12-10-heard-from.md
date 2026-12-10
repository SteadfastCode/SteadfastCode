# Go-live: "How did you hear about me?" on the contact form (2026-12-10)

Branch `claude/project-thread-hkf2de`. The contact form at `/contact` gets an optional question,
"How did you hear about me?", with a dropdown (search, an AI assistant, a friend or client, a site
Daniel built, social media, a local group or event, something else) and a "Who or where?" box.
The answer goes in the email Daniel gets, in the mail-app fallback, and on the lead as
`leads.heard_from`, which /admin/leads shows on the lead as "Heard about me" (and searches, and the
CSV export carries). `/api/leads/inbound` takes an optional `heardFrom` too.

**The merge is safe before the migration.** Until `heard_from` exists, the form and the inbound
endpoint save the lead without it (they retry the insert without the column), and the email still
carries the answer. So the order only decides when answers start being stored on the board.

## 1. The migration (box)

```bash
set -a; . ~/.config/steadfast-ai/cloudflare.env; set +a
W=~/repos/steadfast-analytics/node_modules/.bin/wrangler
cd ~/repos/SteadfastCode && git checkout main && git pull
$W d1 execute steadfast-intake --remote --file migrations/0033_heard_from.sql
```

Check: `$W d1 execute steadfast-intake --remote --command "SELECT name FROM pragma_table_info('leads') WHERE name = 'heard_from'"`
returns one row.

## 2. The merge

PR merged on GitHub; `main` deploys on its own.

## 3. After the deploy

https://steadfastcode.tech/contact shows the question under the phone/business row. Send one test
with Daniel's own address and "Something else" + "test": the email says
`Heard about me: Something else: test`, and the lead on /admin/leads shows the same line under
"They wrote". Then set the test lead to Lost.

## Roll back

Revert the merge commit on `main`. The column can stay; nothing else reads it.

## Last

Delete this file on `main`.
