import { beforeEach, describe, expect, it, vi } from 'vitest';

const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath }));

const { POST } = await import('./route');

function ask(body: unknown, token: string | null = 'secret-token') {
  return POST(
    new Request('https://genfeed.ai/api/revalidate', {
      body: JSON.stringify(body),
      headers: {
        'content-type': 'application/json',
        ...(token ? { 'x-revalidate-token': token } : {}),
      },
      method: 'POST',
    }),
  );
}

describe('POST /api/revalidate', () => {
  beforeEach(() => {
    revalidatePath.mockReset();
    process.env.GENFEEDAI_REVALIDATE_TOKEN = 'secret-token';
  });

  it('refuses a request without the token, and one with the wrong token', async () => {
    expect((await ask({ handle: 'mantella' }, null)).status).toBe(401);
    expect((await ask({ handle: 'mantella' }, 'nope')).status).toBe(401);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('is not configured without a token on this deployment', async () => {
    delete process.env.GENFEEDAI_REVALIDATE_TOKEN;

    expect((await ask({ handle: 'mantella' })).status).toBe(503);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('refreshes the profile and each article page, with its Markdown copy', async () => {
    const response = await ask({
      articleSlugs: ['old-title', 'new-title'],
      handle: 'mantella',
    });

    expect(response.status).toBe(200);
    expect(revalidatePath.mock.calls.map(([path]) => path)).toEqual([
      '/creator-profile/mantella',
      '/creator-profile/mantella/articles/old-title',
      '/creator-profile/mantella/articles/old-title/markdown',
      '/creator-profile/mantella/articles/new-title',
      '/creator-profile/mantella/articles/new-title/markdown',
    ]);
  });

  it('refreshes only the profile when no article is named', async () => {
    await ask({ handle: 'mantella' });

    expect(revalidatePath.mock.calls.map(([path]) => path)).toEqual([
      '/creator-profile/mantella',
    ]);
  });

  it.each([
    [{ handle: '../admin' }],
    [{ handle: 'Mantella' }],
    [{ handle: 'mantella', articleSlugs: ['../x'] }],
    [{ handle: 'mantella', articleSlugs: 'not-a-list' }],
    [{}],
  ])('rejects %j', async (body) => {
    expect((await ask(body)).status).toBe(400);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
