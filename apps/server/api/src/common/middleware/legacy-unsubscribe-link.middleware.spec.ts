import { createLegacyUnsubscribeLinkRewrite } from '@api/common/middleware/legacy-unsubscribe-link.middleware';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

function run(method: string, url: string): string {
  const path = new URL(url, 'http://localhost').pathname;
  const req = { method, path, url } as Request;
  const next = vi.fn() as unknown as NextFunction;

  createLegacyUnsubscribeLinkRewrite('v1')(req, {} as Response, next);

  expect(next).toHaveBeenCalledOnce();
  return req.url;
}

describe('createLegacyUnsubscribeLinkRewrite', () => {
  it('prefixes the unsubscribe link emails carry and keeps the token', () => {
    expect(run('GET', '/lifecycle-emails/unsubscribe?token=a_b-c')).toBe(
      '/v1/lifecycle-emails/unsubscribe?token=a_b-c',
    );
  });

  it('prefixes the invitation link emails carry and keeps the token', () => {
    expect(run('GET', '/accept-invitation?token=a_b-c')).toBe(
      '/v1/accept-invitation?token=a_b-c',
    );
  });

  it('leaves other paths, methods and the prefixed path alone', () => {
    expect(run('POST', '/lifecycle-emails/unsubscribe?token=x')).toBe(
      '/lifecycle-emails/unsubscribe?token=x',
    );
    expect(run('GET', '/v1/lifecycle-emails/unsubscribe?token=x')).toBe(
      '/v1/lifecycle-emails/unsubscribe?token=x',
    );
    expect(run('GET', '/lifecycle-emails/other')).toBe(
      '/lifecycle-emails/other',
    );
  });
});
