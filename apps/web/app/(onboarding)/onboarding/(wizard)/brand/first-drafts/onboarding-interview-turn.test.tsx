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
    let started = false;
    mocks.startInterview.mockImplementation(async () => {
      started = true;
    });
    render(
      <OnboardingInterviewTurn
        brandId="brand-1"
        initialAnswers={{}}
        onAnswered={vi.fn()}
        onComplete={vi.fn()}
      />,
    );
    await waitFor(() => expect(started).toBe(true));
    expect(screen.getByRole('textbox')).toHaveAttribute('maxlength', '200');
    expect(screen.getByText('0/200')).toBeInTheDocument();
  });

  it('submits custom free-text answers from the docked composer and hands off completed answers', async () => {
    mocks.status = 'in_progress';
    let completedAnswers: Record<string, string | string[]> | null = null;
    const answered: string[] = [];
    const submitted: Array<[string, string | undefined, boolean | undefined]> =
      [];
    mocks.submitAnswer.mockImplementation(
      async (answer: string, fieldKey?: string, isOnboarding?: boolean) => {
        submitted.push([answer, fieldKey, isOnboarding]);
        return {
          answeredFields: {
            audience: 'Solo founders',
            description: 'Specialty coffee roaster',
            frequency: 'Weekly',
            goals: 'Grow my audience',
            tone: 'Bold',
          },
          isComplete: true,
        };
      },
    );

    render(
      <OnboardingInterviewTurn
        brandId="brand-1"
        initialAnswers={{}}
        onAnswered={(field) => answered.push(field)}
        onComplete={(answers) => {
          completedAnswers = answers;
        }}
      />,
    );

    expect(screen.getByText('What does your brand do?')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /A software product/ }),
    ).toBeInTheDocument();

    const composer = screen.getByRole('textbox');
    fireEvent.change(composer, {
      target: { value: 'Specialty coffee roaster' },
    });
    expect(screen.getByText('24/200')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(composer).toHaveValue(''));
    expect(submitted).toEqual([
      ['Specialty coffee roaster', 'description', true],
    ]);
    expect(answered).toEqual(['description']);
    expect(completedAnswers).toEqual({
      audience: 'Solo founders',
      description: 'Specialty coffee roaster',
      frequency: 'Weekly',
      goals: 'Grow my audience',
      tone: 'Bold',
    });
  });

  it('treats saved complete answers as complete on re-entry without restarting', () => {
    mocks.status = 'idle';
    let startCalls = 0;
    mocks.startInterview.mockImplementation(async () => {
      startCalls += 1;
    });
    let completedAnswers: Record<string, string | string[]> | null = null;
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
        onAnswered={vi.fn()}
        onComplete={(answers) => {
          completedAnswers = answers;
        }}
      />,
    );

    expect(startCalls).toBe(0);
    expect(screen.getByText('A software product')).toBeInTheDocument();
    expect(screen.getByText('Solo founders')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Start brand interview' }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Review my brand kit' }),
    );
    expect(completedAnswers).toEqual(saved);
  });

  it('keeps the typed answer in the composer when submission fails', async () => {
    mocks.status = 'in_progress';
    let attempted = false;
    const answered: string[] = [];
    mocks.submitAnswer.mockImplementation(async () => {
      attempted = true;
      return undefined;
    });

    render(
      <OnboardingInterviewTurn
        brandId="brand-1"
        initialAnswers={{}}
        onAnswered={(field) => answered.push(field)}
        onComplete={vi.fn()}
      />,
    );

    const composer = screen.getByRole('textbox');
    fireEvent.change(composer, {
      target: { value: 'Independent design studio' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(attempted).toBe(true));
    expect(composer).toHaveValue('Independent design studio');
    expect(answered).toEqual([]);
    expect(screen.getByText('25/200')).toBeInTheDocument();
  });
});
