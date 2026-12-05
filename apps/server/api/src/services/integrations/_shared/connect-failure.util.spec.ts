import { isConnectFailure } from './connect-failure.util';

const withCode = (code: string) => Object.assign(new Error(code), { code });

describe('isConnectFailure', () => {
  it('accepts an error that carries a connect code', () => {
    expect(isConnectFailure(withCode('ETIMEDOUT'))).toBe(true);
  });

  it('accepts an AggregateError whose every address failed to connect', () => {
    expect(
      isConnectFailure(
        new AggregateError([withCode('ETIMEDOUT'), withCode('ENETUNREACH')]),
      ),
    ).toBe(true);
  });

  it('accepts an error whose cause is a connect failure', () => {
    expect(
      isConnectFailure(new Error('wrapped', { cause: withCode('ECONNRESET') })),
    ).toBe(true);
  });

  it('refuses an AggregateError that holds another kind of failure', () => {
    expect(
      isConnectFailure(
        new AggregateError([withCode('ETIMEDOUT'), new Error('bad grant')]),
      ),
    ).toBe(false);
  });

  it('refuses a provider answer and non-errors', () => {
    expect(isConnectFailure(withCode('ERR_BAD_RESPONSE'))).toBe(false);
    expect(isConnectFailure(new Error('Refresh unavailable'))).toBe(false);
    expect(isConnectFailure(undefined)).toBe(false);
    expect(isConnectFailure('ETIMEDOUT')).toBe(false);
  });
});
