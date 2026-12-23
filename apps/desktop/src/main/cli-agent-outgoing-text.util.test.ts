import { describe, expect, it } from 'bun:test';
import { createToolTextCleaner } from './cli-agent-outgoing-text.util';

const redactSecrets = (value: string) =>
  value.replace(/\bgf_\w+/g, '[redacted]');
const clean = createToolTextCleaner({
  folders: ['/Users/ada/work/site', null],
  homeDir: '/Users/ada',
  redactSecrets,
});

describe('createToolTextCleaner', () => {
  it.each([
    [
      '{"file_path":"/Users/ada/work/site/src/a.ts"}',
      '{"file_path":"src/a.ts"}',
    ],
    ['ls /Users/ada/work/site', 'ls .'],
    ['cat /Users/ada/work/site-old/a.ts', 'cat ~/work/site-old/a.ts'],
    ['cat /Users/ada/.zshrc', 'cat ~/.zshrc'],
    ['cd /Users/ada && ls', 'cd ~ && ls'],
    ['/home/grace/a.ts:3', '~/a.ts:3'],
    ['{"file_path":"/Users/ad', '{"file_path":"~'],
    ['key gf_live_123', 'key [redacted]'],
    ['https://genfeed.ai/users/ada/home', 'https://genfeed.ai/users/ada/home'],
  ])('sends %p as %p', (value, expected) => {
    expect(clean(value)).toBe(expected);
  });

  it('knows a Windows folder, also inside JSON and with a space in the name', () => {
    const cleanWindows = createToolTextCleaner({
      folders: ['C:\\Users\\Ada Byron\\site'],
      homeDir: 'C:\\Users\\Ada Byron',
      redactSecrets,
    });
    expect(
      cleanWindows(JSON.stringify({ a: 'C:\\Users\\Ada Byron\\site\\a.ts' })),
    ).toBe('{"a":"a.ts"}');
    expect(cleanWindows('type C:\\Users\\Ada Byron\\notes.txt')).toBe(
      'type ~\\notes.txt',
    );
  });
});
