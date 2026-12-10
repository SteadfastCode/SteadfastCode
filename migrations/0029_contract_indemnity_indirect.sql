-- Two standard lines for the website contract (2026-12-10, Daniel, from his tech E&O insurance
-- application, which asks whether contracts limit consequential damages and carry an indemnity):
-- s-yours-5, the client covers a claim over the words, photos and logos they gave for the site
-- (it follows s-yours-4, where they confirm they have the right to use them), and s-nop-5, neither
-- side owes the other indirect losses, beside the existing cap in s-nop-4. The wording should get a
-- one-time lawyer review. The seed is standardLines in src/data/agreement.ts, and
-- test/agreement.test.js checks the two agree.
--
-- A standard line's position is its place in the whole list, so the rows after the two new ones
-- move down to make room. Nothing in the admin reorders standard lines, so every position here is
-- the one migration 0017 gave it, or the new one.
--
-- A signed contract is unaffected: the library's wording isn't part of the signature's key, and
-- the signed copy keeps the text that was signed. A contract not yet signed shows the new lines.

INSERT INTO contract_lines (id, section_id, text, created_at, standard, locked, position) VALUES
('s-yours-5', 'your-part', 'If someone claims that something you gave me for the site (words, photos, logos) infringes their rights, you’ll cover the cost of that claim, reasonable legal fees included, and I can take it down until it’s sorted out.', '2026-12-10T00:00:00Z', 1, 0, 16),
('s-nop-5', 'no-promise', 'Neither of us is responsible to the other for indirect losses, like lost profits, lost sales or lost data, even if we knew they could happen.', '2026-12-10T00:00:00Z', 1, 0, 24);

UPDATE contract_lines SET position = CASE id
  WHEN 's-who' THEN 0
  WHEN 's-build-head' THEN 1
  WHEN 's-build-list' THEN 2
  WHEN 's-build-extra' THEN 3
  WHEN 's-price' THEN 4
  WHEN 's-halves' THEN 5
  WHEN 's-deposit-1' THEN 6
  WHEN 's-deposit-2' THEN 7
  WHEN 's-timing-1' THEN 8
  WHEN 's-timing-2' THEN 9
  WHEN 's-changes-1' THEN 10
  WHEN 's-changes-2' THEN 11
  WHEN 's-yours-1' THEN 12
  WHEN 's-yours-2' THEN 13
  WHEN 's-yours-3' THEN 14
  WHEN 's-yours-4' THEN 15
  WHEN 's-yours-5' THEN 16
  WHEN 's-own-1' THEN 17
  WHEN 's-own-2' THEN 18
  WHEN 's-own-3' THEN 19
  WHEN 's-nop-1' THEN 20
  WHEN 's-nop-2' THEN 21
  WHEN 's-nop-3' THEN 22
  WHEN 's-nop-4' THEN 23
  WHEN 's-nop-5' THEN 24
  WHEN 's-fine-1' THEN 25
  WHEN 's-fine-2' THEN 26
  WHEN 's-fine-3' THEN 27
END
WHERE standard = 1 AND id IN ('s-who', 's-build-head', 's-build-list', 's-build-extra', 's-price', 's-halves', 's-deposit-1', 's-deposit-2', 's-timing-1', 's-timing-2', 's-changes-1', 's-changes-2', 's-yours-1', 's-yours-2', 's-yours-3', 's-yours-4', 's-yours-5', 's-own-1', 's-own-2', 's-own-3', 's-nop-1', 's-nop-2', 's-nop-3', 's-nop-4', 's-nop-5', 's-fine-1', 's-fine-2', 's-fine-3');
