import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { mockBrandIdentityDefaults } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

test.describe('Brand kit offers, competitors and hashtags', () => {
  test.use({ memberRole: 'admin' });

  test('saves each field inline with only its own keys and keeps it after a reload', async ({
    authenticatedPage,
  }) => {
    await mockBrandIdentityDefaults(authenticatedPage);

    const saves: Array<Record<string, unknown>> = [];
    authenticatedPage.on('request', (request) => {
      if (
        request.method() === 'PATCH' &&
        request.url().includes('/brands/brand-1/agent-config')
      ) {
        saves.push(request.postDataJSON() as Record<string, unknown>);
      }
    });

    const route = brandPath(APP_ROUTES.SETTINGS.BRAND_KIT);
    await authenticatedPage.goto(route, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, route);

    const edit = async (name: string, value: string) => {
      await authenticatedPage
        .getByRole('button', { name, exact: true })
        .click();
      await authenticatedPage
        .getByRole('textbox', { name, exact: true })
        .fill(value);
      await authenticatedPage.keyboard.press('Enter');
    };

    // The voice and strategy sections are separate editors; saving one right
    // after the other must not drop or overwrite either field.
    await edit('Hashtags', '#buildinpublic, #aitools');
    await edit('Offers', 'free trial, annual plan');
    await edit('Competitors', 'Acme, Globex');

    await expect.poll(() => saves.length).toBe(3);
    expect(saves).toEqual([
      { voice: { hashtags: ['#buildinpublic', '#aitools'] } },
      { strategy: { offers: ['free trial', 'annual plan'] } },
      { strategy: { competitors: ['Acme', 'Globex'] } },
    ]);

    await authenticatedPage.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      authenticatedPage.getByRole('button', { name: 'Hashtags', exact: true }),
    ).toHaveText(/#buildinpublic, #aitools/);
    await expect(
      authenticatedPage.getByRole('button', { name: 'Offers', exact: true }),
    ).toHaveText(/free trial, annual plan/);
    await expect(
      authenticatedPage.getByRole('button', {
        name: 'Competitors',
        exact: true,
      }),
    ).toHaveText(/Acme, Globex/);
  });
});
