import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const coreSource = readFileSync(join(here, 'brands-core.module.ts'), 'utf8');
const fatSource = readFileSync(join(here, 'brands.module.ts'), 'utf8');

describe('BrandsCoreModule DI leaf', () => {
  it('does not construct MasterPromptGeneratorService (needs Credits/Models/Replicate)', () => {
    expect(coreSource).not.toContain('MasterPromptGeneratorService');
    expect(fatSource).toContain('MasterPromptGeneratorService');
    expect(fatSource).toContain('CreditsModule');
    expect(fatSource).toContain('ModelsModule');
    expect(fatSource).toContain('ReplicateModule');
  });

  it('does not construct BrandPersistenceService (needs Links/Organizations)', () => {
    expect(coreSource).not.toContain('BrandPersistenceService');
    expect(fatSource).toContain('BrandPersistenceService');
    expect(fatSource).toContain('LinksModule');
    expect(fatSource).toContain('OrganizationsModule');
  });

  it('owns and exports the Brand OS preview and revision boundaries', () => {
    expect(coreSource).toContain('BrandOsPreviewService');
    expect(coreSource).toMatch(/exports:\s*\[[\s\S]*BrandOsScanService/);
    expect(coreSource).toMatch(/providers:\s*\[[\s\S]*BrandOsScanService/);
    expect(coreSource).toContain('BrandScraperModule');
    expect(coreSource).toMatch(/exports:\s*\[[\s\S]*BrandOsRevisionsService/);
    expect(coreSource).toMatch(/providers:\s*\[[\s\S]*BrandOsRevisionsService/);
    expect(coreSource).toMatch(/exports:\s*\[[\s\S]*BrandOsPreviewService/);
    expect(coreSource).toMatch(/providers:\s*\[[\s\S]*BrandOsPreviewService/);
  });
});

describe('Operator watermark DI registration (#12180)', () => {
  it('provides and exports the operator watermark service for the admin brand route', () => {
    expect(
      coreSource.match(/ {4}BrandOperatorWatermarkService,/g),
    ).toHaveLength(2);
    expect(coreSource).toMatch(
      /exports:\s*\[[\s\S]*BrandOperatorWatermarkService/,
    );
    expect(coreSource).toMatch(
      /providers:\s*\[[\s\S]*BrandOperatorWatermarkService/,
    );
  });
});

describe('Font service DI registration', () => {
  it('provides and exports the font boundary once', () => {
    expect(coreSource.match(/ {4}BrandFontAssetsService,/g)).toHaveLength(2);
    expect(coreSource).toMatch(/exports:\s*\[[\s\S]*BrandFontAssetsService/);
    expect(coreSource).toMatch(/providers:\s*\[[\s\S]*BrandFontAssetsService/);
  });
});
