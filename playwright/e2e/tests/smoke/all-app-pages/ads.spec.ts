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

  test('protected ads pages render', async ({ authenticatedPage }) => {
    expect(bucketNamed(protectedRouteBuckets, 'protected ads').routes).toEqual(
      [
        '',
        '/accounts',
        '/campaigns',
        '/create',
        '/creatives',
        '/overview',
        '/recommendations',
      ].map((suffix) => `/test-org/brand-1/ads${suffix}`),
    );
    await sweepProtectedBucket(authenticatedPage, 'protected ads');
  });
});
