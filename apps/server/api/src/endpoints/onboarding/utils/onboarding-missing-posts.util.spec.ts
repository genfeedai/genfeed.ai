import { reportMissingFirstPosts } from '@api/endpoints/onboarding/utils/onboarding-missing-posts.util';
import type {
  IOnboardingCampaignImage,
  IOnboardingFirstDraftsResult,
  OnboardingDraftPlatform,
} from '@genfeedai/contracts/interfaces';
import { buildLoggedErrorReport } from '@libs/logger/sentry-error-reporter';

const ALL: OnboardingDraftPlatform[] = ['twitter', 'instagram', 'linkedin'];

function result(
  platforms: OnboardingDraftPlatform[],
  imageStatus: IOnboardingCampaignImage['status'] = 'ready',
): IOnboardingFirstDraftsResult {
  return {
    campaignImages: platforms.map((platform) => ({
      aspectRatio: '1:1',
      id: `${platform}-image`,
      ingredientId: null,
      platform,
      status: imageStatus,
      url: null,
    })),
    drafts: platforms.map((platform) => ({
      isProvisional: false,
      platform,
      postId: `post-${platform}`,
      receiptId: `receipt-${platform}`,
      requestKey: `key-${platform}`,
      text: 'A private draft',
    })),
    imageIngredientId: null,
    imageUrl: null,
    requestKey: null,
    status: 'partial',
  } as IOnboardingFirstDraftsResult;
}

/** What Sentry would receive for one finished run. */
function reportsFor(run: IOnboardingFirstDraftsResult) {
  const reports: ReturnType<typeof buildLoggedErrorReport>[] = [];
  reportMissingFirstPosts(
    {
      error: (message, trace, context) => {
        reports.push(
          buildLoggedErrorReport({
            context: context as Record<string, unknown>,
            message: String(message),
            trace,
          }),
        );
      },
    },
    'brand_1',
    run,
  );
  return reports;
}

describe('reportMissingFirstPosts', () => {
  it('reports a run that wrote no posts at all', () => {
    expect(reportsFor(result([]))).toMatchObject([
      { extra: { brandId: 'brand_1', missingPosts: ALL } },
    ]);
  });

  it('names the missing post and never carries the text of the others', () => {
    const reports = reportsFor(result(['twitter', 'instagram']));

    expect(reports).toMatchObject([
      { extra: { missingImages: [], missingPosts: ['linkedin'] } },
    ]);
    expect(JSON.stringify(reports)).not.toContain('A private draft');
  });

  it('names the images that failed', () => {
    expect(reportsFor(result(ALL, 'failed'))).toMatchObject([
      {
        extra: {
          missingImages: ALL.map((platform) => `${platform}-image`),
          missingPosts: [],
        },
      },
    ]);
  });

  it.each(['ready', 'needs_credits'] as const)(
    'reports nothing when every post is there and its images are %s',
    (status) => {
      expect(reportsFor(result(ALL, status))).toEqual([]);
    },
  );
});
