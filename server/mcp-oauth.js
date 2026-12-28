// OAuth sign-in for the MCP endpoint (2026-12-27, SCS-011). SCS-010 put the leads tools on
// /api/mcp behind two fixed bearer tokens, which Claude Code can send; claude.ai's custom
// connector dialog cannot — it signs in with OAuth. This is that flow: authorization code with
// PKCE, the discovery documents the connector fetches, and the grants it ends up holding.
//
// What this is NOT: a general-purpose authorization server. There is exactly one person who may
// approve a connection, and the approval page proves it the way every other admin page does —
// Cloudflare Access, checked again in functions/api/admin/_middleware.js — rather than with a new
// password of its own. The flow is the shape Plumb's /authorize and /oauth/token already use with
// the real connector (plumb web/api/mcp-oauth.ts, src/mcp-grants.ts); what differs is that a Pages
// Function has no memory between requests, so the pending codes live in D1 rather than in a Map.
//
// A client_id is an identifier here, never a credential: this server does not authenticate clients.
// What binds a code to the client that asked for it is PKCE, and what authorizes it at all is
// Daniel on the approval page.
//
// Nothing readable is stored. A code and both tokens are kept as an HMAC-SHA256 keyed by
// MCP_OAUTH_KEY, so the database holds nothing that can be replayed anywhere, and rotating that
// one secret retires every connection at once — the only revocation that needs no list.
import { MIN_TOKEN, READ, WRITE, sameSecret } from './mcp.js';

/** An hour. A leaked access token is useless soon after; the refresh token is what a client keeps. */
export const ACCESS_TTL_S = 60 * 60;
/** Ninety days, pushed out by every refresh. A connector left unused for a season signs in again. */
export const REFRESH_TTL_S = 90 * 24 * 60 * 60;
/** Five minutes, which is longer than the round trip from the approval page to the exchange. */
export const CODE_TTL_S = 5 * 60;

export const ACCESS_PREFIX = 'sca_';
export const REFRESH_PREFIX = 'scr_';

/** The scopes a grant can carry. `read` is always in it; `write` is the tick on the approval page. */
export const READ_SCOPE = 'read';
export const WRITE_SCOPE = 'write';

// ---------------------------------------------------------------- configuration

/**
 * The HMAC key, or null when there isn't a usable one. Same rule as the bearer tokens: a string
 * too short to be real is treated as unset, because a placeholder must not open the door.
 */
export function oauthKey(env) {
  const key = String(env?.MCP_OAUTH_KEY ?? '');
  return key.length >= MIN_TOKEN ? key : null;
}

/**
 * Whether the OAuth flow can work at all on this deployment. Fail closed and fail quietly: with
 * no key or no database the discovery documents are not published and the 401 from /api/mcp does
 * not point at them, so a client never starts a flow that could not finish. The fixed bearer
 * tokens are untouched by any of this.
 */
export function oauthReady(env) {
  return Boolean(oauthKey(env) && env?.INTAKE);
}

// ---------------------------------------------------------------- tokens

