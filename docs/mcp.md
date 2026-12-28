# The Steadfast Code MCP endpoint

`POST https://steadfastcode.tech/api/mcp` — a [Model Context Protocol](https://modelcontextprotocol.io)
server that lets a chat session work the outreach board the way Daniel does on `/admin/leads`,
instead of being told what is on it. Added 2026-12-26 (SCS-010) because the board sits behind
Cloudflare Access, and a chat session cannot sign in to Access.

It started as **leads only**. Since 2026-12-28 it also reads and edits the **shared documents** on
a client project (Daniel asked for it from the Deliverance project). The inbox, the rest of
projects, care plans and usage are their own items; contracts and complaints stay out until Daniel
says otherwise.

## What it is

A Cloudflare Pages Function (`functions/api/mcp.js`), Streamable HTTP, stateless: one POST carries
one JSON-RPC message and gets one answer. There is no session id and no event stream — a Pages
Function has no process to keep either in — so `GET` and `DELETE` answer 405, as the protocol says
they should when a server offers neither.

It speaks the protocol by hand rather than through `@modelcontextprotocol/sdk`. The whole surface a
stateless server needs is `initialize`, `ping`, `tools/list` and `tools/call`, and this site ships
no runtime dependencies on purpose. The protocol is `server/mcp.js`, the tools are
`server/mcp-leads.js` and `server/mcp-documents.js`, covered by `test/mcp.test.js` and
`test/mcp-documents.test.js`.

The rules the tools follow are the board's own (`server/leads.js`), and the two read helpers come
from the board's own routes — so a lead reads the same through a tool as it does on the page, and a
status moved by a tool climbs the same ladder as one moved by a button.

## Auth

Two bearer tokens, set on the Pages project as secrets. **With neither set the endpoint serves
nothing**, in every environment, and says so with a 503: it is on the public internet whenever it
exists at all, so an unset token can only mean a deployment that is not meant to serve. A token
shorter than 24 characters is treated as unset, and a read token with the same value as the write
token is ignored — it would hand out writes under a name that says it cannot.

| Variable | What it opens |
|---|---|
| `MCP_READ_TOKEN` | The five read tools. A write tool is not merely refused, it is never listed. |
| `MCP_WRITE_TOKEN` | Those five and the eight writes. |
| `MCP_LOG_LEVEL` | `off`, `light` (default), `normal`, `verbose`. Light says every refusal and where it came from; verbose adds each call's arguments. Nothing ever logs a token. |

Since 2026-12-27 a bearer can also be an access token from the OAuth flow below, which is how
claude.ai connects. The two fixed tokens are tried first and work exactly as they always have.

Make them with `openssl rand -hex 32`, and set them in **Cloudflare → Pages → steadfastcode →
Settings → Variables and secrets** as secrets, on Production. Nothing is read from this repo.

## Pointing a client at it

Claude Code, on any machine:

```bash
claude mcp add --transport http steadfast https://steadfastcode.tech/api/mcp \
  --header "Authorization: Bearer $MCP_READ_TOKEN"
```

Any client that can send a header works the same way. A quick check without a client:

```bash
curl -s https://steadfastcode.tech/api/mcp \
  -H "Authorization: Bearer $MCP_READ_TOKEN" -H 'content-type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -c 400
```

### claude.ai and the phone apps: signing in

A custom connector is called from Anthropic's cloud, and the dialog that adds one has nowhere to
type a bearer token — it signs in with OAuth. So since 2026-12-27 (SCS-011) there is an OAuth
authorization-code flow with PKCE in front of the same endpoint, built the way Plumb's `/authorize`
and `/oauth/token` already do it with the real connector. The rules are `server/mcp-oauth.js`, the
tables are `migrations/0035_mcp_oauth.sql`, and `test/mcp-oauth.test.js` walks the whole flow.

| Path | Who calls it | Behind Access? |
|---|---|---|
| `/.well-known/oauth-protected-resource[/api/mcp]` | Claude's servers, first | No |
| `/.well-known/oauth-authorization-server[/...]` | Claude's servers | No |
| `/api/oauth/register` | Claude's servers (RFC 7591) | No |
| `/api/admin/mcp/authorize` | **Daniel's browser** — the approval page | **Yes** |
| `/api/oauth/token` | Claude's servers: the exchange and every refresh | No |
| `/api/oauth/revoke` | Claude's servers when a connector is removed (RFC 7009) | No |
| `/api/admin/mcp/connections` | Daniel: what is connected, and signing one out | **Yes** |

The approval page is under `/api/admin` on purpose: that is the path Cloudflare Access already
guards and the admin middleware checks again, so **the only person who can approve a connection is
whoever can sign in to `/admin`** — no new password for this. The token endpoint is deliberately
outside Access, because the client holding the code is a machine with nobody at the keyboard. The
middleware also refuses a POST whose `Origin` is not this site, so a page somewhere else cannot walk
Daniel's browser through an approval he did not read.

What the flow issues is a **connection**: an access token good for an hour and a refresh token good
for ninety days, pushed out by every refresh. Both are stored only as an HMAC-SHA256 keyed by
`MCP_OAUTH_KEY` — nothing replayable is in the database — and the access token's own grants are
SCS-010's: the approval page's one tick is what decides whether it is read only or read and write,
and a read-only connection is never shown a write tool. A refresh token is retired on every use, and
a retired one presented again revokes the connection outright (OAuth 2.1 §4.3.1).

To sign a connection out, open `/api/admin/mcp/connections` and say so; the client has to sign in
again. To retire every connection at the same moment, change `MCP_OAUTH_KEY` on the Pages project —
every stored hash was keyed with it.

| Variable | What it does |
|---|---|
| `MCP_OAUTH_KEY` | The flow's one secret, as a Pages **secret**. Unset (or shorter than 24 characters) and the discovery documents are not published, the endpoints refuse, and the 401 from `/api/mcp` points nowhere — the fixed bearer tokens above are untouched either way. |

### Go-live for SCS-011, in order

1. **The migration, before the merge** (box only — the Cloudflare token is on the box):
   `set -a; . ~/.config/steadfast-ai/cloudflare.env; set +a` then
   `~/repos/steadfast-analytics/node_modules/.bin/wrangler d1 execute steadfast-intake --remote --file migrations/0035_mcp_oauth.sql`.
   It should report two tables and four indexes created.
2. **The secret** (Cloudflare → Pages → `steadfastcode` → Settings → Variables and secrets →
   Production, as a **secret**): `MCP_OAUTH_KEY`, made with `openssl rand -hex 32`. No other
   Cloudflare setting changes — no new Access application, no DNS, no headers — because the
   approval page sits under `/api/admin`, which the existing Access application already covers.
3. **Check the deploy is serving discovery**, once the merge has built:
   `curl -s https://steadfastcode.tech/.well-known/oauth-protected-resource/api/mcp` should name
   `https://steadfastcode.tech/api/mcp` and this site as its authorization server. A 404 here means
   step 2 has not taken effect yet.
4. **Add the connector**: claude.ai → Settings → Connectors → Add custom connector →
   `https://steadfastcode.tech/api/mcp`. Claude opens the approval page; sign in to Access as usual,
   tick "Let it write too" only if you want that, and press Allow. The connector should come back
   connected, with the lead tools listed.
5. **Check it from the phone app** as well — it is the same connection, so nothing more to set up.
6. Open `/api/admin/mcp/connections` and confirm the connection is listed, then keep that URL
   handy: it is where you sign one out.

If anything in the dialog fails, set `MCP_LOG_LEVEL=normal` on the Pages project for a few minutes
and read the deployment's log: every refusal says which step refused it and where the decision came
from.

## The tools

Reads, under `MCP_READ_TOKEN`:

| Tool | Answers |
|---|---|
| `steadfast_list_leads` | The board, newest change first. Filters, all optional and combining: `status` (one, several separated by commas, `active` or `all`), `kind` (inbound, prospect, partner), `town`, `category` (the trade), `query` (a word across the business, contact, email, town, trade, website, notes and message, or a phone matched on its digits), `lastContactSince`, `lastContactBefore` (never-touched leads included — the ones going cold), `limit`. |
| `steadfast_get_lead` | One lead in full: every field, what they wrote if they came through the contact form, the projects started from it, and its whole log. |
| `steadfast_leads_due` | The active leads whose follow-up day has come, soonest first, with how late each one is. `on` defaults to today in Lancaster County. `includeUndated` adds the active leads with no follow-up date at all. |

Writes, under `MCP_WRITE_TOKEN`:

| Tool | Does |
|---|---|
| `steadfast_add_lead` | Puts a business, church or nonprofit on the board as a prospect. Refuses, **writing nothing**, when a lead with the same business name, website host or phone is already there, and names it; `allowDuplicate: true` adds it anyway and reports what it matched. |
| `steadfast_set_lead_status` | Moves a lead along the pipeline and logs the move, with the note if one is given. Moving it where it already is changes nothing. |
| `steadfast_log_lead_touch` | Writes down what happened — an email, call, text, visit, video audit, their reply, a meeting or a plain note — with `at`, the day it happened, so last week's call lands on last week. A bare date becomes noon UTC, which reads as the same day in any American timezone. A future date is refused. The usual ladder still applies: a first call moves a new lead to Contacted, a reply to Replied, a meeting to Meeting set, unless a status is given. |
| `steadfast_set_lead_followup` | Sets what to do next and when, which is what `steadfast_leads_due` reads. Logs nothing: a plan is not a contact. |

**There is no delete tool, and nothing here sends mail or a message.** A wrong call should cost a
line in a log, never a lead or an email to a stranger. Deleting a lead, emailing anyone and starting
a project from a lead all stay on the board, where Daniel is looking at it.

A touch written by a tool is logged with `who = 'mcp'`, and the board shows that beside the line, so
the log always says which came from a chat and which from the page.

### Shared documents (2026-12-28)

The documents on a client project (`server/documents.js`), through the same functions the project
page's routes call, so a change made here is versioned, kept and shown exactly like one made there.

| Tool | Grant | Does |
|---|---|---|
| `steadfast_list_documents` | read | Every project, with its business name, status and documents (no bodies). `project` filters on the id or business name. |
| `steadfast_get_document` | read | One document: the Markdown, its version, whether it is shared, its checklist lines and its questions numbered the way the two tools below take them, and the earlier versions kept. |
| `steadfast_add_document` | write | Starts a document on a project. It is a **draft** only Daniel sees. |
| `steadfast_edit_document` | write | Exact `edits` (each `oldText` found once, replaced with `newText`), or a whole `body` with the `version` it was written on; a body on an old version is refused. `title` renames it. The old words are kept as a version. |
| `steadfast_tick_document_task` | write | Ticks or unticks a checklist line by `index` and `text`, finding it again if the document has moved on. |
| `steadfast_answer_document_question` | write | Writes the answer under a `?? ` or `??? ` question (numbered or bulleted ones too), replacing any answer there; the earlier words are kept. A question with choices (`[A, B]` tick all that apply, `(Yes, No)` pick one) takes only its options, one a line. |

A change here is signed **"Daniel (through Claude)"**, which is what the project page and, once the
document is shared, the client's activity list show. **Sharing a draft, removing a document and
putting an old version back stay on the project page**: sharing is the moment a client first sees
the words, and that is Daniel's to decide while looking at them. The text belongs to the client and
lives only in the database; this repo is public, so never paste a document into it.
