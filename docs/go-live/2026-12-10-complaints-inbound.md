# Go-live: complaints that file themselves (2026-12-10)

Branch `claude/project-thread-wy142e` (second round). A public form at `/complaints` and the address
complaints@steadfastcode.tech both land in the complaints log on /admin/complaints and notify Daniel.
Daniel asked for it on 2026-12-10 ("Can we make it automatic?"), one address only, complaints@.

The form works as soon as the merge deploys (it needs only the migration and the `RESEND_API_KEY`
production already has). The email address needs steps 3 to 6, which can come after the merge: until
they're done, `/api/complaints/inbound` answers 404 and nothing reaches it.

## 1. Before the merge (box)

```bash
set -a; . ~/.config/steadfast-ai/cloudflare.env; set +a
W=~/repos/steadfast-analytics/node_modules/.bin/wrangler
$W d1 execute steadfast-intake --remote --file migrations/0032_complaints_inbound.sql
```

Check: `$W d1 execute steadfast-intake --remote --command "SELECT name FROM pragma_table_info('complaints') WHERE name IN ('email','phone','source')"`
lists all three.

If the bell branch (`claude/project-thread-cisivz`, migration 0031) hasn't run yet, that's fine:
0032 doesn't depend on it.

## 2. The merge

Merge `origin/claude/project-thread-wy142e` with `--no-ff`; `yarn gate` passes first.

After the deploy: https://steadfastcode.tech/complaints shows the form; every page's footer links
it as "Something wrong?". Send one test from the form with Daniel's own address: the page says
"Got it", the receipt arrives, a phone notification comes, and /admin/complaints shows it with
"receipt emailed". Then set it to Dismissed.

## 3. The shared secret (box)

```bash
SECRET=$(openssl rand -hex 32)
echo "$SECRET" | $W pages secret put COMPLAINTS_INBOUND_SECRET --project-name steadfastcode
```

Check: `$W pages secret list --project-name steadfastcode` lists `COMPLAINTS_INBOUND_SECRET`. A Pages
secret takes effect at the next deployment, so redeploy `main` (or push the next commit).

## 4. The Worker (box)

```bash
$W deploy -c workers/complaints-mail/wrangler.toml
echo "$SECRET" | $W secret put COMPLAINTS_INBOUND_SECRET -c workers/complaints-mail/wrangler.toml
```

Check: `$W deployments list -c workers/complaints-mail/wrangler.toml` shows `steadfast-complaints-mail`.

## 5. Email Routing on the subdomain (Cloudflare dashboard: Daniel)

The apex's mail is Proton's, and Email Routing on the apex would replace Proton's MX records. So
Email Routing goes on the subdomain `in.steadfastcode.tech` only:

1. Dashboard → steadfastcode.tech → Email → Email Routing. If it offers to enable on the zone, do
   **not** accept changes to the apex MX records.
2. Settings → Subdomains → Add `in`. Cloudflare adds MX and SPF records for `in.steadfastcode.tech`
   only. Check that the apex MX records still point at Proton.
3. Routing rules → Custom address `complaints@in.steadfastcode.tech` → Action "Send to a Worker" →
   `steadfast-complaints-mail`.

## 6. The address in Proton (Daniel)

1. Proton → Settings → Identity and addresses → add `complaints@steadfastcode.tech`.
2. Proton → Settings → Email forwarding → forward from `complaints@steadfastcode.tech` to
   `complaints@in.steadfastcode.tech`, keeping a copy in Proton.
3. If Proton sends a confirmation email to the forwarding address, it lands in the complaints log as
   a complaint from Proton; open its link there, then set it to Dismissed.

Check: email complaints@steadfastcode.tech from another account. It appears on /admin/complaints as
"Email" within a minute or so, with a notification. If not, `$W tail -c workers/complaints-mail/wrangler.toml`
while sending another shows what the Worker got and what the site answered.

## Roll back

Revert the merge commit; the new columns can stay. To stop the email path alone, delete the routing
rule in step 5 or the forward in step 6.

## Last

Delete this file on `main`.
