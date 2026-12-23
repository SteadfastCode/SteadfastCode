// Markdown for shared documents (2026-12-23). The page draws a document with it, and the server
// (server/documents.js) finds and ticks checklist lines with it, so both sides always agree on
// which line is the third task.
//
// It covers what a plan or a checklist needs: headings, paragraphs, lists inside lists, checklist
// lines, tables, quotes, code, rules, bold, italic and links. Both sides can type anything into a
// document, so every character is escaped before any markup is added, and a link may only be a web
// or email address. HTML in a document shows as the text it is.

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);

const FENCE = /^\s*```/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TASK = /^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])(\]\s+)(.*)$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const linesOf = (body) => String(body ?? '').replace(/\r\n?/g, '\n').split('\n');

/** Every checklist line, in order: { line, text, done }. A line inside a code block isn't one. */
export function tasksIn(body) {
  const tasks = [];
  let inCode = false;
  linesOf(body).forEach((source, line) => {
    if (FENCE.test(source)) {
      inCode = !inCode;
      return;
    }
    const task = inCode ? null : source.match(TASK);
    if (task) tasks.push({ line, text: task[4].trim(), done: task[2] !== ' ' });
  });
  return tasks;
}

/**
 * The document with one checklist line ticked or unticked. `index` is the line's place on the
 * reader's screen and `text` what it said there: if the document has changed since, the text
 * finds the line. Null when that line is gone, or when it can't be told from another like it.
 */
export function tickTask(body, { index, text, done }) {
  const tasks = tasksIn(body);
  let task = tasks[index];
  if (task?.text !== text) {
    const same = tasks.filter((other) => other.text === text);
    if (same.length !== 1) return null;
    task = same[0];
  }
  const lines = linesOf(body);
  lines[task.line] = lines[task.line].replace(TASK, (whole, before, mark, after, words) => before + (done ? 'x' : ' ') + after + words);
  return lines.join('\n');
}

/** The inside of a line: code, links, bold and italic. */
function inline(source) {
  // Finished pieces are set aside, so an address with an underscore isn't read as italics.
  const kept = [];
  const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`;
  const link = (address, label) => keep(`<a href="${address}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  const emphasis = (text) => text
    .replace(/\*\*(?=\S)(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])[*_](?=\S)([^*_]+?)[*_](?![\w*])/g, '$1<em>$2</em>');
  const text = escapeHtml(source.replace(/\u0000/g, ''))
    .replace(/`([^`]+)`/g, (whole, code) => keep(`<code>${code}</code>`))
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g, (whole, label, address) => link(address, emphasis(label)))
    .replace(/https?:\/\/[^\s<>\u0000]+/g, (found) => {
      // The full stop or bracket after an address belongs to the sentence.
      const address = found.replace(/(?:[.,;:!?)]|&quot;|&#39;|&gt;)+$/, '');
      return link(address, address) + found.slice(address.length);
    });
  let html = emphasis(text);
  // A link's label can hold a kept piece of its own, so put them back until none are left.
  while (/\u0000\d+\u0000/.test(html)) html = html.replace(/\u0000(\d+)\u0000/g, (whole, n) => kept[n]);
  return html;
}

const cellsOf = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());

/**
 * The document as HTML. `canTick` leaves the checkboxes live; each carries its place in
 * `data-task`, which is the index tickTask takes.
 */
