import { useWorkflowCanvasHref } from '@genfeedai/agent/hooks/use-workflow-canvas-href';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const location = vi.hoisted(() => ({ pathname: '', search: '' }));

vi.mock('next/navigation', () => ({
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(location.search),
}));

function resolve(href: string): string {
  return renderHook(() => useWorkflowCanvasHref()).result.current(href);
}

describe('useWorkflowCanvasHref', () => {
  beforeEach(() => {
    location.pathname = '/acme/launch/agent/thread-1';
    location.search = '';
  });

  it.each([
    '/automation/workflows/wf-1',
    '/acme/launch/automation/workflows/wf-1',
  ])('opens %s over the conversation', (href) => {
    expect(resolve(href)).toBe(
      '/acme/launch/agent/thread-1?workflow-canvas=wf-1',
    );
  });

  it('opens a brand workflow from an organization conversation', () => {
    location.pathname = '/acme/~/agent/thread-1';

    expect(resolve('/acme/launch/automation/workflows/wf-1')).toBe(
      '/acme/~/agent/thread-1?workflow-canvas=wf-1',
    );
  });

  it('closes the other modals and keeps the rest of the query', () => {
    location.search =
      'view=all&result=video:v1&settings=models&connectors=open&workflow-canvas=old';

    const url = new URL(
      resolve('/automation/workflows/wf-1'),
      'https://x.test',
    );

    expect(Object.fromEntries(url.searchParams)).toEqual({
      view: 'all',
      'workflow-canvas': 'wf-1',
    });
  });

  it.each([
    '/automation/runs',
    '/automation/workflows',
    '/automation/workflows/new',
    '/automation/workflows/templates',
    '/acme/other/automation/workflows/wf-1',
    '/rival/launch/automation/workflows/wf-1',
    'https://example.com/automation/workflows/wf-1',
  ])('leaves %s as a page link', (href) => {
    expect(resolve(href)).toBe(href);
  });
});
