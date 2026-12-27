# The Steadfast Code MCP endpoint

`POST https://steadfastcode.tech/api/mcp` — a [Model Context Protocol](https://modelcontextprotocol.io)
server that lets a chat session work the outreach board the way Daniel does on `/admin/leads`,
instead of being told what is on it. Added 2026-12-26 (SCS-010) because the board sits behind
Cloudflare Access, and a chat session cannot sign in to Access.

This first part is **leads only**. The inbox, projects and documents, care plans and usage are
their own items; client documents, contracts and complaints stay out until Daniel says otherwise.

## What it is

A Cloudflare Pages Function (`functions/api/mcp.js`), Streamable HTTP, stateless: one POST carries
one JSON-RPC message and gets one answer. There is no session id and no event stream — a Pages
Function has no process to keep either in — so `GET` and `DELETE` answer 405, as the protocol says
they should when a server offers neither.

It speaks the protocol by hand rather than through `@modelcontextprotocol/sdk`. The whole surface a
stateless server needs is `initialize`, `ping`, `tools/list` and `tools/call`, and this site ships
no runtime dependencies on purpose. The protocol is `server/mcp.js`, the tools are
`server/mcp-leads.js`, and both are covered by `test/mcp.test.js`.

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
| `MCP_READ_TOKEN` | The three read tools. A write tool is not merely refused, it is never listed. |
| `MCP_WRITE_TOKEN` | Those three and the four writes. |
| `MCP_LOG_LEVEL` | `off`, `light` (default), `normal`, `verbose`. Light says every refusal and where it came from; verbose adds each call's arguments. Nothing ever logs a token. |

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

**claude.ai and the phone apps are not covered yet.** A custom connector is called from Anthropic's
cloud, and the dialog that adds one has nowhere to type a bearer token — it signs in with OAuth. So
this endpoint is usable today from Claude Code and anything like it, and making it a claude.ai
custom connector needs an OAuth flow in front of it (Plumb's `/authorize` and `/oauth/token` are
the pattern to copy). That is a later item, not this one.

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
