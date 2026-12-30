import {
  createCacheKey,
  createLocalStorageCache,
  isCacheExpired,
} from '@helpers/data/cache/cache.helper';
import { afterEach, describe, expect, it, vi } from 'vitest';

function createStorage(): Storage {
  const entries = new Map<string, string>();

  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => entries.delete(key),
    setItem: (key: string, value: string) => entries.set(key, value),
  } as Storage;
}

function setBrowserStorage(
  name: 'localStorage' | 'sessionStorage',
  storage: Storage,
): void {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: storage,
    writable: true,
  });
}

function restoreBrowserStorage(
  name: 'localStorage' | 'sessionStorage',
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(globalThis, name, descriptor);
    return;
  }

  Reflect.deleteProperty(globalThis, name);
}

describe('createCacheKey', () => {
  it('joins primitive parts with ":"', () => {
    expect(createCacheKey('user', 42, true)).toBe('user:42:true');
  });

  it('serialises object parts as JSON', () => {
    const key = createCacheKey('posts', { limit: 10, page: 1 });
    expect(key).toBe('posts:{"limit":10,"page":1}');
  });

  it('converts null / undefined to "null"', () => {
    expect(createCacheKey(null, undefined)).toBe('null:null');
  });
});

describe('isCacheExpired', () => {
  it('returns true for a timestamp in the past', () => {
    expect(isCacheExpired(Date.now() - 1000)).toBe(true);
  });

  it('returns false for a timestamp in the future', () => {
    expect(isCacheExpired(Date.now() + 10000)).toBe(false);
  });
});

describe('browser storage caches', () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage',
  );
  const originalSessionStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'sessionStorage',
  );

  afterEach(() => {
    restoreBrowserStorage('localStorage', originalLocalStorage);
    restoreBrowserStorage('sessionStorage', originalSessionStorage);
  });

  it('stores, reads, expires, and removes localStorage entries with callbacks', () => {
    const storage = createStorage();
    const onGet = vi.fn();
    const onRemove = vi.fn();
    const onSet = vi.fn();
    setBrowserStorage('localStorage', storage);

    const cache = createLocalStorageCache<string>({ onGet, onRemove, onSet });

    cache.set('key', 'value');
    expect(cache.get('key')).toBe('value');
    expect(onSet).toHaveBeenCalledWith('key', 'value');
    expect(onGet).toHaveBeenCalledWith('key', 'value');

    cache.set('expired', 'stale', -1);
    expect(cache.get('expired')).toBeNull();
    expect(storage.getItem('cache:expired')).toBeNull();

    cache.remove('key');
    expect(onRemove).toHaveBeenCalledWith('key');
    expect(cache.get('key')).toBeNull();
  });

  it('clears all localStorage entries only for the default prefix', () => {
    const storage = createStorage();
    setBrowserStorage('localStorage', storage);
    storage.setItem('cache:one', '1');
    storage.setItem('other:two', '2');

    createLocalStorageCache().clear();
    expect(storage.length).toBe(0);

    storage.setItem('custom:one', '1');
    storage.setItem('other:two', '2');
    createLocalStorageCache({ prefix: 'custom:' }).clear();

    expect(storage.getItem('custom:one')).toBeNull();
    expect(storage.getItem('other:two')).toBe('2');
  });

  it('never returns a saved copy to another scope, and holds still while the scope is unknown', () => {
    const storage = createStorage();
    setBrowserStorage('localStorage', storage);
    let scope: string | null = 'user_a:org_1';
    const cache = createLocalStorageCache<string>({
      prefix: 'scoped:',
      scope: () => scope,
    });

    cache.set('top', 'a-data');
    expect(storage.getItem('scoped:user_a:org_1:top')).not.toBeNull();
    expect(cache.get('top')).toBe('a-data');

    scope = 'user_b:org_1';
    expect(cache.get('top')).toBeNull();
    scope = 'user_a:org_2';
    expect(cache.get('top')).toBeNull();

    scope = null;
    cache.set('top', 'unscoped');
    cache.remove('top');
    expect(cache.get('top')).toBeNull();
    expect(storage.length).toBe(1);

    cache.clear();
    expect(storage.length).toBe(0);
  });

  // Regression: createLocalStorageCache/createSessionStorageCache are sometimes
  // invoked at module scope (e.g. useDiscoveryTrends.ts), which runs during
  // Next.js SSR/prerender where `localStorage` is not defined. The factory must
  // defer the storage lookup to the method calls so construction never throws.
  it('does not touch localStorage at construction time (SSR-safe)', () => {
    restoreBrowserStorage('localStorage', undefined); // simulate server: no global
    expect(() => createLocalStorageCache({ prefix: 'trends:' })).not.toThrow();
  });
});
