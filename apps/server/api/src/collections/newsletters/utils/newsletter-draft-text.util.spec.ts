import {
  buildDraftPrompt,
  extractSummary,
  parseJsonArray,
  resolveDraftTitle,
} from '@api/collections/newsletters/utils/newsletter-draft-text.util';
import { describe, expect, it } from 'vitest';

describe('parseJsonArray', () => {
  it.each([
    ['Here you go: [{"title":"A"}] thanks', [{ title: 'A' }]],
    ['[1,2]', [1, 2]],
    ['{"title":"A"}', []],
  ])('%s', (value, expected) => {
    expect(parseJsonArray(value)).toEqual(expected);
  });
});

describe('resolveDraftTitle', () => {
  it.each([
    ['# Weekly wins\nBody', 'Weekly wins'],
    ['Plain first line\nBody', 'Plain first line'],
    ['\nBody', 'Fallback topic'],
  ])('%s', (draft, expected) => {
    expect(resolveDraftTitle('Fallback topic', draft)).toBe(expected);
  });
});

describe('extractSummary', () => {
  it('uses the first paragraph after the headings, capped at 500 characters', () => {
    expect(extractSummary('# Title\n\n## Intro\n  First line.  \nNext')).toBe(
      'First line.',
    );
    expect(extractSummary('a'.repeat(600))).toHaveLength(500);
    expect(extractSummary('# Title only')).toBe('');
  });
});

describe('buildDraftPrompt', () => {
  it('includes the brief, past issues and sources that were given', () => {
    const prompt = buildDraftPrompt(
      {
        angle: 'Practical',
        sourceRefs: [
          {
            label: 'Report',
            note: 'Page 2',
            sourceType: 'url',
            url: 'https://example.com',
          },
        ],
        topic: 'Launches',
      },
      'Brand brief',
      [
        {
          content: 'x'.repeat(900),
          id: 'n1',
          label: 'Issue one',
          summary: 'Recap',
          topic: 'Old topic',
        },
      ],
    );

    expect(prompt).toContain(
      'Brand brief\n\nTopic: Launches\n\nAngle: Practical',
    );
    expect(prompt).toContain('- [url] Report (https://example.com): Page 2');
    expect(prompt).toContain('Issue 1 - Issue one\nTopic: Old topic');
    expect(prompt).not.toContain('x'.repeat(801));
    expect(prompt).not.toContain('Instructions:');
  });
});
