// The MCP endpoint's protocol and its gate (2026-12-26, SCS-010). Kept apart from the tools so the
// two read separately: this file knows JSON-RPC, grants and logging, and nothing about leads. The
// tools are in server/mcp-leads.js and the route is functions/api/mcp.js.
//
// It speaks Streamable HTTP by hand rather than through @modelcontextprotocol/sdk, for two reasons.
// The surface a stateless server needs is four methods — initialize, ping, tools/list, tools/call —
// and this site ships no runtime dependencies on purpose (CLAUDE.md). And a Pages Function has no
// process to keep a session in, so every request stands alone: no session id, no SSE stream.
//
// The gate follows Plumb and Kol Emet: one bearer token, compared in constant time, and the tool
// list filtered by what that token is allowed to do, so a read-only connector is never shown a
// write tool. Where it differs from Kol Emet is that there is no development mode — an unset token
// refuses every request, in every environment, because this endpoint is on the public internet
// whenever it exists at all.

/** Protocol versions this server will answer on, newest first. */
export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const LATEST_PROTOCOL = PROTOCOL_VERSIONS[0];

export const READ = 'read';
export const WRITE = 'write';

/** A token shorter than this is treated as unset: a placeholder must not open the door. */
export const MIN_TOKEN = 24;

// ---------------------------------------------------------------- logging

const LEVELS = { off: 0, light: 1, normal: 2, verbose: 3 };

/**
 * Tiered logging for a surface nobody can watch: the calls arrive from Anthropic's cloud, not from
 * a browser Daniel has open. `MCP_LOG_LEVEL` is off | light | normal | verbose, light by default.
 * Every light line says where the decision came from, not just what it was, because the usual
 * failure here is configuration — a token set on the wrong deployment, or not at all.
 */
export function makeLog(env, write = console.log) {
  const name = String(env?.MCP_LOG_LEVEL ?? 'light').toLowerCase();
  const active = LEVELS[name] ?? LEVELS.light;
  return (level, message) => {
    if (active >= (LEVELS[level] ?? LEVELS.light)) write(`[mcp:${level}] ${message}`);
  };
}

// ---------------------------------------------------------------- the gate

/** Same length and same bytes, compared without an early exit on the first difference. */
export function sameSecret(given, expected) {
  const a = new TextEncoder().encode(String(given ?? ''));
  const b = new TextEncoder().encode(String(expected ?? ''));
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * What the caller may do, from the Authorization header alone.
 *
 *   unconfigured — neither token is set (or both are too short to be real). Nothing to compare
 *                  against, so the endpoint refuses everything and says it is not configured.
 *                  This is the fail-closed case the item asked for: a deployment that forgot the
 *                  secret serves nothing, rather than serving the leads table to anyone who asks.
 *   refused      — a token is configured and the header did not match it.
 *   granted      — it matched. MCP_WRITE_TOKEN carries read as well, since a connector that may
 *                  add a lead may obviously read one; MCP_READ_TOKEN carries read alone.
 *
 * Setting both variables to the same string would make the "read-only" token a write token, which
 * is the opposite of what whoever set it meant, so that read token is ignored and said so.
 */
export function grantsFrom(env, authorization, log = () => {}) {
  const read = String(env?.MCP_READ_TOKEN ?? '');
  const write = String(env?.MCP_WRITE_TOKEN ?? '');
  let usableRead = read.length >= MIN_TOKEN;
  const usableWrite = write.length >= MIN_TOKEN;
  if (read && !usableRead) log('light', `MCP_READ_TOKEN ignored: ${read.length} characters, the minimum is ${MIN_TOKEN} (source: the deployment's variables)`);
  if (write && !usableWrite) log('light', `MCP_WRITE_TOKEN ignored: ${write.length} characters, the minimum is ${MIN_TOKEN} (source: the deployment's variables)`);
  if (usableRead && usableWrite && read === write) {
    log('light', 'MCP_READ_TOKEN ignored: it is the same string as MCP_WRITE_TOKEN, so it would grant writes (source: the deployment\'s variables)');
    usableRead = false;
  }
  if (!usableRead && !usableWrite) return { state: 'unconfigured', grants: [], token: null };
  const header = String(authorization ?? '');
  if (usableWrite && sameSecret(header, `Bearer ${write}`)) return { state: 'granted', grants: [READ, WRITE], token: 'write' };
  if (usableRead && sameSecret(header, `Bearer ${read}`)) return { state: 'granted', grants: [READ], token: 'read' };
  return { state: 'refused', grants: [], token: null };
}

// ---------------------------------------------------------------- JSON-RPC

export const ERROR = { parse: -32700, request: -32600, method: -32601, params: -32602, internal: -32603 };

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const bad = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

/** The tools this grant may see. The filter is the whole point: an ungranted tool is not listed. */
export function toolsFor(tools, grants) {
  return tools.filter((t) => grants.includes(t.grant));
}

/** One tool as tools/list sends it. The annotations are hints to the client, not a second gate. */
function describe(tool) {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: { title: tool.title, readOnlyHint: tool.grant === READ, destructiveHint: false, idempotentHint: Boolean(tool.idempotent), openWorldHint: false },
  };
}

