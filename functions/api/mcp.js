// POST /api/mcp (2026-12-26, SCS-010): the Model Context Protocol endpoint, so a chat session can
// work the leads board without a browser. Streamable HTTP, stateless — one POST carries one
// JSON-RPC message and gets one answer back; there is no session and no event stream, because a
// Pages Function has no process to keep either in.
//
// This is the one admin surface that is NOT behind Cloudflare Access: a custom connector is
// called from Anthropic's cloud, which cannot sign in to Access. Its door is a bearer token
// instead — a fixed one, or an access token from the OAuth flow, whose approval page IS behind
// Access — and with neither configured the endpoint serves nothing at all.
//
//   MCP_READ_TOKEN   reads only — the leads' three reads and the documents' two
//   MCP_WRITE_TOKEN  reads and writes; no tool here deletes anything or sends anything to anyone
//   MCP_OAUTH_KEY    the OAuth flow's one secret (2026-12-27, SCS-011); unset, that flow is off
//   MCP_LOG_LEVEL    off | light | normal | verbose (default light), to the deployment's log
//
// Since SCS-011 a bearer here can also be an access token from the OAuth flow, which is how
// claude.ai and the phone apps connect: they have nowhere to type a token, so they sign in instead
// (server/mcp-oauth.js, and docs/mcp.md says how). The fixed tokens are tried first and are
// untouched by any of it, so Claude Code keeps working exactly as before.
//
// docs/mcp.md says how to point a client at it.

import { handle, makeLog, grantsFrom, toolsFor } from '../../server/mcp.js';
import { authenticateBearer, bearerFrom, oauthReady, resourceMetadataUrl } from '../../server/mcp-oauth.js';
import { leadTools } from '../../server/mcp-leads.js';
import { documentTools } from '../../server/mcp-documents.js';

/** Leads first (SCS-010), then the shared documents on a project (2026-12-28). */
export const TOOLS = [...leadTools, ...documentTools];

const SERVER_INFO = { name: 'steadfast-code', title: 'Steadfast Code', version: '1.0.0' };

const INSTRUCTIONS =
  'The admin tools for Steadfast Code (steadfastcode.tech), Daniel Ecker\'s web design and local SEO shop in Lititz, PA. ' +
  'Two parts. The outreach board: the leads Daniel is working, what has been said to each one and what is next. ' +
  'Read with steadfast_list_leads, steadfast_get_lead and steadfast_leads_due; write with steadfast_add_lead, ' +
  'steadfast_set_lead_status, steadfast_log_lead_touch and steadfast_set_lead_followup. ' +
  'And the shared documents on a client project, Markdown pages like a setup checklist that Daniel and the client both work through: ' +
  'read with steadfast_list_documents and steadfast_get_document; write with steadfast_add_document, steadfast_edit_document, ' +
  'steadfast_tick_document_task and steadfast_answer_document_question. A document\'s words belong to the client: use them for the work, and do not copy them anywhere public. ' +
  'Nothing here deletes a lead or a document, shares a draft with a client, or sends mail or a message — those stay on the admin pages.';

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

const rpcError = (code, message, status, headers) => json({ jsonrpc: '2.0', id: null, error: { code, message } }, status, headers);

/**
 * What the Authorization header opens: a fixed token first, then — if the OAuth flow is configured
 * — an access token the flow issued. A client that signed in is treated exactly like a token with
 * the same grants from here on, so there is one code path for the tools and one for the gate.
 */
async function admit(env, authorization, log) {
  const fixed = grantsFrom(env, authorization, log);
  if (fixed.state === 'granted') return { ...fixed, how: `the ${fixed.token} token` };
  if (!oauthReady(env)) return fixed;
  const bearer = bearerFrom(authorization);
  if (!bearer) return { state: fixed.state === 'unconfigured' ? 'refused' : fixed.state, grants: [], token: null };
  const grant = await authenticateBearer(env, bearer, Date.now(), log);
  if (!grant.ok) return { state: 'refused', grants: [], token: null, why: grant.reason };
  return { state: 'granted', grants: grant.grants, token: 'oauth', how: `${grant.clientName}'s connection (${grant.grantId})` };
}

export async function onRequestPost({ request, env }) {
  const log = makeLog(env);
  const oauth = oauthReady(env);
  const gate = await admit(env, request.headers.get('authorization'), log);
  // The 401 says where to sign in, so a client that has never been here can find the flow on its
  // own (RFC 9728). With no OAuth flow configured there is nowhere to point it, and saying so
  // would only send it down a road that dead-ends.
  const challenge = oauth
    ? `Bearer realm="steadfast-code", resource_metadata="${resourceMetadataUrl(new URL(request.url).origin)}"`
    : 'Bearer realm="steadfast-code"';
  if (gate.state === 'unconfigured') {
    log('light', 'refused with 503: no MCP_READ_TOKEN, no MCP_WRITE_TOKEN and no OAuth flow (source: the deployment\'s variables)');
    return rpcError(-32000, 'The MCP endpoint is not configured on this deployment.', 503);
  }
  if (gate.state === 'refused') {
    log('light', `refused with 401: the Authorization header ${request.headers.get('authorization') ? `did not match a token${gate.why ? ` and its connection is ${gate.why}` : ''}` : 'was missing'} (source: the request)`);
    return rpcError(-32001, 'Unauthorized.', 401, { 'www-authenticate': challenge });
  }
  if (!env.INTAKE) {
    log('light', 'refused with 503: the INTAKE database is not bound (source: the deployment\'s bindings)');
    return rpcError(-32002, 'The INTAKE database is not bound to this deployment.', 503);
  }

  const tools = TOOLS;
  log('normal', `${gate.how}: ${toolsFor(tools, gate.grants).length} of ${tools.length} tools in reach (source: the Authorization header)`);

  let body;
  try {
    body = await request.json();
  } catch (err) {
    return rpcError(-32700, `The body is not JSON: ${err.message}`, 400);
  }

  const answer = await handle(body, { tools, grants: gate.grants, env, log, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
  // Nothing to answer means the body held only notifications, which take no reply.
  if (answer === null) return new Response(null, { status: 202, headers: { 'cache-control': 'no-store' } });
  return json(answer);
}

// No event stream and no session to end: a stateless server answers on POST alone, and the
// protocol says to say so rather than leave a client waiting on a stream that never opens.
const notAllowed = () => rpcError(-32000, 'This endpoint speaks MCP over POST only.', 405, { allow: 'POST' });
export const onRequestGet = notAllowed;
export const onRequestDelete = notAllowed;
