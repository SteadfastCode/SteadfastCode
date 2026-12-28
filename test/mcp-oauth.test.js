// OAuth sign-in for the MCP endpoint (2026-12-27, SCS-011). The flow is walked end to end against
// a stand-in database — discovery, registration, the approval page, the exchange, a refresh — and
// then the five things the item named: a wrong code, a reused code, a wrong redirect address, an
// expired token, a revoked connection, and a read-only grant that never sees a write tool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  challengeFor, oauthReady, isAllowedRedirect, clientNameFor, grantsFromScope, scopeFor,
  authorizationServerMetadata, protectedResourceMetadata, escapeHtml, ACCESS_TTL_S,
} from '../server/mcp-oauth.js';
import * as discovery from '../functions/.well-known/[[path]].js';
import * as register from '../functions/api/oauth/register.js';
import * as token from '../functions/api/oauth/token.js';
import * as revoke from '../functions/api/oauth/revoke.js';
import * as authorize from '../functions/api/admin/mcp/authorize.js';
import * as connections from '../functions/api/admin/mcp/connections.js';
import * as mcp from '../functions/api/mcp.js';
import { onRequest as adminMiddleware } from '../functions/api/admin/_middleware.js';

const KEY = 'oauth-hmac-key-0123456789abcdef';
const WRITE_TOKEN = 'read-write-0123456789abcdefghij';
const VERIFIER = 'a-verifier-long-enough-to-be-real-0123456789';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const DANIEL = 'daniel@steadfastcode.tech';

/**
 * A stand-in for the INTAKE binding, in the same spirit as test/mcp.test.js: the two tables the
 * OAuth flow writes, and only the statements it sends. An unknown statement throws, so a new query
 * shape shows up as a failing test rather than a quiet pass.
 */
