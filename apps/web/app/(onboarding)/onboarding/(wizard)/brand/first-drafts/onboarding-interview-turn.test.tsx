// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OnboardingInterviewTurn from './onboarding-interview-turn';

const mocks = vi.hoisted(() => ({
  answeredFields: {} as Record<string, string | string[]>,
  error: null as string | null,
  isLoading: false,
  startInterview: vi.fn(),
  status: 'idle' as 'idle' | 'in_progress' | 'complete',
  submitAnswer: vi.fn(),
}));

vi.mock('@/hooks/utils/use-brand-interview/use-brand-interview', () => ({
  useBrandInterview: () => ({
    answeredFields: mocks.answeredFields,
    completenessScore: 0,
    currentQuestion: null,
    error: mocks.error,
    interviewId: 'interview-1',
    isLoading: mocks.isLoading,
    progress: null,
    skipQuestion: vi.fn(),
    startInterview: mocks.startInterview,
    status: mocks.status,
    steps: [],
    submitAnswer: mocks.submitAnswer,
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');
  const cache = new Map<string, ReturnType<typeof translateFromCatalog>>();
  return {
    useTranslations: (namespace: string) => {
      const translate = cache.get(namespace) ?? translateFromCatalog(namespace);
      cache.set(namespace, translate);
      return translate;
    },
  };
});

describe('OnboardingInterviewTurn', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.answeredFields = {};
    mocks.error = null;
    mocks.isLoading = false;
    mocks.status = 'idle';
    mocks.startInterview.mockResolvedValue(undefined);
    mocks.submitAnswer.mockResolvedValue({
      answeredFields: { description: 'A software product' },
      isComplete: false,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('auto-starts the brand interview on entry without a click wall', async () => {
    render(
      <OnboardingInterviewTurn
        brandId="brand-1"
        initialAnswers={{}}
        onComplete={vi.fn()}
      />,
    );
    await waitFor(() => expect(mocks.startInterview).toHaveBeenCalledTimes(1));
  });

  it('submits option picks and custom free-text answers from the docked composer', async () => {
    mocks.status = 'in_progress';
    const onComplete = vi.fn();
    mocks.submitAnswer.mockResolvedValue({
      answeredFields: {
        audience: 'Solo founders',
        description: 'Specialty coffee roaster',
        frequency: 'Weekly',
        goals: 'Grow my audience',
        tone: 'Bold',
      },
      isComplete: true,
    });

    render(
      <OnboardingInterviewTurn
        brandId="brand-1"
        initialAnswers={{}}
        onComplete={onComplete}
      />,
    );

    expect(
      screen.getByRole('button', { name: /A software product/ }),
    ).toBeInTheDocument();

    const composer = screen.getByRole('textbox');
    fireEvent.change(composer, {
      target: { value: 'Specialty coffee roaster' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() =>
      expect(mocks.submitAnswer).toHaveBeenCalledWith(
        'Specialty coffee roaster',
        'description',
        true,
      ),
    );
    expect(onComplete).toHaveBeenCalledWith({
      audience: 'Solo founders',
      description: 'Specialty coffee roaster',
      frequency: 'Weekly',
      goals: 'Grow my audience',
      tone: 'Bold',
    });
  });

  it('treats saved complete answers as complete on re-entry without restarting', () => {
    mocks.status = 'idle';
    const onComplete = vi.fn();
    const saved = {
      audience: 'Solo founders',
      description: 'A software product',
      frequency: 'Three times a week',
      goals: 'Find customers',
      tone: 'Friendly',
    };

    render(
      <OnboardingInterviewTurn
        brandId="brand-1"
        initialAnswers={saved}
        onComplete={onComplete}
      />,
    );

    expect(mocks.startInterview).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: 'Start brand interview' }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Review my brand kit' }),
    );
    expect(onComplete).toHaveBeenCalledWith(saved);
  });

  it('keeps the typed answer in the composer when submission fails', async () => {
    mocks.status = 'in_progress';
    mocks.submitAnswer.mockResolvedValue(undefined);

    render(
      <OnboardingInterviewTurn
        brandId="brand-1"
        initialAnswers={{}}
        onComplete={vi.fn()}
      />,
    );

    const composer = screen.getByRole('textbox');
    fireEvent.change(composer, {
      target: { value: 'Independent design studio' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() =>
      expect(mocks.submitAnswer).toHaveBeenCalledWith(
        'Independent design studio',
        'description',
        true,
      ),
    );
    expect(composer).toHaveValue('Independent design studio');
  });
});
