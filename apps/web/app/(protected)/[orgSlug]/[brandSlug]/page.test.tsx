/* @vitest-environment jsdom */

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandIndexRedirect from './BrandIndexRedirect';
import '@testing-library/jest-dom/vitest';

const mocks = vi.hoisted(() => ({
  homeApp: {
    appId: 'agent',
    isResolved: true,
    resolveHref: (orgSlug: string, brandSlug?: string) =>
      `/${orgSlug}/${brandSlug ?? '~'}/${mocks.homeApp.appId}`,
  },
  navigatedTo: null as string | null,
  params: {} as { brandSlug?: string; orgSlug?: string },
  search: '',
}));

vi.mock('@genfeedai/hooks/navigation/use-route-params', () => ({
  useRouteParams: () => mocks.params,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: (href: string) => {
      mocks.navigatedTo = href;
    },
  }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock('@/components/shell/use-home-app', () => ({
  useHomeApp: () => ({
    appId: mocks.homeApp.appId,
    isResolved: mocks.homeApp.isResolved,
    resolveHref: mocks.homeApp.resolveHref,
  }),
}));
vi.mock(
  '@/components/shell/workspace-frame-skeleton/WorkspacePagePending',
  () => ({
    default: () => <p>Opening the workspace</p>,
  }),
);

describe('BrandIndexRedirect', () => {
  beforeEach(() => {
    mocks.homeApp.appId = 'agent';
    mocks.homeApp.isResolved = true;
    mocks.navigatedTo = null;
    mocks.params = {};
    mocks.search = '';
  });

  it('shows the page placeholder while the brand address is resolving, without redirecting', () => {
    render(<BrandIndexRedirect />);

    expect(screen.getByText('Opening the workspace')).toBeInTheDocument();
    expect(mocks.navigatedTo).toBeNull();
  });

  it('waits until the home app availability resolves before redirecting', () => {
    mocks.params = { brandSlug: 'FUDNEWS', orgSlug: 'demo' };
    mocks.homeApp.isResolved = false;
    render(<BrandIndexRedirect />);

    expect(screen.getByText('Opening the workspace')).toBeInTheDocument();
    expect(mocks.navigatedTo).toBeNull();
  });

  it('lands on the Agent homepage of the brand named by the path when Agent is available', () => {
    mocks.params = { brandSlug: 'FUDNEWS', orgSlug: 'demo' };
    render(<BrandIndexRedirect />);

    expect(mocks.navigatedTo).toBe('/demo/FUDNEWS/agent');
  });

  it('falls back to Workspace when Agent is disabled for the organization', () => {
    mocks.params = { brandSlug: 'FUDNEWS', orgSlug: 'demo' };
    mocks.homeApp.appId = 'workspace';
    render(<BrandIndexRedirect />);

    expect(mocks.navigatedTo).toBe('/demo/FUDNEWS/workspace');
  });

  it('carries a task hand-off to the home app, without stale shell state', () => {
    mocks.params = { brandSlug: 'FUDNEWS', orgSlug: 'demo' };
    mocks.search =
      'taskSource=workspace&taskId=task-42&thread=old&overlay=x&overlayRef=y';
    render(<BrandIndexRedirect />);

    expect(mocks.navigatedTo).toBe(
      '/demo/FUDNEWS/agent?taskSource=workspace&taskId=task-42',
    );
  });
});
