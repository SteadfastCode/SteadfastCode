// The OAuth discovery documents (2026-12-27, SCS-011). When the connector URL is pasted into
// claude.ai, the first thing its servers do is ask this site where to sign in. RFC 9728's
// protected-resource document says which authorization server guards /api/mcp; RFC 8414's
// authorization-server document says where /authorize and the token endpoint are.
//
// One catch-all rather than four files, because a client may ask for either document with the
// resource's path appended (RFC 8414 §3.1, RFC 9728 §3.1): /.well-known/oauth-protected-resource
// and /.well-known/oauth-protected-resource/api/mcp are the same document. Anything else under
// /.well-known falls through to the static site, so this only ever answers for what it publishes.
//
// With MCP_OAUTH_KEY unset, or the INTAKE database unbound, nothing is published at all: a client
// that cannot be told where to sign in never starts a flow that could not have finished.
import { makeLog } from '../../server/mcp.js';
import { authorizationServerMetadata, protectedResourceMetadata, oauthReady } from '../../server/mcp-oauth.js';

const json = (body) => new Response(JSON.stringify(body, null, 2), {
  headers: {
    'content-type': 'application/json',
    // Claude's servers fetch this cross-origin; the documents are public by design.
    'access-control-allow-origin': '*',
    'cache-control': 'public, max-age=300',
  },
});

export async function onRequestGet(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/\.well-known\//, '');
  const log = makeLog(env);
  const base = url.origin;

  const wanted = path.split('/')[0];
  const known = wanted === 'oauth-authorization-server' || wanted === 'oauth-protected-resource' || wanted === 'openid-configuration';
  if (!known) return next();

  if (!oauthReady(env)) {
    log('light', `${path} not published: ${env?.MCP_OAUTH_KEY ? 'the INTAKE database is not bound' : 'MCP_OAUTH_KEY is not set'} (source: the deployment's variables)`);
    return new Response(JSON.stringify({ error: 'not_configured' }), { status: 404, headers: { 'content-type': 'application/json' } });
  }

  log('normal', `${path} served (source: a discovery probe from ${request.headers.get('user-agent') || 'an unnamed client'})`);
  // A strict OpenID client ignores what it does not recognise, and serving the same document saves
  // a round trip for the several clients that probe this path before the RFC 8414 one.
  if (wanted === 'oauth-protected-resource') return json(protectedResourceMetadata(base));
  return json(authorizationServerMetadata(base));
}

// A client that probes with HEAD before it fetches gets the same answer, minus the body, rather
// than the 405 an unexported method would give it.
export const onRequestHead = onRequestGet;
