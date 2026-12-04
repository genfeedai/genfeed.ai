import { assertSourceHasExport } from '@shared/pages/sourceContractTestUtils';
import { Suspense } from 'react';
import { expect, it, vi } from 'vitest';
import WorkflowDetailPage from './page';
import WorkflowDetailContent from './workflow-detail-content';

const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

vi.mock('./WorkflowDetailPageClient', () => ({
  default: () => null,
}));

assertSourceHasExport(
  'app/(protected)/[orgSlug]/[brandSlug]/automation/workflows/[id]/page.tsx',
);

it('wraps the async workflow content in a Suspense boundary without awaiting params at top level', () => {
  const element = WorkflowDetailPage({
    params: Promise.resolve({ id: 'wf-1' }),
    searchParams: Promise.resolve({}),
  });

  expect(element.type).toBe(Suspense);
});

it.each(['executions', 'templates'])(
  'hard-cuts the retired nested workflow path %s',
  async (id) => {
    await expect(
      WorkflowDetailContent({
        params: Promise.resolve({ id }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
  },
);
