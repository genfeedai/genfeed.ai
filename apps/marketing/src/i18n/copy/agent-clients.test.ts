import { describe, expect, it } from 'vitest';
import { AGENT_CLIENT_SLUGS } from './agent-client-slugs';
import { getAgentClientsCopy } from './agent-clients';

const TRANSLATED = ['fr', 'de', 'es'] as const;
const LEFTOVER_PATTERN = /undefined|NaN|\[object|\$\{/;
const CODE_SPAN_PATTERN = /`[^`]+`/g;
const URL_PATTERN = /https?:\/\/[^\s)]+?(?=[.,;:]?(?:\s|$|\)))/g;

function everyString(value: unknown): string[] {
  if (typeof value === 'function') {
    return everyString(value('Claude', 'https://x.test', 'https://y.test'));
  }
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(everyString);
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).flatMap(everyString);
  }
  return [];
}

describe('agent connect page copy', () => {
  it.each(TRANSLATED)('%s fills every sentence', (locale) => {
    for (const text of everyString(getAgentClientsCopy(locale))) {
      expect(text.trim()).not.toBe('');
      expect(text).not.toMatch(LEFTOVER_PATTERN);
    }
  });

  it.each(TRANSLATED)('%s writes every agent in its own words', (locale) => {
    const english = getAgentClientsCopy('en');
    const copy = getAgentClientsCopy(locale);

    for (const slug of AGENT_CLIENT_SLUGS) {
      expect(copy.clients[slug].about).not.toBe(english.clients[slug].about);
      expect(copy.clients[slug].description).not.toBe(
        english.clients[slug].description,
      );
      expect(copy.installations[slug].instruction).not.toBe(
        english.installations[slug].instruction,
      );
      expect(copy.clients[slug].extraFaq).toHaveLength(
        english.clients[slug].extraFaq.length,
      );
    }
  });

  it.each(TRANSLATED)('%s keeps every command and URL exactly', (locale) => {
    const english = getAgentClientsCopy('en');
    const copy = getAgentClientsCopy(locale);

    for (const slug of AGENT_CLIENT_SLUGS) {
      const sources = [
        [
          english.installations[slug].instruction,
          copy.installations[slug].instruction,
        ],
        [english.clients[slug].about, copy.clients[slug].about],
        ...english.clients[slug].extraFaq.map((item, index) => [
          item.answer,
          copy.clients[slug].extraFaq[index]?.answer ?? '',
        ]),
      ];
      for (const [source, translation] of sources) {
        for (const code of source?.match(CODE_SPAN_PATTERN) ?? []) {
          expect(translation).toContain(code);
        }
        for (const url of source?.match(URL_PATTERN) ?? []) {
          expect(translation).toContain(url);
        }
      }
    }
  });
});
