import { describe, expect, it } from 'vitest';
import type { WideEventRecord } from './wide-event.interface';
import {
  deriveSecurityEvent,
  SecurityEventBudget,
} from './wide-event.security';

function securityEvent(clientIp: string): WideEventRecord {
  return {
    client_ip: clientIp,
    kind: 'http',
    request_id: 'r',
    security_event: 'auth_failed',
    service: 'api',
    span_id: 's',
    timestamp: '2026-12-07T00:00:00.000Z',
    trace_id: 't',
  };
}

describe('deriveSecurityEvent', () => {
  it('names the failing statuses and nothing else', () => {
    expect(deriveSecurityEvent(401)).toBe('auth_failed');
    expect(deriveSecurityEvent(403)).toBe('access_denied');
    expect(deriveSecurityEvent(429)).toBe('rate_limited');
    expect(deriveSecurityEvent(404)).toBeUndefined();
    expect(deriveSecurityEvent(200)).toBeUndefined();
  });
});

describe('SecurityEventBudget', () => {
  it('writes a bounded number of lines for a flood from one address', () => {
    const time = 0;
    const budget = new SecurityEventBudget(() => time);

    const written = Array.from({ length: 1_000 }, () =>
      budget.admit(securityEvent('203.0.113.9')),
    ).filter(Boolean);

    expect(written).toHaveLength(30);
  });

  it('bounds a flood spread across many addresses for the whole process', () => {
    const budget = new SecurityEventBudget(() => 0);

    const written = Array.from({ length: 2_000 }, (_, index) =>
      budget.admit(securityEvent(`198.51.100.${index}`)),
    ).filter(Boolean);

    expect(written).toHaveLength(300);
  });

  it('reports how many events it dropped on the next one it writes', () => {
    let time = 0;
    const budget = new SecurityEventBudget(() => time);
    for (let index = 0; index < 35; index += 1) {
      budget.admit(securityEvent('203.0.113.9'));
    }

    time = 61_000;
    const next = securityEvent('203.0.113.9');

    expect(budget.admit(next)).toBe(true);
    expect(next.suppressed_security_events).toBe(5);
  });
});
