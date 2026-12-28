// The connections page (2026-12-27, SCS-011): every client Daniel has approved for /api/mcp, what
// each one may do, when it was last used, and a button to sign it out. Behind Cloudflare Access
// like the rest of /api/admin, and plain HTML with one form per row — a tool, not a page.
//
// Signing one out is the revocation that needs no cooperation from the client: the access token
// stops working within the hour, the refresh token stops working at once, and the connector in
// Claude will ask to sign in again. To retire every connection at the same moment instead, change
// MCP_OAUTH_KEY on the Pages project — every stored hash was keyed with it.
import { makeLog } from '../../../../server/mcp.js';
import { oauthReady, listGrants, revokeGrant, readFields, escapeHtml, htmlPage } from '../../../../server/mcp-oauth.js';

const HERE = '/api/admin/mcp/connections';

const when = (iso) => (iso ? `${escapeHtml(String(iso).slice(0, 10))} at ${escapeHtml(String(iso).slice(11, 16))} UTC` : 'never');

function row(grant) {
  const may = grant.scope.includes('write') ? 'reads and writes' : 'reads only';
  const state = grant.revokedAt
    ? `<p class="dim">Signed out ${when(grant.revokedAt)}${grant.revokedReason === 'refresh_reuse' ? ' — a retired refresh token was presented again, which is why' : ''}.</p>`
    : grant.active
      ? `<form method="post" action="${HERE}"><input type="hidden" name="revoke" value="${escapeHtml(grant.id)}"><button class="quiet" type="submit">Sign this one out</button></form>`
      : '<p class="dim">Ran out; it has to sign in again.</p>';
  return `<div class="card">
<h2>${escapeHtml(grant.clientName)}</h2>
<p class="dim">${escapeHtml(may)} · approved ${when(grant.issuedAt)} by ${escapeHtml(grant.approvedBy || 'nobody named')}</p>
<p class="dim">used ${grant.useCount} ${grant.useCount === 1 ? 'time' : 'times'}, last ${when(grant.lastUsedAt)}${grant.refreshedAt ? ` · refreshed ${when(grant.refreshedAt)}` : ''}</p>
${state}
</div>`;
}

async function page(env, note = '') {
  const grants = await listGrants(env);
  const live = grants.filter((g) => !g.revokedAt && g.active);
  return htmlPage('Connections', `<h1>Connections to the leads board</h1>
<p>Every client that has signed in through <a href="/api/admin/mcp/authorize">the connector flow</a>,
newest first. ${live.length} of ${grants.length} can still be used. The fixed bearer tokens Claude
Code uses are not listed here: those are set on the Pages project, not approved on a page.</p>
${note ? `<p>${escapeHtml(note)}</p>` : ''}
${grants.length ? grants.map(row).join('\n') : '<div class="card"><p>Nothing has been approved yet.</p></div>'}`);
}

export async function onRequestGet({ env }) {
  if (!oauthReady(env)) {
    return htmlPage('Connections', '<div class="card"><h1>No OAuth flow here</h1><p>This deployment has no <code>MCP_OAUTH_KEY</code> set, so no client can sign in and there is nothing to list.</p></div>', 503);
  }
  return page(env);
}

export async function onRequestPost({ request, env, data }) {
  const log = makeLog(env);
  if (!oauthReady(env)) return htmlPage('Connections', '<div class="card"><h1>No OAuth flow here</h1></div>', 503);
  const body = await readFields(request);
  if (!body.revoke) return page(env, 'Nothing was named to sign out.');
  const revoked = await revokeGrant(env, body.revoke, 'daniel', Date.now(), log);
  log('light', `${revoked ? 'signed out' : 'nothing to sign out for'} ${body.revoke} (source: the connections page, ${data?.email ?? 'an admin'})`);
  return page(env, revoked ? 'Signed out. That client has to sign in again before it can read anything.' : 'That connection was already signed out.');
}
