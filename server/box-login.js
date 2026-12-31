// Signing the steadfast-ai box in to Claude again from the Routine page (2026-12-31). Daniel asked
// for a place in the app to renew the box's two Claude sign-ins without a terminal:
//
//   - the regular sign-in (`claude auth login`), which the box's Remote Control servers and the
//     routine use. It lasts about four weeks.
//   - the yearly token (`claude setup-token`), which only the routine's own units read.
//
// The page asks the box to start a sign-in; the box answers with Claude's sign-in link; Daniel
// opens it, signs in, and pastes the code Claude shows back into the page; the box checks the new
// sign-in (a real test message, and the same Claude account as before) and only then swaps it in.
// The box side is steadfast-ai orchestrator/lib/claudeLogin.js; kol-emet relays the three typed
// commands on ROUTINE_VIEW_TOKEN.
//
// Only an admin reaches this: the route is under /api/admin, behind Cloudflare Access and the
// ADMIN_EMAILS check in its middleware. Client people sign in with their own links, never there.
//
// Pure, so the page, the function and the tests share it.

export const LOGIN_KINDS = { cli: 'Claude sign-in', token: 'yearly token' };
const LOGIN_ID = /^[a-z0-9]{12}$/;
// A code from Claude's sign-in page: a code, #, the state. Nothing a shell or a file reads specially.
const LOGIN_CODE = /^[A-Za-z0-9._~#-]{8,1000}$/;
const DAY = 86_400_000;
// The box's Signal reminder starts five days out; the card goes amber at the same point.
export const WARN_DAYS = 5;

/**
 * A sign-in action from the page, checked and reduced to what kol-emet takes. Kol-emet and the box
 * check it again. Returns { body } or { error }.
 */
export function loginRequest(input) {
  const step = String(input?.step ?? '');
  if (step === 'start') {
    const kind = String(input.kind ?? '');
    if (!LOGIN_KINDS[kind]) return { error: 'Start either the Claude sign-in or the yearly token.' };
    return { body: { action: 'login-start', kind } };
  }
  const id = String(input?.id ?? '');
  if (step === 'cancel') {
    if (!LOGIN_ID.test(id)) return { error: 'That isn’t a sign-in the box started.' };
    return { body: { action: 'login-cancel', id } };
  }
  if (step === 'finish') {
    if (!LOGIN_ID.test(id)) return { error: 'That isn’t a sign-in the box started.' };
    // People copy a code with a space or a line break around it; inside it there is none.
    const code = String(input.code ?? '').trim();
    if (!LOGIN_CODE.test(code)) return { error: 'That doesn’t look like the code Claude’s page shows. Copy it again, all of it.' };
    return { body: { action: 'login-finish', id, code } };
  }
  return { error: 'A sign-in step is start, finish or cancel.' };
}

/**
 * The box's answer to a sign-in command: its sentence, and the facts from its `login: {json}` line.
 * Only a link to Claude's own sign-in page is passed on, so a strange answer can't send Daniel
 * somewhere else.
 */
export function parseLoginReply(text) {
  const lines = String(text ?? '').split('\n');
  const factsLine = lines.find((line) => line.startsWith('login: '));
  const words = lines.filter((line) => line.trim() && !line.startsWith('login: ')).join(' ').trim();
  let facts = null;
  if (factsLine) {
    try {
      facts = JSON.parse(factsLine.slice('login: '.length));
    } catch {
      facts = null;
    }
  }
  if (!facts || typeof facts !== 'object') {
    // An answer without the facts line is the box refusing before it got that far.
    return { ok: false, words: words || 'The box didn’t say.', id: null, url: null, pending: false };
  }
  const url = typeof facts.url === 'string' && isClaudeSignInLink(facts.url) ? facts.url : null;
  return {
    ok: facts.ok === true,
    words,
    id: typeof facts.id === 'string' && LOGIN_ID.test(facts.id) ? facts.id : null,
    kind: LOGIN_KINDS[facts.kind] ? facts.kind : null,
    state: typeof facts.state === 'string' ? facts.state : null,
    url,
    expiresAt: typeof facts.expires_at === 'string' ? facts.expires_at : null,
    pending: facts.pending === true,
  };
}

export function isClaudeSignInLink(url) {
  try {
    const parsed = new URL(url);
    const hosts = ['claude.ai', 'platform.claude.com', 'console.anthropic.com'];
    return parsed.protocol === 'https:' && hosts.includes(parsed.hostname) && parsed.pathname.startsWith('/oauth/authorize');
  } catch {
    return false;
  }
}

function dateWords(isoTime) {
  return new Date(isoTime).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function daysWords(ms) {
  const days = Math.floor(ms / DAY);
  if (days >= 2) return `${days} days`;
  const hours = Math.max(1, Math.round(ms / 3_600_000));
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

/**
 * What the sign-in card says, from the box's live view (status.login). Each line has a tone so a
 * sign-in that is about to run out stands out. Returns null when the box hasn't sent the card yet
 * (a box still on the code from before this change).
 */
export function loginCard(login, now = Date.now()) {
  if (!login || typeof login !== 'object') return null;
  const cli = login.cli ?? {};
  let cliLine;
  let cliTone;
  if (cli.expiresAt) {
    const left = Date.parse(cli.expiresAt) - now;
    if (left <= 0) {
      cliLine = `The Claude sign-in ran out on ${dateWords(cli.expiresAt)}. The box stops working within 8 hours of that. Sign it in now.`;
      cliTone = 'bad';
    } else {
      cliLine = `The Claude sign-in ends ${dateWords(cli.expiresAt)}, in ${daysWords(left)}.`;
      cliTone = left < DAY ? 'bad' : left < WARN_DAYS * DAY ? 'warn' : 'ok';
    }
  } else {
    cliLine = `The box can’t tell when its Claude sign-in ends${cli.reason ? ` (${cli.reason})` : ''}.`;
    cliTone = 'warn';
  }
  const account = cli.account ? ` Signed in as ${cli.account}.` : '';
  const token = login.token;
  const tokenLine = token?.setAt
    ? `The yearly token was set ${dateWords(token.setAt)}${token.expiresAt ? ` and should last until about ${dateWords(token.expiresAt).split(',').slice(0, 2).join(',')}` : ''}.`
    : 'No yearly token has been set from here yet. The routine uses the Claude sign-in until one is.';
  const pending = login.pending?.id ? login.pending : null;
  const last = login.last;
  let lastLine = null;
  if (last?.at && now - Date.parse(last.at) < 2 * DAY) {
    const what = LOGIN_KINDS[last.kind] ?? 'sign-in';
    lastLine = last.ok ? `Last ${what}: done. ${last.message ?? ''}`.trim() : `Last ${what} didn’t go through: ${last.message ?? last.state}`;
  }
  return {
    tone: cliTone,
    cliLine: cliLine + account,
    tokenLine,
    lastLine,
    lastOk: last?.ok === true,
    pending,
  };
}
