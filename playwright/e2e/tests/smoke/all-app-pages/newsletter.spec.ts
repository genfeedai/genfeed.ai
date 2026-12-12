import { expect, test } from '../../../fixtures/auth.fixture';
import {
  bucketNamed,
  protectedRouteBuckets,
  sweepProtectedBucket,
  useMockApiServer,
} from '../../../utils/app-page-sweep';

test.describe('All App Pages', () => {
  test.setTimeout(900_000);
  useMockApiServer();

  test('protected newsletter pages render', async ({ authenticatedPage }) => {
    expect(
      bucketNamed(protectedRouteBuckets, 'protected newsletter').routes,
    ).toEqual(
      [
        '',
        '/analytics',
        '/issues',
        '/issues/mock-id',
        '/settings',
        '/subscribers',
        '/write',
      ].map((suffix) => `/test-org/brand-1/newsletter${suffix}`),
    );
    await sweepProtectedBucket(authenticatedPage, 'protected newsletter');
  });
});
