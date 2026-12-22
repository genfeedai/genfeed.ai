import type { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { createPromiseHttpAdapter } from './promise-http-adapter.util';

function createHttpService() {
  return {
    get: vi.fn(() => of({ data: { verb: 'get' } })),
    patch: vi.fn(() => of({ data: { verb: 'patch' } })),
    post: vi.fn(() => of({ data: { verb: 'post' } })),
  };
}

describe('createPromiseHttpAdapter', () => {
  it('resolves each request to the response body', async () => {
    const http = createHttpService();
    const adapter = createPromiseHttpAdapter(http as unknown as HttpService);

    await expect(adapter.get('http://api.test/a')).resolves.toEqual({
      verb: 'get',
    });
    await expect(adapter.post('http://api.test/a', {})).resolves.toEqual({
      verb: 'post',
    });
    await expect(adapter.patch('http://api.test/a', {})).resolves.toEqual({
      verb: 'patch',
    });
  });

  it('sends headers only when they are given', async () => {
    const http = createHttpService();
    const adapter = createPromiseHttpAdapter(http as unknown as HttpService);
    const headers = { Authorization: 'Bearer secret' };

    await adapter.get('http://api.test/a', headers);
    await adapter.patch('http://api.test/a', { status: 'x' });

    expect(http.get).toHaveBeenCalledWith('http://api.test/a', { headers });
    expect(http.patch).toHaveBeenCalledWith(
      'http://api.test/a',
      { status: 'x' },
      undefined,
    );
  });

  it('rejects with the transport error', async () => {
    const http = createHttpService();
    http.get.mockReturnValue(throwError(() => new Error('ECONNREFUSED')));
    const adapter = createPromiseHttpAdapter(http as unknown as HttpService);

    await expect(adapter.get('http://api.test/a')).rejects.toThrow(
      'ECONNREFUSED',
    );
  });
});
