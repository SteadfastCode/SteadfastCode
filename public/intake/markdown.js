// Markdown for shared documents (2026-12-23). The page draws a document with it, and the server
// (server/documents.js) finds and ticks checklist lines with it, so both sides always agree on
// which line is the third task.
//
// It covers what a plan or a checklist needs: headings, paragraphs, lists inside lists, checklist
// lines, tables, quotes, code, rules, bold, italic and links. One line of our own: a question to
// answer in writing (2026-12-23, Daniel). `?? What's the store called?` draws a box to type in, and
// the answer is kept in the document on the lines under it, each starting `>> `, so a downloaded
// .md still reads as question and answer. A list item can be a question too, `1. ?? Which colors?`
// (2026-12-28): it keeps its number or bullet and its answer lines sit under it, indented to the
// item's words so the list stays one list.
//
// Four kinds of question (2026-12-28, Daniel), all told apart by the line itself so the document
// stays plain text that reads well downloaded, and the MCP tools see the same thing:
//   ?? Store name?                    a one-line box
//   ??? Tell me about the shop        a bigger box for a longer answer
//   ?? Which days? [Mon, Tue, Wed]    checkboxes, as many as apply; one `>> ` line per choice
//   ?? Ship to Canada? (Yes, No)      one choice; its `>> ` line is the choice
// Choices need at least two options and a space before the bracket, so a link's `(https://…)`
// after `]` and a lone "(optional)" stay words. Both sides can type anything into a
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
const QUESTION = /^(\s*)(\?\?\??)\s+(.*\S)\s*$/;
// The same question as a list item: indent, marker and the space after it, then the words.
const LISTED_QUESTION = /^(\s*)((?:[-*+]|\d{1,9}[.)])\s+)(\?\?\??)\s+(.*\S)\s*$/;
const ITEM_QUESTION = /^(\?\?\??)\s+(.*\S)\s*$/;
const MANY_CHOICES = /^(.*\S)\s+\[([^[\]]+)\]$/;
const ONE_CHOICE = /^(.*\S)\s+\(([^()]+)\)$/;

/**
 * What a question's words ask for: { kind, label, options }. kind is short, long, many or one;
 * label is the words without the options. `marks` is the ?? or ??? in front.
 */
export function questionKind(marks, text) {
  const options = (list) => list.split(',').map((option) => option.trim()).filter(Boolean);
  const many = text.match(MANY_CHOICES);
  if (many && options(many[2]).length >= 2) return { kind: 'many', label: many[1], options: options(many[2]) };
  const one = text.match(ONE_CHOICE);
  if (one && options(one[2]).length >= 2) return { kind: 'one', label: one[1], options: options(one[2]) };
  return { kind: marks === '???' ? 'long' : 'short', label: text, options: [] };
}
const ANSWER = /^\s*>>(?: |$)/;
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

/**
 * A question line, plain or in a list: its words and the indent its answer lines take. A list
 * item's answers go under its words rather than its marker, so they belong to the item.
 */
function questionOn(line) {
  const plain = line.match(QUESTION);
  if (plain) return { text: plain[3], marks: plain[2], answerIndent: plain[1] };
  const listed = line.match(LISTED_QUESTION);
  if (listed) return { text: listed[4], marks: listed[3], answerIndent: ' '.repeat(listed[1].length + listed[2].length) };
  return null;
}

/**
 * Every question line, in order: { line, end, text, answer, kind, label, options }. `end` is its
 * last answer line; `text` is the whole line after the ??, which is what finds it again.
 */
export function questionsIn(body) {
  const lines = linesOf(body);
  const questions = [];
  let inCode = false;
  for (let line = 0; line < lines.length; line++) {
    if (FENCE.test(lines[line])) {
      inCode = !inCode;
      continue;
    }
    const question = inCode ? null : questionOn(lines[line]);
    if (!question) continue;
    const answer = [];
    let end = line;
    while (end + 1 < lines.length && ANSWER.test(lines[end + 1])) answer.push(lines[++end].replace(/^\s*>> ?/, ''));
    questions.push({ line, end, text: question.text, answer: answer.join('\n'), ...questionKind(question.marks, question.text) });
    line = end;
  }
  return questions;
}

