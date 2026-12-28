# CLAUDE.md

Guidance for Claude Code in this repository.

## What this is

The public website for **Steadfast Code** — `https://steadfastcode.tech` — Daniel Ecker's web design,
local SEO/GEO and software shop in Lititz, PA. Rebuilt 2026-10-27 from the Vue + Vuetify "coming soon"
page (LeoAI waitlist) into the shop's real site. Its job: sell a small-business owner on having Daniel
build their site, by being the demonstration (fast, honest, prices posted) and by making it easy to
start a project. The business and marketing plan behind it is `docs/business-plan.md`; the evidence is
under `docs/research/` and `docs/hosting.md`.

## Stack

- **Astro 7, static output**, `build.format: 'file'` (so `/websites` is `dist/websites.html` and the
  canonical matches the served URL on both GitHub Pages and Cloudflare Pages), one layout
  (`src/layouts/Base.astro`), pages under `src/pages/`, no client framework and no script bundle.
- **`src/data/site.ts` is the single source of the business facts and every price** — tiers, care
  plans, SEO plans, process, FAQ, work, products, benchmarks. Pages render from it; never write a dollar
  figure in a page. `money()` is the one way a price is formatted.
- **`src/lib/schema.ts` is the single source of the JSON-LD**, emitted as one `@graph` per page by the
  layout. Pages pass extra nodes (the `FAQPage`) and a breadcrumb label.
- **`src/pages/llms.txt.ts`** generates `/llms.txt` from the same data at build time.
- **One web font** (Roboto Slab variable, latin subset, self-hosted and preloaded from the layout);
  body text is the system font. The look — navy-to-black gradient, blue-glow cards, orange buttons,
  cyan accents — lives in `src/styles/global.css` and carries over from the original site.
- **People on a client's side** (2026-12-03, `server/people.js`, `migrations/0028_people.sql`): a
  project can list the people who share its link. The shared link then opens on "Who's here?", and
  a name leads to that person's own link (`client_links.person_id`), which they bookmark; their
  messages carry their name. A name tag, not a login. Daniel keeps the list on the Client links
  card; a person with role `admin` can add people from the client page. Routes:
  `functions/api/client/people/`, `functions/api/admin/projects/[id]/people/`.
