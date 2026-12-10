// Reading a raw email (2026-12-10), for workers/complaints-mail: who it's from, the subject, and the
// plain text, without a library. Mail is MIME: headers, a blank line, then a body that may be split
// into parts (multipart/*), each with its own headers, and encoded (base64 or quoted-printable).
// This walks the parts and takes the first text/plain one, or the first text/html one with the tags
// taken out when there's no plain text. Good enough for a person's complaint, which is all it reads.

/** Splits a message or a part into its headers (lowercased names, folded lines joined) and body. */
export function splitHeaders(raw) {
  const normalized = raw.replace(/\r\n/g, '\n');
  const end = normalized.indexOf('\n\n');
  const head = end === -1 ? normalized : normalized.slice(0, end);
  const body = end === -1 ? '' : normalized.slice(end + 2);
  const headers = {};
  // A header line that starts with a space or a tab continues the one above it.
  const unfolded = head.replace(/\n[ \t]+/g, ' ');
  for (const line of unfolded.split('\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    // The first one wins: a forwarded message can repeat a header further down.
    if (!(name in headers)) headers[name] = line.slice(colon + 1).trim();
  }
  return { headers, body };
}

/** One parameter of a header like `multipart/mixed; boundary="abc"`. */
function parameter(header, name) {
  const match = new RegExp(`${name}\\s*=\\s*("([^"]*)"|[^;\\s]+)`, 'i').exec(header ?? '');
  if (!match) return null;
  return match[2] ?? match[1];
}

/** Bytes to text in the part's charset; UTF-8 when the charset is unknown. */
function decodeBytes(bytes, charset) {
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function base64Bytes(text) {
  const clean = text.replace(/[^A-Za-z0-9+/=]/g, '');
  const binary = atob(clean);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function quotedPrintableBytes(text) {
  // A soft line break (= at the end of a line) joins two lines; =XX is one byte.
  const joined = text.replace(/=\n/g, '');
  const bytes = [];
  for (let i = 0; i < joined.length; i++) {
    const hex = joined.slice(i + 1, i + 3);
    if (joined[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else {
      bytes.push(...new TextEncoder().encode(joined[i]));
    }
  }
  return Uint8Array.from(bytes);
}

/** A part's body decoded from its transfer encoding into text. */
function decodeBody(body, encoding, charset) {
  const kind = String(encoding ?? '').toLowerCase();
  if (kind === 'base64') return decodeBytes(base64Bytes(body), charset);
  if (kind === 'quoted-printable') return decodeBytes(quotedPrintableBytes(body), charset);
  return body;
}

/** HTML to readable text: line breaks where blocks end, tags out, the common entities back. */
function htmlToText(html) {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    // A link keeps its address, so a confirmation link in an HTML-only mail survives.
    .replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n');
}

/** Every leaf part of a message, in order, with its type and decoded text. */
function leafParts(raw, depth = 0) {
  const { headers, body } = splitHeaders(raw);
  const type = (headers['content-type'] || 'text/plain').toLowerCase();
  const boundary = parameter(headers['content-type'], 'boundary');
  if (type.startsWith('multipart/') && boundary && depth < 5) {
    const pieces = body.split(`--${boundary}`);
    // The first piece is the preamble and the last starts with the closing "--".
    return pieces.slice(1).filter((piece) => !piece.startsWith('--')).flatMap((piece) => leafParts(piece.replace(/^\n/, ''), depth + 1));
  }
  const text = decodeBody(body, headers['content-transfer-encoding'], parameter(headers['content-type'], 'charset'));
  return [{ type: type.split(';')[0].trim(), text }];
}

/** The message's text: its plain-text part, or its HTML part made readable. */
export function plainTextOf(raw) {
  const parts = leafParts(raw);
  const plain = parts.find((part) => part.type === 'text/plain');
  if (plain) return plain.text.trim();
  const html = parts.find((part) => part.type === 'text/html');
  if (html) return htmlToText(html.text).trim();
  return '';
}

/** A header with =?charset?B?…?= or =?charset?Q?…?= encoded words turned back into text. */
export function decodeHeader(value) {
  return String(value ?? '').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (whole, charset, kind, data) => {
    try {
      if (kind.toUpperCase() === 'B') return decodeBytes(base64Bytes(data), charset);
      return decodeBytes(quotedPrintableBytes(data.replace(/_/g, ' ')), charset);
    } catch {
      return whole;
    }
  }).replace(/\?=\s+=\?/g, '');
}

/** `Jane Smith <jane@example.com>` → { name: 'Jane Smith', email: 'jane@example.com' }. */
export function parseAddress(value) {
  const decoded = decodeHeader(value);
  const angle = /<([^>]+)>/.exec(decoded);
  if (angle) {
    const name = decoded.slice(0, angle.index).replace(/["']/g, '').trim();
    return { name, email: angle[1].trim() };
  }
  return { name: '', email: decoded.trim() };
}

/** Everything the complaints log needs from one raw email. */
export function readMail(raw) {
  const { headers } = splitHeaders(raw);
  // A forward keeps the original sender in Reply-To when it rewrites From; prefer the person.
  const from = parseAddress(headers['reply-to'] || headers.from || '');
  return {
    name: from.name,
    email: from.email,
    subject: decodeHeader(headers.subject || ''),
    text: plainTextOf(raw),
  };
}
