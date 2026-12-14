import { ASSET_ORIGIN_GENERATION_PENDING } from '@api/collections/assets/constants/asset-origin.constant';
import { NewsletterEmailService } from '@api/collections/newsletter-sends/services/newsletter-email.service';
import type { NewsletterSettingsService } from '@api/collections/newsletter-sends/services/newsletter-settings.service';
import type { NotificationsService } from '@api/services/notifications/notifications.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ConfigService } from '@libs/config/config.service';
import { describe, expect, it, vi } from 'vitest';

function createHarness() {
  const brandFindFirst = vi.fn();
  const assetFindMany = vi.fn();
  const settingsGet = vi.fn();
  const prisma = {
    asset: { findMany: assetFindMany },
    brand: { findFirst: brandFindFirst },
  } as unknown as PrismaService;
  const settings = {
    get: settingsGet,
  } as unknown as NewsletterSettingsService;
  const notifications = {} as NotificationsService;
  const config = {
    apiUrl: 'https://api.genfeed.test',
    get: (key: string) =>
      key === 'GENFEEDAI_PUBLIC_URL'
        ? 'https://genfeed.ai'
        : key === 'TOKEN_ENCRYPTION_KEY'
          ? 'k'.repeat(32)
          : undefined,
  } as unknown as ConfigService;
  const service = new NewsletterEmailService(
    prisma,
    settings,
    notifications,
    config,
  );
  return { assetFindMany, brandFindFirst, service, settingsGet };
}

describe('NewsletterEmailService', () => {
  it('loads brand look with logo, banner, colors, fontFamily and excludes pending assets', async () => {
    const { assetFindMany, brandFindFirst, service, settingsGet } =
      createHarness();
    brandFindFirst.mockResolvedValue({
      backgroundColor: '#0F172A',
      fontFamily: 'MONTSERRAT_BOLD',
      id: 'brand-1',
      label: 'Acme Dispatch',
      organizationId: 'org-1',
      primaryColor: '#2563EB',
      secondaryColor: '#F59E0B',
      slug: 'acme-dispatch',
    });
    settingsGet.mockResolvedValue({
      brandId: 'brand-1',
      footerText: 'Weekly product notes.',
      id: 'settings-1',
      isAttributionEnabled: true,
      isDeleted: false,
      isWelcomeEnabled: false,
      organizationId: 'org-1',
      paidPriceCredits: null,
      postalAddress: '100 Main St, Austin, TX',
      replyTo: 'editor@example.com',
      senderName: 'Jane from Acme',
      welcomeBody: null,
      welcomeSubject: null,
    });
    assetFindMany.mockResolvedValue([
      { category: 'LOGO' },
      { category: 'BANNER' },
    ]);

    const look = await service.getBrandLook('org-1', 'brand-1');

    expect(look.brand).toEqual({
      backgroundColor: '#0F172A',
      bannerUrl:
        'https://api.genfeed.test/v1/public/newsletter/brands/brand-1/banner',
      fontFamily: 'MONTSERRAT_BOLD',
      label: 'Acme Dispatch',
      logoUrl:
        'https://api.genfeed.test/v1/public/newsletter/brands/brand-1/logo',
      primaryColor: '#2563EB',
      secondaryColor: '#F59E0B',
    });
    expect(look.footer.attributionUrl).toBe(
      'https://genfeed.ai/?utm_source=newsletter-footer&utm_medium=email&utm_campaign=acme-dispatch',
    );
    expect(assetFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { origin: null },
            { origin: { not: ASSET_ORIGIN_GENERATION_PENDING } },
          ],
        }),
      }),
    );

    const rendered = service.renderIssue(look, {
      content:
        'Hello **subscribers** — [visit](https://acme.test/launch_notes).',
      id: 'issue-1',
      label: 'Launch Week',
      summary: 'Everything shipping this week.',
    });
    expect(rendered.html).toContain('Acme Dispatch');
    expect(rendered.html).toContain('Jane from Acme');
    expect(rendered.html).toContain('#2563EB');
    expect(rendered.html).toContain('#F59E0B');
    expect(rendered.html).toContain("'Montserrat'");
    expect(rendered.text).toContain('visit (https://acme.test/launch_notes)');
  });
});
