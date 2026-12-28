// POST /api/oauth/revoke (2026-12-27, SCS-011). RFC 7009: Claude calls this when a connector is
// removed, and either of the connection's two tokens names it. The answer is always 200 — the RFC
// says an unknown token is not an error, and saying otherwise would turn this into a way to ask
// whether a token exists.
import { makeLog } from '../../../server/mcp.js';
import { oauthReady, readFields, revokeByToken } from '../../../server/mcp-oauth.js';

const done = (status = 200) => new Response(null, { status, headers: { 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });

export async function onRequestPost({ request, env }) {
  const log = makeLog(env);
  if (!oauthReady(env)) {
    log('light', 'revocation ignored: the OAuth flow is not configured on this deployment (source: the deployment\'s variables)');
    return done();
  }
  const body = await readFields(request);
  if (body.token) await revokeByToken(env, body.token, Date.now(), log);
  return done();
}

export const onRequestGet = () => new Response(JSON.stringify({ error: 'invalid_request', error_description: 'Revoke with POST.' }), { status: 405, headers: { 'content-type': 'application/json' } });
