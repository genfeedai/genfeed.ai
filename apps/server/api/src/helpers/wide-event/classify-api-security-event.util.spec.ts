import { classifyApiSecurityEvent } from '@api/helpers/wide-event/classify-api-security-event.util';
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';

const requestTo = (path: string) => ({ path }) as Request;

describe('classifyApiSecurityEvent', () => {
  it('names a rejected webhook call', () => {
    expect(
      classifyApiSecurityEvent(requestTo('/v1/webhooks/vercel'), 401),
    ).toBe('webhook_signature_invalid');
  });

  it('names a refused admin route', () => {
    expect(classifyApiSecurityEvent(requestTo('/v1/admin/users'), 403)).toBe(
      'admin_access_refused',
    );
  });

  it('leaves everything else to the status', () => {
    expect(
      classifyApiSecurityEvent(requestTo('/v1/posts'), 401),
    ).toBeUndefined();
    expect(
      classifyApiSecurityEvent(requestTo('/v1/admin/users'), 401),
    ).toBeUndefined();
    expect(
      classifyApiSecurityEvent(requestTo('/v1/webhooks/stripe'), 400),
    ).toBeUndefined();
  });
});