function fakeIntake() {
  const tables = { mcp_auth_codes: [], mcp_grants: [] };
  function exec(sql, params) {
    const s = sql.replace(/\s+/g, ' ').trim();
    let m;
    if ((m = s.match(/^INSERT INTO (\w+) \(([^)]+)\) VALUES \((.+)\)$/))) {
      const cols = m[2].split(',').map((c) => c.trim());
      const vals = m[3].split(',').map((x) => x.trim());
      let pi = 0;
      const row = {};
      cols.forEach((c, i) => { row[c] = vals[i] === '?' ? params[pi++] : Number(vals[i]); });
      tables[m[1]].push(row);
      return { results: [], meta: { changes: 1 } };
    }
    if (s === 'DELETE FROM mcp_auth_codes WHERE code_hash = ?') {
      const before = tables.mcp_auth_codes.length;
      tables.mcp_auth_codes = tables.mcp_auth_codes.filter((r) => r.code_hash !== params[0]);
      return { results: [], meta: { changes: before - tables.mcp_auth_codes.length } };
    }
    if (s === 'DELETE FROM mcp_auth_codes WHERE expires_at < ?') {
      tables.mcp_auth_codes = tables.mcp_auth_codes.filter((r) => r.expires_at >= params[0]);
      return { results: [], meta: { changes: 0 } };
    }
    if (s === 'SELECT * FROM mcp_auth_codes WHERE code_hash = ?') return { results: tables.mcp_auth_codes.filter((r) => r.code_hash === params[0]) };
    if (s === 'SELECT * FROM mcp_grants WHERE access_hash = ?') return { results: tables.mcp_grants.filter((r) => r.access_hash === params[0]) };
    if (s === 'SELECT * FROM mcp_grants WHERE refresh_hash = ?') return { results: tables.mcp_grants.filter((r) => r.refresh_hash === params[0]) };
    if (s === 'SELECT * FROM mcp_grants WHERE previous_refresh_hash = ?') return { results: tables.mcp_grants.filter((r) => r.previous_refresh_hash && r.previous_refresh_hash === params[0]) };
    if (s === 'SELECT * FROM mcp_grants WHERE access_hash = ? OR refresh_hash = ?') return { results: tables.mcp_grants.filter((r) => r.access_hash === params[0] || r.refresh_hash === params[1]) };
    if (s === 'SELECT * FROM mcp_grants ORDER BY issued_at DESC') return { results: [...tables.mcp_grants].sort((a, b) => String(b.issued_at).localeCompare(String(a.issued_at))) };
    if (s === 'UPDATE mcp_grants SET access_hash = ?, access_expires_at = ?, refresh_hash = ?, previous_refresh_hash = ?, refresh_expires_at = ?, refreshed_at = ? WHERE id = ? AND refresh_hash = ? AND revoked_at IS NULL') {
      const row = tables.mcp_grants.find((r) => r.id === params[6] && r.refresh_hash === params[7] && !r.revoked_at);
      if (!row) return { results: [], meta: { changes: 0 } };
      Object.assign(row, { access_hash: params[0], access_expires_at: params[1], refresh_hash: params[2], previous_refresh_hash: params[3], refresh_expires_at: params[4], refreshed_at: params[5] });
      return { results: [], meta: { changes: 1 } };
    }
    if (s === 'UPDATE mcp_grants SET revoked_at = ?, revoked_reason = ? WHERE id = ? AND revoked_at IS NULL') {
      const row = tables.mcp_grants.find((r) => r.id === params[2] && !r.revoked_at);
      if (!row) return { results: [], meta: { changes: 0 } };
      Object.assign(row, { revoked_at: params[0], revoked_reason: params[1] });
      return { results: [], meta: { changes: 1 } };
    }
    if (s === 'UPDATE mcp_grants SET last_used_at = ?, use_count = use_count + 1 WHERE id = ?') {
      const row = tables.mcp_grants.find((r) => r.id === params[1]);
      if (row) Object.assign(row, { last_used_at: params[0], use_count: (row.use_count ?? 0) + 1 });
      return { results: [], meta: { changes: row ? 1 : 0 } };
    }
    throw new Error(`the fake D1 does not know: ${s}`);
  }
  const bound = (sql, params) => ({
    all: async () => exec(sql, params),
    first: async () => exec(sql, params).results[0] ?? null,
    run: async () => exec(sql, params),
  });
  return { prepare: (sql) => ({ ...bound(sql, []), bind: (...params) => bound(sql, params) }), get tables() { return tables; } };
}

const envWith = (over = {}) => ({ INTAKE: fakeIntake(), MCP_OAUTH_KEY: KEY, MCP_LOG_LEVEL: 'off', ...over });

const form = (url, fields) => new Request(url, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://steadfastcode.tech' },
  body: new URLSearchParams(fields).toString(),
});

/** The approval page's half: approve, and read the code out of the redirect it sends back. */
async function approve(env, { write = false, clientId = 'https://claude.ai/oauth/client', redirect = REDIRECT, state = 'st-1' } = {}) {
  const challenge = await challengeFor(VERIFIER);
  const res = await authorize.onRequestPost({
    request: form('https://steadfastcode.tech/api/admin/mcp/authorize', { redirect_uri: redirect, code_challenge: challenge, state, client_id: clientId, ...(write ? { allow_write: '1' } : {}) }),
    env,
    data: { email: DANIEL },
  });
  if (res.status !== 302) return { status: res.status, body: await res.text() };
  const back = new URL(res.headers.get('location'));
  return { status: 302, code: back.searchParams.get('code'), state: back.searchParams.get('state'), to: back.origin + back.pathname };
}

/** The token endpoint's half. */
async function exchange(env, fields) {
  const res = await token.onRequestPost({ request: form('https://steadfastcode.tech/api/oauth/token', fields), env });
  return { status: res.status, body: await res.json() };
}

