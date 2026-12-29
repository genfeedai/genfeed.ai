import { useAgentChatStore } from '@genfeedai/agent';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StoryboardRunPage from './StoryboardRunPage';

const mocks = vi.hoisted(() => ({
  neutral: vi.fn(),
  legacy: vi.fn(),
}));
vi.mock(
  '@/features/studio/storyboard/hooks/use-durable-storyboard-run',
  () => ({
    useDurableStoryboardRun: mocks.neutral,
  }),
);
vi.mock(
  '@/features/studio/storyboard/hooks/use-storyboard-capabilities',
  () => ({
    useStoryboardCapabilities: () => ({}),
  }),
);
vi.mock('@/features/studio/storyboard/hooks/use-storyboard-run', () => ({
  useStoryboardRun: mocks.legacy,
}));
vi.mock('@/features/studio/storyboard/StoryboardDraftPage', () => ({
  default: () => <div>Native storyboard</div>,
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/storyboard/native' }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
describe('Storyboard detail transition', () => {
  beforeEach(() => {
    useAgentChatStore.getState().setPageContext(null);
    mocks.neutral.mockReset();
    mocks.legacy.mockReset();
  });
  it('tells the agent which run is open once it has loaded', () => {
    mocks.neutral.mockReturnValue({
      run: { id: 'native', config: { revision: 1 } },
    });
    render(<StoryboardRunPage runId="native" />);
    expect(useAgentChatStore.getState().pageContext?.creativeApp).toEqual({
      app: 'storyboard',
      openProjectId: 'native',
      projects: [{ id: 'native', title: 'runs.title' }],
    });
  });
  it('tells the agent nothing while the run is still loading', () => {
    mocks.neutral.mockReturnValue({ run: null });
    render(<StoryboardRunPage runId="native" />);
    expect(useAgentChatStore.getState().pageContext).toBeNull();
  });
  it('opens native runs with the new editor', () => {
    mocks.neutral.mockReturnValue({
      run: { id: 'native', config: { revision: 1 } },
    });
    render(<StoryboardRunPage runId="native" />);
    expect(screen.getByText('Native storyboard')).toBeInTheDocument();
    expect(mocks.legacy).not.toHaveBeenCalled();
  });
  it('preserves the existing Discovery detail on an explicit neutral 404', () => {
    mocks.neutral.mockReturnValue({ notFound: true, run: null });
    mocks.legacy.mockReturnValue({
      run: null,
      status: 'error',
      error: 'Existing Discovery detail',
    });
    render(<StoryboardRunPage runId="existing" />);
    expect(screen.getByText('Existing Discovery detail')).toBeInTheDocument();
  });
  it('shows a failed load in the shared empty state and retries', () => {
    const refresh = vi.fn();
    mocks.neutral.mockReturnValue({ error: 'Unavailable', refresh, run: null });
    render(<StoryboardRunPage runId="native" />);
    expect(screen.getByRole('heading', { name: 'Unavailable' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'runPage.retryLoad' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('does not fall back on permission, validation, or network errors', () => {
    mocks.neutral.mockReturnValue({
      notFound: false,
      run: null,
      error: 'Unavailable',
    });
    render(<StoryboardRunPage runId="native" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Unavailable');
    expect(mocks.legacy).not.toHaveBeenCalled();
  });
});
