import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentRailPreview from './AgentRailPreview';

const state = vi.hoisted(() => ({
  brandId: 'brand-1',
  brandSlug: 'moonrise',
  snoozedThreadIds: new Set<string>(),
  threads: [] as unknown[],
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: state.brandId }),
}));

const storeMock = vi.hoisted(() => ({
  useAgentChatStore: (selector: (store: { threads: unknown[] }) => unknown) =>
    selector(state),
}));
vi.mock('@genfeedai/agent', () => storeMock);
vi.mock('@genfeedai/agent/stores/agent-chat.store', () => storeMock);

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: state.brandSlug,
    href: (path: string) => `/acme/${state.brandSlug}${path}`,
    orgHref: (path: string) => `/acme/~${path}`,
  }),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

describe('AgentRailPreview', () => {
  beforeEach(() => {
    state.brandId = 'brand-1';
    state.brandSlug = 'moonrise';
    state.threads = [];
    state.snoozedThreadIds.clear();
  });

  it('omits waiting renders but keeps decisions visible', () => {
    state.snoozedThreadIds.add('video');
    const thread = {
      brandId: state.brandId,
      id: 'video',
      runStatus: 'running',
      title: 'Opening take',
      updatedAt: '2026-10-29T08:00:00Z',
    };
    state.threads = [thread];
    const { rerender } = render(
      <AgentRailPreview href="/acme/moonrise/agent" />,
    );
    expect(screen.queryByText('Opening take')).toBeNull();
    state.threads = [{ ...thread, pendingInputCount: 1 }];
    rerender(<AgentRailPreview href="/acme/moonrise/agent" />);
    expect(screen.getByText('Opening take')).toBeVisible();
  });

  it('surfaces Scheduled Jobs inside Agent navigation for the active brand', () => {
    render(<AgentRailPreview href="/acme/moonrise/agent" />);

    expect(
      screen.getByRole('link', {
        name: 'common.appRail.preview.agent.scheduledTitle',
      }),
    ).toHaveAttribute('href', '/acme/moonrise/automation/runs?view=schedules');
  });

  it('falls back to the org scheduled route when no brand is active', () => {
    state.brandId = '';
    state.brandSlug = '';
    render(<AgentRailPreview href="/acme/~/agent" />);

    expect(
      screen.getByRole('link', {
        name: 'common.appRail.preview.agent.scheduledTitle',
      }),
    ).toHaveAttribute('href', '/acme/~/automation/runs?view=schedules');
  });
});
