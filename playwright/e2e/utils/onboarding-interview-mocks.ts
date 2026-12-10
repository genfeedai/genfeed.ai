import { BrandInterviewStatus } from '@genfeedai/contracts';
import {
  ONBOARDING_BRAND_INTERVIEW_FIELDS,
  type OnboardingBrandInterviewField,
} from '@genfeedai/contracts/constants';
import type {
  BrandInterviewAnswerValue,
  IActiveBrandInterview,
  IBrandInterviewAnswerResult,
  IBrandInterviewStartResult,
} from '@genfeedai/contracts/interfaces';
import type { Page } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../config/environment';

interface InterviewAnswerRequest {
  answer: string;
  fieldKey: OnboardingBrandInterviewField;
  isOnboarding: boolean;
}

export async function setupOnboardingInterviewMocks(page: Page) {
  const answerRequests: InterviewAnswerRequest[] = [];
  const answers: Record<string, BrandInterviewAnswerValue> = {};
  let started = false;
  const progress = () => ({
    totalFields: 5,
    answeredFields: Object.keys(answers).length,
    percentComplete: Object.keys(answers).length * 20,
  });
  const status = () =>
    Object.keys(answers).length === 5
      ? BrandInterviewStatus.COMPLETED
      : BrandInterviewStatus.IN_PROGRESS;
  await page.route(
    createPlaywrightMockApiRoutePattern('brands/[^/]+/interview/active$'),
    async (route) => {
      const active: IActiveBrandInterview | null =
        started && status() === BrandInterviewStatus.IN_PROGRESS
          ? {
              id: 'interview-1',
              brandId: 'brand-1',
              isExpertPositioning: false,
              status: status(),
              currentQuestion: null,
              completenessScore: 0,
              answeredCount: Object.keys(answers).length,
              totalCount: 5,
              steps: [],
              answeredFields: answers,
            }
          : null;
      await route.fulfill({ json: active });
    },
  );
  await page.route(
    createPlaywrightMockApiRoutePattern('brands/[^/]+/interview$'),
    async (route) => {
      started = true;
      const result: IBrandInterviewStartResult = {
        interviewId: 'interview-1',
        brandId: 'brand-1',
        isExpertPositioning: false,
        status: status(),
        currentQuestion: null,
        progress: progress(),
        completenessScore: 0,
        creditsCharged: 0,
        steps: [],
        answeredFields: answers,
      };
      await route.fulfill({ json: result });
    },
  );
  await page.route(
    createPlaywrightMockApiRoutePattern('brands/interview/[^/]+/answer$'),
    async (route) => {
      const payload: InterviewAnswerRequest = route.request().postDataJSON();
      answerRequests.push(payload);
      answers[payload.fieldKey] =
        payload.fieldKey === 'audience' || payload.fieldKey === 'goals'
          ? [payload.answer]
          : payload.answer;
      const result: IBrandInterviewAnswerResult = {
        interviewId: 'interview-1',
        status: status(),
        isComplete: ONBOARDING_BRAND_INTERVIEW_FIELDS.every(
          (field) => answers[field],
        ),
        nextQuestion: null,
        progress: progress(),
        completenessScore: 80,
        steps: [],
        answeredFields: answers,
      };
      await route.fulfill({ json: result });
    },
  );
  return { answerRequests };
}