/**
 * The document with one question's answer written in. Like tickTask, `index` and `text` are what
 * the writer saw; null when the question is gone or can't be told from another like it.
 */
export function answerQuestion(body, { index, text, answer }) {
  const questions = questionsIn(body);
  let question = questions[index];
  if (question?.text !== text) {
    const same = questions.filter((other) => other.text === text);
    if (same.length !== 1) return null;
    question = same[0];
  }
  const lines = linesOf(body);
  const indent = questionOn(lines[question.line]).answerIndent;
  const words = String(answer ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  const answerLines = words ? words.split('\n').map((one) => (one ? `${indent}>> ${one}` : `${indent}>>`)) : [];
  lines.splice(question.line + 1, question.end - question.line, ...answerLines);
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

const PENCIL = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25zm17.7-10.2a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';

/**
 * The document as HTML. `canTick` leaves the checkboxes and answer boxes live; each checkbox
 * carries its place in `data-task`, the index tickTask takes, and each answer box its place in
 * `data-question`, the index answerQuestion takes. `editable` marks every block and list item
 * with the lines it came from (`data-lines="first-last"`) and gives it a pencil to edit just those.
 */
export function renderMarkdown(body, { canTick = false, editable = false } = {}) {
  const lines = linesOf(body);
  const html = [];
  let at = 0;
  let taskCount = 0;
  let questionCount = 0;

  const pencil = (first, last) => (editable ? `<button type="button" class="doc-pencil" data-edit-lines="${first}-${last}" aria-label="Edit this part" title="Edit this part">${PENCIL}</button>` : '');
  const lineMark = (first, last) => (editable ? ` data-lines="${first}-${last}"` : '');
  /** A block wrapped so its pencil can sit at its right. */
  const block = (first, inner) => (editable ? `<div class="doc-line"${lineMark(first, at - 1)}>${inner}${pencil(first, at - 1)}</div>` : inner);

  const startsBlock = (line) => QUESTION.test(line) || FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line);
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
        const asked = line.match(TASK) ? null : item[3].match(ITEM_QUESTION);
        if (asked) {
          const first = at;
          at += 1;
          const answer = answerLines();
          items.push({ words: [], question: questionBox(asked[1], asked[2], answer), task: null, inside: [], first, last: at - 1 });
          continue;
        }
        const task = line.match(TASK);
        items.push({ words: [task ? task[4].trim() : item[3]], task: task ? { index: taskCount++, done: task[2] !== ' ' } : null, inside: [], first: at, last: at });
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
        items.at(-1).last = at;
        at += 1;
        continue;
      }
      break;
    }
    const itemHtml = ({ words, question: asked, task, inside, first, last }) => {
      const text = inline(words.join(' '));
      const marks = lineMark(first, last);
      const edit = pencil(first, last);
      if (asked) return editable ? `<li class="doc-line"${marks}>${asked}${edit}${inside.join('')}</li>` : `<li>${asked}${inside.join('')}</li>`;
      if (!task) return editable ? `<li class="doc-line"${marks}><span class="doc-words">${text}</span>${edit}${inside.join('')}</li>` : `<li>${text}${inside.join('')}</li>`;
      const box = `<input type="checkbox" data-task="${task.index}"${task.done ? ' checked' : ''}${canTick ? '' : ' disabled'}>`;
      return `<li class="doc-task${task.done ? ' done' : ''}${editable ? ' doc-line' : ''}"${marks}><label>${box}<span>${text}</span></label>${edit}${inside.join('')}</li>`;
    };
    const tag = ordered ? 'ol' : 'ul';
    const start = ordered && parseInt(marker, 10) !== 1 ? ` start="${parseInt(marker, 10)}"` : '';
    return `<${tag}${start}>${items.map(itemHtml).join('')}</${tag}>`;
  }

  /** The answer lines from `at` on, which are part of the question above them. */
  function answerLines() {
    const answer = [];
    while (at < lines.length && ANSWER.test(lines[at])) answer.push(lines[at++].replace(/^\s*>> ?/, ''));
    return answer;
  }

  /** A question and the box its answer is typed in; the answer lines under it are part of it. */
  function question() {
    const [, , marks, text] = lines[at].match(QUESTION);
    at += 1;
    return questionBox(marks, text, answerLines());
  }

  /** The box, or the checkboxes or round buttons, a question is answered with. */
  function questionBox(marks, text, answer) {
    const index = questionCount++;
    const { kind, label, options } = questionKind(marks, text);
    const off = canTick ? '' : ' disabled';
    const said = `<span class="doc-saved muted" data-question-said="${index}" role="status"></span>`;
    if (kind === 'many' || kind === 'one') {
      const chosen = new Set(answer.map((one) => one.trim()));
      const type = kind === 'many' ? 'checkbox' : 'radio';
      const choices = options.map((option) => `<label><input type="${type}" name="doc-q${index}" value="${escapeHtml(option)}"${chosen.has(option) ? ' checked' : ''}${off}> ${inline(option)}</label>`).join('');
      // A group rather than a fieldset: a legend sits apart from a numbered item's number.
      return `<div class="doc-question doc-choices" role="group" aria-labelledby="doc-q${index}" data-question="${index}" data-kind="${kind}"><p class="doc-ask" id="doc-q${index}">${inline(label)}</p>${choices}${said}</div>`;
    }
    const placeholder = canTick ? 'Type your answer here' : 'Not answered yet';
    const words = answer.join('\n');
    // A short answer someone wrote over several lines keeps its lines rather than losing them.
    const box = kind === 'short' && !words.includes('\n')
      ? `<input type="text" id="doc-q${index}" data-question="${index}" placeholder="${placeholder}" value="${escapeHtml(words)}"${off}>`
      : `<textarea id="doc-q${index}" data-question="${index}" rows="${kind === 'long' ? 5 : 2}" placeholder="${placeholder}"${off}>${escapeHtml(words)}</textarea>`;
    return `<div class="doc-question"><label for="doc-q${index}">${inline(label)}</label>${box}${said}</div>`;
  }

  while (at < lines.length) {
    const line = lines[at];
    const first = at;
    if (!line.trim()) {
      at += 1;
    } else if (QUESTION.test(line)) {
      const inner = question();
      html.push(block(first, inner));
    } else if (FENCE.test(line)) {
      const inner = codeBlock();
      html.push(block(first, inner));
    } else if (HEADING.test(line)) {
      const [, marks, words] = line.match(HEADING);
      // The document's own title is the h2 above it, so its headings start at h3.
      const level = Math.min(6, Math.max(3, marks.length + 1));
      at += 1;
      html.push(block(first, `<h${level}>${inline(words)}</h${level}>`));
    } else if (RULE.test(line)) {
      at += 1;
      html.push(block(first, '<hr>'));
    } else if (startsTable(at)) {
      const inner = table();
      html.push(block(first, inner));
    } else if (LIST_ITEM.test(line)) {
      // Each item has its own pencil, so the list itself needs none.
      html.push(list());
    } else if (QUOTE.test(line)) {
      const quoted = [];
      while (at < lines.length && QUOTE.test(lines[at])) quoted.push(lines[at++].replace(QUOTE, ''));
      html.push(block(first, `<blockquote><p>${inline(quoted.join(' '))}</p></blockquote>`));
    } else {
      const words = [lines[at++].trim()];
      while (at < lines.length && lines[at].trim() && !startsBlock(lines[at]) && !startsTable(at)) words.push(lines[at++].trim());
      html.push(block(first, `<p>${inline(words.join(' '))}</p>`));
    }
  }
  return html.join('\n');
}
