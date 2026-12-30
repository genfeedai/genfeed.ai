import { describeDevice } from '@api/auth/shared/device-description.util';
import { describe, expect, it } from 'vitest';

const describeAgent = (userAgent: string | null, desktopApiKeyId = '') =>
  describeDevice({ desktopApiKeyId: desktopApiKeyId || null, userAgent });

describe('describeDevice', () => {
  it.each([
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
      'Chrome',
      'macOS',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      'Edge',
      'Windows',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
      'Safari',
      'iPhone',
    ],
    [
      'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
      'Chrome',
      'Android',
    ],
    [
      'Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0',
      'Firefox',
      'Linux',
    ],
  ])('names the browser and system of %s', (userAgent, browser, os) => {
    expect(describeAgent(userAgent)).toEqual({ browser, kind: 'browser', os });
  });

  it.each([
    ['Genfeed app on iPhone 17 Pro', 'iPhone 17 Pro'],
    ['Genfeed app on', undefined],
    ['Genfeed/42 CFNetwork/3860.100.1 Darwin/25.1.0', undefined],
    ['okhttp/4.12.0', undefined],
  ])('recognizes the phone app from %s', (userAgent, name) => {
    expect(describeAgent(userAgent)).toEqual({ kind: 'phone', name });
  });

  it('recognizes a computer by its desktop key, whatever it reports', () => {
    expect(describeAgent('Genfeed Desktop on Mac', 'key')).toEqual({
      kind: 'desktop',
      name: 'Mac',
    });
    expect(describeAgent('node', 'key')).toEqual({ kind: 'desktop' });
    expect(describeAgent(null, 'key')).toEqual({ kind: 'desktop' });
  });

  it('tells the command line from the desktop app', () => {
    expect(describeAgent('Genfeed CLI', 'key')).toEqual({
      kind: 'other',
      name: 'Genfeed CLI',
    });
  });

  it('does not guess about an unknown device', () => {
    expect(describeAgent('')).toEqual({ kind: 'other' });
    expect(describeAgent('SomeTool/1.0')).toEqual({ kind: 'other' });
  });

  it('keeps a reported name short and printable', () => {
    const { name } = describeAgent(
      `Genfeed app on \u202Eevil\u0000${'x'.repeat(200)}`,
    );
    expect(name).toBe(`evil${'x'.repeat(56)}`);
  });
});
