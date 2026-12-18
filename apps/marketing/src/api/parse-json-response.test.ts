import { describe, expect, it } from 'vitest';
import { parseJsonResponse } from './parse-json-response';

describe('parseJsonResponse', () => {
  it('parses valid JSON bodies', async () => {
    const response = new Response(JSON.stringify({ ok: true, count: 2 }), {
      status: 200,
    });

    await expect(
      parseJsonResponse<{ ok: boolean; count: number }>(response),
    ).resolves.toEqual({ count: 2, ok: true });
  });

  it('preserves valid JSON null values', async () => {
    const response = new Response('null', { status: 200 });

    await expect(parseJsonResponse<null>(response)).resolves.toBeNull();
  });

  it('returns undefined for an empty or whitespace-only body', async () => {
    await expect(
      parseJsonResponse(new Response('', { status: 200 })),
    ).resolves.toBeUndefined();
    await expect(
      parseJsonResponse(new Response('   \n\t  ', { status: 200 })),
    ).resolves.toBeUndefined();
  });

  it('returns undefined for truncated or malformed JSON instead of throwing SyntaxError', async () => {
    await expect(
      parseJsonResponse(
        new Response('{"url":"https://example', { status: 200 }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      parseJsonResponse(
        new Response('<html>502 Bad Gateway</html>', { status: 200 }),
      ),
    ).resolves.toBeUndefined();
  });
});
