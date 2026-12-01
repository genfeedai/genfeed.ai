import { test } from '../../../fixtures/auth.fixture';
import {
  sweepAdminBucket,
  useMockApiServer,
} from '../../../utils/app-page-sweep';

test.describe('All App Pages', () => {
  test.setTimeout(900_000);
  useMockApiServer();

  test('admin customers overview pages render', async ({ adminPage }) => {
    await sweepAdminBucket(adminPage, 'admin customers overview');
  });

  test('admin automation pages render', async ({ adminPage }) => {
    await sweepAdminBucket(adminPage, 'admin automation');
  });

  test('admin catalog pages render', async ({ adminPage }) => {
    await sweepAdminBucket(adminPage, 'admin catalog');
  });

  test('admin content pages render', async ({ adminPage }) => {
    await sweepAdminBucket(adminPage, 'admin content');
  });

  test('admin platform pages render', async ({ adminPage }) => {
    await sweepAdminBucket(adminPage, 'admin platform');
  });
});
