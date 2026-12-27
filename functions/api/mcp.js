// POST /api/mcp (2026-12-26, SCS-010): the Model Context Protocol endpoint, so a chat session can
// work the leads board without a browser. Streamable HTTP, stateless — one POST carries one
// JSON-RPC message and gets one answer back; there is no session and no event stream, because a
// Pages Function has no process to keep either in.
//
// This is the one admin surface that is NOT behind Cloudflare Access: a custom connector is
// called from Anthropic's cloud, which cannot sign in to Access. Its door is the bearer token
// instead, and with no token set the endpoint serves nothing at all (server/mcp.js, grantsFrom).
//
//   MCP_READ_TOKEN   reads only — the seven tools' three reads
//   MCP_WRITE_TOKEN  reads and writes; no tool here deletes anything or sends anything to anyone
//   MCP_LOG_LEVEL    off | light | normal | verbose (default light), to the deployment's log
//
// docs/mcp.md says how to point a client at it.

import { handle, makeLog, grantsFrom, toolsFor } from '../../server/mcp.js';
import { leadTools } from '../../server/mcp-leads.js';

const SERVER_INFO = { name: 'steadfast-code', title: 'Steadfast Code', version: '1.0.0' };

const INSTRUCTIONS =
  'The admin tools for Steadfast Code (steadfastcode.tech), Daniel Ecker\'s web design and local SEO shop in Lititz, PA. ' +
  'This part is the outreach board: the leads Daniel is working, what has been said to each one and what is next. ' +
  'Read with steadfast_list_leads, steadfast_get_lead and steadfast_leads_due; write with steadfast_add_lead, ' +
  'steadfast_set_lead_status, steadfast_log_lead_touch and steadfast_set_lead_followup. ' +
  'Nothing here deletes a lead or sends mail or a message — those stay on the board at /admin/leads.';

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

const rpcError = (code, message, status, headers) => json({ jsonrpc: '2.0', id: null, error: { code, message } }, status, headers);

export async function onRequestPost({ request, env }) {
  const log = makeLog(env);
  const gate = grantsFrom(env, request.headers.get('authorization'), log);
  if (gate.state === 'unconfigured') {
    log('light', 'refused with 503: neither MCP_READ_TOKEN nor MCP_WRITE_TOKEN is set (source: the deployment\'s variables)');
    return rpcError(-32000, 'The MCP endpoint is not configured on this deployment.', 503);
  }
  if (gate.state === 'refused') {
    log('light', `refused with 401: the Authorization header ${request.headers.get('authorization') ? 'did not match a token' : 'was missing'} (source: the request)`);
    return rpcError(-32001, 'Unauthorized.', 401, { 'www-authenticate': 'Bearer realm="steadfast-code"' });
  }
  if (!env.INTAKE) {
    log('light', 'refused with 503: the INTAKE database is not bound (source: the deployment\'s bindings)');
    return rpcError(-32002, 'The INTAKE database is not bound to this deployment.', 503);
  }

  const tools = leadTools;
  log('normal', `${gate.token} token: ${toolsFor(tools, gate.grants).length} of ${tools.length} tools in reach (source: the Authorization header)`);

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
