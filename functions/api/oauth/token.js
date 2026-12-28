// POST /api/oauth/token (2026-12-27, SCS-011): the exchange at the end of the flow, and the
// refresh after it. Reachable by Claude's servers, which is the whole point — the approval page
// is behind Cloudflare Access because only Daniel may approve, and this endpoint is not, because
// the client that holds the code is a machine in Anthropic's cloud with nobody at the keyboard.
//
// What stands in for a client secret is PKCE: the code only exchanges for tokens when the caller
// can produce the verifier whose SHA-256 is the challenge the flow began with. Every refusal here
// is the same `invalid_grant`, so none of this is an oracle for which part was wrong.
import { makeLog } from '../../../server/mcp.js';
import { oauthReady, readFields, redeemCode, issueGrant, rotateGrant } from '../../../server/mcp-oauth.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', pragma: 'no-cache', 'access-control-allow-origin': '*' },
});

const tokenResponse = (tokens) => json({
  access_token: tokens.accessToken,
  token_type: 'Bearer',
  expires_in: tokens.expiresIn,
  refresh_token: tokens.refreshToken,
  scope: tokens.scope,
});

export async function onRequestPost({ request, env }) {
  const log = makeLog(env);
  if (!oauthReady(env)) {
    log('light', `token refused: ${env?.MCP_OAUTH_KEY ? 'the INTAKE database is not bound' : 'MCP_OAUTH_KEY is not set'} (source: the deployment's variables)`);
    return json({ error: 'invalid_request', error_description: 'This deployment has no OAuth flow configured.' }, 503);
  }
  const body = await readFields(request);
  const grantType = String(body.grant_type ?? '');

  if (grantType === 'refresh_token') {
    if (!body.refresh_token) return json({ error: 'invalid_request', error_description: 'refresh_token is missing.' }, 400);
    const rotated = await rotateGrant(env, body.refresh_token, Date.now(), log);
    if (!rotated.ok) return json({ error: 'invalid_grant', error_description: `The refresh token is ${rotated.reason === 'reuse' ? 'retired, and the connection it belonged to is now revoked' : rotated.reason}.` }, 400);
    return tokenResponse(rotated.tokens);
  }

  if (grantType !== 'authorization_code') {
    log('light', `token refused: grant_type "${grantType}" is not one this server issues (source: the request)`);
    return json({ error: 'unsupported_grant_type' }, 400);
  }
  if (!body.code || !body.code_verifier) return json({ error: 'invalid_request', error_description: 'code and code_verifier are both required.' }, 400);

  const now = Date.now();
  const redeemed = await redeemCode(env, { code: body.code, codeVerifier: body.code_verifier, redirectUri: body.redirect_uri }, now, log);
  if (!redeemed.ok) return json({ error: 'invalid_grant', error_description: 'That authorization code cannot be exchanged.' }, 400);

  const tokens = await issueGrant(env, {
    clientId: redeemed.code.client_id || body.client_id || '',
    scope: redeemed.code.scope,
    approvedBy: redeemed.code.approved_by,
    approvedFrom: '',
  }, now, log);
  return tokenResponse(tokens);
}

export const onRequestGet = () => json({ error: 'invalid_request', error_description: 'Exchange a code with POST.' }, 405);
