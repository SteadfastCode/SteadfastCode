// "How did you hear about me?" on the contact form (2026-12-10, Daniel). Optional: a visitor who
// skips it sends the form just the same. The answer is stored on the lead as one line of text in
// `leads.heard_from` (migrations/0033_heard_from.sql), the choice's label plus whatever they typed
// in the box beside it, so the board shows it as written and an old answer still reads right if
// the list below changes later.

export const HEARD_FROM = [
  { value: 'search', label: 'Google or another search' },
  { value: 'ai', label: 'An AI assistant, like ChatGPT' },
  { value: 'referral', label: 'A friend, client or someone I know' },
  { value: 'site', label: 'A website I built' },
  { value: 'social', label: 'Social media' },
  { value: 'local', label: 'A local group, church or event' },
  { value: 'other', label: 'Something else' },
];

export const HEARD_DETAIL_MAX = 200;

/**
 * The stored line for a choice and its detail: "A friend, client or someone I know: Jane at the
 * bakery". An unknown choice with a detail keeps the detail; neither gives '' (not asked or skipped).
 */
export function heardFromText(choice, detail) {
  const picked = HEARD_FROM.find((option) => option.value === String(choice ?? '').trim());
  const said = String(detail ?? '').replace(/\s+/g, ' ').trim().slice(0, HEARD_DETAIL_MAX);
  if (picked && said) return `${picked.label}: ${said}`;
  if (picked) return picked.label;
  return said;
}
