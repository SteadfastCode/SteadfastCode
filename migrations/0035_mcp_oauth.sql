-- OAuth sign-in for the MCP endpoint (2026-12-27, SCS-011, Daniel: claude.ai's custom connector
-- dialog has nowhere to type a bearer token, it signs in with OAuth). Two tables, both of them
-- only tokens and their bookkeeping: the authorization codes the approval page hands out, and the
-- grants the token endpoint exchanges them for. The rules are server/mcp-oauth.js.
--
-- Nothing here stores a token itself. A code, an access token and a refresh token are each kept as
-- an HMAC-SHA256 of the token keyed by MCP_OAUTH_KEY, so the database holds nothing that can be
-- replayed, and rotating that one secret retires every grant at once.

-- One pending authorization code, alive for five minutes and usable once. The row is deleted when
-- it is redeemed, so a replay finds nothing at all.
CREATE TABLE mcp_auth_codes (
  code_hash TEXT PRIMARY KEY,                -- HMAC of the code; the code itself is never stored
  client_id TEXT NOT NULL DEFAULT '',        -- an identifier, not a credential (see server/mcp-oauth.js)
  redirect_uri TEXT NOT NULL,                -- where the code was sent; the exchange must repeat it
  code_challenge TEXT NOT NULL,              -- PKCE S256, from the client that began the flow
  scope TEXT NOT NULL DEFAULT 'read',        -- 'read' or 'read write', chosen on the approval page
  approved_by TEXT NOT NULL DEFAULT '',      -- the Cloudflare Access email that approved it
  approved_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX mcp_auth_codes_expiry ON mcp_auth_codes (expires_at);

-- One connection: the pair of tokens a client holds, and what it may do.
CREATE TABLE mcp_grants (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL DEFAULT '',
  client_name TEXT NOT NULL DEFAULT '',      -- a readable name for the page, from the client_id
  scope TEXT NOT NULL DEFAULT 'read',        -- 'read' or 'read write'
  approved_by TEXT NOT NULL DEFAULT '',
  approved_from TEXT NOT NULL DEFAULT '',    -- the browser that approved it, as a short note
  access_hash TEXT NOT NULL,
  access_expires_at TEXT NOT NULL,           -- an hour out; the client refreshes
  refresh_hash TEXT NOT NULL,
  previous_refresh_hash TEXT,                -- the retired one: presented again, the grant is revoked
  refresh_expires_at TEXT NOT NULL,          -- ninety days, pushed out by every refresh
  issued_at TEXT NOT NULL,
  refreshed_at TEXT,
  last_used_at TEXT,
  use_count INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  revoked_reason TEXT                        -- daniel | client | refresh_reuse
);
CREATE INDEX mcp_grants_access ON mcp_grants (access_hash);
CREATE INDEX mcp_grants_refresh ON mcp_grants (refresh_hash);
CREATE INDEX mcp_grants_previous ON mcp_grants (previous_refresh_hash);
