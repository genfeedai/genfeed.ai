import { randomUUID } from 'node:crypto';
import type { BrandAssetAutofillService } from '@api/collections/brands/services/brand-asset-autofill.service';
import { BrandDataMapper } from '@api/collections/brands/services/brand-data.mapper';
import { BrandPersistenceService } from '@api/collections/brands/services/brand-persistence.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { LinksService } from '@api/collections/links/services/links.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import {
  acceptanceDatabaseUrl,
  openAcceptanceDatabase,
  silentLogger,
} from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import type { BrandSetupDto } from '@api/endpoints/onboarding/dto/brand-setup.dto';
import type { ReferenceImageDto } from '@api/endpoints/onboarding/dto/reference-images.dto';
import { LinkCategory, ReferenceImageCategory } from '@genfeedai/contracts';
import type {
  IExtractedBrandData,
  IScrapedBrandData,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.setConfig({ testTimeout: 60_000 });

const connectionString = acceptanceDatabaseUrl();
const SITE = 'https://acme.example';

const scraped = (data: Partial<IScrapedBrandData> = {}): IScrapedBrandData => ({
  scrapedAt: new Date(),
  sourceUrl: SITE,
  ...data,
});
const setup = (data: Partial<BrandSetupDto> = {}) =>
  ({ brandUrl: SITE, ...data }) as BrandSetupDto;
const extracted = (brandVoice: Record<string, unknown>) =>
  ({ ...scraped(), brandVoice }) as unknown as IExtractedBrandData;

/** Every brand-setup write, read back from the rows it leaves in PostgreSQL. */
describe.skipIf(!connectionString)(
  'BrandPersistenceService (PostgreSQL)',
  () => {
    const { close, db, prisma } = openAcceptanceDatabase(
      connectionString ?? '',
    );
    afterAll(close);

    const unused = undefined as never;
    const cache = { invalidateByTags: async () => 0 } as never;
    const cacheInvalidation = {
      invalidate: async () => undefined,
      invalidateByTags: async () => undefined,
    } as never;
    const accessBootstrapCache = {
      invalidateForOrganization: async () => undefined,
    } as never;
    const recurringContent = {
      installContentEngineOnOptIn: async () => undefined,
    } as never;
    const autofilled: unknown[][] = [];
    const service = new BrandPersistenceService(
      silentLogger,
      new BrandsService(
        prisma,
        silentLogger,
        cache,
        cacheInvalidation,
        accessBootstrapCache,
        unused,
        unused,
        unused,
        unused,
        unused,
        recurringContent,
        unused,
        unused,
        unused,
        unused,
      ),
      new LinksService(prisma, silentLogger),
      new OrganizationsService(prisma, silentLogger),
      new BrandDataMapper(),
      {
        fillFromWebsite: async (...args: unknown[]) => {
          autofilled.push(args);
        },
      } as unknown as BrandAssetAutofillService,
    );

    let suffix: string;
    let organizationId: string;
    let brandId: string;
    let userId: string;
    /** A second organization with its own brand, which no call may change. */
    let other: { brandId: string; organizationId: string };

    async function seedOrganization(label: string) {
      const slug = `org-${randomUUID()}`;
      const organization = await db.organization.create({
        data: {
          billingAccount: { create: {} },
          label,
          slug,
          user: { connect: { id: userId } },
        },
      });
      const brand = await db.brand.create({
        data: {
          label: 'Seeded brand',
          organizationId: organization.id,
          slug: `brand-${randomUUID()}`,
          userId,
        },
      });
      return { brandId: brand.id, organizationId: organization.id };
    }

    const readBrand = (id = brandId) =>
      db.brand.findUniqueOrThrow({ where: { id } });
    const readOrganization = () =>
      db.organization.findUniqueOrThrow({ where: { id: organizationId } });
    const readLinks = () =>
      db.link.findMany({
        orderBy: { category: 'asc' },
        select: { category: true, label: true, url: true },
        where: { brandId, isDeleted: false },
      });
    const storeAgentConfig = (agentConfig: Prisma.InputJsonObject) =>
      db.brand.update({ data: { agentConfig }, where: { id: brandId } });

    beforeEach(async () => {
      suffix = randomUUID().slice(0, 8);
      userId = `brand-persistence-${randomUUID()}`;
      await db.user.create({ data: { handle: userId, id: userId } });
      ({ brandId, organizationId } = await seedOrganization('Seeded org'));
      other = await seedOrganization('Other org');
    });

    describe('updateBrandWithScrapedData', () => {
      it('stores the scraped fields and the system prompt built from them', async () => {
        await service.updateBrandWithScrapedData(
          brandId,
          scraped({
            aboutText: 'About us',
            companyName: 'Acme',
            description: 'We make anvils',
            primaryColor: '#111',
            secondaryColor: '#eee',
            tagline: 'Anvils for all',
          }),
          setup({
            additionalNotes: 'Preferred tone: Bold',
            industry: 'Manufacturing',
            targetAudience: 'Coyotes',
          }),
          'Override',
        );

        expect(await readBrand()).toMatchObject({
          description: 'We make anvils',
          label: 'Override',
          primaryColor: '#111',
          secondaryColor: '#eee',
          text: [
            'You are creating content for Acme.',
            'Brand tagline: "Anvils for all"',
            'About the brand: About us',
            'Industry: Manufacturing',
            'Target audience: Coyotes',
            'Additional guidance: Preferred tone: Bold',
          ].join('\n\n'),
        });
      });

      it('leaves the brand untouched when the scrape found nothing', async () => {
        const before = await readBrand();

        await service.updateBrandWithScrapedData(brandId, scraped(), setup());

        expect(await readBrand()).toEqual(before);
      });

      it('stores a scraped font the product supports', async () => {
        await service.updateBrandWithScrapedData(
          brandId,
          scraped({ fontFamily: 'montserrat-regular' }),
          setup(),
        );

        expect((await readBrand()).fontFamily).toBe('MONTSERRAT_REGULAR');
      });

      it('ignores a CSS font stack and still stores the other fields', async () => {
        const { fontFamily } = await readBrand();

        await service.updateBrandWithScrapedData(
          brandId,
          scraped({ companyName: 'Acme', fontFamily: '-apple-system' }),
          setup(),
        );

        expect(await readBrand()).toMatchObject({ fontFamily, label: 'Acme' });
      });
    });

    describe('upsertBrandWebsiteLink', () => {
      it('stores nothing for a blank url', async () => {
        await service.upsertBrandWebsiteLink(brandId, '   ');

        expect(await readLinks()).toEqual([]);
      });

      it('keeps one website link per brand and updates its url', async () => {
        await service.upsertBrandWebsiteLink(other.brandId, 'https://other');
        await service.upsertBrandWebsiteLink(brandId, 'https://old');
        await service.upsertBrandWebsiteLink(brandId, ` ${SITE} `);

        expect(await readLinks()).toEqual([
          { category: LinkCategory.WEBSITE, label: 'Website', url: SITE },
        ]);
        expect(
          await db.link.findMany({ where: { brandId: other.brandId } }),
        ).toMatchObject([{ url: 'https://other' }]);
      });
    });

    describe('upsertBrandSocialLinks', () => {
      it('stores each profile under its category and display name', async () => {
        await service.upsertBrandSocialLinks(brandId, {
          facebook: 'https://facebook.com/acme',
          instagram: 'https://instagram.com/acme',
          linkedin: 'https://linkedin.com/company/acme',
          tiktok: 'https://tiktok.com/@acme',
          twitter: 'https://twitter.com/acme',
          youtube: ' https://youtube.com/@acme ',
        });

        expect(await readLinks()).toEqual([
          {
            category: LinkCategory.FACEBOOK,
            label: 'Facebook',
            url: 'https://facebook.com/acme',
          },
          {
            category: LinkCategory.INSTAGRAM,
            label: 'Instagram',
            url: 'https://instagram.com/acme',
          },
          {
            category: LinkCategory.LINKEDIN,
            label: 'LinkedIn',
            url: 'https://linkedin.com/company/acme',
          },
          {
            category: LinkCategory.TIKTOK,
            label: 'TikTok',
            url: 'https://tiktok.com/@acme',
          },
          {
            category: LinkCategory.TWITTER,
            label: 'Twitter',
            url: 'https://twitter.com/acme',
          },
          {
            category: LinkCategory.YOUTUBE,
            label: 'YouTube',
            url: 'https://youtube.com/@acme',
          },
        ]);
      });

      it('keeps a profile the brand already has and skips blank ones', async () => {
        await service.upsertBrandSocialLinks(brandId, {
          twitter: 'https://twitter.com/owner',
        });
        await service.upsertBrandSocialLinks(brandId, {
          facebook: '  ',
          twitter: 'https://twitter.com/scraped',
        });

        expect(await readLinks()).toEqual([
          {
            category: LinkCategory.TWITTER,
            label: 'Twitter',
            url: 'https://twitter.com/owner',
          },
        ]);
      });
    });

    it('hands the scrape to asset autofill within the brand scope', async () => {
      const data = scraped({ logoUrl: `${SITE}/logo.png` });

      await service.autofillScrapedBrandAssets(
        brandId,
        organizationId,
        userId,
        data,
      );

      expect(autofilled).toEqual([[{ brandId, organizationId, userId }, data]]);
    });

    describe('updateBrandGuidance', () => {
      it('merges the extracted voice into the stored agent config', async () => {
        await storeAgentConfig({ persona: 'friendly' });

        await service.updateBrandGuidance(
          brandId,
          organizationId,
          extracted({
            audience: 'founders, designers',
            tone: 'bold',
            voice: 'confident',
          }),
        );

        expect((await readBrand()).agentConfig).toMatchObject({
          persona: 'friendly',
          voice: {
            audience: ['founders', 'designers'],
            style: 'confident',
            tone: 'bold',
          },
        });
      });

      it("does not touch another organization's brand", async () => {
        const before = await readBrand(other.brandId);

        await service.updateBrandGuidance(
          other.brandId,
          organizationId,
          extracted({ tone: 'bold' }),
        );

        expect(await readBrand(other.brandId)).toEqual(before);
      });

      it('replaces the stored goals and tone unless told to keep the onboarding answers', async () => {
        const strategy = {
          frequency: 'weekly',
          goals: ['Owner goal'],
          platforms: ['linkedin'],
        };
        const generated = extracted({
          goals: ['Generated goal'],
          tone: 'Generated tone',
        });
        await storeAgentConfig({ strategy, voice: { tone: 'Owner tone' } });

        await service.updateBrandGuidance(
          brandId,
          organizationId,
          generated,
          true,
        );
        expect((await readBrand()).agentConfig).toMatchObject({
          strategy,
          voice: { tone: 'Owner tone' },
        });

        await service.updateBrandGuidance(brandId, organizationId, generated);
        expect((await readBrand()).agentConfig).toMatchObject({
          strategy: { ...strategy, goals: ['Generated goal'] },
          voice: { tone: 'Generated tone' },
        });
      });
    });

    describe('label and slug sync', () => {
      it('syncs the organization only', async () => {
        const brand = await readBrand();

        await service.syncOrgLabelAndSlug(`Acme ${suffix}`, organizationId);

        expect(await readOrganization()).toMatchObject({
          label: `Acme ${suffix}`,
          slug: `acme-${suffix}`,
        });
        expect(await readBrand()).toEqual(brand);
      });

      it('syncs the organization and the brand slug, and keeps both when repeated', async () => {
        for (const _attempt of [1, 2]) {
          await service.syncBrandAndOrgSlug(
            `Acme ${suffix}`,
            organizationId,
            brandId,
          );

          expect(await readOrganization()).toMatchObject({
            label: `Acme ${suffix}`,
            slug: `acme-${suffix}`,
          });
          expect((await readBrand()).slug).toBe(`acme-${suffix}`);
        }
      });

      it('gives the brand the next free slug when another brand holds it', async () => {
        await db.brand.update({
          data: { slug: `acme-${suffix}` },
          where: { id: other.brandId },
        });

        await service.syncBrandAndOrgSlug(
          `Acme ${suffix}`,
          organizationId,
          brandId,
        );

        expect((await readBrand()).slug).toBe(`acme-${suffix}-2`);
      });

      it('uses a separate organization label when one is given', async () => {
        await service.syncBrandAndOrgSlug(
          `Moonrise ${suffix}`,
          organizationId,
          brandId,
          `Acme Studio ${suffix}`,
        );

        expect(await readOrganization()).toMatchObject({
          label: `Acme Studio ${suffix}`,
          slug: `acme-studio-${suffix}`,
        });
        expect((await readBrand()).slug).toBe(`moonrise-${suffix}`);
      });

      it.each([
        { isRenamed: false, label: 'Established org' },
        { isRenamed: true, label: 'Default Organization' },
      ])(
        'a placeholder-only sync renames "$label": $isRenamed',
        async ({ isRenamed, label }) => {
          await db.organization.update({
            data: { label },
            where: { id: organizationId },
          });

          await service.syncBrandAndOrgSlug(
            `Acme ${suffix}`,
            organizationId,
            brandId,
            `Acme ${suffix}`,
            true,
          );

          expect((await readOrganization()).label).toBe(
            isRenamed ? `Acme ${suffix}` : label,
          );
          expect((await readBrand()).slug).toBe(`acme-${suffix}`);
        },
      );
    });

    describe('addReferenceImages', () => {
      const face: ReferenceImageDto = {
        category: ReferenceImageCategory.FACE,
        isDefault: true,
        label: 'Face',
        url: 'https://new',
      };

      it("answers 404 for another organization's brand and stores nothing", async () => {
        await expect(
          service.addReferenceImages(other.brandId, [face], organizationId),
        ).rejects.toMatchObject({ status: 404 });

        expect((await readBrand(other.brandId)).referenceImages).toEqual([]);
      });

      it('appends to the images the brand already has', async () => {
        const logo = {
          category: ReferenceImageCategory.LOGO,
          url: 'https://old',
        };
        await db.brand.update({
          data: { referenceImages: [logo] },
          where: { id: brandId },
        });

        const result = await service.addReferenceImages(
          brandId,
          [face],
          organizationId,
        );

        expect(result).toEqual({ count: 1, success: true });
        expect((await readBrand()).referenceImages).toEqual([logo, face]);
      });
    });
  },
);
