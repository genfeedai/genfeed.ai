import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';

import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { generateMockBrand } from '../../utils/api-interceptor';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

/**
 * E2E Tests for the Brand Context Interview stepper (settings surface).
 *
 * CRITICAL: All API calls are mocked — no real backend requests occur.
 * The interview REST endpoints return PLAIN JSON (not JSON:API), matching the
 * BrandInterviewService frontend client.
 */

// The session's own brand. Brand-scoped routes only resolve brands in the
// member's brand list (#6512); any other slug renders "brand unavailable".
const brand = generateMockBrand();
const interviewUrl = createBrandAppRoute(
  brand.organization.slug,
  brand.slug,
  APP_ROUTES.SETTINGS.BRAND_KIT_SETUP,
);

const toneQuestion = {
  answerType: 'text',
  fieldKey: 'tone',
  group: 'voice',
  isRequired: true,
  questionText: 'How would you describe your brand tone of voice?',
  weight: 0.35,
};

const audienceQuestion = {
  answerType: 'list',
  fieldKey: 'audience',
  group: 'voice',
  hint: 'Comma or newline separated',
  isRequired: true,
  questionText: 'Who is your target audience?',
  weight: 0.35,
};

function buildSteps(currentFieldKey: string, answered: Record<string, string>) {
  return [toneQuestion, audienceQuestion].map((question) => {
    const isCurrent = question.fieldKey === currentFieldKey;
    const isAnswered = Object.hasOwn(answered, question.fieldKey);
    return {
      answerPreview: isAnswered ? answered[question.fieldKey] : undefined,
      fieldKey: question.fieldKey,
      group: question.group,
      isNavigable: isCurrent || isAnswered,
      label: question.questionText,
      question,
      status: isCurrent ? 'current' : isAnswered ? 'answered' : 'upcoming',
    };
  });
}

async function gotoInterview(page: Page): Promise<void> {
  await page.goto(interviewUrl);
  await expect(page).toHaveURL(/[?&]settings=brand%2Fbrand-kit%2Fsetup$/);
  await assertNoErrorBoundaryFallback(page, interviewUrl);
}

test.describe('Brand Context Interview (settings stepper)', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });

    // The shared API mocks resolve the session brand (list, slug lookup,
    // detail), so the page derives brandId from its real organization scope.

    // No active interview on entry.
    await authenticatedPage.route(
      '**/api.genfeed.ai/**/brands/**/interview/active',
      async (route) => {
        await route.fulfill({
          contentType: 'application/json',
          status: 200,
          body: 'null',
        });
      },
    );

    // Completeness: three interviewable gaps so the stepper has work to do.
    await authenticatedPage.route(
      '**/api.genfeed.ai/**/brands/**/completeness',
      async (route) => {
        await route.fulfill({
          contentType: 'application/json',
          status: 200,
          body: JSON.stringify({
            incompleteFieldKeys: ['tone', 'audience', 'goals'],
            interviewableGapCount: 3,
            overallScore: 40,
          }),
        });
      },
    );
  });

  test('starts an interview and shows the first question', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.route(
      '**/api.genfeed.ai/**/brands/**/interview',
      async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        await route.fulfill({
          contentType: 'application/json',
          status: 201,
          body: JSON.stringify({
            answeredFields: {},
            brandId: brand.id,
            completenessScore: 40,
            creditsCharged: 10,
            currentQuestion: toneQuestion,
            interviewId: 'interview_1',
            progress: {
              answeredFields: 0,
              percentComplete: 0,
              totalFields: 13,
            },
            status: 'IN_PROGRESS',
            steps: buildSteps('tone', {}),
          }),
        });
      },
    );

    await gotoInterview(authenticatedPage);

    // Credit disclosure is visible before starting.
    await expect(
      authenticatedPage.getByText(/counts toward your usage/i),
    ).toBeVisible();

    await authenticatedPage
      .getByRole('button', { name: /start interview/i })
      .click();

    await expect(
      authenticatedPage.getByRole('heading', {
        name: toneQuestion.questionText,
      }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('navigation', { name: 'Interview steps' }),
    ).toBeVisible();
  });

  test('submits an answer and advances, then completes', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.route(
      '**/api.genfeed.ai/**/brands/**/interview',
      async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        await route.fulfill({
          contentType: 'application/json',
          status: 201,
          body: JSON.stringify({
            answeredFields: {},
            brandId: brand.id,
            completenessScore: 40,
            creditsCharged: 10,
            currentQuestion: toneQuestion,
            interviewId: 'interview_1',
            progress: {
              answeredFields: 0,
              percentComplete: 0,
              totalFields: 13,
            },
            status: 'IN_PROGRESS',
            steps: buildSteps('tone', {}),
          }),
        });
      },
    );

    let answerCalls = 0;
    await authenticatedPage.route(
      '**/api.genfeed.ai/**/brands/interview/**/answer',
      async (route) => {
        answerCalls += 1;
        const isComplete = answerCalls >= 2;
        const answered: Record<string, string> =
          answerCalls === 1
            ? { tone: 'Bold, witty, and direct' }
            : {
                audience: 'Founders, indie hackers',
                tone: 'Bold, witty, and direct',
              };
        await route.fulfill({
          contentType: 'application/json',
          status: 201,
          body: JSON.stringify({
            answeredFields: answered,
            completenessScore: isComplete ? 75 : 55,
            interviewId: 'interview_1',
            isComplete,
            nextQuestion: isComplete ? null : audienceQuestion,
            progress: {
              answeredFields: answerCalls,
              percentComplete: isComplete ? 100 : 50,
              totalFields: 13,
            },
            status: isComplete ? 'COMPLETED' : 'IN_PROGRESS',
            steps: buildSteps('audience', answered),
          }),
        });
      },
    );

    await gotoInterview(authenticatedPage);

    await authenticatedPage
      .getByRole('button', { name: /start interview/i })
      .click();
    await expect(
      authenticatedPage.getByRole('heading', {
        name: toneQuestion.questionText,
      }),
    ).toBeVisible();

    // Answer the first question → advances to the audience question.
    await authenticatedPage
      .getByRole('textbox', { exact: true, name: 'Interview answer' })
      .fill('Bold, witty, and direct');
    await authenticatedPage.getByRole('button', { name: /continue/i }).click();
    await expect(
      authenticatedPage.getByRole('heading', {
        name: audienceQuestion.questionText,
      }),
    ).toBeVisible();

    // Answer the second question → completes the interview.
    await authenticatedPage
      .getByRole('textbox', { exact: true, name: 'Interview list answer' })
      .fill('Founders, indie hackers');
    await authenticatedPage.getByRole('button', { name: /continue/i }).click();

    await expect(
      authenticatedPage.getByRole('heading', { name: /interview complete/i }),
    ).toBeVisible();
  });
});
