import {
  ConnectionsPerAddress,
  RejectedConnectionLogBudget,
  resolveSocketAddress,
} from '@libs/websockets/connection-guard';
import { describe, expect, it } from 'vitest';

describe('RejectedConnectionLogBudget', () => {
  it('bounds the lines one address writes in a window and counts the rest', () => {
    let time = 0;
    const budget = new RejectedConnectionLogBudget(() => time);

    const written = Array.from({ length: 1_000 }, () =>
      budget.admit('203.0.113.7'),
    ).filter((decision) => decision.write);

    expect(written).toHaveLength(3);

    time += 60_000;
    expect(budget.admit('203.0.113.7')).toEqual({
      suppressed: 997,
      write: true,
    });
  });

  it('bounds the lines the whole process writes when the addresses vary', () => {
    const budget = new RejectedConnectionLogBudget(() => 0);

    const written = Array.from({ length: 10_000 }, (_, index) =>
      budget.admit(`198.51.100.${index}`),
    ).filter((decision) => decision.write);

    expect(written).toHaveLength(30);
  });
});

describe('ConnectionsPerAddress', () => {
  it('refuses a socket over the cap and frees a slot when one closes', () => {
    const connections = new ConnectionsPerAddress(2);

    expect(connections.tryAcquire('a', '203.0.113.7')).toBe(true);
    expect(connections.tryAcquire('b', '203.0.113.7')).toBe(true);
    expect(connections.tryAcquire('c', '203.0.113.7')).toBe(false);
    expect(connections.tryAcquire('d', '203.0.113.8')).toBe(true);

    connections.release('a');
    connections.release('c');
    expect(connections.tryAcquire('e', '203.0.113.7')).toBe(true);
  });
});

describe('resolveSocketAddress', () => {
  it('takes the entry the load balancer appended', () => {
    expect(
      resolveSocketAddress({
        address: '10.0.0.5',
        headers: { 'x-forwarded-for': '1.1.1.1, 203.0.113.7' },
      }),
    ).toBe('203.0.113.7');
  });

  it('falls back to the socket address', () => {
    expect(resolveSocketAddress({ address: '10.0.0.5', headers: {} })).toBe(
      '10.0.0.5',
    );
  });
});
