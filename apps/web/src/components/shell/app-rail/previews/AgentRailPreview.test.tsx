import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentRailPreview from './AgentRailPreview';

const state = vi.hoisted(() => ({
  brandId: 'brand-1',
  brandSlug: 'moonrise',
  threads: [] as unknown[],
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: state.brandId }),
}));

vi.mock('@genfeedai/agent', () => ({
  useAgentChatStore: (selector: (store: { threads: unknown[] }) => unknown) =>
    selector({ threads: state.threads }),
}));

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
  });

  it('surfaces Scheduled Jobs inside Agent navigation for the active brand', () => {
    render(<AgentRailPreview href="/acme/moonrise/agent" />);

    expect(
      screen.getByRole('link', { name: 'common.automation.scheduled.title' }),
    ).toHaveAttribute('href', '/acme/moonrise/agent/scheduled');
  });

  it('falls back to the org scheduled route when no brand is active', () => {
    state.brandId = '';
    state.brandSlug = '';
    render(<AgentRailPreview href="/acme/~/agent" />);

    expect(
      screen.getByRole('link', { name: 'common.automation.scheduled.title' }),
    ).toHaveAttribute('href', '/acme/~/automation/scheduled');
  });
});