async function signIn(env, options = {}) {
  const { code } = await approve(env, options);
  const { body } = await exchange(env, { grant_type: 'authorization_code', code, code_verifier: VERIFIER, redirect_uri: options.redirect ?? REDIRECT });
  return body;
}

const rpc = async (env, message, bearer) => {
  const res = await mcp.onRequestPost({
    request: new Request('https://steadfastcode.tech/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(message),
    }),
    env,
  });
  return { status: res.status, headers: res.headers, body: res.status === 202 ? null : await res.json() };
};
const toolList = (env, bearer) => rpc(env, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, bearer);

// ---------------------------------------------------------------- discovery

test('the two discovery documents say where to sign in, with or without the resource path', async () => {
  const env = envWith();
  for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp']) {
    const res = await discovery.onRequestGet({ request: new Request(`https://steadfastcode.tech${path}`), env, next: async () => new Response('static', { status: 404 }) });
    assert.equal(res.status, 200, path);
    const body = await res.json();
    assert.equal(body.resource, 'https://steadfastcode.tech/api/mcp');
    assert.deepEqual(body.authorization_servers, ['https://steadfastcode.tech']);
  }
  const server = await (await discovery.onRequestGet({ request: new Request('https://steadfastcode.tech/.well-known/oauth-authorization-server/api/mcp'), env, next: async () => new Response('static') })).json();
  assert.equal(server.issuer, 'https://steadfastcode.tech');
  assert.equal(server.authorization_endpoint, 'https://steadfastcode.tech/api/admin/mcp/authorize', 'approving is behind Cloudflare Access');
  assert.equal(server.token_endpoint, 'https://steadfastcode.tech/api/oauth/token', 'the exchange is not');
  assert.deepEqual(server.code_challenge_methods_supported, ['S256'], 'PKCE, and only the hashed form');
  assert.deepEqual(server.token_endpoint_auth_methods_supported, ['none'], 'a public client with no secret');
  assert.equal(server.client_id_metadata_document_supported, true);
  // Anything else under /.well-known is the static site's, not ours.
  const other = await discovery.onRequestGet({ request: new Request('https://steadfastcode.tech/.well-known/security.txt'), env, next: async () => new Response('static', { status: 404 }) });
  assert.equal(await other.text(), 'static');
});

test('with no key set nothing is published, the flow refuses, and the fixed tokens still work', async () => {
  const env = envWith({ MCP_OAUTH_KEY: '', MCP_WRITE_TOKEN: WRITE_TOKEN });
  assert.equal(oauthReady(env), false);
  const probe = await discovery.onRequestGet({ request: new Request('https://steadfastcode.tech/.well-known/oauth-protected-resource'), env, next: async () => new Response('static') });
  assert.equal(probe.status, 404, 'a client is not pointed at a flow that cannot finish');
  assert.equal((await exchange(env, { grant_type: 'authorization_code', code: 'x', code_verifier: VERIFIER })).status, 503);
  assert.equal((await register.onRequestPost({ request: form('https://steadfastcode.tech/api/oauth/register', {}), env })).status, 503);
  const refused = await toolList(env, 'nope');
  assert.equal(refused.status, 401);
  assert.equal(refused.headers.get('www-authenticate'), 'Bearer realm="steadfast-code"', 'nowhere to point it');
  assert.equal((await toolList(env, WRITE_TOKEN)).body.result.tools.length, 13, 'Claude Code is unaffected');
});

test('a key too short to be real leaves the flow off', () => {
  assert.equal(oauthReady({ MCP_OAUTH_KEY: 'short', INTAKE: {} }), false);
  assert.equal(oauthReady({ MCP_OAUTH_KEY: KEY }), false, 'and so does an unbound database');
  assert.equal(oauthReady({ MCP_OAUTH_KEY: KEY, INTAKE: {} }), true);
});

// ---------------------------------------------------------------- the flow

