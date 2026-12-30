import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type CreateApiKeyInput,
  createApiKey,
  listApiKeys,
  revokeApiKey,
  rotateApiKey,
} from '../../src/api/api-keys';
import { API_KEY, type ApiRequest, reply, resource, serveApi } from '../support/fake-api';

interface StoredKey {
  category?: string;
  id: string;
  isRevoked: boolean;
  key?: string;
  label?: string;
  scopes?: string[];
}

let keys: StoredKey[];
let requests: ApiRequest[];

function storeKeys(count: number) {
  keys = Array.from({ length: count }, (_, index) => ({
    id: `key-${index + 1}`,
    isRevoked: false,
    label: `Key ${index + 1}`,
  }));
}

/** The key endpoints: pages of at most 100, and `category` stored as sent. */
function answer({ body, method, path, query }: ApiRequest) {
  const single = (key: StoredKey) => reply({ data: resource('api-key', key) });

  if (path === '/api-keys' && method === 'GET') {
    const limit = Math.min(Number(query.limit ?? 10), 100);
    const page = Number(query.page ?? 1);
    return reply({
      data: keys
        .slice((page - 1) * limit, page * limit)
        .map((stored) => resource('api-key', stored)),
      links: {
        pagination: { limit, page, pages: Math.ceil(keys.length / limit), total: keys.length },
      },
    });
  }
  if (path === '/api-keys' && method === 'POST') {
    const created = {
      ...(body as Partial<StoredKey>),
      id: 'key-new',
      isRevoked: false,
      key: 'gf_test_created',
    };
    keys.push(created);
    return single(created);
  }

  const [, collection, id, action] = path.split('/');
  const stored = collection === 'api-keys' ? keys.find((key) => key.id === id) : undefined;
  if (!stored) return undefined;
  if (method === 'DELETE' && !action) {
    stored.isRevoked = true;
    return single(stored);
  }
  if (method === 'POST' && action === 'rotate') {
    stored.key = 'gf_test_rotated';
    return single(stored);
  }
  return undefined;
}

describe('api/api-keys', () => {
  beforeEach(() => {
    storeKeys(2);
    ({ requests } = serveApi(answer));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('lists the keys with the saved credentials', async () => {
    const result = await listApiKeys();

    expect(result.map((key) => [key.id, key.label])).toEqual([
      ['key-1', 'Key 1'],
      ['key-2', 'Key 2'],
    ]);
    expect(requests.map((request) => request.authorization)).toEqual([`Bearer ${API_KEY}`]);
  });

  it.each([
    [0, 1],
    [100, 1],
    [101, 2],
    [201, 3],
  ])('returns all %i keys in %i pages', async (count, pages) => {
    storeKeys(count);

    const result = await listApiKeys();

    expect(result.map((key) => key.id)).toEqual(keys.map((key) => key.id));
    expect(requests).toHaveLength(pages);
  });

  it('reads an answer without page numbers as the whole list', async () => {
    ({ requests } = serveApi(() => reply({ data: [resource('api-key', { id: 'key-1' })] })));

    expect((await listApiKeys()).map((key) => key.id)).toEqual(['key-1']);
    expect(requests).toHaveLength(1);
  });

  it('creates a Genfeed key and returns its secret', async () => {
    const result = await createApiKey({ label: 'MCP', scopes: ['videos:read'] });

    expect(result.key).toBe('gf_test_created');
    expect(keys.at(-1)).toMatchObject({
      category: 'GENFEEDAI',
      label: 'MCP',
      scopes: ['videos:read'],
    });
  });

  it('does not let a caller choose another key category', async () => {
    await createApiKey({
      category: 'heygen',
      label: 'MCP',
    } as unknown as CreateApiKeyInput);

    expect(keys.at(-1)).toMatchObject({ category: 'GENFEEDAI', label: 'MCP' });
  });

  it('revokes only the given key', async () => {
    const result = await revokeApiKey('key-1');

    expect(result).toMatchObject({ id: 'key-1', isRevoked: true });
    expect(keys.map((key) => key.isRevoked)).toEqual([true, false]);
  });

  it('rotates only the given key and returns the new secret', async () => {
    const result = await rotateApiKey('key-2');

    expect(result).toMatchObject({ id: 'key-2', key: 'gf_test_rotated' });
    expect(keys.map((key) => key.key)).toEqual([undefined, 'gf_test_rotated']);
  });
});