export function renderMarkdown(body, { canTick = false } = {}) {
  const lines = linesOf(body);
  const html = [];
  let at = 0;
  let taskCount = 0;

  const startsBlock = (line) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line);
  const startsTable = (index) => !LIST_ITEM.test(lines[index]) && lines[index].includes('|') && index + 1 < lines.length && lines[index + 1].includes('-') && TABLE_DIVIDER.test(lines[index + 1]);

  function codeBlock() {
    const code = [];
    at += 1;
    while (at < lines.length && !FENCE.test(lines[at])) code.push(lines[at++]);
    at += 1;
    return `<pre>${escapeHtml(code.join('\n'))}</pre>`;
  }

  function table() {
    const row = (line, tag) => `<tr>${cellsOf(line).map((cell) => `<${tag}>${inline(cell)}</${tag}>`).join('')}</tr>`;
    const head = row(lines[at], 'th');
    at += 2;
    const rows = [];
    while (at < lines.length && lines[at].includes('|') && !startsBlock(lines[at])) rows.push(row(lines[at++], 'td'));
    // Focusable, so a table wider than a phone can be scrolled from the keyboard.
    return `<div class="doc-table" tabindex="0"><table><thead>${head}</thead><tbody>${rows.join('')}</tbody></table></div>`;
  }

  /** One list, from the line it starts on. An item indented further opens a list inside the last item. */
  function list() {
    const [, indent, marker] = lines[at].match(LIST_ITEM);
    const depth = indent.length;
    const ordered = /\d/.test(marker);
    const items = [];
    while (at < lines.length) {
      const line = lines[at];
      const item = line.match(LIST_ITEM);
      if (item && !RULE.test(line)) {
        if (item[1].length > depth + 1 && items.length) {
          items.at(-1).inside.push(list());
          continue;
        }
        if (item[1].length < depth || /\d/.test(item[2]) !== ordered) break;
        const task = line.match(TASK);
        items.push({ words: [task ? task[4].trim() : item[3]], task: task ? { index: taskCount++, done: task[2] !== ' ' } : null, inside: [] });
        at += 1;
        continue;
      }
      // Blank lines between items don't end the list; an indented line carries on the last item.
      if (!line.trim()) {
        const next = lines.slice(at).findIndex((later) => later.trim());
        if (next === -1 || !LIST_ITEM.test(lines[at + next])) break;
        at += next;
        continue;
      }
      if (/^\s/.test(line) && !startsBlock(line)) {
        items.at(-1).words.push(line.trim());
        at += 1;
        continue;
      }
      break;
    }
    const itemHtml = ({ words, task, inside }) => {
      const text = inline(words.join(' '));
      if (!task) return `<li>${text}${inside.join('')}</li>`;
      const box = `<input type="checkbox" data-task="${task.index}"${task.done ? ' checked' : ''}${canTick ? '' : ' disabled'}>`;
      return `<li class="doc-task${task.done ? ' done' : ''}"><label>${box}<span>${text}</span></label>${inside.join('')}</li>`;
    };
    const tag = ordered ? 'ol' : 'ul';
    const start = ordered && parseInt(marker, 10) !== 1 ? ` start="${parseInt(marker, 10)}"` : '';
    return `<${tag}${start}>${items.map(itemHtml).join('')}</${tag}>`;
  }

  while (at < lines.length) {
    const line = lines[at];
    if (!line.trim()) {
      at += 1;
    } else if (FENCE.test(line)) {
      html.push(codeBlock());
    } else if (HEADING.test(line)) {
      const [, marks, words] = line.match(HEADING);
      // The document's own title is the h2 above it, so its headings start at h3.
      const level = Math.min(6, Math.max(3, marks.length + 1));
      html.push(`<h${level}>${inline(words)}</h${level}>`);
      at += 1;
    } else if (RULE.test(line)) {
      html.push('<hr>');
      at += 1;
    } else if (startsTable(at)) {
      html.push(table());
    } else if (LIST_ITEM.test(line)) {
      html.push(list());
    } else if (QUOTE.test(line)) {
      const quoted = [];
      while (at < lines.length && QUOTE.test(lines[at])) quoted.push(lines[at++].replace(QUOTE, ''));
      html.push(`<blockquote><p>${inline(quoted.join(' '))}</p></blockquote>`);
    } else {
      const words = [lines[at++].trim()];
      while (at < lines.length && lines[at].trim() && !startsBlock(lines[at]) && !startsTable(at)) words.push(lines[at++].trim());
      html.push(`<p>${inline(words.join(' '))}</p>`);
    }
  }
  return html.join('\n');
}
