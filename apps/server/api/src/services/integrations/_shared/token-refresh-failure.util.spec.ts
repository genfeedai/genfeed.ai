import type { LoggerService } from '@libs/logger/logger.service';
import { logTokenRefreshFailure } from './token-refresh-failure.util';

type LogEntry = { level: 'error' | 'warn'; message: string };

describe('logTokenRefreshFailure', () => {
  const entries: LogEntry[] = [];
  const logger = {
    error: (message: string) => entries.push({ level: 'error', message }),
    warn: (message: string) => entries.push({ level: 'warn', message }),
  } as unknown as LoggerService;

  beforeEach(() => {
    entries.length = 0;
  });

  it('logs a warning for a connect failure', () => {
    const error = Object.assign(new Error('connect'), { code: 'ETIMEDOUT' });

    logTokenRefreshFailure(logger, 'Service refreshToken', error);

    expect(entries).toEqual([
      {
        level: 'warn',
        message: 'Service refreshToken failed, will be retried',
      },
    ]);
  });

  it('logs a warning for a transaction that expired', () => {
    const error = Object.assign(new Error('Transaction already closed'), {
      code: 'P2028',
    });

    logTokenRefreshFailure(logger, 'Service refreshToken', error);

    expect(entries.map((entry) => entry.level)).toEqual(['warn']);
  });

  it('logs an error for anything else', () => {
    logTokenRefreshFailure(
      logger,
      'Service refreshToken',
      new Error('invalid_grant'),
    );

    expect(entries).toEqual([
      { level: 'error', message: 'Service refreshToken failed' },
    ]);
  });
});
