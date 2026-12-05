import { logTokenRefreshFailure } from './token-refresh-failure.util';

describe('logTokenRefreshFailure', () => {
  const logger = { error: vi.fn(), warn: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('warns for a connect failure', () => {
    const error = Object.assign(new Error('connect'), { code: 'ETIMEDOUT' });

    logTokenRefreshFailure(logger, 'Service refreshToken', error);

    expect(logger.warn).toHaveBeenCalledWith(
      'Service refreshToken failed, will be retried',
      error,
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('warns for a transaction that expired', () => {
    const error = Object.assign(new Error('Transaction already closed'), {
      code: 'P2028',
    });

    logTokenRefreshFailure(logger, 'Service refreshToken', error);

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs an error for anything else', () => {
    const error = new Error('invalid_grant');

    logTokenRefreshFailure(logger, 'Service refreshToken', error);

    expect(logger.error).toHaveBeenCalledWith(
      'Service refreshToken failed',
      error,
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
