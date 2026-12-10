# Go-live: admin app navigation and the notifications bell (branch claude/project-thread-cisivz)

What it is: in the admin app, Complaints moves off the tab bar into ☰ Settings → Pages, the tab
bar is held to its five pages, the theme switch moves into Settings, and the top bar is only ☰,
the title and a notifications bell. The bell (on every admin page, browser too) lists the
`notifications` queue and adds complaint reminders (due today, then late). No new APK is needed:
the app loads the live pages.

## Before the merge (the box: needs the Cloudflare token)

1. Run the migration on the INTAKE database:
   `~/repos/steadfast-analytics/node_modules/.bin/wrangler d1 execute steadfast-intake --remote --file migrations/0031_notification_bell.sql`
   Check: `~/repos/steadfast-analytics/node_modules/.bin/wrangler d1 execute steadfast-intake --remote --command "SELECT COUNT(*) FROM notifications WHERE read_at IS NULL"`
   answers 0, and `PRAGMA table_info(complaints)` lists `reminded`.

## The merge

2. Merge `origin/claude/project-thread-cisivz` into `main` with `--no-ff`; `yarn gate` passes. The
   push deploys.

## After the deploy

3. Signed in, `GET https://steadfastcode.tech/api/admin/notifications` answers 200 with
   `{ notifications, unread }` (not the 503 "migration hasn't been run").
4. In the app (Daniel, on the phone): the tab bar shows Intake, Leads, Inbox, Care plans, Usage;
   ☰ opens Settings with Complaints under Pages and the theme switch under Display; the top bar
   shows only ☰, the title and the bell. Settings → Notifications → Send a test, then the bell
   shows the test with a count of 1, and opening it clears the count.

## Roll back

Revert the merge commit on `main` (the push redeploys). The two added columns are harmless to the
old code and can stay.

## Last

Delete this file on `main`.