/** A tool's answer: JSON as text, which is what every client can show. */
export const toolText = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });
/** A refusal the model can act on: a failed call, not a broken connection, so it is a result. */
export const toolProblem = (message) => ({ content: [{ type: 'text', text: message }], isError: true });

/**
 * One JSON-RPC message in, one response out — or null for a notification, which takes no answer.
 * `ctx` is { tools, grants, env, log, serverInfo, instructions }.
 */
export async function dispatch(message, ctx) {
  const { tools, grants, env, log, serverInfo, instructions } = ctx;
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return bad(message?.id ?? null, ERROR.request, 'Not a JSON-RPC 2.0 request.');
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;
  log('normal', `${method}${isNotification ? ' (notification)' : ` id=${JSON.stringify(id)}`} — grants: ${grants.join(', ') || 'none'}`);

  if (method.startsWith('notifications/')) return null;

  if (method === 'initialize') {
    const asked = params?.protocolVersion;
    const version = PROTOCOL_VERSIONS.includes(asked) ? asked : LATEST_PROTOCOL;
    if (asked && asked !== version) log('light', `answering protocol ${version} instead of ${asked} (source: the client's initialize)`);
    return ok(id, {
      protocolVersion: version,
      capabilities: { tools: { listChanged: false } },
      serverInfo,
      instructions,
    });
  }

  if (method === 'ping') return ok(id, {});

  if (method === 'tools/list') {
    const visible = toolsFor(tools, grants);
    log('normal', `tools/list: ${visible.length} of ${tools.length} tools (source: the token's grants — ${grants.join(', ') || 'none'})`);
    return ok(id, { tools: visible.map(describe) });
  }

  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments ?? {};
    const tool = tools.find((t) => t.name === name);
    if (!tool) return bad(id, ERROR.params, `No such tool: ${name}.`);
    if (!grants.includes(tool.grant)) {
      log('light', `refused ${name}: it needs the ${tool.grant} grant and this token has ${grants.join(', ') || 'none'} (source: the Authorization header)`);
      return bad(id, ERROR.params, `${name} needs the ${tool.grant} grant; this connector has ${grants.join(' and ') || 'none'}.`);
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) return bad(id, ERROR.params, 'arguments must be an object.');
    try {
      const result = await tool.run(env, args, { log });
      log('light', `${name} ran${result?.isError ? ' and refused' : ''} (source: a tools/call with the ${tool.grant} grant)`);
      log('verbose', `${name} arguments: ${JSON.stringify(args)}`);
      return ok(id, result);
    } catch (err) {
      log('light', `${name} failed: ${err.message} (source: the tool itself)`);
      return ok(id, toolProblem(`${name} failed: ${err.message}`));
    }
  }

  return bad(id, ERROR.method, `Unknown method: ${method}.`);
}

/** A whole request body: one message, or a batch of them. Null when nothing needs an answer. */
export async function handle(body, ctx) {
  if (Array.isArray(body)) {
    if (!body.length) return [{ jsonrpc: '2.0', id: null, error: { code: ERROR.request, message: 'An empty batch.' } }];
    const out = [];
    for (const message of body) {
      const response = await dispatch(message, ctx);
      if (response) out.push(response);
    }
    return out.length ? out : null;
  }
  return dispatch(body, ctx);
}
