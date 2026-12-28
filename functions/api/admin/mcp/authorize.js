// The approval page (2026-12-27, SCS-011): where Daniel says yes to a connection, and the only
// step of the OAuth flow a person is at the keyboard for.
//
// It lives under /api/admin on purpose. That is the path Cloudflare Access already guards and the
// admin middleware checks again (functions/api/admin/_middleware.js), so the sign-in is the one
// Daniel already has for /admin — no new password for this, and nobody else can approve anything
// even though the connector dialog hands the address to a browser. The other half of the flow,
// /api/oauth/token, is deliberately outside Access: that one is called by Claude's servers.
//
// The middleware also refuses a POST whose Origin is not this site, which is what keeps a page
// somewhere else from walking Daniel's browser through an approval he did not read.
import { makeLog } from '../../../../server/mcp.js';
import {
  oauthReady, isAllowedRedirect, clientNameFor, issueCode, scopeFor, readFields, escapeHtml, htmlPage, CODE_TTL_S,
} from '../../../../server/mcp-oauth.js';

const CONNECTIONS = '/api/admin/mcp/connections';

const problem = (title, detail, status = 400) =>
  htmlPage(title, `<div class="card"><h1>${escapeHtml(title)}</h1><p>${detail}</p><p class="dim">Start the connection again from Claude if this was a mistake.</p></div>`, status);

/** The parameters of an authorization request, checked before anything is shown or stored. */
function readRequest(params) {
  const asked = {
    responseType: params.get('response_type') ?? '',
    redirectUri: params.get('redirect_uri') ?? '',
    challenge: params.get('code_challenge') ?? '',
    challengeMethod: params.get('code_challenge_method') ?? '',
    state: params.get('state') ?? '',
    clientId: params.get('client_id') ?? '',
  };
  if (!asked.redirectUri && !asked.challenge && !asked.responseType) return { empty: true, asked };
  if (asked.responseType !== 'code') return { problem: 'This server only answers response_type=code.', asked };
  if (asked.challengeMethod !== 'S256') return { problem: 'This server only accepts PKCE with code_challenge_method=S256.', asked };
  if (!asked.challenge || !asked.redirectUri) return { problem: 'An authorization request needs both code_challenge and redirect_uri.', asked };
  if (!isAllowedRedirect(asked.redirectUri)) return { problem: 'The address the code would be sent to is not https.', asked };
  return { ok: true, asked };
}

export async function onRequestGet({ request, env, data }) {
  const log = makeLog(env);
  if (!oauthReady(env)) return problem('No OAuth flow here', `This deployment has no <code>MCP_OAUTH_KEY</code> set, so there is nothing to sign in to. The fixed bearer tokens for Claude Code are unaffected.`, 503);

  const url = new URL(request.url);
  const read = readRequest(url.searchParams);
  if (read.empty) {
    return htmlPage('Connect a client', `<div class="card"><h1>Nothing to approve</h1>
<p>This page is the approval step of the connector sign-in. It opens by itself when you add
<code>https://steadfastcode.tech/api/mcp</code> as a custom connector in Claude and sign in.</p>
<p><a href="${CONNECTIONS}">The connections you have already approved →</a></p></div>`);
  }
  if (read.problem) {
    log('light', `approval page refused: ${read.problem} (source: the authorization request's query)`);
    return problem('That request cannot be approved', escapeHtml(read.problem));
  }

  const { asked } = read;
  const who = clientNameFor(asked.clientId);
  const host = new URL(asked.redirectUri).host;
  log('normal', `approval page served to ${data?.email ?? 'an admin'} for ${who}, sending to ${host} (source: an authorization request)`);
  return htmlPage('Connect a client', `<div class="card">
<h1>Connect ${escapeHtml(who)} to the leads board</h1>
<p>This lets <strong>${escapeHtml(who)}</strong> read the outreach board at <code>/admin/leads</code> —
the leads, what has been said to each one, and what is due. Nothing it can do deletes a lead or
sends mail or a message to anybody.</p>
<form method="post" action="/api/admin/mcp/authorize">
  <label class="check"><input type="checkbox" name="allow_write" value="1"> Let it write too — add a prospect, move a status, log what happened, set the next follow-up</label>
  <input type="hidden" name="redirect_uri" value="${escapeHtml(asked.redirectUri)}">
  <input type="hidden" name="code_challenge" value="${escapeHtml(asked.challenge)}">
  <input type="hidden" name="state" value="${escapeHtml(asked.state)}">
  <input type="hidden" name="client_id" value="${escapeHtml(asked.clientId)}">
  <p><button type="submit">Allow</button></p>
</form>
<p class="dim">Signed in as ${escapeHtml(data?.email ?? 'an admin')}. The code goes to <code>${escapeHtml(host)}</code>
and is good for ${Math.round(CODE_TTL_S / 60)} minutes. Only allow this if you started it yourself from Claude's connector setup.</p>
<p class="dim"><a href="${CONNECTIONS}">Connections you have approved before</a></p>
</div>`);
}

export async function onRequestPost({ request, env, data }) {
  const log = makeLog(env);
  if (!oauthReady(env)) return problem('No OAuth flow here', 'This deployment has no <code>MCP_OAUTH_KEY</code> set.', 503);

  const body = await readFields(request);
  const read = readRequest(new URLSearchParams({ response_type: 'code', code_challenge_method: 'S256', ...body }));
  if (!read.ok) {
    log('light', `approval refused: ${read.problem ?? 'the form came back without its fields'} (source: the approval form)`);
    return problem('That approval cannot be used', escapeHtml(read.problem ?? 'The form came back without the fields the flow started with.'));
  }

  const { asked } = read;
  const scope = scopeFor(body.allow_write === '1');
  const code = await issueCode(env, {
    clientId: asked.clientId,
    redirectUri: asked.redirectUri,
    codeChallenge: asked.challenge,
    scope,
    approvedBy: data?.email ?? '',
  }, Date.now(), log);

  const back = new URL(asked.redirectUri);
  back.searchParams.set('code', code);
  if (asked.state) back.searchParams.set('state', asked.state);
  return new Response(null, { status: 302, headers: { location: back.toString(), 'cache-control': 'no-store' } });
}
