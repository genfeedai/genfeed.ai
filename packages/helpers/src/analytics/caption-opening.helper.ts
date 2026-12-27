import type { CaptionOpeningType } from '@genfeedai/contracts/interfaces';

// Most specific first. A numbered list is also a number, a POV can ask a question.
const RULES: readonly [CaptionOpeningType, RegExp, string][] = [
  ['pov', /^pov\b/i, 'POV: you [situation]'],
  ['question', /[?？]$/, 'How do you [task]?'],
  [
    'list',
    /^(?:top\s+\d+\b|\d+\s+(?:[\p{L}-]+\s+){0,2}(?:ways|tips|tools|steps|ideas|things|reasons|mistakes|hacks|rules|lessons|secrets|signs)\b)/iu,
    '[Number] ways to [result]',
  ],
  ['number', /^\d/, '[Number] [units] to [result]'],
  [
    'command',
    /^(?:stop|start|try|watch|save|use|avoid|learn|meet|build|make|check|imagine|don['’]t)\s+/i,
    'Try [action] to [result]',
  ],
  ['versus', /\S\s+(?:vs\.?|versus)\s+\S/i, '[Option A] vs [option B]'],
];

const LEADING_DECORATION = /^[^\p{L}\p{N}#@\r\n]+/u;
const FIRST_SENTENCE =
  /^[^\r\n!?？。！]*?(?:[!?？。！]|(?<!\bvs)\.(?=\s|$)|(?=[\r\n]|$))/iu;

/** Only the first line or sentence. Historic excerpts have lost their line breaks. */
export function classifyCaptionOpening(text: string | null) {
  const opening = text
    ?.trim()
    .replace(LEADING_DECORATION, '')
    .match(FIRST_SENTENCE)?.[0];
  if (!opening) return null;
  for (const [type, pattern, formula] of RULES) {
    if (pattern.test(opening)) return { formula, type };
  }
  return null;
}