- **Feedback from a lab page** (2026-12-03): `functions/api/lab/feedback.js` is public and takes the
  client link's own token, which the lab's address carries as `#fb=` (one ID for a person's page and
  their lab; "Open the lab" on the client page and the Client links card both hand it over). It
  writes a message with `kind = 'feedback'` and `origin` (the lab page's name), shown as a chip in
  both threads. The button itself lives in each client repo's `lab/lib/`.
- **The leads board, `/admin/leads`** (2026-11-03): every lead in the `leads` table, three kinds on one
  board: `inbound` (came to us: the contact form, later Front Desk), `prospect` (a business, church
  or nonprofit Daniel goes to) and `partner` (a chamber, network or referral source). Pipeline
  status, what their site is like today, next step and date, and a log in `lead_touches`
  (`migrations/0011_outreach.sql`). The rules are pure in `server/leads.js`, the routes under
  `functions/api/admin/leads/`, the page `src/pages/admin/leads.astro`. Start a project from an
  inbound lead or a prospect (`POST /api/admin/projects { leadId }`) fills the intake from the
  board and marks the lead Won; a partner never becomes a project. `POST /api/leads/inbound`
  (bearer `LEADS_INBOUND_SECRET`) is where Front Desk, once hosted, will hand leads in.
  `server/leads-seed.js` is the research list the import page offers, facts only from
  `docs/research/` here and `docs/ideas/` in steadfast-ai.
- **The complaints log, `/admin/complaints`** (2026-12-10): every complaint, however it came in, with
  the day it came in, the day it was acknowledged (due within 2 business days) and how it was
  settled; open past its due day shows Late. The process is `docs/complaints.md`, the IP checklist
  `docs/ip-checklist.md`, both written for the tech E&O application. Rules in `server/complaints.js`,
  routes `functions/api/admin/complaints/`, table `migrations/0030_complaints.sql`. Here, not in
  Plumb, which is the handyman business (Daniel).
  Complaints also file themselves (2026-12-10, Daniel: "Can we make it automatic?"): the public
  form at `/complaints` (footer link "Something wrong?") posts to `functions/api/complaints/`, which
  writes the log, notifies Daniel and emails a receipt through Resend (the receipt stamps
  `acknowledged_on`); mail to `complaints@steadfastcode.tech` is a Proton address forwarding to
  `complaints@in.steadfastcode.tech`, Cloudflare Email Routing on that subdomain (Proton keeps the
  apex MX), where `workers/complaints-mail` reads it (`server/mail-text.js`) and posts it to
  `/api/complaints/inbound` with bearer `COMPLAINTS_INBOUND_SECRET`. Columns in
  `migrations/0032_complaints_inbound.sql`.
- **The admin's navigation** (2026-12-10): in the app (`public/admin/app.js`) the tab bar is five
  pages, Intake, Leads, Inbox, Care plans and Usage, and only those five (`TAB_BAR`, held there by
  `test/admin-nav.test.js`). A new admin page goes in every page's header nav as usual; in the app
  it shows up in ☰ Settings → Pages on its own. The app's top bar is the menu, the title and the
  bell, nothing else; the theme switch lives in Settings there (`public/admin/tools.js`).
- **The routine, `/admin/routine`** (2026-12-18): the Steadfast AI routine (the box's hourly
  fires) beside the rest of the admin, so Daniel has one place to check. The box pushes its state to
  the Kol Emet server (`bridge_sync_live`, every 20 s while a fire runs, at least every 2 min), and
  `functions/api/admin/routine/` reads it with `ROUTINE_VIEW_TOKEN` (its own token on kol-emet's
  `/bridge/routine`, never `BRIDGE_TOKEN`). Usage (red when unreadable), the gate, what needs Daniel,
  what's running, each repo's queue, recent fires, checks, and every tailnet-dashboard button: Fire
  now (plain, on a repo, on an item), promote, demote, priority, ack, Retry, Run check and Run
  audit. The token sends only those typed commands, never free text or sessions. Rules in
  `server/routine.js`, the server call in `server/routine-api.js`. In the app it's under ☰ Settings.
- **Shared documents** (2026-12-23, `server/documents.js`, `migrations/0034_project_docs.sql`): pages of
  Markdown on a project that Daniel and the client's people both read, edit and tick off, like a
  setup checklist. The card is on the project page in `/admin` and on the client's Documents tab. A
  document is a draft only Daniel sees until he shares it; only he adds, names, shares or removes one.
  `public/intake/markdown.js` renders it and finds its checklist lines, for the page and the server
  both, so they agree on which line is which; everything typed is escaped. Every change names the
  version it was made to, and the words an edit replaces are kept (`project_doc_versions`). Each
  line has a pencil that edits just that line in place, the editors have format buttons, and
  `?? A question` is our own line: it draws a box to answer in, and the answer is kept under it as
  `>> ` lines (2026-12-23); a list item can be one too, `1. ?? Which colors?`, its answer lines
  indented under the item's words (2026-12-28). Four kinds of question, all in the line itself
  (2026-12-28, Daniel): `??` one-line box, `???` bigger box, a trailing `[A, B, C]` checkboxes
  (one `>> ` line per choice), a trailing `(Yes, No)` pick one; two options at least, with a space
  before the bracket, so links and "(optional)" stay words. Daniel shares a document either to fill
  in (`client_edits = 0`, `migrations/0036_doc_fill_in.sql`: they tick and answer, the server refuses
  their edits to the words) or so they can edit too, and can switch after. A
  document's text lives only in the database: this repo is public, so never commit one.
  Routes: `functions/api/client/documents/`, `functions/api/admin/projects/[id]/documents/`.
- **The notifications bell** (2026-12-10, `server/notifications.js`, `migrations/0031_notification_bell.sql`):
  every admin page's header lists the `notifications` queue (`server/notify.js`) with an unread
  count; opening it marks them read. Complaint reminders (due today, then late) are queued when the
  bell asks for the list, since Pages has no clock. Routes: `functions/api/admin/notifications/`.
- **The MCP endpoint, `/api/mcp`** (2026-12-26, `server/mcp.js`, `server/mcp-leads.js`,
  `functions/api/mcp.js`): the admin tools as a Model Context Protocol server, so a chat session can
  work the leads board, which it cannot reach through Cloudflare Access. Streamable HTTP and
  stateless — one POST, one JSON-RPC answer, no session and no event stream, since a Pages Function
  has nowhere to keep one — and the protocol is written out here rather than taken from the SDK,
  because the site ships no runtime dependencies. Leads only in this part: three reads
  (list/search, one lead, due a follow-up) and four writes (add with a duplicate check on name,
  website and phone; move the status; log a contact or note with the day it happened; set the next
  follow-up). No delete tool and nothing that sends mail or a message, on purpose. Two bearer
  tokens, `MCP_READ_TOKEN` and `MCP_WRITE_TOKEN`; with neither set the endpoint serves nothing, and
  a read token is never shown a write tool. `docs/mcp.md` has the setup; the inbox, projects and
  documents, care and usage are later items.
  **Shared documents on it too** (2026-12-28, `server/mcp-documents.js`, Daniel asked from the
  Deliverance project): list, read, start (as a draft), edit (exact edits or a whole body with its
  version), tick a line and answer a question, all through `server/documents.js`, signed
  "Daniel (through Claude)". Sharing, removing and restoring stay on the project page.
  **Signing in instead of pasting a token** (2026-12-27, SCS-011, `server/mcp-oauth.js`,
  `migrations/0035_mcp_oauth.sql`): claude.ai's custom connector dialog has nowhere to type a bearer,
  so the same endpoint also takes an access token from an OAuth authorization-code flow with PKCE —
  discovery under `/.well-known/`, `/api/oauth/register|token|revoke` for Claude's servers, and the
  approval page at `/api/admin/mcp/authorize`, which is under `/api/admin` on purpose so Cloudflare
  Access is the sign-in and only Daniel can approve. One tick there decides read only or read and
  write. Tokens are kept as HMACs keyed by `MCP_OAUTH_KEY` (unset, the whole flow is off and the
  fixed tokens are untouched); an hour for an access token, ninety days for a refresh token, retired
  on every use. `/api/admin/mcp/connections` lists them and signs one out.
- **`functions/api/contact.js`** is the only public server code: a Cloudflare Pages Function that forwards the
  form to a lead intake if `CONTACT_FORWARD_URL` is set, else emails through Resend, else redirects
  with `?sent=0`. On GitHub Pages it does not run; the contact page's inline script sees the 404/405
  and opens the visitor's mail app with the message filled in. Bindings are listed in `.env.example`
  and set in the Pages project, never here.
- **Yarn 4 via Corepack** (`packageManager` in `package.json`, `nodeLinker: node-modules`). `yarn`
  only. `yarn gate` = build + `node --test test/`.

## Hosting and deploy

- **Cloudflare Pages, project `steadfastcode`** (live since 2026-10-29), production branch `main`,
  build `yarn build`, output `dist`, `NODE_VERSION=22`. Custom domains: the apex and `www`. The zone
  is on Cloudflare (nameservers betty/ivan; Porkbun stays the registrar); DNS changes from the box go
  through `cf-dns` (see steadfast-ai's ai-bom). Production has the `ANALYTICS` service binding and
  the `ANALYTICS_KEY` secret, so `/api/hit` counts visits. `public/_headers` caches `/_astro/*` for a
  year. Zone settings changed from Cloudflare's defaults: **email obfuscation off** (it injected a
  script and rewrote `mailto:` links), always-HTTPS on, minimum TLS 1.2.
- **Pushes to `main` deploy on their own** (since 2026-10-30, once Daniel added this repo to the
  Cloudflare GitHub app). `www` 301s to the apex with path and query kept (a zone redirect rule).
  GitHub Pages is off, its workflow and `gh-pages` branch are deleted. Search Console is verified
  for the domain (Google's TXT records at the apex) with the sitemap submitted.
- **Contact form: live through Resend** (2026-10-30). Production has `RESEND_API_KEY` (secret, a
  sending-only key for this domain), `CONTACT_TO` and `CONTACT_FROM`; Resend's records (`send`,
  `rsend`, `resend._domainkey`) were added by its Cloudflare auto-configure and sit beside the
  Proton ones. A labeled test from the box redirected to `?sent=1`. If Resend ever fails, the form
  still redirects with `?sent=0` and the page asks the visitor to email.

## Rules that override taste

- **Every price comes from `site.ts`.** `test/site.test.js` fails on any `$` figure in a page that is
  not one of its numbers, and checks `/websites`, `/seo` and `llms.txt` show every tier.
- **No third-party requests on any page.** No third-party analytics, no fonts from Google, no embeds, no
  script bundles. The one counter is Steadfast Analytics: an inline beacon posting to this site's own
  `/api/hit` (`functions/api/hit.js`), which hands it to the shared Worker over a service binding.
  Source of truth for the beacon and the function is `~/repos/steadfast-analytics/snippet/`; copy
  changes from there. If what it collects changes, `/privacy` changes in the same commit. `test/perf.test.js` enforces it, along with a **200 KB over-the-wire budget per page**
  (HTML + CSS + font + eager images, gzip-measured) and a 6 KB cap on inline script. The home page
  tells visitors this; keep it true. The LeoAI waitlist is a link to Tally, not an embed.
- **Code is written to be read** (Daniel, 2026-11-18): plain names, one statement per line, comments
  that say why. Never hand-minify; the production build minifies. Prefer Astro's processed
  `<script>` (bundled, minified) and keep `is:inline` for what must run in place, like the theme pin
  in `<head>`, written just as readably.
- **Nothing invented.** No made-up clients, reviews, logos, metrics or "founded in" dates. A case study
  is added to `work` when the site is live and the owner is happy to be shown; its `live` flag gates
  the link. Empty profile fields are not emitted into `sameAs`.
- **Voice.** First person, contractions, American spelling, full easy sentences with the reason given,
  "pretty"/"honestly"/"usually" where true, no hype. The tests fail on British spellings and on a short
  list of hype words. The show-off is in the performance and the motion, not the adjectives.
- **Say how the sites are built.** AI coding tools write most of the code; Daniel designs, directs the
  work and tests the result on real phones, and the test suite gates every build. Never say he reads,
  reviews or fixes the code line by line — he doesn't, and he caught that claim on 2026-10-28. Never "hand-coded", "hand-written", "handcrafted" or "artisan" — Daniel called
  that disingenuous (2026-10-27). "Custom code, not a template" is the honest contrast, and the voice
  test fails on the banned words.
- **The verse is quoted, not paraphrased.** Colossians 3:23 in the footer is the Legacy Standard
  Bible text word for word, from `site.ts`, with the "(LSB)" tag and the Lockman copyright line.
  Daniel's rule (2026-10-27); the test checks every page for the exact string.
- **Honest claims only.** "Built to score 100," not "scores 100," until a Lighthouse run is on record.
  No ranking guarantees anywhere. `llms.txt` is shipped, never sold.
- **Motion is optional.** Reveals, the hero stagger, the drifting glows and view transitions all stop
  under `prefers-reduced-motion`, and `[data-reveal]` only hides itself once the inline script has run
  (`html.js`), so a page with no JavaScript shows everything.
- **The form never silently drops a lead.** Keep the ladder in `functions/api/contact.js` and the
  mail-app fallback on the contact page.

## Verify

```
corepack enable
yarn install --immutable
yarn gate
```

Visual check: `yarn preview --port 4322` and Playwright from the box (`NODE_PATH=$(npm root -g)`), as in
the Mr Dandyman repo. Port 4321 is usually held by that site's preview.

## Cloud branches and go-live

A branch built in a cloud session (named `claude/<words>`) cannot finish the job: the cloud has no
Cloudflare token for D1 or the Pages project, and must not push to `main`, which deploys. Since
2026-11-03 this repo is in the Steadfast routine (steadfast-ai `orchestrator/repos/SteadfastCode.json`,
the workqueue is `FEATURES.md` here, the routine's rules for this repo are `ops/routine/RUNBOOK.md`),
so the normal way home is over the bridge: the cloud session files a merge item (`queue.add` with the
branch and its checklist as the body), promotes it (`queue.promote`, the id said again) and marks it
priority (`queue.prioritize`), and the next fire merges it, migration first. A branch that touches
`.github/**` or `ops/routine/**`, or needs the Cloudflare dashboard, is a box session's job instead.

Either way, every cloud branch that needs anything beyond a merge carries its checklist at
`docs/go-live/<YYYY-MM-DD>-<topic>.md` on that branch: what the branch is, the steps before the
merge (a migration, a secret on the Pages project), the merge itself, the checks after the deploy,
how to roll back, and, last, deleting the checklist on `main`. Steps are commands with the check
that proves each one worked, and a step only the box can do says so. A box session finds them with:

```bash
git fetch origin
git branch -r --list 'origin/claude/*'                       # the cloud branches waiting
git show origin/<branch>:docs/go-live/<file>.md               # its checklist, or `git ls-tree -r --name-only origin/<branch> docs/go-live/`
```

The order matters here more than in most repos: a migration that adds columns goes in before the
merge, because the merge deploys code that reads them.

## Decision Log

- **2026-10-27 — Astro static, not Vue + Vuetify.** Daniel asked to keep the look and feel and make it
  "super fast." The look was CSS (gradient, glow cards, orange/blue/cyan, Roboto Slab) and carried
  over; Vuetify was ~300 KB of JavaScript for a page with no interactivity. Pages now ship under 60 KB
  including the font, with zero script bundles.
- **2026-10-27 — Prices posted, from the pricing research.** Starter $1,500, Business $3,900, Growth
  $6,900, Store from $8,500; care $60/$150/$300; audit $500, Local SEO $750, +GEO $1,050. Rationale and
  the local competitor ladder in `docs/business-plan.md` §2 and `docs/research/pricing-benchmarks.md`.
- **2026-10-27 — GitHub Pages stays until the Cloudflare cutover** (done 2026-10-29). Pushing to `main` keeps the site
  live without a credential only Daniel holds; the Function and the mail-app fallback mean the form
  works on either host.
- **2026-10-27 — `format: 'file'`.** GitHub Pages 301s `/websites` → `/websites/` for directory output,
  which would make every canonical point at a redirect. File output serves clean URLs on both hosts.
- **2026-10-27 — No "hand-coded".** The first draft said hand-coded in nine places while also saying AI
  tools make it fast. Daniel: "That is disingenuous." Every page now says AI tools write most of the
  code and he reviews it, and `test/site.test.js` bans the words.
- **2026-10-27 — Live speed proof on the home page.** The numbers are the visitor's own
  (Navigation/Resource Timing), the comparison is the HTTP Archive 2024 median mobile page (2,311 KB),
  and the no-JS fallback text is the figure the perf test enforces. A cached visit says "cached" rather
  than claiming a 2 KB website.
- **2026-10-28 — Steadfast Analytics, our own cookieless counter, not GA4 or a hosted tool.** Daniel
  wanted traffic numbers without Google and asked whether a custom, trustworthy counter was worth
  building as a selling point. It is a Cloudflare Worker + D1 in its own repo
  (`~/repos/steadfast-analytics`): page, linking site's hostname, UTM tags, device size, country,
  and three events (form sent, phone tapped, email tapped). One visitor per day via a hash of a daily
  salt + site + IP + browser; the salt is deleted after the day, IPs and browser strings are never
  stored; counts kept while the site uses it (first set at 13 months; Daniel wanted years). Dashboard at analytics.steadfastcode.tech behind Cloudflare Access.
  Do Not Track / GPC not honored on purpose: they ask not to be tracked across sites or have data
  sold, and this does neither; honoring them would only undercount. Only counts once the site is on
  Cloudflare Pages with the `ANALYTICS` service binding and `ANALYTICS_KEY` set; until then
  `/api/hit` doesn't exist and the beacon's posts go nowhere.
- **2026-11-03 — The leads board lives at /admin, not in Front Desk and not in steadfast-ai.** Daniel
  asked where outreach tracking belongs. Front Desk is capture (missed-call text-back, a grounded
  SMS assistant) for a trades shop's phone and is not hosted yet; outreach is email, video audits and
  rooms, since Pennsylvania's SB 992 rules out cold texting; and `/admin` already had the back half
  of the pipeline (a project starts from a lead). So the board sits beside the intake on the same
  durable database, and Front Desk feeds it through `/api/leads/inbound` rather than hosting it.
  The first version lived a day in steadfast-ai's gateway dashboard as a JSON file on the box.
- **2026-10-30 — 100 across the board on mobile.** First live Lighthouse: performance 98 (Speed Index
  4.1 s). The hero glows and the desktop logo animated forever, so the screen never settled; they
  are still now, the hero rise is 0.4 s, CSS is inlined, and Cloudflare's email obfuscation is off.
  PageSpeed then showed 100 / 100 / 100 / 100. Endless animations above the fold are out.