test('registration hands out an identifier, never a credential, and only for https', async () => {
  const env = envWith();
  const res = await register.onRequestPost({ request: new Request('https://steadfastcode.tech/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [REDIRECT] }) }), env });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.match(body.client_id, /^steadfast-/);
  assert.equal(body.token_endpoint_auth_method, 'none');
  assert.equal(body.client_secret, undefined, 'no secret is issued, so none can leak');
  const bad = await register.onRequestPost({ request: new Request('https://steadfastcode.tech/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['http://somewhere.example/cb'] }) }), env });
  assert.equal(bad.status, 400);
});

test('the approval page names the client, where the code goes, and who is signed in', async () => {
  const env = envWith();
  const challenge = await challengeFor(VERIFIER);
  const url = `https://steadfastcode.tech/api/admin/mcp/authorize?response_type=code&code_challenge_method=S256&code_challenge=${challenge}&redirect_uri=${encodeURIComponent(REDIRECT)}&state=st-1&client_id=https%3A%2F%2Fclaude.ai%2Foauth%2Fclient`;
  const res = await authorize.onRequestGet({ request: new Request(url), env, data: { email: DANIEL } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  const html = await res.text();
  assert.match(html, /Connect Claude to the leads board/);
  assert.match(html, /claude\.ai/, 'it says where the code is going');
  assert.match(html, new RegExp(DANIEL.replace('.', '\\.')), 'and who is approving it');
  assert.match(html, /name="allow_write"/, 'read only unless the box is ticked');
  assert.match(html, new RegExp(`value="${challenge}"`), 'the challenge is carried through the form');
  assert.doesNotMatch(html, /<script|https:\/\/(?!steadfastcode|claude)/, 'no script and nothing from a third party');
});

test('an authorization request this server cannot honour is refused on the page, not after', async () => {
  const env = envWith();
  const challenge = await challengeFor(VERIFIER);
  const ask = (params) => authorize.onRequestGet({ request: new Request(`https://steadfastcode.tech/api/admin/mcp/authorize?${new URLSearchParams({ response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge, redirect_uri: REDIRECT, ...params })}`), env, data: { email: DANIEL } });
  assert.equal((await ask({ response_type: 'token' })).status, 400, 'no implicit flow');
  assert.equal((await ask({ code_challenge_method: 'plain' })).status, 400, 'no unhashed PKCE');
  assert.equal((await ask({ code_challenge: '' })).status, 400, 'no PKCE at all');
  assert.equal((await ask({ redirect_uri: 'http://somewhere.example/cb' })).status, 400, 'a wrong redirect address');
  assert.equal((await ask({ redirect_uri: 'javascript:alert(1)' })).status, 400);
  // With no parameters at all it is a person who wandered in, not a client: no page to approve.
  const bare = await authorize.onRequestGet({ request: new Request('https://steadfastcode.tech/api/admin/mcp/authorize'), env, data: { email: DANIEL } });
  assert.equal(bare.status, 200);
  assert.match(await bare.text(), /Nothing to approve/);
});

test('approving sends a code back with the state, and the code exchanges once for a pair of tokens', async () => {
  const env = envWith();
  const approved = await approve(env);
  assert.equal(approved.status, 302);
  assert.equal(approved.to, REDIRECT);
  assert.equal(approved.state, 'st-1', 'the client gets its state back');
  assert.ok(approved.code);
  const { status, body } = await exchange(env, { grant_type: 'authorization_code', code: approved.code, code_verifier: VERIFIER, redirect_uri: REDIRECT });
  assert.equal(status, 200);
  assert.match(body.access_token, /^sca_/);
  assert.match(body.refresh_token, /^scr_/);
  assert.equal(body.token_type, 'Bearer');
  assert.equal(body.expires_in, ACCESS_TTL_S);
  assert.equal(body.scope, 'read');
  // Nothing readable is kept: the database holds hashes, and neither token appears in it.
  const stored = JSON.stringify(env.INTAKE.tables);
  assert.ok(!stored.includes(body.access_token) && !stored.includes(body.refresh_token), 'tokens are stored hashed');
  assert.equal(env.INTAKE.tables.mcp_auth_codes.length, 0, 'the code is spent');
});

test('a wrong code, a reused code, a wrong verifier and a wrong redirect address are all invalid_grant', async () => {
  const env = envWith();
  const mine = await approve(env);

  const unknown = await exchange(env, { grant_type: 'authorization_code', code: 'not-a-code', code_verifier: VERIFIER, redirect_uri: REDIRECT });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.error, 'invalid_grant');

  const first = await exchange(env, { grant_type: 'authorization_code', code: mine.code, code_verifier: VERIFIER, redirect_uri: REDIRECT });
  assert.equal(first.status, 200);
  const again = await exchange(env, { grant_type: 'authorization_code', code: mine.code, code_verifier: VERIFIER, redirect_uri: REDIRECT });
  assert.equal(again.body.error, 'invalid_grant', 'a code is good once');
  assert.equal(env.INTAKE.tables.mcp_grants.length, 1, 'and the replay minted nothing');

  // A code presented with someone else's verifier is spent, not retried: whoever stole it has
  // burned it for the client that legitimately started the flow, which then signs in again.
  const stolen = await approve(env);
  const wrongVerifier = await exchange(env, { grant_type: 'authorization_code', code: stolen.code, code_verifier: 'a-different-verifier-entirely-0123456789', redirect_uri: REDIRECT });
  assert.equal(wrongVerifier.body.error, 'invalid_grant');
  assert.equal((await exchange(env, { grant_type: 'authorization_code', code: stolen.code, code_verifier: VERIFIER, redirect_uri: REDIRECT })).body.error, 'invalid_grant');

  const elsewhere = await approve(env);
  const wrongRedirect = await exchange(env, { grant_type: 'authorization_code', code: elsewhere.code, code_verifier: VERIFIER, redirect_uri: 'https://elsewhere.example/cb' });
  assert.equal(wrongRedirect.body.error, 'invalid_grant', 'the exchange has to name the same address the code went to');

  assert.equal((await exchange(env, { grant_type: 'password', username: 'daniel' })).body.error, 'unsupported_grant_type');
  assert.equal((await exchange(env, { grant_type: 'authorization_code', code: 'x' })).body.error, 'invalid_request', 'no PKCE verifier, no exchange');
});

test('an expired code is refused, and an expired access token asks the client to refresh', async () => {
  const env = envWith();
  const stale = await approve(env);
  for (const row of env.INTAKE.tables.mcp_auth_codes) row.expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await exchange(env, { grant_type: 'authorization_code', code: stale.code, code_verifier: VERIFIER, redirect_uri: REDIRECT })).body.error, 'invalid_grant');

  const tokens = await signIn(env);
  assert.equal((await toolList(env, tokens.access_token)).status, 200);
  for (const row of env.INTAKE.tables.mcp_grants) row.access_expires_at = new Date(Date.now() - 1000).toISOString();
  const expired = await toolList(env, tokens.access_token);
  assert.equal(expired.status, 401);
  assert.match(expired.headers.get('www-authenticate'), /resource_metadata="https:\/\/steadfastcode\.tech\/\.well-known\/oauth-protected-resource\/api\/mcp"/);
  // The refresh token outlives the access token, which is the point of having two.
  const refreshed = await exchange(env, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
  assert.equal(refreshed.status, 200);
  assert.notEqual(refreshed.body.access_token, tokens.access_token);
  assert.equal((await toolList(env, refreshed.body.access_token)).status, 200);
  assert.equal((await toolList(env, tokens.access_token)).status, 401, 'the old access token died with the refresh');
});

test('a retired refresh token presented again revokes the whole connection', async () => {
  const env = envWith();
  const tokens = await signIn(env);
  const rotated = await exchange(env, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
  assert.equal(rotated.status, 200);
  const reuse = await exchange(env, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
  assert.equal(reuse.body.error, 'invalid_grant');
  assert.match(reuse.body.error_description, /revoked/);
  assert.equal((await toolList(env, rotated.body.access_token)).status, 401, 'the honest client is signed out too, on purpose');
  assert.equal(env.INTAKE.tables.mcp_grants[0].revoked_reason, 'refresh_reuse');
  assert.equal((await exchange(env, { grant_type: 'refresh_token', refresh_token: rotated.body.refresh_token })).body.error, 'invalid_grant');
});

// ---------------------------------------------------------------- what a connection may do

test('a read-only connection never sees a write tool, and is refused one by name if it guesses', async () => {
  const env = envWith();
  const readOnly = await signIn(env);
  assert.equal(readOnly.scope, 'read');
  const tools = (await toolList(env, readOnly.access_token)).body.result.tools;
  assert.deepEqual(tools.map((t) => t.name), ['steadfast_list_leads', 'steadfast_get_lead', 'steadfast_leads_due', 'steadfast_list_documents', 'steadfast_get_document']);
  const refused = await rpc(env, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'steadfast_add_lead', arguments: { business: 'Somewhere' } } }, readOnly.access_token);
  assert.match(refused.body.error.message, /needs the write grant/);
  assert.equal(env.INTAKE.tables.mcp_grants.length, 1);
});

test('ticking the box on the approval page is what makes a connection able to write', async () => {
  const env = envWith();
  const both = await signIn(env, { write: true });
  assert.equal(both.scope, 'read write');
  const tools = (await toolList(env, both.access_token)).body.result.tools;
  assert.equal(tools.length, 13);
  assert.deepEqual(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name), ['steadfast_add_lead', 'steadfast_set_lead_status', 'steadfast_log_lead_touch', 'steadfast_set_lead_followup', 'steadfast_add_document', 'steadfast_edit_document', 'steadfast_tick_document_task', 'steadfast_answer_document_question']);
  assert.deepEqual(grantsFromScope('read'), ['read']);
  assert.deepEqual(grantsFromScope('read write'), ['read', 'write']);
  assert.deepEqual(grantsFromScope('read write admin everything'), ['read', 'write'], 'a word this server does not know grants nothing');
  assert.equal(scopeFor(false), 'read');
});

test('only an admin reaches the approval page at all: it is under /api/admin, where Access is', async () => {
  // The same door as every other admin route (functions/api/admin/_middleware.js), which is the
  // point of putting the page there: the sign-in is the one Daniel already has, and a browser that
  // followed the connector's link without it never reaches the form.
  const env = { ...envWith(), ADMIN_EMAILS: DANIEL, DEV_EMAIL: DANIEL };
  const through = (url, init, over = {}) => adminMiddleware({ request: new Request(url, init), env: { ...env, ...over }, data: {}, next: async () => new Response('the form') });
  assert.equal((await through('https://steadfastcode.tech/api/admin/mcp/authorize?response_type=code')).status, 401, 'no Access token, no page');
  assert.equal((await through('http://localhost/api/admin/mcp/authorize?response_type=code')).status, 200, 'signed in as an admin');
  assert.equal((await through('http://localhost/api/admin/mcp/authorize', {}, { DEV_EMAIL: 'someone@else.com' })).status, 401, 'signed in as somebody else');
  // And an approval cannot be posted from a page somewhere else, which is what would let a stranger
  // walk Daniel's own browser through a connection he never read.
  assert.equal((await through('http://localhost/api/admin/mcp/authorize', { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await through('http://localhost/api/admin/mcp/authorize', { method: 'POST', headers: { origin: 'http://localhost' } })).status, 200);
});

// ---------------------------------------------------------------- revoking

test('Daniel can sign a connection out from the connections page, and it stops working at once', async () => {
  const env = envWith();
  const tokens = await signIn(env, { write: true });
  assert.equal((await toolList(env, tokens.access_token)).status, 200);

  const page = await (await connections.onRequestGet({ env })).text();
  assert.match(page, /Claude/);
  assert.match(page, /reads and writes/);
  assert.match(page, new RegExp(DANIEL.replace('.', '\\.')));

  const id = env.INTAKE.tables.mcp_grants[0].id;
  const after = await connections.onRequestPost({ request: form('https://steadfastcode.tech/api/admin/mcp/connections', { revoke: id }), env, data: { email: DANIEL } });
  assert.match(await after.text(), /Signed out/);
  assert.equal((await toolList(env, tokens.access_token)).status, 401, 'the access token is dead');
  assert.equal((await exchange(env, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token })).body.error, 'invalid_grant', 'and it cannot refresh its way back in');
  // Saying it twice changes nothing and says so.
  const twice = await connections.onRequestPost({ request: form('https://steadfastcode.tech/api/admin/mcp/connections', { revoke: id }), env, data: { email: DANIEL } });
  assert.match(await twice.text(), /already signed out/);
});

test('the client can sign itself out too (RFC 7009), with either token, and is never told whether it worked', async () => {
  const env = envWith();
  const tokens = await signIn(env);
  const res = await revoke.onRequestPost({ request: form('https://steadfastcode.tech/api/oauth/revoke', { token: tokens.refresh_token }), env });
  assert.equal(res.status, 200);
  assert.equal((await toolList(env, tokens.access_token)).status, 401);
  // An unknown token is not an error: the RFC says so, and saying otherwise would answer whether a
  // token exists.
  assert.equal((await revoke.onRequestPost({ request: form('https://steadfastcode.tech/api/oauth/revoke', { token: 'sca_nothing' }), env })).status, 200);
  assert.equal((await revoke.onRequestPost({ request: form('https://steadfastcode.tech/api/oauth/revoke', {}), env })).status, 200);
});

// ---------------------------------------------------------------- the small rules

test('where a code may be sent, and what a client is called', () => {
  assert.equal(isAllowedRedirect(REDIRECT), true);
  assert.equal(isAllowedRedirect('http://localhost:6274/callback'), true, 'a local inspector listens on loopback');
  assert.equal(isAllowedRedirect('http://127.0.0.1/cb'), true);
  assert.equal(isAllowedRedirect('http://somewhere.example/cb'), false);
  assert.equal(isAllowedRedirect('javascript:alert(1)'), false);
  assert.equal(isAllowedRedirect(''), false);
  assert.equal(clientNameFor('https://claude.ai/oauth/client'), 'Claude');
  assert.equal(clientNameFor('https://inspector.example/md'), 'inspector.example');
  assert.equal(clientNameFor('steadfast-abc'), 'A registered client');
  assert.equal(clientNameFor(''), 'An unnamed client');
});

test('everything a client sends is escaped before it reaches a page', () => {
  assert.equal(escapeHtml('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
  const metadata = authorizationServerMetadata('https://steadfastcode.tech');
  assert.equal(metadata.registration_endpoint, 'https://steadfastcode.tech/api/oauth/register');
  assert.deepEqual(protectedResourceMetadata('https://x.test').scopes_supported, ['read', 'write']);
});

test('a client that puts a tag in its name cannot put markup on the approval page', async () => {
  const env = envWith();
  const challenge = await challengeFor(VERIFIER);
  const res = await authorize.onRequestGet({
    request: new Request(`https://steadfastcode.tech/api/admin/mcp/authorize?response_type=code&code_challenge_method=S256&code_challenge=${challenge}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${encodeURIComponent('<img src=x onerror=alert(1)>')}`),
    env,
    data: { email: DANIEL },
  });
  const html = await res.text();
  assert.ok(!html.includes('<img src=x'), 'the name is escaped');
  assert.match(html, /&lt;img src=x/);
});
