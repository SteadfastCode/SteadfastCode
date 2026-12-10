// Mail made readable in the complaints log (2026-12-10). Daniel saw Proton's forwarding mail land in
// the log as a wall of text: markdown-style links with long tokens running off the screen, and the
// sender's social links and footer after the message. Two pieces, both pure:
//
// - tidyMailText() runs once, when a mail is filed: it drops quoted replies, the signature and the
//   footer, and squeezes blank lines.
// - textToHtml() runs when the log is shown: it escapes the text and turns [label](url), "label (url)"
//   and bare addresses into short links, so a long token never sits on the page as text.

// A paragraph in a mail's last lines that reads like a footer, not like the person writing.
const FOOTER_WORDS = /unsubscribe|connect with|follow us|privacy policy|terms of service|you (are )?receiv|this (e-?mail|message) was sent|all rights reserved|©|\(c\) \d{4}|manage (your )?(email )?preferences|view (it )?in (your )?browser/i;
const MARKDOWN_LINK = /\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g;
const BARE_URL = /https?:\/\/[^\s<>"')\]]+/g;

/** A paragraph that is nothing but links, like a row of social icons. */
function onlyLinks(paragraph) {
  const rest = paragraph.replace(MARKDOWN_LINK, '').replace(BARE_URL, '').replace(/[\s|·•,-]+/g, '');
  return rest === '' && paragraph.trim() !== '';
}

/** A mail's text with the quoted reply, signature and footer taken off. */
export function tidyMailText(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const kept = [];
  for (const line of lines) {
    // "-- " starts a signature, and "On <day>, <someone> wrote:" starts the mail being replied to.
    if (/^-- ?$/.test(line)) break;
    if (/^On .{4,200} wrote:\s*$/.test(line)) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)/i.test(line) && kept.length) break;
    if (/^>/.test(line)) continue;
    kept.push(line.replace(/[ \t]+$/, ''));
  }
  const paragraphs = kept.join('\n').split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
  // From the end, drop footer paragraphs: link rows, unsubscribe lines, copyright and the like.
  // Only from the end, and never the first paragraph, so a complaint that mentions "unsubscribe"
  // in its own words keeps them.
  while (paragraphs.length > 1) {
    const last = paragraphs[paragraphs.length - 1];
    if (onlyLinks(last) || (last.length < 400 && FOOTER_WORDS.test(last))) paragraphs.pop();
    else break;
  }
  return paragraphs.join('\n\n');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

/** A long address shown short: its host and the start of its path. */
export function shortUrl(url) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const shown = `${parsed.host}${path}`;
    const hidden = shown.length > 48 || parsed.search || parsed.hash;
    return hidden ? `${shown.slice(0, 48).replace(/\/$/, '')}…` : shown;
  } catch {
    return url.length > 48 ? `${url.slice(0, 48)}…` : url;
  }
}

function link(url, label) {
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
}

/**
 * Plain text as safe HTML with its links clickable. [label](url) and "label (url)" become the label
 * as a link; a bare address becomes a link labeled with its short form. Everything else is escaped.
 */
export function textToHtml(text) {
  const source = String(text ?? '');
  // One pass over the three shapes, longest first, so a markdown link isn't also read as a bare one.
  const pattern = /\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"')\]]+)/g;
  let html = '';
  let at = 0;
  for (const match of source.matchAll(pattern)) {
    html += escapeHtml(source.slice(at, match.index));
    const [whole, label, markdownUrl, bareUrl] = match;
    if (markdownUrl) {
      const shown = label.trim() && label.trim() !== markdownUrl ? label.trim() : shortUrl(markdownUrl);
      html += link(markdownUrl, shown);
    } else {
      // "Accept (https://…)" from an HTML mail: the word before the brackets is the label already,
      // so the address itself can go short.
      html += link(bareUrl, shortUrl(bareUrl));
    }
    at = match.index + whole.length;
  }
  return html + escapeHtml(source.slice(at));
}
