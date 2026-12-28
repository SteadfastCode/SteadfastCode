// RFC 7591 dynamic client registration (2026-12-27, SCS-011). The MCP specification expects an
// authorization server to offer this, and a client that cannot register may refuse to begin the
// flow at all rather than say why.
//
// Registration is open to anyone and grants NOTHING on its own. This server does not authenticate
// clients by client_id: what authorizes a connection is Daniel on the approval page, and what binds
// the code to the client that asked for it is PKCE. So a client_id is an identifier, not a
// credential, and handing one to an anonymous caller opens no door. Nothing is stored for it
// either — the id travels in the flow and ends up on the grant, which is all it is for.
import { makeLog } from '../../../server/mcp.js';
import { isAllowedRedirect, oauthReady, readFields } from '../../../server/mcp-oauth.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function onRequestPost({ request, env }) {
  const log = makeLog(env);
  if (!oauthReady(env)) {
    log('light', `registration refused: ${env?.MCP_OAUTH_KEY ? 'the INTAKE database is not bound' : 'MCP_OAUTH_KEY is not set'} (source: the deployment's variables)`);
    return json({ error: 'invalid_request', error_description: 'This deployment has no OAuth flow configured.' }, 503);
  }
  const body = await readFields(request);
  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u) => typeof u === 'string') : [];
  for (const uri of redirectUris) {
    if (!isAllowedRedirect(uri)) {
      log('light', `registration refused: ${uri} is not an https address (source: the client's redirect_uris)`);
      return json({ error: 'invalid_redirect_uri', error_description: `${uri} must be https.` }, 400);
    }
  }
  const clientId = `steadfast-${crypto.randomUUID()}`;
  log('light', `client registered: ${String(body.client_name ?? 'unnamed')} as ${clientId} (source: a registration request)`);
  return json({
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    // A public client: no secret is issued, and none is asked for at the token endpoint.
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    redirect_uris: redirectUris,
    client_name: typeof body.client_name === 'string' ? body.client_name : 'MCP client',
  }, 201);
}

// Said out loud rather than left to the static site, which would answer a probe with a page of HTML
// and tell a client checking for this endpoint that it is a website.
export const onRequestGet = () => json({ error: 'invalid_request', error_description: 'Register with POST.' }, 405);
