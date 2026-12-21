import {
  fillCommenterName,
  hasCommenterNamePlaceholder,
  readCommenterName,
} from '@api/collections/social-inbox/services/social-inbox-commenter-name.util';
import { describe, expect, it } from 'vitest';

function fastestMs(text: string): number {
  let fastest = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 3; run += 1) {
    const startedAt = performance.now();
    fillCommenterName(text);
    fastest = Math.min(fastest, performance.now() - startedAt);
  }
  return fastest;
}

describe('fillCommenterName', () => {
  it('takes time in step with the length of a run of spaces', () => {
    const textWith = (spaces: number) =>
      `Hi${' '.repeat(spaces)}there {{name}}`;
    const small = fastestMs(textWith(10_000));
    const large = fastestMs(textWith(40_000));

    // Four times the input: about 4x when linear, about 16x when quadratic.
    expect(large).toBeLessThan(Math.max(small, 25) * 10);
  }, 120_000);

  it('drops every run of spaces before a placeholder', () => {
    expect(fillCommenterName('Done   {{name}}  \t{{name}}!')).toBe('Done!');
  });

  it('puts the name in every placeholder, any spacing or case', () => {
    expect(
      fillCommenterName('Hey {{name}}! {{ Name }}, here it is', 'Ana'),
    ).toBe('Hey Ana! Ana, here it is');
  });

  it('keeps a name with replacement patterns as written', () => {
    expect(fillCommenterName('Hi {{name}}', '$& $1')).toBe('Hi $& $1');
  });

  it('leaves text without a placeholder untouched', () => {
    expect(fillCommenterName('  - here is the link ', 'Ana')).toBe(
      '  - here is the link ',
    );
    expect(fillCommenterName('Here is the link')).toBe('Here is the link');
  });

  it('drops the placeholder and its space when no name is known', () => {
    expect(fillCommenterName('Thanks {{name}}! Link: https://x.co')).toBe(
      'Thanks! Link: https://x.co',
    );
    expect(fillCommenterName('Hey {{name}}, check your DMs')).toBe(
      'Hey, check your DMs',
    );
  });

  it('opens the sentence cleanly when the reply started with the name', () => {
    expect(fillCommenterName('{{name}}, here is the link')).toBe(
      'Here is the link',
    );
  });
});

describe('hasCommenterNamePlaceholder', () => {
  it('finds the placeholder on repeated calls', () => {
    expect(hasCommenterNamePlaceholder('Hi {{name}}')).toBe(true);
    expect(hasCommenterNamePlaceholder('Hi {{name}}')).toBe(true);
    expect(hasCommenterNamePlaceholder('Hi there')).toBe(false);
  });
});

describe('readCommenterName', () => {
  it('prefers the display name', () => {
    expect(
      readCommenterName({
        participantExternalId: 'user-1',
        participantHandle: 'ana_k',
        participantName: 'Ana K',
      }),
    ).toBe('Ana K');
  });

  it('skips an id or a profile URL standing in for the name', () => {
    expect(
      readCommenterName({
        participantExternalId: 'urn:li:person:1',
        participantHandle: null,
        participantName: 'urn:li:person:1',
      }),
    ).toBeUndefined();
    expect(
      readCommenterName({
        participantExternalId: 'channel-1',
        participantHandle: 'https://www.youtube.com/channel/channel-1',
        participantName: '  ',
      }),
    ).toBeUndefined();
  });

  it('falls back to the handle', () => {
    expect(
      readCommenterName({
        participantExternalId: 'user-1',
        participantHandle: 'ana_k',
        participantName: null,
      }),
    ).toBe('ana_k');
  });
});
