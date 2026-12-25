import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

import { citedParagraphs, paragraphKeys, rules } from '../src/data.js';

const require = createRequire(import.meta.url);
const applicability = require('colregs/data/applicability.json') as { entries: { cite: string }[] };

const paths = Object.keys(rules.paragraphs);
const ruleNumbers = [...new Set(paths.map((p) => rules.paragraphs[p].rule))];

describe('a bare rule number', () => {
  it.each(ruleNumbers)('%s denotes every paragraph of the rule', (n) => {
    const whole = paths.filter((p) => p === n || p.startsWith(`${n}(`));
    expect(paragraphKeys(n)).toEqual(whole);
  });

  // evaluate cites these bare, and cited_paragraphs must hold that one only.
  const bare = [...new Set(applicability.entries.map((e) => e.cite))].filter((c) =>
    /^\d+$/.test(c),
  );

  it.each(bare)('%s, as evaluate cites it, is one paragraph', (cite) => {
    expect(citedParagraphs([cite])).toEqual({ [cite]: rules.paragraphs[cite].text });
  });
});
