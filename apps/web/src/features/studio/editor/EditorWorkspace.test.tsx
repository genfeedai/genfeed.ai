import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANALYTICS_EVENTS } from '@/lib/analytics';
import EditorWorkspace from './EditorWorkspace';

const mocks = vi.hoisted(() => ({
  captureAnalyticsEvent: vi.fn(),
  searchParams: new URLSearchParams(),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => mocks.searchParams,
}));

vi.mock(
  '@/components/guards/organization-module/OrganizationModulePreferenceGate',
  () => ({
    default: ({ children }: { children: ReactNode }) => children,
  }),
);

vi.mock('./EditorFinishVideo', () => ({
  default: ({ avatarId }: { avatarId: string }) => <div>Finish {avatarId}</div>,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  captureAnalyticsEvent: mocks.captureAnalyticsEvent,
}));

vi.mock('./EditorCreatePane', () => ({
  default: () => <div>New pane</div>,
}));

vi.mock('./EditorProjectsList', () => ({
  default: () => <div>Projects list</div>,
}));

describe('EditorWorkspace', () => {
  afterEach(() => {
    mocks.searchParams = new URLSearchParams();
  });

  it('shows the output alone when the page has no agent column, and reports the open', () => {
    render(<EditorWorkspace />);

    expect(screen.getByText('Projects list')).toBeInTheDocument();
    expect(mocks.captureAnalyticsEvent).toHaveBeenCalledWith(
      ANALYTICS_EVENTS.STUDIO_EDITOR_OPENED,
      { surface: 'index' },
    );
  });

  it('shows the finish step for the avatar video in the URL', async () => {
    mocks.searchParams = new URLSearchParams('avatar=avatar-1');

    render(<EditorWorkspace />);

    expect(await screen.findByText('Finish avatar-1')).toBeInTheDocument();
    expect(screen.queryByText('Projects list')).not.toBeInTheDocument();
  });
});
