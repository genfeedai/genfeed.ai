import { expect, it } from 'vitest';
import { aiAssistant } from './ai-assistant';

it.each([
  ['', 'https://www.perplexity.ai/search', 'Perplexity'],
  ['', 'https://gemini.google.com/', 'Gemini'],
  ['?utm_source=CLAUDE', '', 'Claude'],
  ['?utm_source=newsletter', 'https://chatgpt.com', undefined],
  ['', 'https://fakechatgpt.com/', undefined],
  ['', 'https://google.com/search', undefined],
  ['', 'invalid', undefined],
])(
  'recognizes only known assistant sources %s %s',
  (search, referrer, expected) => {
    expect(aiAssistant(search, referrer)).toBe(expected);
  },
);
