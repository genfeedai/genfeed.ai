import { describe, expect, it } from 'vitest';
import {
  evaluateUnusedKeys,
  findUnusedKeys,
  isKeyRead,
  type MessageKey,
  readAllowance,
  readMessageKeys,
  scanSource,
} from './check-unused-message-keys';

const usage = scanSource([
  "const t = useTranslations('loginForm'); t('back'); t('loginForm.submit');",
  't(`status.${state}`); t(`${section}.heading`);',
  'const short = `a${x}`;',
]);

describe('isKeyRead', () => {
  it('reads a key by its last segment', () => {
    expect(isKeyRead('loginForm.back', usage)).toBe(true);
  });

  it('reads a key by its last two segments', () => {
    expect(isKeyRead('pages.loginForm.submit', usage)).toBe(true);
  });

  it('reads a key built from a template with a fixed start', () => {
    expect(isKeyRead('status.published', usage)).toBe(true);
  });

  it('reads a key built from a template with a fixed end', () => {
    expect(isKeyRead('billing.heading', usage)).toBe(true);
  });

  it('ignores a template piece too short to prove anything', () => {
    expect(isKeyRead('abc.def', usage)).toBe(false);
  });

  it('reports a key no literal names', () => {
    expect(isKeyRead('loginForm.forgotPassword', usage)).toBe(false);
  });
});

describe('findUnusedKeys', () => {
  it('returns only the keys nothing reads', () => {
    const keys: MessageKey[] = [
      { file: 'common.json', key: 'loginForm.back' },
      { file: 'common.json', key: 'loginForm.forgotPassword' },
    ];
    expect(findUnusedKeys(keys, usage)).toEqual([keys[1]]);
  });
});

describe('evaluateUnusedKeys', () => {
  const unused: MessageKey[] = [{ file: 'ui.json', key: 'a.b' }];

  it('fails a new unused key', () => {
    expect(
      evaluateUnusedKeys([], unused, new Set(['ui.json|a.b'])).map(
        (violation) => violation.type,
      ),
    ).toEqual(['new']);
  });

  it('passes an allowed unused key', () => {
    expect(
      evaluateUnusedKeys(['ui.json|a.b'], unused, new Set(['ui.json|a.b'])),
    ).toEqual([]);
  });

  it('fails an allowance for a key that is now read or gone', () => {
    expect(
      evaluateUnusedKeys(['ui.json|x.y'], [], new Set()).map(
        (violation) => violation.type,
      ),
    ).toEqual(['stale']);
  });
});

describe('message catalog', () => {
  it('has no unused key and an empty allowance', () => {
    expect(readAllowance()).toEqual([]);
  });

  it('reads every leaf of the English catalog', () => {
    expect(readMessageKeys().length).toBeGreaterThan(1000);
  });
});
