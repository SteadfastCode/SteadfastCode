# Go-live: contract indemnity and indirect-loss lines, and the complaints log (2026-12-10)

Branch `claude/project-thread-wy142e`. Two standard contract lines (`s-yours-5`, the client
covers a claim over what they gave for the site; `s-nop-5`, neither side owes indirect losses), the
complaints log at /admin/complaints, and the complaint process and IP checklist under `docs/`.
Daniel asked for both on 2026-12-10, from his tech E&O insurance application.

**Before relying on the new contract wording, have a lawyer review it once** (the two new lines and
the cap in `s-nop-4`). The lines can be reworded in the library on /admin without a deploy.

## Before the merge (box: needs the Cloudflare token)

1. Migration 0029 (contract lines), then 0030 (complaints). The merge deploys code that reads both.

   ```bash
   set -a; . ~/.config/steadfast-ai/cloudflare.env; set +a
   ~/repos/steadfast-analytics/node_modules/.bin/wrangler d1 execute steadfast-intake --remote --file migrations/0029_contract_indemnity_indirect.sql
   ~/repos/steadfast-analytics/node_modules/.bin/wrangler d1 execute steadfast-intake --remote --file migrations/0030_complaints.sql
   ```

   Check: `~/repos/steadfast-analytics/node_modules/.bin/wrangler d1 execute steadfast-intake --remote --command "SELECT id, position FROM contract_lines WHERE id IN ('s-yours-5','s-nop-5','s-fine-3')"`
   gives 16, 24 and 27; `... --command "SELECT COUNT(*) FROM complaints"` gives 0.

   0029 inserts two rows and renumbers the standard lines' positions (a value change, nothing
   dropped). Daniel asked for the wording himself on 2026-12-10.

## The merge

Merge `origin/claude/project-thread-wy142e` into `main` with `--no-ff`; `yarn gate` passes first.

## After the deploy

- /admin/complaints loads, shows "No complaints logged.", and a test complaint can be logged,
  acknowledged and resolved. Delete the test row afterwards:
  `... --command "DELETE FROM complaints WHERE who = 'Test'"`.
- The Complaints tab shows in the admin app's tab bar (the web pages update it; no APK build needed).
- An unsigned project's contract on /admin shows the two new lines; a signed one is unchanged.

## Roll back

Revert the merge commit. The new table and rows can stay; nothing else reads them. To take the
lines out of new contracts without a deploy, switch them off per project, or reword them in the
library.

## Last

Delete this file on `main`.
