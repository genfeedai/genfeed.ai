import { ModelOutcomeFeedbackService } from '@api/services/router/model-outcome-feedback.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelCategory } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';

describe('ModelOutcomeFeedbackService', () => {
  let queryRaw: ReturnType<typeof vi.fn>;
  const logger = { warn: vi.fn() } as unknown as LoggerService;
  const noon = new Date('2026-12-11T12:00:00Z');

  const rows = [
    { failed: 2, favorited: 10, model: 'steady', rejected: 3, settled: 100 },
    { failed: 45, favorited: 1, model: 'flaky', rejected: 3, settled: 100 },
  ];

  function build(): ModelOutcomeFeedbackService {
    return new ModelOutcomeFeedbackService(
      { $queryRaw: queryRaw } as unknown as PrismaService,
      logger,
    );
  }

  beforeEach(() => {
    queryRaw = vi.fn(async () => rows);
  });

  it('turns a model’s outcomes into a score nudge', async () => {
    const adjustments = await build().getAdjustments(ModelCategory.IMAGE, noon);

    expect(adjustments.get('flaky')).toBeLessThan(0);
  });

  it('reads once per category and UTC day, however many routes ask', async () => {
    const service = build();
    await Promise.all([
      service.getAdjustments(ModelCategory.IMAGE, noon),
      service.getAdjustments(ModelCategory.IMAGE, noon),
    ]);
    await service.getAdjustments(
      ModelCategory.IMAGE,
      new Date('2026-12-11T23:59:00Z'),
    );

    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('reads again on the next UTC day', async () => {
    const service = build();
    await service.getAdjustments(ModelCategory.IMAGE, noon);
    await service.getAdjustments(
      ModelCategory.IMAGE,
      new Date('2026-12-12T00:01:00Z'),
    );

    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it('has no signal for categories without media outcomes', async () => {
    const adjustments = await build().getAdjustments(ModelCategory.VOICE, noon);

    expect(adjustments.size).toBe(0);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('returns no nudge, and retries later, when the read fails', async () => {
    queryRaw.mockRejectedValueOnce(new Error('db down'));
    const service = build();

    expect((await service.getAdjustments(ModelCategory.IMAGE, noon)).size).toBe(
      0,
    );
    expect(
      (await service.getAdjustments(ModelCategory.IMAGE, noon)).get('flaky'),
    ).toBeLessThan(0);
  });
});
