# FEATURES.md — SteadfastCode workqueue

This file is the ONLY source of automated work for this repo. The Steadfast routine (the
orchestrator in the steadfast-ai repo, `orchestrator/repos/SteadfastCode.json`) picks items from the
top of `## Workqueue Items`, does them in its own worktree, merges them, and moves them to
`## Completed Items` with the merge sha. Priority is file position: move a block to reprioritize.
Ids (`SCS-nnn`) are permanent identity and are never renumbered; the ledger joins on them.

Tags: `[needs-human]` marks an item only Daniel's own sessions may do (anything under `.github/**`
or `ops/routine/**`, anything that changes prices or the agreement's terms, anything needing the
Cloudflare dashboard). `[proposed]` is an item filed from chat or by an audit that waits for Daniel
to promote it. `[priority]` is claimed first; a cloud session files a merge item this way through
the bridge (steadfast-ai `CLAUDE.md`, "Cloud branches and go-live").

There is no backlog-audit item here on purpose (2026-11-03): the routine does only what is filed.

## Workqueue Items


## Proposed

## Blocked Items

## Completed Items

- [x] **(SCS-011) OAuth sign-in for the leads MCP server, so claude.ai can add it as a custom connector** [priority] (routine 2026-12-27, 71009bd)
  Daniel asked for this on 2026-12-27 in the mr-dandyman chat. Follow-up to SCS-010: /api/mcp only
  accepts fixed bearer tokens, and claude.ai's custom connector dialog signs in with OAuth, so
  Claude chat and the phone apps can't use it. docs/mcp.md already names this as the later item and
  points at Plumb's /authorize and /oauth/token as the pattern to copy.
  What's wanted: Daniel adds https://steadfastcode.tech/api/mcp in claude.ai, signs in, approves
  once, and Claude can use the leads tools.
  Suggested scope (Claude's, Daniel has not reviewed the details): - OAuth authorization code flow
  with PKCE, the discovery metadata claude.ai looks for, and whatever client registration it needs -
  only Daniel can approve: reuse the admin app's existing sign-in for the approval page rather than
  a new password, and keep /api/mcp and the token endpoint reachable by Claude's servers - the
  approval page lets him pick read only, or read and write, using SCS-010's existing grants - access
  tokens expire and refresh; store tokens hashed; he can revoke a connection - fail closed when any
  needed config is missing; the existing bearer tokens keep working for Claude Code - no new lead
  tools, no delete, nothing that sends mail
  Tests: a wrong or reused code, a wrong redirect address, an expired token, a revoked connection,
  and a read-only grant never seeing the write tools.
  Update docs/mcp.md with a short go-live list for Daniel: any migration, Cloudflare setting or
  secret he must set (names only), then the steps to add the connector in claude.ai.
- [x] **(SCS-010) MCP server for the Steadfast Code admin tools, starting with leads** [priority] (routine 2026-12-26, 5f140dd)
  Daniel asked for this on 2026-12-26 in the steadfast-code-marketing chat: Claude can't reach the
  leads table behind admin/leads.astro, so add an MCP server for the Steadfast Code tools.
  Suggested first part, leads only: - list/search leads (filter by status, trade, town, last
  contact), read one lead, and list leads due a follow-up - add a lead (with a duplicate check on
  business name, website and phone), update status, log a contact or note with its date, set the
  next follow-up date - no delete tool and no tool that sends mail or messages in this part
  Auth: fail closed when the token or auth config is missing, and separate read from write grants
  per tool. Look at how plumb and kol-emet do their MCP auth and reuse the pattern. Tests: auth
  gate, tool list, and the duplicate check.
  Later parts, each its own item: inbox, projects/documents, care, usage. Leave client documents,
  contracts and complaints out until Daniel says otherwise.
  Suggested tool names and scope are Claude's; Daniel has not reviewed them. Connecting it to
  claude.ai as a custom connector is Daniel's step.
- [x] **(SCS-009) Merge cloud branch claude/project-thread-g06ceg: shared documents on a project (PR 16)** [priority] (routine 2026-12-22, 59c666d)
  Merge origin/claude/project-thread-g06ceg into the worktree with --no-ff (PR
  https://github.com/SteadfastCode/SteadfastCode/pull/16). Approved by Daniel 2026-12-23. Follow the
  branch's checklist docs/go-live/2026-12-23-shared-documents.md. BEFORE the merge: run
  migrations/0034_project_docs.sql on steadfast-intake (--remote). It is additive, two new tables.
  Check: SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'project_doc%' returns
  project_docs and project_doc_versions. Then the usual verify (yarn gate), PR and merge. AFTER the
  deploy: https://steadfastcode.tech/intake/markdown.js answers 200. Then delete the checklist file
  on main.
- [x] **(SCS-006) Merge cloud branch claude/project-thread-cisivz: admin app five-tab bar, Settings menu, notifications bell (PR 12)** [priority] (box session 2026-12-10, e81e300)
  Merge origin/claude/project-thread-cisivz into the worktree with --no-ff (PR
  https://github.com/SteadfastCode/SteadfastCode/pull/12). Follow the branch's checklist
  docs/go-live/2026-12-10-admin-nav-bell.md: BEFORE the merge, run
  migrations/0031_notification_bell.sql on steadfast-intake (--remote) and check SELECT COUNT(*)
  FROM notifications WHERE read_at IS NULL answers 0 and PRAGMA table_info(complaints) lists
  reminded. Then yarn gate, PR and merge as usual, then check GET /api/admin/notifications answers
  200. Delete the checklist on main last.
- [x] **(SCS-008) Email Routing for in.steadfastcode.tech: complaints@in to the steadfast-complaints-mail Worker (after SCS-007)** [priority] (box session 2026-12-10, b720277)
  Daniel asked for complaints@steadfastcode.tech to file into the complaints log, and on 2026-12-10
  added Zone Settings: Edit and Email Routing Rules: Edit to the box's Cloudflare token for this
  step. Do this only after SCS-007 is merged and the Worker steadfast-complaints-mail is deployed
  with COMPLAINTS_INBOUND_SECRET (checklist steps 3 and 4; do them here if SCS-007 left them).
  Follow step 5 of docs/go-live/2026-12-10-complaints-inbound.md exactly: snapshot DNS, preview,
  POST /zones/{zone}/email/routing/dns with {"name":"in.steadfastcode.tech"} (the subdomain only;
  never onboard or enable the apex, whose MX records are Proton's), POST the one literal rule
  complaints@in.steadfastcode.tech to the worker, snapshot again and diff. Check: only additions
  under in.steadfastcode.tech (and possibly cf2024-1._domainkey); the apex MX records still point at
  Proton; if a new apex SPF record appeared, delete it. If any call fails on permissions, stop and
  report the error rather than retrying another way.
  After: report the diff. Daniel will set up the Proton address and forward and send a test himself.
  Leave the checklist on main until he confirms.
- [x] **(SCS-007) Merge cloud branch claude/project-thread-wy142e: complaints form at /complaints and complaints@ mail into the log** [priority] (box session 2026-12-10, b720277)
  Daniel asked for this on 2026-12-10 ("Can we make it automatic?") and said to do what's needed.
  PR: https://github.com/SteadfastCode/SteadfastCode/pull/13
  Follow docs/go-live/2026-12-10-complaints-inbound.md on the branch: 1. Before the merge, migration
  0032_complaints_inbound.sql on steadfast-intake (additive: three new columns). Check:
  pragma_table_info('complaints') lists email, phone, source. 2. git merge --no-ff
  origin/claude/project-thread-wy142e, then yarn gate (not run in the cloud: yarn's host was blocked
  there). PR and merge. 3. After the deploy: /complaints shows the form and the footer links it. Do
  not send a test complaint from the form; Daniel will. 4. Steps 3 and 4 of the checklist (the
  COMPLAINTS_INBOUND_SECRET Pages secret, then wrangler deploy of workers/complaints-mail with the
  same secret) if the token allows; otherwise note them as left for a box session. 5. Steps 5 and 6
  (Cloudflare Email Routing on the in subdomain, the Proton address and forward) are Daniel's; leave
  the checklist on main until he has done them.
- [x] **(SCS-005) Merge cloud branch claude/project-thread-wy142e: contract indemnity and indirect-loss lines, complaints log** [priority] (routine 2026-12-09, 980c58c)
  Daniel asked for this on 2026-12-10 (tech E&O insurance application) and said to do what's needed
  to ship it. PR: https://github.com/SteadfastCode/SteadfastCode/pull/10
  Steps: 1. Before the merge, run migrations 0029 then 0030 on steadfast-intake (both additive: 0029
  inserts two contract_lines rows and renumbers standard-line positions, a value change; 0030
  creates the complaints table): set -a; . ~/.config/steadfast-ai/cloudflare.env; set +a
  ~/repos/steadfast-analytics/node_modules/.bin/wrangler d1 execute steadfast-intake --remote --file
  migrations/0029_contract_indemnity_indirect.sql
  ~/repos/steadfast-analytics/node_modules/.bin/wrangler d1 execute steadfast-intake --remote --file
  migrations/0030_complaints.sql Check: SELECT id, position FROM contract_lines WHERE id IN
  ('s-yours-5','s-nop-5','s-fine-3') gives 16, 24, 27; SELECT COUNT(*) FROM complaints gives 0. 2.
  git merge --no-ff origin/claude/project-thread-wy142e into the worktree, then yarn gate (not run
  in the cloud: yarn's host was blocked there; Cloudflare's preview build passed). 3. PR and merge
  as usual. The agreement.ts change is Daniel's own ask. 4. After deploy: /admin/complaints loads
  and shows 'No complaints logged.'; an unsigned project's contract shows the two new lines. 5.
  Follow docs/go-live/2026-12-10-contract-complaints.md, and delete it on main once the checks pass.
- [x] **(SCS-004) Readable scripts: contact.astro, Base.astro, SpeedProof.astro** (routine 2026-11-20, 73b8e47)
  Rewrite the dense inline scripts in src/pages/contact.astro (the form ladder's client side; keep
  the mail-app fallback), src/layouts/Base.astro (the theme pin and the html.js line must stay
  is:inline in <head> but written readably; the 530- and 661-char one-liners) and check
  src/components/SpeedProof.astro, which is already mostly readable.
  Rule (Daniel 2026-11-18, now in CLAUDE.md "Rules that override taste"): code is written to be
  read: plain names, one statement per line, comments that say why, never hand-minified; the build
  minifies. Prefer Astro processed <script> (bundled + minified; TypeScript is fine) over is:inline.
  Keep is:inline only where a script must run in place (before paint, html.js for the reveal rule)
  or uses define:vars, and write it just as readably. Behavior must not change: same IDs, same
  events, same text, same fetch calls. Watch test/perf.test.js: the 6 KB inline-script cap and the
  200 KB page budget (Astro may inline a small processed script; check the built page). Verify: yarn
  gate, then drive each rewritten page in Playwright (desktop and phone width, both themes) through
  every control the script touches, with no page errors. Prior art: the client template
  ContactForm.astro and Base.astro rewrites (steadfast-ai 791bd6d).
- [x] **(SCS-003) Readable scripts: admin/inbox.astro, admin.astro, client.astro** (routine 2026-11-19, 2b5df87)
  Rewrite the dense inline scripts in src/pages/admin/inbox.astro (about 7.6 KB),
  src/pages/admin.astro (the inline one, about 4.7 KB) and src/pages/client.astro (about 3 KB) into
  readable, commented code. admin.astro and client.astro share the intake form; keep anything they
  share in one place.
  Rule (Daniel 2026-11-18, now in CLAUDE.md "Rules that override taste"): code is written to be
  read: plain names, one statement per line, comments that say why, never hand-minified; the build
  minifies. Prefer Astro processed <script> (bundled + minified; TypeScript is fine) over is:inline.
  Keep is:inline only where a script must run in place (before paint, html.js for the reveal rule)
  or uses define:vars, and write it just as readably. Behavior must not change: same IDs, same
  events, same text, same fetch calls. Watch test/perf.test.js: the 6 KB inline-script cap and the
  200 KB page budget (Astro may inline a small processed script; check the built page). Verify: yarn
  gate, then drive each rewritten page in Playwright (desktop and phone width, both themes) through
  every control the script touches, with no page errors. Prior art: the client template
  ContactForm.astro and Base.astro rewrites (steadfast-ai 791bd6d).
- [x] **(SCS-002) Readable scripts: admin/care.astro and admin/usage.astro** (routine 2026-11-19, daca659)
  Rewrite the dense inline scripts in src/pages/admin/care.astro (about 9.6 KB, 27 long lines) and
  src/pages/admin/usage.astro (about 8.9 KB, 19 long lines) into readable, commented code.
  Rule (Daniel 2026-11-18, now in CLAUDE.md "Rules that override taste"): code is written to be
  read: plain names, one statement per line, comments that say why, never hand-minified; the build
  minifies. Prefer Astro processed <script> (bundled + minified; TypeScript is fine) over is:inline.
  Keep is:inline only where a script must run in place (before paint, html.js for the reveal rule)
  or uses define:vars, and write it just as readably. Behavior must not change: same IDs, same
  events, same text, same fetch calls. Watch test/perf.test.js: the 6 KB inline-script cap and the
  200 KB page budget (Astro may inline a small processed script; check the built page). Verify: yarn
  gate, then drive each rewritten page in Playwright (desktop and phone width, both themes) through
  every control the script touches, with no page errors. Prior art: the client template
  ContactForm.astro and Base.astro rewrites (steadfast-ai 791bd6d).
- [x] **(SCS-001) Readable scripts: admin/leads.astro** (routine 2026-11-19, 7194eba)
  Rewrite the dense inline script in src/pages/admin/leads.astro (about 21 KB, 44 lines over 140
  chars) into readable, commented code. It's the biggest one, so it gets its own item; split it into
  named functions by job (loading, rendering rows, editing, filters).
  Rule (Daniel 2026-11-18, now in CLAUDE.md "Rules that override taste"): code is written to be
  read: plain names, one statement per line, comments that say why, never hand-minified; the build
  minifies. Prefer Astro processed <script> (bundled + minified; TypeScript is fine) over is:inline.
  Keep is:inline only where a script must run in place (before paint, html.js for the reveal rule)
  or uses define:vars, and write it just as readably. Behavior must not change: same IDs, same
  events, same text, same fetch calls. Watch test/perf.test.js: the 6 KB inline-script cap and the
  200 KB page budget (Astro may inline a small processed script; check the built page). Verify: yarn
  gate, then drive each rewritten page in Playwright (desktop and phone width, both themes) through
  every control the script touches, with no page errors. Prior art: the client template
  ContactForm.astro and Base.astro rewrites (steadfast-ai 791bd6d).