const utf8 = (s) => new TextEncoder().encode(String(s));
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** A fresh secret: 256 random bits, prefixed so one found somewhere it should not be is obvious. */
export function mintToken(prefix) {
  return `${prefix}${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
}

/** What is stored and compared, never the token itself. */
export async function hashToken(key, token) {
  const k = await crypto.subtle.importKey('raw', utf8(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, utf8(token)));
}

/** PKCE S256 (RFC 7636): the challenge a verifier should produce. */
export async function challengeFor(verifier) {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(verifier))));
}

/** The bearer out of an Authorization header, or null. */
export function bearerFrom(authorization) {
  const m = /^Bearer\s+(.+)$/i.exec(String(authorization ?? '').trim());
  return m ? m[1].trim() : null;
}

// ---------------------------------------------------------------- scopes

/**
 * A grant's scope as the list the tool layer filters on. `read` is always there: every grant may
 * read. Anything the vocabulary does not know is dropped rather than carried, since a scope string
 * is a key that gets compared to names, and an unknown word in it could only be a typo.
 */
export function grantsFromScope(scope) {
  const asked = String(scope ?? '').split(/\s+/).filter(Boolean);
  return asked.includes(WRITE_SCOPE) ? [READ, WRITE] : [READ];
}

/** The scope string a grant is stored with, from the one choice the approval page offers. */
export function scopeFor(allowWrite) {
  return allowWrite ? `${READ_SCOPE} ${WRITE_SCOPE}` : READ_SCOPE;
}

// ---------------------------------------------------------------- the client

/**
 * Where a code may be sent. HTTPS only, with the loopback exception every native client needs
 * (RFC 8252 §7.3) — a local MCP inspector listens on 127.0.0.1. The approval page shows Daniel
 * the host, so an address he does not recognise is visible before he approves it, not after.
 */
export function isAllowedRedirect(uri) {
  let url;
  try {
    url = new URL(String(uri));
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]');
}

/** A readable name for a client_id, for the approval page and the connections list. */
export function clientNameFor(clientId) {
  const id = String(clientId ?? '');
  if (!id) return 'An unnamed client';
  if (id.startsWith('https://claude.ai/') || id.startsWith('https://claude.com/')) return 'Claude';
  if (id.startsWith('https://')) {
    try {
      return new URL(id).hostname;
    } catch {
      /* fall through to the plain form */
    }
  }
  if (id.startsWith('steadfast-')) return 'A registered client';
  return id.length > 40 ? `${id.slice(0, 40)}…` : id;
}

// ---------------------------------------------------------------- discovery

/**
 * RFC 8414. The first thing claude.ai fetches when the connector URL is pasted in.
 * `token_endpoint_auth_methods_supported: ['none']` says in so many words that this server issues
 * to public clients with no secret, which is what a PKCE flow is.
 */
export function authorizationServerMetadata(base) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/api/admin/mcp/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    revocation_endpoint: `${base}/api/oauth/revoke`,
    registration_endpoint: `${base}/api/oauth/register`,
    grant_types_supported: ['authorization_code', 'refresh_token'],
    response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [READ_SCOPE, WRITE_SCOPE],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    // Client ID Metadata Document: the connector dialog's default is to present Claude's own
    // published identity as the client_id, which is a URL. This server accepts that like any
    // other id, because it never authenticates by client_id at all.
    client_id_metadata_document_supported: true,
  };
}

/** RFC 9728. A client reads the 401's WWW-Authenticate, fetches this, and follows it to the above. */
export function protectedResourceMetadata(base) {
  return {
    resource: `${base}/api/mcp`,
    authorization_servers: [base],
    bearer_methods_supported: ['header'],
    scopes_supported: [READ_SCOPE, WRITE_SCOPE],
  };
}

/** Where the 401 points a client that has not signed in. */
export const resourceMetadataUrl = (base) => `${base}/.well-known/oauth-protected-resource/api/mcp`;

// ---------------------------------------------------------------- authorization codes

const iso = (ms) => new Date(ms).toISOString();

/** Deletes the codes that have run out. Pages has no clock, so this rides along with the flow. */
export async function sweepCodes(env, nowMs = Date.now()) {
  await env.INTAKE.prepare('DELETE FROM mcp_auth_codes WHERE expires_at < ?').bind(iso(nowMs)).run();
}

/**
 * The approval page's half: a code to hand back to the client, stored as its hash with everything
 * the exchange has to check against.
 */
export async function issueCode(env, { clientId, redirectUri, codeChallenge, scope, approvedBy }, nowMs = Date.now(), log = () => {}) {
  const key = oauthKey(env);
  const code = mintToken('');
  await sweepCodes(env, nowMs);
  await env.INTAKE.prepare(
    'INSERT INTO mcp_auth_codes (code_hash, client_id, redirect_uri, code_challenge, scope, approved_by, approved_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(await hashToken(key, code), String(clientId ?? ''), String(redirectUri), String(codeChallenge), scope, String(approvedBy ?? ''), iso(nowMs), iso(nowMs + CODE_TTL_S * 1000)).run();
  log('light', `authorization code issued with scope "${scope}" for ${clientNameFor(clientId)} (source: the approval page, approved by ${approvedBy || 'nobody named'})`);
  return code;
}

/**
 * The token endpoint's half. Every refusal reads the same from outside — `invalid_grant` — so this
 * is never an oracle for which part was wrong.
 *
 * The row is deleted before the checks, not after: a code is spent the moment it is presented,
 * whether or not the presenter got the rest of it right. That is what makes a replay useless, and
 * it is why two requests racing on one code cannot both win — the delete reports how many rows it
 * took, and the one that took none is refused.
 */
export async function redeemCode(env, { code, codeVerifier, redirectUri }, nowMs = Date.now(), log = () => {}) {
  const key = oauthKey(env);
  const codeHash = await hashToken(key, String(code ?? ''));
  const row = await env.INTAKE.prepare('SELECT * FROM mcp_auth_codes WHERE code_hash = ?').bind(codeHash).first();
  if (!row) {
    log('light', 'token refused: no such authorization code, or it was already used (source: mcp_auth_codes)');
    return { ok: false, reason: 'unknown code' };
  }
  const spent = await env.INTAKE.prepare('DELETE FROM mcp_auth_codes WHERE code_hash = ?').bind(codeHash).run();
  if (!spent?.meta?.changes) {
    log('light', 'token refused: the code was spent by another request first (source: mcp_auth_codes)');
    return { ok: false, reason: 'unknown code' };
  }
  if (new Date(row.expires_at).getTime() <= nowMs) {
    log('light', `token refused: the code expired at ${row.expires_at} (source: mcp_auth_codes)`);
    return { ok: false, reason: 'expired code' };
  }
  if (redirectUri !== undefined && redirectUri !== null && String(redirectUri) !== row.redirect_uri) {
    log('light', `token refused: redirect_uri does not match the one the code was sent to (source: mcp_auth_codes, ${row.redirect_uri})`);
    return { ok: false, reason: 'redirect_uri mismatch' };
  }
  if (!sameSecret(await challengeFor(String(codeVerifier ?? '')), row.code_challenge)) {
    log('light', 'token refused: the PKCE verifier does not match the challenge the flow began with (source: mcp_auth_codes)');
    return { ok: false, reason: 'PKCE mismatch' };
  }
  return { ok: true, code: row };
}

// ---------------------------------------------------------------- grants

const tokensFor = (grant, accessToken, refreshToken) => ({
  grantId: grant.id,
  clientName: grant.client_name,
  accessToken,
  refreshToken,
  expiresIn: ACCESS_TTL_S,
  scope: grant.scope,
});

/** A connection is born: two fresh tokens, stored only as hashes. */
export async function issueGrant(env, { clientId, scope, approvedBy, approvedFrom }, nowMs = Date.now(), log = () => {}) {
  const key = oauthKey(env);
  const accessToken = mintToken(ACCESS_PREFIX);
  const refreshToken = mintToken(REFRESH_PREFIX);
  const id = `grant-${crypto.randomUUID()}`;
  const clientName = clientNameFor(clientId);
  await env.INTAKE.prepare(
    'INSERT INTO mcp_grants (id, client_id, client_name, scope, approved_by, approved_from, access_hash, access_expires_at, refresh_hash, refresh_expires_at, issued_at, use_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
  ).bind(
    id, String(clientId ?? ''), clientName, scope, String(approvedBy ?? ''), String(approvedFrom ?? '').slice(0, 200),
    await hashToken(key, accessToken), iso(nowMs + ACCESS_TTL_S * 1000),
    await hashToken(key, refreshToken), iso(nowMs + REFRESH_TTL_S * 1000),
    iso(nowMs),
  ).run();
  log('light', `grant ${id} issued to ${clientName} with scope "${scope}" (source: an authorization code approved by ${approvedBy || 'nobody named'})`);
  return tokensFor({ id, client_name: clientName, scope }, accessToken, refreshToken);
}

/**
 * A refresh token for a new pair. The presented token is retired and the old access token dies
 * with it. A retired token presented again is treated as theft and revokes the whole grant
 * (OAuth 2.1 §4.3.1): the honest client then signs in again, which is the point — whoever else
 * holds a copy is locked out at the same moment.
 */
export async function rotateGrant(env, refreshToken, nowMs = Date.now(), log = () => {}) {
  const key = oauthKey(env);
  const hash = await hashToken(key, String(refreshToken ?? ''));
  const reused = await env.INTAKE.prepare('SELECT * FROM mcp_grants WHERE previous_refresh_hash = ?').bind(hash).first();
  if (reused) {
    await revokeGrant(env, reused.id, 'refresh_reuse', nowMs, log);
    log('light', `refresh refused: a retired refresh token was presented again, so grant ${reused.id} is revoked (source: mcp_grants.previous_refresh_hash)`);
    return { ok: false, reason: 'reuse', grantId: reused.id };
  }
  const grant = await env.INTAKE.prepare('SELECT * FROM mcp_grants WHERE refresh_hash = ?').bind(hash).first();
  if (!grant) {
    log('light', 'refresh refused: no grant holds that refresh token (source: mcp_grants)');
    return { ok: false, reason: 'unknown', grantId: null };
  }
  if (grant.revoked_at) {
    log('light', `refresh refused: grant ${grant.id} was revoked at ${grant.revoked_at} (source: mcp_grants.revoked_at)`);
    return { ok: false, reason: 'revoked', grantId: grant.id };
  }
  if (new Date(grant.refresh_expires_at).getTime() <= nowMs) {
    log('light', `refresh refused: grant ${grant.id} ran out at ${grant.refresh_expires_at} (source: mcp_grants.refresh_expires_at)`);
    return { ok: false, reason: 'expired', grantId: grant.id };
  }
  const accessToken = mintToken(ACCESS_PREFIX);
  const nextRefresh = mintToken(REFRESH_PREFIX);
  // Conditional on the hash still being the current one, so two exchanges of the same token cannot
  // both hand out a pair: the loser updates nothing and is refused.
  const updated = await env.INTAKE.prepare(
    'UPDATE mcp_grants SET access_hash = ?, access_expires_at = ?, refresh_hash = ?, previous_refresh_hash = ?, refresh_expires_at = ?, refreshed_at = ? WHERE id = ? AND refresh_hash = ? AND revoked_at IS NULL',
  ).bind(
    await hashToken(key, accessToken), iso(nowMs + ACCESS_TTL_S * 1000),
    await hashToken(key, nextRefresh), hash, iso(nowMs + REFRESH_TTL_S * 1000), iso(nowMs), grant.id, hash,
  ).run();
  if (!updated?.meta?.changes) {
    log('light', `refresh refused: grant ${grant.id} changed under the exchange (source: mcp_grants)`);
    return { ok: false, reason: 'unknown', grantId: grant.id };
  }
  log('light', `grant ${grant.id} refreshed for ${grant.client_name} (source: a refresh_token exchange)`);
  return { ok: true, tokens: tokensFor(grant, accessToken, nextRefresh) };
}

/**
 * An access token presented to /api/mcp. The usage bookkeeping is best effort: it must never fail
 * or slow the call it belongs to.
 */
export async function authenticateBearer(env, token, nowMs = Date.now(), log = () => {}) {
  const key = oauthKey(env);
  const grant = await env.INTAKE.prepare('SELECT * FROM mcp_grants WHERE access_hash = ?').bind(await hashToken(key, String(token ?? ''))).first();
  if (!grant) return { ok: false, reason: 'unknown' };
  if (grant.revoked_at) {
    log('light', `bearer refused: grant ${grant.id} was revoked at ${grant.revoked_at} (source: mcp_grants.revoked_at)`);
    return { ok: false, reason: 'revoked', grantId: grant.id };
  }
  if (new Date(grant.access_expires_at).getTime() <= nowMs) {
    log('light', `bearer refused: the access token expired at ${grant.access_expires_at}, the client should refresh (source: mcp_grants.access_expires_at)`);
    return { ok: false, reason: 'expired', grantId: grant.id };
  }
  try {
    await env.INTAKE.prepare('UPDATE mcp_grants SET last_used_at = ?, use_count = use_count + 1 WHERE id = ?').bind(iso(nowMs), grant.id).run();
  } catch (err) {
    log('light', `the use count for grant ${grant.id} did not update: ${err.message} (source: mcp_grants)`);
  }
  return { ok: true, grantId: grant.id, clientName: grant.client_name, scope: grant.scope, grants: grantsFromScope(grant.scope) };
}

/** Daniel on the connections page, the client through RFC 7009, or a reused refresh token. */
export async function revokeGrant(env, id, reason, nowMs = Date.now(), log = () => {}) {
  const result = await env.INTAKE.prepare('UPDATE mcp_grants SET revoked_at = ?, revoked_reason = ? WHERE id = ? AND revoked_at IS NULL')
    .bind(iso(nowMs), String(reason), String(id)).run();
  const changed = Boolean(result?.meta?.changes);
  if (changed) log('light', `grant ${id} revoked (${reason}) (source: ${reason === 'daniel' ? 'the connections page' : reason === 'client' ? 'the client, RFC 7009' : 'a reused refresh token'})`);
  return changed;
}

/** RFC 7009: the client may present either of its two tokens. */
export async function revokeByToken(env, token, nowMs = Date.now(), log = () => {}) {
  const hash = await hashToken(oauthKey(env), String(token ?? ''));
  const grant = await env.INTAKE.prepare('SELECT * FROM mcp_grants WHERE access_hash = ? OR refresh_hash = ?').bind(hash, hash).first();
  if (!grant) return false;
  return revokeGrant(env, grant.id, 'client', nowMs, log);
}

/** Every connection, newest first, with no hash in sight. */
export async function listGrants(env, nowMs = Date.now()) {
  const { results = [] } = await env.INTAKE.prepare('SELECT * FROM mcp_grants ORDER BY issued_at DESC').all();
  return results.map((g) => ({
    id: g.id,
    clientName: g.client_name,
    clientId: g.client_id,
    scope: g.scope,
    approvedBy: g.approved_by,
    approvedFrom: g.approved_from,
    issuedAt: g.issued_at,
    refreshedAt: g.refreshed_at,
    lastUsedAt: g.last_used_at,
    useCount: g.use_count,
    accessExpiresAt: g.access_expires_at,
    refreshExpiresAt: g.refresh_expires_at,
    revokedAt: g.revoked_at,
    revokedReason: g.revoked_reason,
    // Usable: not revoked, and its refresh token has not run out. An expired access token on its
    // own does not end a connection — the client refreshes.
    active: !g.revoked_at && new Date(g.refresh_expires_at).getTime() > nowMs,
  }));
}

// ---------------------------------------------------------------- pages

/** Everything typed, or sent by a client, is escaped before it goes into a page. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/**
 * The shell the two admin pages here share: one small inline stylesheet, no script, nothing from
 * anywhere else, in the site's own colours. These are tools behind Cloudflare Access, not pages.
 */
export const pageShell = (title, inner) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)} — Steadfast Code admin</title>
<style>
  :root { color-scheme: dark }
  body { margin: 0; padding: 2rem 1rem; background: #0a1020; color: #e9eefb; font: 16px/1.6 system-ui, -apple-system, Segoe UI, sans-serif }
  main { max-width: 36rem; margin: 0 auto }
  h1 { font-size: 1.4rem; margin: 0 0 .5rem }
  h2 { font-size: 1.05rem; margin: 0 0 .25rem }
  p, li, td { color: #c3d0e8 }
  a { color: #7fd4ff }
  .card { background: #101a30; border: 1px solid #1f2d4d; border-radius: .7rem; padding: 1rem 1.1rem; margin: 1rem 0 }
  label.check { display: block; margin: .7rem 0; color: #e9eefb }
  .dim { color: #92a2c2; font-size: .9rem }
  button { font: inherit; padding: .6rem 1.1rem; border: 0; border-radius: .5rem; background: #f0801f; color: #12161f; font-weight: 600; cursor: pointer }
  button.quiet { background: #22304f; color: #e9eefb; font-weight: 400; padding: .35rem .8rem }
  code { background: #0d1628; padding: .1rem .3rem; border-radius: .25rem }
</style>
</head><body><main>${inner}</main></body></html>`;

/** An HTML answer from one of the two admin pages here. */
export const htmlPage = (title, inner, status = 200) =>
  new Response(pageShell(title, inner), { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

/**
 * A request's fields, whichever way they arrived. RFC 6749 §4.1.3 specifies form encoding at the
 * token endpoint and the approval page is an HTML form, so form encoding is the normal case;
 * some clients send JSON there anyway, and reading both costs one branch.
 */
export async function readFields(request) {
  const type = String(request.headers.get('content-type') ?? '');
  if (type.includes('application/json')) {
    try {
      const body = await request.json();
      return body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    } catch {
      return {};
    }
  }
  try {
    return Object.fromEntries(new URLSearchParams(await request.text()));
  } catch {
    return {};
  }
}
