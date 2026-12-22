import { HarnessProfilesController } from '@api/collections/harness-profiles/controllers/harness-profiles.controller';
import {
  ProposeBrandRulesDto,
  SaveBrandRulesDto,
} from '@api/collections/harness-profiles/dto/brand-rules.dto';
import type { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

describe('HarnessProfilesController rule proposals', () => {
  const controller = new HarnessProfilesController(
    {} as unknown as HarnessProfilesService,
    {} as unknown as PrismaService,
  );

  it('accepts text corrections without a brand selection', () => {
    const dto = plainToInstance(ProposeBrandRulesDto, {
      edited: 'The editor is live.',
      original: 'The editor is truly live.',
    });

    expect(validateSync(dto)).toEqual([]);
  });

  it('still requires a brand when saving accepted rules', () => {
    const dto = plainToInstance(SaveBrandRulesDto, {
      rules: ['Never use "truly".'],
    });

    expect(validateSync(dto)).toEqual([
      expect.objectContaining({ property: 'brandId' }),
    ]);
  });

  it('proposes rules from a rich-text edit by comparing the words, not the markup', async () => {
    await expect(
      controller.proposeRules({
        edited: '<p>The editor is live.</p>',
        original: '<p>The editor is <strong>truly</strong> live.</p>',
      }),
    ).resolves.toEqual({ proposals: ['Never use "truly".'] });
  });

  it('proposes the rejection reason as a rule', async () => {
    await expect(
      controller.proposeRules({ reason: 'Too salesy' }),
    ).resolves.toEqual({ proposals: ['Too salesy.'] });
  });
});

describe('HarnessProfilesController promote-winners', () => {
  const runWorkflow = vi.fn().mockResolvedValue({ result: { promoted: 1 } });
  const controller = new HarnessProfilesController(
    {} as unknown as HarnessProfilesService,
    {
      brand: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) =>
          where.id === 'brand-1' && where.organizationId === 'org-1'
            ? { id: 'brand-1' }
            : null,
      },
    } as unknown as PrismaService,
    { runWorkflow } as unknown as SystemWorkflowRunnerService,
  );
  const user = { organizationId: 'org-1', userId: 'user-1' } as never;

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('starts the run for an own brand', async () => {
    await expect(
      controller.promoteWinners(user, { brandId: 'brand-1' } as never),
    ).resolves.toEqual({ promoted: 1 });
  });

  it("refuses a brand that is not the organization's", async () => {
    await expect(
      controller.promoteWinners(user, { brandId: 'brand-elsewhere' } as never),
    ).rejects.toThrow("Brand with identifier 'brand-elsewhere' not found");
    expect(runWorkflow).not.toHaveBeenCalled();
  });
});
