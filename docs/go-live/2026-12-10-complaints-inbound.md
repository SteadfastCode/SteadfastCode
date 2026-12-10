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

## 5. Email Routing on the subdomain (box session, by API)

**Don't use the dashboard's "Onboard Domain".** It onboards the apex: it adds Cloudflare MX records at
steadfastcode.tech and refuses (error 2008) while Proton's MX records are there. The dashboard adds a
subdomain only from an onboarded apex's settings. The API can enable just the subdomain, which adds
MX and SPF records at `in.steadfastcode.tech` and leaves the apex MX alone. The apex already has
Proton's SPF record, so Cloudflare won't add a second one there. It does add a DKIM record at
`cf2024-1._domainkey`, a separate selector that doesn't touch Proton's.

The token needs Zone Settings Write, Email Routing Rules Write and DNS Write on the zone. Without
Zone Settings Write the calls answer code 10000. If the box token lacks them, Daniel adds them in
the dashboard (My Profile → API Tokens) or makes a short-lived token for these calls. Run this after
step 4, because the rule names the Worker.

```bash
set -a; . ~/.config/steadfast-ai/cloudflare.env; set +a
API=https://api.cloudflare.com/client/v4
AUTH="Authorization: Bearer $CLOUDFLARE_API_TOKEN"
ZONE=$(curl -s -H "$AUTH" "$API/zones?name=steadfastcode.tech" | jq -r '.result[0].id')

# Before: every DNS record, to compare afterwards.
curl -s -H "$AUTH" "$API/zones/$ZONE/dns_records?per_page=500" | jq -S '[.result[] | {type, name, content}]' > ~/.cache/dns-before.json

# What Cloudflare will add for the subdomain (a preview; changes nothing).
curl -s -H "$AUTH" "$API/zones/$ZONE/email/routing/dns?subdomain=in.steadfastcode.tech" | jq

# Enable Email Routing for the subdomain only.
curl -s -X POST -H "$AUTH" -H 'content-type: application/json' "$API/zones/$ZONE/email/routing/dns" \
  -d '{"name":"in.steadfastcode.tech"}' | jq '.success, .errors'

# The one rule: complaints@in.steadfastcode.tech → the Worker.
curl -s -X POST -H "$AUTH" -H 'content-type: application/json' "$API/zones/$ZONE/email/routing/rules" \
  -d '{"name":"Complaints into the log","enabled":true,"matchers":[{"type":"literal","field":"to","value":"complaints@in.steadfastcode.tech"}],"actions":[{"type":"worker","value":["steadfast-complaints-mail"]}]}' | jq '.success, .errors'

# After: what changed.
curl -s -H "$AUTH" "$API/zones/$ZONE/dns_records?per_page=500" | jq -S '[.result[] | {type, name, content}]' > ~/.cache/dns-after.json
diff ~/.cache/dns-before.json ~/.cache/dns-after.json
```

Check: the diff shows only additions. That's MX and TXT records on `in.steadfastcode.tech`, and maybe
the `cf2024-1._domainkey` DKIM record. Nothing is removed, and the apex MX records still point at
Proton. The zone's Email Routing status may read "misconfigured" (foreign MX at the apex). That's
expected; the subdomain is what counts. If the diff shows a new apex SPF record anyway (only if
there was none), delete it, because Proton's sending depends on the apex SPF being Proton's.

Undo: `curl -s -X DELETE -H "$AUTH" "$API/zones/$ZONE/email/routing/dns"` removes what Email
Routing added.

## 6. The address in Proton (Daniel)

1. Proton → Settings → Identity and addresses → add `complaints@steadfastcode.tech`.
2. Proton → Settings → Email forwarding → forward from `complaints@steadfastcode.tech` to
   `complaints@in.steadfastcode.tech`, keeping a copy in Proton.
3. Proton mails a confirmation to `complaints@in.steadfastcode.tech`, and forwarding starts only once
   its link is opened. Send it only after step 5 (before that the address has no mail server and the
   confirmation bounces; Proton can resend it). The Worker passes it on, and the inbound route
   recognizes it (`forwardingConfirmationLink` in `server/complaints.js`): instead of filing a
   complaint, it sends Daniel a notification whose link is the confirmation. Tap it, and forwarding
   is on. If no notification comes, `$W tail -c workers/complaints-mail/wrangler.toml` while
   resending shows the mail arriving.

Check: email complaints@steadfastcode.tech from another account. It appears on /admin/complaints as
"Email" within a minute or so, with a notification. If not, `$W tail -c workers/complaints-mail/wrangler.toml`
while sending another shows what the Worker got and what the site answered.

## Roll back

Revert the merge commit; the new columns can stay. To stop the email path alone, delete the routing
rule in step 5 or the forward in step 6.

## Last

Delete this file on `main`.
