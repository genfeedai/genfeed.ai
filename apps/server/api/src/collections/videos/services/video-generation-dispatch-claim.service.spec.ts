import { INGREDIENT_PROCESSING_TIMEOUT_MS } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { VideoGenerationDispatchClaimService } from '@api/collections/videos/services/video-generation-dispatch-claim.service';
import { IngredientStatus } from '@genfeedai/contracts';

type Submission = 'untracked' | 'pending' | 'started';

describe('VideoGenerationDispatchClaimService submission marker', () => {
  function build(options: {
    submission: Submission;
    ingredientIds: string[];
    ageMs: number;
    outputStatus: IngredientStatus;
  }) {
    const claim = {
      organizationId: 'org-1',
      sourceActionId: 'action-1',
      ingredientId: 'root',
      ingredientIds: options.ingredientIds,
      expectedOutputs: 1,
      state: 'active',
      submission: options.submission,
      createdAt: new Date(Date.now() - options.ageMs),
    };
    const prisma = {
      mediaGenerationDispatch: {
        findUnique: async () => claim,
        updateMany: async (args: { where: { submission?: string } }) => ({
          count: args.where.submission === claim.submission ? 1 : 0,
        }),
      },
      ingredient: {
        findMany: async () => [
          {
            id: 'root',
            status: options.outputStatus,
            generationBilling: null,
            isDeleted: false,
          },
        ],
      },
      creditReservation: { findFirst: async () => null },
    };
    return new VideoGenerationDispatchClaimService(prisma as never);
  }

  const expired = INGREDIENT_PROCESSING_TIMEOUT_MS + 1000;

  it('reopens a bound claim that never reached a provider POST once its placeholder timed out', async () => {
    const claims = build({
      submission: 'pending',
      ingredientIds: ['root', 'root'],
      ageMs: expired,
      outputStatus: IngredientStatus.FAILED,
    });
    expect(await claims.findReplay('org-1', 'action-1')).toBeNull();
  });

  it.each([
    ['started', ['root', 'root'], expired, IngredientStatus.FAILED],
    ['untracked', ['root', 'root'], expired, IngredientStatus.FAILED],
    ['pending', ['root', 'root'], 1000, IngredientStatus.FAILED],
    ['pending', ['root', 'root'], expired, IngredientStatus.PROCESSING],
  ] as const)(
    'keeps a %s claim fenced',
    async (submission, ids, ageMs, outputStatus) => {
      const claims = build({
        submission,
        ingredientIds: [...ids],
        ageMs,
        outputStatus,
      });
      expect(await claims.findReplay('org-1', 'action-1')).toEqual({
        ingredientIds: ['root'],
      });
    },
  );

  it('refuses to start a submission for a claim it does not own', async () => {
    const claims = build({
      submission: 'pending',
      ingredientIds: ['root'],
      ageMs: 0,
      outputStatus: IngredientStatus.PROCESSING,
    });
    const context = (id: string) => ({
      user: { organizationId: 'org-1' },
      createVideoDto: { sourceActionId: 'action-1' },
      ingredientData: { id },
    });
    await expect(
      claims.markSubmissionStarted(context('root')),
    ).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
  });
});
