import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { AdminOrganizationBrandsController } from '@api/endpoints/admin/organization-brands/organization-brands.controller';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';

const request = { context: { userId: 'operator' } } as never;

function createController() {
  const brandsService = {
    create: vi.fn().mockResolvedValue({
      id: 'brand-1',
      label: 'Gobl',
      slug: 'gobl',
    }),
    findForOrganization: vi.fn().mockResolvedValue([
      { id: 'brand-1', label: 'Gobl', slug: 'gobl' },
      { id: 'brand-2', label: 'Other', slug: 'other' },
    ]),
    findOne: vi.fn().mockResolvedValue({
      id: 'brand-1',
      label: 'Gobl',
      slug: 'gobl',
      watermarkPosition: 'bottom-right',
    }),
    invalidateBrandContextCaches: vi.fn().mockResolvedValue(undefined),
    patch: vi.fn().mockResolvedValue({
      id: 'brand-1',
      label: 'Gobl',
      slug: 'gobl',
      watermarkPosition: 'top-right',
    }),
  };
  const revisions = {
    applyOperatorWatermark: vi.fn().mockResolvedValue(undefined),
  };
  const signupPrefillService = {
    scanBrandUrl: vi.fn().mockResolvedValue({
      scrapeReason: undefined,
      scrapeStatus: 'scraped',
      summary: 'A summary',
    }),
  };
  const controller = new AdminOrganizationBrandsController(
    brandsService as never,
    revisions as never,
    signupPrefillService as never,
  );
  return { brandsService, controller, revisions, signupPrefillService };
}

describe('admin organization brands', () => {
  it('uses the admin access gate (IP allow-list and super admin, or a platform operator session)', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AdminOrganizationBrandsController),
    ).toEqual([AdminAccessGuard]);
  });

  it('lists every brand of the path organization for an operator', async () => {
    const { brandsService, controller } = createController();

    const result = await controller.list('org-1');

    expect(brandsService.findForOrganization).toHaveBeenCalledWith('org-1');
    expect(result.data.map((brand) => brand.label)).toEqual(['Gobl', 'Other']);
    expect(result.data[0]).toMatchObject({
      id: 'brand-1',
      organizationId: 'org-1',
    });
  });

  it('refuses an invalid organization identifier on the brand list', async () => {
    const { controller } = createController();

    await expect(controller.list('')).rejects.toThrow('Invalid identifier');
  });

  it('creates a brand in the path organization, not the operator organization', async () => {
    const { brandsService, controller } = createController();
    const result = await controller.create(request, 'org-1', {
      label: 'Gobl',
    });

    expect(brandsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        fontFamily: 'INTER_BOLD',
        label: 'Gobl',
        organizationId: 'org-1',
        userId: 'operator',
      }),
    );
    expect(result.data).toMatchObject({
      id: 'brand-1',
      organizationId: 'org-1',
    });
  });

  it('rejects unknown fields, bad fonts and missing labels before any write', async () => {
    const { brandsService, controller } = createController();
    for (const body of [
      {},
      { label: '' },
      { label: 'Gobl', organizationId: 'other' },
      { fontFamily: 'Inter', label: 'Gobl' },
    ]) {
      await expect(controller.create(request, 'org-1', body)).rejects.toThrow();
    }
    expect(brandsService.create).not.toHaveBeenCalled();
  });

  it('scans a brand that belongs to the path organization', async () => {
    const { brandsService, controller, signupPrefillService } =
      createController();
    const result = await controller.scan(request, 'org-1', 'brand-1', {
      url: 'https://www.gobl.world/',
    });

    expect(brandsService.findOne).toHaveBeenCalledWith({
      id: 'brand-1',
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(signupPrefillService.scanBrandUrl).toHaveBeenCalledWith(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'operator' },
      'https://www.gobl.world/',
    );
    expect(result.data).toMatchObject({ scrapeStatus: 'scraped' });
  });

  it('refuses to scan a brand outside the path organization', async () => {
    const { brandsService, controller, signupPrefillService } =
      createController();
    brandsService.findOne.mockResolvedValue(null);

    await expect(
      controller.scan(request, 'org-1', 'brand-9', { url: 'https://x.com/a' }),
    ).rejects.toThrow();
    expect(signupPrefillService.scanBrandUrl).not.toHaveBeenCalled();
  });

  it('rejects a missing operator identity', async () => {
    const { controller } = createController();
    await expect(
      controller.create({} as never, 'org-1', { label: 'Gobl' }),
    ).rejects.toThrow();
  });

  it('reads the kit fields of a brand in the path organization', async () => {
    const { brandsService, controller } = createController();
    const result = await controller.read('org-1', 'brand-1');
    expect(brandsService.findOne).toHaveBeenCalledWith({
      id: 'brand-1',
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(result.data).toMatchObject({
      id: 'brand-1',
      organizationId: 'org-1',
      watermarkPosition: 'bottom-right',
    });
  });

  it('updates only the listed kit fields of a brand that belongs to the path organization', async () => {
    const { brandsService, controller } = createController();
    brandsService.patch.mockResolvedValue({
      id: 'brand-1',
      label: 'Gobl',
      primaryColor: '#ff0000',
      slug: 'gobl',
    });
    const result = await controller.update('org-1', 'brand-1', {
      primaryColor: '#ff0000',
    });
    expect(brandsService.patch).toHaveBeenCalledWith('brand-1', {
      primaryColor: '#ff0000',
    });
    expect(result.data.primaryColor).toBe('#ff0000');
  });

  it('writes a watermark change to the Brand OS revision, not only the brand row (#12180)', async () => {
    const { brandsService, controller, revisions } = createController();
    brandsService.findOne.mockResolvedValue({
      id: 'brand-1',
      label: 'Gobl',
      slug: 'gobl',
      watermarkPosition: 'top-right',
    });
    const result = await controller.update('org-1', 'brand-1', {
      watermarkOpacity: 0.6,
      watermarkPosition: 'top-right',
      watermarkText: null,
    });
    expect(revisions.applyOperatorWatermark).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      {
        watermarkOpacity: 0.6,
        watermarkPosition: 'top-right',
        watermarkText: null,
      },
    );
    expect(brandsService.patch).not.toHaveBeenCalled();
    expect(result.data.watermarkPosition).toBe('top-right');
  });

  it('splits a mixed update: kit fields to the brand row, watermark to the revision', async () => {
    const { brandsService, controller, revisions } = createController();
    await controller.update('org-1', 'brand-1', {
      label: 'Gobl 2',
      watermarkText: 'gobl.world',
    });
    expect(brandsService.patch).toHaveBeenCalledWith('brand-1', {
      label: 'Gobl 2',
    });
    expect(revisions.applyOperatorWatermark).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      { watermarkText: 'gobl.world' },
    );
  });

  it('rejects empty updates, unknown fields and a brand outside the organization before any write', async () => {
    const { brandsService, controller, revisions } = createController();
    for (const body of [
      {},
      { organizationId: 'other' },
      { watermarkOpacity: 2 },
      { watermarkPosition: 'middle' },
    ]) {
      await expect(
        controller.update('org-1', 'brand-1', body),
      ).rejects.toThrow();
    }
    brandsService.findOne.mockResolvedValue(null);
    await expect(
      controller.update('org-1', 'brand-9', { label: 'X' }),
    ).rejects.toThrow();
    expect(brandsService.patch).not.toHaveBeenCalled();
    expect(revisions.applyOperatorWatermark).not.toHaveBeenCalled();
  });
});
