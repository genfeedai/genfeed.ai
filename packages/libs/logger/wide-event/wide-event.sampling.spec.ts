import { describe, expect, it } from 'vitest';
import type { WideEventRecord } from './wide-event.interface';
import {
  shouldKeepWideEvent,
  WIDE_EVENT_BASELINE_SAMPLE_RATE,
  WIDE_EVENT_SLOW_JOB_MS,
  WIDE_EVENT_SLOW_MS,
} from './wide-event.sampling';
import { SecurityEventBudget } from './wide-event.security';

function createEvent(fields: Record<string, unknown>): WideEventRecord {
  return {
    duration_ms: 30,
    kind: 'http',
    outcome: 'success',
    request_id: 'req-1',
    service: 'api',
    span_id: 'span-1',
    status_code: 200,
    timestamp: '2026-11-05T00:00:00.000Z',
    trace_id: 'trace-1',
    ...fields,
  };
}

const NEVER_SAMPLED = () => 0.99;
const ALWAYS_SAMPLED = () => 0;

describe('shouldKeepWideEvent', () => {
  it.each([
    ['a server error', { outcome: 'error', status_code: 500 }],
    [
      'a job failure',
      { kind: 'job', outcome: 'error', status_code: undefined },
    ],
    ['an auth rejection', { outcome: 'client_error', status_code: 401 }],
    ['a forbidden request', { outcome: 'client_error', status_code: 403 }],
    ['a validation failure', { outcome: 'client_error', status_code: 400 }],
    ['a slow request', { duration_ms: WIDE_EVENT_SLOW_MS + 1 }],
    ['a request that took a second and a half', { duration_ms: 1_500 }],
    [
      'a very slow job',
      { duration_ms: WIDE_EVENT_SLOW_JOB_MS + 1, kind: 'job' },
    ],
    ['an enterprise user', { user: { subscription_tier: 'enterprise' } }],
    ['a super admin', { user: { is_super_admin: true } }],
  ])('always keeps %s', (_label, fields) => {
    const event = createEvent(fields);

    expect(shouldKeepWideEvent(event, NEVER_SAMPLED)).toBe(true);
    expect(event.sample_rate).toBe(1);
  });

  it.each([
    ['a 404 probe', { outcome: 'client_error', status_code: 404 }],
    ['a rate-limited request', { outcome: 'client_error', status_code: 429 }],
    ['a job that ran for a minute', { duration_ms: 60_000, kind: 'job' }],
    ['a fast success', {}],
    ['a request just under a second', { duration_ms: 900 }],
  ])('thins %s to the baseline rate', (_label, fields) => {
    expect(shouldKeepWideEvent(createEvent(fields), NEVER_SAMPLED)).toBe(false);

    const kept = createEvent(fields);
    expect(shouldKeepWideEvent(kept, ALWAYS_SAMPLED)).toBe(true);
    expect(kept.sample_rate).toBe(WIDE_EVENT_BASELINE_SAMPLE_RATE);
  });

  it('keeps a security event in full, even a 429 that is otherwise sampled', () => {
    const event = createEvent({
      client_ip: '203.0.113.9',
      outcome: 'client_error',
      security_event: 'rate_limited',
      status_code: 429,
    });

    expect(
      shouldKeepWideEvent(event, NEVER_SAMPLED, new SecurityEventBudget()),
    ).toBe(true);
    expect(event.sample_rate).toBe(1);
  });

  it('drops security events from one address once its budget is spent', () => {
    const budget = new SecurityEventBudget(() => 0);
    const kept = Array.from({ length: 100 }, () =>
      shouldKeepWideEvent(
        createEvent({
          client_ip: '203.0.113.9',
          outcome: 'client_error',
          security_event: 'auth_failed',
          status_code: 401,
        }),
        NEVER_SAMPLED,
        budget,
      ),
    ).filter(Boolean);

    expect(kept.length).toBeLessThan(100);
    expect(kept.length).toBeGreaterThan(0);
  });
});
