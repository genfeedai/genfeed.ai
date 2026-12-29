import { TargetExecutionState } from '@genfeedai/contracts';
import type { IOnboardingDraftRun } from '@genfeedai/contracts/interfaces';
import type { Page } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../config/environment';

interface FirstDraftsMockOptions {
  /** Called once when the draft request resolves, so a test can record progress. */
  onDrafts?: (request: Record<string, unknown>) => void;
  /** Make the link scan fail so the brand-context round is offered first. */
  isScanFailing?: boolean;
}

const PLATFORMS = ['twitter', 'instagram', 'linkedin'] as const;

/**
 * Mocks the onboarding endpoints behind the output-first page: the link scan,
 * the first drafts, the posts saved behind them and the empty API key list the
 * agent step polls. Registered per page, so a test sees only its own requests.
 */
export async function setupOnboardingFirstDraftsMocks(
  page: Page,
  options: FirstDraftsMockOptions = {},
): Promise<{ draftRequests: Array<Record<string, unknown>> }> {
  const draftRequests: Array<Record<string, unknown>> = [];
  let saved: IOnboardingDraftRun | null = null;

  // The agent step reads the organization's API keys to see whether an agent
  // has connected; a new member has none, so it waits.
  await page.route(
    createPlaywrightMockApiRoutePattern('api-keys(?:[/?]|$)'),
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      await route.fulfill({
        body: JSON.stringify({ data: [], meta: { totalCount: 0 } }),
        contentType: 'application/json',
        status: 200,
      });
    },
  );

  await page.route('**/v1/onboarding/brands/*/scan', async (route) => {
    await route.fulfill({
      body: JSON.stringify(
        options.isScanFailing
          ? { reason: 'blocked', status: 'failed' }
          : {
              status: 'scanned',
              summary: {
                name: 'Genfeed',
                suggestions: {
                  audiences: ['Solo founders'],
                  competitors: [],
                  offers: ['An AI studio for content'],
                },
              },
            },
      ),
      contentType: 'application/json',
      status: 200,
    });
  });

  await page.route('**/v1/onboarding/brands/*/drafts', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: saved });
      return;
    }
    const request = (route.request().postDataJSON() ?? {}) as Record<
      string,
      unknown
    >;
    draftRequests.push(request);
    options.onDrafts?.(request);
    const round = draftRequests.length;
    saved = {
      id: 'saved-onboarding-run',
      draftRewritesRemaining: {
        instagram: 2,
        linkedin: 2,
        twitter: 2,
      },
      mediaRetriesRemaining: 2,
      status: 'complete',
      verdicts: {},
      result: {
        drafts: PLATFORMS.map((platform) => ({
          isProvisional: false,
          platform,
          postId: `post-${platform}-${round}`,
          receiptId: `receipt-${platform}-${round}`,
          requestKey: `key-${platform}-${round}`,
          text: `Round ${round} ${platform} draft`,
        })),
        imageIngredientId: null,
        imageUrl: null,
        requestKey: `key-twitter-${round}`,
        status: 'partial',
      },
    };
    await route.fulfill({ json: saved.result });
  });

  // The publish step reads each kept draft back as its saved post.
  await page.route(
    createPlaywrightMockApiRoutePattern('posts/post-[a-z]+-\\d+(?:[?]|$)'),
    async (route) => {
      const id = new URL(route.request().url()).pathname.split('/').at(-1);
      const draft = saved?.result?.drafts.find(({ postId }) => postId === id);
      if (route.request().method() !== 'GET' || !draft) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        json: {
          data: {
            attributes: {
              description: draft.text,
              platform: draft.platform,
              targetExecutionState: TargetExecutionState.DRAFT,
            },
            id: draft.postId,
            type: 'post',
          },
        },
      });
    },
  );

  return { draftRequests };
}
